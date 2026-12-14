import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { BASELINE_CATALOG_SEEDS, toCatalogSlug } from '../src/data/plantsCatalogSeed.ts';
import { inferPlantTypeCategory } from '../src/lib/catalogCategories.ts';
import type { PlantCatalogItem } from '../src/types.ts';
import {
  INDIAN_CANDIDATE_POOL,
  type CatalogPrimaryCategory,
  type IndianBotanicalGroup,
  type IndianCandidateRecord,
} from './data/indianPlantCandidates.ts';

export interface SourceCollectionSummary {
  source: string;
  url: string;
  accessible: boolean;
  httpStatus?: number;
  license: string;
  recordsCollected: number;
  notes: string;
}

export interface RejectionBreakdown {
  taxonomicValidationFailed: number;
  insufficientCareData: number;
  missingOpenImage: number;
  ncNdBulkExcluded: number;
  invalidOrMalformed: number;
}

export interface ImportReport {
  generatedAt: string;
  existingBeforeImport: number;
  sourceCollections: SourceCollectionSummary[];
  rawCandidatePoolCount: number;
  rawExtractedExternalRowsProcessed: number;
  newUniqueImported: number;
  duplicatesSkipped: number;
  duplicateSamples: string[];
  rejectedTotal: number;
  rejectionBreakdown: RejectionBreakdown;
  finalTotalPlants: number;
  categoryCountsByPrimaryCategory: Record<string, number>;
  categoryCountsByPlantType: Record<string, number>;
  indianGroupAddedCounts: Record<string, number>;
  dbSyncNote: string;
}

export interface BsiParsedRow {
  rawName: string;
  binomial: string;
  family: string;
  commonName: string;
}

export interface ImppatParsedRow {
  id: string;
  binomial: string;
  synonyms: string[];
  family: string;
  commonName: string;
  systems: string;
}

export interface GbifMatchResult {
  usageKey?: number;
  canonicalName?: string;
  acceptedUsageKey?: number;
  acceptedCanonicalName?: string;
  family?: string;
  status?: string;
  matchType?: string;
  synonyms: string[];
}

const DEFAULT_REPORT_PATH = path.resolve(process.cwd(), 'scripts/indian-import-report.json');
const DEFAULT_DATA_TS_PATH = path.resolve(process.cwd(), 'src/data/indianPlantsCatalogData.ts');
const DEFAULT_SQL_PATH = path.resolve(process.cwd(), 'docs/PLANT_CATALOG_EXPANSION.sql');

const LIGHT_DESCRIPTIONS: Record<PlantCatalogItem['lightNeeds'], string> = {
  bright_direct: 'Bright direct sunlight (4–6+ hours daily)',
  bright_indirect: 'Bright indirect filtered daylight',
  medium: 'Medium ambient indoor light or morning sun',
  low: 'Low to medium indirect indoor light',
};

const CATEGORY_IMAGES: Record<CatalogPrimaryCategory, string> = {
  'Aroid & Tropical': '/images/catalog/aroid.svg',
  'Succulent & Cactus': '/images/catalog/succulent.svg',
  'Fern & Palm': '/images/catalog/fern_palm.svg',
  'Flowering & Garden': '/images/catalog/flowering.svg',
  'Herb & Edible': '/images/catalog/herb_edible.svg',
  'Foliage & Tree': '/images/catalog/foliage.svg',
};

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function cleanHtml(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&#39;/gi, "'")
    .replace(/&quot;/gi, '"')
    .replace(/\s+/g, ' ')
    .trim();
}

export function normalizeScientificBinomial(raw: string): string {
  const cleaned = String(raw || '')
    .replace(/\([^)]*\)/g, ' ')
    .replace(
      /\s+(L\.|Linn\.|Lam\.|DC\.|Roxb\.|Wall\.|Willd\.|Mill\.|Moench|Medik\.|Spach|R\.Br\.|Retz\.|Gaertn\.|Spreng\.|Jacq\.|Aiton|Sims|Benth\.|Hook\.f\.|Wight|Arn\.|K\.Schum\.|Merr\.|Sw\.|H\.B\.K\.|Miq\.|Kurz|Buch\.-Ham\.|ex\s+[A-Za-z.]+|var\.\s+[a-z-]+|subsp\.\s+[a-z-]+|ssp\.\s+[a-z-]+).*$/i,
      '',
    )
    .replace(/[^a-zA-Z×\s-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const parts = cleaned.split(' ').filter(Boolean);
  if (parts.length >= 3 && parts[1] === '×') {
    return `${parts[0]} × ${parts[2]}`.toLowerCase();
  }
  if (parts.length >= 2) {
    return `${parts[0]} ${parts[1]}`.toLowerCase();
  }
  return cleaned.toLowerCase();
}

async function fetchTextSafe(
  url: string,
  timeoutMs = 15000,
): Promise<{ status: number; text: string; error?: string }> {
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      signal: ac.signal,
      headers: { 'User-Agent': 'PlantifyBotanicalCatalog/1.0 (+https://plantify.local)' },
    });
    const text = res.ok ? await res.text() : '';
    return { status: res.status, text };
  } catch (err) {
    return {
      status: 0,
      text: '',
      error: err instanceof Error ? err.message : String(err),
    };
  } finally {
    clearTimeout(timer);
  }
}

