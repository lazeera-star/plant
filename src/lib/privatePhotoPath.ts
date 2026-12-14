export const PLANT_PHOTOS_BUCKET = 'plant-photos';
export const SIGNED_URL_TTL_SECONDS = 3600; // 1 hour short-lived signed URLs

const STORAGE_URI_PREFIX = /^storage:\/\/plant-photos\//i;
const VALID_STORAGE_PATH_RX =
  /^[a-zA-Z0-9_-]{8,128}\/(plants|scans|health)\/[a-zA-Z0-9._-]{1,160}\.(jpe?g|png|webp)$/i;

/**
 * Strips an optional `storage://plant-photos/` prefix and validates that the path
 * is a safe canonical `<uid>/<folder>/<filename>.<ext>` private storage path.
 */
export function normalizePrivateStoragePath(value?: string | null): string | null {
  if (!value || typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  if (
    trimmed.startsWith('http://') ||
    trimmed.startsWith('https://') ||
    trimmed.startsWith('data:') ||
    trimmed.startsWith('blob:') ||
    trimmed.startsWith('/')
  ) {
    return null;
  }
  const stripped = trimmed.replace(STORAGE_URI_PREFIX, '');
  if (
    stripped.includes('..') ||
    stripped.includes('\\') ||
    stripped.includes('?') ||
    stripped.includes('#') ||
    /\s/.test(stripped)
  ) {
    return null;
  }
  if (!VALID_STORAGE_PATH_RX.test(stripped)) {
    return null;
  }
  return stripped;
}

export function isPrivateStoragePhotoPath(value?: string | null): boolean {
  return normalizePrivateStoragePath(value) !== null;
}

export function extractStoragePathOwner(storagePath?: string | null): string | null {
  const normalized = normalizePrivateStoragePath(storagePath);
  if (!normalized) return null;
  const slashIdx = normalized.indexOf('/');
  return slashIdx > 0 ? normalized.slice(0, slashIdx) : null;
}

export function isStoragePathOwnedBy(
  storagePath: string | null | undefined,
  userId: string | null | undefined,
): boolean {
  if (!userId || !userId.trim()) return false;
  const owner = extractStoragePathOwner(storagePath);
  return owner !== null && owner === userId.trim();
}
