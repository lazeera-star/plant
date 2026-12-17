export type SupportedUploadMime = 'image/jpeg' | 'image/png' | 'image/webp';

export interface CompressedImage {
  dataUrl: string;
  base64: string;
  mimeType: SupportedUploadMime;
  bytes?: number;
  width?: number;
  height?: number;
}

/**
 * Keep each compressed image well under the server's 2.4MB binary / 3.2M char limit
 * so up to 2 photos stay safely within the 8MB JSON request limit.
 */
export const MAX_IMAGE_BASE64_CHARS = 2_200_000;

export function stripBase64DataHeader(value: string): string {
  return String(value || '')
    .replace(/^data:[^;]+;base64,/i, '')
    .replace(/\s+/g, '')
    .trim();
}

export function estimateBase64Bytes(base64: string): number {
  const padding = base64.endsWith('==') ? 2 : base64.endsWith('=') ? 1 : 0;
  return Math.max(0, Math.floor((base64.length * 3) / 4) - padding);
}

const SUPPORTED_DATA_URL_RE = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/i;

export function parseValidatedDataUrl(dataUrl: string): {
  mimeType: SupportedUploadMime;
  base64: string;
  bytes: number;
} | null {
  if (typeof dataUrl !== 'string' || !dataUrl.trim()) return null;
  const match = SUPPORTED_DATA_URL_RE.exec(dataUrl.replace(/\s+/g, '').trim());
  if (!match) return null;
  const mimeType = match[1].toLowerCase() as SupportedUploadMime;
  const base64 = match[2];
  if (base64.length < 16) return null;
  const bytes = estimateBase64Bytes(base64);
  if (bytes <= 0) return null;
  return { mimeType, base64, bytes };
}

function isCanvasBlankOrUnreadable(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
): boolean {
  try {
    if (typeof ctx.getImageData !== 'function') return false;
    // Sample a 16x16 region (or full canvas if smaller) to detect uninitialized/blank frames quickly
    const sampleW = Math.min(width, 16);
    const sampleH = Math.min(height, 16);
    const startX = Math.max(0, Math.floor((width - sampleW) / 2));
    const startY = Math.max(0, Math.floor((height - sampleH) / 2));
    const { data } = ctx.getImageData(startX, startY, sampleW, sampleH);
    let anyOpaque = false;
    let anyNonBlack = false;
    for (let i = 0; i < data.length; i += 4) {
      const a = data[i + 3];
      if (a > 0) {
        anyOpaque = true;
        if (data[i] > 2 || data[i + 1] > 2 || data[i + 2] > 2) {
          anyNonBlack = true;
          break;
        }
      }
    }
    return !anyOpaque || !anyNonBlack;
  } catch {
    return false;
  }
}