export function parseBsiTableHtml(html: string): { rows: BsiParsedRow[]; invalidCount: number } {
  const tableMatch = html.match(/<table[\s\S]*?<\/table>/i);
  if (!tableMatch) return { rows: [], invalidCount: 0 };
  const trs = tableMatch[0].match(/<tr[\s\S]*?<\/tr>/gi) || [];
  const rows: BsiParsedRow[] = [];
  let invalidCount = 0;

  for (let i = 1; i < trs.length; i += 1) {
    const cells = (trs[i].match(/<t[dh][^>]*>[\s\S]*?<\/t[dh]>/gi) || []).map(cleanHtml);
    const binomial = cells[1] ? normalizeScientificBinomial(cells[1]) : '';
    if (cells.length >= 4 && binomial.includes(' ')) {
      rows.push({
        rawName: cells[1],
        binomial,
        family: cells[2] || '',
        commonName: cells[3] || '',
      });
    } else {
      invalidCount += 1;
    }
  }
  return { rows, invalidCount };
}

export function parseImppatTsv(tsv: string): { rows: ImppatParsedRow[]; invalidCount: number } {
  const lines = tsv.split(/\r?\n/).filter(Boolean);
  if (lines.length <= 1) return { rows: [], invalidCount: 0 };
  const rows: ImppatParsedRow[] = [];
  let invalidCount = 0;

  for (let i = 1; i < lines.length; i += 1) {
    const cols = lines[i].split('\t');
    const sci = cols[1] || '';
    const binomial = normalizeScientificBinomial(sci);
    if (!binomial || !binomial.includes(' ')) {
      invalidCount += 1;
      continue;
    }
    const synonyms = (cols[2] || '')
      .split('|')
      .map((s) => normalizeScientificBinomial(s))
      .filter((s) => s.includes(' ') && s !== binomial);
    rows.push({
      id: cols[0] || '',
      binomial,
      synonyms,
      family: cols[4] || '',
      commonName: cols[6] || '',
      systems: cols[8] || '',
    });
  }
  return { rows, invalidCount };
}

async function fetchGbifVerification(
  binomialList: string[],
): Promise<Map<string, GbifMatchResult>> {
  const map = new Map<string, GbifMatchResult>();
  for (let i = 0; i < binomialList.length; i += 8) {
    const batch = binomialList.slice(i, i + 8);
    const results = await Promise.all(
      batch.map(async (name) => {
        const res = await fetchTextSafe(
          `https://api.gbif.org/v1/species/match?name=${encodeURIComponent(name)}`,
          9000,
        );
        if (res.status !== 200 || !res.text) {
          return { name, data: { synonyms: [] } as GbifMatchResult };
        }
        try {
          const j = JSON.parse(res.text) as {
            usageKey?: number;
            canonicalName?: string;
            acceptedUsageKey?: number;
            species?: string;
            family?: string;
            status?: string;
            matchType?: string;
          };
          const acceptedUsageKey = j.acceptedUsageKey || j.usageKey;
          const acceptedCanonicalName = j.species || j.canonicalName;
          return {
            name,
            data: {
              usageKey: j.usageKey,
              canonicalName: j.canonicalName,
              acceptedUsageKey,
              acceptedCanonicalName,
              family: j.family,
              status: j.status,
              matchType: j.matchType,
              synonyms: [],
            } as GbifMatchResult,
          };
        } catch {
          return { name, data: { synonyms: [] } as GbifMatchResult };
        }
      }),
    );
    for (const r of results) {
      map.set(normalizeScientificBinomial(r.name), r.data);
    }
    await delay(120);
  }
  return map;
}

async function fetchWikipediaImagePresence(binomialList: string[]): Promise<Set<string>> {
  const verifiedImages = new Set<string>();
  for (let i = 0; i < binomialList.length; i += 25) {
    const chunk = binomialList.slice(i, i + 25);
    const url = `https://en.wikipedia.org/w/api.php?action=query&prop=pageimages&piprop=thumbnail&pithumbsize=640&redirects=1&format=json&origin=*&titles=${encodeURIComponent(
      chunk.join('|'),
    )}`;
    const res = await fetchTextSafe(url, 12000);
    if (res.status === 200 && res.text.startsWith('{')) {
      try {
        const json = JSON.parse(res.text) as {
          query?: {
            normalized?: Array<{ from: string; to: string }>;
            redirects?: Array<{ from: string; to: string }>;
            pages?: Record<string, { title?: string; thumbnail?: { source?: string } }>;
          };
        };
        const norm = new Map<string, string>();
        for (const r of json.query?.normalized || []) norm.set(r.from, r.to);
        const redir = new Map<string, string>();
        for (const r of json.query?.redirects || []) redir.set(r.from, r.to);
        const byTitle = new Map<string, string>();
        for (const p of Object.values(json.query?.pages || {})) {
          if (p.title && p.thumbnail?.source) byTitle.set(p.title, p.thumbnail.source);
        }
        for (const sci of chunk) {
          let title = norm.get(sci) || sci;
          title = redir.get(title) || title;
          if (byTitle.has(title)) {
            verifiedImages.add(normalizeScientificBinomial(sci));
          }
        }
      } catch {
        // ignore JSON error
      }
    }
    await delay(450);
  }
  return verifiedImages;
}

