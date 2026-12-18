export type SupportedUploadMime = 'image/jpeg' | 'image/png' | 'image/webp';

export interface CompressedImage {
  dataUrl: string;
  base64: string;
  mimeType: SupportedUploadMime;
  bytes?: number;
  width?: number;
  height?: number;
}

export type PersistedScanOrgan = 'auto' | 'leaf' | 'flower' | 'fruit' | 'bark';

export interface PersistedScanPhoto extends CompressedImage {
  id: string;
  organ: PersistedScanOrgan;
}

/** Accept phone photos up to 30MB and ~50 megapixels before on-device resizing. */
export const MAX_INPUT_FILE_BYTES = 30 * 1024 * 1024;
export const MAX_INPUT_PIXELS = 50_000_000;

/** Final uploaded photo constraints: <= 1024px long side, JPEG ~0.75, < 500KB each, max 2 photos. */
export const MAX_OUTPUT_DIMENSION = 1024;
export const DEFAULT_JPEG_QUALITY = 0.75;
export const MAX_OUTPUT_IMAGE_BYTES = 500_000;
export const MAX_SCAN_PHOTOS = 2;

/** Base64 ceiling corresponding to MAX_OUTPUT_IMAGE_BYTES (< 500KB binary). */
export const MAX_IMAGE_BASE64_CHARS = Math.floor((MAX_OUTPUT_IMAGE_BYTES * 4) / 3);

export const SCAN_PHOTOS_SESSION_KEY = 'plantify_pending_scan_photos_v1';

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

export function computeScaledDimensions(
  srcWidth: number,
  srcHeight: number,
  maxLongSide: number,
): { width: number; height: number } {
  const scale = Math.min(1, maxLongSide / srcWidth, maxLongSide / srcHeight);
  return {
    width: Math.max(1, Math.round(srcWidth * scale)),
    height: Math.max(1, Math.round(srcHeight * scale)),
  };
}

function isHeicLikeFile(file: File): boolean {
  const type = (file.type || '').toLowerCase();
  const name = (file.name || '').toLowerCase();
  return type.includes('heic') || type.includes('heif') || /\.(heic|heif)$/i.test(name);
}

function isCanvasBlankOrUnreadable(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
): boolean {
  try {
    if (typeof ctx.getImageData !== 'function') return false;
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
  maxBytes = MAX_OUTPUT_IMAGE_BYTES,
): CompressedImage {
  const cappedMax = Math.min(MAX_OUTPUT_DIMENSION, Math.max(64, maxDimension));
  const dimensionSteps = [
    cappedMax,
    Math.min(cappedMax, 800),
    Math.min(cappedMax, 640),
    Math.min(cappedMax, 480),
  ].filter((dim, idx, arr) => dim > 0 && arr.indexOf(dim) === idx);

  const qualitySteps = [
    Math.max(0.4, Math.min(0.85, initialQuality)),
    0.65,
    0.52,
    0.4,
  ].filter((q, idx, arr) => arr.indexOf(q) === idx);

  const canvas = document.createElement('canvas');
  let lastValid: CompressedImage | null = null;

  for (const dimCap of dimensionSteps) {
    const { width, height } = computeScaledDimensions(srcWidth, srcHeight, dimCap);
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
        if (parsedPng.bytes < maxBytes) {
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
      if (parsed.bytes < maxBytes) {
        return lastValid;
      }
    }
  }

  if (lastValid && (lastValid.bytes ?? estimateBase64Bytes(lastValid.base64)) < maxBytes) {
    return lastValid;
  }
  if (lastValid) {
    throw new Error('Image file is still over 500KB after compression. Please choose a smaller photo.');
  }
  throw new Error('Failed to encode image as a valid JPEG.');
}

async function decodeAndCompressViaImageElement(
  file: File,
  maxWidth: number,
  quality: number,
  isHeic: boolean,
): Promise<CompressedImage> {
  const bitmapUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () =>
        reject(
          new Error(
            isHeic
              ? 'This browser cannot open HEIC photos directly. Please convert or save the photo as a JPEG and try again.'
              : 'Could not decode the selected image file. Please try a JPEG or PNG photo.',
          ),
        );
      el.src = bitmapUrl;
    });

    const srcWidth = img.naturalWidth || img.width || 0;
    const srcHeight = img.naturalHeight || img.height || 0;
    if (srcWidth <= 0 || srcHeight <= 0) {
      throw new Error('Selected image has zero dimensions and cannot be scanned.');
    }
    if (srcWidth * srcHeight > MAX_INPUT_PIXELS) {
      throw new Error(
        'This photo is over 50 megapixels and too large for mobile processing. Please take a standard-resolution photo or crop it first.',
      );
    }

    // Never create a full-resolution canvas: encodeSourceWithinLimit caps canvas size to <= 1024px
    return encodeSourceWithinLimit(img, srcWidth, srcHeight, maxWidth, quality, 'image/jpeg');
  } finally {
    URL.revokeObjectURL(bitmapUrl);
  }
}

