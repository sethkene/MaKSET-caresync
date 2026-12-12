import type { DiagnosticAttachment } from '../types/caresync';

export const SCAN_ATTACHMENTS_EXTRA_KEY = '__scanAttachments';

export function parseEncounterAttachments(
  extra?: Record<string, string>
): DiagnosticAttachment[] {
  const raw = extra?.[SCAN_ATTACHMENTS_EXTRA_KEY];
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is DiagnosticAttachment =>
        Boolean(item) &&
        typeof item === 'object' &&
        typeof item.id === 'string' &&
        typeof item.label === 'string' &&
        typeof item.dataUrl === 'string' &&
        item.dataUrl.startsWith('data:image/')
    );
  } catch {
    return [];
  }
}

export function serializeEncounterAttachments(
  attachments: DiagnosticAttachment[]
): string {
  return JSON.stringify(attachments);
}

export function mergeEncounterAttachments(
  existingExtra: Record<string, string> | undefined,
  added: DiagnosticAttachment[]
): Record<string, string> {
  const base: Record<string, string> = { ...(existingExtra || {}) };
  if (added.length === 0) return base;
  const current = parseEncounterAttachments(base);
  const byId = new Map<string, DiagnosticAttachment>();
  for (const item of current) {
    byId.set(item.id, item);
  }
  for (const item of added) {
    byId.set(item.id, item);
  }
  base[SCAN_ATTACHMENTS_EXTRA_KEY] = serializeEncounterAttachments(
    Array.from(byId.values())
  );
  return base;
}

export function setEncounterAttachments(
  existingExtra: Record<string, string> | undefined,
  attachments: DiagnosticAttachment[]
): Record<string, string> {
  const base: Record<string, string> = { ...(existingExtra || {}) };
  if (attachments.length === 0) {
    delete base[SCAN_ATTACHMENTS_EXTRA_KEY];
  } else {
    base[SCAN_ATTACHMENTS_EXTRA_KEY] = serializeEncounterAttachments(attachments);
  }
  return base;
}

function drawAspectPreservedToDataUrl(
  source: CanvasImageSource,
  srcWidth: number,
  srcHeight: number,
  maxDimension = 1024
): string {
  const safeW = Math.max(1, srcWidth);
  const safeH = Math.max(1, srcHeight);
  const scale = Math.min(1, maxDimension / Math.max(safeW, safeH));
  const outW = Math.max(1, Math.round(safeW * scale));
  const outH = Math.max(1, Math.round(safeH * scale));

  const canvas = document.createElement('canvas');
  canvas.width = outW;
  canvas.height = outH;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Unable to initialize image processor.');
  }
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, outW, outH);
  ctx.drawImage(source, 0, 0, safeW, safeH, 0, 0, outW, outH);
  return canvas.toDataURL('image/jpeg', 0.82);
}

/**
 * Compresses a scan / X-ray / ultrasound / printed lab report image while preserving
 * its full aspect ratio (no cropping) at readable diagnostic preview resolution (~1024px).
 */
export async function compressDiagnosticImageToDataUrl(
  source: HTMLVideoElement | File | Blob,
  maxDimension = 1024
): Promise<string> {
  if (typeof HTMLVideoElement !== 'undefined' && source instanceof HTMLVideoElement) {
    const w = source.videoWidth || 1024;
    const h = source.videoHeight || 768;
    return drawAspectPreservedToDataUrl(source, w, h, maxDimension);
  }

  const objectUrl = URL.createObjectURL(source as Blob);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Could not read the selected scan/report image.'));
      el.src = objectUrl;
    });
    return drawAspectPreservedToDataUrl(
      img,
      img.naturalWidth || img.width,
      img.naturalHeight || img.height,
      maxDimension
    );
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}
