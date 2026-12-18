export type GeminiErrorCode =
  | 'GEMINI_KEY_MISSING_OR_INVALID'
  | 'SERVICE_BUSY'
  | 'RATE_LIMITED'
  | 'TIMEOUT'
  | 'NETWORK_ERROR'
  | 'MODEL_OR_REQUEST_INVALID'
  | 'SAFETY_BLOCKED'
  | 'EMPTY_RESPONSE'
  | 'PARSE_FAILURE'
  | 'UPSTREAM_ERROR';

export const FRIENDLY_BUSY_MESSAGE =
  "Google's AI is busy right now. Please try again in a moment.";

export class GeminiServiceError extends Error {
  statusCode: number;
  code: GeminiErrorCode;
  retryable: boolean;
  retryAfterMs?: number;
  rawDetail?: string;

  constructor(
    statusCode: number,
    code: GeminiErrorCode,
    message: string,
    options?: {
      retryable?: boolean;
      retryAfterMs?: number;
      rawDetail?: string;
    },
  ) {
    super(message);
    this.name = 'GeminiServiceError';
    this.statusCode = statusCode;
    this.code = code;
    this.retryable = Boolean(options?.retryable);
    this.retryAfterMs = options?.retryAfterMs;
    this.rawDetail = options?.rawDetail;
  }
}

/**
 * Extracts Retry-After delay (in milliseconds) from error headers or message if present.
 */
