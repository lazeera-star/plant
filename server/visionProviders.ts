import crypto from 'node:crypto';
import { BoundedTtlCache } from './boundedCache.ts';
import { classifyGeminiError } from './geminiErrors.ts';
import { CURATED_PLANT_IMAGES } from './plantImages.ts';
import { sanitizeText, stripBase64DataUrlHeader } from './security.ts';
import {
  matchPlantCatalogEntry,
  pickCategoryImage,
  type PlantCatalogRow,
} from './supabaseCache.ts';
import {
  buildSafeDefaultIdentification,
  computeImagesHashKey,
  explainPlantCareAndBackgroundWithGemini,
  identifyPlantWithVision,
  type PlantOrganType,
  type VisionImageInput,
} from './vision.ts';

// ---------------------------------------------------------------------------
// Constants & Configuration
// ---------------------------------------------------------------------------

/**
 * Pl@ntNet v2 regional project decision:
 * Pl@ntNet offers regional projects (weurope, canada, k-world-flora, etc.) but
 * no dedicated Indian flora project. The world-wide default project ("all")
 * provides the broadest coverage of Indian indoor, balcony, medicinal, and
 * garden species (e.g. Ocimum tenuiflorum, Murraya koenigii, Hibiscus rosa-sinensis,
 * Epipremnum aureum, Azadirachta indica).
 */
export const PLANTNET_PROJECT = 'all';
export const PLANTNET_BASE_URL = 'https://my-api.plantnet.org/v2/identify';
export const PLANTNET_TIMEOUT_MS = 15_000;
export const PLANTNET_MAX_429_RETRIES = 2;
export const PLANTNET_MIN_ACCEPTABLE_SCORE = 0.2;

/** Per-user daily camera scan cap (default 15/day so shared 500/day Pl@ntNet quota lasts). */
export const DEFAULT_USER_DAILY_SCAN_LIMIT = 15;

export const PRESELECTION_MIN_SCORE = 0.75;
export const PRESELECTION_MIN_LEAD_MARGIN = 0.2;

export const PLANTNET_ATTRIBUTION = {
  provider: 'plantnet' as const,
  text: 'Powered by Pl@ntNet',
  url: 'https://plantnet.org',
};

export const SCAN_RETAKE_TIPS_EN = [
  'Capture up to 3 photos: whole plant, a clear leaf close-up, and a flower or fruit if present.',
  'Use bright natural daylight and hold steady so leaf edges stay sharp.',
  'Photograph the real plant directly — avoid photos of screens or printed pictures.',
];

export const SCAN_RETAKE_TIPS_HI = [
  'अधिकतम 2 फ़ोटो लें: पूरा पौधा और पत्तियों या फूल का स्पष्ट क्लोज़-अप।',
  'प्राकृतिक दिन की रोशनी में फ़ोटो लें ताकि पत्तियों के किनारे स्पष्ट दिखें।',
  'सीधे असली पौधे की फ़ोटो लें — मोबाइल/लैपटॉप स्क्रीन की फ़ोटो न लें।',
];

export function formatFriendlyVisionFailureMessage(code: string, isHi: boolean): string {
  const normalized = (code || '').toUpperCase();
  if (normalized === 'SERVICE_BUSY' || normalized === 'PLANTNET_5XX') {
    return isHi
      ? 'पौधा पहचान सेवा अभी व्यस्त है। कुछ सेकंड बाद फिर कोशिश करें या नाम से पौधा खोजें।'
      : 'The plant identification service is busy right now. Try again in a moment or search the plant list by name.';
  }
  if (normalized === 'TIMEOUT' || normalized === 'PLANTNET_TIMEOUT') {
    return isHi
      ? 'स्कैन में उम्मीद से ज़्यादा समय लगा और टाइमआउट हो गया। एक स्पष्ट फ़ोटो के साथ फिर प्रयास करें या नाम से खोजें।'
      : 'The plant scan timed out before finishing. Try again with 1 clear photo or search the plant list by name.';
  }
  if (normalized === 'NETWORK_ERROR' || normalized === 'PLANTNET_NETWORK_ERROR') {
    return isHi
      ? 'नेटवर्क कनेक्शन अस्थिर होने के कारण स्कैन पूरा नहीं हो सका। कनेक्शन जांचकर फिर कोशिश करें या नाम से खोजें।'
      : 'Could not reach the plant scanner due to a network hiccup. Check your connection and try again, or search by name.';
  }
  if (normalized === 'RATE_LIMITED' || normalized === 'SCAN_DAILY_QUOTA_EXCEEDED' || normalized === 'PLANTNET_RATE_LIMITED') {
    return isHi
      ? 'अभी स्कैन कोटा सीमा पूरी हो गई है। थोड़ी देर बाद कोशिश करें या नाम से पौधा खोजें।'
      : 'The AI scan quota limit has been reached right now. Wait a moment to try again, or search the plant list by name.';
  }
  if (normalized === 'GEMINI_KEY_MISSING_OR_INVALID' || normalized === 'MODEL_OR_REQUEST_INVALID') {
    return isHi
      ? 'सर्वर के AI मॉडल या कुंजी सेटअप में समस्या है। कृपया नाम से पौधा खोजें।'
      : 'There is a server AI key or model configuration issue right now. You can still search the plant list by name.';
  }
  if (normalized === 'INVALID_IMAGE_UPLOAD' || normalized === 'PAYLOAD_TOO_LARGE' || normalized === 'SAFETY_BLOCKED') {
    return isHi
      ? 'यह फ़ोटो प्रोसेस नहीं हो सकी। कृपया स्पष्ट JPEG फ़ोटो लें या नाम से पौधा खोजें।'
      : 'This photo could not be processed. Try taking a clearer JPEG photo of the plant, or search by name.';
  }
  return isHi
    ? 'अभी पौधे की अपने-आप पहचान नहीं हो सकी। कृपया नाम से पौधा खोजें या बेहतर रोशनी में दोबारा फ़ोटो लें।'
    : 'Could not identify the plant automatically right now. Search the plant list by name or retake a clearer photo.';
}

