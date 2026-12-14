import { describe, expect, it } from 'vitest';
import {
  classifyPlantMoistureTier,
  classifyPlantSoilCategory,
  matchesSoilOrMoistureFilter,
} from '../src/lib/plantCollectionFilters';

describe('Plants Collection Soil Type & Moisture Requirement Filter', () => {
  const aloe = { plantCategory: 'Succulent & Cactus' };
  const aloeProfile = {
    soilType: 'Fast-draining gritty cactus & perlite mix',
    wateringIntervalDays: 14,
    wateringSummary: 'Water deeply only after soil is bone dry.',
  };

  const monstera = { plantCategory: 'Aroid & Tropical' };
  const monsteraProfile = {
    soilType: 'Chunky bark, perlite & aerated peat-free aroid mix',
    wateringIntervalDays: 7,
    wateringSummary: 'Let top 3 cm dry before watering.',
  };

  const tulsi = { plantCategory: 'Herb & Edible' };
  const tulsiProfile = {
    soilType: 'Rich loamy organic potting mix with compost',
    wateringIntervalDays: 2,
    soilMoisturePreference: 'Keep evenly moist in warm weather',
  };

  it('classifies moisture requirements accurately from preferences and intervals', () => {
    expect(classifyPlantMoistureTier(aloe, aloeProfile)).toBe('low');
    expect(classifyPlantMoistureTier(monstera, monsteraProfile)).toBe('moderate');
    expect(classifyPlantMoistureTier(tulsi, tulsiProfile)).toBe('high');
  });

  it('classifies soil types from care profiles with category fallback', () => {
    expect(classifyPlantSoilCategory(aloe, aloeProfile)).toBe('gritty');
    expect(classifyPlantSoilCategory(monstera, monsteraProfile)).toBe('chunky');
    expect(classifyPlantSoilCategory(tulsi, tulsiProfile)).toBe('loamy');
    expect(classifyPlantSoilCategory({ plantCategory: 'Flowering & Garden' }, undefined)).toBe(
      'well_draining',
    );
  });

  it('matches plants against soil and moisture filter selections', () => {
    expect(matchesSoilOrMoistureFilter(aloe, aloeProfile, null, 'all')).toBe(true);
    expect(matchesSoilOrMoistureFilter(aloe, aloeProfile, null, 'moisture:low')).toBe(true);
    expect(matchesSoilOrMoistureFilter(aloe, aloeProfile, null, 'moisture:high')).toBe(false);
    expect(matchesSoilOrMoistureFilter(aloe, aloeProfile, null, 'soil:gritty')).toBe(true);
    expect(matchesSoilOrMoistureFilter(monstera, monsteraProfile, null, 'soil:chunky')).toBe(true);
    expect(matchesSoilOrMoistureFilter(tulsi, tulsiProfile, null, 'soil:loamy')).toBe(true);
    expect(matchesSoilOrMoistureFilter(tulsi, tulsiProfile, null, 'moisture:high')).toBe(true);
  });
});
