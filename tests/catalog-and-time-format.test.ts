import { describe, expect, it } from 'vitest';
import { PLANTS_CATALOG_SEED } from '../src/data/plantsCatalogSeed.ts';
import {
  getDisplayCommonName,
  getScientificDetailsExplanation,
} from '../src/lib/botanicalPlainLanguage.ts';
import {
  getCardTailoredCareTip,
  getPlantTypeCareTips,
  getPlantTypeCategoryLabel,
  inferPlantTypeCategory,
  matchesPlantTypeCategory,
  PLANT_TYPE_CATEGORIES,
} from '../src/lib/catalogCategories.ts';
import {
  recalculatePendingTasksForRoutineChange,
  scheduleGardenHorizon,
} from '../src/lib/scheduler.ts';
import {
  formatDateTime12h,
  formatHourTickLabels12h,
  formatTime12h,
  formatTimeRange12h,
} from '../src/lib/timeFormat.ts';
import type { CareTask, Plant, PlantCareProfile, UserSchedule } from '../src/types.ts';

describe('12-Hour Clock (AM / PM) Formatting Everywhere', () => {
  it('formats 24h HH:MM strings into clear 12-hour AM/PM times', () => {
    expect(formatTime12h('00:00')).toBe('12:00 AM');
    expect(formatTime12h('07:30')).toBe('7:30 AM');
    expect(formatTime12h('12:00')).toBe('12:00 PM');
    expect(formatTime12h('13:05')).toBe('1:05 PM');
    expect(formatTime12h('22:30')).toBe('10:30 PM');
    expect(formatTime12h('24:00')).toBe('12:00 AM');
    expect(formatTime12h('6:15 pm')).toBe('6:15 PM');
    expect(formatTime12h('', 'hi')).toBe('7:30 AM');
  });

  it('formats time ranges and timeline axis ticks in 12-hour AM/PM', () => {
    expect(formatTimeRange12h('07:00', '22:00')).toBe('7:00 AM – 10:00 PM');
    expect(formatTimeRange12h('09:00', '17:30', 'hi')).toBe('9:00 AM – 5:30 PM');
    expect(formatHourTickLabels12h('en')).toEqual(['12 AM', '6 AM', '12 PM', '6 PM', '12 AM']);
    const dtStr = formatDateTime12h('2026-12-13T18:45:00');
    expect(dtStr).toMatch(/PM$/);
    expect(dtStr).not.toContain('18:');
  });

  it('keeps internal scheduler HH:MM intact while writing user-facing rescheduleReason in 12h AM/PM', () => {
    const schedule: UserSchedule = {
      ownerId: 'user-1',
      timezone: 'UTC',
      reminderMethod: 'in_app',
      commuteMinutes: 0,
      quietHoursEnabled: true,
      quietHoursStart: '22:00',
      quietHoursEnd: '06:30',
      unavailableDays: [],
      weekday: {
        wakeUpTime: '06:30',
        sleepTime: '22:30',
        workStartTime: '09:00',
        workEndTime: '17:30',
        lunchStartTime: '13:00',
        lunchEndTime: '13:45',
        preferredCareStart: '18:00',
        preferredCareEnd: '20:00',
        freePeriods: [
          { id: 'f1', slotType: 'free', startTime: '18:00', endTime: '20:30', label: 'Evening' },
        ],
        busyPeriods: [],
      },
      weekend: {
        wakeUpTime: '07:30',
        sleepTime: '23:00',
        workStartTime: '',
        workEndTime: '',
        lunchStartTime: '13:00',
        lunchEndTime: '14:00',
        preferredCareStart: '18:00',
        preferredCareEnd: '20:00',
        freePeriods: [
          { id: 'f2', slotType: 'free', startTime: '18:00', endTime: '20:30', label: 'Weekend evening' },
        ],
        busyPeriods: [],
      },
    };
    const plant: Plant = {
      id: 'p-1',
      ownerId: 'user-1',
      commonName: 'Money Plant',
      scientificName: 'Epipremnum aureum',
      confirmedLocation: 'Living Room',
      indoorOutdoor: 'indoor',
      growthStage: 'mature',
      lastWateredDate: '2026-12-06',
    };
    const profile: PlantCareProfile = {
      ownerId: 'user-1',
      plantId: 'p-1',
      wateringIntervalDays: 7,
      preferredWateringTime: '19:00',
      sunlight: 'Bright indirect light',
      fertilizingIntervalDays: 30,
      pruningIntervalDays: 60,
      pestInspectionDays: 14,
    };

    const scheduled = scheduleGardenHorizon({
      ownerId: 'user-1',
      plants: [plant],
      careProfiles: { 'p-1': profile },
      schedule,
      existingTasks: [],
      healthHistory: [],
      todayStr: '2026-12-13',
      horizonDays: 7,
    });
    expect(scheduled.tasks.length).toBeGreaterThan(0);
    expect(scheduled.tasks[0].recommendedTime).toMatch(/^\d{2}:\d{2}$/);

    const existingTask: CareTask = {
      id: 't-1',
      ownerId: 'user-1',
      plantId: 'p-1',
      plantName: 'Money Plant',
      roomLocation: 'Living Room',
      taskType: 'watering',
      status: 'pending',
      scheduledDate: '2026-12-14',
      recommendedTime: '10:00',
      estimatedMinutes: 10,
      instructions: 'Water evenly',
      priority: 'medium',
      needsExternalHelp: false,
    };

    const updates = recalculatePendingTasksForRoutineChange({
      pendingTasks: [existingTask],
      newSchedule: schedule,
      todayStr: '2026-12-13',
    });

    expect(updates.length).toBe(1);
    expect(updates[0].recommendedTime).toMatch(/^\d{2}:\d{2}$/);
    expect(updates[0].rescheduleReason).toContain('10:00 AM');
    expect(updates[0].rescheduleReason).toMatch(/\b(AM|PM)\b/);
  });
});

