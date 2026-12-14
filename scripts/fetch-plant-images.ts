import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { createClient } from '@supabase/supabase-js';
import {
  extractWikimediaFileTitleFromUrl,
  fetchCommonsBatchMetadata,
  isGenericCatalogPlaceholder,
  lookupCuratedPlantImage,
  normalizePlantLookupKey,
  resolvePlantImageServer,
  type FetchLike,
} from '../server/plantImages.ts';
import { PLANTS_CATALOG_SEED } from '../src/data/plantsCatalogSeed.ts';
import type { PlantCatalogItem } from '../src/types.ts';

export interface BackfilledImageRecord {
  imageUrl: string;
  source: 'wikipedia' | 'wikimedia_commons';
  author?: string;
  license?: string;
  attribution?: string;
  attributionUrl?: string;
}

export interface BackfillSummary {
  totalCatalog: number;
  alreadyCuratedOrCached: number;
  newlyBackfilled: number;
  stillMissingCount: number;
  stillMissingNames: string[];
  dbChecked: number;
  dbUpdated: number;
  dbStillMissing: number;
  dbNote?: string;
}

const DEFAULT_MANIFEST_PATH = path.resolve(process.cwd(), 'src/data/catalogImageBackfill.json');

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function createRateLimitedFetcher(
  baseFetcher: FetchLike,
  minIntervalMs = 75,
): FetchLike {
  let queue: Promise<void> = Promise.resolve();
  let lastRequestAt = 0;

  return (input: string | URL, init?: RequestInit) => {
    const run = queue.then(async () => {
      const now = Date.now();
      const wait = Math.max(0, lastRequestAt + minIntervalMs - now);
      if (wait > 0) {
        await delay(wait);
      }
      lastRequestAt = Date.now();
      return baseFetcher(input, init);
    });
    queue = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  };
}

