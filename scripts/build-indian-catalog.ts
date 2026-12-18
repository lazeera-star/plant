#!/usr/bin/env node
/**
 * Plantify Verified Indian Plant Catalog Builder (Local CLI Script)
 *
 * Reads data/indian-plants-seed.csv (latin_name, common_name, hindi_name)
 * and verifies each plant at <= 1 request/second against:
 *   1. GBIF /v1/species/match (kingdom=Plantae), rejecting fuzzy/low-confidence
 *      matches and resolving synonyms to accepted names.
 *   2. GBIF /v1/species/{usageKey}/vernacularNames filtered in code to
 *      Hindi, Kannada, Tamil, Telugu, and Marathi with source datasets.
 *   3. Wikidata SPARQL by scientific name (wdt:P225) for Hindi & Kannada fallbacks.
 *   4. Wikimedia Commons API ONLY for CC0 / Public Domain / CC BY / CC BY-SA images
 *      with verified author, license, and source URL.
 *
 * Writes locally (never writes to Supabase from code):
 *   - out/catalog_import.csv
 *   - out/rejected.csv
 *   - docs/PLANT_CATALOG_VERIFIED.sql (idempotent & additive; never overwrites non-empty columns)
 *
 * Usage:
 *   npx tsx scripts/build-indian-catalog.ts
 *   npx tsx scripts/build-indian-catalog.ts --input data/indian-plants-seed.csv
 */

import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

export const DESCRIPTIVE_USER_AGENT =
  'PlantifyIndianCatalogBuilder/1.0 (+https://plantify.app; verified-botanical-catalog)';

export const DEFAULT_INPUT_CSV = path.resolve(process.cwd(), 'data/indian-plants-seed.csv');
export const DEFAULT_OUT_IMPORT_CSV = path.resolve(process.cwd(), 'out/catalog_import.csv');
export const DEFAULT_OUT_REJECTED_CSV = path.resolve(process.cwd(), 'out/rejected.csv');
export const DEFAULT_OUT_SQL = path.resolve(process.cwd(), 'docs/PLANT_CATALOG_VERIFIED.sql');
export const DEFAULT_EXISTING_SQL_PATH = path.resolve(
  process.cwd(),
  'docs/PLANT_CATALOG_EXPANSION.sql',
);

export const MIN_GBIF_CONFIDENCE = 90;
export const DEFAULT_RATE_LIMIT_MS = 1000;
export const DEFAULT_TIMEOUT_MS = 15_000;
export const DEFAULT_MAX_RETRIES = 3;

export interface SeedPlantRow {
  latin_name: string;
  common_name: string;
  hindi_name: string;
}

export interface GbifMatchApiResponse {
  usageKey?: number;
  acceptedUsageKey?: number;
  scientificName?: string;
  canonicalName?: string;
  species?: string;
  family?: string;
  kingdom?: string;
  rank?: string;
  status?: string;
  confidence?: number;
  matchType?: string;
  synonym?: boolean;
}

export interface GbifSpeciesApiResponse {
  key?: number;
  scientificName?: string;
  canonicalName?: string;
  species?: string;
  family?: string;
  kingdom?: string;
  rank?: string;
  taxonomicStatus?: string;
}

export interface GbifVernacularNameEntry {
  vernacularName?: string;
  language?: string;
  country?: string;
  source?: string;
  datasetKey?: string;
}

export interface FilteredVernacularRecord {
  language: 'hi' | 'kn' | 'ta' | 'te' | 'mr';
  name: string;
  source: string;
}

export interface CommonsImageVerification {
  imageUrl: string;
  author: string;
  license: string;
  sourceUrl: string;
}

export interface VerifiedCatalogRecord {
  id: string;
  input_latin_name: string;
  latin_name: string;
  common_name: string;
  family: string;
  gbif_usage_key: number;
  taxonomic_status: string;
  hindi_name: string;
  kannada_name: string;
  other_names: string;
  native_region: string;
  source_name: string;
  source_url: string;
  source_license: string;
  image_url: string;
  image_author: string;
  image_license: string;
  image_source_url: string;
  vernacular_sources: string;
}

export interface RejectedCatalogRecord {
  latin_name: string;
  common_name: string;
  hindi_name: string;
  reason: string;
  gbif_match_type: string;
  gbif_confidence: string;
  gbif_status: string;
}

export interface BuildCounts {
  inputPlants: number;
  matched: number;
  rejected: number;
  newPlants: number;
  withHindiName: number;
  withKannadaName: number;
  withImage: number;
}

export interface HttpFetcherResult {
  status: number;
  ok: boolean;
  headers: { get(name: string): string | null };
  json(): Promise<unknown>;
  text(): Promise<string>;
}

export type HttpFetcher = (
  url: string,
  init?: { headers?: Record<string, string>; signal?: AbortSignal },
) => Promise<HttpFetcherResult>;

// ---------------------------------------------------------------------------
// RFC 4180 CSV Parsing & Formatting (zero external dependencies)
// ---------------------------------------------------------------------------

