import crypto from 'node:crypto';
import { GoogleGenAI } from '@google/genai';
import {
  classifyGeminiError,
  FRIENDLY_BUSY_MESSAGE,
  GeminiServiceError,
  is503OverloadError,
} from './geminiErrors.ts';
import { isSafePublicHttpUrl, sanitizeText } from './security.ts';

/**
 * Single ordered Free-Tier Gemini model fallback chain (no extra env vars):
 *  1. Primary Flash-class model (multimodal + Google Search grounding): 'gemini-4-hydrogen'
 *  2. Secondary Flash-Lite fallback (multimodal + text): 'gemini-3.5-flash-lite'
 */
export const GEMINI_MODELS = {
  primary: 'gemini-4-hydrogen',
  flashLite: 'gemini-3.5-flash-lite',
  multimodalChain: ['gemini-4-hydrogen', 'gemini-3.5-flash-lite'] as readonly string[],
  textOnlyChain: ['gemini-4-hydrogen', 'gemini-3.5-flash-lite'] as readonly string[],
  embeddingChain: ['gemini-embedding-2', 'gemini-embedding-001'] as readonly string[],
  embeddingDimensions: 768,
} as const;

/** Primary model alias preserved for tests and telemetry */
export const GEMINI_MODEL = GEMINI_MODELS.primary;
export const GEMINI_EMBEDDING_DIMENSIONS = GEMINI_MODELS.embeddingDimensions;

export const GEMINI_TIMEOUT_MS = 25_000;
export const GEMINI_DEFAULT_DEADLINE_MS = 22_000;
export const GEMINI_MAX_RETRIES = 3;
export const GEMINI_CIRCUIT_BREAKER_THRESHOLD = 3;
export const GEMINI_CIRCUIT_BREAKER_PAUSE_MS = 30_000;

export function hasConfiguredGeminiKey(): string | null {
  const k = process.env.GEMINI_API_KEY?.trim();
  if (!k || k === 'MY_GEMINI_API_KEY' || k.length < 10) {
    return null;
  }
  return k;
}