// ---------------------------------------------------------------------------
// VisionProvider Interface & Types
// ---------------------------------------------------------------------------

export interface VisionCandidateRaw {
  scientificName: string;
  commonNames: string[];
  family: string;
  score: number; // 0 to 1
  reason?: string;
}

export interface EnrichedVisionCandidate {
  commonName: string;
  localizedCommonName: string;
  hindiName?: string;
  scientificName: string;
  family?: string;
  confidence: number; // 0 to 1 (alias of score for UI compatibility)
  score: number; // 0 to 1
  confidenceLabel: 'Very likely' | 'Possible';
  reason: string;
  catalogPhotoUrl?: string;
  catalogId?: string;
  matchedInCatalog: boolean;
}

export interface VisionIdentifyInput {
  images: VisionImageInput[];
  language: 'en' | 'hi';
  environmentHint?: string;
}

export interface VisionProviderOutput {
  provider: 'plantnet' | 'gemini';
  providerModel?: string;
  httpStatusOrCategory: string;
  latencyMs: number;
  parsePassed: boolean;
  candidates: VisionCandidateRaw[];
  attribution?: typeof PLANTNET_ATTRIBUTION;
  geminiPayload?: Awaited<ReturnType<typeof identifyPlantWithVision>>;
  errorCode?: string;
  errorMessage?: string;
}

export interface VisionProvider {
  readonly name: 'plantnet' | 'gemini';
  identify(input: VisionIdentifyInput): Promise<VisionProviderOutput>;
}

export interface ScanDiagnosticEntry {
  id: string;
  timestamp: string;
  imageCount: number;
  byteSizes: number[];
  totalBytes: number;
  mimeTypes: string[];
  organs: PlantOrganType[];
  providerUsed: 'plantnet' | 'gemini' | 'cache' | 'none';
  fallbackUsed: boolean;
  httpStatusOrCategory: string;
  latencyMs: number;
  parsePassed: boolean;
  candidateCount: number;
  topScore: number;
  errorCode?: string;
}

export interface ScanPreselectionDecision {
  preselectedIndex: number | null;
  meetsThreshold: boolean;
  leadMargin: number;
}

export interface DailyScanQuotaResult {
  allowed: boolean;
  currentCount: number;
  limit: number;
  remaining: number;
  retryAfterSeconds: number;
}

// ---------------------------------------------------------------------------
// Margin Preselection Rule (score >= 0.75 AND lead over #2 >= 0.2)
// ---------------------------------------------------------------------------

export function evaluateCandidatePreselection(
  candidates: ReadonlyArray<{ score?: number; confidence?: number }>,
): ScanPreselectionDecision {
  if (!Array.isArray(candidates) || candidates.length === 0) {
    return { preselectedIndex: null, meetsThreshold: false, leadMargin: 0 };
  }
  const top = Number(candidates[0].score ?? candidates[0].confidence ?? 0);
  const second =
    candidates.length > 1 ? Number(candidates[1].score ?? candidates[1].confidence ?? 0) : 0;
  const safeTop = Number.isFinite(top) ? Math.max(0, Math.min(1, top)) : 0;
  const safeSecond = Number.isFinite(second) ? Math.max(0, Math.min(1, second)) : 0;
  const leadMargin = Number((safeTop - safeSecond).toFixed(4));
  const meetsThreshold =
    safeTop >= PRESELECTION_MIN_SCORE && leadMargin >= PRESELECTION_MIN_LEAD_MARGIN;

  return {
    preselectedIndex: meetsThreshold ? 0 : null,
    meetsThreshold,
    leadMargin,
  };
}

export function getCandidateConfidenceLabel(score: number): 'Very likely' | 'Possible' {
  return score >= PRESELECTION_MIN_SCORE ? 'Very likely' : 'Possible';
}

// ---------------------------------------------------------------------------
// Per-User Scan Diagnostics Ring Buffer (Last 10 Scans, NEVER Image Data/Keys)
// ---------------------------------------------------------------------------

const MAX_DIAGNOSTIC_USERS = 1_000;
const MAX_DIAGNOSTICS_PER_USER = 10;
const userScanDiagnostics = new Map<string, ScanDiagnosticEntry[]>();

export function recordScanDiagnostic(userId: string, entry: Omit<ScanDiagnosticEntry, 'id' | 'timestamp'>): ScanDiagnosticEntry {
  const safeUser = userId || 'anon';
  const full: ScanDiagnosticEntry = {
    id: crypto.randomUUID(),
    timestamp: new Date().toISOString(),
    ...entry,
  };

  // Safe structured server log (never logs base64 image data or API keys)
  console.info(
    `[ScanDiag] provider=${full.providerUsed} fallback=${full.fallbackUsed} status=${full.httpStatusOrCategory} ` +
      `images=${full.imageCount} totalBytes=${full.totalBytes} mimes=${full.mimeTypes.join(',')} ` +
      `latencyMs=${full.latencyMs} parsePassed=${full.parsePassed} candidates=${full.candidateCount} topScore=${full.topScore}`,
  );

  if (!userScanDiagnostics.has(safeUser) && userScanDiagnostics.size >= MAX_DIAGNOSTIC_USERS) {
    const oldest = userScanDiagnostics.keys().next().value;
    if (oldest !== undefined) userScanDiagnostics.delete(oldest);
  }
  const existing = userScanDiagnostics.get(safeUser) || [];
  const next = [full, ...existing].slice(0, MAX_DIAGNOSTICS_PER_USER);
  userScanDiagnostics.delete(safeUser);
  userScanDiagnostics.set(safeUser, next);
  return full;
}

