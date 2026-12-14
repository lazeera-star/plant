import type { SupabasePlantRow } from './supabase';
import type { Plant, PlantCareProfile } from '../types';

export type SoilMoistureFilterValue =
  | 'all'
  | 'moisture:low'
  | 'moisture:moderate'
  | 'moisture:high'
  | 'soil:gritty'
  | 'soil:chunky'
  | 'soil:loamy'
  | 'soil:well_draining';

export interface SoilMoistureFilterOption {
  value: Exclude<SoilMoistureFilterValue, 'all'>;
  group: 'moisture' | 'soil';
  labelEn: string;
  labelHi: string;
}

export const SOIL_MOISTURE_FILTER_OPTIONS: readonly SoilMoistureFilterOption[] = [
  {
    value: 'moisture:high',
    group: 'moisture',
    labelEn: 'High moisture (evenly moist)',
    labelHi: 'अधिक नमी (हमेशा हल्की गीली)',
  },
  {
    value: 'moisture:moderate',
    group: 'moisture',
    labelEn: 'Moderate moisture',
    labelHi: 'मध्यम नमी',
  },
  {
    value: 'moisture:low',
    group: 'moisture',
    labelEn: 'Low moisture (dry-loving)',
    labelHi: 'कम नमी (सूखी मिट्टी पसंद)',
  },
  {
    value: 'soil:gritty',
    group: 'soil',
    labelEn: 'Gritty / Cactus & succulent mix',
    labelHi: 'रेतीली / कैक्टस व सक्यूलेंट मिक्स',
  },
  {
    value: 'soil:chunky',
    group: 'soil',
    labelEn: 'Chunky aroid / Bark mix',
    labelHi: 'चंकी एरॉइड / छाल मिक्स',
  },
  {
    value: 'soil:loamy',
    group: 'soil',
    labelEn: 'Rich loamy / Organic compost',
    labelHi: 'उपजाऊ दोमट / जैविक खाद मिक्स',
  },
  {
    value: 'soil:well_draining',
    group: 'soil',
    labelEn: 'Well-draining potting blend',
    labelHi: 'अच्छी जल-निकासी वाली पॉटिंग मिक्स',
  },
];

export type MoistureTier = 'low' | 'moderate' | 'high';
export type SoilCategory = 'gritty' | 'chunky' | 'loamy' | 'well_draining';

export function classifyPlantMoistureTier(
  plant: Pick<Plant, 'plantCategory'>,
  careProfile?: Partial<PlantCareProfile> | null,
  rawRow?: Pick<SupabasePlantRow, 'frequency_days'> | null,
): MoistureTier {
  const text = [
    careProfile?.soilMoisturePreference,
    careProfile?.wateringSummary,
    careProfile?.wateringAmount,
    plant.plantCategory,
  ]
    .filter(Boolean)
    .join(' ')
    .toLowerCase();

  const intervalDays =
    careProfile?.wateringIntervalDays ?? rawRow?.frequency_days ?? undefined;

  if (
    /(evenly moist|consistently moist|keep moist|never let dry|damp|high moisture|boggy|daily water)/i.test(
      text,
    )
  ) {
    return 'high';
  }
  if (
    /(bone dry|dry completely|dry thoroughly|completely dry|drought|sparingly|low moisture|succulent|cactus)/i.test(
      text,
    )
  ) {
    return 'low';
  }
  if (typeof intervalDays === 'number' && Number.isFinite(intervalDays)) {
    if (intervalDays <= 4) return 'high';
    if (intervalDays >= 10) return 'low';
    return 'moderate';
  }
  return 'moderate';
}

export function classifyPlantSoilCategory(
  plant: Pick<Plant, 'plantCategory'>,
  careProfile?: Partial<PlantCareProfile> | null,
): SoilCategory {
  const soilText = [careProfile?.soilType, careProfile?.drainage]
    .filter(Boolean)
    .join(' ')
    .toLowerCase();
  const categoryText = (plant.plantCategory || '').toLowerCase();

  if (/(gritty|cactus|succulent|sandy|pumice|coarse sand|fast[- ]?draining)/i.test(soilText)) {
    return 'gritty';
  }
  if (/(chunky|aroid|bark|orchid|aerated|coco chips|moss)/i.test(soilText)) {
    return 'chunky';
  }
  if (/(loam|compost|organic|rich|humus|peat|moisture[- ]?retentive)/i.test(soilText)) {
    return 'loamy';
  }
  if (/(well[- ]?draining|potting|garden|all[- ]?purpose|balanced)/i.test(soilText)) {
    return 'well_draining';
  }

  // Fallback to plant category when custom soil text isn't set yet
  if (/(succulent|cactus|arid)/.test(categoryText)) return 'gritty';
  if (/(aroid|tropical)/.test(categoryText)) return 'chunky';
  if (/(herb|edible|vegetable|fruit|fern)/.test(categoryText)) return 'loamy';
  return 'well_draining';
}

export function matchesSoilOrMoistureFilter(
  plant: Pick<Plant, 'plantCategory'>,
  careProfile: Partial<PlantCareProfile> | null | undefined,
  rawRow: Pick<SupabasePlantRow, 'frequency_days'> | null | undefined,
  filterValue: SoilMoistureFilterValue,
): boolean {
  if (filterValue === 'all') return true;

  if (filterValue.startsWith('moisture:')) {
    const target = filterValue.slice('moisture:'.length) as MoistureTier;
    return classifyPlantMoistureTier(plant, careProfile, rawRow) === target;
  }

  if (filterValue.startsWith('soil:')) {
    const target = filterValue.slice('soil:'.length) as SoilCategory;
    return classifyPlantSoilCategory(plant, careProfile) === target;
  }

  return true;
}
