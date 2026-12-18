import { BoundedTtlCache } from './boundedCache.ts';
import { sanitizeText } from './security.ts';
import { CURATED_PLANT_IMAGES, isUsableUserPhotoUrl, resolvePlantImageServer } from './plantImages.ts';

export type DataSourceTier =
  | 'supabase_cache'
  | 'grounded_research'
  | 'general_knowledge'
  | 'estimated_defaults';

export type CareGuideDataSourceTier = DataSourceTier | 'plant_catalog';

export interface StructuredPlantCareData {
  id: string;
  commonName: string;
  scientificName: string;
  family: string;
  category: string;
  lightNeeds: 'bright_direct' | 'bright_indirect' | 'medium' | 'low';
  lightDescription: string;
  waterFrequencyDays: number;
  humidity: string;
  temperatureRange: string;
  fertilizingIntervalDays: number;
  pruningIntervalDays: number;
  pestInspectionDays: number;
  toxicityToPets: string;
  petSafe: boolean;
  difficulty: 'easy' | 'moderate' | 'expert';
  indoorOutdoor: 'indoor' | 'outdoor' | 'both';
  imageUrl: string;
  careSummary: string;
  wateringGuidance: string;
  soilType: string;
  fertilizerType: string;
  source: 'live_search' | 'supabase_cache' | 'general_knowledge' | 'estimated_defaults';
  searchProvider: string;
  dataSourceTier: DataSourceTier;
  sourceBadge: string;
  researchSources: Array<{ title: string; url: string; publisher: string }>;
  upstreamError?: { code: string; message: string };
}

function toCatalogSlug(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 96);
}

