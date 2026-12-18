export interface ApiDebugEntry {
  id: string;
  timestamp: string;
  method: string;
  url: string;
  status: number;
  contentType: string;
  durationMs: number;
  rawBodyPreview: string;
  ok: boolean;
  errorCode?: string;
}

export const FRIENDLY_AI_BUSY_TEXT =
  "Google's AI is busy right now. Please try again in a moment.";

export const GENERIC_RETRY_ERROR_TEXT = 'Something went wrong, try again';

export function isJsonResponse(resp: Response): boolean {
  const contentType = resp.headers.get('content-type') || '';
  return contentType.toLowerCase().includes('application/json');
}

/**
 * Ensures raw HTML, JSON error strings, or stack traces never reach user-facing UI banners.
 * Raw payloads remain visible only in server logs and the test-mode ApiDebugPanel.
 */
export function sanitizeClientErrorMessage(
  rawMessage: string,
  fallback: string = GENERIC_RETRY_ERROR_TEXT,
): string {
  const cleaned = String(rawMessage || '').trim();
  if (!cleaned) return fallback;
  if (
    cleaned.includes('"status":"UNAVAILABLE"') ||
    cleaned.includes('"code":503') ||
    cleaned.includes('"code": 503') ||
    cleaned.includes('RESOURCE_EXHAUSTED')
  ) {
    return FRIENDLY_AI_BUSY_TEXT;
  }
  if (
    cleaned.startsWith('{') ||
    cleaned.startsWith('[') ||
    cleaned.startsWith('<') ||
    cleaned.includes('{"error"') ||
    /<!doctype\s+html|<html[\s>]|<\/html>|Server returned HTML|Unexpected token\s*['"]?<|Unexpected server response/i.test(
      cleaned,
    )
  ) {
    return fallback;
  }
  return cleaned;
}

export class ApiClientError extends Error {
  status: number;
  code: string;
  contentType: string;
  rawBodyPreview: string;
  retryable: boolean;
  retryAfterSeconds?: number;

  constructor(params: {
    message: string;
    status: number;
    code: string;
    contentType?: string;
    rawBodyPreview?: string;
    retryable?: boolean;
    retryAfterSeconds?: number;
  }) {
    super(sanitizeClientErrorMessage(params.message));
    this.name = 'ApiClientError';
    this.status = params.status;
    this.code = params.code;
    this.contentType = params.contentType || '';
    this.rawBodyPreview = params.rawBodyPreview || '';
    this.retryable = Boolean(params.retryable);
    this.retryAfterSeconds = params.retryAfterSeconds;
  }
}

const MAX_DEBUG_LOGS = 25;
const debugLogBuffer: ApiDebugEntry[] = [];
const debugListeners = new Set<() => void>();

function notifyDebugListeners() {
  for (const listener of debugListeners) {
    try {
      listener();
    } catch {
      // ignore listener errors
    }
  }
}

export function getApiDebugLogs(): ApiDebugEntry[] {
  return [...debugLogBuffer];
}

export function clearApiDebugLogs(): void {
  debugLogBuffer.length = 0;
  notifyDebugListeners();
}

export function subscribeApiDebugLogs(listener: () => void): () => void {
  debugListeners.add(listener);
  return () => {
    debugListeners.delete(listener);
  };
}

function recordDebugEntry(entry: ApiDebugEntry) {
  debugLogBuffer.unshift(entry);
  if (debugLogBuffer.length > MAX_DEBUG_LOGS) {
    debugLogBuffer.length = MAX_DEBUG_LOGS;
  }
  console.info(
    `[API] ${entry.method} ${entry.url} status=${entry.status} content-type="${entry.contentType}" duration=${entry.durationMs}ms body=${JSON.stringify(entry.rawBodyPreview)}`,
  );
  notifyDebugListeners();
}

/**
 * Checks content-type BEFORE calling JSON.parse(), logs status + content-type + first 500 chars
 * of raw body, enforces a timeout (default 25s), and unwraps Express `{ ok, data?, error? }` JSON.
 */