export function parseRetryAfterMs(err: unknown): number | undefined {
  const errObj = err as {
    retryAfter?: unknown;
    retryAfterMs?: unknown;
    headers?: { get?: (k: string) => string | null } | Record<string, unknown>;
    response?: { headers?: { get?: (k: string) => string | null } | Record<string, unknown> };
    message?: string;
  };

  if (typeof errObj?.retryAfterMs === 'number' && Number.isFinite(errObj.retryAfterMs) && errObj.retryAfterMs > 0) {
    return Math.min(30_000, Math.round(errObj.retryAfterMs));
  }

  const readHeader = (
    headers: { get?: (k: string) => string | null } | Record<string, unknown> | undefined,
  ): string | null => {
    if (!headers) return null;
    if (typeof headers.get === 'function') {
      return headers.get('retry-after') || headers.get('Retry-After');
    }
    const rec = headers as Record<string, unknown>;
    const val = rec['retry-after'] ?? rec['Retry-After'];
    return val !== undefined && val !== null ? String(val) : null;
  };

  const rawHeader =
    readHeader(errObj?.headers) ||
    readHeader(errObj?.response?.headers) ||
    (errObj?.retryAfter !== undefined ? String(errObj.retryAfter) : null);

  if (rawHeader) {
    const trimmed = rawHeader.trim();
    const numericSec = Number(trimmed);
    if (Number.isFinite(numericSec) && numericSec > 0) {
      return Math.min(30_000, Math.round(numericSec * 1000));
    }
    const parsedDate = Date.parse(trimmed);
    if (!Number.isNaN(parsedDate)) {
      const delta = parsedDate - Date.now();
      if (delta > 0) {
        return Math.min(30_000, delta);
      }
    }
  }

  // Fallback: check Google API retryDelay pattern in message e.g. "retryDelay":"3s"
  const msg = typeof errObj?.message === 'string' ? errObj.message : '';
  const retryDelayMatch = /retryDelay["']?\s*[:=]\s*["']?(\d+(?:\.\d+)?)s/i.exec(msg);
  if (retryDelayMatch) {
    const secs = Number(retryDelayMatch[1]);
    if (Number.isFinite(secs) && secs > 0) {
      return Math.min(30_000, Math.round(secs * 1000));
    }
  }

  return undefined;
}

/**
 * Ensures no raw JSON blobs or stack dumps ever leak into user-facing error text.
 */
export function toCalmUserMessage(rawMessage: string, fallback = FRIENDLY_BUSY_MESSAGE): string {
  const cleaned = String(rawMessage || '').trim();
  if (!cleaned) return fallback;
  if (
    cleaned.startsWith('{') ||
    cleaned.includes('{"error"') ||
    cleaned.includes('"status":"UNAVAILABLE"') ||
    cleaned.includes('"code":503') ||
    cleaned.includes('"code": 503')
  ) {
    return fallback;
  }
  return cleaned;
}

export function is503OverloadError(err: unknown): boolean {
  if (err instanceof GeminiServiceError) {
    return err.statusCode === 503 && err.code === 'SERVICE_BUSY';
  }
  const status = extractHttpStatus(err);
  const msg = (err instanceof Error ? err.message : String(err || '')).toLowerCase();
  return (
    status === 503 ||
    msg.includes('503') ||
    msg.includes('unavailable') ||
    msg.includes('high demand') ||
    msg.includes('overloaded') ||
    msg.includes('service unavailable')
  );
}

function extractHttpStatus(err: unknown): number {
  const obj = err as {
    status?: unknown;
    statusCode?: unknown;
    code?: unknown;
    error?: { code?: unknown };
  };
  const candidates = [obj?.status, obj?.statusCode, obj?.error?.code, obj?.code];
  for (const c of candidates) {
    if (typeof c === 'number' && Number.isFinite(c) && c >= 100 && c <= 599) {
      return c;
    }
  }
  const msg = err instanceof Error ? err.message : String(err || '');
  const codeMatch = /"code"\s*:\s*(\d{3})/.exec(msg);
  if (codeMatch) {
    const parsed = Number(codeMatch[1]);
    if (parsed >= 100 && parsed <= 599) return parsed;
  }
  return 0;
}

export function classifyGeminiError(err: unknown): GeminiServiceError {
  if (err instanceof GeminiServiceError) return err;

  const status = extractHttpStatus(err);
  const rawMsg = err instanceof Error ? err.message : String(err || 'Unknown Gemini error');
  const lower = rawMsg.toLowerCase();
  const retryAfterMs = parseRetryAfterMs(err);

  // Never retry 401 / 403 / invalid API key
  if (
    lower.includes('api_key_invalid') ||
    lower.includes('api key not valid') ||
    lower.includes('invalid api key') ||
    lower.includes('permission_denied') ||
    status === 401 ||
    status === 403
  ) {
    return new GeminiServiceError(
      503,
      'GEMINI_KEY_MISSING_OR_INVALID',
      'AI service credentials need attention in server settings.',
      { retryable: false, rawDetail: rawMsg },
    );
  }

  // Never retry safety blocks
  if (
    lower.includes('safety') ||
    lower.includes('blocked') ||
    lower.includes('prohibited_content')
  ) {
    return new GeminiServiceError(
      422,
      'SAFETY_BLOCKED',
      'This photo or request could not be processed. Try a clearer photo of the plant.',
      { retryable: false, rawDetail: rawMsg },
    );
  }

  // Never retry 400 or 404 (invalid argument / model not found)
  if (
    status === 400 ||
    status === 404 ||
    lower.includes('not_found') ||
    lower.includes('is not found for api version') ||
    lower.includes('model not found') ||
    lower.includes('invalid_argument')
  ) {
    return new GeminiServiceError(
      status === 404 ? 404 : 400,
      'MODEL_OR_REQUEST_INVALID',
      'Could not process this plant request right now. Please try a clearer photo or search by name.',
      { retryable: false, rawDetail: rawMsg },
    );
  }

  // Retryable 503 UNAVAILABLE / high demand overload
  if (
    status === 503 ||
    lower.includes('unavailable') ||
    lower.includes('high demand') ||
    lower.includes('overloaded') ||
    lower.includes('503')
  ) {
    return new GeminiServiceError(503, 'SERVICE_BUSY', FRIENDLY_BUSY_MESSAGE, {
      retryable: true,
      retryAfterMs,
      rawDetail: rawMsg,
    });
  }

  // Retryable 429 rate limit / quota burst
  if (
    status === 429 ||
    lower.includes('resource_exhausted') ||
    lower.includes('rate_limit') ||
    lower.includes('ratelimit') ||
    lower.includes('quota') ||
    lower.includes('429')
  ) {
    const isHardQuota = /(exceeded your current quota|limit:\s*0|quota.*exhausted)/i.test(lower);
    return new GeminiServiceError(
      429,
      'RATE_LIMITED',
      isHardQuota
        ? "Google's AI quota limit was reached right now. Please wait a moment and try again, or check your Gemini API key plan in Settings > Secrets."
        : FRIENDLY_BUSY_MESSAGE,
      {
        retryable: true,
        retryAfterMs,
        rawDetail: rawMsg,
      },
    );
  }

  const errName = err instanceof Error ? err.name.toLowerCase() : '';
  const causeObj = (err as { cause?: { code?: unknown; name?: unknown; message?: unknown } })?.cause;
  const causeCode = typeof causeObj?.code === 'string' ? causeObj.code.toLowerCase() : '';
  const causeMsg = typeof causeObj?.message === 'string' ? causeObj.message.toLowerCase() : '';

  // Classify timeouts distinctly as TIMEOUT (never NETWORK_ERROR)
  if (
    status === 408 ||
    status === 504 ||
    errName === 'aborterror' ||
    errName === 'timeouterror' ||
    causeCode === 'etimedout' ||
    causeCode === 'und_err_connect_timeout' ||
    causeCode === 'und_err_headers_timeout' ||
    causeCode === 'und_err_body_timeout' ||
    lower.includes('timed out') ||
    lower.includes('timeout') ||
    lower.includes('etimedout') ||
    lower.includes('aborted') ||
    causeMsg.includes('timed out') ||
    causeMsg.includes('timeout')
  ) {
    return new GeminiServiceError(
      504,
      'TIMEOUT',
      'The plant scan took too long and timed out. Please try again with a clearer photo.',
      { retryable: true, retryAfterMs, rawDetail: rawMsg },
    );
  }

  // Retryable genuine network connectivity errors
  if (
    causeCode === 'econnreset' ||
    causeCode === 'econnrefused' ||
    causeCode === 'enotfound' ||
    causeCode === 'eai_again' ||
    causeCode === 'ehostunreach' ||
    causeCode === 'epipe' ||
    causeCode === 'und_err_socket' ||
    lower.includes('fetch failed') ||
    lower.includes('network') ||
    lower.includes('econnreset') ||
    lower.includes('econnrefused') ||
    lower.includes('socket hang up') ||
    lower.includes('enotfound')
  ) {
    return new GeminiServiceError(
      503,
      'NETWORK_ERROR',
      "Google's AI is temporarily unreachable due to a network error. Please try again in a moment.",
      { retryable: true, retryAfterMs, rawDetail: rawMsg },
    );
  }

  return new GeminiServiceError(
    502,
    'UPSTREAM_ERROR',
    "Google's AI had a temporary hiccup. Please try again.",
    { retryable: false, rawDetail: rawMsg },
  );
}

export function extractCheckedResponseText(response: unknown, stepLabel = 'Gemini'): string {
  const resp = response as {
    text?: string;
    promptFeedback?: { blockReason?: string };
    candidates?: Array<{
      finishReason?: string;
      content?: {
        parts?: Array<{ text?: string; thought?: boolean }>;
      };
    }>;
  };

  const blockReason = resp?.promptFeedback?.blockReason;
  if (blockReason) {
    throw new GeminiServiceError(
      422,
      'SAFETY_BLOCKED',
      'This photo or request could not be processed due to safety filters. Try a clearer plant photo.',
      { retryable: false, rawDetail: `${stepLabel} blocked (${blockReason})` },
    );
  }

  const finishReason = resp?.candidates?.[0]?.finishReason;
  if (
    finishReason &&
    ['SAFETY', 'PROHIBITED_CONTENT', 'BLOCKLIST', 'SPII'].includes(finishReason.toUpperCase())
  ) {
    throw new GeminiServiceError(
      422,
      'SAFETY_BLOCKED',
      'This photo or request could not be processed due to safety filters. Try a clearer plant photo.',
      { retryable: false, rawDetail: `${stepLabel} stopped (${finishReason})` },
    );
  }

  const directText = typeof resp?.text === 'string' ? resp.text.trim() : '';
  const partsText = Array.isArray(resp?.candidates?.[0]?.content?.parts)
    ? resp.candidates![0].content!.parts!
        .filter((p) => p && !p.thought && typeof p.text === 'string')
        .map((p) => p.text!)
        .join('')
        .trim()
    : '';
  const text = directText || partsText;

  if (!text) {
    throw new GeminiServiceError(
      502,
      'EMPTY_RESPONSE',
      'AI returned an empty reply. Please try again.',
      { retryable: false, rawDetail: `${stepLabel} returned empty text` },
    );
  }
  return text;
}
