import { apiFetchJson } from './apiClient';
import { getSupabaseAuthHeaders } from './supabase';
import { isPrivateStoragePhotoPath } from './plantPhotoStorage';
import catalogBackfillData from '../data/catalogImageBackfill.json';

export type ClientPlantImageSource =
  | 'user_photo'
  | 'catalog_url'
  | 'curated'
  | 'wikipedia'
  | 'wikimedia_commons'
  | 'botanical_svg';

export interface ClientResolvedPlantImage {
  imageUrl: string;
  source: ClientPlantImageSource;
  attribution?: string;
  author?: string;
  license?: string;
  attributionUrl?: string;
  cached?: boolean;
}

export interface BackfillImageRecord {
  imageUrl: string;
  source: 'wikipedia' | 'wikimedia_commons';
  author?: string;
  license?: string;
  attribution?: string;
  attributionUrl?: string;
}

const CATALOG_BACKFILL_MAP = catalogBackfillData as Record<string, BackfillImageRecord>;

/**
 * Curated studio botanical photography map for instant zero-network rendering of popular plants.
 */
export const CURATED_CLIENT_PLANT_IMAGES: Record<string, string> = {
  'monstera deliciosa': '/src/assets/images/plant_monstera_deliciosa_1795509821621.jpg',
  'monstera': '/src/assets/images/plant_monstera_deliciosa_1795509821621.jpg',
  'swiss cheese plant': '/src/assets/images/plant_monstera_deliciosa_1795509821621.jpg',
  'peace lily': '/src/assets/images/plant_peace_lily_1795509820178.jpg',
  'spathiphyllum wallisii': '/src/assets/images/plant_peace_lily_1795509820178.jpg',
  'spathiphyllum': '/src/assets/images/plant_peace_lily_1795509820178.jpg',
  'snake plant': '/src/assets/images/plant_snake_plant_1795509820760.jpg',
  'mother in laws tongue': '/src/assets/images/plant_snake_plant_1795509820760.jpg',
  'dracaena trifasciata': '/src/assets/images/plant_snake_plant_1795509820760.jpg',
  'sansevieria trifasciata': '/src/assets/images/plant_snake_plant_1795509820760.jpg',
  'tulsi': '/src/assets/images/plant_tulsi_basil_1795509821622.jpg',
  'holy basil': '/src/assets/images/plant_tulsi_basil_1795509821622.jpg',
  'tulsi holy basil': '/src/assets/images/plant_tulsi_basil_1795509821622.jpg',
  'ocimum tenuiflorum': '/src/assets/images/plant_tulsi_basil_1795509821622.jpg',
  'ocimum sanctum': '/src/assets/images/plant_tulsi_basil_1795509821622.jpg',
  'golden pothos': '/src/assets/images/plant_golden_pothos_1797148751686.jpg',
  'money plant': '/src/assets/images/plant_golden_pothos_1797148751686.jpg',
  'pothos': '/src/assets/images/plant_golden_pothos_1797148751686.jpg',
  'devils ivy': '/src/assets/images/plant_golden_pothos_1797148751686.jpg',
  'epipremnum aureum': '/src/assets/images/plant_golden_pothos_1797148751686.jpg',
  'aloe vera': '/src/assets/images/plant_aloe_vera_1797148754193.jpg',
  'aloe barbadensis miller': '/src/assets/images/plant_aloe_vera_1797148754193.jpg',
  'aloe barbadensis': '/src/assets/images/plant_aloe_vera_1797148754193.jpg',
  'areca palm': '/src/assets/images/plant_areca_palm_1797148753559.jpg',
  'butterfly palm': '/src/assets/images/plant_areca_palm_1797148753559.jpg',
  'dypsis lutescens': '/src/assets/images/plant_areca_palm_1797148753559.jpg',
  'chrysalidocarpus lutescens': '/src/assets/images/plant_areca_palm_1797148753559.jpg',
  'jade plant': '/src/assets/images/plant_jade_plant_1797148754649.jpg',
  'crassula ovata': '/src/assets/images/plant_jade_plant_1797148754649.jpg',
  'zz plant': '/src/assets/images/plant_zz_plant_1797148754388.jpg',
  'zamioculcas zamiifolia': '/src/assets/images/plant_zz_plant_1797148754388.jpg',
};

