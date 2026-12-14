import {
  getSupabaseAuthHeaders,
  isSupabaseConfigured,
  supabase,
  type SupabasePlantRow,
} from './supabase';
import { clearOwnerOfflineData, getOfflineDb } from './offlineDb';
import {
  extractStoragePathOwner,
  isPrivateStoragePhotoPath,
  isStoragePathOwnedBy,
  normalizePrivateStoragePath,
  PLANT_PHOTOS_BUCKET,
  SIGNED_URL_TTL_SECONDS,
} from './privatePhotoPath';
import { GENERIC_RETRY_ERROR_TEXT, isJsonResponse } from './apiClient';
import type { PlantHealthEntry } from '../types';

export {
  extractStoragePathOwner,
  isPrivateStoragePhotoPath,
  isStoragePathOwnedBy,
  normalizePrivateStoragePath,
  PLANT_PHOTOS_BUCKET,
  SIGNED_URL_TTL_SECONDS,
};

const SIGNED_URL_CACHE_MS = 50 * 60 * 1000; // Refresh 10 minutes before 1-hour expiry
const MAX_UPLOAD_BYTES = 3 * 1024 * 1024; // 3MB bucket cap
const MIGRATION_FLAG_PREFIX = 'plantify_photo_migration_v1_';

export type PhotoStorageFolder = 'plants' | 'scans' | 'health';

export class StorageAccessDeniedError extends Error {
  readonly code = 'FORBIDDEN_STORAGE_PATH';
  readonly statusCode = 403;

  constructor(message = 'You can only access photos stored in your own private folder.') {
    super(message);
    this.name = 'StorageAccessDeniedError';
  }
}

interface SignedCacheEntry {
  signedUrl: string;
  expiresAtMs: number;
}

// Signed URLs are strictly kept in memory only (never persisted to localStorage)
const MAX_SIGNED_URL_CACHE_ENTRIES = 500;
const signedUrlMemoryCache = new Map<string, SignedCacheEntry>();
const inflightSignRequests = new Map<string, Promise<string>>();

function setSignedUrlCacheEntry(cacheKey: string, signedUrl: string, expiresAtMs: number): void {
  if (signedUrlMemoryCache.has(cacheKey)) {
    signedUrlMemoryCache.delete(cacheKey);
  } else if (signedUrlMemoryCache.size >= MAX_SIGNED_URL_CACHE_ENTRIES) {
    const now = Date.now();
    for (const [k, entry] of signedUrlMemoryCache.entries()) {
      if (entry.expiresAtMs <= now) {
        signedUrlMemoryCache.delete(k);
      }
    }
    while (signedUrlMemoryCache.size >= MAX_SIGNED_URL_CACHE_ENTRIES) {
      const oldest = signedUrlMemoryCache.keys().next().value;
      if (oldest === undefined) break;
      signedUrlMemoryCache.delete(oldest);
    }
  }
  signedUrlMemoryCache.set(cacheKey, { signedUrl, expiresAtMs });
}

export function isBase64ImageDataUrl(value?: string | null): boolean {
  if (!value || typeof value !== 'string') return false;
  return /^data:image\/[a-zA-Z0-9+.-]+;base64,/i.test(value.trim());
}

/**
 * Identifies whether a plant photo reference belongs to the user's own uploaded/scanned photo
 * (private storage path, signed storage URL, or transient preview data URL).
 */
export function isUserOwnedPhotoRef(value?: string | null): boolean {
  if (!value || typeof value !== 'string') return false;
  const trimmed = value.trim();
  if (!trimmed) return false;
  return (
    isPrivateStoragePhotoPath(trimmed) ||
    isBase64ImageDataUrl(trimmed) ||
    trimmed.includes('/storage/v1/object/sign/')
  );
}