export function pickCategoryImage(category: string): string {
  const c = category.toLowerCase();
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

function getSupabaseServerCreds(): { url: string; anonKey: string } | null {
  const url = (process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || '')
    .trim()
    .replace(/\/+$/, '');
  const anonKey = (process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY || '').trim();
  if (!url || !anonKey || !/^https?:\/\//i.test(url)) return null;
  return { url, anonKey };
}

/**
 * Looks up a matching plant in the user's Supabase `public.plants` table
 * using the caller's Bearer token (strictly scoped by RLS / user_id).
 */
export async function lookupSupabaseCachedPlant(params: {
  query: string;
  authHeader?: string;
  userId?: string;
  language?: 'en' | 'hi';
}): Promise<StructuredPlantCareData | null> {
  const creds = getSupabaseServerCreds();
  const cleanQuery = sanitizeText(params.query, 120).trim();
  if (!creds || !params.authHeader || !cleanQuery || cleanQuery.length < 2) {
    return null;
  }

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3500);
    const filter = params.userId
      ? `user_id=eq.${encodeURIComponent(params.userId)}&name=ilike.*${encodeURIComponent(cleanQuery)}*&limit=1`
      : `name=ilike.*${encodeURIComponent(cleanQuery)}*&limit=1`;

    const fetchRows = async (includeImageUrl: boolean) => {
      const selectCols = includeImageUrl
        ? 'id,name,task_type,frequency_days,next_due_date,image_url'
        : 'id,name,task_type,frequency_days,next_due_date';
      return fetch(`${creds.url}/rest/v1/plants?select=${selectCols}&${filter}`, {
        method: 'GET',
        headers: {
          apikey: creds.anonKey,
          Authorization: params.authHeader!,
          Accept: 'application/json',
        },
        signal: controller.signal,
      });
    };

    let resp = await fetchRows(true);
    if (!resp.ok && resp.status === 400) {
      resp = await fetchRows(false);
    }
    clearTimeout(timer);

    if (!resp.ok) return null;
    const rows = (await resp.json()) as Array<{
      id?: string;
      name?: string;
      task_type?: string;
      frequency_days?: number;
      image_url?: string | null;
    }>;
    if (!Array.isArray(rows) || rows.length === 0 || !rows[0]?.name) {
      return null;
    }

    const row = rows[0];
    const displayName = sanitizeText(row.name, 140) || cleanQuery;
    const parenMatch = /^(.+?)\s*\(([^)]+)\)\s*$/.exec(displayName);
    const commonName = parenMatch ? parenMatch[1].trim() : displayName;
    const scientificName = parenMatch ? parenMatch[2].trim() : displayName;
    const freq = Math.max(1, Math.min(90, Math.round(Number(row.frequency_days) || 7)));
    const isHi = params.language === 'hi';

    let resolvedImageUrl = isUsableUserPhotoUrl(row.image_url)
      ? row.image_url!.trim()
      : pickCategoryImage('Foliage & Tree');
    if (!isUsableUserPhotoUrl(row.image_url)) {
      const curatedHit =
        CURATED_PLANT_IMAGES[scientificName.toLowerCase()] ||
        CURATED_PLANT_IMAGES[commonName.toLowerCase()];
      if (curatedHit) {
        resolvedImageUrl = curatedHit;
      } else {
        try {
          const imgRes = await resolvePlantImageServer({
            commonName,
            scientificName,
            category: 'Foliage & Tree',
          });
          resolvedImageUrl = imgRes.imageUrl;
        } catch {
          // Keep category fallback
        }
      }
    }

    return {
      id: toCatalogSlug(commonName) || `supa-${row.id || Date.now()}`,
      commonName,
      scientificName,
      family: '',
      category: 'Foliage & Tree',
      lightNeeds: 'medium',
      lightDescription: isHi
        ? 'मध्यम अप्रत्यक्ष रोशनी (आपके Supabase रिकॉर्ड से)'
        : 'Medium indirect light (from your Supabase plant record)',
      waterFrequencyDays: freq,
      humidity: '45%–60%',
      temperatureRange: '18°C–28°C',
      fertilizingIntervalDays: 30,
      pruningIntervalDays: 60,
      pestInspectionDays: 14,
      toxicityToPets: isHi
        ? 'पालतू जानवरों से सावधानी जांचें।'
        : 'Check pet safety before placing within reach of pets.',
      petSafe: false,
      difficulty: 'moderate',
      indoorOutdoor: 'indoor',
      imageUrl: resolvedImageUrl,
      careSummary: isHi
        ? `यह पौधा पहले से आपके Supabase खाते में सहेजा हुआ है (हर ${freq} दिन ${row.task_type || 'पानी'})।`
        : `Loaded from your saved Supabase plant record (${row.task_type || 'watering'} every ${freq} days).`,
      wateringGuidance: isHi
        ? `हर ${freq} दिन पानी देने से पहले मिट्टी की ऊपरी सतह जांचें।`
        : `Water roughly every ${freq} days after checking the top 2–3 cm of soil.`,
      soilType: isHi ? 'अच्छी जल निकासी वाली मिट्टी' : 'Well-draining potting mix',
      fertilizerType: 'Balanced liquid houseplant fertilizer',
      source: 'supabase_cache',
      searchProvider: 'supabase-cache',
      dataSourceTier: 'supabase_cache',
      sourceBadge: isHi ? 'Supabase से सहेजा गया डेटा' : 'Saved in Supabase',
      researchSources: [],
    };
  } catch {
    return null;
  }
}