export function getGeminiClient(): GoogleGenAI {
  const apiKey = hasConfiguredGeminiKey();
  if (!apiKey) {
    throw new GeminiServiceError(
      503,
      'GEMINI_KEY_MISSING_OR_INVALID',
      'AI service credentials need attention in server settings.',
      { retryable: false, rawDetail: 'GEMINI_API_KEY missing or placeholder' },
    );
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

export function logGeminiCall(
  step: string,
  details?: Record<string, unknown>,
  model: string = GEMINI_MODEL,
): void {
  const suffix = details ? ` ${JSON.stringify(details)}` : '';
  console.info(`[Gemini] model=${model} step=${step}${suffix}`);
}

// ---------------------------------------------------------------------------
// Shared Circuit Breaker State (pauses new calls for 30s after 3 consecutive 503s)
// ---------------------------------------------------------------------------
interface CircuitBreakerState {
  consecutive503s: number;
  openUntilMs: number;
}

const circuitState: CircuitBreakerState = {
  consecutive503s: 0,
  openUntilMs: 0,
};
const modelQuotaCooldownUntil = new Map<string, number>();
let searchGroundingCooldownUntil = 0;

let sleepImpl: (ms: number) => Promise<void> = (ms) =>
  new Promise((resolve) => setTimeout(resolve, ms));
let randomImpl: () => number = () => Math.random();
let nowImpl: () => number = () => Date.now();

/**
 * Test-only hook to make backoff/circuit-breaker unit tests fast and deterministic.
 */
export function configureGeminiRuntimeForTests(overrides?: {
  sleep?: (ms: number) => Promise<void>;
  random?: () => number;
  now?: () => number;
}): void {
  sleepImpl = overrides?.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
  randomImpl = overrides?.random ?? (() => Math.random());
  nowImpl = overrides?.now ?? (() => Date.now());
}

export function resetGeminiCircuitBreaker(): void {
  circuitState.consecutive503s = 0;
  circuitState.openUntilMs = 0;
  modelQuotaCooldownUntil.clear();
  searchGroundingCooldownUntil = 0;
}

export function isSearchGroundingInCooldown(): boolean {
  return searchGroundingCooldownUntil > nowImpl();
}

export function markSearchGroundingRateLimited(cooldownMs = 30 * 60_000): void {
  searchGroundingCooldownUntil = Math.max(searchGroundingCooldownUntil, nowImpl() + Math.max(1_000, cooldownMs));
}

export function getGeminiCircuitBreakerState(): {
  consecutive503s: number;
  isOpen: boolean;
  remainingMs: number;
} {
  const remainingMs = Math.max(0, circuitState.openUntilMs - nowImpl());
  return {
    consecutive503s: circuitState.consecutive503s,
    isOpen: remainingMs > 0,
    remainingMs,
  };
}

function computeBackoffDelayMs(attemptIndex: number, retryAfterMs?: number): number {
  if (retryAfterMs && retryAfterMs > 0) {
    return Math.min(10_000, retryAfterMs);
  }
  // Exponential backoff with jitter: ~1s, ~2s, ~4s
  const baseMs = 1000 * Math.pow(2, attemptIndex);
  const jitterFactor = 0.8 + randomImpl() * 0.4; // 0.8x to 1.2x
  return Math.round(baseMs * jitterFactor);
}

export type GeminiThinkingLevel = 'minimal' | 'low' | 'medium' | 'high';

export interface GeminiFailureLogEntry {
  id: string;
  timestamp: string;
  step: string;
  model: string;
  attempt: number;
  code: string;
  statusCode: number;
  errorName: string;
  errorCauseCode: string;
  elapsedMs: number;
  requestBodyBytes: number;
  thinkingSetting: string;
}

const MAX_GEMINI_FAILURE_LOGS = 10;
const recentGeminiFailureLogs: GeminiFailureLogEntry[] = [];

export function getRecentGeminiFailureLogs(): GeminiFailureLogEntry[] {
  return structuredClone(recentGeminiFailureLogs);
}

export function clearGeminiFailureLogsForTests(): void {
  recentGeminiFailureLogs.length = 0;
}

function recordGeminiFailureLog(entry: Omit<GeminiFailureLogEntry, 'id' | 'timestamp'>): void {
  recentGeminiFailureLogs.unshift({
    id: crypto.randomUUID(),
    timestamp: new Date(nowImpl()).toISOString(),
    ...entry,
  });
  if (recentGeminiFailureLogs.length > MAX_GEMINI_FAILURE_LOGS) {
    recentGeminiFailureLogs.length = MAX_GEMINI_FAILURE_LOGS;
  }
}

function extractErrorName(err: unknown): string {
  if (err instanceof Error && err.name) return err.name;
  if (err && typeof err === 'object' && 'name' in err && typeof (err as { name?: unknown }).name === 'string') {
    return (err as { name: string }).name;
  }
  return typeof err;
}

function extractErrorCauseCode(err: unknown): string {
  const errObj = err as { code?: unknown; cause?: { code?: unknown; errno?: unknown } } | null;
  if (errObj?.cause && typeof errObj.cause === 'object') {
    if (typeof errObj.cause.code === 'string' && errObj.cause.code) return errObj.cause.code;
    if (typeof errObj.cause.code === 'number') return String(errObj.cause.code);
  }
  if (typeof errObj?.code === 'string' && errObj.code) return errObj.code;
  return 'none';
}

/**
 * Estimates serialized request payload size in bytes without logging or copying image contents.
 */
export function estimateRequestBodyBytes(contents: unknown, config?: Record<string, unknown>): number {
  const seen = new WeakSet<object>();
  const measure = (val: unknown, depth: number): number => {
    if (depth > 8 || val === null || val === undefined) return 4;
    if (typeof val === 'string') return Buffer.byteLength(val, 'utf8') + 2;
    if (typeof val === 'number' || typeof val === 'boolean') return 8;
    if (typeof val !== 'object') return 0;
    if (val instanceof AbortSignal) return 0;
    if (seen.has(val)) return 0;
    seen.add(val);
    if (Array.isArray(val)) {
      let total = 2;
      for (const item of val) total += measure(item, depth + 1) + 1;
      return total;
    }
    let total = 2;
    for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
      if (k === 'abortSignal') continue;
      total += k.length + 4 + measure(v, depth + 1);
    }
    return total;
  };
  return measure(contents, 0) + (config ? measure(config, 0) : 0);
}

/**
 * Builds model-safe thinkingConfig so gemini-4-hydrogen NEVER receives thinkingBudget or "minimal"
 * (which causes HTTP 400), while allowing "minimal" on gemini-3.5-flash-lite.
 */
export function resolveThinkingConfigForModel(
  model: string,
  baseConfig?: Record<string, unknown>,
  thinkingLevelByModel?: Partial<Record<string, GeminiThinkingLevel>>,
): { config: Record<string, unknown>; thinkingSetting: string } {
  const merged: Record<string, unknown> = { ...(baseConfig || {}) };
  const rawThinking = (merged.thinkingConfig || {}) as Record<string, unknown>;
  const requestedLevel =
    thinkingLevelByModel?.[model] ??
    (typeof rawThinking.thinkingLevel === 'string'
      ? (rawThinking.thinkingLevel.toLowerCase() as GeminiThinkingLevel)
      : undefined);

  const isHydrogen4 = model.toLowerCase().startsWith('gemini-4');
  const isFlashLite35 = model.toLowerCase() === 'gemini-3.5-flash-lite';

  // Always strip snake_case thinking_budget and never send thinkingBudget to gemini-4-*
  const cleanedThinking: Record<string, unknown> = { ...rawThinking };
  delete cleanedThinking.thinking_budget;
  if (isHydrogen4) {
    delete cleanedThinking.thinkingBudget;
  }

  let effectiveLevel: GeminiThinkingLevel | undefined = requestedLevel;
  if (isHydrogen4 && effectiveLevel === 'minimal') {
    // gemini-4-hydrogen rejects "minimal" with HTTP 400; clamp safely to "low"
    effectiveLevel = 'low';
  }
  if (!isFlashLite35 && effectiveLevel === 'minimal') {
    effectiveLevel = 'low';
  }

  if (effectiveLevel) {
    cleanedThinking.thinkingLevel = effectiveLevel;
    merged.thinkingConfig = cleanedThinking;
    return { config: merged, thinkingSetting: `level:${effectiveLevel}` };
  }

  if (Object.keys(cleanedThinking).length > 0) {
    merged.thinkingConfig = cleanedThinking;
    const budget = typeof cleanedThinking.thinkingBudget === 'number' ? `budget:${cleanedThinking.thinkingBudget}` : 'custom';
    return { config: merged, thinkingSetting: budget };
  }

  delete merged.thinkingConfig;
  return { config: merged, thinkingSetting: 'default' };
}

export interface CallGeminiParams {
  step: string;
  contents: unknown;
  config?: Record<string, unknown>;
  /**
   * 'multimodal' uses [primary, flashLite]; 'text' uses [primary, flashLite].
   */
  mode?: 'multimodal' | 'text';
  /** Maximum retries after the initial attempt (default 3). */
  maxRetries?: number;
  /** Overall deadline budget for all retries in milliseconds (default 22000ms). */
  deadlineMs?: number;
  /** Optional cap for a single model attempt so a stalled primary fails over fast. */
  perAttemptTimeoutMs?: number;
  /** Optional per-model thinking level (e.g. { 'gemini-4-hydrogen': 'low', 'gemini-3.5-flash-lite': 'minimal' }). */
  thinkingLevelByModel?: Partial<Record<string, GeminiThinkingLevel>>;
  logMeta?: Record<string, unknown>;
}

export interface CallGeminiResult {
  response: unknown;
  model: string;
  attempts: number;
  usedFallbackModel: boolean;
}

/**
 * ONE shared Gemini execution wrapper used by ALL server routes.
 * - Enforces 30s circuit breaker after 3 consecutive 503s.
 * - Retries ONLY on 503, 429, and transient network errors (never 400/401/403/404/safety).
 * - Uses exponential backoff + jitter (~1s, 2s, 4s), honoring Retry-After and route deadline.
 * - Switches from primary to the next fallback model after two 503s on the primary.
 * - Logs raw upstream errors server-side only and logs which model answered.
 */
export async function callGemini(params: CallGeminiParams): Promise<CallGeminiResult> {
  const now = nowImpl();
  const remainingPauseMs = circuitState.openUntilMs - now;
  if (remainingPauseMs > 0) {
    const retryAfterSec = Math.max(1, Math.ceil(remainingPauseMs / 1000));
    console.warn(
      `[Gemini] circuit_open step=${params.step} remainingMs=${remainingPauseMs} consecutive503s=${circuitState.consecutive503s}`,
    );
    throw new GeminiServiceError(503, 'SERVICE_BUSY', FRIENDLY_BUSY_MESSAGE, {
      retryable: true,
      retryAfterMs: remainingPauseMs,
      rawDetail: `Circuit breaker open for ${retryAfterSec}s after ${circuitState.consecutive503s} consecutive 503s`,
    });
  }

  // If circuit window just expired, allow a fresh probe
  if (circuitState.openUntilMs > 0 && remainingPauseMs <= 0) {
    circuitState.openUntilMs = 0;
    circuitState.consecutive503s = 0;
  }

  const ai = getGeminiClient();
  const baseChain =
    params.mode === 'text' ? GEMINI_MODELS.textOnlyChain : GEMINI_MODELS.multimodalChain;
  // Deprioritize any model currently on a 429 quota cooldown so we don't hammer an exhausted model
  const activeNow = nowImpl();
  const healthyModels = baseChain.filter((m) => (modelQuotaCooldownUntil.get(m) ?? 0) <= activeNow);
  const cooledModels = baseChain.filter((m) => (modelQuotaCooldownUntil.get(m) ?? 0) > activeNow);
  const modelChain = [...healthyModels, ...cooledModels];

  const maxRetries = Math.max(0, Math.min(GEMINI_MAX_RETRIES, params.maxRetries ?? GEMINI_MAX_RETRIES));
  const deadlineAt = nowImpl() + Math.max(1_000, params.deadlineMs ?? GEMINI_DEFAULT_DEADLINE_MS);

  let modelIdx = 0;
  let primary503Count = 0;
  let lastError: GeminiServiceError | null = null;

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    const activeModel = modelChain[Math.min(modelIdx, modelChain.length - 1)];
    const { config: safeModelConfig, thinkingSetting } = resolveThinkingConfigForModel(
      activeModel,
      params.config,
      params.thinkingLevelByModel,
    );
    const requestBodyBytes = estimateRequestBodyBytes(params.contents, safeModelConfig);

    logGeminiCall(
      params.step,
      {
        ...(params.logMeta || {}),
        attempt: attempt + 1,
        maxAttempts: maxRetries + 1,
        requestBodyBytes,
        thinking: thinkingSetting,
      },
      activeModel,
    );

    const remainingBudgetMs = Math.max(1_000, deadlineAt - nowImpl());
    const attemptTimeoutMs = params.perAttemptTimeoutMs
      ? Math.min(remainingBudgetMs, Math.max(1_000, params.perAttemptTimeoutMs))
      : remainingBudgetMs;

    const attemptStartedAt = nowImpl();
    const attemptController = new AbortController();
    let attemptTimer: ReturnType<typeof setTimeout> | undefined;
    try {
      const mergedConfig = {
        ...safeModelConfig,
        abortSignal: attemptController.signal,
      };
      const timeoutPromise = new Promise<never>((_resolve, reject) => {
        attemptTimer = setTimeout(() => {
          attemptController.abort();
          const timeoutErr = new Error(
            `Gemini ${params.step} (${activeModel}) timed out after ${attemptTimeoutMs}ms`,
          );
          timeoutErr.name = 'TimeoutError';
          reject(timeoutErr);
        }, attemptTimeoutMs);
      });

      const response = await Promise.race([
        ai.models.generateContent({
          model: activeModel,
          contents: params.contents as never,
          config: mergedConfig as never,
        }),
        timeoutPromise,
      ]);

      // Success -> close/reset circuit breaker and log which model answered
      circuitState.consecutive503s = 0;
      circuitState.openUntilMs = 0;
      console.info(
        `[Gemini] answered model=${activeModel} step=${params.step} attempts=${attempt + 1} elapsedMs=${Math.max(0, nowImpl() - attemptStartedAt)} thinking=${thinkingSetting} fallback=${modelIdx > 0}`,
      );

      return {
        response,
        model: activeModel,
        attempts: attempt + 1,
        usedFallbackModel: modelIdx > 0,
      };
    } catch (rawErr) {
      const elapsedMs = Math.max(0, nowImpl() - attemptStartedAt);
      const errorName = extractErrorName(rawErr);
      const errorCauseCode = extractErrorCauseCode(rawErr);
      const classified = classifyGeminiError(rawErr);
      lastError = classified;

      recordGeminiFailureLog({
        step: params.step,
        model: activeModel,
        attempt: attempt + 1,
        code: classified.code,
        statusCode: classified.statusCode,
        errorName,
        errorCauseCode,
        elapsedMs,
        requestBodyBytes,
        thinkingSetting,
      });

      const hasToolsConfigured = Boolean(
        params.config && Array.isArray((params.config as { tools?: unknown[] }).tools),
      );
      const isHardQuotaExhausted = /(exceeded your current quota|limit:\s*0|quota.*exhausted)/i.test(
        classified.rawDetail || '',
      );

      // When Google Search grounding quota is exhausted, immediately enter cooldown and hand off
      // to the caller's ungrounded fallback without logging a noisy stderr error or retrying search on flash-lite.
      if (classified.code === 'RATE_LIMITED' && hasToolsConfigured && isHardQuotaExhausted) {
        markSearchGroundingRateLimited(30 * 60_000);
        console.info(
          `[Gemini] search_grounding_skipped model=${activeModel} step=${params.step} attempt=${attempt + 1} reason=429_quota_cooldown_30m elapsedMs=${elapsedMs}`,
        );
        throw classified;
      }

      console.warn(
        `[Gemini] attempt_failed model=${activeModel} step=${params.step} attempt=${attempt + 1} code=${classified.code} status=${classified.statusCode} errorName=${errorName} causeCode=${errorCauseCode} elapsedMs=${elapsedMs} requestBodyBytes=${requestBodyBytes} thinking=${thinkingSetting}`,
      );

      const is503 = is503OverloadError(rawErr) || classified.code === 'SERVICE_BUSY';
      if (is503) {
        circuitState.consecutive503s += 1;
        if (modelIdx === 0) {
          primary503Count += 1;
          // Switch to fallback after two 503s on primary, or immediately when only 1 retry remains
          if ((primary503Count >= 2 || attempt + 1 >= maxRetries) && modelIdx < modelChain.length - 1) {
            modelIdx += 1;
            console.info(
              `[Gemini] model_fallback step=${params.step} from=${activeModel} to=${modelChain[modelIdx]} reason=503_on_primary`,
            );
          }
        } else if (modelIdx < modelChain.length - 1) {
          modelIdx += 1;
          console.info(
            `[Gemini] model_fallback step=${params.step} from=${activeModel} to=${modelChain[modelIdx]} reason=503_on_fallback`,
          );
        }

        if (circuitState.consecutive503s >= GEMINI_CIRCUIT_BREAKER_THRESHOLD) {
          circuitState.openUntilMs = nowImpl() + GEMINI_CIRCUIT_BREAKER_PAUSE_MS;
          console.warn(
            `[Gemini] circuit_tripped consecutive503s=${circuitState.consecutive503s} pauseMs=${GEMINI_CIRCUIT_BREAKER_PAUSE_MS}`,
          );
          throw new GeminiServiceError(503, 'SERVICE_BUSY', FRIENDLY_BUSY_MESSAGE, {
            retryable: true,
            retryAfterMs: GEMINI_CIRCUIT_BREAKER_PAUSE_MS,
            rawDetail: classified.rawDetail,
          });
        }
      } else if (classified.code === 'TIMEOUT' && modelIdx < modelChain.length - 1) {
        // Timeouts do not retry the stalled model — fail over immediately to the fallback model
        modelIdx += 1;
        console.info(
          `[Gemini] model_fallback step=${params.step} from=${activeModel} to=${modelChain[modelIdx]} reason=TIMEOUT`,
        );
        if (attempt < maxRetries && deadlineAt - nowImpl() > 250) {
          continue;
        }
      } else if (classified.code === 'NETWORK_ERROR' && modelIdx < modelChain.length - 1) {
        modelIdx += 1;
        console.info(
          `[Gemini] model_fallback step=${params.step} from=${activeModel} to=${modelChain[modelIdx]} reason=NETWORK_ERROR`,
        );
      }

      const isModel404 =
        classified.statusCode === 404 ||
        (classified.code === 'MODEL_OR_REQUEST_INVALID' &&
          /(404|not[_ ]found|no longer available|not supported)/i.test(classified.rawDetail || ''));

      if (isModel404 && modelIdx < modelChain.length - 1) {
        modelIdx += 1;
        console.info(
          `[Gemini] model_fallback step=${params.step} from=${activeModel} to=${modelChain[modelIdx]} reason=model_404_not_found`,
        );
        continue;
      }

      if (classified.code === 'RATE_LIMITED') {
        if (isHardQuotaExhausted && !hasToolsConfigured) {
          modelQuotaCooldownUntil.set(activeModel, nowImpl() + 60_000);
        }
        if (modelIdx < modelChain.length - 1) {
          modelIdx += 1;
          console.info(
            `[Gemini] model_fallback step=${params.step} from=${activeModel} to=${modelChain[modelIdx]} reason=429_rate_limited`,
          );
          if (isHardQuotaExhausted) {
            continue;
          }
        } else if (isHardQuotaExhausted) {
          console.warn(
            `[Gemini] quota_exhausted model=${activeModel} step=${params.step} status=${classified.statusCode}`,
          );
          throw classified;
        }
      }

      // Never retry non-retryable errors (400, 401, 403, terminal 404, safety blocks)
      // Also never retry TIMEOUT on the final model
      const retryableForNextAttempt =
        classified.retryable && !(classified.code === 'TIMEOUT' && modelIdx >= modelChain.length - 1);

      if (!retryableForNextAttempt || attempt >= maxRetries) {
        console.warn(
          `[Gemini] failed model=${activeModel} step=${params.step} attempt=${attempt + 1} code=${classified.code} status=${classified.statusCode} errorName=${errorName} causeCode=${errorCauseCode} elapsedMs=${elapsedMs} requestBodyBytes=${requestBodyBytes} thinking=${thinkingSetting}`,
        );
        throw classified;
      }

      const remainingMs = deadlineAt - nowImpl();
      if (remainingMs <= 250) {
        console.warn(
          `[Gemini] deadline_reached step=${params.step} remainingMs=${remainingMs} stopping retries`,
        );
        throw classified;
      }

      console.info(
        `[Gemini] retry_scheduled model=${activeModel} step=${params.step} attempt=${attempt + 1} code=${classified.code} errorName=${errorName} causeCode=${errorCauseCode} elapsedMs=${elapsedMs} requestBodyBytes=${requestBodyBytes} thinking=${thinkingSetting}`,
      );

      const delayMs = Math.min(
        computeBackoffDelayMs(attempt, classified.retryAfterMs),
        Math.max(0, remainingMs - 200),
      );
      if (delayMs > 0) {
        await sleepImpl(delayMs);
      }
    } finally {
      if (attemptTimer !== undefined) {
        clearTimeout(attemptTimer);
      }
    }
  }

  throw lastError ?? new GeminiServiceError(503, 'SERVICE_BUSY', FRIENDLY_BUSY_MESSAGE, { retryable: true });
}

