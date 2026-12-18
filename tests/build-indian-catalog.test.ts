import { describe, expect, it } from 'vitest';
import {
  DESCRIPTIVE_USER_AGENT,
  evaluateGbifMatchResponse,
  extractVerifiedCommonsImage,
  fetchWikidataFallbackLabels,
  filterIndianVernacularNames,
  formatCsv,
  generateVerifiedCatalogSql,
  type HttpFetcher,
  type HttpFetcherResult,
  isAllowedCommonsLicense,
  matchAndResolveGbifPlant,
  parseSeedCsv,
  processIndianCatalogRows,
  RateLimitedHttpClient,
  REJECTED_COLUMNS,
} from '../scripts/build-indian-catalog.ts';

function jsonResult(status: number, data: unknown, headers?: Record<string, string>): HttpFetcherResult {
  const lowerHeaders = new Map<string, string>(
    Object.entries(headers || {}).map(([k, v]) => [k.toLowerCase(), v]),
  );
  return {
    status,
    ok: status >= 200 && status < 300,
    headers: {
      get: (name: string) => lowerHeaders.get(name.toLowerCase()) ?? null,
    },
    json: async () => data,
    text: async () => JSON.stringify(data),
  };
}

describe('scripts/build-indian-catalog.ts — CSV Parsing & Formatting', () => {
  it('parses RFC 4180 seed CSV with BOM, quotes, and comments', () => {
    const csv = [
      '\uFEFFlatin_name,common_name,hindi_name',
      '# Comment line ignored',
      'Ocimum tenuiflorum,"Holy Basil, Sacred",तुलसी',
      'Murraya koenigii,Curry Leaf,कड़ी पत्ता',
    ].join('\n');

    const rows = parseSeedCsv(csv);
    expect(rows).toEqual([
      { latin_name: 'Ocimum tenuiflorum', common_name: 'Holy Basil, Sacred', hindi_name: 'तुलसी' },
      { latin_name: 'Murraya koenigii', common_name: 'Curry Leaf', hindi_name: 'कड़ी पत्ता' },
    ]);

    const serialized = formatCsv(
      [
        {
          latin_name: 'Foo bar',
          common_name: 'Foo, "Bar"',
          hindi_name: '',
          reason: 'Rejected fuzzy',
          gbif_match_type: 'FUZZY',
          gbif_confidence: '80',
          gbif_status: 'ACCEPTED',
        },
      ],
      REJECTED_COLUMNS,
    );
    expect(serialized).toContain('"Foo, ""Bar"""');
  });
});

describe('scripts/build-indian-catalog.ts — Rate-Limited HTTP Client', () => {
  it('enforces 1 req/sec rate limiting, descriptive User-Agent, and retries 429/5xx', async () => {
    let fakeTime = 10_000;
    const sleeps: number[] = [];
    const seenUserAgents: string[] = [];
    let attempt = 0;

    const fetcher: HttpFetcher = async (_url, init) => {
      seenUserAgents.push(init?.headers?.['User-Agent'] || '');
      attempt += 1;
      if (attempt === 1) return jsonResult(429, { error: 'rate limit' });
      return jsonResult(200, { ok: true });
    };

    const client = new RateLimitedHttpClient({
      minIntervalMs: 1000,
      maxRetries: 2,
      fetcher,
      now: () => fakeTime,
      sleep: async (ms) => {
        sleeps.push(ms);
        fakeTime += ms;
      },
    });

    const data = await client.getJson<{ ok: boolean }>('https://api.gbif.org/v1/species/match');
    expect(data).toEqual({ ok: true });
    expect(attempt).toBe(2);
    expect(seenUserAgents[0]).toBe(DESCRIPTIVE_USER_AGENT);
    expect(sleeps.length).toBeGreaterThanOrEqual(1);
  });
});