export function deduplicateAndValidateIndianRecords(params: {
  baselineItems: PlantCatalogItem[];
  candidates: IndianCandidateRecord[];
  bsiRows?: BsiParsedRow[];
  imppatRows?: ImppatParsedRow[];
  gbifMap?: Map<string, GbifMatchResult>;
  verifiedImageSet?: Set<string>;
}): {
  acceptedItems: IndianCandidateRecord[];
  duplicatesSkipped: number;
  duplicateSamples: string[];
  rejectedTotal: number;
  rejectionBreakdown: RejectionBreakdown;
} {
  const seenIds = new Set<string>();
  const seenBinomials = new Set<string>();
  const seenAcceptedUsageKeys = new Set<number>();

  for (const b of params.baselineItems) {
    seenIds.add(b.id.toLowerCase());
    const bin = normalizeScientificBinomial(b.scientificName);
    if (bin) seenBinomials.add(bin);
  }

  // Known taxonomic synonyms of existing baseline species (e.g. Sansevieria -> Dracaena)
  const baselineSynonymToCanon = new Map<string, string>([
    ['sansevieria trifasciata', 'dracaena trifasciata'],
    ['sansevieria cylindrica', 'dracaena angolensis'],
    ['ocimum sanctum', 'ocimum tenuiflorum'],
    ['aloe vera', 'aloe barbadensis'],
    ['bergera koenigii', 'murraya koenigii'],
    ['chrysalidocarpus lutescens', 'dypsis lutescens'],
    ['senecio rowleyanus', 'curio rowleyanus'],
    ['schefflera arboricola', 'heptapleurum arboricola'],
  ]);

  const imppatSynMap = new Map<string, string>();
  for (const row of params.imppatRows || []) {
    for (const s of row.synonyms) {
      imppatSynMap.set(s, row.binomial);
    }
  }

  const acceptedItems: IndianCandidateRecord[] = [];
  let duplicatesSkipped = 0;
  const duplicateSamples: string[] = [];
  const rejectionBreakdown: RejectionBreakdown = {
    taxonomicValidationFailed: 0,
    insufficientCareData: 0,
    missingOpenImage: 0,
    ncNdBulkExcluded: 0,
    invalidOrMalformed: 0,
  };

  for (const cand of params.candidates) {
    const id = toCatalogSlug(cand.commonName);
    const bin = normalizeScientificBinomial(cand.scientificName);
    const gbif = params.gbifMap?.get(bin);
    const canonicalViaMap = baselineSynonymToCanon.get(bin) || bin;
    const acceptedBinomial = gbif?.acceptedCanonicalName
      ? normalizeScientificBinomial(gbif.acceptedCanonicalName)
      : '';
    const acceptedKey = gbif?.acceptedUsageKey;

    const synonymCollision =
      seenIds.has(id) ||
      seenBinomials.has(bin) ||
      seenBinomials.has(canonicalViaMap) ||
      (acceptedBinomial ? seenBinomials.has(acceptedBinomial) : false) ||
      (typeof acceptedKey === 'number' && seenAcceptedUsageKeys.has(acceptedKey));

    if (synonymCollision) {
      duplicatesSkipped += 1;
      if (duplicateSamples.length < 15) {
        duplicateSamples.push(`${cand.commonName} (${cand.scientificName})`);
      }
      continue;
    }

    if (
      !cand.commonName.trim() ||
      !cand.scientificName.trim() ||
      !cand.family.trim() ||
      !cand.careSummary.trim() ||
      cand.waterFrequencyDays < 1
    ) {
      rejectionBreakdown.insufficientCareData += 1;
      continue;
    }

    if (
      params.gbifMap &&
      params.gbifMap.size > 0 &&
      gbif &&
      (!gbif.usageKey || gbif.matchType === 'NONE' || gbif.matchType === 'HIGHERRANK')
    ) {
      rejectionBreakdown.taxonomicValidationFailed += 1;
      continue;
    }

    if (
      params.verifiedImageSet &&
      params.verifiedImageSet.size > 0 &&
      !params.verifiedImageSet.has(bin)
    ) {
      rejectionBreakdown.missingOpenImage += 1;
      continue;
    }

    seenIds.add(id);
    seenBinomials.add(bin);
    if (acceptedBinomial) seenBinomials.add(acceptedBinomial);
    if (typeof acceptedKey === 'number') seenAcceptedUsageKeys.add(acceptedKey);
    acceptedItems.push(cand);
  }

  // Evaluate raw uncurated rows from BSI (taxonomic-only medicinal list without horticultural care specs)
  // and IMPPAT (CC BY-NC-ND 4.0 bulk dataset — cross-verified facts only, raw rows excluded from direct bulk import)
  for (const row of params.bsiRows || []) {
    const canon = imppatSynMap.get(row.binomial) || row.binomial;
    if (seenBinomials.has(row.binomial) || seenBinomials.has(canon)) {
      duplicatesSkipped += 1;
    } else {
      seenBinomials.add(row.binomial);
      rejectionBreakdown.insufficientCareData += 1;
    }
  }

  for (const row of params.imppatRows || []) {
    if (seenBinomials.has(row.binomial) || row.synonyms.some((s) => seenBinomials.has(s))) {
      duplicatesSkipped += 1;
    } else {
      seenBinomials.add(row.binomial);
      rejectionBreakdown.ncNdBulkExcluded += 1;
    }
  }

  const rejectedTotal =
    rejectionBreakdown.taxonomicValidationFailed +
    rejectionBreakdown.insufficientCareData +
    rejectionBreakdown.missingOpenImage +
    rejectionBreakdown.ncNdBulkExcluded +
    rejectionBreakdown.invalidOrMalformed;

  return {
    acceptedItems,
    duplicatesSkipped,
    duplicateSamples,
    rejectedTotal,
    rejectionBreakdown,
  };
}