export function parseCsvLine(line: string): string[] {
  const fields: string[] = [];
  let current = '';
  let inQuotes = false;

  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (inQuotes) {
      if (ch === '"') {
        if (i + 1 < line.length && line[i + 1] === '"') {
          current += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        current += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      fields.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  fields.push(current.trim());
  return fields;
}

export function parseSeedCsv(csvText: string): SeedPlantRow[] {
  const clean = csvText.replace(/^\uFEFF/, '');
  const rawLines = clean
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !line.startsWith('#'));

  if (rawLines.length === 0) return [];

  const header = parseCsvLine(rawLines[0]).map((h) => h.toLowerCase().replace(/\s+/g, '_'));
  const latinIdx = header.findIndex((h) =>
    ['latin_name', 'scientific_name', 'binomial', 'latin'].includes(h),
  );
  const commonIdx = header.findIndex((h) => ['common_name', 'english_name', 'name'].includes(h));
  const hindiIdx = header.findIndex((h) => ['hindi_name', 'hindi'].includes(h));

  const hasHeader = latinIdx !== -1;
  const startRow = hasHeader ? 1 : 0;
  const colLatin = hasHeader ? latinIdx : 0;
  const colCommon = hasHeader ? commonIdx : 1;
  const colHindi = hasHeader ? hindiIdx : 2;

  const rows: SeedPlantRow[] = [];
  for (let i = startRow; i < rawLines.length; i++) {
    const cols = parseCsvLine(rawLines[i]);
    const latin = (cols[colLatin] ?? '').trim();
    const common = colCommon >= 0 ? (cols[colCommon] ?? '').trim() : '';
    const hindi = colHindi >= 0 ? (cols[colHindi] ?? '').trim() : '';
    if (!latin && !common) continue;
    rows.push({
      latin_name: latin,
      common_name: common,
      hindi_name: hindi,
    });
  }
  return rows;
}

export function escapeCsvCell(value: unknown): string {
  const str = value === null || value === undefined ? '' : String(value);
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function formatCsv<T extends object>(rows: T[], columns: readonly (keyof T & string)[]): string {
  const headerLine = columns.map((col) => escapeCsvCell(col)).join(',');
  const dataLines = rows.map((row) =>
    columns.map((col) => escapeCsvCell((row as Record<string, unknown>)[col] ?? '')).join(','),
  );
  return `${[headerLine, ...dataLines].join('\n')}\n`;
}

// ---------------------------------------------------------------------------
// Rate-Limited HTTP Client (1 request/sec + retry with backoff)
// ---------------------------------------------------------------------------

export class RateLimitedHttpClient {
  private lastRequestAtMs = 0;
  private readonly minIntervalMs: number;
  private readonly maxRetries: number;
  private readonly timeoutMs: number;
  private readonly fetcher: HttpFetcher;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly now: () => number;

  constructor(options?: {
    minIntervalMs?: number;
    maxRetries?: number;
    timeoutMs?: number;
    fetcher?: HttpFetcher;
    sleep?: (ms: number) => Promise<void>;
    now?: () => number;
  }) {
    this.minIntervalMs = options?.minIntervalMs ?? DEFAULT_RATE_LIMIT_MS;
    this.maxRetries = options?.maxRetries ?? DEFAULT_MAX_RETRIES;
    this.timeoutMs = options?.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    this.fetcher =
      options?.fetcher ??
      ((url, init) => fetch(url, init) as unknown as Promise<HttpFetcherResult>);
    this.sleep = options?.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
    this.now = options?.now ?? (() => Date.now());
  }

  private async waitRateSlot(): Promise<void> {
    if (this.minIntervalMs <= 0) return;
    const elapsed = this.now() - this.lastRequestAtMs;
    if (this.lastRequestAtMs > 0 && elapsed < this.minIntervalMs) {
      await this.sleep(this.minIntervalMs - elapsed);
    }
    this.lastRequestAtMs = this.now();
  }

  async getJson<T>(url: string, extraHeaders?: Record<string, string>): Promise<T | null> {
    let attempt = 0;
    while (attempt <= this.maxRetries) {
      await this.waitRateSlot();
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), this.timeoutMs);
      try {
        const resp = await this.fetcher(url, {
          headers: {
            Accept: 'application/json',
            'User-Agent': DESCRIPTIVE_USER_AGENT,
            ...(extraHeaders || {}),
          },
          signal: controller.signal,
        });

        if (resp.ok) {
          return (await resp.json()) as T;
        }

        const retryable = resp.status === 429 || (resp.status >= 500 && resp.status <= 599);
        if (!retryable || attempt >= this.maxRetries) {
          return null;
        }

        const retryAfterRaw = resp.headers.get('retry-after');
        const retryAfterSec = retryAfterRaw ? Number(retryAfterRaw) : Number.NaN;
        const delayMs =
          Number.isFinite(retryAfterSec) && retryAfterSec > 0
            ? Math.min(30_000, Math.round(retryAfterSec * 1000))
            : Math.min(10_000, 1000 * Math.pow(2, attempt));
        await this.sleep(delayMs);
      } catch {
        if (attempt >= this.maxRetries) {
          return null;
        }
        await this.sleep(Math.min(10_000, 1000 * Math.pow(2, attempt)));
      } finally {
        clearTimeout(timer);
      }
      attempt += 1;
    }
    return null;
  }
}

// ---------------------------------------------------------------------------
// 1. GBIF Species Match & Synonym Resolution
// ---------------------------------------------------------------------------

const ALLOWED_TAXA_RANKS = new Set(['SPECIES', 'SUBSPECIES', 'VARIETY', 'FORM']);
const ACCEPTED_STATUSES = new Set(['ACCEPTED']);
const SYNONYM_STATUSES = new Set([
  'SYNONYM',
  'HETEROTYPIC_SYNONYM',
  'HOMOTYPIC_SYNONYM',
  'PROPARTE_SYNONYM',
]);

export interface GbifEvaluationResult {
  ok: boolean;
  reason?: string;
  usageKey?: number;
  acceptedName?: string;
  family?: string;
  status?: string;
  matchType: string;
  confidence: number;
  needsAcceptedLookupKey?: number;
}

export function evaluateGbifMatchResponse(resp: GbifMatchApiResponse | null): GbifEvaluationResult {
  if (!resp || typeof resp !== 'object') {
    return {
      ok: false,
      reason: 'GBIF species/match request failed or returned empty payload',
      matchType: 'NONE',
      confidence: 0,
    };
  }

  const matchType = String(resp.matchType || 'NONE').toUpperCase();
  const confidence = Number(resp.confidence ?? 0);
  const status = String(resp.status || '').toUpperCase();
  const kingdom = String(resp.kingdom || '');
  const rank = String(resp.rank || '').toUpperCase();

  if (matchType !== 'EXACT') {
    return {
      ok: false,
      reason: `Rejected non-exact GBIF match (matchType=${matchType})`,
      matchType,
      confidence,
      status,
    };
  }

  if (!Number.isFinite(confidence) || confidence < MIN_GBIF_CONFIDENCE) {
    return {
      ok: false,
      reason: `Rejected low-confidence GBIF match (confidence=${confidence})`,
      matchType,
      confidence,
      status,
    };
  }

  if (kingdom.toLowerCase() !== 'plantae') {
    return {
      ok: false,
      reason: `Rejected non-Plantae GBIF match (kingdom=${kingdom || 'unknown'})`,
      matchType,
      confidence,
      status,
    };
  }

  if (!ALLOWED_TAXA_RANKS.has(rank)) {
    return {
      ok: false,
      reason: `Rejected non-species GBIF rank (rank=${rank || 'unknown'})`,
      matchType,
      confidence,
      status,
    };
  }

  const isSynonym = Boolean(resp.synonym) || SYNONYM_STATUSES.has(status);
  if (isSynonym) {
    if (typeof resp.acceptedUsageKey === 'number' && resp.acceptedUsageKey > 0) {
      return {
        ok: true,
        usageKey: resp.acceptedUsageKey,
        acceptedName: String(resp.species || resp.canonicalName || '').trim(),
        family: String(resp.family || '').trim(),
        status: 'SYNONYM_RESOLVED',
        matchType,
        confidence,
        needsAcceptedLookupKey: resp.acceptedUsageKey,
      };
    }
    return {
      ok: false,
      reason: `GBIF synonym has no acceptedUsageKey (status=${status})`,
      matchType,
      confidence,
      status,
    };
  }

  if (!ACCEPTED_STATUSES.has(status)) {
    return {
      ok: false,
      reason: `Rejected GBIF taxonomic status (${status || 'unknown'})`,
      matchType,
      confidence,
      status,
    };
  }

  const acceptedName = String(resp.canonicalName || resp.species || '').trim();
  if (!resp.usageKey || !acceptedName) {
    return {
      ok: false,
      reason: 'GBIF accepted match missing usageKey or canonicalName',
      matchType,
      confidence,
      status,
    };
  }

  return {
    ok: true,
    usageKey: resp.usageKey,
    acceptedName,
    family: String(resp.family || '').trim(),
    status,
    matchType,
    confidence,
  };
}

export async function matchAndResolveGbifPlant(
  client: RateLimitedHttpClient,
  latinName: string,
): Promise<GbifEvaluationResult> {
  const trimmed = latinName.trim();
  if (!trimmed) {
    return {
      ok: false,
      reason: 'Missing latin_name in input CSV',
      matchType: 'NONE',
      confidence: 0,
    };
  }

  const matchUrl = `https://api.gbif.org/v1/species/match?kingdom=Plantae&name=${encodeURIComponent(
    trimmed,
  )}`;
  const rawMatch = await client.getJson<GbifMatchApiResponse>(matchUrl);
  const evalResult = evaluateGbifMatchResponse(rawMatch);

  if (!evalResult.ok) {
    return evalResult;
  }

  if (evalResult.needsAcceptedLookupKey) {
    const acceptedUrl = `https://api.gbif.org/v1/species/${evalResult.needsAcceptedLookupKey}`;
    const acceptedResp = await client.getJson<GbifSpeciesApiResponse>(acceptedUrl);
    if (!acceptedResp || !acceptedResp.key) {
      return {
        ok: false,
        reason: `Could not resolve accepted GBIF species for usageKey=${evalResult.needsAcceptedLookupKey}`,
        matchType: evalResult.matchType,
        confidence: evalResult.confidence,
        status: 'SYNONYM',
      };
    }
    const resolvedName = String(
      acceptedResp.canonicalName || acceptedResp.species || evalResult.acceptedName || '',
    ).trim();
    if (!resolvedName) {
      return {
        ok: false,
        reason: `Resolved accepted GBIF species ${acceptedResp.key} has no canonicalName`,
        matchType: evalResult.matchType,
        confidence: evalResult.confidence,
        status: 'SYNONYM',
      };
    }
    return {
      ok: true,
      usageKey: acceptedResp.key,
      acceptedName: resolvedName,
      family: String(acceptedResp.family || evalResult.family || '').trim(),
      status: String(acceptedResp.taxonomicStatus || 'ACCEPTED').toUpperCase(),
      matchType: evalResult.matchType,
      confidence: evalResult.confidence,
    };
  }

  return evalResult;
}

// ---------------------------------------------------------------------------
// 2. GBIF Vernacular Names (Filtered Explicitly to HI, KN, TA, TE, MR)
// ---------------------------------------------------------------------------

const TARGET_VERNACULAR_LANG_MAP: Record<string, 'hi' | 'kn' | 'ta' | 'te' | 'mr'> = {
  hi: 'hi',
  hin: 'hi',
  hindi: 'hi',
  kn: 'kn',
  kan: 'kn',
  kannada: 'kn',
  ta: 'ta',
  tam: 'ta',
  tamil: 'ta',
  te: 'te',
  tel: 'te',
  telugu: 'te',
  mr: 'mr',
  mar: 'mr',
  marathi: 'mr',
};

const LANG_LABEL: Record<'hi' | 'kn' | 'ta' | 'te' | 'mr', string> = {
  hi: 'Hindi',
  kn: 'Kannada',
  ta: 'Tamil',
  te: 'Telugu',
  mr: 'Marathi',
};

export function filterIndianVernacularNames(
  entries: GbifVernacularNameEntry[] | undefined | null,
): FilteredVernacularRecord[] {
  if (!Array.isArray(entries)) return [];
  const seen = new Set<string>();
  const kept: FilteredVernacularRecord[] = [];

  for (const item of entries) {
    const rawLang = String(item?.language || '')
      .trim()
      .toLowerCase();
    const mappedLang = TARGET_VERNACULAR_LANG_MAP[rawLang];
    if (!mappedLang) continue;

    const cleanName = String(item?.vernacularName || '')
      .replace(/\s+/g, ' ')
      .trim();
    if (!cleanName) continue;

    const dedupeKey = `${mappedLang}:${cleanName.toLowerCase()}`;
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);

    const source = String(item?.source || item?.datasetKey || 'GBIF').trim();
    kept.push({
      language: mappedLang,
      name: cleanName,
      source,
    });
  }

  return kept;
}

