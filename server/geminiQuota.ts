import type { NextFunction, Response as ExpressResponse } from 'express';
import type { AuthenticatedRequest } from './auth.ts';

export const DEFAULT_USER_DAILY_GEMINI_LIMIT = 30;
export const DEFAULT_GLOBAL_DAILY_GEMINI_LIMIT = 300;

export interface GeminiQuotaConfig {
  userDailyLimit: number;
  globalDailyLimit: number;
  now: () => number;
  fetcher: (input: string | URL, init?: RequestInit) => Promise<globalThis.Response>;
}

const runtimeConfig: GeminiQuotaConfig = {
  userDailyLimit: DEFAULT_USER_DAILY_GEMINI_LIMIT,
  globalDailyLimit: DEFAULT_GLOBAL_DAILY_GEMINI_LIMIT,
  now: () => Date.now(),
  fetcher: (input, init) => fetch(input, init),
};

// In-memory global daily cap + per-user fallback when Supabase RPC is unavailable (e.g. tests or pre-migration)
const MAX_FALLBACK_USER_COUNTERS = 2_000;
let globalDailyCounter = { day: '', count: 0 };
const userDailyFallbackCounters = new Map<string, number>();

function setBoundedUserFallbackCounter(key: string, value: number, dayKey: string): void {
  if (userDailyFallbackCounters.has(key)) {
    userDailyFallbackCounters.delete(key);
  } else if (userDailyFallbackCounters.size >= MAX_FALLBACK_USER_COUNTERS) {
    for (const k of Array.from(userDailyFallbackCounters.keys())) {
      if (!k.startsWith(`${dayKey}:`)) {
        userDailyFallbackCounters.delete(k);
      }
    }
    while (userDailyFallbackCounters.size >= MAX_FALLBACK_USER_COUNTERS) {
      const oldest = userDailyFallbackCounters.keys().next().value;
      if (oldest === undefined) break;
      userDailyFallbackCounters.delete(oldest);
    }
  }
  userDailyFallbackCounters.set(key, value);
}

export function configureGeminiQuotaForTests(overrides?: Partial<GeminiQuotaConfig>): void {
  runtimeConfig.userDailyLimit = overrides?.userDailyLimit ?? DEFAULT_USER_DAILY_GEMINI_LIMIT;
  runtimeConfig.globalDailyLimit = overrides?.globalDailyLimit ?? DEFAULT_GLOBAL_DAILY_GEMINI_LIMIT;
  runtimeConfig.now = overrides?.now ?? (() => Date.now());
  runtimeConfig.fetcher = overrides?.fetcher ?? ((input, init) => fetch(input, init));
}

export function resetGeminiQuotaForTests(): void {
  globalDailyCounter = { day: '', count: 0 };
  userDailyFallbackCounters.clear();
  configureGeminiQuotaForTests();
}

function getUtcDayKey(nowMs: number): string {
  return new Date(nowMs).toISOString().slice(0, 10);
}

function secondsUntilNextUtcMidnight(nowMs: number): number {
  const d = new Date(nowMs);
  const nextMidnightMs = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1, 0, 0, 0, 0);
  return Math.max(1, Math.ceil((nextMidnightMs - nowMs) / 1000));
}