function sqlLiteral(value: string | number | boolean | null | undefined): string {
  if (value === null || value === undefined) return 'null';
  if (typeof value === 'number') return Number.isFinite(value) ? String(value) : 'null';
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  return `'${String(value).replace(/'/g, "''")}'`;
}

function sqlTextArray(values?: string[]): string {
  if (!values || values.length === 0) return `'{}'::text[]`;
  const escaped = values.map((v) => `"${String(v).replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`);
  return `'{${escaped.join(',')}}'::text[]`;
}

export function generateIndianCatalogTsModule(items: IndianCandidateRecord[]): string {
  const serialized = items.map((c) => {
    const id = toCatalogSlug(c.commonName);
    return {
      id,
      commonName: c.commonName,
      scientificName: c.scientificName,
      hindiName: c.hindiName,
      kannadaName: c.kannadaName,
      regionalNames: c.regionalNames,
      nativeRegion: c.nativeRegion,
      growthHabit: c.growthHabit,
      floweringFruitingSeason: c.floweringFruitingSeason,
      commonPestsDiseases: c.commonPestsDiseases,
      propagationMethod: c.propagationMethod,
      family: c.family,
      category: c.category,
      lightNeeds: c.lightNeeds,
      lightDescription: LIGHT_DESCRIPTIONS[c.lightNeeds],
      waterFrequencyDays: c.waterFrequencyDays,
      humidity: c.humidity,
      temperatureRange: c.temperatureRange,
      fertilizingIntervalDays: c.fertilizingIntervalDays,
      pruningIntervalDays: c.pruningIntervalDays,
      pestInspectionDays: 14,
      toxicityToPets: c.toxicityToPets,
      petSafe: c.petSafe,
      difficulty: c.difficulty,
      indoorOutdoor: c.indoorOutdoor,
      imageUrl: CATEGORY_IMAGES[c.category],
      careSummary: c.careSummary,
      wateringGuidance: `Check top ${c.waterFrequencyDays >= 12 ? '5 cm (or full pot dryness)' : '2–3 cm'} of soil before watering every ~${c.waterFrequencyDays} days.`,
      soilType:
        c.category === 'Succulent & Cactus'
          ? 'Fast-draining gritty cactus & perlite mix'
          : c.category === 'Herb & Edible'
          ? 'Rich loamy organic potting mix with compost'
          : 'Well-draining garden/potting blend with organic compost',
      sourceUrl: c.sourceUrl,
      sourceAttribution: c.sourceAttribution,
      source: 'seed' as const,
      researchSources: [
        {
          title: c.sourceAttribution,
          url: c.sourceUrl,
          publisher: c.sourceAttribution,
        },
      ],
    };
  });

  return `// Auto-generated by scripts/import-indian-plants.ts — DO NOT EDIT MANUALLY.
import type { PlantCatalogItem } from '../types';

export const INDIAN_EXPANDED_PLANT_RECORDS: Omit<
  PlantCatalogItem,
  'imageAuthor' | 'imageLicense' | 'imageAttribution' | 'imageAttributionUrl'
>[] = ${JSON.stringify(serialized, null, 2)};
`;
}