export interface EmbedTextParams {
  text: string;
  taskType?: 'RETRIEVAL_DOCUMENT' | 'RETRIEVAL_QUERY';
  title?: string;
  deadlineMs?: number;
}

export interface EmbedTextResult {
  values: number[];
  model: string;
  dimensions: number;
}

function normalizeEmbeddingVector(raw: number[], targetDim: number): number[] {
  const sliced = raw.slice(0, targetDim);
  while (sliced.length < targetDim) {
    sliced.push(0);
  }
  let sumSq = 0;
  for (let i = 0; i < sliced.length; i++) {
    const v = Number.isFinite(sliced[i]) ? sliced[i] : 0;
    sliced[i] = v;
    sumSq += v * v;
  }
  const norm = Math.sqrt(sumSq);
  if (norm > 0) {
    for (let i = 0; i < sliced.length; i++) {
      sliced[i] = sliced[i] / norm;
    }
  }
  return sliced;
}

/**
 * Shared 768-dim Gemini embeddings wrapper routed through GEMINI_API_KEY.
 * Tries GEMINI_MODELS.embeddingChain ('gemini-embedding-2' -> 'gemini-embedding-001')
 * with outputDimensionality: 768 and respects the shared circuit breaker.
 */
export async function embedTextWithGemini(params: EmbedTextParams): Promise<EmbedTextResult> {
  const cleanText = params.text.trim().slice(0, 4000);
  if (!cleanText) {
    throw new GeminiServiceError(400, 'MODEL_OR_REQUEST_INVALID', 'Text is required to generate an embedding.', {
      retryable: false,
    });
  }

  const remainingPauseMs = circuitState.openUntilMs - nowImpl();
  if (remainingPauseMs > 0) {
    throw new GeminiServiceError(503, 'SERVICE_BUSY', FRIENDLY_BUSY_MESSAGE, {
      retryable: true,
      retryAfterMs: remainingPauseMs,
      rawDetail: 'Circuit breaker open during embedding request',
    });
  }

  const ai = getGeminiClient();
  const targetDim = GEMINI_EMBEDDING_DIMENSIONS;
  const deadlineAt = nowImpl() + Math.max(2_000, params.deadlineMs ?? 12_000);
  let lastErr: GeminiServiceError | null = null;

  for (const modelName of GEMINI_MODELS.embeddingChain) {
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const embedConfig: Record<string, unknown> = {
          outputDimensionality: targetDim,
        };
        if (params.taskType) {
          embedConfig.taskType = params.taskType;
        }
        if (params.title && params.taskType === 'RETRIEVAL_DOCUMENT') {
          embedConfig.title = params.title.slice(0, 120);
        }

        const resp = (await ai.models.embedContent({
          model: modelName,
          contents: cleanText,
          config: embedConfig as never,
        })) as {
          embeddings?: Array<{ values?: number[] }>;
          embedding?: { values?: number[] };
        };

        const rawValues = resp.embeddings?.[0]?.values || resp.embedding?.values;
        if (!Array.isArray(rawValues) || rawValues.length === 0) {
          throw new GeminiServiceError(502, 'EMPTY_RESPONSE', 'Embedding response returned no vector values.', {
            retryable: false,
          });
        }

        const normalized = normalizeEmbeddingVector(rawValues, targetDim);
        return {
          values: normalized,
          model: modelName,
          dimensions: normalized.length,
        };
      } catch (rawErr) {
        const classified = classifyGeminiError(rawErr);
        lastErr = classified;
        const msg = (classified.rawDetail || classified.message || '').toLowerCase();
        const isModelUnavailable =
          classified.statusCode === 404 ||
          msg.includes('not found') ||
          msg.includes('not supported for embedcontent');
        if (isModelUnavailable) {
          // Immediately step to the next embedding model in the chain
          break;
        }
        const isHardQuota =
          classified.code === 'RATE_LIMITED' &&
          /(exceeded your current quota|limit:\s*0|quota.*exhausted)/i.test(msg);
        if (isHardQuota) {
          // Step to fallback embedding model or fail fast without sleeping
          break;
        }
        if (!classified.retryable || attempt >= 1 || nowImpl() + 800 >= deadlineAt) {
          throw classified;
        }
        await sleepImpl(Math.min(1000, Math.max(200, deadlineAt - nowImpl() - 300)));
      }
    }
  }

  throw lastErr ?? new GeminiServiceError(503, 'SERVICE_BUSY', FRIENDLY_BUSY_MESSAGE, { retryable: true });
}