export function buildSafeDefaultCareItem(params: {
  query: string;
  language?: 'en' | 'hi';
  upstreamError?: { code: string; message: string };
}): StructuredPlantCareData {
  const isHi = params.language === 'hi';
  const cleanName = sanitizeText(params.query, 140) || (isHi ? 'नया पौधा' : 'Custom Plant');

  return {
    id: toCatalogSlug(cleanName) || `plant-est-${Date.now()}`,
    commonName: cleanName,
    scientificName: 'Species to confirm',
    family: '',
    category: 'Foliage & Tree',
    lightNeeds: 'medium',
    lightDescription: isHi
      ? 'मध्यम अप्रत्यक्ष रोशनी (अनुमानित)'
      : 'Medium indirect light',
    waterFrequencyDays: 7,
    humidity: '45%–60%',
    temperatureRange: '18°C–29°C',
    fertilizingIntervalDays: 30,
    pruningIntervalDays: 60,
    pestInspectionDays: 14,
    toxicityToPets: isHi
      ? 'अनुमानित: पालतू जानवरों से दूर रखकर पुष्टि करें।'
      : 'Estimated: keep out of reach of pets until species toxicity is verified.',
    petSafe: false,
    difficulty: 'moderate',
    indoorOutdoor: 'indoor',
    imageUrl: pickCategoryImage('Foliage & Tree'),
    careSummary: isHi
      ? `अनुमानित, कृपया जांचें: ${cleanName} के लिए हर 7 दिन पानी और मध्यम अप्रत्यक्ष रोशनी का सुरक्षित डिफ़ॉल्ट लागू किया गया है। आप इसे जोड़ने के बाद बदल सकते हैं।`
      : `Estimated, please review: safe defaults applied for "${cleanName}" (water every 7 days, medium indirect light). You can save and edit anytime.`,
    wateringGuidance: isHi
      ? 'हर 7 दिन में पानी देने से पहले ऊपरी 2–3 सेमी मिट्टी की नमी जांचें।'
      : 'Water every 7 days once the top 2–3 cm of soil feels dry to the touch.',
    soilType: isHi
      ? 'अच्छी जल निकासी वाली गमले की मिट्टी (कोकोपीट + परलाइट)'
      : 'Well-draining indoor potting mix',
    fertilizerType: 'Balanced liquid houseplant fertilizer (monthly in spring/summer)',
    source: 'estimated_defaults',
    searchProvider: 'safe-defaults',
    dataSourceTier: 'estimated_defaults',
    sourceBadge: 'Estimated, please review',
    researchSources: [],
    upstreamError: params.upstreamError,
  };
}

// ---------------------------------------------------------------------------
// AI Care Guide Cache (Supabase public.plant_care_guides_cache + Memory LRU)
// ---------------------------------------------------------------------------
export interface CachedCareGuideRecord {
  plantKey: string;
  commonName: string;
  localizedCommonName: string;
  scientificName: string;
  family?: string;
  origin?: string;
  careSummary: string;
  botanicalTheoryNote: string;
  plantCategory: 'fruits' | 'vegetables' | 'flowers' | 'indoor_foliage' | 'herbs' | 'succulents_cacti';
  indoorOutdoor: 'indoor' | 'outdoor' | 'both';
  lightNeeds: 'bright_direct' | 'bright_indirect' | 'medium' | 'low';
  watering: {
    frequencyDays: number;
    amount: string;
    summary: string;
    weatherAdjustmentHints: string;
  };
  sunlight: {
    summary: string;
    placementAdvice: string;
  };
  soilMix: string;
  fertilization: {
    frequencyDays: number;
    fertilizerType: string;
    scheduleNote: string;
    whenToPause: string;
  };
  pruning: {
    intervalDays: number;
    guidance: string;
  };
  humidity: string;
  temperatureRange: string;
  pestInspectionDays: number;
  petSafe: boolean;
  petSafety: {
    safe: boolean;
    summary: string;
    warnings: string[];
  };
  toxicityWarnings: string[];
  beginnerTips: string[];
  estimated: boolean;
  dataSourceTier: CareGuideDataSourceTier;
  sourceBadge: string;
  sources: Array<{ title: string; url: string; publisher: string }>;
  language: 'en' | 'hi';
  cached: boolean;
  generatedAt: string;
}

export interface PlantCatalogRow {
  id?: string;
  common_name?: string;
  scientific_name?: string;
  hindi_name?: string;
  kannada_name?: string;
  regional_names?: string;
  native_region?: string;
  growth_habit?: string;
  flowering_fruiting_season?: string;
  common_pests_diseases?: string;
  propagation_method?: string;
  synonyms?: string[];
  family?: string;
  category?: string;
  care_summary?: string;
  light_needs?: string;
  light_description?: string;
  water_frequency_days?: number;
  watering_guidance?: string;
  fertilizing_interval_days?: number;
  fertilizer_type?: string;
  pruning_interval_days?: number;
  pruning_guidance?: string;
  humidity?: string;
  temperature_range?: string;
  soil_type?: string;
  pet_safe?: boolean;
  toxicity_to_pets?: string;
  indoor_outdoor?: string;
  source_url?: string;
  source_attribution?: string;
}

import { PLANTS_CATALOG_SEED } from '../src/data/plantsCatalogSeed.ts';

