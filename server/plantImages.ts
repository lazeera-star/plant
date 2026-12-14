import { sanitizeText } from './security.ts';

export type ResolvedPlantImageSource =
  | 'user_photo'
  | 'catalog_url'
  | 'curated'
  | 'wikipedia'
  | 'wikimedia_commons'
  | 'botanical_svg';

export interface ResolvedPlantImage {
  imageUrl: string;
  source: ResolvedPlantImageSource;
  attribution?: string;
  author?: string;
  license?: string;
  attributionUrl?: string;
  cached?: boolean;
}

/**
 * Curated studio botanical photography bundled locally for top everyday houseplants & herbs.
 * Keys are lowercased common names, aliases, and scientific names.
 */
export const CURATED_PLANT_IMAGES: Record<string, string> = {
  // Monstera
  'monstera deliciosa': '/src/assets/images/plant_monstera_deliciosa_1795509821621.jpg',
  'monstera': '/src/assets/images/plant_monstera_deliciosa_1795509821621.jpg',
  'swiss cheese plant': '/src/assets/images/plant_monstera_deliciosa_1795509821621.jpg',
  // Peace Lily
  'peace lily': '/src/assets/images/plant_peace_lily_1795509820178.jpg',
  'spathiphyllum wallisii': '/src/assets/images/plant_peace_lily_1795509820178.jpg',
  'spathiphyllum': '/src/assets/images/plant_peace_lily_1795509820178.jpg',
  // Snake Plant
  'snake plant': '/src/assets/images/plant_snake_plant_1795509820760.jpg',
  'mother in laws tongue': '/src/assets/images/plant_snake_plant_1795509820760.jpg',
  'dracaena trifasciata': '/src/assets/images/plant_snake_plant_1795509820760.jpg',
  'sansevieria trifasciata': '/src/assets/images/plant_snake_plant_1795509820760.jpg',
  // Tulsi / Holy Basil
  'tulsi': '/src/assets/images/plant_tulsi_basil_1795509821622.jpg',
  'holy basil': '/src/assets/images/plant_tulsi_basil_1795509821622.jpg',
  'tulsi holy basil': '/src/assets/images/plant_tulsi_basil_1795509821622.jpg',
  'ocimum tenuiflorum': '/src/assets/images/plant_tulsi_basil_1795509821622.jpg',
  'ocimum sanctum': '/src/assets/images/plant_tulsi_basil_1795509821622.jpg',
  // Golden Pothos / Money Plant
  'golden pothos': '/src/assets/images/plant_golden_pothos_1797148751686.jpg',
  'money plant': '/src/assets/images/plant_golden_pothos_1797148751686.jpg',
  'pothos': '/src/assets/images/plant_golden_pothos_1797148751686.jpg',
  'devils ivy': '/src/assets/images/plant_golden_pothos_1797148751686.jpg',
  'epipremnum aureum': '/src/assets/images/plant_golden_pothos_1797148751686.jpg',
  // Aloe Vera
  'aloe vera': '/src/assets/images/plant_aloe_vera_1797148754193.jpg',
  'aloe barbadensis miller': '/src/assets/images/plant_aloe_vera_1797148754193.jpg',
  'aloe barbadensis': '/src/assets/images/plant_aloe_vera_1797148754193.jpg',
  // Areca Palm
  'areca palm': '/src/assets/images/plant_areca_palm_1797148753559.jpg',
  'butterfly palm': '/src/assets/images/plant_areca_palm_1797148753559.jpg',
  'dypsis lutescens': '/src/assets/images/plant_areca_palm_1797148753559.jpg',
  'chrysalidocarpus lutescens': '/src/assets/images/plant_areca_palm_1797148753559.jpg',
  // Jade Plant
  'jade plant': '/src/assets/images/plant_jade_plant_1797148754649.jpg',
  'crassula ovata': '/src/assets/images/plant_jade_plant_1797148754649.jpg',
  // ZZ Plant
  'zz plant': '/src/assets/images/plant_zz_plant_1797148754388.jpg',
  'zamioculcas zamiifolia': '/src/assets/images/plant_zz_plant_1797148754388.jpg',
};