export interface GroundedWebSource {
  title: string;
  url: string;
  publisher: string;
  snippet: string;
}

export interface ExtractGroundedWebSourcesResult {
  sources: GroundedWebSource[];
  webSearchQueries: string[];
}

function resolveGroundedPublisher(rawUrl: string, rawTitle?: string): string {
  try {
    const parsed = new URL(rawUrl);
    const host = parsed.hostname.replace(/^www\./i, '');
    if (host === 'vertexaisearch.cloud.google.com' && rawTitle) {
      const cleanedTitle = sanitizeText(rawTitle, 140);
      if (cleanedTitle) {
        const splitSegments = cleanedTitle
          .split(/\s+[|\-–—:]\s+/)
          .map((s) => s.trim())
          .filter(Boolean);
        const domainLike = splitSegments.find((s) => /^[a-z0-9.-]+\.[a-z]{2,}$/i.test(s));
        if (domainLike) {
          return sanitizeText(domainLike.replace(/^www\./i, ''), 80);
        }
        if (splitSegments.length > 1) {
          return sanitizeText(splitSegments[splitSegments.length - 1], 80);
        }
        return sanitizeText(cleanedTitle, 80);
      }
    }
    return sanitizeText(host, 80) || 'Botanical Source';
  } catch {
    return 'Botanical Source';
  }
}