function sanitizePostgrestOrValue(raw: string): string {
  // Strip PostgREST logical-operator and array delimiters so user input cannot alter filter grammar
  return raw.replace(/[,()"'\\*{}\[\]]/g, ' ').replace(/\s+/g, ' ').trim();
}

function normalizeCatalogMatchText(raw: string): string {
  return String(raw || '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\([^)]*\)/g, ' ')
    .replace(/[^a-z0-9\u0900-\u097f\u0c80-\u0cff]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function extractNameVariants(rawValues: Array<string | undefined>): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  const pushTerm = (candidate: string) => {
    const clean = sanitizePostgrestOrValue(sanitizeText(candidate, 120));
    if (clean.length < 2) return;
    const key = clean.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      out.push(clean);
    }
  };

  for (const val of rawValues) {
    if (!val) continue;
    pushTerm(val);
    // Extract parenthetical transliterations/aliases e.g. "Bitter Gourd (Karela)" -> "Bitter Gourd", "Karela"
    const parenMatches = val.match(/\(([^)]+)\)/g) || [];
    for (const m of parenMatches) {
      pushTerm(m.slice(1, -1));
    }
    const strippedParen = val.replace(/\s*\([^)]*\)\s*/g, ' ').trim();
    if (strippedParen && strippedParen !== val) {
      pushTerm(strippedParen);
    }
    // Split slash- or comma-separated aliases e.g. "Tulsi / Holy Basil"
    for (const part of val.split(/[\/|,;]+/)) {
      pushTerm(part);
    }
  }
  return out.slice(0, 6);
}

const INDIAN_TRANSLITERATION_ALIASES: Record<string, string[]> = {
  tulsi: ['holy basil', 'ocimum tenuiflorum', 'ocimum sanctum', 'तुलसी'],
  'holy basil': ['tulsi', 'ocimum tenuiflorum', 'तुलसी'],
  'kadi patta': ['curry leaf', 'curry leaves', 'kadipatta', 'karivepaku', 'murraya koenigii'],
  kadipatta: ['curry leaf', 'kadi patta', 'murraya koenigii'],
  'curry leaf': ['kadi patta', 'kadipatta', 'murraya koenigii'],
  gudhal: ['hibiscus', 'hibiscus rosa sinensis', 'shoe flower', 'गुड़हल'],
  hibiscus: ['gudhal', 'hibiscus rosa sinensis', 'गुड़हल'],
  mogra: ['arabian jasmine', 'jasminum sambac', 'chameli', 'मोगरा'],
  chameli: ['jasmine', 'jasminum', 'mogra', 'चमेली'],
  pudina: ['mint', 'mentha', 'पुदीना'],
  mint: ['pudina', 'mentha', 'पुदीना'],
  dhaniya: ['coriander', 'cilantro', 'coriandrum sativum', 'धनिया'],
  coriander: ['dhaniya', 'cilantro', 'coriandrum sativum'],
  methi: ['fenugreek', 'trigonella foenum graecum', 'मेथी'],
  palak: ['spinach', 'spinacia oleracea', 'पालक'],
  haldi: ['turmeric', 'curcuma longa', 'हल्दी'],
  adrak: ['ginger', 'zingiber officinale', 'अदरक'],
  neem: ['azadirachta indica', 'नीम'],
  amla: ['indian gooseberry', 'phyllanthus emblica', 'आंवला'],
  giloy: ['tinospora cordifolia', 'guduchi', 'गिलोय'],
  ashwagandha: ['withania somnifera', 'अश्वगंधा'],
  brahmi: ['bacopa monnieri', 'ब्राह्मी'],
  karela: ['bitter gourd', 'momordica charantia', 'करेला'],
  lauki: ['bottle gourd', 'lagenaria siceraria', 'लौकी'],
  bhindi: ['okra', 'lady finger', 'abelmoschus esculentus', 'भिंडी'],
  'money plant': ['golden pothos', 'epipremnum aureum', 'pothos', 'मनी प्लांट'],
  'golden pothos': ['money plant', 'epipremnum aureum'],
  'snake plant': ['dracaena trifasciata', 'sansevieria trifasciata', 'mother in laws tongue'],
  aloevera: ['aloe vera', 'ghritkumari', 'aloe barbadensis'],
  ghritkumari: ['aloe vera', 'aloe barbadensis miller', 'एलोवेरा'],
};

function expandAliasTerms(terms: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  const add = (t: string) => {
    const clean = sanitizePostgrestOrValue(t);
    if (clean.length < 2) return;
    const k = clean.toLowerCase();
    if (!seen.has(k)) {
      seen.add(k);
      out.push(clean);
    }
  };

  for (const t of terms) {
    add(t);
    const norm = normalizeCatalogMatchText(t);
    const aliases = INDIAN_TRANSLITERATION_ALIASES[norm];
    if (aliases) {
      for (const a of aliases) add(a);
    }
  }
  return out.slice(0, 8);
}

function buildRowAliases(row: PlantCatalogRow): string[] {
  const aliases: string[] = [];
  if (row.hindi_name) aliases.push(row.hindi_name);
  if (row.kannada_name) aliases.push(row.kannada_name);
  if (row.regional_names) {
    for (const part of row.regional_names.split(/[,;|/]+/)) {
      const cleaned = part.replace(/\([^)]*\)/g, '').trim();
      if (cleaned) aliases.push(cleaned);
    }
  }
  if (Array.isArray(row.synonyms)) {
    for (const syn of row.synonyms) {
      if (syn) aliases.push(syn);
    }
  }
  return aliases;
}

