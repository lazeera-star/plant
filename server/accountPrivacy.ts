import {
  isPrivateStoragePhotoPath,
  isStoragePathOwnedBy,
  normalizePrivateStoragePath,
  PLANT_PHOTOS_BUCKET,
  SIGNED_URL_TTL_SECONDS,
} from '../src/lib/privatePhotoPath.ts';

export class AccountPrivacyError extends Error {
  readonly statusCode: number;
  readonly code: string;

  constructor(statusCode: number, code: string, message: string) {
    super(message);
    this.name = 'AccountPrivacyError';
    this.statusCode = statusCode;
    this.code = code;
  }
}

interface SupabaseAnonConfig {
  url: string;
  anonKey: string;
}

/**
 * Strictly reads ONLY public Supabase URL + anon key.
 * Never uses or expects a service role key — every query, storage operation, and RPC
 * runs with the authenticated user's own Bearer JWT so PostgreSQL RLS & Storage RLS apply.
 */
function requireSupabaseAnonConfig(): SupabaseAnonConfig {
  const url = (process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || '')
    .trim()
    .replace(/\/+$/, '');
  const anonKey = (process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY || '').trim();
  if (!url || !anonKey || !/^https?:\/\//i.test(url)) {
    throw new AccountPrivacyError(
      503,
      'SUPABASE_NOT_CONFIGURED',
      'Supabase is not configured on the server.',
    );
  }
  return { url, anonKey };
}

function buildUserSupabaseHeaders(anonKey: string, authHeader?: string): Record<string, string> {
  const auth = (authHeader || '').trim();
  if (!auth.startsWith('Bearer ')) {
    throw new AccountPrivacyError(401, 'UNAUTHORIZED', 'Authentication is required.');
  }
  return {
    apikey: anonKey,
    Authorization: auth,
    Accept: 'application/json',
    'Content-Type': 'application/json',
  };
}

function encodeStorageObjectPath(storagePath: string): string {
  return storagePath
    .split('/')
    .map((seg) => encodeURIComponent(seg))
    .join('/');
}

/**
 * Signs a short-lived (~1 hour) URL for a private storage object strictly inside
 * the authenticated user's own `<uid>/...` folder. Rejects any cross-user path with 403.
 */
export async function createUserSignedPhotoUrl(params: {
  userId: string;
  authHeader?: string;
  storagePath: string;
  expiresInSeconds?: number;
  fetcher?: typeof fetch;
}): Promise<{ path: string; signedUrl: string; expiresIn: number }> {
  const normalized = normalizePrivateStoragePath(params.storagePath);
  if (!normalized) {
    throw new AccountPrivacyError(
      400,
      'INVALID_STORAGE_PATH',
      'Invalid private photo storage path.',
    );
  }

  if (!isStoragePathOwnedBy(normalized, params.userId)) {
    throw new AccountPrivacyError(
      403,
      'FORBIDDEN_STORAGE_PATH',
      'You can only read photos stored under your own account folder.',
    );
  }

  const cfg = requireSupabaseAnonConfig();
  const headers = buildUserSupabaseHeaders(cfg.anonKey, params.authHeader);
  const doFetch = params.fetcher ?? fetch;
  const ttl = Math.max(60, Math.min(3600, Math.round(params.expiresInSeconds ?? SIGNED_URL_TTL_SECONDS)));

  const resp = await doFetch(
    `${cfg.url}/storage/v1/object/sign/${encodeURIComponent(PLANT_PHOTOS_BUCKET)}/${encodeStorageObjectPath(normalized)}`,
    {
      method: 'POST',
      headers,
      body: JSON.stringify({ expiresIn: ttl }),
    },
  );

  if (resp.status === 401 || resp.status === 403) {
    throw new AccountPrivacyError(
      403,
      'FORBIDDEN_STORAGE_PATH',
      'Storage policy rejected access to this photo path.',
    );
  }
  if (resp.status === 404) {
    throw new AccountPrivacyError(404, 'PHOTO_NOT_FOUND', 'Plant photo was not found in private storage.');
  }
  if (!resp.ok) {
    const errText = await resp.text().catch(() => '');
    throw new AccountPrivacyError(
      502,
      'STORAGE_SIGN_FAILED',
      errText.slice(0, 200) || 'Unable to generate signed URL for plant photo.',
    );
  }

  const payload = (await resp.json().catch(() => null)) as
    | { signedURL?: string; signedUrl?: string }
    | null;
  const rawSigned = payload?.signedURL || payload?.signedUrl || '';
  if (!rawSigned) {
    throw new AccountPrivacyError(502, 'STORAGE_SIGN_FAILED', 'Signed URL response was empty.');
  }

  const absoluteSignedUrl = /^https?:\/\//i.test(rawSigned)
    ? rawSigned
    : `${cfg.url}/storage/v1${rawSigned.startsWith('/') ? '' : '/'}${rawSigned}`;

  return {
    path: normalized,
    signedUrl: absoluteSignedUrl,
    expiresIn: ttl,
  };
}

