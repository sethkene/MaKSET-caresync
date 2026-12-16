import { useCallback, useEffect, useRef, useState } from 'react';
import { isSupabaseConfigured, supabase } from '../lib/supabase';

export type DictationStatus = 'idle' | 'listening' | 'transcribing';
export type DictationEngine = 'speech' | 'recorder' | null;

interface SpeechRecognitionAlternativeLike {
  transcript: string;
}

interface SpeechRecognitionResultLike {
  isFinal: boolean;
  length: number;
  [index: number]: SpeechRecognitionAlternativeLike;
}

interface SpeechRecognitionEventLike {
  resultIndex: number;
  results: {
    length: number;
    [index: number]: SpeechRecognitionResultLike;
  };
}

interface SpeechRecognitionErrorEventLike {
  error: string;
  message?: string;
}

interface SpeechRecognitionLike {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  onstart: (() => void) | null;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onerror: ((event: SpeechRecognitionErrorEventLike) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
}

type SpeechRecognitionCtor = new () => SpeechRecognitionLike;

interface UseVoiceDictationOptions {
  context?: string;
  lang?: string;
  maxSeconds?: number;
  onTranscript: (text: string) => void;
  onNotice?: (message: string) => void;
}

function getSpeechRecognitionCtor(): SpeechRecognitionCtor | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as {
    SpeechRecognition?: SpeechRecognitionCtor;
    webkitSpeechRecognition?: SpeechRecognitionCtor;
  };
  return w.SpeechRecognition || w.webkitSpeechRecognition || null;
}

function pickSupportedRecorderMimeType(): string {
  if (typeof MediaRecorder === 'undefined') return '';
  const candidates = [
    'audio/webm;codecs=opus',
    'audio/webm',
    'audio/mp4',
    'audio/ogg;codecs=opus',
    'audio/ogg',
  ];
  for (const mime of candidates) {
    if (typeof MediaRecorder.isTypeSupported === 'function' && MediaRecorder.isTypeSupported(mime)) {
      return mime;
    }
  }
  return '';
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const commaIdx = result.indexOf(',');
      resolve(commaIdx >= 0 ? result.slice(commaIdx + 1) : result);
    };
    reader.onerror = () => reject(new Error('Failed to read recorded audio.'));
    reader.readAsDataURL(blob);
  });
}

function formatMicError(err: unknown): string {
  const name =
    err && typeof err === 'object' && 'name' in err ? String((err as { name: unknown }).name) : '';
  const msg = err instanceof Error ? err.message : '';
  if (name === 'NotAllowedError' || name === 'PermissionDeniedError' || name === 'SecurityError') {
    return 'Microphone permission was blocked. Allow microphone access in your browser site settings and try again.';
  }
  if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
    return 'No microphone was detected on this device.';
  }
  if (name === 'NotReadableError' || name === 'TrackStartError') {
    return 'Microphone is currently in use by another app. Close it and try again.';
  }
  return msg || 'Unable to access microphone on this device.';
}