function rankCatalogRowMatch(
  row: PlantCatalogRow,
  cleanId: string,
  cleanSci: string,
  terms: string[],
): number {
  const rowId = String(row.id || '').toLowerCase();
  const rowSci = normalizeCatalogMatchText(row.scientific_name || '');
  const rowCommon = normalizeCatalogMatchText(row.common_name || '');
  const rowCommonFull = String(row.common_name || '').toLowerCase();
  const rowAliases = buildRowAliases(row).map((a) => normalizeCatalogMatchText(a)).filter(Boolean);

  if (cleanId && rowId === cleanId.toLowerCase()) return 1000;

  const normSci = normalizeCatalogMatchText(cleanSci);
  if (normSci) {
    if (rowSci === normSci) return 900;
    if (rowSci.includes(normSci) || normSci.includes(rowSci)) return 820;
    if (rowAliases.some((a) => a === normSci || a.includes(normSci))) return 780;
  }

  for (const term of terms) {
    const normTerm = normalizeCatalogMatchText(term);
    if (!normTerm) continue;
    if (rowCommon === normTerm) return 750;
    if (rowSci === normTerm) return 740;
    if (rowCommonFull.includes(term.toLowerCase()) || rowCommon.includes(normTerm)) return 680;
    if (rowAliases.some((a) => a === normTerm)) return 650;
    if (rowAliases.some((a) => a.includes(normTerm) || normTerm.includes(a))) return 590;
  }

  return 100;
}

/**
 * Looks up a matching row in Supabase `public.plant_catalog` (if that table exists)
 * in ONE combined PostgREST `or=(...)` round-trip using the caller's Bearer token + anon key.
 * Matches Latin name, common name, Hindi/Kannada/regional names, and aliases/synonyms.
 * Priority when multiple rows match: exact `id` > `scientific_name` > `common_name` > aliases.
 */