const BLOCKED_IMAGE_FILENAME_PATTERNS = [
  /\.svg(\?|$)/i,
  /\.ogg(\?|$)/i,
  /\.ogv(\?|$)/i,
  /\.webm(\?|$)/i,
  /\.pdf(\?|$)/i,
  /\.tif{1,2}(\?|$)/i,
  /(^|[/_.-])(icon|logo|commons-logo|wikispecies|question[_ -]book|edit-clear|disambig|coat[_ -]of[_ -]arms|range[_ -]?map|distribution[_ -]?map|location[_ -]?map|diagram|schema|gravure)([/_.-]|$)/i,
];

const SERVER_IMAGE_CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const resolvedImageCache = new Map<string, { value: ResolvedPlantImage; expiresAt: number }>();
const inflightLookups = new Map<string, Promise<ResolvedPlantImage>>();

export function normalizePlantLookupKey(value: string): string {
  return String(value || '')
    .toLowerCase()
    .replace(/\([^)]*\)/g, ' ')
    .replace(/['’`]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

export function isGenericCatalogPlaceholder(url?: string | null): boolean {
  if (!url || typeof url !== 'string') return true;
  const trimmed = url.trim();
  if (!trimmed) return true;
  return trimmed.startsWith('/images/catalog/') || trimmed.endsWith('.svg');
}

export function isUsableUserPhotoUrl(url?: string | null): boolean {
  if (!url || typeof url !== 'string') return false;
  const trimmed = url.trim();
  if (!trimmed || isGenericCatalogPlaceholder(trimmed)) return false;
  if (trimmed.startsWith('data:image/')) return true;
  if (trimmed.startsWith('/src/assets/images/') || trimmed.startsWith('/images/')) return true;
  if (/^https:\/\//i.test(trimmed)) return true;
  return false;
}

export function lookupCuratedPlantImage(
  commonName?: string,
  scientificName?: string,
): string | null {
  const candidates = [scientificName, commonName]
    .map((v) => normalizePlantLookupKey(v || ''))
    .filter(Boolean);

  for (const key of candidates) {
    if (CURATED_PLANT_IMAGES[key]) {
      return CURATED_PLANT_IMAGES[key];
    }
  }
  return null;
}

export function cleanWikimediaUrl(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl);
    for (const key of Array.from(parsed.searchParams.keys())) {
      if (key.startsWith('utm_')) {
        parsed.searchParams.delete(key);
      }
    }
    return parsed.toString();
  } catch {
    return rawUrl;
  }
}

export function isAcceptableWikimediaImageUrl(url: string, titleHint = ''): boolean {
  if (!url || typeof url !== 'string') return false;
  const trimmed = url.trim();
  if (!/^https:\/\/(upload|thumb)\.wikimedia\.org\//i.test(trimmed)) return false;
  let pathnameOnly = trimmed;
  try {
    pathnameOnly = decodeURIComponent(new URL(trimmed).pathname);
  } catch {
    // keep trimmed
  }
  const combined = `${pathnameOnly} ${titleHint}`;
  for (const rx of BLOCKED_IMAGE_FILENAME_PATTERNS) {
    if (rx.test(combined)) return false;
  }
  return /\.(jpe?g|png|webp)(\?|$)/i.test(trimmed);
}

function cleanWikiQueryTitle(raw?: string): string {
  const cleaned = sanitizeText(raw || '', 120)
    .replace(/\([^)]*\)/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned || cleaned.length < 2) return '';
  if (/^(species|unknown|custom plant|unidentified)/i.test(cleaned)) return '';
  return cleaned;
}

function buildOrderedBotanicalTerms(sci?: string, common?: string): string[] {
  const terms: string[] = [];
  const push = (val?: string) => {
    const t = (val || '').trim();
    if (t.length >= 2 && !terms.includes(t)) terms.push(t);
  };
  if (sci) {
    push(sci);
    const words = sci.split(/\s+/).filter(Boolean);
    // Cultivar fallback: "Epipremnum aureum Marble Queen" -> "Epipremnum aureum"
    if (words.length >= 3) {
      push(`${words[0]} ${words[1]}`);
    }
  }
  if (common) {
    push(common);
  }
  return terms;
}

function pickCategorySvgFallback(category?: string): string {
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

export function stripHtmlToPlainText(raw?: string | null): string {
  if (!raw || typeof raw !== 'string') return '';
  return raw
    .replace(/<[^>]*>/g, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#0*39;|&apos;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&nbsp;/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export interface WikimediaExtMetadata {
  Artist?: { value?: string };
  LicenseShortName?: { value?: string };
  LicenseUrl?: { value?: string };
  Credit?: { value?: string };
}

export function parseCommonsExtMetadata(
  extmetadata?: WikimediaExtMetadata | null,
  fileTitle?: string,
  descriptionUrl?: string,
): { author?: string; license?: string; attributionUrl?: string; attribution: string } {
  const rawArtist = stripHtmlToPlainText(extmetadata?.Artist?.value);
  const author =
    rawArtist && rawArtist.length <= 160
      ? rawArtist
      : rawArtist
      ? `${rawArtist.slice(0, 157)}...`
      : undefined;
  const rawLicense = stripHtmlToPlainText(extmetadata?.LicenseShortName?.value);
  const license = rawLicense || undefined;
  const rawLicenseUrl =
    typeof extmetadata?.LicenseUrl?.value === 'string' ? extmetadata.LicenseUrl.value.trim() : '';
  const attributionUrl = /^https?:\/\//i.test(rawLicenseUrl)
    ? rawLicenseUrl
    : descriptionUrl && /^https?:\/\//i.test(descriptionUrl)
    ? descriptionUrl
    : fileTitle
    ? `https://commons.wikimedia.org/wiki/${encodeURIComponent(fileTitle.replace(/\s+/g, '_'))}`
    : undefined;

  const cleanFile = (fileTitle || '').replace(/^File:/i, '').trim();
  const parts = [
    author ? `Photo by ${author}` : cleanFile ? `Wikimedia Commons · ${cleanFile}` : 'Wikimedia Commons',
    license,
  ].filter(Boolean);

  return {
    author,
    license,
    attributionUrl,
    attribution: parts.join(' · '),
  };
}

/**
 * Extracts Wikimedia Commons `File:<Filename>` from upload.wikimedia.org or thumb.wikimedia.org URLs.
 */
export function extractWikimediaFileTitleFromUrl(url: string): string | null {
  try {
    const parsed = new URL(url);
    if (!/(upload|thumb)\.wikimedia\.org$/i.test(parsed.hostname)) return null;
    const segments = parsed.pathname.split('/').filter(Boolean);
    if (segments.length < 4) return null;
    const thumbIdx = segments.indexOf('thumb');
    let rawFile: string | undefined;
    if (thumbIdx !== -1 && segments.length > thumbIdx + 3) {
      rawFile = segments[thumbIdx + 3];
    } else {
      rawFile = segments[segments.length - 1];
    }
    if (!rawFile) return null;
    const decoded = decodeURIComponent(rawFile).trim();
    if (!decoded || !/\.(jpe?g|png|webp|gif|tif{1,2})$/i.test(decoded)) return null;
    return `File:${decoded.replace(/_/g, ' ')}`;
  } catch {
    return null;
  }
}

export type FetchLike = (input: string | URL, init?: RequestInit) => Promise<Response>;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

const ALLOWED_METADATA_HOSTS = new Set(['en.wikipedia.org', 'commons.wikimedia.org']);

export async function fetchJsonWithRetry(
  url: string,
  fetcher: FetchLike,
  options?: { timeoutMs?: number; retries?: number; retryDelayMs?: number },
): Promise<unknown | null> {
  let parsedUrl: URL;
  try {
    parsedUrl = new URL(url);
  } catch {
    return null;
  }
  if (parsedUrl.protocol !== 'https:' || !ALLOWED_METADATA_HOSTS.has(parsedUrl.hostname.toLowerCase())) {
    return null;
  }

  const timeoutMs = options?.timeoutMs ?? 6000;
  const retries = options?.retries ?? 2;
  const baseDelayMs = options?.retryDelayMs ?? 350;

  for (let attempt = 0; attempt <= retries; attempt += 1) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const resp = await fetcher(parsedUrl.toString(), {
        method: 'GET',
        redirect: 'manual',
        headers: {
          'User-Agent': 'PLANTIFY-Botanical-App/1.0 (https://plantify.app; plant-care)',
          Accept: 'application/json',
        },
        signal: controller.signal,
      });

      if (resp.status >= 300 && resp.status < 400) {
        return null;
      }

      if (resp.ok) {
        return await resp.json();
      }

      if ((resp.status === 429 || resp.status >= 500) && attempt < retries) {
        const retryAfterSec = Number(resp.headers.get?.('retry-after') || 0);
        const waitMs =
          retryAfterSec > 0
            ? Math.min(retryAfterSec * 1000, 5000)
            : baseDelayMs * Math.pow(2, attempt);
        clearTimeout(timer);
        await sleep(waitMs);
        continue;
      }

      return null;
    } catch {
      if (attempt < retries) {
        clearTimeout(timer);
        await sleep(baseDelayMs * Math.pow(2, attempt));
        continue;
      }
      return null;
    } finally {
      clearTimeout(timer);
    }
  }
  return null;
}

export async function fetchCommonsBatchMetadata(
  fileTitles: string[],
  fetcher: FetchLike,
  retryOpts?: { timeoutMs?: number; retries?: number; retryDelayMs?: number },
): Promise<Record<string, { author?: string; license?: string; attributionUrl?: string; attribution: string }>> {
  const out: Record<string, { author?: string; license?: string; attributionUrl?: string; attribution: string }> = {};
  const unique = Array.from(new Set(fileTitles.filter(Boolean)));
  for (let i = 0; i < unique.length; i += 40) {
    const chunk = unique.slice(i, i + 40);
    const infoUrl =
      `https://commons.wikimedia.org/w/api.php?action=query&prop=imageinfo&iiprop=url|extmetadata` +
      `&titles=${encodeURIComponent(chunk.join('|'))}&format=json&origin=*`;
    const infoData = (await fetchJsonWithRetry(infoUrl, fetcher, retryOpts)) as {
      query?: {
        normalized?: Array<{ from: string; to: string }>;
        pages?: Record<
          string,
          {
            title?: string;
            imageinfo?: Array<{
              descriptionurl?: string;
              extmetadata?: WikimediaExtMetadata;
            }>;
          }
        >;
      };
    } | null;

    for (const page of Object.values(infoData?.query?.pages || {})) {
      const info = page.imageinfo?.[0];
      const title = page.title;
      if (!info || !title) continue;
      const meta = parseCommonsExtMetadata(info.extmetadata, title, info.descriptionurl);
      out[title] = meta;
      out[title.replace(/_/g, ' ')] = meta;
    }
  }
  return out;
}

export async function fetchCommonsFileMetadata(
  fileTitle: string,
  fetcher: FetchLike,
  retryOpts?: { timeoutMs?: number; retries?: number; retryDelayMs?: number },
): Promise<{ author?: string; license?: string; attributionUrl?: string; attribution: string } | null> {
  const map = await fetchCommonsBatchMetadata([fileTitle], fetcher, retryOpts);
  return map[fileTitle] || map[fileTitle.replace(/_/g, ' ')] || Object.values(map)[0] || null;
}

async function queryWikipediaSummaryImage(
  title: string,
  fetcher: FetchLike,
  options?: { enrichCommonsMetadata?: boolean; retryOpts?: { timeoutMs?: number; retries?: number; retryDelayMs?: number } },
): Promise<{
  imageUrl: string;
  attribution: string;
  author?: string;
  license?: string;
  attributionUrl?: string;
} | null> {
  const encoded = encodeURIComponent(title.replace(/\s+/g, '_'));
  const url = `https://en.wikipedia.org/api/rest_v1/page/summary/${encoded}`;
  const data = (await fetchJsonWithRetry(url, fetcher, options?.retryOpts)) as {
    type?: string;
    title?: string;
    content_urls?: { desktop?: { page?: string } };
    thumbnail?: { source?: string; width?: number; height?: number };
    originalimage?: { source?: string; width?: number; height?: number };
  } | null;

  if (!data || data.type === 'disambiguation') return null;

  // Prefer sized thumbnail (faster), fallback to originalimage; clean utm_* query params
  const candidates = [data.thumbnail?.source, data.originalimage?.source].filter(
    (s): s is string => typeof s === 'string' && s.trim().length > 0,
  );
  const validRaw = candidates.find((u) => isAcceptableWikimediaImageUrl(u, data.title || title));
  if (!validRaw) return null;

  const candidateUrl = cleanWikimediaUrl(validRaw);
  let author: string | undefined;
  let license: string | undefined;
  let attributionUrl = data.content_urls?.desktop?.page;
  let attribution = `Wikipedia · ${data.title || title}`;

  if (options?.enrichCommonsMetadata !== false) {
    const fileTitle = extractWikimediaFileTitleFromUrl(candidateUrl);
    if (fileTitle) {
      const meta = await fetchCommonsFileMetadata(fileTitle, fetcher, options?.retryOpts);
      if (meta) {
        author = meta.author;
        license = meta.license;
        attributionUrl = meta.attributionUrl || attributionUrl;
        attribution = meta.attribution || attribution;
      }
    }
  }

  return {
    imageUrl: candidateUrl,
    attribution,
    author,
    license,
    attributionUrl,
  };
}

async function queryWikimediaCommonsImage(
  query: string,
  fetcher: FetchLike,
  isScientificBinomial: boolean,
  retryOpts?: { timeoutMs?: number; retries?: number; retryDelayMs?: number },
): Promise<{
  imageUrl: string;
  attribution: string;
  author?: string;
  license?: string;
  attributionUrl?: string;
} | null> {
  const srsearch = isScientificBinomial ? `"${query}"` : `${query} plant`;
  const searchUrl =
    `https://commons.wikimedia.org/w/api.php?action=query&list=search&srnamespace=6` +
    `&srsearch=${encodeURIComponent(srsearch)}&srlimit=6&format=json&origin=*`;
  const searchData = (await fetchJsonWithRetry(searchUrl, fetcher, retryOpts)) as {
    query?: { search?: Array<{ title?: string }> };
  } | null;

  const titles = (searchData?.query?.search || [])
    .map((item) => item.title || '')
    .filter((t) => {
      if (!t || !/^File:/i.test(t)) return false;
      for (const rx of BLOCKED_IMAGE_FILENAME_PATTERNS) {
        if (rx.test(t)) return false;
      }
      return /\.(jpe?g|png|webp)$/i.test(t);
    })
    .slice(0, 3);

  if (titles.length === 0) return null;

  const infoUrl =
    `https://commons.wikimedia.org/w/api.php?action=query&prop=imageinfo&iiprop=url|mime|extmetadata` +
    `&iiurlwidth=640&titles=${encodeURIComponent(titles.join('|'))}&format=json&origin=*`;
  const infoData = (await fetchJsonWithRetry(infoUrl, fetcher, retryOpts)) as {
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
            extmetadata?: WikimediaExtMetadata;
          }>;
        }
      >;
    };
  } | null;

  const pages = Object.values(infoData?.query?.pages || {});
  for (const page of pages) {
    const info = page.imageinfo?.[0];
    if (!info) continue;
    if (info.mime && !/^image\/(jpeg|png|webp)$/i.test(info.mime)) continue;
    const rawCandidate = info.thumburl || info.url || '';
    if (isAcceptableWikimediaImageUrl(rawCandidate, page.title || '')) {
      const candidate = cleanWikimediaUrl(rawCandidate);
      const meta = parseCommonsExtMetadata(
        info.extmetadata,
        page.title || '',
        info.descriptionurl,
      );
      return {
        imageUrl: candidate,
        attribution: meta.attribution,
        author: meta.author,
        license: meta.license,
        attributionUrl: meta.attributionUrl,
      };
    }
  }

  return null;
}