export function getUserScanDiagnostics(userId: string): ScanDiagnosticEntry[] {
  const list = userScanDiagnostics.get(userId || 'anon') || [];
  return structuredClone(list);
}

export function clearScanDiagnosticsForTests(): void {
  userScanDiagnostics.clear();
}

// ---------------------------------------------------------------------------
// Per-User Daily Scan Cap (Default 15/day)
// ---------------------------------------------------------------------------

const MAX_SCAN_QUOTA_USERS = 2_000;
const dailyScanCounters = new Map<string, number>();

interface ScanRuntimeHooks {
  userDailyScanLimit: number;
  now: () => number;
  sleep: (ms: number) => Promise<void>;
  fetcher: (input: string | URL, init?: RequestInit) => Promise<globalThis.Response>;
  plantNetApiKeyOverride?: string | null;
  primaryProviderOverride?: VisionProvider | null;
  fallbackProviderOverride?: VisionProvider | null;
  explainPostIdOverride?: typeof explainPlantCareAndBackgroundWithGemini | null;
}

const runtimeHooks: ScanRuntimeHooks = {
  userDailyScanLimit: DEFAULT_USER_DAILY_SCAN_LIMIT,
  now: () => Date.now(),
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  fetcher: (input, init) => fetch(input, init),
  plantNetApiKeyOverride: undefined,
  primaryProviderOverride: undefined,
  fallbackProviderOverride: undefined,
  explainPostIdOverride: undefined,
};

export function configureVisionProvidersForTests(overrides?: Partial<ScanRuntimeHooks>): void {
  runtimeHooks.userDailyScanLimit = overrides?.userDailyScanLimit ?? DEFAULT_USER_DAILY_SCAN_LIMIT;
  runtimeHooks.now = overrides?.now ?? (() => Date.now());
  runtimeHooks.sleep = overrides?.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
  runtimeHooks.fetcher = overrides?.fetcher ?? ((input, init) => fetch(input, init));
  runtimeHooks.plantNetApiKeyOverride = overrides?.plantNetApiKeyOverride;
  runtimeHooks.primaryProviderOverride = overrides?.primaryProviderOverride;
  runtimeHooks.fallbackProviderOverride = overrides?.fallbackProviderOverride;
  runtimeHooks.explainPostIdOverride = overrides?.explainPostIdOverride;
}

export function resetVisionProvidersForTests(): void {
  dailyScanCounters.clear();
  orchestratorScanCache.clear();
  clearScanDiagnosticsForTests();
  configureVisionProvidersForTests();
}

function getUtcDayKey(nowMs: number): string {
  return new Date(nowMs).toISOString().slice(0, 10);
}

function secondsUntilUtcMidnight(nowMs: number): number {
  const d = new Date(nowMs);
  const nextMidnight = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1, 0, 0, 0, 0);
  return Math.max(1, Math.ceil((nextMidnight - nowMs) / 1000));
}

export function consumeUserDailyScanQuota(userId: string): DailyScanQuotaResult {
  const nowMs = runtimeHooks.now();
  const dayKey = getUtcDayKey(nowMs);
  const key = `${dayKey}:${userId || 'anon'}`;
  const limit = runtimeHooks.userDailyScanLimit;

  if (dailyScanCounters.size >= MAX_SCAN_QUOTA_USERS) {
    for (const k of Array.from(dailyScanCounters.keys())) {
      if (!k.startsWith(`${dayKey}:`)) {
        dailyScanCounters.delete(k);
      }
    }
    while (dailyScanCounters.size >= MAX_SCAN_QUOTA_USERS) {
      const oldest = dailyScanCounters.keys().next().value;
      if (oldest === undefined) break;
      dailyScanCounters.delete(oldest);
    }
  }

  const current = dailyScanCounters.get(key) ?? 0;
  if (current >= limit) {
    return {
      allowed: false,
      currentCount: current,
      limit,
      remaining: 0,
      retryAfterSeconds: secondsUntilUtcMidnight(nowMs),
    };
  }

  const nextCount = current + 1;
  dailyScanCounters.delete(key);
  dailyScanCounters.set(key, nextCount);
  return {
    allowed: true,
    currentCount: nextCount,
    limit,
    remaining: Math.max(0, limit - nextCount),
    retryAfterSeconds: 0,
  };
}

// ---------------------------------------------------------------------------
// SHA-256 Scan Cache (Images + Organs + Language)
// ---------------------------------------------------------------------------

const SCAN_CACHE_TTL_MS = 30 * 60 * 1000;
const orchestratorScanCache = new BoundedTtlCache<string, OrchestratedIdentifyResult>({
  maxEntries: 200,
  defaultTtlMs: SCAN_CACHE_TTL_MS,
});

export function clearOrchestratedScanCache(): void {
  orchestratorScanCache.clear();
}

// ---------------------------------------------------------------------------
// Pl@ntNet v2 Primary VisionProvider
// ---------------------------------------------------------------------------