export async function lookupPlantCatalogRow(params: {
  plantId?: string;
  commonName?: string;
  scientificName?: string;
  aliases?: string[];
  authHeader?: string;
}): Promise<PlantCatalogRow | null> {
  const creds = getSupabaseServerCreds();
  if (!creds || !params.authHeader) {
    return null;
  }

  const cleanId = sanitizePostgrestOrValue(sanitizeText(params.plantId || '', 120));
  const rawSci = sanitizeText(params.scientificName || '', 140).trim();
  const cleanSci =
    rawSci && rawSci !== 'Species to confirm' && rawSci !== 'Species undetermined'
      ? sanitizePostgrestOrValue(rawSci)
      : '';
  const nameTerms = expandAliasTerms(
    extractNameVariants([params.commonName, ...(params.aliases || [])]),
  );

  const baseClauses: string[] = [];
  if (cleanId) {
    baseClauses.push(`id.eq.${cleanId}`);
  }
  if (cleanSci) {
    baseClauses.push(`scientific_name.ilike.*${cleanSci}*`);
  }
  for (const term of nameTerms.slice(0, 3)) {
    baseClauses.push(`common_name.ilike.*${term}*`);
  }
  if (baseClauses.length === 0) {
    return null;
  }

  const expandedClauses = [...baseClauses];
  for (const term of nameTerms.slice(0, 3)) {
    expandedClauses.push(`hindi_name.ilike.*${term}*`);
    expandedClauses.push(`kannada_name.ilike.*${term}*`);
    expandedClauses.push(`regional_names.ilike.*${term}*`);
  }
  if (cleanSci) {
    expandedClauses.push(`latin_name.ilike.${cleanSci}`);
    expandedClauses.push(`synonyms.cs.{${cleanSci}}`);
  }
  for (const term of nameTerms.slice(0, 2)) {
    expandedClauses.push(`synonyms.cs.{${term}}`);
  }

  const runCatalogOrQuery = async (clauses: string[], signal: AbortSignal) => {
    const orExpr = encodeURIComponent(`(${clauses.join(',')})`);
    return fetch(
      `${creds.url}/rest/v1/plant_catalog?select=*&or=${orExpr}&limit=5`,
      {
        method: 'GET',
        headers: {
          apikey: creds.anonKey,
          Authorization: params.authHeader!,
          Accept: 'application/json',
        },
        signal,
      },
    );
  };

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 1500);
  try {
    let resp = await runCatalogOrQuery(expandedClauses, controller.signal);
    if (!resp.ok && resp.status === 400 && expandedClauses.length > baseClauses.length) {
      // Graceful fallback if optional Indian/alias columns have not been migrated yet
      resp = await runCatalogOrQuery(baseClauses, controller.signal);
    }
    if (!resp.ok) {
      return null;
    }
    const contentType = (resp.headers.get('content-type') || '').toLowerCase();
    if (!contentType.includes('application/json')) return null;
    const rows = (await resp.json()) as PlantCatalogRow[];
    if (!Array.isArray(rows) || rows.length === 0) {
      return null;
    }

    let bestRow = rows[0] ?? null;
    let bestScore = -1;
    for (const row of rows) {
      const score = rankCatalogRowMatch(row, cleanId, cleanSci, nameTerms);
      if (score > bestScore) {
        bestScore = score;
        bestRow = row;
      }
    }
    return bestRow;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export function lookupSeededPlantCatalogRow(params: {
  plantId?: string;
  commonName?: string;
  scientificName?: string;
  aliases?: string[];
}): PlantCatalogRow | null {
  const cleanId = sanitizeText(params.plantId || '', 120).trim().toLowerCase();
  const rawSci = sanitizeText(params.scientificName || '', 140).trim();
  const cleanSci =
    rawSci && rawSci !== 'Species to confirm' && rawSci !== 'Species undetermined'
      ? normalizeCatalogMatchText(rawSci)
      : '';
  const nameTerms = expandAliasTerms(
    extractNameVariants([params.commonName, ...(params.aliases || [])]),
  ).map((t) => normalizeCatalogMatchText(t)).filter((t) => t.length >= 2);

  if (!cleanId && !cleanSci && nameTerms.length === 0) {
    return null;
  }

  let bestItem: (typeof PLANTS_CATALOG_SEED)[number] | null = null;
  let bestScore = 0;

  for (const item of PLANTS_CATALOG_SEED) {
    let score = 0;
    const itemId = item.id.toLowerCase();
    const itemSci = normalizeCatalogMatchText(item.scientificName);
    const itemCommon = normalizeCatalogMatchText(item.commonName);
    const itemRawCommon = item.commonName.toLowerCase();
    const itemParenAliases = (item.commonName.match(/\(([^)]+)\)/g) || [])
      .map((m) => normalizeCatalogMatchText(m.slice(1, -1)))
      .filter(Boolean);
    const itemRegionalAliases = [
      item.hindiName,
      item.kannadaName,
      ...(item.regionalNames ? item.regionalNames.split(/[,;|/]+/) : []),
      ...(item.synonyms || []),
    ]
      .map((v) => normalizeCatalogMatchText(v || ''))
      .filter((v) => v.length >= 2);

    if (cleanId && itemId === cleanId) {
      score = Math.max(score, 1000);
    }
    if (cleanSci) {
      if (itemSci === cleanSci) score = Math.max(score, 950);
      else if (itemSci.includes(cleanSci) || cleanSci.includes(itemSci)) score = Math.max(score, 850);
      else if (itemRegionalAliases.some((a) => a === cleanSci)) score = Math.max(score, 820);
    }

    for (const term of nameTerms) {
      if (itemCommon === term || itemParenAliases.includes(term)) {
        score = Math.max(score, 800);
      } else if (itemRegionalAliases.some((a) => a === term)) {
        score = Math.max(score, 760);
      } else if (itemRawCommon.includes(term) || itemCommon.includes(term)) {
        score = Math.max(score, 680);
      } else if (itemRegionalAliases.some((a) => a.includes(term) || (term.length >= 4 && term.includes(a)))) {
        score = Math.max(score, 620);
      }
    }

    if (score > bestScore) {
      bestScore = score;
      bestItem = item;
    }
  }

  if (!bestItem || bestScore < 600) {
    return null;
  }

  return {
    id: bestItem.id,
    common_name: bestItem.commonName,
    scientific_name: bestItem.scientificName,
    hindi_name: bestItem.hindiName,
    kannada_name: bestItem.kannadaName,
    regional_names: bestItem.regionalNames,
    synonyms: bestItem.synonyms,
    family: bestItem.family,
    category: bestItem.category,
    care_summary: bestItem.careSummary,
    light_needs: bestItem.lightNeeds,
    light_description: bestItem.lightDescription,
    water_frequency_days: bestItem.waterFrequencyDays,
    watering_guidance: bestItem.wateringGuidance,
    fertilizing_interval_days: bestItem.fertilizingIntervalDays,
    fertilizer_type: bestItem.fertilizerType,
    pruning_interval_days: bestItem.pruningIntervalDays,
    humidity: bestItem.humidity,
    temperature_range: bestItem.temperatureRange,
    soil_type: bestItem.soilType,
    pet_safe: bestItem.petSafe,
    toxicity_to_pets: bestItem.toxicityToPets,
    indoor_outdoor: bestItem.indoorOutdoor,
    source_url: bestItem.sourceUrl,
    source_attribution: bestItem.sourceAttribution,
  };
}