export async function fetchGbifVernacularNames(
  client: RateLimitedHttpClient,
  usageKey: number,
): Promise<FilteredVernacularRecord[]> {
  const url = `https://api.gbif.org/v1/species/${usageKey}/vernacularNames?limit=300`;
  const resp = await client.getJson<{ results?: GbifVernacularNameEntry[] }>(url);
  return filterIndianVernacularNames(resp?.results);
}

// ---------------------------------------------------------------------------
// 3. Wikidata SPARQL Fallback for Hindi & Kannada Labels by P225
// ---------------------------------------------------------------------------

export function buildWikidataTaxonSparql(scientificName: string): string {
  const escaped = scientificName.replace(/\\/g, '\\\\').replace(/"/g, '\\"').trim();
  return [
    'SELECT ?item ?hiLabel ?knLabel ?image WHERE {',
    `  ?item wdt:P225 "${escaped}" .`,
    '  OPTIONAL { ?item rdfs:label ?hiLabel FILTER(LANG(?hiLabel) = "hi") . }',
    '  OPTIONAL { ?item rdfs:label ?knLabel FILTER(LANG(?knLabel) = "kn") . }',
    '  OPTIONAL { ?item wdt:P18 ?image . }',
    '} LIMIT 5',
  ].join('\n');
}

export interface WikidataFallbackResult {
  hindiName: string;
  kannadaName: string;
  wikidataImageTitle: string;
  wikidataEntityUrl: string;
}

export async function fetchWikidataFallbackLabels(
  client: RateLimitedHttpClient,
  scientificName: string,
): Promise<WikidataFallbackResult> {
  const query = buildWikidataTaxonSparql(scientificName);
  const url = `https://query.wikidata.org/sparql?format=json&query=${encodeURIComponent(query)}`;
  const resp = await client.getJson<{
    results?: {
      bindings?: Array<{
        item?: { value?: string };
        hiLabel?: { value?: string };
        knLabel?: { value?: string };
        image?: { value?: string };
      }>;
    };
  }>(url, { Accept: 'application/sparql-results+json' });

  const bindings = resp?.results?.bindings || [];
  let hindiName = '';
  let kannadaName = '';
  let wikidataImageTitle = '';
  let wikidataEntityUrl = '';

  for (const row of bindings) {
    if (!wikidataEntityUrl && row.item?.value) {
      wikidataEntityUrl = row.item.value.trim();
    }
    if (!hindiName && row.hiLabel?.value) {
      hindiName = row.hiLabel.value.trim();
    }
    if (!kannadaName && row.knLabel?.value) {
      kannadaName = row.knLabel.value.trim();
    }
    if (!wikidataImageTitle && row.image?.value) {
      const rawUrl = row.image.value.trim();
      const idx = rawUrl.lastIndexOf('/');
      if (idx !== -1 && idx + 1 < rawUrl.length) {
        try {
          wikidataImageTitle = decodeURIComponent(rawUrl.slice(idx + 1));
        } catch {
          wikidataImageTitle = rawUrl.slice(idx + 1);
        }
      }
    }
  }

  return {
    hindiName,
    kannadaName,
    wikidataImageTitle,
    wikidataEntityUrl,
  };
}

// ---------------------------------------------------------------------------
// 4. Wikimedia Commons ONLY Image Lookup with Strict License Verification
// ---------------------------------------------------------------------------

export function stripHtmlTags(raw: string): string {
  return String(raw || '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Strictly allows ONLY:
 *   - CC0 (Creative Commons Zero)
 *   - Public domain / PD
 *   - CC BY (any version, NO -NC or -ND)
 *   - CC BY-SA (any version, NO -NC or -ND)
 * Rejects empty, unclear, copyrighted, NC, ND, fair use, GFDL-only, etc.
 */
export function isAllowedCommonsLicense(rawLicense: string | undefined | null): boolean {
  const clean = stripHtmlTags(rawLicense || '').trim();
  if (!clean) return false;
  const upper = clean.toUpperCase().replace(/\s+/g, ' ');

  // Explicitly block non-commercial, no-derivatives, copyrighted, or unclear terms
  if (
    /\bNC\b|-NC\b|NON-?COMMERCIAL|\bND\b|-ND\b|NO-?DERIV|COPYRIGHT|ALL RIGHTS RESERVED|FAIR USE|UNKNOWN|RESTRICTED/i.test(
      upper,
    )
  ) {
    return false;
  }

  if (/^CC0(?:\s+1\.0)?(?:\b|$)/i.test(upper) || upper.includes('CREATIVE COMMONS ZERO')) {
    return true;
  }

  if (
    upper === 'PD' ||
    upper === 'PUBLIC DOMAIN' ||
    /^PD-[A-Z0-9-]+$/i.test(upper) ||
    upper.includes('PUBLIC DOMAIN')
  ) {
    return true;
  }

  if (/^CC[\s-]BY(?:[\s-]SA)?(?:\s+\d+(?:\.\d+)?)?(?:\s+[A-Z]{2,3})?(?:\b|$)/i.test(upper)) {
    return true;
  }

  return false;
}

interface CommonsImageInfoPayload {
  url?: string;
  thumburl?: string;
  descriptionurl?: string;
  mime?: string;
  extmetadata?: {
    LicenseShortName?: { value?: string };
    License?: { value?: string };
    Artist?: { value?: string };
    Credit?: { value?: string };
  };
}

interface CommonsQueryResponse {
  query?: {
    pages?: Record<
      string,
      {
        title?: string;
        imageinfo?: CommonsImageInfoPayload[];
      }
    >;
  };
}

export function extractVerifiedCommonsImage(
  resp: CommonsQueryResponse | null,
): CommonsImageVerification | null {
  const pages = resp?.query?.pages;
  if (!pages || typeof pages !== 'object') return null;

  for (const page of Object.values(pages)) {
    const info = page?.imageinfo?.[0];
    if (!info) continue;

    const mime = String(info.mime || '').toLowerCase();
    if (mime && !['image/jpeg', 'image/png', 'image/webp'].includes(mime)) {
      continue;
    }

    const imageUrl = String(info.thumburl || info.url || '').trim();
    const sourceUrl = String(info.descriptionurl || '').trim();
    if (!imageUrl || !/^https:\/\/upload\.wikimedia\.org\//i.test(imageUrl)) {
      continue;
    }

    const licenseRaw =
      info.extmetadata?.LicenseShortName?.value || info.extmetadata?.License?.value || '';
    const license = stripHtmlTags(licenseRaw);
    if (!isAllowedCommonsLicense(license)) {
      continue;
    }

    const authorRaw =
      info.extmetadata?.Artist?.value || info.extmetadata?.Credit?.value || '';
    const author = stripHtmlTags(authorRaw).slice(0, 180);

    // For CC BY / CC BY-SA, attribution author must be known; CC0/PD may omit author
    const requiresAttribution = /^CC[\s-]BY/i.test(license.toUpperCase());
    if (requiresAttribution && !author) {
      continue;
    }

    return {
      imageUrl,
      author,
      license,
      sourceUrl: sourceUrl || imageUrl,
    };
  }

  return null;
}

export async function fetchVerifiedCommonsImage(
  client: RateLimitedHttpClient,
  scientificName: string,
  preferredCommonsFileTitle?: string,
): Promise<CommonsImageVerification | null> {
  // 1. If Wikidata gave a specific Commons file title (P18), verify its license directly first
  if (preferredCommonsFileTitle && preferredCommonsFileTitle.trim()) {
    const fileTitle = preferredCommonsFileTitle.startsWith('File:')
      ? preferredCommonsFileTitle.trim()
      : `File:${preferredCommonsFileTitle.trim()}`;
    const directUrl =
      `https://commons.wikimedia.org/w/api.php?action=query&format=json` +
      `&titles=${encodeURIComponent(fileTitle)}` +
      `&prop=imageinfo&iiprop=url|mime|extmetadata&iiurlwidth=1024`;
    const directResp = await client.getJson<CommonsQueryResponse>(directUrl);
    const verified = extractVerifiedCommonsImage(directResp);
    if (verified) return verified;
  }

  // 2. Otherwise search Wikimedia Commons File namespace by exact scientific name
  const searchUrl =
    `https://commons.wikimedia.org/w/api.php?action=query&format=json` +
    `&generator=search&gsrnamespace=6&gsrlimit=6` +
    `&gsrsearch=${encodeURIComponent(`"${scientificName}" filetype:bitmap`)}` +
    `&prop=imageinfo&iiprop=url|mime|extmetadata&iiurlwidth=1024`;
  const searchResp = await client.getJson<CommonsQueryResponse>(searchUrl);
  return extractVerifiedCommonsImage(searchResp);
}

// ---------------------------------------------------------------------------
// SQL Generation (Idempotent, Additive, Never Overwrites Non-Empty Columns)
// ---------------------------------------------------------------------------

export function sqlQuote(value: string): string {
  return `'${String(value || '').replace(/'/g, "''")}'`;
}

export function toStablePlantId(latinName: string, commonName?: string): string {
  const base = (commonName || latinName)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80);
  const latinSlug = latinName
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80);
  return latinSlug || base || 'plant-verified';
}

export function generateVerifiedCatalogSql(records: VerifiedCatalogRecord[]): string {
  const lines: string[] = [
    '-- =============================================================================',
    '-- Plantify Verified Indian Plant Catalog Migration (Idempotent & Additive)',
    '-- Generated by scripts/build-indian-catalog.ts',
    '-- - Adds verified metadata columns if missing.',
    '-- - Inserts new plants not yet in public.plant_catalog (compared on lower(latin_name)).',
    '-- - For existing plants, fills ONLY NULL or blank columns (never overwrites).',
    '-- - Leaves care fields empty for downstream enrichment as "estimated".',
    '-- - Preserves strict read-only RLS for authenticated users (zero anon access).',
    '-- =============================================================================',
    '',
    'alter table if exists public.plant_catalog',
    "  add column if not exists latin_name text not null default '',",
    "  add column if not exists family text not null default '',",
    "  add column if not exists hindi_name text not null default '',",
    "  add column if not exists kannada_name text not null default '',",
    "  add column if not exists other_names text not null default '',",
    "  add column if not exists native_region text not null default '',",
    "  add column if not exists source_name text not null default '',",
    "  add column if not exists source_url text not null default '',",
    "  add column if not exists source_license text not null default '',",
    "  add column if not exists image_url text not null default '',",
    "  add column if not exists image_author text not null default '',",
    "  add column if not exists image_license text not null default '',",
    "  add column if not exists image_source_url text not null default '';",
    '',
    '-- Sync blank latin_name from existing scientific_name without overwriting any populated value',
    'update public.plant_catalog',
    'set latin_name = scientific_name',
    "where nullif(trim(coalesce(latin_name, '')), '') is null",
    "  and nullif(trim(coalesce(scientific_name, '')), '') is not null;",
    '',
    'create index if not exists idx_plant_catalog_latin_name_lower',
    '  on public.plant_catalog (lower(latin_name));',
    '',
    '-- Preserve read-only RLS for signed-in users only',
    'alter table public.plant_catalog enable row level security;',
    'revoke all on table public.plant_catalog from public, anon;',
    'revoke insert, update, delete, truncate, references, trigger on table public.plant_catalog from authenticated;',
    'grant select on table public.plant_catalog to authenticated;',
    '',
    'drop policy if exists "beta_plant_catalog_read_authenticated" on public.plant_catalog;',
    'create policy "beta_plant_catalog_read_authenticated"',
    '  on public.plant_catalog',
    '  for select',
    '  to authenticated',
    '  using (auth.uid() is not null);',
    '',
  ];

  if (records.length === 0) {
    lines.push('-- No verified records to insert or update.');
    return `${lines.join('\n')}\n`;
  }

  lines.push('with verified_rows (');
  lines.push(
    '  id, common_name, scientific_name, latin_name, family, hindi_name, kannada_name,',
  );
  lines.push(
    '  other_names, native_region, source_name, source_url, source_license,',
  );
  lines.push('  image_url, image_author, image_license, image_source_url');
  lines.push(') as (values');

  records.forEach((r, idx) => {
    const comma = idx < records.length - 1 ? ',' : '';
    const tuple = [
      sqlQuote(r.id),
      sqlQuote(r.common_name || r.latin_name),
      sqlQuote(r.latin_name),
      sqlQuote(r.latin_name),
      sqlQuote(r.family),
      sqlQuote(r.hindi_name),
      sqlQuote(r.kannada_name),
      sqlQuote(r.other_names),
      sqlQuote(r.native_region),
      sqlQuote(r.source_name),
      sqlQuote(r.source_url),
      sqlQuote(r.source_license),
      sqlQuote(r.image_url),
      sqlQuote(r.image_author),
      sqlQuote(r.image_license),
      sqlQuote(r.image_source_url),
    ].join(', ');
    lines.push(`  (${tuple})${comma}`);
  });

  lines.push('),');
  lines.push('updated_existing as (');
  lines.push('  update public.plant_catalog as t');
  lines.push('  set');
  lines.push(
    "    latin_name = case when nullif(trim(coalesce(t.latin_name, '')), '') is null then v.latin_name else t.latin_name end,",
  );
  lines.push(
    "    family = case when nullif(trim(coalesce(t.family, '')), '') is null and v.family <> '' then v.family else t.family end,",
  );
  lines.push(
    "    hindi_name = case when nullif(trim(coalesce(t.hindi_name, '')), '') is null and v.hindi_name <> '' then v.hindi_name else t.hindi_name end,",
  );
  lines.push(
    "    kannada_name = case when nullif(trim(coalesce(t.kannada_name, '')), '') is null and v.kannada_name <> '' then v.kannada_name else t.kannada_name end,",
  );
  lines.push(
    "    other_names = case when nullif(trim(coalesce(t.other_names, '')), '') is null and v.other_names <> '' then v.other_names else t.other_names end,",
  );
  lines.push(
    "    native_region = case when nullif(trim(coalesce(t.native_region, '')), '') is null and v.native_region <> '' then v.native_region else t.native_region end,",
  );
  lines.push(
    "    source_name = case when nullif(trim(coalesce(t.source_name, '')), '') is null and v.source_name <> '' then v.source_name else t.source_name end,",
  );
  lines.push(
    "    source_url = case when nullif(trim(coalesce(t.source_url, '')), '') is null and v.source_url <> '' then v.source_url else t.source_url end,",
  );
  lines.push(
    "    source_license = case when nullif(trim(coalesce(t.source_license, '')), '') is null and v.source_license <> '' then v.source_license else t.source_license end,",
  );
  lines.push(
    "    image_url = case when nullif(trim(coalesce(t.image_url, '')), '') is null and v.image_url <> '' then v.image_url else t.image_url end,",
  );
  lines.push(
    "    image_author = case when nullif(trim(coalesce(t.image_author, '')), '') is null and v.image_author <> '' then v.image_author else t.image_author end,",
  );
  lines.push(
    "    image_license = case when nullif(trim(coalesce(t.image_license, '')), '') is null and v.image_license <> '' then v.image_license else t.image_license end,",
  );
  lines.push(
    "    image_source_url = case when nullif(trim(coalesce(t.image_source_url, '')), '') is null and v.image_source_url <> '' then v.image_source_url else t.image_source_url end,",
  );
  lines.push('    updated_at = now()');
  lines.push('  from verified_rows as v');
  lines.push(
    "  where lower(coalesce(nullif(trim(t.latin_name), ''), t.scientific_name)) = lower(v.latin_name)",
  );
  lines.push('  returning t.id');
  lines.push(')');
  lines.push('insert into public.plant_catalog (');
  lines.push(
    '  id, common_name, scientific_name, latin_name, family, hindi_name, kannada_name,',
  );
  lines.push(
    '  other_names, native_region, source_name, source_url, source_license,',
  );
  lines.push('  image_url, image_author, image_license, image_source_url');
  lines.push(')');
  lines.push('select');
  lines.push(
    '  v.id, v.common_name, v.scientific_name, v.latin_name, v.family, v.hindi_name, v.kannada_name,',
  );
  lines.push(
    '  v.other_names, v.native_region, v.source_name, v.source_url, v.source_license,',
  );
  lines.push('  v.image_url, v.image_author, v.image_license, v.image_source_url');
  lines.push('from verified_rows as v');
  lines.push('where not exists (');
  lines.push('  select 1 from public.plant_catalog as existing');
  lines.push(
    "  where lower(coalesce(nullif(trim(existing.latin_name), ''), existing.scientific_name)) = lower(v.latin_name)",
  );
  lines.push('     or existing.id = v.id');
  lines.push(')');
  lines.push('on conflict (id) do nothing;');

  return `${lines.join('\n')}\n`;
}

// ---------------------------------------------------------------------------
// Local Existing Catalog Comparison (Offline only — never touches Supabase)
// ---------------------------------------------------------------------------

export function loadKnownLocalLatinNames(existingSqlPath = DEFAULT_EXISTING_SQL_PATH): Set<string> {
  const known = new Set<string>();
  if (!fs.existsSync(existingSqlPath)) return known;
  try {
    const sqlText = fs.readFileSync(existingSqlPath, 'utf8');
    // Match tuples ('id', 'common_name', 'scientific_name', ...)
    const tupleRe = /\('[^']+',\s*'[^']*',\s*'([^']+)'/g;
    let m: RegExpExecArray | null;
    while ((m = tupleRe.exec(sqlText)) !== null) {
      const sci = m[1].replace(/''/g, "'").trim().toLowerCase();
      if (sci) known.add(sci);
    }
  } catch {
    // Ignore read issues
  }
  return known;
}

