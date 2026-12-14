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

/**
 * Ensures raw JSON error strings or stack traces never reach user-facing UI banners.
 * Raw payloads remain visible only in server logs and the test-mode ApiDebugPanel.
 */
export function sanitizeClientErrorMessage(
  rawMessage: string,
  fallback: string = FRIENDLY_AI_BUSY_TEXT,
): string {
  const cleaned = String(rawMessage || '').trim();
  if (!cleaned) return fallback;
  if (
    cleaned.startsWith('{') ||
    cleaned.includes('{"error"') ||
    cleaned.includes('"status":"UNAVAILABLE"') ||
    cleaned.includes('"code":503') ||
    cleaned.includes('"code": 503') ||
    cleaned.includes('RESOURCE_EXHAUSTED')
  ) {
    return FRIENDLY_AI_BUSY_TEXT;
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

  const isJsonContentType = contentType.toLowerCase().includes('application/json');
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

    const isHtml =
      contentType.toLowerCase().includes('text/html') || /^\s*<!doctype\s+html|^\s*<html/i.test(rawBodyPreview);
    throw new ApiClientError({
      message: isHtml
        ? `Server returned HTML instead of JSON for ${meta.url} (HTTP ${status}, content-type: ${contentType || 'text/html'}). Check that Express API routes are running.`
        : `Unexpected server response for ${meta.url} (HTTP ${status}). Please try again.`,
      status,
      code: 'NON_JSON_RESPONSE',
      contentType,
      rawBodyPreview,
      retryable: status === 503 || status === 502,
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
      message: `The server returned an unreadable response (HTTP ${status}). Please try again.`,
      status,
      code: 'MALFORMED_JSON',
      contentType,
      rawBodyPreview,
      retryable: status === 503 || status === 502,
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
      : `Request failed (HTTP ${status}). Please try again.`;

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
  } = {},
): Promise<T> {
  const { timeoutMs = 25_000, slowThresholdMs = 3_500, onSlowNotice, ...fetchInit } = options;
  const method = (fetchInit.method || 'GET').toUpperCase();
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
    const message = isAbort
      ? FRIENDLY_AI_BUSY_TEXT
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