export async function matchPlantCatalogEntry(params: {
  plantId?: string;
  commonName?: string;
  scientificName?: string;
  aliases?: string[];
  authHeader?: string;
}): Promise<{ row: PlantCatalogRow; source: 'supabase_plant_catalog' | 'seeded_plant_catalog' } | null> {
  const remote = await lookupPlantCatalogRow(params);
  if (remote) {
    return { row: remote, source: 'supabase_plant_catalog' };
  }
  const seeded = lookupSeededPlantCatalogRow(params);
  if (seeded) {
    return { row: seeded, source: 'seeded_plant_catalog' };
  }
  return null;
}

const CARE_GUIDE_MEMORY_TTL_MS = 6 * 60 * 60 * 1000;
const careGuideMemoryCache = new BoundedTtlCache<string, CachedCareGuideRecord>({
  maxEntries: 500,
  defaultTtlMs: CARE_GUIDE_MEMORY_TTL_MS,
});

export function clearCareGuideMemoryCache(): void {
  careGuideMemoryCache.clear();
}

export function normalizeCareGuideKey(plantName: string, scientificName?: string): string {
  const base = sanitizeText(plantName, 140)
    .toLowerCase()
    .replace(/\([^)]*\)/g, ' ')
    .replace(/[^a-z0-9\u0900-\u097f]+/g, '-')
    .replace(/^-+|-+$/g, '');
  if (base.length >= 2) return base.slice(0, 96);
  const sci = sanitizeText(scientificName || '', 140)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return sci.slice(0, 96) || 'plant';
}