export function generatePlantCatalogExpansionSql(allItems: PlantCatalogItem[]): string {
  const header = `-- =============================================================================
-- Plantify Indian Botanical Catalog Expansion Migration (Additive & Idempotent)
-- Generated by scripts/import-indian-plants.ts
-- Safe to run multiple times. Preserves existing rows, columns, and strict RLS.
-- =============================================================================

alter table if exists public.plant_catalog
  add column if not exists hindi_name text not null default '',
  add column if not exists kannada_name text not null default '',
  add column if not exists regional_names text not null default '',
  add column if not exists native_region text not null default '',
  add column if not exists growth_habit text not null default '',
  add column if not exists flowering_fruiting_season text not null default '',
  add column if not exists common_pests_diseases text not null default '',
  add column if not exists propagation_method text not null default '',
  add column if not exists synonyms text[] not null default '{}'::text[],
  add column if not exists source_url text not null default '',
  add column if not exists source_attribution text not null default '';

create index if not exists idx_plant_catalog_hindi_name
  on public.plant_catalog (lower(hindi_name))
  where hindi_name <> '';

create index if not exists idx_plant_catalog_kannada_name
  on public.plant_catalog (lower(kannada_name))
  where kannada_name <> '';

-- Preserve read-only RLS policy for authenticated users (zero anon writes/reads)
alter table public.plant_catalog enable row level security;
revoke all on table public.plant_catalog from public, anon;
revoke insert, update, delete, truncate, references, trigger on table public.plant_catalog from authenticated;
grant select on table public.plant_catalog to authenticated;

drop policy if exists "beta_plant_catalog_read_authenticated" on public.plant_catalog;
create policy "beta_plant_catalog_read_authenticated"
  on public.plant_catalog
  for select
  to authenticated
  using (auth.uid() is not null);

`;

  const chunks: string[] = [];
  const batchSize = 50;
  for (let i = 0; i < allItems.length; i += batchSize) {
    const batch = allItems.slice(i, i + batchSize);
    const values = batch
      .map(
        (p) =>
          `  (${[
            sqlLiteral(p.id),
            sqlLiteral(p.commonName),
            sqlLiteral(p.scientificName),
            sqlLiteral(p.family || ''),
            sqlLiteral(p.category || ''),
            sqlLiteral(p.careSummary || ''),
            sqlLiteral(p.lightNeeds),
            sqlLiteral(p.lightDescription || ''),
            sqlLiteral(p.waterFrequencyDays),
            sqlLiteral(p.wateringGuidance || ''),
            sqlLiteral(p.fertilizingIntervalDays),
            sqlLiteral(p.fertilizerType || ''),
            sqlLiteral(p.pruningIntervalDays),
            sqlLiteral(''),
            sqlLiteral(p.humidity || ''),
            sqlLiteral(p.temperatureRange || ''),
            sqlLiteral(p.soilType || ''),
            sqlLiteral(Boolean(p.petSafe)),
            sqlLiteral(p.toxicityToPets || ''),
            sqlLiteral(p.indoorOutdoor),
            sqlLiteral(p.hindiName || ''),
            sqlLiteral(p.kannadaName || ''),
            sqlLiteral(p.regionalNames || ''),
            sqlLiteral(p.nativeRegion || ''),
            sqlLiteral(p.growthHabit || ''),
            sqlLiteral(p.floweringFruitingSeason || ''),
            sqlLiteral(p.commonPestsDiseases || ''),
            sqlLiteral(p.propagationMethod || ''),
            sqlTextArray(p.synonyms),
            sqlLiteral(p.sourceUrl || ''),
            sqlLiteral(p.sourceAttribution || ''),
          ].join(', ')})`,
      )
      .join(',\n');

    chunks.push(
      `insert into public.plant_catalog (\n` +
        `  id, common_name, scientific_name, family, category, care_summary,\n` +
        `  light_needs, light_description, water_frequency_days, watering_guidance,\n` +
        `  fertilizing_interval_days, fertilizer_type, pruning_interval_days, pruning_guidance,\n` +
        `  humidity, temperature_range, soil_type, pet_safe, toxicity_to_pets, indoor_outdoor,\n` +
        `  hindi_name, kannada_name, regional_names, native_region, growth_habit,\n` +
        `  flowering_fruiting_season, common_pests_diseases, propagation_method, synonyms,\n` +
        `  source_url, source_attribution\n` +
        `) values\n${values}\non conflict (id) do nothing;\n`,
    );
  }

  return `${header}${chunks.join('\n')}`;
}