/**
 * Signs a batch of up to 100 short-lived (~1 hour) URLs in ONE Supabase Storage round-trip.
 * Strictly validates every single path is owned by `params.userId` before signing anything.
 */
export async function createUserSignedPhotoUrlsBatch(params: {
  userId: string;
  authHeader?: string;
  storagePaths: string[];
  expiresInSeconds?: number;
  fetcher?: typeof fetch;
}): Promise<{ signedUrls: Record<string, string>; expiresIn: number }> {
  const uniqueNormalized: string[] = [];
  const seen = new Set<string>();

  for (const rawPath of params.storagePaths.slice(0, 100)) {
    const normalized = normalizePrivateStoragePath(rawPath);
    if (!normalized) {
      throw new AccountPrivacyError(
        400,
        'INVALID_STORAGE_PATH',
        'One or more private photo storage paths are invalid.',
      );
    }
    if (!isStoragePathOwnedBy(normalized, params.userId)) {
      throw new AccountPrivacyError(
        403,
        'FORBIDDEN_STORAGE_PATH',
        'You can only read photos stored under your own account folder.',
      );
    }
    if (!seen.has(normalized)) {
      seen.add(normalized);
      uniqueNormalized.push(normalized);
    }
  }

  const ttl = Math.max(60, Math.min(3600, Math.round(params.expiresInSeconds ?? SIGNED_URL_TTL_SECONDS)));
  if (uniqueNormalized.length === 0) {
    return { signedUrls: {}, expiresIn: ttl };
  }

  const cfg = requireSupabaseAnonConfig();
  const headers = buildUserSupabaseHeaders(cfg.anonKey, params.authHeader);
  const doFetch = params.fetcher ?? fetch;

  const resp = await doFetch(
    `${cfg.url}/storage/v1/object/sign/${encodeURIComponent(PLANT_PHOTOS_BUCKET)}`,
    {
      method: 'POST',
      headers,
      body: JSON.stringify({ expiresIn: ttl, paths: uniqueNormalized }),
    },
  );

  if (resp.status === 401 || resp.status === 403) {
    throw new AccountPrivacyError(
      403,
      'FORBIDDEN_STORAGE_PATH',
      'Storage policy rejected access to one or more photo paths.',
    );
  }

  if (resp.ok) {
    const payload = (await resp.json().catch(() => null)) as
      | Array<{ path?: string; signedURL?: string; signedUrl?: string; error?: string | null }>
      | null;
    if (Array.isArray(payload)) {
      const signedUrls: Record<string, string> = {};
      for (let i = 0; i < payload.length; i += 1) {
        const entry = payload[i];
        const rawSigned = entry?.signedURL || entry?.signedUrl || '';
        const itemPath = normalizePrivateStoragePath(entry?.path) || uniqueNormalized[i];
        if (!rawSigned || !itemPath || !isStoragePathOwnedBy(itemPath, params.userId)) continue;
        signedUrls[itemPath] = /^https?:\/\//i.test(rawSigned)
          ? rawSigned
          : `${cfg.url}/storage/v1${rawSigned.startsWith('/') ? '' : '/'}${rawSigned}`;
      }
      return { signedUrls, expiresIn: ttl };
    }
  }

  // Fallback for older Storage proxies that only expose single-object signing
  const signedUrls: Record<string, string> = {};
  const results = await Promise.allSettled(
    uniqueNormalized.map((storagePath) =>
      createUserSignedPhotoUrl({
        userId: params.userId,
        authHeader: params.authHeader,
        storagePath,
        expiresInSeconds: ttl,
        fetcher: doFetch,
      }),
    ),
  );
  for (const r of results) {
    if (r.status === 'fulfilled') {
      signedUrls[r.value.path] = r.value.signedUrl;
    }
  }
  return { signedUrls, expiresIn: ttl };
}