function encodeSourceWithinLimit(
  source: CanvasImageSource,
  srcWidth: number,
  srcHeight: number,
  maxDimension: number,
  initialQuality: number,
  preferredMime: SupportedUploadMime = 'image/jpeg',
): CompressedImage {
  const dimensionSteps = [
    maxDimension,
    Math.min(maxDimension, 768),
    Math.min(maxDimension, 560),
  ].filter((dim, idx, arr) => dim > 0 && arr.indexOf(dim) === idx);

  const qualitySteps = [
    Math.max(0.4, Math.min(0.92, initialQuality)),
    0.62,
    0.48,
  ].filter((q, idx, arr) => arr.indexOf(q) === idx);

  const canvas = document.createElement('canvas');
  let lastValid: CompressedImage | null = null;

  for (const dimCap of dimensionSteps) {
    const scale = Math.min(1, dimCap / srcWidth, dimCap / srcHeight);
    const width = Math.max(1, Math.round(srcWidth * scale));
    const height = Math.max(1, Math.round(srcHeight * scale));
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Image processing is unavailable in this browser.');
    }
    ctx.drawImage(source, 0, 0, width, height);

    if (dimCap === dimensionSteps[0] && isCanvasBlankOrUnreadable(ctx, width, height)) {
      throw new Error('Captured frame appears blank or pitch dark. Please try again in better lighting.');
    }

    for (const q of qualitySteps) {
      const candidateDataUrl = canvas.toDataURL(preferredMime, q);
      const parsed = parseValidatedDataUrl(candidateDataUrl);
      if (!parsed) {
        // Fallback to PNG if browser rejected JPEG/WebP encoding
        const pngFallback = canvas.toDataURL('image/png');
        const parsedPng = parseValidatedDataUrl(pngFallback);
        if (!parsedPng) continue;
        lastValid = {
          dataUrl: pngFallback,
          base64: parsedPng.base64,
          mimeType: parsedPng.mimeType,
          bytes: parsedPng.bytes,
          width,
          height,
        };
        if (parsedPng.base64.length <= MAX_IMAGE_BASE64_CHARS) {
          return lastValid;
        }
        continue;
      }

      lastValid = {
        dataUrl: candidateDataUrl,
        base64: parsed.base64,
        mimeType: parsed.mimeType,
        bytes: parsed.bytes,
        width,
        height,
      };
      if (parsed.base64.length <= MAX_IMAGE_BASE64_CHARS) {
        return lastValid;
      }
    }
  }

  if (lastValid && lastValid.base64.length <= MAX_IMAGE_BASE64_CHARS) {
    return lastValid;
  }
  if (lastValid) {
    throw new Error('Image file is still too large after compression. Please choose a smaller photo.');
  }
  throw new Error('Failed to encode image as a valid JPEG or PNG.');
}

export async function compressImageFile(
  file: File,
  maxWidth = 1024,
  quality = 0.78,
): Promise<CompressedImage> {
  if (!file || file.size === 0) {
    throw new Error('The selected image file is empty. Please choose another photograph.');
  }
  const hasImageMime = Boolean(file.type && file.type.startsWith('image/'));
  const hasImageExt = /\.(jpe?g|png|webp|gif|bmp|avif)$/i.test(file.name || '');
  if (!hasImageMime && (file.type || !hasImageExt)) {
    throw new Error('Unsupported file format. Please choose a JPEG, PNG, or WebP photograph.');
  }

  const preferredMime: SupportedUploadMime =
    file.type === 'image/png' && file.size <= 350_000 ? 'image/png' : 'image/jpeg';

  const bitmapUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Could not decode the selected image file.'));
      el.src = bitmapUrl;
    });

    const srcWidth = img.naturalWidth || img.width || 0;
    const srcHeight = img.naturalHeight || img.height || 0;
    if (srcWidth <= 0 || srcHeight <= 0) {
      throw new Error('Selected image has zero dimensions and cannot be scanned.');
    }

    return encodeSourceWithinLimit(img, srcWidth, srcHeight, maxWidth, quality, preferredMime);
  } finally {
    URL.revokeObjectURL(bitmapUrl);
  }
}

export function captureVideoFrame(
  video: HTMLVideoElement,
  maxWidth = 1024,
  quality = 0.78,
): CompressedImage {
  const vw = video.videoWidth;
  const vh = video.videoHeight;
  if (video.readyState < 2 || !Number.isFinite(vw) || !Number.isFinite(vh) || vw <= 0 || vh <= 0) {
    throw new Error('Camera feed is still warming up. Please wait a moment and try capturing again.');
  }

  const stream = video.srcObject as MediaStream | null;
  if (stream && typeof stream.getVideoTracks === 'function') {
    const tracks = stream.getVideoTracks();
    if (tracks.length > 0 && !tracks.some((t) => t.readyState === 'live')) {
      throw new Error('Camera stream stopped unexpectedly. Please reopen the camera and try again.');
    }
  }

  return encodeSourceWithinLimit(video, vw, vh, maxWidth, quality, 'image/jpeg');
}

