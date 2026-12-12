import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Camera,
  Check,
  Image as ImageIcon,
  Maximize2,
  RefreshCw,
  RotateCcw,
  Trash2,
  Upload,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import type { DiagnosticAttachment } from '../types/caresync';
import { compressDiagnosticImageToDataUrl } from '../utils/diagnosticAttachments';

export interface ScanCaptureModalProps {
  open: boolean;
  title?: string;
  subtitle?: string;
  defaultLabel?: string;
  lockLabel?: boolean;
  source: 'lab' | 'clinical';
  recordedBy?: string;
  onAttach: (attachment: DiagnosticAttachment) => void;
  onClose: () => void;
}

export const ScanCaptureModal: React.FC<ScanCaptureModalProps> = ({
  open,
  title = 'Attach Scan / Lab Report Photo',
  subtitle = 'Capture a clear photo of an ultrasound, X-ray, ECG, or lab printout, or upload from your device.',
  defaultLabel = 'Diagnostic Scan',
  lockLabel = false,
  source,
  recordedBy,
  onAttach,
  onClose,
}) => {
  const [label, setLabel] = useState(defaultLabel);
  const [caption, setCaption] = useState('');
  const [facingMode, setFacingMode] = useState<'environment' | 'user'>('environment');
  const [cameraActive, setCameraActive] = useState(false);
  const [cameraStarting, setCameraStarting] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [previewDataUrl, setPreviewDataUrl] = useState<string | null>(null);
  const [processing, setProcessing] = useState(false);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const stopCamera = useCallback(() => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => {
        try {
          track.stop();
        } catch {
          // Ignore track stop errors
        }
      });
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setCameraActive(false);
    setCameraStarting(false);
  }, []);

  const startCamera = useCallback(
    async (mode: 'environment' | 'user') => {
      stopCamera();
      setCameraError(null);
      setPreviewDataUrl(null);

      if (
        typeof navigator === 'undefined' ||
        !navigator.mediaDevices ||
        typeof navigator.mediaDevices.getUserMedia !== 'function'
      ) {
        setCameraError(
          'Live camera is unavailable on this browser. Use "Upload Image" below to attach a scan or lab report.'
        );
        return;
      }

      setCameraStarting(true);
      try {
        let stream: MediaStream;
        try {
          stream = await navigator.mediaDevices.getUserMedia({
            video: {
              facingMode: { ideal: mode },
              width: { ideal: 1280 },
              height: { ideal: 960 },
            },
            audio: false,
          });
        } catch {
          stream = await navigator.mediaDevices.getUserMedia({
            video: true,
            audio: false,
          });
        }

        streamRef.current = stream;
        setCameraActive(true);
        setCameraStarting(false);

        requestAnimationFrame(() => {
          if (videoRef.current && streamRef.current) {
            videoRef.current.srcObject = streamRef.current;
            videoRef.current.play().catch(() => {
              // Autoplay resolves on next frame
            });
          }
        });
      } catch (err) {
        setCameraStarting(false);
        setCameraError(
          err instanceof Error && err.name === 'NotAllowedError'
            ? 'Camera permission was denied. Allow camera access or upload the image from your device.'
            : 'Could not open the camera right now. You can upload an image from your device instead.'
        );
      }
    },
    [stopCamera]
  );

  useEffect(() => {
    if (!open) {
      stopCamera();
      setPreviewDataUrl(null);
      setCameraError(null);
      return;
    }
    setLabel(defaultLabel);
    setCaption('');
    setFacingMode('environment');
    setPreviewDataUrl(null);
    setCameraError(null);
  }, [open, defaultLabel, stopCamera]);

  useEffect(() => () => stopCamera(), [stopCamera]);

  if (!open) return null;

  const handleCaptureFrame = async () => {
    if (!videoRef.current) return;
    setProcessing(true);
    try {
      const dataUrl = await compressDiagnosticImageToDataUrl(videoRef.current, 1024);
      stopCamera();
      setPreviewDataUrl(dataUrl);
    } catch (err) {
      setCameraError(
        err instanceof Error ? err.message : 'Unable to capture scan image.'
      );
    } finally {
      setProcessing(false);
    }
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      setCameraError('Please choose an image file (JPG, PNG, or WEBP).');
      return;
    }
    setProcessing(true);
    setCameraError(null);
    try {
      stopCamera();
      const dataUrl = await compressDiagnosticImageToDataUrl(file, 1024);
      setPreviewDataUrl(dataUrl);
    } catch (err) {
      setCameraError(
        err instanceof Error ? err.message : 'Could not load the selected image.'
      );
    } finally {
      setProcessing(false);
    }
  };

  const handleSave = () => {
    if (!previewDataUrl) return;
    const cleanLabel = label.trim() || defaultLabel || 'Diagnostic Scan';
    stopCamera();
    onAttach({
      id: `scan-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      label: cleanLabel,
      dataUrl: previewDataUrl,
      caption: caption.trim() || undefined,
      source,
      recordedBy,
      recordedAt: new Date().toISOString(),
    });
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/60 backdrop-blur-[2px] flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-label={title}
    >
      <div className="bg-white dark:bg-[#15221B] rounded-2xl border border-[#DCE5DF] dark:border-[#24352B] shadow-2xl w-full max-w-lg max-h-[92vh] overflow-y-auto">
        <div className="px-5 py-4 border-b border-[#E8EFEA] dark:border-[#24352B] flex items-start justify-between gap-3">
          <div>
            <h3 className="text-base font-bold text-[#10241A] dark:text-[#EAF2ED]">
              {title}
            </h3>
            {subtitle && (
              <p className="text-xs text-[#556B5E] dark:text-[#98AEA1] mt-0.5">
                {subtitle}
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={() => {
              stopCamera();
              onClose();
            }}
            className="p-1.5 rounded-lg text-[#556B5E] hover:bg-[#F3F6F4] dark:hover:bg-[#1E3127]"
            aria-label="Close scan upload modal"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-5 space-y-4">
          {!lockLabel && (
            <div>
              <label className="mb-1 block text-xs font-semibold text-[#5D6E64] dark:text-[#98AEA1]">
                Scan / Investigation Title
              </label>
              <input
                type="text"
                value={label}
                onChange={(e) => setLabel(e.target.value)}
                placeholder="e.g. Obstetric Ultrasound, Chest X-Ray, External Lab Report"
                className="w-full min-h-[42px] rounded-xl border border-[#D9E3DD] dark:border-[#26382E] bg-[#FAFDFB] dark:bg-[#192820] px-3.5 text-sm outline-none focus:border-[#0B5D34]"
              />
            </div>
          )}

          {/* Camera / Preview area */}
          {cameraActive ? (
            <div className="relative w-full aspect-[4/3] rounded-xl overflow-hidden bg-[#0E1E16] border border-[#0B5D34]/30">
              <video
                ref={videoRef}
                autoPlay
                playsInline
                muted
                className="w-full h-full object-contain bg-black"
              />
              <button
                type="button"
                onClick={() => {
                  const next = facingMode === 'environment' ? 'user' : 'environment';
                  setFacingMode(next);
                  void startCamera(next);
                }}
                className="absolute top-2.5 right-2.5 px-2.5 py-1.5 rounded-lg bg-black/65 text-white text-xs font-semibold flex items-center gap-1.5 hover:bg-black/80"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                Flip
              </button>
            </div>
          ) : previewDataUrl ? (
            <div className="space-y-3">
              <div className="rounded-xl overflow-hidden border border-[#C6DED0] dark:border-[#264636] bg-black/90 flex items-center justify-center max-h-72">
                <img
                  src={previewDataUrl}
                  alt={label || 'Scan preview'}
                  className="max-h-72 w-auto object-contain"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-[#5D6E64] dark:text-[#98AEA1]">
                  Image Note / Finding (optional)
                </label>
                <input
                  type="text"
                  value={caption}
                  onChange={(e) => setCaption(e.target.value)}
                  placeholder="e.g. EGA 26 wks, single live foetus, or outside lab date"
                  className="w-full min-h-[40px] rounded-xl border border-[#D9E3DD] dark:border-[#26382E] bg-[#FAFDFB] dark:bg-[#192820] px-3.5 text-xs outline-none focus:border-[#0B5D34]"
                />
              </div>
            </div>
          ) : (
            <div className="rounded-xl border border-dashed border-[#CBD7CF] dark:border-[#2C4235] bg-[#FAFDFB] dark:bg-[#192820] p-6 text-center space-y-2">
              <ImageIcon className="mx-auto h-9 w-9 text-[#0B5D34]/60 dark:text-[#39C27A]/60" />
              <p className="text-xs text-[#5D6E64] dark:text-[#98AEA1] max-w-sm mx-auto">
                Take a photo of the scan screen, X-ray film, ECG trace, or printed lab slip—or upload an image saved on this device.
              </p>
            </div>
          )}

          {cameraError && (
            <div className="px-3.5 py-2.5 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 text-xs text-amber-900 dark:text-amber-200">
              {cameraError}
            </div>
          )}

          <input
            ref={fileInputRef}
            type="file"
            accept="image/*"
            onChange={handleFileChange}
            className="hidden"
          />

          {cameraActive ? (
            <div className="flex items-center gap-2.5">
              <button
                type="button"
                onClick={stopCamera}
                className="flex-1 min-h-[44px] rounded-xl border border-[#DCE5DF] dark:border-[#26382E] text-sm font-semibold"
              >
                Cancel Camera
              </button>
              <button
                type="button"
                disabled={processing}
                onClick={handleCaptureFrame}
                className="flex-1 min-h-[44px] rounded-xl bg-[#0B5D34] text-white text-sm font-bold flex items-center justify-center gap-2 hover:bg-[#094D2B] disabled:opacity-60"
              >
                <Camera className="w-4 h-4" />
                {processing ? 'Capturing…' : 'Capture Scan'}
              </button>
            </div>
          ) : previewDataUrl ? (
            <div className="flex items-center gap-2.5">
              <button
                type="button"
                onClick={() => setPreviewDataUrl(null)}
                className="flex-1 min-h-[44px] rounded-xl border border-[#DCE5DF] dark:border-[#26382E] text-sm font-semibold flex items-center justify-center gap-1.5"
              >
                <RotateCcw className="w-4 h-4" />
                Retake / Change
              </button>
              <button
                type="button"
                onClick={handleSave}
                className="flex-1 min-h-[44px] rounded-xl bg-[#0B5D34] text-white text-sm font-bold flex items-center justify-center gap-1.5 hover:bg-[#094D2B]"
              >
                <Check className="w-4 h-4" />
                Attach Image
              </button>
            </div>
          ) : (
            <div className="grid grid-cols-2 gap-2.5">
              <button
                type="button"
                disabled={cameraStarting}
                onClick={() => void startCamera(facingMode)}
                className="min-h-[44px] rounded-xl bg-[#0B5D34] text-white text-sm font-bold flex items-center justify-center gap-2 hover:bg-[#094D2B] disabled:opacity-60"
              >
                <Camera className="w-4 h-4" />
                {cameraStarting ? 'Opening…' : 'Take Photo'}
              </button>
              <button
                type="button"
                disabled={processing}
                onClick={() => fileInputRef.current?.click()}
                className="min-h-[44px] rounded-xl border border-[#0B5D34]/35 bg-[#E6F3EC]/70 dark:bg-[#1B3326] text-[#0B5D34] dark:text-[#7CE0AC] text-sm font-bold flex items-center justify-center gap-2 hover:bg-[#E6F3EC] disabled:opacity-60"
              >
                <Upload className="w-4 h-4" />
                Upload Image
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

export const ScanAttachmentStrip: React.FC<{
  attachments: DiagnosticAttachment[];
  editable?: boolean;
  onRemove?: (attachmentId: string) => void;
  compact?: boolean;
}> = ({ attachments, editable = false, onRemove, compact = false }) => {
  const [viewing, setViewing] = useState<DiagnosticAttachment | null>(null);
  const [zoomed, setZoomed] = useState(false);

  if (attachments.length === 0) return null;

  return (
    <>
      <div className="flex flex-wrap gap-2.5 pt-1">
        {attachments.map((att) => (
          <div
            key={att.id}
            className="group relative rounded-xl border border-[#D9E3DD] dark:border-[#26382E] bg-[#FAFDFB] dark:bg-[#192820] overflow-hidden w-36 sm:w-40 shrink-0"
          >
            <button
              type="button"
              onClick={() => {
                setZoomed(false);
                setViewing(att);
              }}
              className="block w-full text-left"
              title={`View ${att.label}`}
            >
              <div
                className={`relative w-full ${
                  compact ? 'h-20' : 'h-24'
                } bg-black/90 flex items-center justify-center overflow-hidden`}
              >
                <img
                  src={att.dataUrl}
                  alt={att.label}
                  className="w-full h-full object-cover group-hover:scale-105 transition"
                />
                <span className="absolute bottom-1.5 right-1.5 rounded-md bg-black/65 p-1 text-white">
                  <Maximize2 className="h-3 w-3" />
                </span>
                <span className="absolute top-1.5 left-1.5 rounded bg-black/65 px-1.5 py-0.5 text-[9px] font-bold uppercase text-white">
                  {att.source === 'lab' ? 'Lab/Scan' : 'External'}
                </span>
              </div>
              <div className="p-2">
                <div className="truncate text-[11px] font-bold text-[#13221A] dark:text-[#EAF2ED]">
                  {att.label}
                </div>
                {att.caption && (
                  <div className="truncate text-[10px] text-[#5D6E64] dark:text-[#98AEA1]">
                    {att.caption}
                  </div>
                )}
              </div>
            </button>
            {editable && onRemove && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onRemove(att.id);
                }}
                aria-label={`Remove ${att.label}`}
                className="absolute top-1.5 right-1.5 flex h-6 w-6 items-center justify-center rounded-full bg-red-600/90 text-white shadow hover:bg-red-700"
              >
                <Trash2 className="h-3 w-3" />
              </button>
            )}
          </div>
        ))}
      </div>

      {/* Full-Screen Diagnostic Image Viewer */}
      {viewing && (
        <div
          className="fixed inset-0 z-[60] bg-black/90 backdrop-blur-xs flex flex-col"
          role="dialog"
          aria-modal="true"
          aria-label={viewing.label}
        >
          <div className="flex items-center justify-between gap-3 px-4 py-3 bg-black/60 text-white border-b border-white/10">
            <div className="min-w-0">
              <div className="truncate text-sm font-bold">{viewing.label}</div>
              <div className="text-[11px] text-white/75 truncate">
                {viewing.caption ? `${viewing.caption} · ` : ''}
                {viewing.recordedBy ? `Uploaded by ${viewing.recordedBy}` : 'Attached scan image'}
              </div>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => setZoomed((z) => !z)}
                className="inline-flex items-center gap-1.5 rounded-lg bg-white/15 px-3 py-1.5 text-xs font-semibold text-white hover:bg-white/25"
              >
                {zoomed ? (
                  <>
                    <ZoomOut className="h-4 w-4" />
                    Fit
                  </>
                ) : (
                  <>
                    <ZoomIn className="h-4 w-4" />
                    Zoom
                  </>
                )}
              </button>
              <button
                type="button"
                onClick={() => setViewing(null)}
                className="inline-flex h-9 w-9 items-center justify-center rounded-lg bg-white/15 text-white hover:bg-white/25"
                aria-label="Close full-screen viewer"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
          </div>

          <div
            className="flex-1 overflow-auto flex items-center justify-center p-4"
            onClick={() => setViewing(null)}
          >
            <img
              src={viewing.dataUrl}
              alt={viewing.label}
              onClick={(e) => {
                e.stopPropagation();
                setZoomed((z) => !z);
              }}
              className={`rounded-lg shadow-2xl transition-transform cursor-zoom-in ${
                zoomed
                  ? 'max-w-none w-[150vw] sm:w-[1100px] cursor-zoom-out'
                  : 'max-h-[82vh] max-w-full object-contain'
              }`}
            />
          </div>
        </div>
      )}
    </>
  );
};