interface StorageListItem {
  name?: string;
  id?: string | null;
  metadata?: Record<string, unknown> | null;
}

/**
 * Recursively lists all object paths inside `<userId>/...` in the private `plant-photos` bucket
 * using ONLY the caller's own Supabase JWT (RLS-scoped).
 */
export async function listUserPrivateStoragePaths(params: {
  userId: string;
  authHeader?: string;
  fetcher?: typeof fetch;
}): Promise<string[]> {
  const cfg = requireSupabaseAnonConfig();
  const headers = buildUserSupabaseHeaders(cfg.anonKey, params.authHeader);
  const doFetch = params.fetcher ?? fetch;
  const cleanUid = params.userId.trim();
  if (!cleanUid) return [];

  const collected = new Set<string>();
  const prefixesToVisit: string[] = [
    cleanUid,
    `${cleanUid}/plants`,
    `${cleanUid}/scans`,
    `${cleanUid}/health`,
  ];
  const visitedPrefixes = new Set<string>();

  while (prefixesToVisit.length > 0 && visitedPrefixes.size < 32) {
    const prefix = prefixesToVisit.shift()!;
    if (visitedPrefixes.has(prefix)) continue;
    visitedPrefixes.add(prefix);

    let offset = 0;
    const limit = 100;
    for (let page = 0; page < 20; page += 1) {
      const resp = await doFetch(
        `${cfg.url}/storage/v1/object/list/${encodeURIComponent(PLANT_PHOTOS_BUCKET)}`,
        {
          method: 'POST',
          headers,
          body: JSON.stringify({
            prefix,
            limit,
            offset,
            sortBy: { column: 'name', order: 'asc' },
          }),
        },
      );

      if (resp.status === 404 || resp.status === 400) {
        // Bucket or subfolder does not exist yet
        break;
      }
      if (resp.status === 401 || resp.status === 403) {
        throw new AccountPrivacyError(
          403,
          'STORAGE_ACCESS_DENIED',
          'Unable to list private plant photos with current session.',
        );
      }
      if (!resp.ok) {
        break;
      }

      const items = (await resp.json().catch(() => [])) as StorageListItem[];
      if (!Array.isArray(items) || items.length === 0) break;

      for (const item of items) {
        const name = typeof item.name === 'string' ? item.name.trim() : '';
        if (!name || name === '.emptyFolderPlaceholder') continue;
        const fullPath = `${prefix}/${name}`;
        // Subfolder entries in Supabase Storage list have id === null && metadata === null
        const isFolder = item.id === null && !item.metadata;
        if (isFolder) {
          if (fullPath.startsWith(`${cleanUid}/`) && !visitedPrefixes.has(fullPath)) {
            prefixesToVisit.push(fullPath);
          }
        } else if (fullPath.startsWith(`${cleanUid}/`)) {
          collected.add(fullPath);
        }
      }

      if (items.length < limit) break;
      offset += limit;
    }
  }

  return Array.from(collected).sort();
}

/**
 * Deletes every file inside the authenticated user's own `<userId>/...` folder
 * in the private `plant-photos` bucket using ONLY their own Bearer token.
 */
export async function deleteAllUserPrivateStorageFiles(params: {
  userId: string;
  authHeader?: string;
  fetcher?: typeof fetch;
}): Promise<{ deletedPaths: string[] }> {
  const cfg = requireSupabaseAnonConfig();
  const headers = buildUserSupabaseHeaders(cfg.anonKey, params.authHeader);
  const doFetch = params.fetcher ?? fetch;
  const cleanUid = params.userId.trim();

  const paths = await listUserPrivateStoragePaths(params);
  // Extra defense-in-depth guard: only ever remove paths strictly inside `${cleanUid}/`
  const ownedPaths = paths.filter((p) => p.startsWith(`${cleanUid}/`) && !p.includes('..'));
  if (ownedPaths.length === 0) {
    return { deletedPaths: [] };
  }

  const deletedPaths: string[] = [];
  const batchSize = 100;
  for (let i = 0; i < ownedPaths.length; i += batchSize) {
    const batch = ownedPaths.slice(i, i + batchSize);
    const resp = await doFetch(
      `${cfg.url}/storage/v1/object/${encodeURIComponent(PLANT_PHOTOS_BUCKET)}`,
      {
        method: 'DELETE',
        headers,
        body: JSON.stringify({ prefixes: batch }),
      },
    );

    if (resp.status === 401 || resp.status === 403) {
      throw new AccountPrivacyError(
        403,
        'STORAGE_DELETE_DENIED',
        'Storage policy rejected deleting files for this account.',
      );
    }
    if (!resp.ok && resp.status !== 404) {
      const errText = await resp.text().catch(() => '');
      throw new AccountPrivacyError(
        502,
        'STORAGE_DELETE_FAILED',
        errText.slice(0, 200) || 'Unable to delete private plant photos.',
      );
    }
    deletedPaths.push(...batch);
  }

  return { deletedPaths };
}