export function buildPrivatePhotoStoragePath(
  userId: string,
  folder: PhotoStorageFolder,
  recordId?: string,
  ext: 'jpg' | 'png' | 'webp' = 'jpg',
): string {
  const cleanUid = userId.trim();
  if (!/^[a-zA-Z0-9_-]{8,128}$/.test(cleanUid)) {
    throw new Error('Invalid user ID for private photo storage path.');
  }
  const safeRecord = (recordId || 'photo')
    .replace(/[^a-zA-Z0-9_-]/g, '')
    .slice(0, 64) || 'photo';
  const suffix = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  return `${cleanUid}/${folder}/${safeRecord}-${suffix}.${ext}`;
}

export function clearSignedPhotoUrlCache(): void {
  signedUrlMemoryCache.clear();
  inflightSignRequests.clear();
}

function decodeBase64DataUrlToBlob(dataUrl: string): { blob: Blob; ext: 'jpg' | 'png' | 'webp' } {
  const match = /^data:(image\/(?:jpeg|jpg|png|webp));base64,(.+)$/i.exec(dataUrl.trim());
  if (!match) {
    throw new Error('Only JPEG, PNG, and WebP images can be uploaded.');
  }
  const rawMime = match[1].toLowerCase().replace('image/jpg', 'image/jpeg');
  const b64 = match[2].replace(/\s+/g, '');
  const binary =
    typeof atob === 'function'
      ? atob(b64)
      : Buffer.from(b64, 'base64').toString('binary');
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  const ext: 'jpg' | 'png' | 'webp' =
    rawMime === 'image/png' ? 'png' : rawMime === 'image/webp' ? 'webp' : 'jpg';
  return {
    blob: new Blob([bytes], { type: rawMime }),
    ext,
  };
}

/**
 * Re-encodes a photo data URL via Canvas in the browser to strip EXIF/GPS metadata
 * and keep uploads compact under the private bucket size cap.
 */
export async function compressPhotoDataUrlToBlob(
  dataUrl: string,
  maxDimension = 1280,
  quality = 0.82,
): Promise<{ blob: Blob; contentType: string; ext: 'jpg' | 'png' | 'webp' }> {
  if (typeof window !== 'undefined' && typeof document !== 'undefined' && typeof Image !== 'undefined') {
    try {
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = () => reject(new Error('Failed to decode image for compression.'));
        el.src = dataUrl;
      });
      const scale = Math.min(1, maxDimension / Math.max(img.width || 1, img.height || 1));
      const width = Math.max(1, Math.round((img.width || 1) * scale));
      const height = Math.max(1, Math.round((img.height || 1) * scale));
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.drawImage(img, 0, 0, width, height);
        const jpegBlob = await new Promise<Blob | null>((resolve) => {
          canvas.toBlob((b) => resolve(b), 'image/jpeg', quality);
        });
        if (jpegBlob && jpegBlob.size > 0 && jpegBlob.size <= MAX_UPLOAD_BYTES) {
          return { blob: jpegBlob, contentType: 'image/jpeg', ext: 'jpg' };
        }
      }
    } catch {
      // Fall back to direct decoded blob
    }
  }

  const decoded = decodeBase64DataUrlToBlob(dataUrl);
  if (decoded.blob.size > MAX_UPLOAD_BYTES) {
    throw new Error('Compressed photo exceeds the 3MB private storage limit.');
  }
  return {
    blob: decoded.blob,
    contentType: decoded.blob.type || 'image/jpeg',
    ext: decoded.ext,
  };
}

export interface StorageClientLike {
  auth: {
    getUser: () => Promise<{ data: { user: { id: string } | null } }>;
  };
  storage: {
    from: (bucket: string) => {
      upload: (
        path: string,
        fileBody: Blob | ArrayBuffer | Uint8Array,
        options?: { contentType?: string; upsert?: boolean; cacheControl?: string },
      ) => Promise<{ data: { path?: string } | null; error: { message: string } | null }>;
      createSignedUrl: (
        path: string,
        expiresIn: number,
      ) => Promise<{ data: { signedUrl: string } | null; error: { message: string } | null }>;
      createSignedUrls?: (
        paths: string[],
        expiresIn: number,
      ) => Promise<{
        data: Array<{ path?: string | null; signedUrl?: string | null; error?: string | null }> | null;
        error: { message: string } | null;
      }>;
    };
  };
}