function getSupabaseRestConfig(): { url: string; anonKey: string } | null {
  const url = (process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || '')
    .trim()
    .replace(/\/+$/, '');
  const anonKey = (process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY || '').trim();
  if (!url || !anonKey || !/^https?:\/\//i.test(url)) return null;
  return { url, anonKey };
}

export interface QuotaCheckResult {
  allowed: boolean;
  scope: 'ok' | 'user_daily' | 'global_daily';
  currentCount: number;
  limit: number;
  retryAfterSeconds: number;
  source: 'supabase_rpc' | 'memory_fallback' | 'global_cap';
  message?: string;
}

interface SupabaseQuotaRpcRow {
  allowed?: boolean;
  current_count?: number;
  daily_limit?: number;
  reset_at?: string;
}

async function trySupabaseAtomicQuotaRpc(params: {
  rpcName: 'consume_gemini_daily_quota' | 'consume_gemini_global_daily_quota';
  authHeader?: string;
  body: Record<string, number>;
  fallbackLimit: number;
}): Promise<{ allowed: boolean; currentCount: number; limit: number; retryAfterSeconds?: number } | null> {
  const cfg = getSupabaseRestConfig();
  if (!cfg || !params.authHeader) return null;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 3500);
  try {
    const resp = await runtimeConfig.fetcher(`${cfg.url}/rest/v1/rpc/${params.rpcName}`, {
      method: 'POST',
      headers: {
        apikey: cfg.anonKey,
        Authorization: params.authHeader,
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify(params.body),
      signal: controller.signal,
    });

    if (!resp.ok) {
      return null;
    }

    const payload = (await resp.json()) as SupabaseQuotaRpcRow | SupabaseQuotaRpcRow[];
    const row = Array.isArray(payload) ? payload[0] : payload;
    if (!row || typeof row.allowed !== 'boolean') {
      return null;
    }

    let retryAfterSeconds: number | undefined;
    if (typeof row.reset_at === 'string') {
      const resetMs = Date.parse(row.reset_at);
      if (Number.isFinite(resetMs)) {
        retryAfterSeconds = Math.max(1, Math.ceil((resetMs - runtimeConfig.now()) / 1000));
      }
    }

    return {
      allowed: row.allowed,
      currentCount: Number(row.current_count) || 0,
      limit: Number(row.daily_limit) || params.fallbackLimit,
      retryAfterSeconds,
    };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export async function consumeGeminiDailyQuota(params: {
  userId: string;
  authHeader?: string;
}): Promise<QuotaCheckResult> {
  const nowMs = runtimeConfig.now();
  const dayKey = getUtcDayKey(nowMs);
  const defaultRetryAfter = secondsUntilNextUtcMidnight(nowMs);

  // Roll over global daily counter on UTC day change
  if (globalDailyCounter.day !== dayKey) {
    globalDailyCounter = { day: dayKey, count: 0 };
    for (const k of Array.from(userDailyFallbackCounters.keys())) {
      if (!k.startsWith(`${dayKey}:`)) {
        userDailyFallbackCounters.delete(k);
      }
    }
  }

  // 1. Check in-memory global daily cap fast-path before burning user quota
  if (globalDailyCounter.count >= runtimeConfig.globalDailyLimit) {
    return {
      allowed: false,
      scope: 'global_daily',
      currentCount: globalDailyCounter.count,
      limit: runtimeConfig.globalDailyLimit,
      retryAfterSeconds: defaultRetryAfter,
      source: 'global_cap',
      message:
        'Daily AI capacity has been reached for today. Please try again tomorrow after midnight UTC.',
    };
  }

  // 2. Atomically increment per-user daily quota in Supabase (table with RLS + atomic RPC)
  const rpcResult = await trySupabaseAtomicQuotaRpc({
    rpcName: 'consume_gemini_daily_quota',
    authHeader: params.authHeader,
    body: { p_daily_limit: runtimeConfig.userDailyLimit },
    fallbackLimit: runtimeConfig.userDailyLimit,
  });

  const fallbackKey = `${dayKey}:${params.userId}`;

  if (rpcResult) {
    setBoundedUserFallbackCounter(fallbackKey, rpcResult.currentCount, dayKey);
    if (!rpcResult.allowed) {
      return {
        allowed: false,
        scope: 'user_daily',
        currentCount: rpcResult.currentCount,
        limit: rpcResult.limit,
        retryAfterSeconds: rpcResult.retryAfterSeconds ?? defaultRetryAfter,
        source: 'supabase_rpc',
        message: `You've reached your daily AI limit (${rpcResult.limit} requests/day). Your quota resets automatically tomorrow.`,
      };
    }

    // 2b. Optional persistent global daily cap via Supabase RPC (survives restarts & multi-instance)
    const globalRpcResult = await trySupabaseAtomicQuotaRpc({
      rpcName: 'consume_gemini_global_daily_quota',
      authHeader: params.authHeader,
      body: { p_global_limit: runtimeConfig.globalDailyLimit },
      fallbackLimit: runtimeConfig.globalDailyLimit,
    });
    if (globalRpcResult) {
      globalDailyCounter.count = Math.max(globalDailyCounter.count, globalRpcResult.currentCount);
      if (!globalRpcResult.allowed) {
        return {
          allowed: false,
          scope: 'global_daily',
          currentCount: globalRpcResult.currentCount,
          limit: globalRpcResult.limit,
          retryAfterSeconds: globalRpcResult.retryAfterSeconds ?? defaultRetryAfter,
          source: 'global_cap',
          message:
            'Daily AI capacity has been reached for today. Please try again tomorrow after midnight UTC.',
        };
      }
    } else {
      globalDailyCounter.count += 1;
    }

    return {
      allowed: true,
      scope: 'ok',
      currentCount: rpcResult.currentCount,
      limit: rpcResult.limit,
      retryAfterSeconds: 0,
      source: 'supabase_rpc',
    };
  }

  // 3. Fallback atomic in-memory enforcement when Supabase RPC is unavailable
  const current = userDailyFallbackCounters.get(fallbackKey) ?? 0;
  if (current >= runtimeConfig.userDailyLimit) {
    return {
      allowed: false,
      scope: 'user_daily',
      currentCount: current,
      limit: runtimeConfig.userDailyLimit,
      retryAfterSeconds: defaultRetryAfter,
      source: 'memory_fallback',
      message: `You've reached your daily AI limit (${runtimeConfig.userDailyLimit} requests/day). Your quota resets automatically tomorrow.`,
    };
  }

  const nextCount = current + 1;
  setBoundedUserFallbackCounter(fallbackKey, nextCount, dayKey);
  globalDailyCounter.count += 1;

  return {
    allowed: true,
    scope: 'ok',
    currentCount: nextCount,
    limit: runtimeConfig.userDailyLimit,
    retryAfterSeconds: 0,
    source: 'memory_fallback',
  };
}

export async function geminiDailyQuotaMiddleware(
  req: AuthenticatedRequest,
  res: ExpressResponse,
  next: NextFunction,
): Promise<void> {
  const uid = req.authUser?.uid;
  if (!uid) {
    res.status(401).json({
      ok: false,
      error: {
        code: 'UNAUTHORIZED',
        message: 'Authentication required.',
      },
    });
    return;
  }

  const result = await consumeGeminiDailyQuota({
    userId: uid,
    authHeader: req.headers.authorization,
  });

  res.setHeader('X-RateLimit-Limit', String(result.limit));
  res.setHeader('X-RateLimit-Remaining', String(Math.max(0, result.limit - result.currentCount)));

  if (!result.allowed) {
    res.setHeader('Retry-After', String(result.retryAfterSeconds));
    res.status(429).json({
      ok: false,
      error: {
        code: result.scope === 'global_daily' ? 'GLOBAL_DAILY_QUOTA_EXCEEDED' : 'DAILY_QUOTA_EXCEEDED',
        message:
          result.message ||
          "You've reached your daily AI limit. Please try again tomorrow.",
        retryable: false,
        retryAfterSeconds: result.retryAfterSeconds,
      },
    });
    return;
  }

  next();
}