export async function compressImageFile(
  file: File,
  maxWidth = MAX_OUTPUT_DIMENSION,
  quality = DEFAULT_JPEG_QUALITY,
): Promise<CompressedImage> {
  if (!file || file.size === 0) {
    throw new Error('The selected image file is empty. Please choose another photograph.');
  }
  if (file.size > MAX_INPUT_FILE_BYTES) {
    throw new Error('Photo is over 30MB. Please choose a smaller photo or capture directly with the camera.');
  }

  const isHeic = isHeicLikeFile(file);
  const hasImageMime = Boolean(file.type && file.type.startsWith('image/'));
  const hasImageExt = /\.(jpe?g|png|webp|gif|bmp|avif|heic|heif|jfif|tiff?)$/i.test(file.name || '');
  if (!hasImageMime && !isHeic && (file.type || !hasImageExt)) {
    throw new Error('Unsupported file format. Please choose a JPEG, PNG, or WebP photograph.');
  }

  const cappedMax = Math.min(MAX_OUTPUT_DIMENSION, Math.max(64, maxWidth));

  // Preferred path: decode & resize via createImageBitmap with EXIF orientation and explicit resizeWidth/resizeHeight
  // so a full-resolution 12–50MP phone image is NEVER drawn to a canvas.
  if (typeof globalThis.createImageBitmap === 'function') {
    let probe: ImageBitmap | null = null;
    let resized: ImageBitmap | null = null;
    try {
      try {
        probe = await globalThis.createImageBitmap(file, { imageOrientation: 'from-image' });
      } catch {
        probe = await globalThis.createImageBitmap(file);
      }

      const origW = probe.width || 0;
      const origH = probe.height || 0;
      if (origW <= 0 || origH <= 0) {
        throw new Error('Selected image has zero dimensions and cannot be scanned.');
      }
      if (origW * origH > MAX_INPUT_PIXELS) {
        throw new Error(
          'This photo is over 50 megapixels and too large for mobile processing. Please take a standard-resolution photo or crop it first.',
        );
      }

      const target = computeScaledDimensions(origW, origH, cappedMax);

      if (origW > target.width || origH > target.height) {
        // Free full-size probe before allocating resized bitmap
        if (typeof probe.close === 'function') probe.close();
        probe = null;

        resized = await globalThis.createImageBitmap(file, {
          resizeWidth: target.width,
          resizeHeight: target.height,
          resizeQuality: 'high',
          imageOrientation: 'from-image',
        });

        const bitmapW = resized.width || target.width;
        const bitmapH = resized.height || target.height;
        return encodeSourceWithinLimit(resized, bitmapW, bitmapH, cappedMax, quality, 'image/jpeg');
      }

      return encodeSourceWithinLimit(probe, origW, origH, cappedMax, quality, 'image/jpeg');
    } catch (err) {
      // Preserve explicit validation errors (50MP, zero dimensions, blank frame)
      if (
        err instanceof Error &&
        /(50 megapixels|zero dimensions|blank or pitch dark|over 500KB)/i.test(err.message)
      ) {
        throw err;
      }
      // Fall back to <img> + scaled <canvas> if createImageBitmap failed or unsupported
    } finally {
      if (probe && typeof probe.close === 'function') probe.close();
      if (resized && typeof resized.close === 'function') resized.close();
    }
  }

  return decodeAndCompressViaImageElement(file, cappedMax, quality, isHeic);
}

export function captureVideoFrame(
  video: HTMLVideoElement,
  maxWidth = MAX_OUTPUT_DIMENSION,
  quality = DEFAULT_JPEG_QUALITY,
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

  return encodeSourceWithinLimit(video, vw, vh, Math.min(MAX_OUTPUT_DIMENSION, maxWidth), quality, 'image/jpeg');
}

// ---------------------------------------------------------------------------
// sessionStorage Persistence for Captured Photos (survives mobile reloads)
// ---------------------------------------------------------------------------

function resolveSessionStorage(explicit?: Storage | null): Storage | null {
  if (explicit !== undefined) return explicit;
  if (typeof window === 'undefined') return null;
  try {
    return window.sessionStorage;
  } catch {
    return null;
  }
}

export function saveCapturedPhotosToSession(
  photos: ReadonlyArray<PersistedScanPhoto>,
  storageOverride?: Storage | null,
): void {
  const store = resolveSessionStorage(storageOverride);
  if (!store) return;
  try {
    const capped = photos.slice(0, MAX_SCAN_PHOTOS);
    if (capped.length === 0) {
      store.removeItem(SCAN_PHOTOS_SESSION_KEY);
      return;
    }
    store.setItem(SCAN_PHOTOS_SESSION_KEY, JSON.stringify(capped));
  } catch {
    // Ignore quota or privacy-mode storage errors
  }
}

export function loadCapturedPhotosFromSession(
  storageOverride?: Storage | null,
): PersistedScanPhoto[] {
  const store = resolveSessionStorage(storageOverride);
  if (!store) return [];
  try {
    const raw = store.getItem(SCAN_PHOTOS_SESSION_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const validOrgans = new Set<PersistedScanOrgan>(['auto', 'leaf', 'flower', 'fruit', 'bark']);
    return parsed
      .filter(
        (item): item is PersistedScanPhoto =>
          Boolean(
            item &&
              typeof item === 'object' &&
              typeof item.id === 'string' &&
              typeof item.dataUrl === 'string' &&
              typeof item.base64 === 'string' &&
              item.base64.length >= 16,
          ),
      )
      .slice(0, MAX_SCAN_PHOTOS)
      .map((item) => ({
        id: item.id,
        dataUrl: item.dataUrl,
        base64: item.base64,
        mimeType:
          item.mimeType === 'image/png' || item.mimeType === 'image/webp'
            ? item.mimeType
            : 'image/jpeg',
        bytes: typeof item.bytes === 'number' ? item.bytes : estimateBase64Bytes(item.base64),
        width: typeof item.width === 'number' ? item.width : undefined,
        height: typeof item.height === 'number' ? item.height : undefined,
        organ: validOrgans.has(item.organ) ? item.organ : 'auto',
      }));
  } catch {
    return [];
  }
}

export function clearCapturedPhotosFromSession(storageOverride?: Storage | null): void {
  const store = resolveSessionStorage(storageOverride);
  if (!store) return;
  try {
    store.removeItem(SCAN_PHOTOS_SESSION_KEY);
  } catch {
    // Ignore storage errors
  }
}