/**
 * Uploads a compressed user photo into the private `plant-photos` bucket under `<userId>/<folder>/...`
 * and returns ONLY the storage path (never a base64 string or long-lived public URL).
 */
export async function uploadPrivatePlantPhoto(params: {
  userId: string;
  dataUrl: string;
  folder: PhotoStorageFolder;
  recordId?: string;
  client?: StorageClientLike;
}): Promise<string> {
  const activeClient = (params.client ?? supabase) as StorageClientLike | null;
  if (!activeClient) {
    throw new Error('Supabase Storage is not configured.');
  }
  const { blob, contentType, ext } = await compressPhotoDataUrlToBlob(params.dataUrl);
  const storagePath = buildPrivatePhotoStoragePath(params.userId, params.folder, params.recordId, ext);
  if (!isStoragePathOwnedBy(storagePath, params.userId)) {
    throw new StorageAccessDeniedError();
  }

  const { error } = await activeClient.storage
    .from(PLANT_PHOTOS_BUCKET)
    .upload(storagePath, blob, {
      contentType,
      upsert: true,
      cacheControl: String(SIGNED_URL_TTL_SECONDS),
    });

  if (error) {
    throw new Error(error.message || 'Unable to upload photo to private storage.');
  }

  return storagePath;
}

/**
 * Resolves a private storage path (`<uid>/<folder>/<file>.jpg`) to a short-lived 1-hour signed URL.
 * Enforces owner path isolation before requesting a signed URL and caches the signed URL in memory only.
 */
export async function getSignedPlantPhotoUrl(
  storagePath: string,
  options?: {
    userId?: string;
    client?: StorageClientLike;
    fetcher?: typeof fetch;
  },
): Promise<string> {
  const normalized = normalizePrivateStoragePath(storagePath);
  if (!normalized) {
    throw new StorageAccessDeniedError('Invalid private photo path.');
  }

  const activeClient = (options?.client ?? supabase) as StorageClientLike | null;
  let activeUserId = options?.userId?.trim() || '';
  if (!activeUserId && activeClient) {
    try {
      const { data } = await activeClient.auth.getUser();
      activeUserId = data.user?.id || '';
    } catch {
      activeUserId = '';
    }
  }

  if (!activeUserId || !isStoragePathOwnedBy(normalized, activeUserId)) {
    throw new StorageAccessDeniedError();
  }

  const cacheKey = `${activeUserId}:${normalized}`;
  const cached = signedUrlMemoryCache.get(cacheKey);
  if (cached && cached.expiresAtMs > Date.now()) {
    return cached.signedUrl;
  }

  const inflight = inflightSignRequests.get(cacheKey);
  if (inflight) {
    return inflight;
  }

  const task = (async (): Promise<string> => {
    if (activeClient) {
      const { data, error } = await activeClient.storage
        .from(PLANT_PHOTOS_BUCKET)
        .createSignedUrl(normalized, SIGNED_URL_TTL_SECONDS);
        if (!error && data?.signedUrl) {
        setSignedUrlCacheEntry(cacheKey, data.signedUrl, Date.now() + SIGNED_URL_CACHE_MS);
        return data.signedUrl;
      }
    }

    // Fallback to authenticated server signing endpoint (still strictly user-token / RLS-scoped)
    const doFetch = options?.fetcher ?? fetch;
    const authHeaders = await getSupabaseAuthHeaders();
    if (!authHeaders.Authorization) {
      throw new StorageAccessDeniedError('Authentication required to view private plant photos.');
    }
    const resp = await doFetch(
      `/api/storage/signed-url?path=${encodeURIComponent(normalized)}`,
      {
        method: 'GET',
        headers: {
          Accept: 'application/json',
          Authorization: authHeaders.Authorization,
        },
      },
    );
    if (!isJsonResponse(resp)) {
      throw new Error(GENERIC_RETRY_ERROR_TEXT);
    }
    const body = (await resp.json().catch(() => null)) as
      | { ok?: boolean; data?: { signedUrl?: string }; error?: { message?: string } }
      | null;
    if (!resp.ok || !body?.ok || !body.data?.signedUrl) {
      if (resp.status === 403) {
        throw new StorageAccessDeniedError(body?.error?.message);
      }
      throw new Error(body?.error?.message || GENERIC_RETRY_ERROR_TEXT);
    }

    setSignedUrlCacheEntry(cacheKey, body.data.signedUrl, Date.now() + SIGNED_URL_CACHE_MS);
    return body.data.signedUrl;
  })().finally(() => {
    inflightSignRequests.delete(cacheKey);
  });

  inflightSignRequests.set(cacheKey, task);
  return task;
}