export function getConfiguredPlantNetApiKey(): string | null {
  if (runtimeHooks.plantNetApiKeyOverride !== undefined) {
    const ov = runtimeHooks.plantNetApiKeyOverride?.trim();
    return ov && ov.length >= 6 ? ov : null;
  }
  const raw = process.env.PLANTNET_API_KEY?.trim();
  if (!raw || raw.length < 6 || raw === 'MY_PLANTNET_API_KEY') return null;
  return raw;
}

function extensionForMime(mime: VisionImageInput['mimeType']): string {
  if (mime === 'image/png') return 'png';
  if (mime === 'image/webp') return 'webp';
  return 'jpg';
}

interface PlantNetApiResultItem {
  score?: number;
  species?: {
    scientificNameWithoutAuthor?: string;
    scientificName?: string;
    commonNames?: string[];
    family?: {
      scientificNameWithoutAuthor?: string;
      scientificName?: string;
    };
  };
}

interface PlantNetApiResponse {
  results?: PlantNetApiResultItem[];
  remainingIdentificationRequests?: number;
}

export class PlantNetVisionProvider implements VisionProvider {
  readonly name = 'plantnet' as const;

  async identify(input: VisionIdentifyInput): Promise<VisionProviderOutput> {
    const startedAt = runtimeHooks.now();
    const apiKey = getConfiguredPlantNetApiKey();
    if (!apiKey) {
      return {
        provider: 'plantnet',
        httpStatusOrCategory: 'NO_KEY',
        latencyMs: Math.max(0, runtimeHooks.now() - startedAt),
        parsePassed: false,
        candidates: [],
        errorCode: 'PLANTNET_KEY_MISSING',
        errorMessage: 'Pl@ntNet API key is not configured on the server.',
      };
    }

    const capped = input.images.slice(0, 3);
    const langParam = input.language === 'hi' ? 'en' : 'en'; // Pl@ntNet supports en/fr/es/pt/de/it/ar; Hindi comes from plant_catalog
    const endpoint =
      `${PLANTNET_BASE_URL}/${PLANTNET_PROJECT}` +
      `?include-related-images=false&nb-results=5&lang=${langParam}&api-key=${encodeURIComponent(apiKey)}`;

    let lastStatus = 'NETWORK_ERROR';
    let lastErrorCode = 'PLANTNET_NETWORK_ERROR';
    let lastErrorMessage = 'Pl@ntNet request failed.';

    for (let attempt = 0; attempt <= PLANTNET_MAX_429_RETRIES; attempt++) {
      const form = new FormData();
      capped.forEach((img, idx) => {
        const cleanBase64 = stripBase64DataUrlHeader(img.base64);
        const buf = Buffer.from(cleanBase64, 'base64');
        const blob = new Blob([buf], { type: img.mimeType });
        form.append('images', blob, `plant-${idx + 1}.${extensionForMime(img.mimeType)}`);
        form.append('organs', img.organ || 'auto');
      });

      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), PLANTNET_TIMEOUT_MS);
      try {
        const resp = await runtimeHooks.fetcher(endpoint, {
          method: 'POST',
          body: form,
          signal: controller.signal,
        });

        lastStatus = String(resp.status);

        // Retry ONLY on HTTP 429 with backoff
        if (resp.status === 429) {
          lastErrorCode = 'PLANTNET_RATE_LIMITED';
          lastErrorMessage = 'Pl@ntNet rate limit reached (429).';
          if (attempt < PLANTNET_MAX_429_RETRIES) {
            const retryAfterHeader = resp.headers?.get?.('retry-after');
            const retrySec = retryAfterHeader ? Number(retryAfterHeader) : Number.NaN;
            const delayMs =
              Number.isFinite(retrySec) && retrySec > 0
                ? Math.min(3_000, Math.round(retrySec * 1000))
                : 700 * Math.pow(2, attempt);
            await runtimeHooks.sleep(delayMs);
            continue;
          }
          return {
            provider: 'plantnet',
            httpStatusOrCategory: '429',
            latencyMs: Math.max(0, runtimeHooks.now() - startedAt),
            parsePassed: false,
            candidates: [],
            errorCode: lastErrorCode,
            errorMessage: lastErrorMessage,
          };
        }

        // 404 from Pl@ntNet means "Species not found" for this photo
        if (resp.status === 404) {
          return {
            provider: 'plantnet',
            httpStatusOrCategory: '404_NO_MATCH',
            latencyMs: Math.max(0, runtimeHooks.now() - startedAt),
            parsePassed: true,
            candidates: [],
            attribution: PLANTNET_ATTRIBUTION,
          };
        }

        if (!resp.ok) {
          const category =
            resp.status >= 500
              ? `5xx_${resp.status}`
              : resp.status === 401 || resp.status === 403
              ? `AUTH_${resp.status}`
              : `HTTP_${resp.status}`;
          return {
            provider: 'plantnet',
            httpStatusOrCategory: category,
            latencyMs: Math.max(0, runtimeHooks.now() - startedAt),
            parsePassed: false,
            candidates: [],
            errorCode: resp.status >= 500 ? 'PLANTNET_5XX' : 'PLANTNET_HTTP_ERROR',
            errorMessage: `Pl@ntNet returned status ${resp.status}.`,
          };
        }

        let payload: PlantNetApiResponse;
        try {
          payload = (await resp.json()) as PlantNetApiResponse;
        } catch {
          return {
            provider: 'plantnet',
            httpStatusOrCategory: '200_PARSE_ERROR',
            latencyMs: Math.max(0, runtimeHooks.now() - startedAt),
            parsePassed: false,
            candidates: [],
            errorCode: 'PLANTNET_PARSE_ERROR',
            errorMessage: 'Unable to parse Pl@ntNet JSON response.',
          };
        }

        const rawResults = Array.isArray(payload?.results) ? payload.results : [];
        const mapped: VisionCandidateRaw[] = rawResults
          .slice(0, 5)
          .map((item) => {
            const sci = sanitizeText(
              item.species?.scientificNameWithoutAuthor || item.species?.scientificName || '',
              140,
            );
            const commonNames = Array.isArray(item.species?.commonNames)
              ? item.species!.commonNames!
                  .map((n) => sanitizeText(n, 120))
                  .filter(Boolean)
                  .slice(0, 6)
              : [];
            const family = sanitizeText(
              item.species?.family?.scientificNameWithoutAuthor ||
                item.species?.family?.scientificName ||
                '',
              100,
            );
            const rawScore = Number(item.score ?? 0);
            const score = Number.isFinite(rawScore)
              ? Number(Math.max(0, Math.min(1, rawScore)).toFixed(4))
              : 0;
            return {
              scientificName: sci,
              commonNames,
              family,
              score,
            };
          })
          .filter((c) => Boolean(c.scientificName));

        return {
          provider: 'plantnet',
          providerModel: `plantnet-v2:${PLANTNET_PROJECT}`,
          httpStatusOrCategory: '200',
          latencyMs: Math.max(0, runtimeHooks.now() - startedAt),
          parsePassed: true,
          candidates: mapped,
          attribution: PLANTNET_ATTRIBUTION,
        };
      } catch (err) {
        const isTimeout = err instanceof Error && err.name === 'AbortError';
        lastStatus = isTimeout ? 'TIMEOUT' : 'NETWORK_ERROR';
        lastErrorCode = isTimeout ? 'PLANTNET_TIMEOUT' : 'PLANTNET_NETWORK_ERROR';
        lastErrorMessage = isTimeout
          ? 'Pl@ntNet identification timed out after 15s.'
          : 'Pl@ntNet could not be reached.';
        // Do NOT retry network/timeout errors — fall back cleanly to Gemini
        return {
          provider: 'plantnet',
          httpStatusOrCategory: lastStatus,
          latencyMs: Math.max(0, runtimeHooks.now() - startedAt),
          parsePassed: false,
          candidates: [],
          errorCode: lastErrorCode,
          errorMessage: lastErrorMessage,
        };
      } finally {
        clearTimeout(timer);
      }
    }

    return {
      provider: 'plantnet',
      httpStatusOrCategory: lastStatus,
      latencyMs: Math.max(0, runtimeHooks.now() - startedAt),
      parsePassed: false,
      candidates: [],
      errorCode: lastErrorCode,
      errorMessage: lastErrorMessage,
    };
  }
}