describe('scripts/build-indian-catalog.ts — GBIF Matching & Synonym Resolution', () => {
  it('accepts exact Plantae match with confidence >= 90', () => {
    const res = evaluateGbifMatchResponse({
      usageKey: 2927100,
      canonicalName: 'Ocimum tenuiflorum',
      family: 'Lamiaceae',
      kingdom: 'Plantae',
      rank: 'SPECIES',
      status: 'ACCEPTED',
      confidence: 99,
      matchType: 'EXACT',
      synonym: false,
    });
    expect(res.ok).toBe(true);
    expect(res.acceptedName).toBe('Ocimum tenuiflorum');
    expect(res.usageKey).toBe(2927100);
    expect(res.family).toBe('Lamiaceae');
  });

  it('rejects fuzzy, low-confidence, and non-Plantae matches with clear reasons', () => {
    const fuzzy = evaluateGbifMatchResponse({
      usageKey: 1,
      canonicalName: 'Ocimum sanctum',
      kingdom: 'Plantae',
      rank: 'SPECIES',
      status: 'ACCEPTED',
      confidence: 95,
      matchType: 'FUZZY',
    });
    expect(fuzzy.ok).toBe(false);
    expect(fuzzy.reason).toContain('non-exact');

    const lowConf = evaluateGbifMatchResponse({
      usageKey: 2,
      canonicalName: 'Ocimum tenuiflorum',
      kingdom: 'Plantae',
      rank: 'SPECIES',
      status: 'ACCEPTED',
      confidence: 78,
      matchType: 'EXACT',
    });
    expect(lowConf.ok).toBe(false);
    expect(lowConf.reason).toContain('low-confidence');

    const nonPlant = evaluateGbifMatchResponse({
      usageKey: 3,
      canonicalName: 'Panthera tigris',
      kingdom: 'Animalia',
      rank: 'SPECIES',
      status: 'ACCEPTED',
      confidence: 99,
      matchType: 'EXACT',
    });
    expect(nonPlant.ok).toBe(false);
    expect(nonPlant.reason).toContain('non-Plantae');
  });

  it('resolves GBIF synonyms via acceptedUsageKey lookup', async () => {
    const fetcher: HttpFetcher = async (url) => {
      if (url.includes('/v1/species/match')) {
        return jsonResult(200, {
          usageKey: 5341446,
          acceptedUsageKey: 2927100,
          canonicalName: 'Ocimum sanctum',
          kingdom: 'Plantae',
          rank: 'SPECIES',
          status: 'SYNONYM',
          synonym: true,
          confidence: 98,
          matchType: 'EXACT',
        });
      }
      if (url.endsWith('/v1/species/2927100')) {
        return jsonResult(200, {
          key: 2927100,
          canonicalName: 'Ocimum tenuiflorum',
          family: 'Lamiaceae',
          taxonomicStatus: 'ACCEPTED',
        });
      }
      return jsonResult(404, {});
    };

    const client = new RateLimitedHttpClient({ minIntervalMs: 0, fetcher });
    const res = await matchAndResolveGbifPlant(client, 'Ocimum sanctum');
    expect(res.ok).toBe(true);
    expect(res.usageKey).toBe(2927100);
    expect(res.acceptedName).toBe('Ocimum tenuiflorum');
    expect(res.family).toBe('Lamiaceae');
  });
});

