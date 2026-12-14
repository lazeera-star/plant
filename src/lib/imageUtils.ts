export interface CompressedImage {
  dataUrl: string;
  base64: string;
  mimeType: 'image/jpeg';
  bytes?: number;
  width?: number;
  height?: number;
}

export function stripBase64DataHeader(value: string): string {
  return String(value || '')
    .replace(/^data:[^;]+;base64,/i, '')
    .replace(/\s+/g, '')
    .trim();
}

function estimateBase64Bytes(base64: string): number {
  const padding = base64.endsWith('==') ? 2 : base64.endsWith('=') ? 1 : 0;
  return Math.max(0, Math.floor((base64.length * 3) / 4) - padding);
}

export async function compressImageFile(
  file: File,
  maxWidth = 1024,
  quality = 0.75,
): Promise<CompressedImage> {
  if (file.type && !file.type.startsWith('image/')) {
    throw new Error('Unsupported file format. Please choose an image photograph.');
  }

  const bitmapUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Could not decode the selected image file.'));
      el.src = bitmapUrl;
    });

    const srcWidth = Math.max(1, img.naturalWidth || img.width || 1);
    const srcHeight = Math.max(1, img.naturalHeight || img.height || 1);
    const scale = Math.min(1, maxWidth / srcWidth);
    const width = Math.max(1, Math.round(srcWidth * scale));
    const height = Math.max(1, Math.round(srcHeight * scale));

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas compression unavailable.');
    ctx.drawImage(img, 0, 0, width, height);

    const dataUrl = canvas.toDataURL('image/jpeg', quality);
    const base64 = stripBase64DataHeader(dataUrl);
    return {
      dataUrl,
      base64,
      mimeType: 'image/jpeg',
      bytes: estimateBase64Bytes(base64),
      width,
      height,
    };
  } finally {
    URL.revokeObjectURL(bitmapUrl);
  }
}

export function captureVideoFrame(
  video: HTMLVideoElement,
  maxWidth = 1024,
  quality = 0.75,
): CompressedImage {
  const vw = video.videoWidth || 1280;
  const vh = video.videoHeight || 720;
  if (video.readyState < 2 || vw === 0 || vh === 0) {
    throw new Error('Camera feed is still warming up. Please wait a moment and try capturing again.');
  }

  const scale = Math.min(1, maxWidth / vw);
  const width = Math.max(1, Math.round(vw * scale));
  const height = Math.max(1, Math.round(vh * scale));

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Camera capture failed.');
  ctx.drawImage(video, 0, 0, width, height);

  const dataUrl = canvas.toDataURL('image/jpeg', quality);
  const base64 = stripBase64DataHeader(dataUrl);
  return {
    dataUrl,
    base64,
    mimeType: 'image/jpeg',
    bytes: estimateBase64Bytes(base64),
    width,
    height,
  };
}

