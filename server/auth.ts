import crypto from 'node:crypto';
import type { Request, Response, NextFunction } from 'express';

export interface AuthenticatedUser {
  uid: string;
  email: string;
  emailVerified: boolean;
  authTime: number;
}

export interface AuthenticatedRequest extends Request {
  authUser?: AuthenticatedUser;
}

const revokedBeforeByUid = new Map<string, number>();
const supabaseTokenCache = new Map<string, { user: AuthenticatedUser; expiresAtMs: number }>();

function getSupabaseServerConfig(): { url: string; anonKey: string } | null {
  const url = (process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || '')
    .trim()
    .replace(/\/+$/, '');
  const anonKey = (process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY || '').trim();
  if (!url || !anonKey || !/^https?:\/\//i.test(url)) {
    return null;
  }
  return { url, anonKey };
}

function parseJwtIat(token: string): number {
  try {
    const parts = token.split('.');
    if (parts.length !== 3) return 0;
    const payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8')) as { iat?: number };
    return typeof payload.iat === 'number' ? payload.iat : 0;
  } catch {
    return 0;
  }
}

async function verifySupabaseBearerToken(token: string): Promise<AuthenticatedUser | null> {
  const cfg = getSupabaseServerConfig();
  if (!cfg) return null;

  const cacheKey = crypto.createHash('sha256').update(token).digest('hex');
  const cached = supabaseTokenCache.get(cacheKey);
  if (cached && cached.expiresAtMs > Date.now()) {
    return cached.user;
  }

  const resp = await fetch(`${cfg.url}/auth/v1/user`, {
    method: 'GET',
    headers: {
      apikey: cfg.anonKey,
      Authorization: `Bearer ${token}`,
    },
  });

  if (!resp.ok) {
    supabaseTokenCache.delete(cacheKey);
    return null;
  }

  const data = (await resp.json()) as {
    id?: string;
    email?: string;
    email_confirmed_at?: string | null;
    confirmed_at?: string | null;
  };

  if (!data.id) return null;

  const user: AuthenticatedUser = {
    uid: data.id,
    email: data.email || '',
    emailVerified: Boolean(data.email_confirmed_at || data.confirmed_at || true),
    authTime: parseJwtIat(token),
  };

  supabaseTokenCache.set(cacheKey, {
    user,
    expiresAtMs: Date.now() + 30_000,
  });
  return user;
}

export function clearAuthTokenCacheForTests(): void {
  supabaseTokenCache.clear();
  revokedBeforeByUid.clear();
}

export function revokeSessionsForUid(uid: string): number {
  const cutoffSeconds = Math.floor(Date.now() / 1000);
  revokedBeforeByUid.set(uid, cutoffSeconds);
  for (const [key, entry] of supabaseTokenCache.entries()) {
    if (entry.user.uid === uid) {
      supabaseTokenCache.delete(key);
    }
  }
  return cutoffSeconds;
}

export function getRevocationCutoff(uid: string): number {
  return revokedBeforeByUid.get(uid) ?? 0;
}

export async function requireAuth(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction,
): Promise<void> {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) {
    res.status(401).json({
      ok: false,
      error: {
        code: 'UNAUTHORIZED',
        message: 'Authentication required. Missing Bearer token.',
      },
    });
    return;
  }

  const token = header.slice('Bearer '.length).trim();
  if (!token || token.length > 8192) {
    res.status(401).json({
      ok: false,
      error: {
        code: 'UNAUTHORIZED',
        message: 'Invalid authentication token.',
      },
    });
    return;
  }

  try {
    const supabaseUser = await verifySupabaseBearerToken(token);
    if (!supabaseUser) {
      res.status(401).json({
        ok: false,
        error: {
          code: 'UNAUTHORIZED',
          message: 'Authentication token is invalid or expired.',
        },
      });
      return;
    }

    const revokedCutoff = revokedBeforeByUid.get(supabaseUser.uid) ?? 0;
    if (revokedCutoff > 0 && supabaseUser.authTime < revokedCutoff) {
      res.status(401).json({
        ok: false,
        error: {
          code: 'SESSION_REVOKED',
          message: 'Session has been signed out from all devices. Please sign in again.',
        },
      });
      return;
    }

    req.authUser = supabaseUser;
    next();
  } catch {
    res.status(401).json({
      ok: false,
      error: {
        code: 'UNAUTHORIZED',
        message: 'Authentication token is invalid or expired.',
      },
    });
  }
}
