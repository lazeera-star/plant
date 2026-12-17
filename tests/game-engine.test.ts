import { describe, expect, it } from 'vitest';
import {
  awardGameAction,
  computeCoinsBalance,
  computePlantHappiness,
  computeTotalXpFromState,
  INITIAL_GAME_PROGRESS_STATE,
  revertGameAction,
  XP_BY_ACTION,
} from '../src/lib/gameEngine.ts';
import type {
  Plant,
  PlantCareProfile,
  PlantHealthEntry,
  PlantScanRecord,
  TaskHistoryEntry,
  WeatherCacheEntry,
} from '../src/types.ts';

const basePlant: Plant = {
  id: 'plant-monstera',
  ownerId: 'user-1',
  commonName: 'Monstera Deliciosa',
  scientificName: 'Monstera deliciosa',
  confirmedLocation: 'Living Room Window',
  indoorOutdoor: 'indoor',
  growthStage: 'mature',
};

const baseProfile: PlantCareProfile = {
  ownerId: 'user-1',
  plantId: 'plant-monstera',
  wateringIntervalDays: 7,
  sunlight: 'Bright indirect light',
  fertilizingIntervalDays: 30,
  pruningIntervalDays: 60,
  pestInspectionDays: 14,
};

describe('Positive-Only Gamification Integrity', () => {
  it('Undo reverses XP, coins, and daily goal stamp granted by a completion', () => {
    const today = '2026-05-10';
    const now = new Date(2026, 4, 10, 9, 0, 0);

    const { nextState, receipt } = awardGameAction(INITIAL_GAME_PROGRESS_STATE, {
      actionType: 'watering',
      plantId: 'plant-monstera',
      scheduledDate: today,
      scheduledTimeHHMM: '08:00',
      todayYYYYMMDD: today,
      now,
      completesDailyGoal: true,
    });

    expect(receipt.eligible).toBe(true);
    expect(receipt.xpAwarded).toBe(XP_BY_ACTION.watering);
    expect(computeTotalXpFromState(nextState)).toBe(XP_BY_ACTION.watering);
    expect(computeCoinsBalance(nextState)).toBe(receipt.coinsAwarded);
    expect(nextState.goalMetDates).toContain(today);

    const reverted = revertGameAction(nextState, receipt);
    expect(computeTotalXpFromState(reverted)).toBe(0);
    expect(computeCoinsBalance(reverted)).toBe(0);
    expect(reverted.goalMetDates).not.toContain(today);
    expect(reverted.events).toHaveLength(0);
  });

  it('future-dated tasks give no XP or coins', () => {
    const today = '2026-05-10';
    const tomorrow = '2026-05-11';
    const now = new Date(2026, 4, 10, 10, 0, 0);

    const { nextState, receipt } = awardGameAction(INITIAL_GAME_PROGRESS_STATE, {
      actionType: 'fertilizing',
      plantId: 'plant-tulsi',
      scheduledDate: tomorrow,
      scheduledTimeHHMM: '08:00',
      todayYYYYMMDD: today,
      now,
      completesDailyGoal: true,
    });

    expect(receipt.eligible).toBe(false);
    expect(receipt.reason).toBe('too_early');
    expect(receipt.xpAwarded).toBe(0);
    expect(receipt.coinsAwarded).toBe(0);
    expect(computeTotalXpFromState(nextState)).toBe(0);
    expect(computeCoinsBalance(nextState)).toBe(0);
    expect(nextState.goalMetDates).toHaveLength(0);
    expect(nextState).toBe(INITIAL_GAME_PROGRESS_STATE);
  });
});