export async function lookupCachedCareGuide(params: {
  commonName: string;
  scientificName?: string;
  language: 'en' | 'hi';
  authHeader?: string;
  userId?: string;
}): Promise<CachedCareGuideRecord | null> {
  const plantKey = normalizeCareGuideKey(params.commonName, params.scientificName);
  const sciKey =
    params.scientificName &&
    params.scientificName !== 'Species undetermined' &&
    params.scientificName !== 'Species to confirm'
      ? normalizeCareGuideKey(params.scientificName)
      : '';
  const candidateKeys = Array.from(new Set([plantKey, sciKey].filter(Boolean)));
  const scopePrefix = params.userId ? `${params.userId}:` : 'anon:';

  for (const key of candidateKeys) {
    const memKey = `${scopePrefix}${params.language}:${key}`;
    const memHit = careGuideMemoryCache.get(memKey);
    if (memHit) {
      return {
        ...memHit,
        cached: true,
        dataSourceTier: 'supabase_cache',
        sourceBadge:
          params.language === 'hi' ? 'सहेजे गए कैश से तुरंत लोड' : 'Loaded from cached care guide',
      };
    }
  }

  const creds = getSupabaseServerCreds();
  if (!creds || !params.authHeader || !params.userId || candidateKeys.length === 0) {
    return null;
  }

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3000);
    const keysParam = candidateKeys.map((k) => `"${k.replace(/"/g, '')}"`).join(',');
    const url = `${creds.url}/rest/v1/plant_care_guides_cache?select=plant_key,guide&user_id=eq.${encodeURIComponent(
      params.userId,
    )}&language=eq.${encodeURIComponent(params.language)}&plant_key=in.(${encodeURIComponent(keysParam)})&limit=1`;

    const resp = await fetch(url, {
      method: 'GET',
      headers: {
        apikey: creds.anonKey,
        Authorization: params.authHeader,
        Accept: 'application/json',
      },
      signal: controller.signal,
    });
    clearTimeout(timer);

    if (!resp.ok) return null;
    const rows = (await resp.json()) as Array<{ plant_key?: string; guide?: CachedCareGuideRecord }>;
    if (!Array.isArray(rows) || rows.length === 0 || !rows[0]?.guide) {
      return null;
    }

    const guide: CachedCareGuideRecord = {
      ...rows[0].guide,
      cached: true,
      dataSourceTier: 'supabase_cache',
      sourceBadge:
        params.language === 'hi' ? 'Supabase कैश से लोड' : 'Cached in Supabase',
    };
    careGuideMemoryCache.set(
      `${scopePrefix}${params.language}:${plantKey}`,
      guide,
      CARE_GUIDE_MEMORY_TTL_MS,
    );
    return guide;
  } catch {
    return null;
  }
}

export async function saveCachedCareGuide(params: {
  guide: CachedCareGuideRecord;
  authHeader?: string;
  userId?: string;
}): Promise<void> {
  const scopePrefix = params.userId ? `${params.userId}:` : 'anon:';
  const keysToStore = Array.from(
    new Set(
      [
        params.guide.plantKey,
        normalizeCareGuideKey(params.guide.commonName, params.guide.scientificName),
        params.guide.scientificName &&
        params.guide.scientificName !== 'Species undetermined' &&
        params.guide.scientificName !== 'Species to confirm'
          ? normalizeCareGuideKey(params.guide.scientificName)
          : '',
      ].filter(Boolean),
    ),
  );

  for (const key of keysToStore) {
    careGuideMemoryCache.set(
      `${scopePrefix}${params.guide.language}:${key}`,
      params.guide,
      CARE_GUIDE_MEMORY_TTL_MS,
    );
  }

  const creds = getSupabaseServerCreds();
  if (!creds || !params.authHeader || !params.userId) {
    return;
  }

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3000);
    await fetch(
      `${creds.url}/rest/v1/plant_care_guides_cache?on_conflict=user_id,plant_key,language`,
      {
        method: 'POST',
        headers: {
          apikey: creds.anonKey,
          Authorization: params.authHeader,
          'Content-Type': 'application/json',
          Prefer: 'resolution=merge-duplicates,return=minimal',
        },
        body: JSON.stringify({
          user_id: params.userId,
          plant_key: params.guide.plantKey,
          language: params.guide.language,
          common_name: params.guide.commonName,
          scientific_name: params.guide.scientificName,
          guide: params.guide,
          updated_at: new Date().toISOString(),
        }),
        signal: controller.signal,
      },
    );
    clearTimeout(timer);
  } catch {
    // Non-blocking: table might not be migrated yet in Supabase dashboard; memory cache still works
  }
}