/**
 * Batch-signs all uncached private plant photo paths owned by `userId` in ONE network request
 * and warms `signedUrlMemoryCache` so `PlantImage` cards render without N+1 signing calls.
 */
export async function prefetchSignedPlantPhotoUrls(
  rawPaths: Array<string | null | undefined>,
  options?: {
    userId?: string;
    client?: StorageClientLike;
    fetcher?: typeof fetch;
  },
): Promise<Record<string, string>> {
  const activeClient = (options?.client ?? supabase) as StorageClientLike | null;
  let activeUserId = options?.userId?.trim() || '';
  if (!activeUserId && activeClient) {
    try {
      const { data } = await activeClient.auth.getUser();
      activeUserId = data.user?.id || '';
    } catch {
      activeUserId = '';
    }
  }
  if (!activeUserId) return {};

  const now = Date.now();
  const result: Record<string, string> = {};
  const missing: string[] = [];
  const seen = new Set<string>();

  for (const raw of rawPaths) {
    const normalized = normalizePrivateStoragePath(raw);
    if (!normalized || seen.has(normalized)) continue;
    if (!isStoragePathOwnedBy(normalized, activeUserId)) continue;
    seen.add(normalized);

    const cacheKey = `${activeUserId}:${normalized}`;
    const cached = signedUrlMemoryCache.get(cacheKey);
    if (cached && cached.expiresAtMs > now) {
      result[normalized] = cached.signedUrl;
      continue;
    }
    if (!inflightSignRequests.has(cacheKey)) {
      missing.push(normalized);
    }
  }

  if (missing.length === 0) return result;

  const batchPaths = missing.slice(0, 100);
  const expiresAtMs = Date.now() + SIGNED_URL_CACHE_MS;

  // Prefer direct Supabase batch createSignedUrls when available on client
  const bucketApi = activeClient?.storage.from(PLANT_PHOTOS_BUCKET);
  if (bucketApi && typeof bucketApi.createSignedUrls === 'function') {
    try {
      const { data, error } = await bucketApi.createSignedUrls(batchPaths, SIGNED_URL_TTL_SECONDS);
      if (!error && Array.isArray(data)) {
        for (let i = 0; i < data.length; i += 1) {
          const entry = data[i];
          const itemPath = normalizePrivateStoragePath(entry?.path) || batchPaths[i];
          const signedUrl = entry?.signedUrl || '';
          if (itemPath && signedUrl && isStoragePathOwnedBy(itemPath, activeUserId)) {
            setSignedUrlCacheEntry(`${activeUserId}:${itemPath}`, signedUrl, expiresAtMs);
            result[itemPath] = signedUrl;
          }
        }
        return result;
      }
    } catch {
      // Fall through to server batch signing endpoint
    }
  }

  try {
    const doFetch = options?.fetcher ?? fetch;
    const authHeaders = await getSupabaseAuthHeaders();
    if (!authHeaders.Authorization) return result;

    const resp = await doFetch('/api/storage/signed-urls', {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
        Authorization: authHeaders.Authorization,
      },
      body: JSON.stringify({ paths: batchPaths }),
    });
    if (!resp.ok || !isJsonResponse(resp)) return result;

    const body = (await resp.json().catch(() => null)) as
      | { ok?: boolean; data?: { signedUrls?: Record<string, string> } }
      | null;
    const signedUrls = body?.ok ? body.data?.signedUrls : undefined;
    if (signedUrls && typeof signedUrls === 'object') {
      for (const [p, signedUrl] of Object.entries(signedUrls)) {
        const normalized = normalizePrivateStoragePath(p);
        if (normalized && typeof signedUrl === 'string' && signedUrl && isStoragePathOwnedBy(normalized, activeUserId)) {
          setSignedUrlCacheEntry(`${activeUserId}:${normalized}`, signedUrl, expiresAtMs);
          result[normalized] = signedUrl;
        }
      }
    }
  } catch {
    // Non-blocking: individual PlantImage cards will still fall back cleanly
  }

  return result;
}