// ---------------------------------------------------------------------------
// Gemini Vision Fallback Provider (Existing Wrapper, No Tools, JSON Schema, Top 3)
// ---------------------------------------------------------------------------

export class GeminiVisionProvider implements VisionProvider {
  readonly name = 'gemini' as const;

  async identify(input: VisionIdentifyInput): Promise<VisionProviderOutput> {
    const startedAt = runtimeHooks.now();
    try {
      const geminiResult = await identifyPlantWithVision({
        images: input.images.slice(0, 3),
        language: input.language,
        environmentHint: input.environmentHint,
      });

      const candidates: VisionCandidateRaw[] = (geminiResult.candidates || [])
        .slice(0, 3)
        .map((c) => ({
          scientificName: c.scientificName,
          commonNames: [c.commonName, c.localizedCommonName].filter(Boolean) as string[],
          family: geminiResult.family || '',
          score: Number(Math.max(0, Math.min(1, Number(c.confidence) || 0)).toFixed(4)),
          reason: c.reason,
        }))
        .filter((c) => Boolean(c.scientificName) || c.commonNames.length > 0);

      return {
        provider: 'gemini',
        providerModel: geminiResult.visionProvider,
        httpStatusOrCategory: '200',
        latencyMs: Math.max(0, runtimeHooks.now() - startedAt),
        parsePassed: true,
        candidates,
        geminiPayload: geminiResult,
      };
    } catch (err) {
      const classified = classifyGeminiError(err);
      return {
        provider: 'gemini',
        httpStatusOrCategory: `${classified.statusCode || 502}_${classified.code}`,
        latencyMs: Math.max(0, runtimeHooks.now() - startedAt),
        parsePassed: classified.code !== 'PARSE_FAILURE' && classified.code !== 'EMPTY_RESPONSE',
        candidates: [],
        errorCode: classified.code,
        errorMessage: classified.message,
      };
    }
  }
}

// ---------------------------------------------------------------------------
// Catalog Enrichment per Candidate (by lower(latin_name)/scientific_name or synonym)
// ---------------------------------------------------------------------------

function resolveCatalogPhotoUrl(row: PlantCatalogRow): string {
  const sciKey = (row.scientific_name || '').trim().toLowerCase();
  const commonKey = (row.common_name || '').trim().toLowerCase();
  const rowAny = row as PlantCatalogRow & { image_url?: string };
  if (rowAny.image_url && /^https?:\/\//i.test(rowAny.image_url.trim())) {
    return rowAny.image_url.trim();
  }
  if (sciKey && CURATED_PLANT_IMAGES[sciKey]) {
    return CURATED_PLANT_IMAGES[sciKey];
  }
  if (commonKey && CURATED_PLANT_IMAGES[commonKey]) {
    return CURATED_PLANT_IMAGES[commonKey];
  }
  return pickCategoryImage(row.category || 'Foliage & Tree');
}