// ---------------------------------------------------------------------------
// End-to-End Pipeline
// ---------------------------------------------------------------------------

export async function processIndianCatalogRows(params: {
  seedRows: SeedPlantRow[];
  client: RateLimitedHttpClient;
  existingLatinNames?: Set<string>;
}): Promise<{
  verified: VerifiedCatalogRecord[];
  rejected: RejectedCatalogRecord[];
  counts: BuildCounts;
}> {
  const verified: VerifiedCatalogRecord[] = [];
  const rejected: RejectedCatalogRecord[] = [];
  const seenAccepted = new Set<string>();
  const existingSet = params.existingLatinNames ?? new Set<string>();

  for (const row of params.seedRows) {
    const gbif = await matchAndResolveGbifPlant(params.client, row.latin_name);
    if (!gbif.ok || !gbif.usageKey || !gbif.acceptedName) {
      rejected.push({
        latin_name: row.latin_name,
        common_name: row.common_name,
        hindi_name: row.hindi_name,
        reason: gbif.reason || 'GBIF match rejected',
        gbif_match_type: gbif.matchType,
        gbif_confidence: String(gbif.confidence),
        gbif_status: gbif.status || '',
      });
      continue;
    }

    const acceptedLower = gbif.acceptedName.toLowerCase();
    if (seenAccepted.has(acceptedLower)) {
      rejected.push({
        latin_name: row.latin_name,
        common_name: row.common_name,
        hindi_name: row.hindi_name,
        reason: `Duplicate accepted species after synonym resolution (${gbif.acceptedName})`,
        gbif_match_type: gbif.matchType,
        gbif_confidence: String(gbif.confidence),
        gbif_status: gbif.status || '',
      });
      continue;
    }
    seenAccepted.add(acceptedLower);

    // 2. GBIF vernacularNames (filtered in code to Hindi, Kannada, Tamil, Telugu, Marathi)
    const gbifVernaculars = await fetchGbifVernacularNames(params.client, gbif.usageKey);

    let hindiName =
      gbifVernaculars.find((v) => v.language === 'hi')?.name || '';
    let kannadaName =
      gbifVernaculars.find((v) => v.language === 'kn')?.name || '';

    // 3. Wikidata SPARQL fallback by scientific name (P225) for Hindi & Kannada (and optional P18 image title)
    const wikidata = await fetchWikidataFallbackLabels(params.client, gbif.acceptedName);
    if (!hindiName && wikidata.hindiName) {
      hindiName = wikidata.hindiName;
    }
    if (!kannadaName && wikidata.kannadaName) {
      kannadaName = wikidata.kannadaName;
    }
    // Fall back to user-supplied seed hindi_name only if neither GBIF nor Wikidata had one
    if (!hindiName && row.hindi_name.trim()) {
      hindiName = row.hindi_name.trim();
    }

    const otherNameParts: string[] = [];
    const seenOther = new Set<string>([
      hindiName.toLowerCase(),
      kannadaName.toLowerCase(),
    ].filter(Boolean));
    for (const v of gbifVernaculars) {
      if (seenOther.has(v.name.toLowerCase())) continue;
      seenOther.add(v.name.toLowerCase());
      otherNameParts.push(`${LANG_LABEL[v.language]}: ${v.name}`);
    }

    const vernacularSources = Array.from(
      new Set([
        ...gbifVernaculars.map((v) => `${LANG_LABEL[v.language]} (${v.source})`),
        ...(wikidata.hindiName || wikidata.kannadaName ? ['Wikidata P225'] : []),
      ]),
    ).join('; ');

    // 4. Wikimedia Commons ONLY image verification
    const commonsImage = await fetchVerifiedCommonsImage(
      params.client,
      gbif.acceptedName,
      wikidata.wikidataImageTitle,
    );

    verified.push({
      id: toStablePlantId(gbif.acceptedName, row.common_name),
      input_latin_name: row.latin_name,
      latin_name: gbif.acceptedName,
      common_name: row.common_name.trim(),
      family: gbif.family || '',
      gbif_usage_key: gbif.usageKey,
      taxonomic_status: gbif.status || 'ACCEPTED',
      hindi_name: hindiName,
      kannada_name: kannadaName,
      other_names: otherNameParts.join('; '),
      native_region: '',
      source_name: 'GBIF Backbone Taxonomy',
      source_url: `https://www.gbif.org/species/${gbif.usageKey}`,
      source_license: 'CC0 1.0 / CC BY 4.0 (GBIF)',
      image_url: commonsImage?.imageUrl || '',
      image_author: commonsImage?.author || '',
      image_license: commonsImage?.license || '',
      image_source_url: commonsImage?.sourceUrl || '',
      vernacular_sources: vernacularSources,
    });
  }

  const newPlants = verified.filter((r) => !existingSet.has(r.latin_name.toLowerCase())).length;

  const counts: BuildCounts = {
    inputPlants: params.seedRows.length,
    matched: verified.length,
    rejected: rejected.length,
    newPlants,
    withHindiName: verified.filter((r) => Boolean(r.hindi_name)).length,
    withKannadaName: verified.filter((r) => Boolean(r.kannada_name)).length,
    withImage: verified.filter((r) => Boolean(r.image_url)).length,
  };

  return { verified, rejected, counts };
}

