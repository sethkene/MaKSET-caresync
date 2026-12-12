import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Camera,
  Check,
  RefreshCw,
  RotateCcw,
  Trash2,
  Upload,
  X,
} from 'lucide-react';

export function getInitials(name: string): string {
  const parts = (name || '')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (parts.length === 0) return '?';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

const AVATAR_SIZE_CLASSES: Record<'xs' | 'sm' | 'md' | 'lg' | 'xl', string> = {
  xs: 'w-7 h-7 text-[10px]',
  sm: 'w-9 h-9 text-xs',
  md: 'w-11 h-11 text-sm',
  lg: 'w-14 h-14 text-base',
  xl: 'w-20 h-20 text-xl',
};

export const AvatarBadge: React.FC<{
  name: string;
  avatarUrl?: string;
  size?: 'xs' | 'sm' | 'md' | 'lg' | 'xl';
  className?: string;
}> = ({ name, avatarUrl, size = 'md', className = '' }) => {
  const [imgFailed, setImgFailed] = useState(false);

  useEffect(() => {
    setImgFailed(false);
  }, [avatarUrl]);

  const sizeClass = AVATAR_SIZE_CLASSES[size];

  if (avatarUrl && !imgFailed) {
    return (
      <div
        className={`${sizeClass} rounded-full overflow-hidden shrink-0 border border-[#0B5D34]/20 bg-[#E6F3EC] ${className}`}
      >
        <img
          src={avatarUrl}
          alt={name || 'Profile photo'}
          className="w-full h-full object-cover"
          onError={() => setImgFailed(true)}
        />
      </div>
    );
  }

  return (
    <div
      className={`${sizeClass} rounded-full bg-[#E6F3EC] text-[#0B5D34] border border-[#0B5D34]/15 font-bold flex items-center justify-center shrink-0 select-none ${className}`}
    >
      {getInitials(name)}
    </div>
  );
};

function drawCenterSquareToDataUrl(
  source: CanvasImageSource,
  srcWidth: number,
  srcHeight: number,
  outputSize = 240
): string {
  const canvas = document.createElement('canvas');
  canvas.width = outputSize;
  canvas.height = outputSize;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Unable to initialize image processor.');
  }
  const side = Math.min(srcWidth, srcHeight);
  const sx = Math.max(0, Math.floor((srcWidth - side) / 2));
  const sy = Math.max(0, Math.floor((srcHeight - side) / 2));
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, outputSize, outputSize);
  ctx.drawImage(source, sx, sy, side, side, 0, 0, outputSize, outputSize);
  return canvas.toDataURL('image/jpeg', 0.78);
}

export async function compressImageToAvatarDataUrl(
  source: HTMLVideoElement | File | Blob
): Promise<string> {
  if (typeof HTMLVideoElement !== 'undefined' && source instanceof HTMLVideoElement) {
    const w = source.videoWidth || 480;
    const h = source.videoHeight || 480;
    return drawCenterSquareToDataUrl(source, w, h, 240);
  }

  const objectUrl = URL.createObjectURL(source as Blob);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Could not read the selected image file.'));
      el.src = objectUrl;
    });
    return drawCenterSquareToDataUrl(
      img,
      img.naturalWidth || img.width,
      img.naturalHeight || img.height,
      240
    );
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

export interface AvatarPickerModalProps {
  open: boolean;
  title: string;
  subtitle?: string;
  subjectName: string;
  currentAvatarUrl?: string;
  defaultFacingMode?: 'user' | 'environment';
  onSave: (avatarUrl: string | null) => void;
  onClose: () => void;
}