async function enrichCandidateWithCatalog(
  candidate: VisionCandidateRaw,
  authHeader?: string,
): Promise<{ enriched: EnrichedVisionCandidate; catalogRow: PlantCatalogRow | null; catalogSource?: string }> {
  const match = await matchPlantCatalogEntry({
    scientificName: candidate.scientificName,
    commonName: candidate.commonNames[0] || '',
    aliases: candidate.commonNames.slice(1),
    authHeader,
  });

  const row = match?.row ?? null;
  const commonName =
    row?.common_name ||
    candidate.commonNames[0] ||
    candidate.scientificName ||
    'Unknown plant';
  const hindiName = row?.hindi_name?.trim() || undefined;
  const scientificName = row?.scientific_name || candidate.scientificName || 'Species undetermined';
  const family = row?.family || candidate.family || '';
  const score = Number(Math.max(0, Math.min(1, candidate.score)).toFixed(4));
  const catalogPhotoUrl = row
    ? resolveCatalogPhotoUrl(row)
    : CURATED_PLANT_IMAGES[scientificName.toLowerCase()] ||
      CURATED_PLANT_IMAGES[commonName.toLowerCase()] ||
      undefined;

  return {
    catalogRow: row,
    catalogSource: match?.source,
    enriched: {
      commonName,
      localizedCommonName: hindiName || commonName,
      hindiName,
      scientificName,
      family,
      confidence: score,
      score,
      confidenceLabel: getCandidateConfidenceLabel(score),
      reason:
        candidate.reason ||
        (row?.care_summary ? row.care_summary.slice(0, 140) : family ? `Family ${family}` : 'Visual botanical match'),
      catalogPhotoUrl,
      catalogId: row?.id,
      matchedInCatalog: Boolean(row),
    },
  };
}

// ---------------------------------------------------------------------------
// Orchestrated Identify Pipeline (Pl@ntNet Primary -> Gemini Fallback -> Safe Tips)
// ---------------------------------------------------------------------------

export type OrchestratedIdentifyResult = ReturnType<typeof buildSafeDefaultIdentification> & {
  candidates: EnrichedVisionCandidate[];
  preselectedCandidateIndex: number | null;
  preselectionLeadMargin: number;
  providerUsed: 'plantnet' | 'gemini' | 'none';
  fallbackUsed: boolean;
  bothProvidersFailed: boolean;
  showNameSearchFallback: boolean;
  attribution?: typeof PLANTNET_ATTRIBUTION;
  diagnostic: ScanDiagnosticEntry;
};