export const CATALOG_IMPORT_COLUMNS = [
  'id',
  'input_latin_name',
  'latin_name',
  'common_name',
  'family',
  'gbif_usage_key',
  'taxonomic_status',
  'hindi_name',
  'kannada_name',
  'other_names',
  'native_region',
  'source_name',
  'source_url',
  'source_license',
  'image_url',
  'image_author',
  'image_license',
  'image_source_url',
  'vernacular_sources',
] as const;

export const REJECTED_COLUMNS = [
  'latin_name',
  'common_name',
  'hindi_name',
  'reason',
  'gbif_match_type',
  'gbif_confidence',
  'gbif_status',
] as const;

function parseCliArgs(argv: string[]): {
  inputCsv: string;
  outImportCsv: string;
  outRejectedCsv: string;
  outSql: string;
} {
  let inputCsv = DEFAULT_INPUT_CSV;
  let outImportCsv = DEFAULT_OUT_IMPORT_CSV;
  let outRejectedCsv = DEFAULT_OUT_REJECTED_CSV;
  let outSql = DEFAULT_OUT_SQL;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--input' && argv[i + 1]) {
      inputCsv = path.resolve(process.cwd(), argv[++i]);
    } else if (arg === '--out-csv' && argv[i + 1]) {
      outImportCsv = path.resolve(process.cwd(), argv[++i]);
    } else if (arg === '--out-rejected' && argv[i + 1]) {
      outRejectedCsv = path.resolve(process.cwd(), argv[++i]);
    } else if (arg === '--out-sql' && argv[i + 1]) {
      outSql = path.resolve(process.cwd(), argv[++i]);
    }
  }

  return { inputCsv, outImportCsv, outRejectedCsv, outSql };
}