describe('Browse Catalog — Plant Type Categories & Tailored Tips', () => {
  it('contains all 7 plant-type categories with EN/HI labels and non-empty seed coverage', () => {
    expect(PLANT_TYPE_CATEGORIES.map((c) => c.id)).toEqual([
      'all',
      'fruits',
      'vegetables',
      'flowers',
      'indoor_foliage',
      'herbs',
      'succulents_cacti',
    ]);

    expect(PLANTS_CATALOG_SEED.length).toBeGreaterThanOrEqual(160);
    const ids = new Set(PLANTS_CATALOG_SEED.map((p) => p.id));
    expect(ids.size).toBe(PLANTS_CATALOG_SEED.length);

    for (const cat of PLANT_TYPE_CATEGORIES) {
      expect(getPlantTypeCategoryLabel(cat.id, 'en').length).toBeGreaterThan(0);
      expect(getPlantTypeCategoryLabel(cat.id, 'hi').length).toBeGreaterThan(0);

      const matched = PLANTS_CATALOG_SEED.filter((item) => matchesPlantTypeCategory(item, cat.id));
      expect(matched.length).toBeGreaterThan(0);

      const enTips = getPlantTypeCareTips(cat.id, 'en');
      const hiTips = getPlantTypeCareTips(cat.id, 'hi');
      expect(enTips.sunlightTip.length).toBeGreaterThan(10);
      expect(enTips.wateringTip.length).toBeGreaterThan(10);
      expect(enTips.harvestOrBloomTip.length).toBeGreaterThan(10);
      expect(hiTips.sunlightTip.length).toBeGreaterThan(10);
    }
  });

  it('infers plant types accurately and generates category-specific card tips', () => {
    const tomato = PLANTS_CATALOG_SEED.find((p) => p.commonName.toLowerCase().includes('tomato'));
    const mango = PLANTS_CATALOG_SEED.find((p) => p.commonName.toLowerCase().includes('mango'));
    const rose = PLANTS_CATALOG_SEED.find((p) => p.commonName.toLowerCase().includes('rose'));
    const basil = PLANTS_CATALOG_SEED.find((p) => p.commonName.toLowerCase().includes('tulsi'));

    expect(tomato && inferPlantTypeCategory(tomato)).toBe('vegetables');
    expect(mango && inferPlantTypeCategory(mango)).toBe('fruits');
    expect(rose && inferPlantTypeCategory(rose)).toBe('flowers');
    expect(basil && inferPlantTypeCategory(basil)).toBe('herbs');

    if (mango) {
      expect(getCardTailoredCareTip(mango, 'fruits', 'en')).toContain('6–8h sun');
      expect(getCardTailoredCareTip(mango, 'fruits', 'hi')).toContain('6–8 घंटे धूप');
    }
    if (tomato) {
      expect(getCardTailoredCareTip(tomato, 'vegetables', 'en')).toContain('5–7h sun');
    }
  });
});

describe('Simple Common Names First & Scientific Toggle Details', () => {
  it('normalizes Latin-first names into everyday common names in EN and HI', () => {
    expect(getDisplayCommonName('Monstera Deliciosa', 'Monstera deliciosa', 'en')).toBe(
      'Swiss Cheese Plant',
    );
    expect(getDisplayCommonName('Monstera Deliciosa', 'Monstera deliciosa', 'hi')).toBe(
      'मॉन्स्टेरा (स्विस चीज़ प्लांट)',
    );
    expect(getDisplayCommonName('Echeveria Elegans', 'Echeveria elegans', 'en')).toBe(
      'Mexican Snowball',
    );
    expect(getDisplayCommonName('Kalanchoe Blossfeldiana', 'Kalanchoe blossfeldiana', 'en')).toBe(
      'Flaming Katy',
    );
    expect(getDisplayCommonName('Money Plant (Epipremnum aureum)', 'Epipremnum aureum', 'en')).toBe(
      'Money Plant',
    );
    expect(getDisplayCommonName('Ficus Audrey', 'Ficus benghalensis', 'en')).toBe(
      'Banyan Indoor Fig',
    );
  });

  it('keeps scientific name, family, and beginner meaning inside getScientificDetailsExplanation', () => {
    const detailsEn = getScientificDetailsExplanation({
      commonName: 'Swiss Cheese Plant',
      scientificName: 'Monstera deliciosa',
      family: 'Araceae',
      language: 'en',
    });
    expect(detailsEn.hasKnownScientificName).toBe(true);
    expect(detailsEn.scientificName).toBe('Monstera deliciosa');
    expect(detailsEn.nameMeaning.length).toBeGreaterThan(15);

    const detailsHi = getScientificDetailsExplanation({
      commonName: 'तुलसी',
      scientificName: 'Ocimum tenuiflorum',
      family: 'Lamiaceae',
      language: 'hi',
    });
    expect(detailsHi.hasKnownScientificName).toBe(true);
    expect(detailsHi.scientificName).toBe('Ocimum tenuiflorum');
    expect(detailsHi.familyLabel.length).toBeGreaterThan(4);
  });
});