export async function identifyPlantWithProviders(params: {
  images: VisionImageInput[];
  language: 'en' | 'hi';
  userId: string;
  authHeader?: string;
  environmentHint?: string;
}): Promise<OrchestratedIdentifyResult> {
  const cappedImages = params.images.slice(0, 3);
  const byteSizes = cappedImages.map((img) => {
    if (typeof img.bytes === 'number' && img.bytes > 0) return img.bytes;
    const cleaned = stripBase64DataUrlHeader(img.base64);
    return Math.max(0, Math.floor((cleaned.length * 3) / 4));
  });
  const totalBytes = byteSizes.reduce((a, b) => a + b, 0);
  const mimeTypes = cappedImages.map((img) => img.mimeType);
  const organs: PlantOrganType[] = cappedImages.map((img) => img.organ || 'auto');

  const cacheKey = computeImagesHashKey(cappedImages, params.language);
  const cachedHit = orchestratorScanCache.get(cacheKey);
  if (cachedHit) {
    const diag = recordScanDiagnostic(params.userId, {
      imageCount: cappedImages.length,
      byteSizes,
      totalBytes,
      mimeTypes,
      organs,
      providerUsed: 'cache',
      fallbackUsed: cachedHit.fallbackUsed,
      httpStatusOrCategory: 'CACHE_HIT',
      latencyMs: 0,
      parsePassed: true,
      candidateCount: cachedHit.candidates.length,
      topScore: cachedHit.candidates[0]?.score ?? cachedHit.confidence ?? 0,
    });
    return {
      ...structuredClone(cachedHit),
      diagnostic: diag,
    };
  }

  const primaryProvider = runtimeHooks.primaryProviderOverride ?? new PlantNetVisionProvider();
  const fallbackProvider = runtimeHooks.fallbackProviderOverride ?? new GeminiVisionProvider();

  const startedAt = runtimeHooks.now();
  const primaryOut = await primaryProvider.identify({
    images: cappedImages,
    language: params.language,
    environmentHint: params.environmentHint,
  });

  const primaryTopScore = primaryOut.candidates[0]?.score ?? 0;
  const shouldFallbackToGemini =
    !primaryOut.parsePassed ||
    primaryOut.candidates.length === 0 ||
    primaryTopScore < PLANTNET_MIN_ACCEPTABLE_SCORE ||
    Boolean(primaryOut.errorCode);

  let chosenOut: VisionProviderOutput = primaryOut;
  let fallbackUsed = false;

  if (shouldFallbackToGemini) {
    fallbackUsed = true;
    const fallbackOut = await fallbackProvider.identify({
      images: cappedImages,
      language: params.language,
      environmentHint: params.environmentHint,
    });
    if (fallbackOut.parsePassed && !fallbackOut.errorCode) {
      chosenOut = fallbackOut;
    } else {
      // Both providers failed — return calm fallback with distinct friendly message, Name Search CTA & retake tips
      const latencyMs = Math.max(0, runtimeHooks.now() - startedAt);
      const isHi = params.language === 'hi';
      const resolvedCode = fallbackOut.errorCode || primaryOut.errorCode || 'VISION_UNAVAILABLE';
      const friendlyMessage = formatFriendlyVisionFailureMessage(resolvedCode, isHi);
      const safe = buildSafeDefaultIdentification({
        language: params.language,
        upstreamError: {
          code: resolvedCode,
          message: friendlyMessage,
        },
      });
      safe.retakeTips = isHi ? [...SCAN_RETAKE_TIPS_HI] : [...SCAN_RETAKE_TIPS_EN];
      const diag = recordScanDiagnostic(params.userId, {
        imageCount: cappedImages.length,
        byteSizes,
        totalBytes,
        mimeTypes,
        organs,
        providerUsed: 'none',
        fallbackUsed: true,
        httpStatusOrCategory: `primary:${primaryOut.httpStatusOrCategory}|fallback:${fallbackOut.httpStatusOrCategory}`,
        latencyMs,
        parsePassed: false,
        candidateCount: 0,
        topScore: 0,
        errorCode: fallbackOut.errorCode || primaryOut.errorCode,
      });

      return {
        ...safe,
        candidates: [],
        preselectedCandidateIndex: null,
        preselectionLeadMargin: 0,
        providerUsed: 'none',
        fallbackUsed: true,
        bothProvidersFailed: true,
        showNameSearchFallback: true,
        diagnostic: diag,
      };
    }
  }

  // Enrich each candidate against plant_catalog in parallel (by lower(latin_name)/scientific_name or synonym)
  const enrichedList = await Promise.all(
    chosenOut.candidates.slice(0, 5).map((cand) => enrichCandidateWithCatalog(cand, params.authHeader)),
  );
  const enrichedCandidates = enrichedList.map((e) => e.enriched);
  const topMatch = enrichedList[0] ?? null;
  const preselection = evaluateCandidatePreselection(enrichedCandidates);
  const isHi = params.language === 'hi';

  let baseResult: ReturnType<typeof buildSafeDefaultIdentification>;

  if (chosenOut.provider === 'gemini' && chosenOut.geminiPayload) {
    baseResult = structuredClone(chosenOut.geminiPayload);
    baseResult.retakeTips =
      baseResult.retakeTips && baseResult.retakeTips.length > 0
        ? baseResult.retakeTips
        : isHi
        ? [...SCAN_RETAKE_TIPS_HI]
        : [...SCAN_RETAKE_TIPS_EN];
    if (topMatch?.catalogRow) {
      applyCatalogRowToResult(baseResult, topMatch.catalogRow, topMatch.catalogSource, params.language);
    }
  } else {
    // Pl@ntNet succeeded — build rich identification payload from top match + catalog + post-ID Gemini care/background
    const topCand = enrichedCandidates[0];
    const topRow = topMatch?.catalogRow ?? null;
    const baseCareWaterDays = topRow?.water_frequency_days || 7;
    const baseSunlight = topRow?.light_description || (isHi ? 'मध्यम अप्रत्यक्ष रोशनी' : 'Medium indirect light');

    // Ask Gemini to explain care (using catalog facts first) and inspect photo background hints
    const explainFn =
      runtimeHooks.explainPostIdOverride === null
        ? null
        : runtimeHooks.explainPostIdOverride ?? explainPlantCareAndBackgroundWithGemini;

    const postIdCare =
      explainFn && topCand
        ? await explainFn({
            images: cappedImages,
            commonName: topCand.commonName,
            scientificName: topCand.scientificName,
            hindiName: topCand.hindiName,
            catalogCareSummary: topRow?.care_summary,
            wateringIntervalDays: baseCareWaterDays,
            sunlight: baseSunlight,
            language: params.language,
          })
        : null;

    baseResult = buildSafeDefaultIdentification({
      language: params.language,
      upstreamError: { code: '', message: '' },
    });
    baseResult.upstreamError = undefined;
    baseResult.isPlantDetected = enrichedCandidates.length > 0;
    // Never auto-create silently; mark identified only if top score >= 0.2 (UI still shows candidates + Confirm)
    baseResult.identified = Boolean(topCand && preselection.meetsThreshold);
    baseResult.commonName = topCand?.commonName || 'Unknown plant';
    baseResult.localizedCommonName =
      (isHi && topCand?.hindiName ? topCand.hindiName : topCand?.commonName) || 'Unknown plant';
    baseResult.plant_name = topCand?.commonName || 'Unknown plant';
    baseResult.scientificName = topCand?.scientificName || 'Species undetermined';
    baseResult.likelySpecies = topCand?.scientificName || 'Species undetermined';
    baseResult.family = topCand?.family || '';
    baseResult.confidence = topCand?.score ?? 0;
    baseResult.visionProvider = chosenOut.providerModel || 'plantnet-v2';
    baseResult.retakeTips = isHi ? [...SCAN_RETAKE_TIPS_HI] : [...SCAN_RETAKE_TIPS_EN];
    baseResult.explanation =
      postIdCare?.explanation ||
      topRow?.care_summary ||
      (isHi
        ? `Pl@ntNet द्वारा ${topCand?.commonName || 'पौधे'} की पहचान की गई। नीचे सही विकल्प चुनें और पुष्टि करें।`
        : `Identified via Pl@ntNet as ${topCand?.commonName || 'a plant'}. Review the candidates below and confirm before adding.`);
    baseResult.care_tips = postIdCare?.care_tips || topRow?.watering_guidance || baseResult.care_tips;
    if (postIdCare?.health_status) {
      baseResult.health_status = postIdCare.health_status;
    }
    if (postIdCare?.recommended_task) {
      baseResult.recommended_task = postIdCare.recommended_task;
    }
    if (postIdCare?.backgroundHints) {
      baseResult.backgroundHints = {
        ...baseResult.backgroundHints,
        ...postIdCare.backgroundHints,
        observation:
          postIdCare.backgroundHints.observation || baseResult.backgroundHints.observation,
      };
      baseResult.suggestedLocation =
        postIdCare.backgroundHints.suggestedRoom || baseResult.suggestedLocation;
    }

    if (topRow) {
      applyCatalogRowToResult(baseResult, topRow, topMatch?.catalogSource, params.language);
    } else {
      baseResult.dataSourceTier = 'general_knowledge';
      baseResult.sourceBadge = isHi ? 'Pl@ntNet द्वारा पहचाना गया' : 'Identified via Pl@ntNet';
    }
  }

  // Enforce strict non-plant honesty when Gemini says isPlantDetected=false
  const noPlantDetected = chosenOut.provider === 'gemini' && baseResult.isPlantDetected === false;
  if (noPlantDetected) {
    baseResult.identified = false;
  } else {
    // Only consider preselected when margin rule passes (score >= 0.75 & lead >= 0.2)
    baseResult.identified = preselection.meetsThreshold;
  }

  baseResult.alternatives = enrichedCandidates.map((c) => ({
    commonName: c.commonName,
    scientificName: c.scientificName,
    confidence: c.score,
    reason: c.reason,
  }));

  const latencyMs = Math.max(0, runtimeHooks.now() - startedAt);
  const diag = recordScanDiagnostic(params.userId, {
    imageCount: cappedImages.length,
    byteSizes,
    totalBytes,
    mimeTypes,
    organs,
    providerUsed: chosenOut.provider,
    fallbackUsed,
    httpStatusOrCategory: fallbackUsed
      ? `primary:${primaryOut.httpStatusOrCategory}->gemini:${chosenOut.httpStatusOrCategory}`
      : chosenOut.httpStatusOrCategory,
    latencyMs,
    parsePassed: chosenOut.parsePassed,
    candidateCount: enrichedCandidates.length,
    topScore: enrichedCandidates[0]?.score ?? 0,
    errorCode: fallbackUsed ? primaryOut.errorCode : undefined,
  });

  const finalResult: OrchestratedIdentifyResult = {
    ...baseResult,
    candidates: enrichedCandidates,
    preselectedCandidateIndex: noPlantDetected ? null : preselection.preselectedIndex,
    preselectionLeadMargin: preselection.leadMargin,
    providerUsed: chosenOut.provider,
    fallbackUsed,
    bothProvidersFailed: false,
    showNameSearchFallback: enrichedCandidates.length === 0 || !preselection.meetsThreshold,
    attribution: chosenOut.provider === 'plantnet' ? PLANTNET_ATTRIBUTION : undefined,
    diagnostic: diag,
  };

  if (enrichedCandidates.length > 0) {
    orchestratorScanCache.set(cacheKey, structuredClone(finalResult), SCAN_CACHE_TTL_MS);
  }

  return finalResult;
}

