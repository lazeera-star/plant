import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  deduplicateAndValidateIndianRecords,
  normalizeScientificBinomial,
  parseBsiTableHtml,
  parseImppatTsv,
} from '../scripts/import-indian-plants.ts';
import type { IndianCandidateRecord } from '../scripts/data/indianPlantCandidates.ts';
import { INDIAN_EXPANDED_PLANT_RECORDS } from '../src/data/indianPlantsCatalogData.ts';
import {
  BASELINE_CATALOG_SEEDS,
  BASELINE_SEED_COUNT,
  PLANTS_CATALOG_SEED,
} from '../src/data/plantsCatalogSeed.ts';
import { inferPlantTypeCategory } from '../src/lib/catalogCategories.ts';

describe('Indian Botanical Catalog Expansion', () => {
  it('preserves all 237 baseline records and expands catalog to 430 unique plants', () => {
    expect(BASELINE_SEED_COUNT).toBe(237);
    expect(BASELINE_CATALOG_SEEDS).toHaveLength(237);
    expect(INDIAN_EXPANDED_PLANT_RECORDS).toHaveLength(193);
    expect(PLANTS_CATALOG_SEED).toHaveLength(430);

    const ids = new Set(PLANTS_CATALOG_SEED.map((p) => p.id.toLowerCase()));
    expect(ids.size).toBe(PLANTS_CATALOG_SEED.length);

    const baseBinomials = new Set(
      BASELINE_CATALOG_SEEDS.map((p) => normalizeScientificBinomial(p.scientificName)),
    );
    const indianBinomials = INDIAN_EXPANDED_PLANT_RECORDS.map((p) =>
      normalizeScientificBinomial(p.scientificName),
    );
    expect(new Set(indianBinomials).size).toBe(INDIAN_EXPANDED_PLANT_RECORDS.length);
    expect(indianBinomials.filter((b) => baseBinomials.has(b))).toEqual([]);
  });

  it('populates verified Indian metadata, regional names, and public attributions on every imported record', () => {
    for (const item of INDIAN_EXPANDED_PLANT_RECORDS) {
      expect(item.commonName.trim().length).toBeGreaterThan(1);
      expect(normalizeScientificBinomial(item.scientificName)).toContain(' ');
      expect(item.family?.trim().length).toBeGreaterThan(2);
      expect(item.careSummary.trim().length).toBeGreaterThan(20);
      expect(item.waterFrequencyDays).toBeGreaterThanOrEqual(1);
      expect(item.hindiName?.trim().length).toBeGreaterThan(0);
      expect(item.kannadaName?.trim().length).toBeGreaterThan(0);
      expect(item.sourceUrl).toMatch(/^https:\/\//);
      expect(item.sourceAttribution?.trim().length).toBeGreaterThan(3);
    }
  });

  it('classifies Indian fruits, vegetables, spices, ornamentals, trees, and succulents without substring traps', () => {
    const findByScientific = (binomial: string) =>
      PLANTS_CATALOG_SEED.find(
        (p) => normalizeScientificBinomial(p.scientificName) === binomial.toLowerCase(),
      );

    const expectations: Array<[string, ReturnType<typeof inferPlantTypeCategory>]> = [
      ['momordica charantia', 'vegetables'],
      ['phyllanthus emblica', 'fruits'],
      ['zingiber officinale', 'herbs'],
      ['curcuma amada', 'herbs'],
      ['nyctanthes arbor-tristis', 'flowers'],
      ['tagetes erecta', 'flowers'],
      ['ficus religiosa', 'indoor_foliage'],
      ['cissus quadrangularis', 'succulents_cacti'],
    ];

    for (const [scientific, expectedCategory] of expectations) {
      const plant = findByScientific(scientific);
      expect(plant, `Missing expected plant ${scientific}`).toBeDefined();
      expect(inferPlantTypeCategory(plant!)).toBe(expectedCategory);
    }
  });

  it('parses BSI HTML tables, parses IMPPAT TSV rows, and deduplicates/rejects safely', () => {
    const bsiSample = `
      <table>
        <tr><th>#</th><th>Botanical Name</th><th>Family</th><th>Common Name</th></tr>
        <tr><td>1</td><td><i>Withania somnifera</i> (L.) Dunal</td><td>Solanaceae</td><td>Ashwagandha</td></tr>
        <tr><td>2</td><td>InvalidRowOnlyOneWord</td><td>Fabaceae</td><td>Broken</td></tr>
      </table>
    `;
    const bsi = parseBsiTableHtml(bsiSample);
    expect(bsi.rows).toHaveLength(1);
    expect(bsi.rows[0].binomial).toBe('withania somnifera');
    expect(bsi.invalidCount).toBe(1);

    const imppatSample = [
      'ID\tSci\tSyns\tCol3\tFamily\tCol5\tCommon\tCol7\tSystems',
      'IMP1\tBacopa monnieri (L.) Wettst.\tHerpestis monniera | Bramia monnieri\t-\tPlantaginaceae\t-\tBrahmi\t-\tAyurveda',
      'IMP2\tBadEntry\t\t-\t-\t-\t-\t-\t-',
    ].join('\n');
    const imppat = parseImppatTsv(imppatSample);
    expect(imppat.rows).toHaveLength(1);
    expect(imppat.rows[0].binomial).toBe('bacopa monnieri');
    expect(imppat.rows[0].synonyms).toContain('herpestis monniera');
    expect(imppat.invalidCount).toBe(1);

    const makeCandidate = (overrides: Partial<IndianCandidateRecord>): IndianCandidateRecord => ({
      commonName: 'Test Indian Plant',
      scientificName: 'Solanum trilobatum',
      hindiName: 'कंटकारी',
      kannadaName: 'ಅಂಬುಗುಳ್ಳ',
      regionalNames: 'Thoothuvalai (Tamil)',
      nativeRegion: 'Peninsular India',
      growthHabit: 'Climbing shrub',
      floweringFruitingSeason: 'Year-round',
      commonPestsDiseases: 'Aphids',
      propagationMethod: 'Seeds and stem cuttings',
      family: 'Solanaceae',
      category: 'Herb & Edible',
      indianGroup: 'medicinal_aromatic',
      lightNeeds: 'bright_direct',
      waterFrequencyDays: 3,
      humidity: '50-65%',
      temperatureRange: '20-35°C',
      fertilizingIntervalDays: 30,
      pruningIntervalDays: 45,
      toxicityToPets: 'Mildly toxic',
      petSafe: false,
      difficulty: 'easy',
      indoorOutdoor: 'outdoor',
      careSummary: 'Resilient native medicinal herb needing bright sun and well-drained soil.',
      sourceUrl: 'https://bsi.gov.in/page/en/medicinal-plant-database',
      sourceAttribution: 'BSI & GBIF Backbone',
      ...overrides,
    });

    const baselineSample = BASELINE_CATALOG_SEEDS.slice(0, 5);
    const tulsiBaseline = BASELINE_CATALOG_SEEDS.find(
      (b) => normalizeScientificBinomial(b.scientificName) === 'ocimum tenuiflorum',
    );
    expect(tulsiBaseline).toBeDefined();

    const result = deduplicateAndValidateIndianRecords({
      baselineItems: [...baselineSample, tulsiBaseline!],
      candidates: [
        makeCandidate({
          commonName: 'Holy Basil Synonym',
          scientificName: 'Ocimum sanctum',
        }),
        makeCandidate({
          commonName: 'Missing Care Plant',
          scientificName: 'Alpinia galanga',
          careSummary: '',
        }),
        makeCandidate({
          commonName: 'Unverified Taxon',
          scientificName: 'Bogus nonexistentus',
        }),
        makeCandidate({
          commonName: 'No Photo Species',
          scientificName: 'Wrightia tinctoria',
        }),
        makeCandidate({
          commonName: 'Thoothuvalai',
          scientificName: 'Solanum trilobatum',
        }),
      ],
      bsiRows: bsi.rows,
      imppatRows: imppat.rows,
      gbifMap: new Map([
        ['ocimum sanctum', { usageKey: 2927080, acceptedUsageKey: 2927079, acceptedCanonicalName: 'Ocimum tenuiflorum', matchType: 'SYNONYM', synonyms: [] }],
        ['bogus nonexistentus', { matchType: 'NONE', synonyms: [] }],
        ['wrightia tinctoria', { usageKey: 3169676, acceptedUsageKey: 3169676, acceptedCanonicalName: 'Wrightia tinctoria', matchType: 'EXACT', synonyms: [] }],
        ['solanum trilobatum', { usageKey: 2928991, acceptedUsageKey: 2928991, acceptedCanonicalName: 'Solanum trilobatum', matchType: 'EXACT', synonyms: [] }],
      ]),
      verifiedImageSet: new Set(['ocimum sanctum', 'bogus nonexistentus', 'solanum trilobatum']),
    });

    expect(result.acceptedItems.map((c) => c.commonName)).toEqual(['Thoothuvalai']);
    expect(result.duplicatesSkipped).toBe(1);
    expect(result.rejectionBreakdown.insufficientCareData).toBe(2); // 1 candidate + 1 BSI raw row
    expect(result.rejectionBreakdown.taxonomicValidationFailed).toBe(1);
    expect(result.rejectionBreakdown.missingOpenImage).toBe(1);
    expect(result.rejectionBreakdown.ncNdBulkExcluded).toBe(1); // 1 IMPPAT raw row
    expect(result.rejectedTotal).toBe(5);
  });

  it('generates additive, idempotent SQL migration with strict RLS and all 430 catalog IDs', () => {
    const sqlPath = path.resolve(process.cwd(), 'docs/PLANT_CATALOG_EXPANSION.sql');
    expect(fs.existsSync(sqlPath)).toBe(true);
    const sql = fs.readFileSync(sqlPath, 'utf8');

    expect(sql).toContain('alter table if exists public.plant_catalog');
    expect(sql).toContain('add column if not exists hindi_name text');
    expect(sql).toContain('add column if not exists kannada_name text');
    expect(sql).toContain('create index if not exists idx_plant_catalog_hindi_name');
    expect(sql).toContain('alter table public.plant_catalog enable row level security;');
    expect(sql).toContain('revoke all on table public.plant_catalog from public, anon;');
    expect(sql).toContain('create policy "beta_plant_catalog_read_authenticated"');
    expect(sql).toContain('on conflict (id) do nothing;');

    for (const item of INDIAN_EXPANDED_PLANT_RECORDS) {
      expect(sql).toContain(`'${item.id}'`);
    }
  });
});
