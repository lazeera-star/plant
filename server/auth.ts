import crypto from 'node:crypto';
import type { Request, Response, NextFunction } from 'express';
import { BoundedTtlCache } from './boundedCache.ts';
import { DEMO_TOKEN_PREFIX, verifyDemoSessionToken } from './demoOtp.ts';
import { BetaInviteError } from './invites.ts';

export interface AuthenticatedUser {
  uid: string;
  email: string;
  emailVerified: boolean;
  authTime: number;
  provider?: string;
  providers?: string[];
  isOAuthUser?: boolean;
  isDemo?: boolean;
  inviteCode?: string;
  displayName?: string;
}

export interface AuthenticatedRequest extends Request {
  authUser?: AuthenticatedUser;
}

export class AuthServiceError extends Error {
  readonly statusCode: number;
  readonly code: string;
  readonly retryable: boolean;

  constructor(statusCode: number, code: string, message: string, retryable = true) {
    super(message);
    this.name = 'AuthServiceError';
    this.statusCode = statusCode;
    this.code = code;
    this.retryable = retryable;
  }
}

export const AUTH_VERIFY_TIMEOUT_MS = 5000;
const TOKEN_CACHE_TTL_MS = 30_000;
const BETA_AUTH_CACHE_TTL_MS = 5 * 60_000;
const REVOCATION_CACHE_TTL_MS = 24 * 60 * 60_000;
const MAX_AUTH_CACHE_ENTRIES = 2_000;

const revokedBeforeByUid = new BoundedTtlCache<string, number>({
  maxEntries: MAX_AUTH_CACHE_ENTRIES,
  defaultTtlMs: REVOCATION_CACHE_TTL_MS,
});
const supabaseTokenCache = new BoundedTtlCache<string, AuthenticatedUser>({
  maxEntries: MAX_AUTH_CACHE_ENTRIES,
  defaultTtlMs: TOKEN_CACHE_TTL_MS,
});
const betaAuthorizedByUid = new BoundedTtlCache<string, boolean>({
  maxEntries: MAX_AUTH_CACHE_ENTRIES,
  defaultTtlMs: BETA_AUTH_CACHE_TTL_MS,
});
const revokedTokens = new BoundedTtlCache<string, boolean>({
  maxEntries: MAX_AUTH_CACHE_ENTRIES,
  defaultTtlMs: REVOCATION_CACHE_TTL_MS,
});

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

export function markUserBetaAuthorized(uid: string): void {
  if (!uid) return;
  betaAuthorizedByUid.set(uid, true, BETA_AUTH_CACHE_TTL_MS);
}

export function clearUserBetaAuthorized(uid: string): void {
  betaAuthorizedByUid.delete(uid);
}

export function isUserBetaAuthorizedCached(uid: string): boolean {
  return betaAuthorizedByUid.get(uid) === true;
}