async function main(): Promise<void> {
  const args = parseCliArgs(process.argv.slice(2));

  if (!fs.existsSync(args.inputCsv)) {
    console.error(
      `[build-indian-catalog] Input CSV not found at ${args.inputCsv}. Expected columns: latin_name, common_name, hindi_name`,
    );
    process.exitCode = 1;
    return;
  }

  const csvContent = fs.readFileSync(args.inputCsv, 'utf8');
  const seedRows = parseSeedCsv(csvContent);
  if (seedRows.length === 0) {
    console.error(`[build-indian-catalog] No plant rows found in ${args.inputCsv}.`);
    process.exitCode = 1;
    return;
  }

  const client = new RateLimitedHttpClient({
    minIntervalMs: DEFAULT_RATE_LIMIT_MS,
    maxRetries: DEFAULT_MAX_RETRIES,
    timeoutMs: DEFAULT_TIMEOUT_MS,
  });

  const existingLatinNames = loadKnownLocalLatinNames();
  const { verified, rejected, counts } = await processIndianCatalogRows({
    seedRows,
    client,
    existingLatinNames,
  });

  fs.mkdirSync(path.dirname(args.outImportCsv), { recursive: true });
  fs.mkdirSync(path.dirname(args.outRejectedCsv), { recursive: true });
  fs.mkdirSync(path.dirname(args.outSql), { recursive: true });

  fs.writeFileSync(args.outImportCsv, formatCsv(verified, CATALOG_IMPORT_COLUMNS), 'utf8');
  fs.writeFileSync(args.outRejectedCsv, formatCsv(rejected, REJECTED_COLUMNS), 'utf8');
  fs.writeFileSync(args.outSql, generateVerifiedCatalogSql(verified), 'utf8');

  console.log('\n=== Plantify Verified Indian Plant Catalog Summary ===');
  console.log(`Input plants:       ${counts.inputPlants}`);
  console.log(`Matched:            ${counts.matched}`);
  console.log(`Rejected:           ${counts.rejected}`);
  console.log(`New (not in local): ${counts.newPlants}`);
  console.log(`With Hindi name:    ${counts.withHindiName}`);
  console.log(`With Kannada name:  ${counts.withKannadaName}`);
  console.log(`With Commons image: ${counts.withImage}`);
  console.log(`Wrote: ${args.outImportCsv}`);
  console.log(`Wrote: ${args.outRejectedCsv}`);
  console.log(`Wrote: ${args.outSql}`);
}

const isDirectRun =
  typeof process.argv[1] === 'string' &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (isDirectRun) {
  main().catch((err) => {
    console.error(
      '[build-indian-catalog] Fatal error:',
      err instanceof Error ? err.message : String(err),
    );
    process.exitCode = 1;
  });
}