export async function backfillCatalogImages(options?: {
  items?: PlantCatalogItem[];
  manifestPath?: string;
  fetcher?: FetchLike;
  minIntervalMs?: number;
  forceRefresh?: boolean;
  dryRun?: boolean;
  onProgress?: (done: number, total: number, name: string, status: string) => void;
}): Promise<{
  manifest: Record<string, BackfilledImageRecord>;
  summary: Omit<BackfillSummary, 'dbChecked' | 'dbUpdated' | 'dbStillMissing' | 'dbNote'>;
}> {
  const items = options?.items ?? PLANTS_CATALOG_SEED;
  const manifestPath = options?.manifestPath ?? DEFAULT_MANIFEST_PATH;
  const rateLimitedFetcher = createRateLimitedFetcher(
    options?.fetcher ?? ((input, init) => fetch(input, init)),
    options?.minIntervalMs ?? 75,
  );

  let existingManifest: Record<string, BackfilledImageRecord> = {};
  if (fs.existsSync(manifestPath)) {
    try {
      existingManifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as Record<
        string,
        BackfilledImageRecord
      >;
    } catch {
      existingManifest = {};
    }
  }

  const nextManifest: Record<string, BackfilledImageRecord> = { ...existingManifest };
  let alreadyCuratedOrCached = 0;
  let newlyBackfilled = 0;
  const stillMissingNames: string[] = [];
  const pendingFileTitles = new Map<string, BackfilledImageRecord[]>();

  for (let i = 0; i < items.length; i += 1) {
    const item = items[i];
    const sciKey = normalizePlantLookupKey(item.scientificName);
    const commonKey = normalizePlantLookupKey(item.commonName);

    const curated = lookupCuratedPlantImage(item.commonName, item.scientificName);
    if (curated) {
      alreadyCuratedOrCached += 1;
      options?.onProgress?.(i + 1, items.length, item.commonName, 'curated');
      continue;
    }

    const existingHit = nextManifest[sciKey] || nextManifest[commonKey];
    if (
      !options?.forceRefresh &&
      existingHit &&
      existingHit.imageUrl &&
      !isGenericCatalogPlaceholder(existingHit.imageUrl)
    ) {
      alreadyCuratedOrCached += 1;
      options?.onProgress?.(i + 1, items.length, item.commonName, 'cached');
      continue;
    }

    const resolved = await resolvePlantImageServer({
      commonName: item.commonName,
      scientificName: item.scientificName,
      category: item.category,
      fetcher: rateLimitedFetcher,
      skipCurated: true,
      enrichCommonsMetadata: false,
      retryOpts: { timeoutMs: 6500, retries: 2, retryDelayMs: 400 },
    });

    if (
      (resolved.source === 'wikipedia' || resolved.source === 'wikimedia_commons') &&
      resolved.imageUrl &&
      !isGenericCatalogPlaceholder(resolved.imageUrl)
    ) {
      const entry: BackfilledImageRecord = {
        imageUrl: resolved.imageUrl,
        source: resolved.source,
        ...(resolved.author ? { author: resolved.author } : {}),
        ...(resolved.license ? { license: resolved.license } : {}),
        ...(resolved.attribution ? { attribution: resolved.attribution } : {}),
        ...(resolved.attributionUrl ? { attributionUrl: resolved.attributionUrl } : {}),
      };
      if (!entry.author || !entry.license) {
        const fileTitle = extractWikimediaFileTitleFromUrl(entry.imageUrl);
        if (fileTitle) {
          const list = pendingFileTitles.get(fileTitle) || [];
          list.push(entry);
          pendingFileTitles.set(fileTitle, list);
        }
      }
      if (sciKey) nextManifest[sciKey] = entry;
      if (commonKey) nextManifest[commonKey] = entry;
      newlyBackfilled += 1;
      options?.onProgress?.(i + 1, items.length, item.commonName, resolved.source);
    } else {
      stillMissingNames.push(`${item.commonName} (${item.scientificName})`);
      options?.onProgress?.(i + 1, items.length, item.commonName, 'missing');
    }

    if (!options?.dryRun && (i + 1) % 30 === 0) {
      fs.writeFileSync(manifestPath, `${JSON.stringify(nextManifest, null, 2)}\n`, 'utf8');
    }
  }

  // Batch-enrich author & license from Wikimedia Commons extmetadata in groups of 40
  if (pendingFileTitles.size > 0) {
    const batchMeta = await fetchCommonsBatchMetadata(
      Array.from(pendingFileTitles.keys()),
      rateLimitedFetcher,
      { timeoutMs: 7000, retries: 2, retryDelayMs: 400 },
    );
    for (const [fileTitle, entries] of pendingFileTitles.entries()) {
      const meta = batchMeta[fileTitle] || batchMeta[fileTitle.replace(/_/g, ' ')];
      if (!meta) continue;
      for (const entry of entries) {
        if (meta.author) entry.author = meta.author;
        if (meta.license) entry.license = meta.license;
        if (meta.attribution) entry.attribution = meta.attribution;
        if (meta.attributionUrl) entry.attributionUrl = meta.attributionUrl;
      }
    }
  }

  if (!options?.dryRun) {
    fs.writeFileSync(manifestPath, `${JSON.stringify(nextManifest, null, 2)}\n`, 'utf8');
  }

  return {
    manifest: nextManifest,
    summary: {
      totalCatalog: items.length,
      alreadyCuratedOrCached,
      newlyBackfilled,
      stillMissingCount: stillMissingNames.length,
      stillMissingNames,
    },
  };
}