async function fetchRlsTableRows(params: {
  cfg: SupabaseAnonConfig;
  headers: Record<string, string>;
  table: string;
  query: string;
  required?: boolean;
  fetcher: typeof fetch;
}): Promise<unknown[]> {
  const resp = await params.fetcher(
    `${params.cfg.url}/rest/v1/${params.table}?${params.query}`,
    {
      method: 'GET',
      headers: params.headers,
    },
  );

  if (resp.status === 404) {
    return [];
  }

  if (!resp.ok) {
    const bodyText = await resp.text().catch(() => '');
    const lower = bodyText.toLowerCase();
    // Optional tables or columns from newer migrations may not exist yet in older Supabase instances
    if (
      !params.required &&
      (lower.includes('pgrst205') ||
        lower.includes('42p01') ||
        lower.includes('does not exist') ||
        lower.includes('could not find the table'))
    ) {
      return [];
    }
    if (resp.status === 401 || resp.status === 403) {
      throw new AccountPrivacyError(403, 'RLS_DENIED', `Not authorized to read ${params.table}.`);
    }
    if (params.required) {
      throw new AccountPrivacyError(
        502,
        'EXPORT_QUERY_FAILED',
        `Unable to export ${params.table} rows.`,
      );
    }
    return [];
  }

  const data = (await resp.json().catch(() => [])) as unknown;
  return Array.isArray(data) ? data : [];
}

export interface UserDataExportPayload {
  schemaVersion: string;
  exportedAt: string;
  account: {
    id: string;
    email: string;
  };
  profile: unknown | null;
  plants: unknown[];
  photoPaths: string[];
  careGuidesCache: unknown[];
  knowledgeChunks: unknown[];
  geminiDailyUsage: unknown[];
  invites?: unknown[];
  pushSubscriptions?: unknown[];
}

/**
 * Gathers ONLY the logged-in user's RLS-scoped rows across every user table plus
 * their private storage photo paths into one JSON export payload.
 */