function applyCatalogRowToResult(
  result: ReturnType<typeof buildSafeDefaultIdentification>,
  row: PlantCatalogRow,
  source: string | undefined,
  language: 'en' | 'hi',
): void {
  if (row.scientific_name) {
    result.scientificName = row.scientific_name;
    result.likelySpecies = row.scientific_name;
  }
  if (row.common_name) {
    result.commonName = row.common_name;
    result.plant_name = row.common_name;
    result.localizedCommonName =
      language === 'hi' && row.hindi_name ? row.hindi_name : row.common_name;
  }
  if (row.family) result.family = row.family;
  if (
    row.indoor_outdoor === 'indoor' ||
    row.indoor_outdoor === 'outdoor' ||
    row.indoor_outdoor === 'both'
  ) {
    result.indoorOutdoorSuitability = row.indoor_outdoor;
  }
  if (row.water_frequency_days) {
    result.careRequirements.wateringIntervalDays = row.water_frequency_days;
    result.watering_frequency_days = row.water_frequency_days;
  }
  if (row.fertilizing_interval_days) {
    result.careRequirements.fertilizingIntervalDays = row.fertilizing_interval_days;
  }
  if (row.pruning_interval_days) {
    result.careRequirements.pruningIntervalDays = row.pruning_interval_days;
  }
  if (row.light_description) result.careRequirements.sunlight = row.light_description;
  if (row.watering_guidance) result.careRequirements.watering = row.watering_guidance;
  if (row.soil_type) result.careRequirements.soil = row.soil_type;
  if (row.humidity) result.careRequirements.humidity = row.humidity;
  if (row.temperature_range) result.careRequirements.temperature = row.temperature_range;
  if (row.fertilizer_type) result.careRequirements.fertilizer = row.fertilizer_type;
  if (row.pet_safe === false && row.toxicity_to_pets && !result.warnings.includes(row.toxicity_to_pets)) {
    result.warnings = [row.toxicity_to_pets, ...result.warnings].slice(0, 6);
  }
  if (row.source_url && !(result.researchSources || []).some((s) => s.url === row.source_url)) {
    result.researchSources = [
      ...(result.researchSources || []),
      {
        title: `${row.common_name || 'Plant'} Botanical Reference`,
        url: row.source_url,
        publisher: row.source_attribution || 'Plantify Botanical Catalog',
      },
    ].slice(0, 5);
  }
  result.searchEnriched = Boolean(row.source_url);
  result.searchProvider = source || 'plant_catalog';
  result.dataSourceTier = source === 'supabase_plant_catalog' ? 'supabase_cache' : 'grounded_research';
  result.sourceBadge =
    language === 'hi' ? 'Plantify कैटलॉग से मिलान' : 'Matched in Plantify Catalog';
}