export async function backfillSupabasePlantsImages(options?: {
  fetcher?: FetchLike;
  minIntervalMs?: number;
  dryRun?: boolean;
}): Promise<{ checked: number; updated: number; stillMissing: number; note?: string }> {
  const supabaseUrl = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || '';
  const supabaseKey = process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY || '';
  if (!supabaseUrl || !supabaseKey) {
    return {
      checked: 0,
      updated: 0,
      stillMissing: 0,
      note: 'Skipped Supabase plants table check (no SUPABASE_URL/SUPABASE_ANON_KEY in environment).',
    };
  }

  try {
    const client = createClient(supabaseUrl, supabaseKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data, error } = await client
      .from('plants')
      .select('id, name, image_url')
      .or('image_url.is.null,image_url.eq.')
      .limit(200);

    if (error) {
      return {
        checked: 0,
        updated: 0,
        stillMissing: 0,
        note: `Supabase query skipped (${error.message}; RLS requires authenticated session).`,
      };
    }

    const rows = (data || []) as Array<{ id: string; name: string; image_url: string | null }>;
    if (rows.length === 0) {
      return {
        checked: 0,
        updated: 0,
        stillMissing: 0,
        note: 'All accessible Supabase plants rows already have image_url (or 0 rows visible without user auth).',
      };
    }

    const rateLimitedFetcher = createRateLimitedFetcher(
      options?.fetcher ?? ((input, init) => fetch(input, init)),
      options?.minIntervalMs ?? 80,
    );

    let updated = 0;
    let stillMissing = 0;

    for (const row of rows) {
      const resolved = await resolvePlantImageServer({
        commonName: row.name,
        fetcher: rateLimitedFetcher,
        retryOpts: { timeoutMs: 7000, retries: 2, retryDelayMs: 400 },
      });
      if (resolved.source === 'botanical_svg' || isGenericCatalogPlaceholder(resolved.imageUrl)) {
        stillMissing += 1;
        continue;
      }
      if (!options?.dryRun) {
        const { error: upErr } = await client
          .from('plants')
          .update({ image_url: resolved.imageUrl })
          .eq('id', row.id);
        if (!upErr) updated += 1;
        else stillMissing += 1;
      } else {
        updated += 1;
      }
    }

    return {
      checked: rows.length,
      updated,
      stillMissing,
    };
  } catch (err) {
    return {
      checked: 0,
      updated: 0,
      stillMissing: 0,
      note: err instanceof Error ? err.message : 'Supabase plants check skipped.',
    };
  }
}

export async function runPlantImageBackfill(argv = process.argv.slice(2)): Promise<BackfillSummary> {
  const forceRefresh = argv.includes('--refresh');
  const dryRun = argv.includes('--dry-run');

  console.log('[fetch-plant-images] Starting Wikimedia Commons / Wikipedia backfill...');
  const { summary: catSummary } = await backfillCatalogImages({
    forceRefresh,
    dryRun,
    minIntervalMs: 75,
    onProgress: (done, total, name, status) => {
      if (done % 25 === 0 || done === total || status === 'missing') {
        console.log(`[${done}/${total}] ${name} -> ${status}`);
      }
    },
  });

  const dbResult = await backfillSupabasePlantsImages({ dryRun, minIntervalMs: 75 });

  const fullSummary: BackfillSummary = {
    ...catSummary,
    dbChecked: dbResult.checked,
    dbUpdated: dbResult.updated,
    dbStillMissing: dbResult.stillMissing,
    dbNote: dbResult.note,
  };

  console.log('\n=== Plant Image Backfill Report ===');
  console.log(`Catalog plants scanned:          ${fullSummary.totalCatalog}`);
  console.log(`Already curated/cached:          ${fullSummary.alreadyCuratedOrCached}`);
  console.log(`Newly backfilled from Wikimedia: ${fullSummary.newlyBackfilled}`);
  console.log(`Catalog plants still no image:   ${fullSummary.stillMissingCount}`);
  if (fullSummary.stillMissingNames.length > 0) {
    console.log(`Missing list: ${fullSummary.stillMissingNames.join(', ')}`);
  }
  console.log(`Database rows checked:           ${fullSummary.dbChecked}`);
  console.log(`Database rows updated:           ${fullSummary.dbUpdated}`);
  console.log(`Database rows still no image:    ${fullSummary.dbStillMissing}`);
  if (fullSummary.dbNote) {
    console.log(`Database note:                   ${fullSummary.dbNote}`);
  }

  return fullSummary;
}

const isCliEntry =
  typeof process.argv[1] === 'string' &&
  process.argv[1].length > 0 &&
  import.meta.url === pathToFileURL(fs.realpathSync(process.argv[1])).href;

if (isCliEntry) {
  runPlantImageBackfill().catch((err) => {
    console.error('[fetch-plant-images] Failed:', err);
    process.exit(1);
  });
}