export async function exportAuthenticatedUserData(params: {
  userId: string;
  userEmail: string;
  authHeader?: string;
  fetcher?: typeof fetch;
}): Promise<UserDataExportPayload> {
  const cfg = requireSupabaseAnonConfig();
  const headers = buildUserSupabaseHeaders(cfg.anonKey, params.authHeader);
  const doFetch = params.fetcher ?? fetch;
  const uidEnc = encodeURIComponent(params.userId);

  const [
    profileRows,
    plantsRows,
    careGuidesRows,
    knowledgeChunksRows,
    geminiUsageRows,
    legacyGeminiUsageRows,
    inviteRows,
    pushSubscriptionRows,
    storagePaths,
  ] = await Promise.all([
    fetchRlsTableRows({
      cfg,
      headers,
      table: 'profiles',
      query: `select=*&id=eq.${uidEnc}`,
      required: false,
      fetcher: doFetch,
    }),
    fetchRlsTableRows({
      cfg,
      headers,
      table: 'plants',
      query: `select=*&user_id=eq.${uidEnc}&order=created_at.asc`,
      required: true,
      fetcher: doFetch,
    }),
    fetchRlsTableRows({
      cfg,
      headers,
      table: 'plant_care_guides_cache',
      query: `select=id,plant_key,common_name,scientific_name,language,guide,sources,updated_at&user_id=eq.${uidEnc}`,
      required: false,
      fetcher: doFetch,
    }),
    fetchRlsTableRows({
      cfg,
      headers,
      table: 'plant_knowledge_chunks',
      query: `select=id,plant_id,content,metadata,updated_at&user_id=eq.${uidEnc}`,
      required: false,
      fetcher: doFetch,
    }),
    fetchRlsTableRows({
      cfg,
      headers,
      table: 'gemini_usage',
      query: `select=day,count,updated_at&user_id=eq.${uidEnc}&order=day.desc`,
      required: false,
      fetcher: doFetch,
    }),
    fetchRlsTableRows({
      cfg,
      headers,
      table: 'gemini_daily_usage',
      query: `select=usage_date,request_count,updated_at&user_id=eq.${uidEnc}&order=usage_date.desc`,
      required: false,
      fetcher: doFetch,
    }),
    fetchRlsTableRows({
      cfg,
      headers,
      table: 'invites',
      query: `select=code,used_at,created_at&used_by=eq.${uidEnc}`,
      required: false,
      fetcher: doFetch,
    }),
    fetchRlsTableRows({
      cfg,
      headers,
      table: 'push_subscriptions',
      query: `select=id,endpoint,platform,is_standalone,timezone,quiet_hours_enabled,vacation_mode,updated_at&user_id=eq.${uidEnc}`,
      required: false,
      fetcher: doFetch,
    }),
    listUserPrivateStoragePaths({
      userId: params.userId,
      authHeader: params.authHeader,
      fetcher: doFetch,
    }).catch(() => [] as string[]),
  ]);

  const combinedGeminiUsage =
    geminiUsageRows.length > 0 ? geminiUsageRows : legacyGeminiUsageRows;

  const photoPathSet = new Set<string>(storagePaths);
  for (const row of plantsRows) {
    const imgUrl = (row as { image_url?: unknown })?.image_url;
    if (typeof imgUrl === 'string' && isPrivateStoragePhotoPath(imgUrl)) {
      const normalized = normalizePrivateStoragePath(imgUrl);
      if (normalized && isStoragePathOwnedBy(normalized, params.userId)) {
        photoPathSet.add(normalized);
      }
    }
  }

  return {
    schemaVersion: '1.0',
    exportedAt: new Date().toISOString(),
    account: {
      id: params.userId,
      email: params.userEmail,
    },
    profile: profileRows[0] ?? null,
    plants: plantsRows,
    photoPaths: Array.from(photoPathSet).sort(),
    careGuidesCache: careGuidesRows,
    knowledgeChunks: knowledgeChunksRows,
    geminiDailyUsage: combinedGeminiUsage,
    invites: inviteRows,
    pushSubscriptions: pushSubscriptionRows,
  };
}

/**
 * Deletes the logged-in user's account without using a service role key:
 *   (a) deletes the user's own storage files under `<uid>/...` via Storage API with their JWT
 *   (b) calls SECURITY DEFINER RPC `delete_my_account()` with their JWT to delete `auth.users`
 *       where `id = auth.uid()` (cascading to all user tables via ON DELETE CASCADE).
 */
export async function deleteAuthenticatedUserAccount(params: {
  userId: string;
  authHeader?: string;
  fetcher?: typeof fetch;
}): Promise<{ deletedUserId: string; deletedStorageFilesCount: number; accountDeleted: true }> {
  const cfg = requireSupabaseAnonConfig();
  const headers = buildUserSupabaseHeaders(cfg.anonKey, params.authHeader);
  const doFetch = params.fetcher ?? fetch;

  // Step (a): Delete user's own storage files through the Storage API with their token
  const { deletedPaths } = await deleteAllUserPrivateStorageFiles({
    userId: params.userId,
    authHeader: params.authHeader,
    fetcher: doFetch,
  });

  // Step (b): Call SECURITY DEFINER SQL function delete_my_account() with their token
  const rpcResp = await doFetch(`${cfg.url}/rest/v1/rpc/delete_my_account`, {
    method: 'POST',
    headers,
    body: JSON.stringify({}),
  });

  if (rpcResp.status === 401 || rpcResp.status === 403) {
    throw new AccountPrivacyError(
      403,
      'DELETE_ACCOUNT_UNAUTHORIZED',
      'Your session is no longer authorized to delete this account. Please sign in again.',
    );
  }
  if (!rpcResp.ok) {
    const errText = await rpcResp.text().catch(() => '');
    throw new AccountPrivacyError(
      502,
      'DELETE_ACCOUNT_FAILED',
      errText.slice(0, 240) ||
        'Unable to complete account deletion. Ensure the delete_my_account() SQL function is deployed.',
    );
  }

  return {
    deletedUserId: params.userId,
    deletedStorageFilesCount: deletedPaths.length,
    accountDeleted: true,
  };
}