describe('scripts/build-indian-catalog.ts — Vernaculars, Wikidata & Wikimedia Commons Licenses', () => {
  it('filters vernacularNames strictly to Hindi, Kannada, Tamil, Telugu, Marathi with source dataset', () => {
    const kept = filterIndianVernacularNames([
      { vernacularName: 'Holy Basil', language: 'eng', source: 'Wikipedia' },
      { vernacularName: 'तुलसी', language: 'hin', source: 'India Biodiversity Portal' },
      { vernacularName: 'ತುಳಸಿ', language: 'kan', source: 'Kannada Flora' },
      { vernacularName: 'துளசி', language: 'tam', source: 'Tamil Lexicon' },
      { vernacularName: 'తులసి', language: 'tel', source: 'Telugu Plants' },
      { vernacularName: 'तुळस', language: 'mar', source: 'Marathi Flora' },
      { vernacularName: 'Basilic sacré', language: 'fra', source: 'TAXREF' },
    ]);

    expect(kept.map((v) => v.language)).toEqual(['hi', 'kn', 'ta', 'te', 'mr']);
    expect(kept[0]).toEqual({
      language: 'hi',
      name: 'तुलसी',
      source: 'India Biodiversity Portal',
    });
  });

  it('fetches Hindi & Kannada fallback labels and P18 filename from Wikidata SPARQL', async () => {
    const fetcher: HttpFetcher = async () =>
      jsonResult(200, {
        results: {
          bindings: [
            {
              item: { value: 'http://www.wikidata.org/entity/Q164810' },
              hiLabel: { value: 'तुलसी' },
              knLabel: { value: 'ತುಳಸಿ' },
              image: { value: 'http://commons.wikimedia.org/wiki/Special:FilePath/Tulsi_plant.jpg' },
            },
          ],
        },
      });
    const client = new RateLimitedHttpClient({ minIntervalMs: 0, fetcher });
    const wd = await fetchWikidataFallbackLabels(client, 'Ocimum tenuiflorum');
    expect(wd.hindiName).toBe('तुलसी');
    expect(wd.kannadaName).toBe('ತುಳಸಿ');
    expect(wd.wikidataImageTitle).toBe('Tulsi_plant.jpg');
  });

  it('strictly enforces Wikimedia Commons license allowlist (CC0, PD, CC BY, CC BY-SA only)', () => {
    expect(isAllowedCommonsLicense('CC0 1.0')).toBe(true);
    expect(isAllowedCommonsLicense('Public domain')).toBe(true);
    expect(isAllowedCommonsLicense('PD-self')).toBe(true);
    expect(isAllowedCommonsLicense('CC BY 4.0')).toBe(true);
    expect(isAllowedCommonsLicense('CC BY-SA 3.0')).toBe(true);

    // Must reject NC, ND, copyrighted, fair use, unclear/empty
    expect(isAllowedCommonsLicense('CC BY-NC 4.0')).toBe(false);
    expect(isAllowedCommonsLicense('CC BY-ND 4.0')).toBe(false);
    expect(isAllowedCommonsLicense('CC BY-NC-SA 2.0')).toBe(false);
    expect(isAllowedCommonsLicense('Copyrighted')).toBe(false);
    expect(isAllowedCommonsLicense('Fair use')).toBe(false);
    expect(isAllowedCommonsLicense('')).toBe(false);
    expect(isAllowedCommonsLicense('GFDL')).toBe(false);
  });

  it('requires known author for CC BY / CC BY-SA Commons images and strips HTML from artist metadata', () => {
    const missingAuthor = extractVerifiedCommonsImage({
      query: {
        pages: {
          '1': {
            imageinfo: [
              {
                thumburl: 'https://upload.wikimedia.org/wikipedia/commons/a/ab/Tulsi.jpg',
                descriptionurl: 'https://commons.wikimedia.org/wiki/File:Tulsi.jpg',
                mime: 'image/jpeg',
                extmetadata: {
                  LicenseShortName: { value: 'CC BY-SA 4.0' },
                },
              },
            ],
          },
        },
      },
    });
    expect(missingAuthor).toBeNull();

    const verified = extractVerifiedCommonsImage({
      query: {
        pages: {
          '2': {
            imageinfo: [
              {
                thumburl: 'https://upload.wikimedia.org/wikipedia/commons/a/ab/Tulsi.jpg',
                descriptionurl: 'https://commons.wikimedia.org/wiki/File:Tulsi.jpg',
                mime: 'image/jpeg',
                extmetadata: {
                  LicenseShortName: { value: 'CC BY-SA 4.0' },
                  Artist: { value: '<a href="https://commons.wikimedia.org">Ananya Rao</a>' },
                },
              },
            ],
          },
        },
      },
    });
    expect(verified).toEqual({
      imageUrl: 'https://upload.wikimedia.org/wikipedia/commons/a/ab/Tulsi.jpg',
      author: 'Ananya Rao',
      license: 'CC BY-SA 4.0',
      sourceUrl: 'https://commons.wikimedia.org/wiki/File:Tulsi.jpg',
    });
  });
});