export async function verifySupabaseBearerToken(
  token: string,
  timeoutMs = AUTH_VERIFY_TIMEOUT_MS,
): Promise<AuthenticatedUser | null> {
  const cfg = getSupabaseServerConfig();
  if (!cfg) return null;

  const cacheKey = crypto.createHash('sha256').update(token).digest('hex');
  const cached = supabaseTokenCache.get(cacheKey);
  if (cached) {
    return cached;
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  let resp: globalThis.Response;
  try {
    resp = await fetch(`${cfg.url}/auth/v1/user`, {
      method: 'GET',
      headers: {
        apikey: cfg.anonKey,
        Authorization: `Bearer ${token}`,
      },
      signal: controller.signal,
    });
  } catch (err) {
    if (err instanceof Error && (err.name === 'AbortError' || err.name === 'TimeoutError')) {
      throw new AuthServiceError(
        503,
        'AUTH_SERVICE_TIMEOUT',
        'Authentication service timed out. Please try again.',
        true,
      );
    }
    throw new AuthServiceError(
      503,
      'AUTH_SERVICE_UNAVAILABLE',
      'Unable to reach authentication service right now. Please try again.',
      true,
    );
  } finally {
    clearTimeout(timer);
  }

  if (resp.status >= 500) {
    throw new AuthServiceError(
      503,
      'AUTH_SERVICE_UNAVAILABLE',
      'Authentication service is temporarily unavailable. Please try again.',
      true,
    );
  }

  if (!resp.ok) {
    supabaseTokenCache.delete(cacheKey);
    return null;
  }

  const data = (await resp.json()) as {
    id?: string;
    email?: string;
    email_confirmed_at?: string | null;
    confirmed_at?: string | null;
    app_metadata?: {
      provider?: string;
      providers?: unknown[];
    };
    user_metadata?: {
      full_name?: string;
      name?: string;
      invite_code?: string;
    };
    identities?: Array<{
      provider?: string;
    }>;
  };

  if (!data.id) return null;

  const appProvider =
    typeof data.app_metadata?.provider === 'string'
      ? data.app_metadata.provider.trim().toLowerCase()
      : '';
  const appProviders = Array.isArray(data.app_metadata?.providers)
    ? data.app_metadata.providers.map((p) => String(p).trim().toLowerCase()).filter(Boolean)
    : [];
  const identityProviders = Array.isArray(data.identities)
    ? data.identities
        .map((entry) => (typeof entry?.provider === 'string' ? entry.provider.trim().toLowerCase() : ''))
        .filter(Boolean)
    : [];
  const allProviders = Array.from(
    new Set([...appProviders, ...identityProviders, ...(appProvider ? [appProvider] : [])]),
  );
  const primaryProvider = appProvider || allProviders[0] || undefined;
  const isOAuthUser =
    allProviders.length > 0 &&
    allProviders.some((p) => p !== 'email' && p !== 'phone') &&
    !allProviders.includes('email');

  const inviteCode =
    typeof data.user_metadata?.invite_code === 'string' && data.user_metadata.invite_code.trim()
      ? data.user_metadata.invite_code.trim()
      : undefined;
  const displayName =
    typeof data.user_metadata?.full_name === 'string' && data.user_metadata.full_name.trim()
      ? data.user_metadata.full_name.trim()
      : typeof data.user_metadata?.name === 'string' && data.user_metadata.name.trim()
      ? data.user_metadata.name.trim()
      : undefined;

  const user: AuthenticatedUser = {
    uid: data.id,
    email: data.email || '',
    emailVerified: Boolean(data.email_confirmed_at || data.confirmed_at),
    authTime: parseJwtIat(token),
    ...(primaryProvider ? { provider: primaryProvider } : {}),
    ...(allProviders.length > 0 ? { providers: allProviders } : {}),
    isOAuthUser,
    ...(inviteCode ? { inviteCode } : {}),
    ...(displayName ? { displayName } : {}),
  };

  supabaseTokenCache.set(cacheKey, user, TOKEN_CACHE_TTL_MS);
  return user;
}

export function clearAuthTokenCacheForTests(): void {
  supabaseTokenCache.clear();
  revokedBeforeByUid.clear();
  revokedTokens.clear();
  betaAuthorizedByUid.clear();
}

export function revokeBearerToken(token: string): void {
  if (!token) return;
  const tokenHash = crypto.createHash('sha256').update(token).digest('hex');
  revokedTokens.set(tokenHash, true, REVOCATION_CACHE_TTL_MS);
  supabaseTokenCache.delete(tokenHash);
}

export function revokeSessionsForUid(uid: string): number {
  const cutoffSeconds = Math.floor(Date.now() / 1000);
  revokedBeforeByUid.set(uid, cutoffSeconds, REVOCATION_CACHE_TTL_MS);
  betaAuthorizedByUid.delete(uid);
  supabaseTokenCache.deleteWhere((user) => user.uid === uid);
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
    if (token.startsWith(DEMO_TOKEN_PREFIX)) {
      const demoClaims = verifyDemoSessionToken(token);
      if (!demoClaims) {
        res.status(401).json({
          ok: false,
          error: {
            code: 'UNAUTHORIZED',
            message: 'Demo session token is invalid or expired. Please verify a new demo OTP.',
          },
        });
        return;
      }

      const tokenHash = crypto.createHash('sha256').update(token).digest('hex');
      const revokedCutoff = revokedBeforeByUid.get(demoClaims.uid) ?? 0;
      if (revokedTokens.get(tokenHash) || (revokedCutoff > 0 && demoClaims.iat < revokedCutoff)) {
        res.status(401).json({
          ok: false,
          error: {
            code: 'SESSION_REVOKED',
            message: 'Demo session has been signed out. Please verify a new demo OTP.',
          },
        });
        return;
      }

      req.authUser = {
        uid: demoClaims.uid,
        email: demoClaims.email,
        emailVerified: true,
        authTime: demoClaims.iat,
        provider: 'demo_otp',
        providers: ['demo_otp'],
        isOAuthUser: false,
        isDemo: true,
        ...(demoClaims.displayName ? { displayName: demoClaims.displayName } : {}),
      };
      next();
      return;
    }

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
  } catch (err) {
    if (err instanceof AuthServiceError) {
      res.status(err.statusCode).json({
        ok: false,
        error: {
          code: err.code,
          message: err.message,
          retryable: err.retryable,
        },
      });
      return;
    }
    if (err instanceof BetaInviteError) {
      res.status(err.statusCode).json({
        ok: false,
        error: {
          code: err.code,
          message: err.message,
          retryable: err.statusCode >= 500,
        },
      });
      return;
    }
    res.status(401).json({
      ok: false,
      error: {
        code: 'UNAUTHORIZED',
        message: 'Authentication token is invalid or expired.',
      },
    });
  }
}