export interface LegacyBase64MigrationSummary {
  migratedPlantRows: number;
  migratedExtraPhotos: number;
  migratedHealthPhotos: number;
  strippedBase64Count: number;
  skipped: boolean;
}

/**
 * One-time per-user migration that moves legacy base64 `data:image/...` photos out of
 * `plants.image_url` and `localStorage` into the private `plant-photos` bucket and stores
 * only the storage path going forward.
 */
export async function migrateLegacyBase64PhotosOnce<
  TExtra extends { photoDataUrl?: string },
>(params: {
  userId: string;
  plantRows: SupabasePlantRow[];
  extrasMap: Record<string, TExtra>;
  healthHistory: PlantHealthEntry[];
  supportsImageUrlColumn: boolean;
  onUpdatePlantImageUrl: (plantId: string, storagePath: string) => Promise<void>;
  onPersistExtrasMap: (nextExtras: Record<string, TExtra>) => void;
  onPersistHealthHistory: (nextHealth: PlantHealthEntry[]) => void;
}): Promise<LegacyBase64MigrationSummary> {
  const { userId, plantRows, extrasMap, healthHistory } = params;
  const flagKey = `${MIGRATION_FLAG_PREFIX}${userId}`;

  const hasAnyBase64 =
    plantRows.some((r) => isBase64ImageDataUrl(r.image_url)) ||
    Object.values(extrasMap).some((e) => isBase64ImageDataUrl(e?.photoDataUrl)) ||
    healthHistory.some((h) => isBase64ImageDataUrl(h.photoDataUrl));

  const alreadyFlagged =
    typeof window !== 'undefined' &&
    Boolean(window.localStorage) &&
    window.localStorage.getItem(flagKey) === 'done';

  if (alreadyFlagged && !hasAnyBase64) {
    return {
      migratedPlantRows: 0,
      migratedExtraPhotos: 0,
      migratedHealthPhotos: 0,
      strippedBase64Count: 0,
      skipped: true,
    };
  }

  if (!hasAnyBase64) {
    if (typeof window !== 'undefined' && window.localStorage) {
      try {
        window.localStorage.setItem(flagKey, 'done');
      } catch {
        // ignore quota errors
      }
    }
    return {
      migratedPlantRows: 0,
      migratedExtraPhotos: 0,
      migratedHealthPhotos: 0,
      strippedBase64Count: 0,
      skipped: true,
    };
  }

  if (!isSupabaseConfigured || !supabase) {
    return {
      migratedPlantRows: 0,
      migratedExtraPhotos: 0,
      migratedHealthPhotos: 0,
      strippedBase64Count: 0,
      skipped: true,
    };
  }

  let migratedPlantRows = 0;
  let migratedExtraPhotos = 0;
  let migratedHealthPhotos = 0;
  let strippedBase64Count = 0;
  let allSucceeded = true;

  const nextExtras: Record<string, TExtra> = { ...extrasMap };
  let extrasChanged = false;

  // 1. Migrate legacy base64 stored in plants.image_url
  for (const row of plantRows) {
    if (!isBase64ImageDataUrl(row.image_url)) continue;
    try {
      const storagePath = await uploadPrivatePlantPhoto({
        userId,
        dataUrl: row.image_url!,
        folder: 'plants',
        recordId: row.id,
      });
      if (params.supportsImageUrlColumn) {
        await params.onUpdatePlantImageUrl(row.id, storagePath);
      }
      nextExtras[row.id] = {
        ...(nextExtras[row.id] || ({} as TExtra)),
        photoDataUrl: storagePath,
      };
      extrasChanged = true;
      migratedPlantRows += 1;
    } catch {
      allSucceeded = false;
    }
  }

  // 2. Migrate legacy base64 stored in localStorage plant extras
  for (const [plantId, extra] of Object.entries(nextExtras)) {
    if (!extra || !isBase64ImageDataUrl(extra.photoDataUrl)) continue;
    try {
      const storagePath = await uploadPrivatePlantPhoto({
        userId,
        dataUrl: extra.photoDataUrl!,
        folder: 'plants',
        recordId: plantId,
      });
      if (params.supportsImageUrlColumn) {
        await params.onUpdatePlantImageUrl(plantId, storagePath);
      }
      nextExtras[plantId] = {
        ...extra,
        photoDataUrl: storagePath,
      };
      extrasChanged = true;
      migratedExtraPhotos += 1;
    } catch {
      // Strip base64 from localStorage even if upload failed so localStorage never keeps raw base64
      const copy = { ...extra };
      delete copy.photoDataUrl;
      nextExtras[plantId] = copy;
      extrasChanged = true;
      strippedBase64Count += 1;
      allSucceeded = false;
    }
  }

  if (extrasChanged) {
    params.onPersistExtrasMap(nextExtras);
  }

  // 3. Migrate legacy base64 stored in localStorage health history
  let healthChanged = false;
  const nextHealth: PlantHealthEntry[] = [];
  for (const entry of healthHistory) {
    if (!isBase64ImageDataUrl(entry.photoDataUrl)) {
      nextHealth.push(entry);
      continue;
    }
    try {
      const storagePath = await uploadPrivatePlantPhoto({
        userId,
        dataUrl: entry.photoDataUrl!,
        folder: 'health',
        recordId: entry.id,
      });
      nextHealth.push({
        ...entry,
        photoDataUrl: storagePath,
      });
      healthChanged = true;
      migratedHealthPhotos += 1;
    } catch {
      const { photoDataUrl: _omit, ...rest } = entry;
      nextHealth.push(rest);
      healthChanged = true;
      strippedBase64Count += 1;
      allSucceeded = false;
    }
  }

  if (healthChanged) {
    params.onPersistHealthHistory(nextHealth);
  }

  if (allSucceeded && typeof window !== 'undefined' && window.localStorage) {
    try {
      window.localStorage.setItem(flagKey, 'done');
    } catch {
      // ignore
    }
  }

  return {
    migratedPlantRows,
    migratedExtraPhotos,
    migratedHealthPhotos,
    strippedBase64Count,
    skipped: false,
  };
}

/**
 * Completely clears browser caches, IndexedDB, sessionStorage, localStorage,
 * and in-memory signed URL caches (used on account deletion).
 */
export async function wipeAllClientCachesAndStorage(userId?: string): Promise<void> {
  clearSignedPhotoUrlCache();

  if (userId) {
    try {
      await clearOwnerOfflineData(userId);
    } catch {
      // Non-blocking
    }
  }

  // Delete Dexie offline IndexedDB database
  try {
    const db = getOfflineDb();
    if (db) {
      await db.delete();
    }
  } catch {
    // Non-blocking
  }

  // Delete any remaining Cache Storage entries (PWA / static / runtime caches)
  if (typeof caches !== 'undefined' && typeof caches.keys === 'function') {
    try {
      const cacheKeys = await caches.keys();
      await Promise.all(cacheKeys.map((key) => caches.delete(key)));
    } catch {
      // Non-blocking
    }
  }

  if (typeof window !== 'undefined') {
    try {
      window.sessionStorage?.clear();
    } catch {
      // ignore
    }
    try {
      window.localStorage?.clear();
    } catch {
      // ignore
    }
  }
}