describe('Dynamic Plant Health & Condition Status', () => {
  it('returns unassessed (Needs check) instead of Thriving for a newly added plant without logs or scans', () => {
    const status = computePlantHappiness({
      plant: basePlant,
      careLogs: [],
      healthEntries: [],
      plantScans: [],
      careProfile: baseProfile,
      nextDueDate: '2026-12-20',
      todayStr: '2026-12-13',
    });

    expect(status.assessed).toBe(false);
    expect(status.score).toBeNull();
    expect(status.tier).toBe('unassessed');
    expect(status.labelEn).toBe('Needs check');
    expect(status.labelHi).toBe('जांच बाकी');
  });

  it('keeps identify-only scans unassessed until a diagnose scan, health log, or care action is recorded', () => {
    const identifyScan: PlantScanRecord = {
      id: 'scan-id-1',
      ownerId: 'user-1',
      plantId: basePlant.id,
      mode: 'identify',
      identified: true,
      commonName: basePlant.commonName,
      scientificName: basePlant.scientificName,
      treatmentApplied: false,
      reportedWrong: false,
      explanation: 'Identified Monstera leaf',
      createdAt: '2026-12-13T08:00:00Z',
      confidence: 0.94,
    };

    const status = computePlantHappiness({
      plant: basePlant,
      careLogs: [],
      healthEntries: [],
      plantScans: [identifyScan],
      careProfile: baseProfile,
      nextDueDate: '2026-12-20',
      todayStr: '2026-12-13',
    });

    expect(status.assessed).toBe(false);
    expect(status.tier).toBe('unassessed');
    expect(status.score).toBeNull();
  });

  it('transitions from Steady to Thriving only with real care completions, healthy checks, and good placement', () => {
    const singleWaterLog: TaskHistoryEntry[] = [
      {
        id: 'log-1',
        ownerId: 'user-1',
        plantId: basePlant.id,
        taskId: 'task-1',
        taskType: 'watering',
        outcome: 'completed',
        completedAt: '2026-12-12T08:00:00Z',
      },
    ];

    const afterOneCare = computePlantHappiness({
      plant: { ...basePlant, lastWateredDate: '2026-12-12' },
      careLogs: singleWaterLog,
      healthEntries: [],
      plantScans: [],
      careProfile: baseProfile,
      nextDueDate: '2026-12-19',
      todayStr: '2026-12-13',
    });

    expect(afterOneCare.assessed).toBe(true);
    expect(afterOneCare.tier).toBe('happy');
    expect(afterOneCare.score).toBeLessThanOrEqual(80);

    const healthyScan: PlantScanRecord = {
      id: 'scan-diag-ok',
      ownerId: 'user-1',
      plantId: basePlant.id,
      mode: 'diagnose',
      identified: true,
      commonName: basePlant.commonName,
      scientificName: basePlant.scientificName,
      category: 'healthy',
      likelyIssue: 'Healthy foliage',
      treatmentApplied: false,
      reportedWrong: false,
      explanation: 'Leaves appear evenly green and hydrated.',
      createdAt: '2026-12-13T09:00:00Z',
      confidence: 0.91,
    };

    const twoWaterLogs: TaskHistoryEntry[] = [
      ...singleWaterLog,
      {
        id: 'log-2',
        ownerId: 'user-1',
        plantId: basePlant.id,
        taskId: 'task-2',
        taskType: 'watering',
        outcome: 'completed',
        completedAt: '2026-12-05T08:00:00Z',
      },
    ];

    const mildWeather: WeatherCacheEntry = {
      ownerId: 'user-1',
      locationLabel: 'New Delhi',
      latitude: 28.6,
      longitude: 77.2,
      timezone: 'Asia/Kolkata',
      currentTempC: 24,
      currentHumidity: 55,
      currentPrecipitationMm: 0,
      currentPrecipitationChance: 10,
      currentUvIndex: 5,
      currentWeatherCode: 0,
      currentCondition: 'Clear',
      daily: [],
      fetchedAt: '2026-12-13T08:00:00Z',
      expiresAt: '2026-12-13T14:00:00Z',
    };

    const thriving = computePlantHappiness({
      plant: { ...basePlant, lastWateredDate: '2026-12-12' },
      careLogs: twoWaterLogs,
      healthEntries: [],
      plantScans: [healthyScan],
      careProfile: baseProfile,
      weatherCache: mildWeather,
      nextDueDate: '2026-12-19',
      todayStr: '2026-12-13',
    });

    expect(thriving.assessed).toBe(true);
    expect(thriving.tier).toBe('thriving');
    expect(thriving.score).toBeGreaterThanOrEqual(85);
  });

  it('drops to needs_attention or needs_boost for unresolved health issues, untreated disease scans, overdue watering, light mismatch, or outdoor heat stress', () => {
    const severeIssue: PlantHealthEntry = {
      id: 'h-1',
      ownerId: 'user-1',
      plantId: basePlant.id,
      eventDate: '2026-12-12',
      issueType: 'pest_infestation',
      severity: 'high',
      description: 'Spider mites under leaves',
      resolved: false,
    };

    const withHealthIssue = computePlantHappiness({
      plant: { ...basePlant, lastWateredDate: '2026-12-12' },
      careLogs: [],
      healthEntries: [severeIssue],
      plantScans: [],
      careProfile: baseProfile,
      nextDueDate: '2026-12-19',
      todayStr: '2026-12-13',
    });
    expect(withHealthIssue.assessed).toBe(true);
    expect(withHealthIssue.tier).toBe('needs_attention');
    expect(withHealthIssue.score!).toBeLessThanOrEqual(46);

    const overdueStatus = computePlantHappiness({
      plant: basePlant,
      careLogs: [],
      healthEntries: [],
      plantScans: [],
      careProfile: baseProfile,
      nextDueDate: '2026-12-09',
      todayStr: '2026-12-13',
    });
    expect(overdueStatus.assessed).toBe(true);
    expect(overdueStatus.tier).toBe('needs_attention');
    expect(overdueStatus.messageEn).toContain('4d overdue');

    const mismatchStatus = computePlantHappiness({
      plant: {
        ...basePlant,
        confirmedLocation: 'Hallway / Low-Light Corner',
        indoorOutdoor: 'outdoor',
      },
      careLogs: [],
      healthEntries: [],
      plantScans: [],
      careProfile: { ...baseProfile, sunlight: 'Full direct sunlight' },
      nextDueDate: '2026-12-19',
      todayStr: '2026-12-13',
    });
    expect(mismatchStatus.assessed).toBe(true);
    expect(mismatchStatus.tier).toBe('needs_attention');
    expect(mismatchStatus.score!).toBeLessThanOrEqual(66);
    expect(mismatchStatus.messageEn).toContain('Spot light mismatch');

    const extremeHeatWeather: WeatherCacheEntry = {
      ownerId: 'user-1',
      locationLabel: 'Jaipur',
      latitude: 26.9,
      longitude: 75.8,
      timezone: 'Asia/Kolkata',
      currentTempC: 41,
      currentHumidity: 25,
      currentPrecipitationMm: 0,
      currentPrecipitationChance: 0,
      currentUvIndex: 9,
      currentWeatherCode: 0,
      currentCondition: 'Hot',
      daily: [],
      fetchedAt: '2026-12-13T12:00:00Z',
      expiresAt: '2026-12-13T18:00:00Z',
    };
    const heatStressStatus = computePlantHappiness({
      plant: {
        ...basePlant,
        confirmedLocation: 'Balcony',
        indoorOutdoor: 'outdoor',
        lastWateredDate: '2026-12-10',
      },
      careLogs: [],
      healthEntries: [],
      plantScans: [],
      careProfile: { ...baseProfile, sunlight: 'Full direct sunlight' },
      weatherCache: extremeHeatWeather,
      nextDueDate: '2026-12-16',
      todayStr: '2026-12-13',
    });
    expect(heatStressStatus.assessed).toBe(true);
    expect(heatStressStatus.tier).toBe('needs_boost');
    expect(heatStressStatus.messageEn).toContain('41°C');
  });
});