const STORAGE_CACHE_KEY = 'plantify_resolved_plant_images_v2';
const CACHE_MAX_ENTRIES = 320;
const memoryCache = new Map<string, ClientResolvedPlantImage>();
const inflightClientLookups = new Map<string, Promise<ClientResolvedPlantImage>>();

const BLOCKED_WIKI_PATTERNS = [
  /\.svg(\?|$)/i,
  /\.ogg(\?|$)/i,
  /\.ogv(\?|$)/i,
  /\.webm(\?|$)/i,
  /\.pdf(\?|$)/i,
  /\.tif{1,2}(\?|$)/i,
  /(^|[/_.-])(icon|logo|commons-logo|wikispecies|question[_ -]book|edit-clear|disambig|coat[_ -]of[_ -]arms|range[_ -]?map|distribution[_ -]?map|location[_ -]?map|diagram|schema|gravure)([/_.-]|$)/i,
];

function normalizeKey(value?: string): string {
  return String(value || '')
    .toLowerCase()
    .replace(/\([^)]*\)/g, ' ')
    .replace(/['’`]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function isExcludedUrl(url: string | undefined | null, excludeUrls?: Set<string> | string[]): boolean {
  if (!url) return true;
  if (!excludeUrls) return false;
  if (Array.isArray(excludeUrls)) return excludeUrls.includes(url.trim());
  return excludeUrls.has(url.trim());
}

export function isPlaceholderCatalogImage(url?: string | null): boolean {
  if (!url || typeof url !== 'string') return true;
  const trimmed = url.trim();
  if (!trimmed) return true;
  return trimmed.startsWith('/images/catalog/') || trimmed.endsWith('.svg');
}

export function isUsablePhotoUrl(url?: string | null): boolean {
  if (!url || typeof url !== 'string') return false;
  const trimmed = url.trim();
  if (!trimmed || isPlaceholderCatalogImage(trimmed)) return false;
  if (isPrivateStoragePhotoPath(trimmed)) return false;
  if (trimmed.startsWith('data:image/')) return true;
  if (trimmed.startsWith('/src/assets/images/') || trimmed.startsWith('/images/')) return true;
  if (/^https?:\/\//i.test(trimmed)) return true;
  return false;
}

export function getCategoryFallbackSvgPath(category?: string): string {
  const c = (category || '').toLowerCase();
  if (c.includes('succulent') || c.includes('cactus') || c.includes('arid')) {
    return '/images/catalog/succulent.svg';
  }
  if (c.includes('fern') || c.includes('palm')) {
    return '/images/catalog/fern_palm.svg';
  }
  if (c.includes('flower') || c.includes('bloom') || c.includes('orchid')) {
    return '/images/catalog/flowering.svg';
  }
  if (c.includes('herb') || c.includes('edible') || c.includes('fruit') || c.includes('veg')) {
    return '/images/catalog/herb_edible.svg';
  }
  if (c.includes('aroid') || c.includes('tropical') || c.includes('calathea')) {
    return '/images/catalog/aroid.svg';
  }
  return '/images/catalog/foliage.svg';
}

export function lookupBackfilledCatalogImage(
  commonName?: string,
  scientificName?: string,
): BackfillImageRecord | null {
  const keys = [scientificName, commonName]
    .map((v) => normalizeKey(v))
    .filter(Boolean);

  for (const key of keys) {
    const hit = CATALOG_BACKFILL_MAP[key];
    if (hit && hit.imageUrl && isUsablePhotoUrl(hit.imageUrl)) {
      return hit;
    }
  }
  return null;
}

function readLocalCache(key: string): ClientResolvedPlantImage | null {
  const mem = memoryCache.get(key);
  if (mem) return mem;
  if (typeof window === 'undefined' || !window.localStorage) return null;
  try {
    const raw = window.localStorage.getItem(STORAGE_CACHE_KEY);
    if (!raw) return null;
    const store = JSON.parse(raw) as Record<string, ClientResolvedPlantImage>;
    const hit = store[key];
    if (hit && hit.imageUrl) {
      memoryCache.set(key, hit);
      return hit;
    }
  } catch {
    // Ignore storage read errors
  }
  return null;
}

function writeLocalCache(key: string, value: ClientResolvedPlantImage): void {
  // Never persist base64 images or short-lived signed Storage URLs to localStorage
  if (
    value.imageUrl.startsWith('data:image/') ||
    value.imageUrl.includes('/storage/v1/object/sign/') ||
    isPrivateStoragePhotoPath(value.imageUrl)
  ) {
    return;
  }
  memoryCache.set(key, value);
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    const raw = window.localStorage.getItem(STORAGE_CACHE_KEY);
    const store = raw ? (JSON.parse(raw) as Record<string, ClientResolvedPlantImage>) : {};
    store[key] = value;
    const keys = Object.keys(store);
    if (keys.length > CACHE_MAX_ENTRIES) {
      for (const oldKey of keys.slice(0, keys.length - CACHE_MAX_ENTRIES)) {
        delete store[oldKey];
      }
    }
    window.localStorage.setItem(STORAGE_CACHE_KEY, JSON.stringify(store));
  } catch {
    // Ignore quota errors
  }
}

export function clearClientPlantImageCache(): void {
  memoryCache.clear();
  inflightClientLookups.clear();
  if (typeof window !== 'undefined' && window.localStorage) {
    try {
      window.localStorage.removeItem(STORAGE_CACHE_KEY);
    } catch {
      // ignore
    }
  }
}

/**
 * Synchronous fast-path check enforcing the strict source cascade:
 * 1. User's own scan/uploaded photo (`userPhotoUrl`)
 * 2. Catalog `image_url` (`catalogImageUrl`)
 * 3. Curated local studio photos & pre-fetched Wikimedia backfill manifest
 * 4. Local client memory/localStorage cache
 */
export function getImmediatePlantImage(
  commonName?: string,
  scientificName?: string,
  userPhotoUrl?: string | null,
  catalogImageUrl?: string | null,
  excludeUrls?: Set<string> | string[],
): ClientResolvedPlantImage | null {
  if (isUsablePhotoUrl(userPhotoUrl) && !isExcludedUrl(userPhotoUrl, excludeUrls)) {
    const cleanUrl = userPhotoUrl!.trim();
    const backfill = lookupBackfilledCatalogImage(commonName, scientificName);
    const matchesBackfill = backfill && backfill.imageUrl === cleanUrl;
    return {
      imageUrl: cleanUrl,
      source: 'user_photo',
      ...(matchesBackfill
        ? {
            author: backfill.author,
            license: backfill.license,
            attribution: backfill.attribution,
            attributionUrl: backfill.attributionUrl,
          }
        : {}),
      cached: true,
    };
  }

  if (isUsablePhotoUrl(catalogImageUrl) && !isExcludedUrl(catalogImageUrl, excludeUrls)) {
    const cleanUrl = catalogImageUrl!.trim();
    const backfill = lookupBackfilledCatalogImage(commonName, scientificName);
    const matchesBackfill = backfill && backfill.imageUrl === cleanUrl;
    return {
      imageUrl: cleanUrl,
      source: 'catalog_url',
      ...(matchesBackfill
        ? {
            author: backfill.author,
            license: backfill.license,
            attribution: backfill.attribution,
            attributionUrl: backfill.attributionUrl,
          }
        : {}),
      cached: true,
    };
  }

  const sciKey = normalizeKey(scientificName);
  const commonKey = normalizeKey(commonName);

  for (const k of [sciKey, commonKey]) {
    if (k && CURATED_CLIENT_PLANT_IMAGES[k] && !isExcludedUrl(CURATED_CLIENT_PLANT_IMAGES[k], excludeUrls)) {
      return {
        imageUrl: CURATED_CLIENT_PLANT_IMAGES[k],
        source: 'curated',
        author: 'PLANTIFY Botanical Studio',
        license: 'App Asset',
        attribution: 'PLANTIFY Botanical Studio',
        cached: true,
      };
    }
  }

  const backfill = lookupBackfilledCatalogImage(commonName, scientificName);
  if (backfill && !isExcludedUrl(backfill.imageUrl, excludeUrls)) {
    return {
      imageUrl: backfill.imageUrl,
      source: backfill.source,
      author: backfill.author,
      license: backfill.license,
      attribution: backfill.attribution,
      attributionUrl: backfill.attributionUrl,
      cached: true,
    };
  }

  const cacheKey = `${sciKey}|${commonKey}`;
  if (cacheKey !== '|') {
    const cached = readLocalCache(cacheKey);
    if (cached && cached.source !== 'botanical_svg' && !isExcludedUrl(cached.imageUrl, excludeUrls)) {
      return { ...cached, cached: true };
    }
  }

  return null;
}

// Concurrency limiter so scrolling a 24-card catalog grid stays smooth
const MAX_CONCURRENT_LOOKUPS = 4;
let activeLookups = 0;
const lookupQueue: Array<() => void> = [];

async function withConcurrencySlot<T>(task: () => Promise<T>): Promise<T> {
  if (activeLookups >= MAX_CONCURRENT_LOOKUPS) {
    await new Promise<void>((resolve) => {
      lookupQueue.push(resolve);
    });
  }
  activeLookups += 1;
  try {
    return await task();
  } finally {
    activeLookups = Math.max(0, activeLookups - 1);
    const next = lookupQueue.shift();
    if (next) next();
  }
}

function isValidDirectWikimediaUrl(url: string, title = ''): boolean {
  if (!/^https:\/\/(upload|thumb)\.wikimedia\.org\//i.test(url)) return false;
  let pathnameOnly = url;
  try {
    pathnameOnly = decodeURIComponent(new URL(url).pathname);
  } catch {
    // ignore
  }
  const combined = `${pathnameOnly} ${title}`;
  if (BLOCKED_WIKI_PATTERNS.some((rx) => rx.test(combined))) return false;
  return /\.(jpe?g|png|webp)(\?|$)/i.test(url);
}

function stripHtmlTags(raw?: string): string {
  if (!raw) return '';
  return raw
    .replace(/<[^>]*>/g, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#0*39;|&apos;/gi, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

function cleanWikiUtm(url: string): string {
  try {
    const parsed = new URL(url);
    for (const k of Array.from(parsed.searchParams.keys())) {
      if (k.startsWith('utm_')) parsed.searchParams.delete(k);
    }
    return parsed.toString();
  } catch {
    return url;
  }
}

async function directWikimediaFallback(
  scientificName?: string,
  commonName?: string,
  excludeUrls?: Set<string> | string[],
  customFetch?: typeof fetch,
): Promise<ClientResolvedPlantImage | null> {
  const doFetch = customFetch || fetch;
  const terms: string[] = [];
  const pushTerm = (v?: string) => {
    const clean = (v || '').replace(/\([^)]*\)/g, ' ').replace(/\s+/g, ' ').trim();
    if (
      clean.length >= 2 &&
      !/^(species|unknown|custom plant|unidentified)/i.test(clean) &&
      !terms.includes(clean)
    ) {
      terms.push(clean);
    }
  };
  pushTerm(scientificName);
  const sciWords = (scientificName || '').replace(/\([^)]*\)/g, ' ').trim().split(/\s+/).filter(Boolean);
  if (sciWords.length >= 3) {
    pushTerm(`${sciWords[0]} ${sciWords[1]}`);
  }
  pushTerm(commonName);

  // 1. Try Wikipedia REST summary by scientific name first, then common name
  for (const term of terms) {
    try {
      const resp = await doFetch(
        `https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(term.replace(/\s+/g, '_'))}`,
        { headers: { Accept: 'application/json' } },
      );
      if (!resp.ok) continue;
      const data = (await resp.json()) as {
        type?: string;
        title?: string;
        content_urls?: { desktop?: { page?: string } };
        thumbnail?: { source?: string };
        originalimage?: { source?: string };
      };
      if (data.type === 'disambiguation') continue;
      const candidates = [data.thumbnail?.source, data.originalimage?.source].filter(
        (u): u is string => typeof u === 'string' && u.trim().length > 0,
      );
      const validRaw = candidates.find(
        (u) => isValidDirectWikimediaUrl(u, data.title || term) && !isExcludedUrl(cleanWikiUtm(u), excludeUrls),
      );
      if (validRaw) {
        return {
          imageUrl: cleanWikiUtm(validRaw),
          source: 'wikipedia',
          attribution: `Wikipedia · ${data.title || term}`,
          attributionUrl: data.content_urls?.desktop?.page,
          cached: false,
        };
      }
    } catch {
      // Try next term
    }
  }

  // 2. Try Wikimedia Commons search (scientific name -> common name) with extmetadata attribution
  for (const term of terms) {
    try {
      const searchResp = await doFetch(
        `https://commons.wikimedia.org/w/api.php?action=query&list=search&srnamespace=6` +
          `&srsearch=${encodeURIComponent(`${term} plant`)}&srlimit=5&format=json&origin=*`,
        { headers: { Accept: 'application/json' } },
      );
      if (!searchResp.ok) continue;
      const searchData = (await searchResp.json()) as {
        query?: { search?: Array<{ title?: string }> };
      };
      const titles = (searchData?.query?.search || [])
        .map((i) => i.title || '')
        .filter((t) => /^File:/i.test(t) && /\.(jpe?g|png|webp)$/i.test(t) && !BLOCKED_WIKI_PATTERNS.some((rx) => rx.test(t)))
        .slice(0, 3);
      if (titles.length === 0) continue;

      const infoResp = await doFetch(
        `https://commons.wikimedia.org/w/api.php?action=query&prop=imageinfo&iiprop=url|mime|extmetadata` +
          `&iiurlwidth=640&titles=${encodeURIComponent(titles.join('|'))}&format=json&origin=*`,
        { headers: { Accept: 'application/json' } },
      );
      if (!infoResp.ok) continue;
      const infoData = (await infoResp.json()) as {
        query?: {
          pages?: Record<
            string,
            {
              title?: string;
              imageinfo?: Array<{
                thumburl?: string;
                url?: string;
                mime?: string;
                descriptionurl?: string;
                extmetadata?: {
                  Artist?: { value?: string };
                  LicenseShortName?: { value?: string };
                  LicenseUrl?: { value?: string };
                };
              }>;
            }
          >;
        };
      };
      for (const page of Object.values(infoData?.query?.pages || {})) {
        const info = page.imageinfo?.[0];
        if (!info) continue;
        if (info.mime && !/^image\/(jpeg|png|webp)$/i.test(info.mime)) continue;
        const candidate = info.thumburl || info.url || '';
        if (isValidDirectWikimediaUrl(candidate, page.title || '') && !isExcludedUrl(candidate, excludeUrls)) {
          const author = stripHtmlTags(info.extmetadata?.Artist?.value) || undefined;
          const license = stripHtmlTags(info.extmetadata?.LicenseShortName?.value) || undefined;
          const attributionUrl = info.extmetadata?.LicenseUrl?.value || info.descriptionurl;
          const attribution = [
            author ? `Photo by ${author}` : `Wikimedia Commons · ${(page.title || '').replace(/^File:/i, '')}`,
            license,
          ]
            .filter(Boolean)
            .join(' · ');
          return {
            imageUrl: candidate,
            source: 'wikimedia_commons',
            author,
            license,
            attribution,
            attributionUrl,
            cached: false,
          };
        }
      }
    } catch {
      // Try next term
    }
  }

  return null;
}

/**
 * Resolves an accurate visual for any plant across cards, lists, calendar, details, and search:
 * 1. User's own scan/uploaded photo (`userPhotoUrl`)
 * 2. Catalog `image_url` (`catalogImageUrl`)
 * 3. Curated studio photography / Backfilled catalog manifest / Local cache
 * 4. Wikipedia / Wikimedia Commons lookup by scientific name (then common name)
 * 5. Neutral botanical SVG illustration fallback
 */
export async function resolvePlantImage(
  commonName?: string,
  scientificName?: string,
  userPhotoUrl?: string | null,
  options?: {
    catalogImageUrl?: string | null;
    category?: string;
    skipServer?: boolean;
    excludeUrls?: Set<string> | string[];
    fetcher?: typeof fetch;
  },
): Promise<ClientResolvedPlantImage> {
  const immediate = getImmediatePlantImage(
    commonName,
    scientificName,
    userPhotoUrl,
    options?.catalogImageUrl,
    options?.excludeUrls,
  );
  if (immediate) return immediate;

  const sciKey = normalizeKey(scientificName);
  const commonKey = normalizeKey(commonName);
  const cacheKey = `${sciKey}|${commonKey}`;

  if (cacheKey === '|') {
    return {
      imageUrl: getCategoryFallbackSvgPath(options?.category),
      source: 'botanical_svg',
      cached: false,
    };
  }

  const hasExclusions =
    Boolean(options?.excludeUrls) &&
    (Array.isArray(options?.excludeUrls) ? options!.excludeUrls.length > 0 : options!.excludeUrls!.size > 0);
  const inflightKey = hasExclusions ? `${cacheKey}|retry` : cacheKey;

  if (!hasExclusions) {
    const inflight = inflightClientLookups.get(inflightKey);
    if (inflight) return inflight;
  }

  const task = withConcurrencySlot(async (): Promise<ClientResolvedPlantImage> => {
    if (!options?.skipServer) {
      try {
        const authHeaders = await getSupabaseAuthHeaders();
        if (authHeaders.Authorization) {
          const qs = new URLSearchParams();
          if (commonName?.trim()) qs.set('commonName', commonName.trim());
          if (scientificName?.trim()) qs.set('scientificName', scientificName.trim());
          if (options?.category?.trim()) qs.set('category', options.category.trim());

          const res = await apiFetchJson<ClientResolvedPlantImage>(
            `/api/plants/image?${qs.toString()}`,
            {
              method: 'GET',
              headers: { Authorization: authHeaders.Authorization },
              timeoutMs: 9_000,
            },
          );
          if (
            res &&
            res.imageUrl &&
            res.source !== 'botanical_svg' &&
            !isPlaceholderCatalogImage(res.imageUrl) &&
            !isExcludedUrl(res.imageUrl, options?.excludeUrls)
          ) {
            writeLocalCache(cacheKey, res);
            return res;
          }
        }
      } catch {
        // Fall through to direct Wikipedia / Wikimedia Commons lookup
      }
    }

    const directHit = await directWikimediaFallback(
      scientificName,
      commonName,
      options?.excludeUrls,
      options?.fetcher,
    );
    if (directHit) {
      writeLocalCache(cacheKey, directHit);
      return directHit;
    }

    const fallback: ClientResolvedPlantImage = {
      imageUrl: getCategoryFallbackSvgPath(options?.category),
      source: 'botanical_svg',
      cached: false,
    };
    return fallback;
  }).finally(() => {
    inflightClientLookups.delete(inflightKey);
  });

  if (!hasExclusions) {
    inflightClientLookups.set(inflightKey, task);
  }
  return task;
}