/**
 * Unified extractor for Google Search grounding metadata across Gemini SDK responses.
 * Parses groundingChunks, groundingSupports snippets, webSearchQueries, and url_citation
 * annotations while strictly enforcing isSafePublicHttpUrl() and URL deduplication.
 */
export function extractGroundedWebSources(
  response: unknown,
  options?: { maxSources?: number; fallbackSummary?: string },
): ExtractGroundedWebSourcesResult {
  const maxSources = Math.max(1, Math.min(10, options?.maxSources ?? 6));
  const fallbackSummary = sanitizeText(options?.fallbackSummary || '', 300);

  const typed = (response && typeof response === 'object' ? response : {}) as {
    candidates?: Array<{
      groundingMetadata?: {
        webSearchQueries?: unknown[];
        groundingChunks?: Array<{ web?: { title?: string; uri?: string } }>;
        groundingSupports?: Array<{
          segment?: { text?: string };
          groundingChunkIndices?: unknown[];
        }>;
      };
      content?: {
        parts?: Array<{
          text?: string;
          annotations?: Array<{
            type?: string;
            url?: string;
            title?: string;
            url_citation?: { url?: string; title?: string };
          }>;
        }>;
      };
    }>;
  };

  const candidate = typed.candidates?.[0];
  const gm = candidate?.groundingMetadata;

  const webSearchQueries = Array.isArray(gm?.webSearchQueries)
    ? gm!.webSearchQueries
        .filter((q): q is string => typeof q === 'string' && q.trim().length > 0)
        .map((q) => sanitizeText(q, 160))
        .filter(Boolean)
        .slice(0, 6)
    : [];

  // Map chunk index -> factual snippet fragments from groundingSupports
  const chunkSnippets = new Map<number, string[]>();
  if (Array.isArray(gm?.groundingSupports)) {
    for (const support of gm!.groundingSupports) {
      const segText = sanitizeText(support?.segment?.text || '', 220);
      if (!segText || !Array.isArray(support?.groundingChunkIndices)) continue;
      for (const rawIdx of support.groundingChunkIndices) {
        const idx = typeof rawIdx === 'number' ? rawIdx : Number(rawIdx);
        if (!Number.isInteger(idx) || idx < 0) continue;
        const list = chunkSnippets.get(idx) || [];
        if (list.length < 2 && !list.includes(segText)) {
          list.push(segText);
          chunkSnippets.set(idx, list);
        }
      }
    }
  }

  const byUrl = new Map<string, GroundedWebSource>();
  const addSource = (rawUrl: unknown, rawTitle: unknown, rawSnippet?: string) => {
    if (typeof rawUrl !== 'string') return;
    const url = rawUrl.trim();
    if (!url || !isSafePublicHttpUrl(url)) return;

    const existing = byUrl.get(url);
    const cleanSnippet = sanitizeText(rawSnippet || '', 360);
    if (existing) {
      if (!existing.snippet && cleanSnippet) {
        existing.snippet = cleanSnippet;
      }
      return;
    }
    if (byUrl.size >= maxSources) return;

    const titleText = typeof rawTitle === 'string' ? rawTitle : '';
    const publisher = resolveGroundedPublisher(url, titleText);
    const title = sanitizeText(titleText || publisher, 160) || publisher;
    byUrl.set(url, {
      title,
      url,
      publisher,
      snippet: cleanSnippet || fallbackSummary,
    });
  };

  if (Array.isArray(gm?.groundingChunks)) {
    gm!.groundingChunks.forEach((chunk, idx) => {
      const snippets = chunkSnippets.get(idx);
      const combinedSnippet = snippets && snippets.length > 0 ? snippets.join(' ').slice(0, 360) : '';
      addSource(chunk?.web?.uri, chunk?.web?.title, combinedSnippet);
    });
  }

  if (byUrl.size < maxSources && Array.isArray(candidate?.content?.parts)) {
    for (const part of candidate!.content!.parts!) {
      if (!Array.isArray(part?.annotations)) continue;
      for (const ann of part.annotations) {
        const citUrl = ann?.url_citation?.url || ann?.url;
        const citTitle = ann?.url_citation?.title || ann?.title;
        if (citUrl) {
          addSource(citUrl, citTitle);
        }
      }
    }
  }

  return {
    sources: Array.from(byUrl.values()),
    webSearchQueries,
  };
}