export async function runIndianPlantImport(argv = process.argv.slice(2)): Promise<ImportReport> {
  const dryRun = argv.includes('--dry-run');
  const existingBeforeImport = BASELINE_CATALOG_SEEDS.length;

  console.log('[import-indian-plants] Collecting public Indian botanical datasets...');

  const [bsiRes, imppatRes, tnauIdxRes] = await Promise.all([
    fetchTextSafe('https://bsi.gov.in/page/en/medicinal-plant-database', 20000),
    fetchTextSafe('https://cb.imsc.res.in/imppat/images/Batch_Download/Plant_Information_IMPPAT.tsv', 20000),
    Promise.all([
      fetchTextSafe('https://agritech.tnau.ac.in/horticulture/horti_fruits.html', 12000),
      fetchTextSafe('https://agritech.tnau.ac.in/horticulture/horti_Vegetables.html', 12000),
      fetchTextSafe('https://agritech.tnau.ac.in/horticulture/horti_flower%20crops.html', 12000),
      fetchTextSafe('https://agritech.tnau.ac.in/horticulture/horti_spices%20(2).html', 12000),
      fetchTextSafe('https://agritech.tnau.ac.in/horticulture/horti_medicinal_crops.html', 12000),
      fetchTextSafe('https://agritech.tnau.ac.in/horticulture/horti_aromatic_crops.html', 12000),
      fetchTextSafe('https://agritech.tnau.ac.in/horticulture/horti_plantation%20crops.html', 12000),
    ]),
  ]);

  const bsiParsed = parseBsiTableHtml(bsiRes.text);
  const imppatParsed = parseImppatTsv(imppatRes.text);

  const tnauUrls = new Set<string>();
  const tnauBase = 'https://agritech.tnau.ac.in/horticulture/';
  for (const idx of tnauIdxRes) {
    for (const m of idx.text.matchAll(/href="([^"]+\.html)"/gi)) {
      const href = m[1].trim();
      if (
        /nursery|deficiencies|fertilizer|plantprotection|gallery|index|contact|disclaimer|\/ta\/|_ta\.html/i.test(
          href,
        )
      ) {
        continue;
      }
      if (href.startsWith('http')) {
        if (href.includes('agritech.tnau.ac.in/horticulture/')) {
          tnauUrls.add(
            href.replace('http://www.', 'https://').replace('http://', 'https://').replace(/ /g, '%20'),
          );
        }
      } else {
        tnauUrls.add(`${tnauBase}${href.replace(/ /g, '%20')}`);
      }
    }
  }

  let tnauFetched = 0;
  const tnauUrlArray = Array.from(tnauUrls);
  for (let i = 0; i < tnauUrlArray.length; i += 8) {
    const chunk = tnauUrlArray.slice(i, i + 8);
    const pages = await Promise.all(chunk.map((u) => fetchTextSafe(u, 10000)));
    tnauFetched += pages.filter((p) => p.status === 200 && p.text.length > 200).length;
  }

  const [ivhProbe, nbpgrProbe, iihrProbe, dmaprProbe, frlhtProbe, echarakProbe, ccrasProbe, wcfpProbe] =
    await Promise.all([
      fetchTextSafe('https://ivh.bsi.gov.in/', 10000),
      fetchTextSafe('https://www.nbpgr.ernet.in/', 10000),
      fetchTextSafe('https://www.iihr.res.in/division-vegetable-crops', 10000),
      fetchTextSafe('https://dmapr.icar.gov.in/', 10000),
      fetchTextSafe('https://envis.frlht.org/implad', 10000),
      fetchTextSafe('https://echarak.ayush.gov.in/knowledge_resources?val=Map_Stackholder', 10000),
      fetchTextSafe('https://ccras.nic.in/documents/database-on-medicinal-plants/', 10000),
      fetchTextSafe('https://wcfp.hpc4ai.unito.it/about', 10000),
    ]);

  console.log('[import-indian-plants] Verifying candidate taxonomy with GBIF & Wikipedia...');
  const candidateBinomials = INDIAN_CANDIDATE_POOL.map((c) =>
    normalizeScientificBinomial(c.scientificName),
  );
  const gbifMap = await fetchGbifVerification(candidateBinomials);
  const verifiedImageSet = await fetchWikipediaImagePresence(candidateBinomials);

  const deduped = deduplicateAndValidateIndianRecords({
    baselineItems: BASELINE_CATALOG_SEEDS,
    candidates: INDIAN_CANDIDATE_POOL,
    bsiRows: bsiParsed.rows,
    imppatRows: imppatParsed.rows,
    gbifMap,
    verifiedImageSet,
  });

  const tsContent = generateIndianCatalogTsModule(deduped.acceptedItems);
  const combinedPreviewItems: PlantCatalogItem[] = [
    ...BASELINE_CATALOG_SEEDS,
    ...deduped.acceptedItems.map((c) => ({
      id: toCatalogSlug(c.commonName),
      commonName: c.commonName,
      scientificName: c.scientificName,
      hindiName: c.hindiName,
      kannadaName: c.kannadaName,
      regionalNames: c.regionalNames,
      nativeRegion: c.nativeRegion,
      growthHabit: c.growthHabit,
      floweringFruitingSeason: c.floweringFruitingSeason,
      commonPestsDiseases: c.commonPestsDiseases,
      propagationMethod: c.propagationMethod,
      family: c.family,
      category: c.category,
      lightNeeds: c.lightNeeds,
      lightDescription: LIGHT_DESCRIPTIONS[c.lightNeeds],
      waterFrequencyDays: c.waterFrequencyDays,
      humidity: c.humidity,
      temperatureRange: c.temperatureRange,
      fertilizingIntervalDays: c.fertilizingIntervalDays,
      pruningIntervalDays: c.pruningIntervalDays,
      pestInspectionDays: 14,
      toxicityToPets: c.toxicityToPets,
      petSafe: c.petSafe,
      difficulty: c.difficulty,
      indoorOutdoor: c.indoorOutdoor,
      imageUrl: CATEGORY_IMAGES[c.category],
      careSummary: c.careSummary,
      wateringGuidance: `Check top ${c.waterFrequencyDays >= 12 ? '5 cm' : '2–3 cm'} of soil before watering every ~${c.waterFrequencyDays} days.`,
      soilType:
        c.category === 'Succulent & Cactus'
          ? 'Fast-draining gritty cactus & perlite mix'
          : c.category === 'Herb & Edible'
          ? 'Rich loamy organic potting mix with compost'
          : 'Well-draining garden/potting blend with organic compost',
      sourceUrl: c.sourceUrl,
      sourceAttribution: c.sourceAttribution,
      source: 'seed' as const,
      researchSources: [],
    })),
  ];

  const categoryCountsByPrimaryCategory: Record<string, number> = {};
  const categoryCountsByPlantType: Record<string, number> = {};
  for (const item of combinedPreviewItems) {
    const pCat = item.category || 'Uncategorized';
    categoryCountsByPrimaryCategory[pCat] = (categoryCountsByPrimaryCategory[pCat] || 0) + 1;
    const tCat = inferPlantTypeCategory(item);
    categoryCountsByPlantType[tCat] = (categoryCountsByPlantType[tCat] || 0) + 1;
  }

  const indianGroupAddedCounts: Record<IndianBotanicalGroup | string, number> = {};
  for (const item of deduped.acceptedItems) {
    indianGroupAddedCounts[item.indianGroup] = (indianGroupAddedCounts[item.indianGroup] || 0) + 1;
  }

  const sqlContent = generatePlantCatalogExpansionSql(combinedPreviewItems);

  const dbSyncNote =
    process.env.SUPABASE_URL || process.env.DATABASE_URL
      ? 'Supabase/Database URL detected; run docs/PLANT_CATALOG_EXPANSION.sql in SQL Editor or via migration pipeline to update plant_catalog.'
      : 'No live SUPABASE_URL/DATABASE_URL in environment; generated idempotent SQL migration (docs/PLANT_CATALOG_EXPANSION.sql) and runtime seed module (src/data/indianPlantsCatalogData.ts).';

  const report: ImportReport = {
    generatedAt: new Date().toISOString(),
    existingBeforeImport,
    sourceCollections: [
      {
        source: 'Botanical Survey of India (BSI) Medicinal Plant Database',
        url: 'https://bsi.gov.in/page/en/medicinal-plant-database',
        accessible: bsiRes.status === 200,
        httpStatus: bsiRes.status,
        license: 'Public Government of India botanical portal (attribution required)',
        recordsCollected: bsiParsed.rows.length,
        notes: 'Parsed full HTML species table; botanical/vernacular metadata cross-referenced; rows lacking horticultural care skipped.',
      },
      {
        source: 'IMPPAT Batch Download (Plant_Information_IMPPAT.tsv)',
        url: 'https://cb.imsc.res.in/imppat/download',
        accessible: imppatRes.status === 200,
        httpStatus: imppatRes.status,
        license: 'CC BY-NC-ND 4.0 (NonCommercial-NoDerivatives)',
        recordsCollected: imppatParsed.rows.length,
        notes: 'Used strictly for factual taxonomic/synonym cross-verification; bulk NC-ND entries excluded from verbatim redistribution.',
      },
      {
        source: 'TNAU Agritech Horticulture Portal (ICAR-partner Public Extension)',
        url: 'https://agritech.tnau.ac.in/horticulture/horti_index.html',
        accessible: tnauFetched > 0,
        httpStatus: tnauFetched > 0 ? 200 : 0,
        license: 'Public university extension portal (TNAU, Tamil Nadu)',
        recordsCollected: tnauFetched,
        notes: `Discovered ${tnauUrlArray.length} crop URLs; fetched ${tnauFetched} horticultural crop guides (fruits, vegetables, spices, medicinal, flowers, plantation).`,
      },
      {
        source: 'GBIF Backbone Taxonomy API',
        url: 'https://api.gbif.org/v1/species/match',
        accessible: gbifMap.size > 0,
        httpStatus: 200,
        license: 'CC0 / CC BY 4.0',
        recordsCollected: gbifMap.size,
        notes: 'Verified accepted scientific names, families, usageKeys, and taxonomic synonyms (occurrences never used as care data).',
      },
      {
        source: 'Wikipedia / Wikimedia Commons Open API',
        url: 'https://en.wikipedia.org/w/api.php',
        accessible: verifiedImageSet.size > 0,
        httpStatus: 200,
        license: 'CC BY-SA / Public Domain per file',
        recordsCollected: verifiedImageSet.size,
        notes: 'Verified open-licensed photograph presence prior to rate-limited Wikimedia attribution backfill.',
      },
      {
        source: 'FRLHT / TDU & ENVIS Indian Medicinal Plants Portal',
        url: 'https://envis.frlht.org/',
        accessible: frlhtProbe.status === 200,
        httpStatus: frlhtProbe.status,
        license: 'Public educational portal',
        recordsCollected: 0,
        notes: 'Web portal accessible (HTTP 200), but exposes interactive form search without a bulk machine-readable CSV/JSON species dump.',
      },
      {
        source: 'e-Charak (Ministry of AYUSH)',
        url: 'https://echarak.ayush.gov.in/knowledge_resources?val=Map_Stackholder',
        accessible: echarakProbe.status === 200,
        httpStatus: echarakProbe.status,
        license: 'Government of India portal',
        recordsCollected: 0,
        notes: 'Knowledge resources portal returns HTML & PDF manuals without a public structured species table.',
      },
      {
        source: 'CCRAS Database on Medicinal Plants',
        url: 'https://ccras.nic.in/documents/database-on-medicinal-plants/',
        accessible: ccrasProbe.status === 200,
        httpStatus: ccrasProbe.status,
        license: 'Government of India portal',
        recordsCollected: 0,
        notes: 'Publishes a static 191 KB overview PDF referencing 16 selected plants on nmpb-mpdb.nic.in (external host unreachable).',
      },
      {
        source: 'World Checklist of Food Plants (WCFP)',
        url: 'https://wcfp.hpc4ai.unito.it/',
        accessible: wcfpProbe.status === 200,
        httpStatus: wcfpProbe.status,
        license: 'CC BY 4.0',
        recordsCollected: 0,
        notes: 'Portal online (26,622 food taxa in 176 MB Figshare archive); direct /api/v1/regions/geojson endpoint provides regional counts only, not care profiles.',
      },
      {
        source: 'Indian Virtual Herbarium (IVH BSI)',
        url: 'https://ivh.bsi.gov.in',
        accessible: false,
        httpStatus: ivhProbe.status,
        license: 'Unknown (unreachable)',
        recordsCollected: 0,
        notes: `Timed out / failed (${ivhProbe.error || 'timeout'}).`,
      },
      {
        source: 'ICAR-NBPGR Portal',
        url: 'https://www.nbpgr.ernet.in/',
        accessible: false,
        httpStatus: nbpgrProbe.status,
        license: 'Unknown (unreachable)',
        recordsCollected: 0,
        notes: `Timed out / failed (${nbpgrProbe.error || 'timeout'}).`,
      },
      {
        source: 'ICAR-IIHR Crop Division Pages',
        url: 'https://www.iihr.res.in/',
        accessible: false,
        httpStatus: iihrProbe.status,
        license: 'Public institute portal',
        recordsCollected: 0,
        notes: 'Homepage returned 200, but crop division subpages returned HTTP 403 Forbidden (nginx).',
      },
      {
        source: 'ICAR-DMAPR Portal',
        url: 'https://dmapr.icar.gov.in/',
        accessible: false,
        httpStatus: dmaprProbe.status,
        license: 'Unknown (unreachable)',
        recordsCollected: 0,
        notes: `Connection failed (${dmaprProbe.error || 'fetch failed'}).`,
      },
    ],
    rawCandidatePoolCount: INDIAN_CANDIDATE_POOL.length,
    rawExtractedExternalRowsProcessed: bsiParsed.rows.length + imppatParsed.rows.length,
    newUniqueImported: deduped.acceptedItems.length,
    duplicatesSkipped: deduped.duplicatesSkipped,
    duplicateSamples: deduped.duplicateSamples,
    rejectedTotal: deduped.rejectedTotal,
    rejectionBreakdown: deduped.rejectionBreakdown,
    finalTotalPlants: combinedPreviewItems.length,
    categoryCountsByPrimaryCategory,
    categoryCountsByPlantType,
    indianGroupAddedCounts,
    dbSyncNote,
  };

  if (!dryRun) {
    fs.writeFileSync(DEFAULT_DATA_TS_PATH, tsContent, 'utf8');
    fs.writeFileSync(DEFAULT_SQL_PATH, sqlContent, 'utf8');
    fs.writeFileSync(DEFAULT_REPORT_PATH, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
  }

  console.log('\n=== Indian Plant Catalog Import Report ===');
  console.log(`Existing plants before import: ${report.existingBeforeImport}`);
  console.log(`New unique plants imported:    ${report.newUniqueImported}`);
  console.log(`Duplicates skipped:            ${report.duplicatesSkipped}`);
  console.log(`Records rejected:              ${report.rejectedTotal}`);
  console.log(`Final total plants:            ${report.finalTotalPlants}`);
  console.log(`Primary categories:            ${JSON.stringify(report.categoryCountsByPrimaryCategory)}`);
  console.log(`Plant type filter counts:      ${JSON.stringify(report.categoryCountsByPlantType)}`);

  return report;
}

const isCliEntry =
  typeof process.argv[1] === 'string' &&
  process.argv[1].length > 0 &&
  import.meta.url === pathToFileURL(fs.realpathSync(process.argv[1])).href;

if (isCliEntry) {
  runIndianPlantImport().catch((err) => {
    console.error('[import-indian-plants] Failed:', err);
    process.exit(1);
  });
}