export function formatDictationTime(totalSeconds: number): string {
  const mins = Math.floor(totalSeconds / 60);
  const secs = totalSeconds % 60;
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

export function useVoiceDictation({
  context = 'Primary healthcare clinical encounter notes',
  lang = 'en-NG',
  maxSeconds = 90,
  onTranscript,
  onNotice,
}: UseVoiceDictationOptions) {
  const [status, setStatus] = useState<DictationStatus>('idle');
  const [engine, setEngine] = useState<DictationEngine>(null);
  const [interimText, setInterimText] = useState('');
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const [error, setError] = useState<string | null>(null);

  const onTranscriptRef = useRef(onTranscript);
  const onNoticeRef = useRef(onNotice);
  const contextRef = useRef(context);

  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const timerRef = useRef<number | null>(null);
  const manualStopRef = useRef(false);
  const fallbackTriggeredRef = useRef(false);
  const mountedRef = useRef(true);

  useEffect(() => {
    onTranscriptRef.current = onTranscript;
  }, [onTranscript]);

  useEffect(() => {
    onNoticeRef.current = onNotice;
  }, [onNotice]);

  useEffect(() => {
    contextRef.current = context;
  }, [context]);

  const stopTimer = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  const releaseMediaStream = useCallback(() => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => {
        try {
          track.stop();
        } catch {
          // Ignore track cleanup errors
        }
      });
      streamRef.current = null;
    }
  }, []);

  const startTimer = useCallback(
    (onMaxReached: () => void) => {
      stopTimer();
      setElapsedSeconds(0);
      const startedAt = Date.now();
      timerRef.current = window.setInterval(() => {
        const secs = Math.floor((Date.now() - startedAt) / 1000);
        if (mountedRef.current) {
          setElapsedSeconds(secs);
        }
        if (secs >= maxSeconds) {
          onMaxReached();
        }
      }, 500);
    },
    [maxSeconds, stopTimer]
  );

  const transcribeRecordedBlob = useCallback(async (blob: Blob, mimeType: string) => {
    if (blob.size < 400) {
      if (mountedRef.current) {
        setStatus('idle');
        setEngine(null);
        setError('Recording was too short. Speak clearly after tapping Dictate.');
      }
      onNoticeRef.current?.('Recording was too short. Try speaking clearly for a few seconds.');
      return;
    }

    if (mountedRef.current) {
      setStatus('transcribing');
      setError(null);
    }

    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (isSupabaseConfigured && supabase) {
        const { data: sessionData } = await supabase.auth.getSession();
        const accessToken = sessionData.session?.access_token;
        if (!accessToken) {
          throw new Error(
            'Verify your password online to reconnect your cloud session before using cloud voice dictation.'
          );
        }
        headers.Authorization = `Bearer ${accessToken}`;
      }

      const audioBase64 = await blobToBase64(blob);
      const resp = await fetch('/api/transcribe', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          audioBase64,
          mimeType: mimeType || blob.type || 'audio/webm',
          context: contextRef.current,
        }),
      });

      const contentType = resp.headers.get('content-type') || '';
      const data = contentType.includes('application/json')
        ? ((await resp.json()) as { text?: string; error?: string })
        : null;

      if (!resp.ok) {
        throw new Error(
          data?.error ||
            (resp.status === 404
              ? 'Voice transcription service is unavailable offline or on static builds.'
              : `Voice transcription failed (HTTP ${resp.status}).`)
        );
      }

      const transcript = (data?.text || '').trim();
      if (!transcript) {
        const msg = 'No speech was detected in the recording. Please try again.';
        if (mountedRef.current) setError(msg);
        onNoticeRef.current?.(msg);
      } else {
        onTranscriptRef.current(transcript);
        onNoticeRef.current?.('Voice dictation added. Review before saving.');
      }
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : 'Unable to transcribe audio. Check internet connection and try again.';
      if (mountedRef.current) setError(msg);
      onNoticeRef.current?.(msg);
    } finally {
      if (mountedRef.current) {
        setStatus('idle');
        setEngine(null);
        setElapsedSeconds(0);
      }
    }
  }, []);

  const startAudioRecorder = useCallback(async () => {
    if (
      typeof navigator === 'undefined' ||
      !navigator.mediaDevices ||
      typeof navigator.mediaDevices.getUserMedia !== 'function' ||
      typeof MediaRecorder === 'undefined'
    ) {
      const msg = 'Microphone recording is not supported in this browser.';
      setError(msg);
      setStatus('idle');
      setEngine(null);
      onNoticeRef.current?.(msg);
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (!mountedRef.current) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }

      streamRef.current = stream;
      chunksRef.current = [];

      const preferredMime = pickSupportedRecorderMimeType();
      const recorder = preferredMime
        ? new MediaRecorder(stream, { mimeType: preferredMime })
        : new MediaRecorder(stream);

      recorderRef.current = recorder;

      recorder.ondataavailable = (evt) => {
        if (evt.data && evt.data.size > 0) {
          chunksRef.current.push(evt.data);
        }
      };

      recorder.onerror = () => {
        stopTimer();
        releaseMediaStream();
        recorderRef.current = null;
        if (mountedRef.current) {
          setStatus('idle');
          setEngine(null);
          setError('Audio recording stopped unexpectedly. Please try again.');
        }
      };

      recorder.onstop = () => {
        stopTimer();
        const actualMime = recorder.mimeType || preferredMime || 'audio/webm';
        const recordedBlob = new Blob(chunksRef.current, { type: actualMime });
        chunksRef.current = [];
        recorderRef.current = null;
        releaseMediaStream();
        void transcribeRecordedBlob(recordedBlob, actualMime);
      };

      recorder.start(250);
      setError(null);
      setInterimText('');
      setEngine('recorder');
      setStatus('listening');
      startTimer(() => {
        if (recorderRef.current && recorderRef.current.state === 'recording') {
          recorderRef.current.stop();
        }
      });
    } catch (err) {
      releaseMediaStream();
      const msg = formatMicError(err);
      setError(msg);
      setStatus('idle');
      setEngine(null);
      onNoticeRef.current?.(msg);
    }
  }, [releaseMediaStream, startTimer, stopTimer, transcribeRecordedBlob]);

  const stopDictation = useCallback(() => {
    manualStopRef.current = true;
    stopTimer();

    if (recognitionRef.current) {
      try {
        recognitionRef.current.stop();
      } catch {
        // Ignore already-stopped recognition
      }
      return;
    }

    if (recorderRef.current && recorderRef.current.state === 'recording') {
      try {
        recorderRef.current.stop();
      } catch {
        releaseMediaStream();
        setStatus('idle');
        setEngine(null);
      }
      return;
    }

    releaseMediaStream();
    setStatus('idle');
    setEngine(null);
    setInterimText('');
  }, [releaseMediaStream, stopTimer]);

  const startDictation = useCallback(async () => {
    if (status !== 'idle') return;
    setError(null);
    setInterimText('');
    manualStopRef.current = false;
    fallbackTriggeredRef.current = false;

    const SpeechCtor = getSpeechRecognitionCtor();
    if (!SpeechCtor) {
      await startAudioRecorder();
      return;
    }

    try {
      const recognition = new SpeechCtor();
      recognition.lang = lang;
      recognition.continuous = true;
      recognition.interimResults = true;
      recognition.maxAlternatives = 1;
      recognitionRef.current = recognition;

      recognition.onstart = () => {
        if (!mountedRef.current) return;
        setEngine('speech');
        setStatus('listening');
        startTimer(() => {
          manualStopRef.current = true;
          try {
            recognition.stop();
          } catch {
            // Ignore
          }
        });
      };

      recognition.onresult = (event) => {
        if (!mountedRef.current) return;
        let finalChunk = '';
        let interimChunk = '';

        for (let i = event.resultIndex; i < event.results.length; i += 1) {
          const result = event.results[i];
          const text = result?.[0]?.transcript || '';
          if (result.isFinal) {
            finalChunk += text;
          } else {
            interimChunk += text;
          }
        }

        if (finalChunk.trim()) {
          onTranscriptRef.current(finalChunk.trim());
        }
        setInterimText(interimChunk.trim());
      };

      recognition.onerror = (event) => {
        const code = event?.error || 'unknown';

        if (code === 'aborted') {
          return;
        }

        if (code === 'not-allowed') {
          stopTimer();
          recognitionRef.current = null;
          const msg =
            'Microphone permission was blocked. Allow microphone access in your browser site settings and try again.';
          if (mountedRef.current) {
            setError(msg);
            setStatus('idle');
            setEngine(null);
            setInterimText('');
          }
          onNoticeRef.current?.(msg);
          return;
        }

        if (
          (code === 'network' ||
            code === 'service-not-allowed' ||
            code === 'language-not-supported') &&
          !fallbackTriggeredRef.current
        ) {
          fallbackTriggeredRef.current = true;
          stopTimer();
          recognitionRef.current = null;
          try {
            recognition.abort();
          } catch {
            // Ignore
          }
          if (mountedRef.current) {
            setInterimText('');
          }
          void startAudioRecorder();
          return;
        }

        if (code === 'no-speech') {
          return;
        }

        if (code === 'audio-capture') {
          stopTimer();
          recognitionRef.current = null;
          const msg = 'No microphone was detected on this device.';
          if (mountedRef.current) {
            setError(msg);
            setStatus('idle');
            setEngine(null);
            setInterimText('');
          }
          onNoticeRef.current?.(msg);
        }
      };

      recognition.onend = () => {
        if (fallbackTriggeredRef.current) return;
        stopTimer();
        recognitionRef.current = null;
        if (!mountedRef.current) return;
        setInterimText('');
        setStatus('idle');
        setEngine(null);
        setElapsedSeconds(0);
      };

      recognition.start();
    } catch {
      recognitionRef.current = null;
      await startAudioRecorder();
    }
  }, [lang, startAudioRecorder, startTimer, status, stopTimer]);

  const toggleDictation = useCallback(() => {
    if (status === 'listening') {
      stopDictation();
    } else if (status === 'idle') {
      void startDictation();
    }
  }, [startDictation, status, stopDictation]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      stopTimer();
      if (recognitionRef.current) {
        try {
          recognitionRef.current.abort();
        } catch {
          // Ignore
        }
        recognitionRef.current = null;
      }
      if (recorderRef.current && recorderRef.current.state === 'recording') {
        try {
          recorderRef.current.ondataavailable = null;
          recorderRef.current.onstop = null;
          recorderRef.current.stop();
        } catch {
          // Ignore
        }
        recorderRef.current = null;
      }
      releaseMediaStream();
    };
  }, [releaseMediaStream, stopTimer]);

  return {
    status,
    engine,
    interimText,
    elapsedSeconds,
    error,
    isListening: status === 'listening',
    isTranscribing: status === 'transcribing',
    startDictation,
    stopDictation,
    toggleDictation,
  };
}