export const AvatarPickerModal: React.FC<AvatarPickerModalProps> = ({
  open,
  title,
  subtitle,
  subjectName,
  currentAvatarUrl,
  defaultFacingMode = 'environment',
  onSave,
  onClose,
}) => {
  const [facingMode, setFacingMode] = useState<'user' | 'environment'>(defaultFacingMode);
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
    async (mode: 'user' | 'environment') => {
      stopCamera();
      setCameraError(null);
      setPreviewDataUrl(null);

      if (
        typeof navigator === 'undefined' ||
        !navigator.mediaDevices ||
        typeof navigator.mediaDevices.getUserMedia !== 'function'
      ) {
        setCameraError(
          'Live camera is not available on this browser or device. Use "Upload from Device" below instead.'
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
              width: { ideal: 640 },
              height: { ideal: 640 },
            },
            audio: false,
          });
        } catch {
          // Retry without facingMode constraint for desktop webcams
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
              // Autoplay may resolve on next tick
            });
          }
        });
      } catch (err) {
        setCameraStarting(false);
        const message =
          err instanceof Error && err.name === 'NotAllowedError'
            ? 'Camera permission was denied. Allow camera access in your browser settings or upload a photo from your device.'
            : 'Unable to access the camera right now. You can upload a photo from your device instead.';
        setCameraError(message);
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
    setFacingMode(defaultFacingMode);
    setPreviewDataUrl(null);
    setCameraError(null);
  }, [open, defaultFacingMode, stopCamera]);

  useEffect(() => {
    return () => {
      stopCamera();
    };
  }, [stopCamera]);

  if (!open) return null;

  const handleCaptureFrame = async () => {
    if (!videoRef.current) return;
    setProcessing(true);
    try {
      const dataUrl = await compressImageToAvatarDataUrl(videoRef.current);
      stopCamera();
      setPreviewDataUrl(dataUrl);
    } catch (err) {
      setCameraError(
        err instanceof Error ? err.message : 'Unable to capture photo. Please try again.'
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
      setCameraError('Please select a valid image file (JPG, PNG, or WEBP).');
      return;
    }
    setProcessing(true);
    setCameraError(null);
    try {
      stopCamera();
      const dataUrl = await compressImageToAvatarDataUrl(file);
      setPreviewDataUrl(dataUrl);
    } catch (err) {
      setCameraError(
        err instanceof Error ? err.message : 'Could not process the selected photo.'
      );
    } finally {
      setProcessing(false);
    }
  };

  const handleSwitchCamera = () => {
    const nextMode = facingMode === 'user' ? 'environment' : 'user';
    setFacingMode(nextMode);
    if (cameraActive) {
      void startCamera(nextMode);
    }
  };

  const handleSave = () => {
    if (!previewDataUrl) return;
    stopCamera();
    onSave(previewDataUrl);
    onClose();
  };

  const handleRemove = () => {
    stopCamera();
    onSave(null);
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/55 backdrop-blur-[2px] flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-label={title}
    >
      <div className="bg-white rounded-2xl border border-[#DCE5DF] shadow-2xl w-full max-w-md overflow-hidden">
        {/* Header */}
        <div className="px-5 py-4 border-b border-[#E8EFEA] flex items-start justify-between gap-3">
          <div>
            <h3 className="text-base font-bold text-[#10241A]">{title}</h3>
            {subtitle && (
              <p className="text-xs text-[#556B5E] mt-0.5">{subtitle}</p>
            )}
          </div>
          <button
            type="button"
            onClick={() => {
              stopCamera();
              onClose();
            }}
            className="p-1.5 rounded-lg text-[#556B5E] hover:bg-[#F3F6F4] hover:text-[#10241A]"
            aria-label="Close photo dialog"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        <div className="p-5 space-y-4">
          {/* Preview / Camera Stage */}
          <div className="flex flex-col items-center justify-center">
            {cameraActive ? (
              <div className="relative w-64 h-64 rounded-2xl overflow-hidden bg-[#0E1E16] border-2 border-[#0B5D34]/30 shadow-inner">
                <video
                  ref={videoRef}
                  autoPlay
                  playsInline
                  muted
                  className={`w-full h-full object-cover ${
                    facingMode === 'user' ? 'scale-x-[-1]' : ''
                  }`}
                />
                {/* Circular face framing guide */}
                <div className="pointer-events-none absolute inset-4 rounded-full border-2 border-dashed border-white/75 shadow-[0_0_0_9999px_rgba(0,0,0,0.28)]" />
                <button
                  type="button"
                  onClick={handleSwitchCamera}
                  className="absolute top-2.5 right-2.5 px-2.5 py-1.5 rounded-lg bg-black/60 text-white text-xs font-semibold flex items-center gap-1.5 hover:bg-black/75"
                  title="Switch front/back camera"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  Flip
                </button>
              </div>
            ) : previewDataUrl ? (
              <div className="flex flex-col items-center gap-2">
                <div className="w-40 h-40 rounded-full overflow-hidden border-4 border-[#0B5D34]/20 shadow-md bg-[#E6F3EC]">
                  <img
                    src={previewDataUrl}
                    alt="Captured preview"
                    className="w-full h-full object-cover"
                  />
                </div>
                <span className="text-xs font-semibold text-[#0B5D34]">
                  Photo ready to save
                </span>
              </div>
            ) : (
              <div className="flex flex-col items-center gap-2.5 py-2">
                <AvatarBadge
                  name={subjectName || 'Profile'}
                  avatarUrl={currentAvatarUrl}
                  size="xl"
                  className="w-28 h-28 text-2xl border-2 border-[#0B5D34]/20"
                />
                <p className="text-xs text-[#556B5E] text-center max-w-xs">
                  {currentAvatarUrl
                    ? 'Take a new photo or upload an image to replace the current photo.'
                    : 'Take a clear headshot using the camera or upload a photo from your device.'}
                </p>
              </div>
            )}
          </div>

          {cameraError && (
            <div className="px-3.5 py-2.5 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900">
              {cameraError}
            </div>
          )}

          {/* Hidden File Input */}
          <input
            ref={fileInputRef}
            type="file"
            accept="image/*"
            onChange={handleFileChange}
            className="hidden"
          />

          {/* Action Controls */}
          {cameraActive ? (
            <div className="flex items-center gap-2.5">
              <button
                type="button"
                onClick={stopCamera}
                className="flex-1 py-2.5 px-3 rounded-xl border border-[#DCE5DF] text-sm font-semibold text-[#10241A] hover:bg-[#F3F6F4]"
              >
                Cancel Camera
              </button>
              <button
                type="button"
                disabled={processing}
                onClick={handleCaptureFrame}
                className="flex-1 py-2.5 px-4 rounded-xl bg-[#0B5D34] text-white text-sm font-bold flex items-center justify-center gap-2 hover:bg-[#084526] disabled:opacity-60"
              >
                <Camera className="w-4 h-4" />
                {processing ? 'Capturing...' : 'Capture Photo'}
              </button>
            </div>
          ) : previewDataUrl ? (
            <div className="space-y-2.5">
              <div className="flex items-center gap-2.5">
                <button
                  type="button"
                  onClick={() => void startCamera(facingMode)}
                  className="flex-1 py-2.5 px-3 rounded-xl border border-[#DCE5DF] text-sm font-semibold text-[#10241A] flex items-center justify-center gap-1.5 hover:bg-[#F3F6F4]"
                >
                  <RotateCcw className="w-4 h-4" />
                  Retake
                </button>
                <button
                  type="button"
                  onClick={handleSave}
                  className="flex-1 py-2.5 px-4 rounded-xl bg-[#0B5D34] text-white text-sm font-bold flex items-center justify-center gap-1.5 hover:bg-[#084526]"
                >
                  <Check className="w-4 h-4" />
                  Save Photo
                </button>
              </div>
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="w-full py-2 text-xs font-semibold text-[#0B5D34] hover:underline"
              >
                Choose a different image from device
              </button>
            </div>
          ) : (
            <div className="space-y-2.5">
              <div className="grid grid-cols-2 gap-2.5">
                <button
                  type="button"
                  disabled={cameraStarting}
                  onClick={() => void startCamera(facingMode)}
                  className="py-2.5 px-3 rounded-xl bg-[#0B5D34] text-white text-sm font-bold flex items-center justify-center gap-2 hover:bg-[#084526] disabled:opacity-60"
                >
                  <Camera className="w-4 h-4" />
                  {cameraStarting ? 'Opening...' : 'Take Photo'}
                </button>
                <button
                  type="button"
                  disabled={processing}
                  onClick={() => fileInputRef.current?.click()}
                  className="py-2.5 px-3 rounded-xl border border-[#0B5D34]/30 bg-[#E6F3EC]/60 text-[#0B5D34] text-sm font-bold flex items-center justify-center gap-2 hover:bg-[#E6F3EC] disabled:opacity-60"
                >
                  <Upload className="w-4 h-4" />
                  Upload Image
                </button>
              </div>

              {currentAvatarUrl && (
                <button
                  type="button"
                  onClick={handleRemove}
                  className="w-full py-2 px-3 rounded-xl border border-red-200 bg-red-50/70 text-red-700 text-xs font-semibold flex items-center justify-center gap-1.5 hover:bg-red-100/70"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  Remove Current Photo
                </button>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
