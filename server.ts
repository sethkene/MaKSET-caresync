import 'dotenv/config';
import express from 'express';
import type { Request, Response } from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { GoogleGenAI } from '@google/genai';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const MAX_AUDIO_BASE64_CHARS = 12 * 1024 * 1024;

const ALLOWED_AUDIO_MIMES = new Set([
  'audio/webm',
  'audio/ogg',
  'audio/mp4',
  'audio/mpeg',
  'audio/mp3',
  'audio/wav',
  'audio/x-wav',
  'audio/aac',
  'audio/flac',
]);

function createGeminiClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    return null;
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function normalizeAudioMimeType(raw?: unknown): string {
  if (typeof raw !== 'string') return 'audio/webm';
  const base = raw.split(';')[0].trim().toLowerCase();
  if (ALLOWED_AUDIO_MIMES.has(base)) {
    return base === 'audio/x-wav' ? 'audio/wav' : base;
  }
  return 'audio/webm';
}

async function startServer(): Promise<void> {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '14mb' }));

  app.post('/api/transcribe', async (req: Request, res: Response) => {
    try {
      const ai = createGeminiClient();
      if (!ai) {
        res.status(503).json({
          error:
            'Cloud voice transcription service is not configured on this server. Check GEMINI_API_KEY in Settings > Secrets.',
        });
        return;
      }

      const body = (req.body ?? {}) as {
        audioBase64?: unknown;
        mimeType?: unknown;
        context?: unknown;
      };

      if (typeof body.audioBase64 !== 'string' || body.audioBase64.trim().length === 0) {
        res.status(400).json({ error: 'No audio recording was received.' });
        return;
      }

      const cleanedBase64 = body.audioBase64.trim();
      if (cleanedBase64.length > MAX_AUDIO_BASE64_CHARS) {
        res.status(413).json({
          error: 'Audio recording is too long. Keep each dictation clip under 90 seconds.',
        });
        return;
      }

      const mimeType = normalizeAudioMimeType(body.mimeType);
      const clinicalContext =
        typeof body.context === 'string' && body.context.trim().length > 0
          ? body.context.trim().slice(0, 120)
          : 'Primary healthcare clinical encounter notes';

      const prompt = [
        `Transcribe this clinician's spoken voice dictation (${clinicalContext}) accurately into clean plain text.`,
        'Preserve clinical and medical terms, dosages, vitals, and Nigerian English phrasing accurately with natural punctuation.',
        'Output ONLY the transcribed text with no intro, explanation, timestamps, or quotes.',
        'If there is no intelligible speech, return an empty string.',
      ].join(' ');

      const response = await ai.models.generateContent({
        model: 'gemini-3.5-transcribe',
        contents: {
          parts: [
            {
              inlineData: {
                mimeType,
                data: cleanedBase64,
              },
            },
            { text: prompt },
          ],
        },
      });

      const transcript = (response.text ?? '').trim();
      res.json({ text: transcript });
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Unable to transcribe audio recording.';
      console.error('[/api/transcribe] failed:', message);
      res.status(502).json({ error: message });
    }
  });

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get(/^(?!\/api\/).*/, (_req: Request, res: Response) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`MaKSET server listening on http://0.0.0.0:${PORT}`);
  });
}

void startServer();