export async function parseApiResponse<T>(
  resp: Response,
  meta: { method: string; url: string; startedAtMs: number },
): Promise<T> {
  const status = resp.status;
  const contentType = resp.headers.get('content-type') || '';
  const retryAfterHeader = resp.headers.get('retry-after');
  const rawBody = await resp.text();
  const rawBodyPreview = rawBody.slice(0, 500);
  const durationMs = Math.max(0, Date.now() - meta.startedAtMs);

  const isJsonContentType = isJsonResponse(resp);
  if (!isJsonContentType) {
    recordDebugEntry({
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      timestamp: new Date().toISOString(),
      method: meta.method,
      url: meta.url,
      status,
      contentType: contentType || '(missing)',
      durationMs,
      rawBodyPreview,
      ok: false,
      errorCode: 'NON_JSON_RESPONSE',
    });

    throw new ApiClientError({
      message: GENERIC_RETRY_ERROR_TEXT,
      status,
      code: 'NON_JSON_RESPONSE',
      contentType,
      rawBodyPreview,
      retryable: true,
    });
  }

  let parsed: Record<string, unknown>;
  try {
    parsed = rawBody ? (JSON.parse(rawBody) as Record<string, unknown>) : {};
  } catch {
    recordDebugEntry({
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      timestamp: new Date().toISOString(),
      method: meta.method,
      url: meta.url,
      status,
      contentType,
      durationMs,
      rawBodyPreview,
      ok: false,
      errorCode: 'MALFORMED_JSON',
    });
    throw new ApiClientError({
      message: GENERIC_RETRY_ERROR_TEXT,
      status,
      code: 'MALFORMED_JSON',
      contentType,
      rawBodyPreview,
      retryable: true,
    });
  }

  const envelopeError =
    parsed.error && typeof parsed.error === 'object'
      ? (parsed.error as {
          code?: unknown;
          message?: unknown;
          retryable?: unknown;
          retryAfterSeconds?: unknown;
        })
      : null;
  const errorCode =
    typeof envelopeError?.code === 'string'
      ? envelopeError.code
      : typeof parsed.code === 'string'
      ? parsed.code
      : status === 503
      ? 'SERVICE_BUSY'
      : 'API_ERROR';
  const rawErrorMessage =
    typeof envelopeError?.message === 'string'
      ? envelopeError.message
      : typeof parsed.error === 'string'
      ? parsed.error
      : status === 503 || status === 429
      ? FRIENDLY_AI_BUSY_TEXT
      : GENERIC_RETRY_ERROR_TEXT;

  const retryAfterNum =
    typeof envelopeError?.retryAfterSeconds === 'number'
      ? envelopeError.retryAfterSeconds
      : retryAfterHeader && Number.isFinite(Number(retryAfterHeader))
      ? Number(retryAfterHeader)
      : undefined;

  const isRetryable =
    typeof envelopeError?.retryable === 'boolean'
      ? envelopeError.retryable
      : status === 503 || status === 429 || errorCode === 'SERVICE_BUSY' || errorCode === 'RATE_LIMITED';

  const isSuccess = resp.ok && parsed.ok !== false;

  recordDebugEntry({
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    timestamp: new Date().toISOString(),
    method: meta.method,
    url: meta.url,
    status,
    contentType,
    durationMs,
    rawBodyPreview,
    ok: isSuccess,
    ...(isSuccess ? {} : { errorCode }),
  });

  if (!isSuccess) {
    throw new ApiClientError({
      message: sanitizeClientErrorMessage(rawErrorMessage),
      status,
      code: errorCode,
      contentType,
      rawBodyPreview,
      retryable: isRetryable,
      retryAfterSeconds: retryAfterNum,
    });
  }

  if (parsed.ok === true && 'data' in parsed) {
    return parsed.data as T;
  }
  return parsed as unknown as T;
}

export async function apiFetchJson<T>(
  url: string,
  options: RequestInit & {
    timeoutMs?: number;
    slowThresholdMs?: number;
    onSlowNotice?: () => void;
    retryOnNetworkError?: boolean;
    onNetworkRetry?: () => void;
  } = {},
): Promise<T> {
  const {
    timeoutMs = 25_000,
    slowThresholdMs = 3_500,
    onSlowNotice,
    retryOnNetworkError = false,
    onNetworkRetry,
    ...fetchInit
  } = options;
  const method = (fetchInit.method || 'GET').toUpperCase();
  const maxAttempts = retryOnNetworkError ? 2 : 1;

  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    const startedAtMs = Date.now();
    const controller = new AbortController();
    const timeoutHandle =
      timeoutMs > 0
        ? setTimeout(() => {
            controller.abort();
          }, timeoutMs)
        : null;
    const slowHandle =
      onSlowNotice && slowThresholdMs > 0
        ? setTimeout(() => {
            onSlowNotice();
          }, slowThresholdMs)
        : null;

    try {
      const resp = await fetch(url, {
        ...fetchInit,
        signal: fetchInit.signal || controller.signal,
      });
      return await parseApiResponse<T>(resp, { method, url, startedAtMs });
    } catch (err) {
      if (err instanceof ApiClientError) {
        throw err;
      }
      const isAbort = err instanceof Error && err.name === 'AbortError';
      const canAutoRetry = !isAbort && attempt + 1 < maxAttempts;

      const message = isAbort
        ? 'The request timed out before finishing. Please try again.'
        : sanitizeClientErrorMessage(
            err instanceof Error ? err.message : 'Temporary connection issue. Please try again.',
          );

      recordDebugEntry({
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        timestamp: new Date().toISOString(),
        method,
        url,
        status: isAbort ? 408 : 0,
        contentType: 'network-error',
        durationMs: Math.max(0, Date.now() - startedAtMs),
        rawBodyPreview: (err instanceof Error ? err.message : message).slice(0, 500),
        ok: false,
        errorCode: isAbort ? 'TIMEOUT' : 'NETWORK_ERROR',
      });

      if (canAutoRetry) {
        onNetworkRetry?.();
        await new Promise((resolve) => setTimeout(resolve, 600));
        continue;
      }

      throw new ApiClientError({
        message,
        status: isAbort ? 408 : 0,
        code: isAbort ? 'TIMEOUT' : 'NETWORK_ERROR',
        contentType: 'network-error',
        rawBodyPreview: message.slice(0, 500),
        retryable: true,
      });
    } finally {
      if (timeoutHandle) {
        clearTimeout(timeoutHandle);
      }
      if (slowHandle) {
        clearTimeout(slowHandle);
      }
    }
  }

  throw new ApiClientError({
    message: GENERIC_RETRY_ERROR_TEXT,
    status: 0,
    code: 'NETWORK_ERROR',
    retryable: true,
  });
}