export function clearServerPlantImageCache(): void {
  resolvedImageCache.clear();
  inflightLookups.clear();
}

/**
 * Resolves an accurate visual for any plant:
 * 1. User's captured/uploaded photo first if present.
 * 2. Catalog image URL if non-placeholder.
 * 3. Local curated studio photography map.
 * 4. Free Wikipedia REST API summary thumbnail + Commons author/license (scientific name first, then common name).
 * 5. Free Wikimedia Commons File search (scientific name first, then common name, filtering out icons/SVGs).
 * 6. Category-matched botanical SVG illustration fallback (never broken).
 */
export async function resolvePlantImageServer(params: {
  commonName?: string;
  scientificName?: string;
  userPhotoUrl?: string | null;
  catalogImageUrl?: string | null;
  category?: string;
  fetcher?: FetchLike;
  skipCurated?: boolean;
  enrichCommonsMetadata?: boolean;
  retryOpts?: { timeoutMs?: number; retries?: number; retryDelayMs?: number };
}): Promise<ResolvedPlantImage> {
  if (isUsableUserPhotoUrl(params.userPhotoUrl)) {
    return {
      imageUrl: params.userPhotoUrl!.trim(),
      source: 'user_photo',
      cached: true,
    };
  }

  if (isUsableUserPhotoUrl(params.catalogImageUrl)) {
    return {
      imageUrl: params.catalogImageUrl!.trim(),
      source: 'catalog_url',
      cached: true,
    };
  }

  if (!params.skipCurated) {
    const curated = lookupCuratedPlantImage(params.commonName, params.scientificName);
    if (curated) {
      return {
        imageUrl: curated,
        source: 'curated',
        author: 'PLANTIFY Botanical Studio',
        license: 'App Asset',
        attribution: 'PLANTIFY Botanical Studio',
        cached: true,
      };
    }
  }

  const sci = cleanWikiQueryTitle(params.scientificName);
  const common = cleanWikiQueryTitle(params.commonName);
  const cacheKey = `${normalizePlantLookupKey(sci)}|${normalizePlantLookupKey(common)}`;
  const useSharedCache = !params.fetcher && !params.skipCurated && cacheKey !== '|';

  if (useSharedCache) {
    const hit = resolvedImageCache.get(cacheKey);
    if (hit && hit.expiresAt > Date.now()) {
      return { ...hit.value, cached: true };
    }
    const existingPromise = inflightLookups.get(cacheKey);
    if (existingPromise) {
      return existingPromise;
    }
  }

  const fetcher: FetchLike = params.fetcher ?? ((input, init) => fetch(input, init));

  const runLookup = async (): Promise<ResolvedPlantImage> => {
    const orderedTerms = buildOrderedBotanicalTerms(sci, common);

    // Try Wikipedia REST summary first (scientific name -> binomial species -> common name)
    for (const term of orderedTerms) {
      const wikiHit = await queryWikipediaSummaryImage(term, fetcher, {
        enrichCommonsMetadata: params.enrichCommonsMetadata !== false,
        retryOpts: params.retryOpts,
      });
      if (wikiHit) {
        return {
          imageUrl: wikiHit.imageUrl,
          source: 'wikipedia',
          attribution: wikiHit.attribution,
          author: wikiHit.author,
          license: wikiHit.license,
          attributionUrl: wikiHit.attributionUrl,
          cached: false,
        };
      }
    }

    // Fallback to Wikimedia Commons file search (scientific name -> binomial species -> common name)
    for (const term of orderedTerms) {
      const isSci = Boolean(sci && (term === sci || sci.startsWith(term)) && term.includes(' '));
      const commonsHit = await queryWikimediaCommonsImage(term, fetcher, isSci, params.retryOpts);
      if (commonsHit) {
        return {
          imageUrl: commonsHit.imageUrl,
          source: 'wikimedia_commons',
          attribution: commonsHit.attribution,
          author: commonsHit.author,
          license: commonsHit.license,
          attributionUrl: commonsHit.attributionUrl,
          cached: false,
        };
      }
    }

    return {
      imageUrl: pickCategorySvgFallback(params.category),
      source: 'botanical_svg',
      cached: false,
    };
  };

  if (!useSharedCache) {
    return runLookup();
  }

  const promise = runLookup()
    .then((result) => {
      if (resolvedImageCache.size > 400) {
        const oldestKey = resolvedImageCache.keys().next().value;
        if (oldestKey) resolvedImageCache.delete(oldestKey);
      }
      resolvedImageCache.set(cacheKey, {
        value: result,
        expiresAt: Date.now() + SERVER_IMAGE_CACHE_TTL_MS,
      });
      return result;
    })
    .finally(() => {
      inflightLookups.delete(cacheKey);
    });

  inflightLookups.set(cacheKey, promise);
  return promise;
}