describe('scripts/build-indian-catalog.ts — End-to-End Pipeline & Idempotent SQL', () => {
  it('runs end-to-end with accurate summary counts and generates non-overwriting idempotent SQL', async () => {
    const fetcher: HttpFetcher = async (url) => {
      if (url.includes('/v1/species/match') && url.includes('Ocimum%20tenuiflorum')) {
        return jsonResult(200, {
          usageKey: 2927100,
          canonicalName: 'Ocimum tenuiflorum',
          family: 'Lamiaceae',
          kingdom: 'Plantae',
          rank: 'SPECIES',
          status: 'ACCEPTED',
          confidence: 99,
          matchType: 'EXACT',
        });
      }
      if (url.includes('/v1/species/match') && url.includes('Fake%20plantus')) {
        return jsonResult(200, {
          matchType: 'NONE',
          confidence: 0,
        });
      }
      if (url.includes('/vernacularNames')) {
        return jsonResult(200, {
          results: [
            { vernacularName: 'तुलसी', language: 'hi', source: 'IBP' },
            { vernacularName: 'துளசி', language: 'ta', source: 'Tamil Flora' },
          ],
        });
      }
      if (url.includes('query.wikidata.org')) {
        return jsonResult(200, {
          results: {
            bindings: [
              {
                item: { value: 'http://www.wikidata.org/entity/Q164810' },
                knLabel: { value: 'ತುಳಸಿ' },
                image: { value: 'http://commons.wikimedia.org/wiki/Special:FilePath/Tulsi.jpg' },
              },
            ],
          },
        });
      }
      if (url.includes('commons.wikimedia.org')) {
        return jsonResult(200, {
          query: {
            pages: {
              '10': {
                imageinfo: [
                  {
                    thumburl: 'https://upload.wikimedia.org/wikipedia/commons/a/ab/Tulsi.jpg',
                    descriptionurl: 'https://commons.wikimedia.org/wiki/File:Tulsi.jpg',
                    mime: 'image/jpeg',
                    extmetadata: {
                      LicenseShortName: { value: 'CC0 1.0' },
                      Artist: { value: 'Botanical Archive' },
                    },
                  },
                ],
              },
            },
          },
        });
      }
      return jsonResult(404, {});
    };

    const client = new RateLimitedHttpClient({ minIntervalMs: 0, fetcher });
    const { verified, rejected, counts } = await processIndianCatalogRows({
      seedRows: [
        { latin_name: 'Ocimum tenuiflorum', common_name: 'Holy Basil', hindi_name: '' },
        { latin_name: 'Fake plantus', common_name: 'Not Real', hindi_name: '' },
      ],
      client,
      existingLatinNames: new Set(),
    });

    expect(counts).toEqual({
      inputPlants: 2,
      matched: 1,
      rejected: 1,
      newPlants: 1,
      withHindiName: 1,
      withKannadaName: 1,
      withImage: 1,
    });
    expect(verified[0].hindi_name).toBe('तुलसी');
    expect(verified[0].kannada_name).toBe('ತುಳಸಿ');
    expect(verified[0].other_names).toContain('Tamil: துளசி');
    expect(rejected[0].latin_name).toBe('Fake plantus');

    const sql = generateVerifiedCatalogSql(verified);
    expect(sql).toContain('add column if not exists family');
    expect(sql).toContain('add column if not exists hindi_name');
    expect(sql).toContain('add column if not exists kannada_name');
    expect(sql).toContain('add column if not exists other_names');
    expect(sql).toContain('add column if not exists native_region');
    expect(sql).toContain('add column if not exists source_name');
    expect(sql).toContain('add column if not exists source_url');
    expect(sql).toContain('add column if not exists source_license');
    // Non-overwriting UPDATE only fills NULL or blank
    expect(sql).toContain("hindi_name = case when nullif(trim(coalesce(t.hindi_name, '')), '') is null");
    // Compare on lower(latin_name)
    expect(sql).toContain('lower(v.latin_name)');
    // Preserves read-only RLS for signed-in users
    expect(sql).toContain('revoke all on table public.plant_catalog from public, anon;');
    expect(sql).toContain('grant select on table public.plant_catalog to authenticated;');
    // Leaves care fields untouched/empty
    expect(sql).not.toContain('water_frequency_days');
    expect(sql).not.toContain('care_summary');
  });
});
