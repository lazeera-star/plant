import { describe, expect, it } from 'vitest';
import {
  getRoomFilterCounts,
  matchesRoomFilters,
  toggleRoomFilterSelection,
} from '../src/lib/careGamification';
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

describe('Plants Collection Multi-Select Room Filter Chips & Counts', () => {
  it('toggles multiple room selections and resets cleanly via all or last deselection', () => {
    let selected = toggleRoomFilterSelection([], 'balcony');
    expect(selected).toEqual(['balcony']);

    selected = toggleRoomFilterSelection(selected, 'kitchen');
    expect(selected).toEqual(['balcony', 'kitchen']);

    selected = toggleRoomFilterSelection(selected, 'balcony');
    expect(selected).toEqual(['kitchen']);

    selected = toggleRoomFilterSelection(selected, 'kitchen');
    expect(selected).toEqual([]);

    selected = toggleRoomFilterSelection(['balcony', 'bedroom'], 'all');
    expect(selected).toEqual([]);
  });

  it('matches plants belonging to any selected room and all plants when none are selected', () => {
    expect(matchesRoomFilters('Balcony', [])).toBe(true);
    expect(matchesRoomFilters('Balcony', ['balcony', 'kitchen'])).toBe(true);
    expect(matchesRoomFilters('Kitchen Sill', ['balcony', 'kitchen'])).toBe(true);
    expect(matchesRoomFilters('Bedroom', ['balcony', 'kitchen'])).toBe(false);
  });

  it('computes accurate count badges for all rooms and each room chip', () => {
    const counts = getRoomFilterCounts([
      { confirmedLocation: 'East Balcony' },
      { confirmedLocation: 'Terrace Garden' },
      { confirmedLocation: 'Living Room Window' },
      { confirmedLocation: 'Kitchen Sill' },
      { confirmedLocation: 'Bedroom' },
    ]);

    expect(counts.all).toBe(5);
    expect(counts.balcony).toBe(2);
    expect(counts.living_room).toBe(1);
    expect(counts.kitchen).toBe(1);
    expect(counts.bedroom).toBe(1);
    expect(counts.bathroom).toBe(0);
    expect(counts.hallway).toBe(0);
  });
});
