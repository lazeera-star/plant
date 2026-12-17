import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { I18nextProvider } from 'react-i18next';
import { describe, expect, it } from 'vitest';
import {
  PlantHistoryFrequencyChart,
  buildPlantHistoryFrequencySeries,
} from '../src/components/PlantHistoryFrequencyChart.tsx';
import { PlantProfileView } from '../src/components/PlantProfileView.tsx';
import i18n from '../src/i18n/index.ts';
import type {
  Plant,
  PlantCareProfile,
  PlantHealthEntry,
  PlantScanRecord,
  TaskHistoryEntry,
} from '../src/types.ts';

const basePlant: Plant = {
  id: 'pl-chart-1',
  ownerId: 'u-1',
  commonName: 'Monstera Deliciosa',
  scientificName: 'Monstera deliciosa',
  confirmedLocation: 'Living Room Window',
  indoorOutdoor: 'indoor',
  growthStage: 'mature',
  lastWateredDate: '2026-12-16',
  createdAt: '2026-10-01T08:00:00Z',
};

const baseProfile: PlantCareProfile = {
  ownerId: 'u-1',
  plantId: 'pl-chart-1',
  wateringIntervalDays: 5,
  sunlight: 'Bright indirect sunlight',
  fertilizingIntervalDays: 30,
  pruningIntervalDays: 45,
  pestInspectionDays: 14,
};

describe('PlantHistoryFrequencyChart & buildPlantHistoryFrequencySeries', () => {
  it('aggregates watering logs, deduplicates lastWateredDate, and separates active vs resolved health events', () => {
    const careLogs: TaskHistoryEntry[] = [
      {
        id: 'log-1',
        ownerId: 'u-1',
        plantId: 'pl-chart-1',
        taskId: 't-1',
        taskType: 'watering',
        outcome: 'completed',
        completedAt: '2026-12-06',
        notes: 'Morning soak',
      },
      {
        id: 'log-2',
        ownerId: 'u-1',
        plantId: 'pl-chart-1',
        taskId: 't-2',
        taskType: 'watering',
        outcome: 'completed',
        completedAt: '2026-12-11',
      },
      // Same date as plant.lastWateredDate -> must NOT double count
      {
        id: 'log-3',
        ownerId: 'u-1',
        plantId: 'pl-chart-1',
        taskId: 't-3',
        taskType: 'watering',
        outcome: 'completed',
        completedAt: '2026-12-16',
      },
      // Skipped watering & non-watering tasks should be excluded from watering count
      {
        id: 'log-4',
        ownerId: 'u-1',
        plantId: 'pl-chart-1',
        taskId: 't-4',
        taskType: 'watering',
        outcome: 'skipped',
        completedAt: '2026-12-14',
      },
      {
        id: 'log-5',
        ownerId: 'u-1',
        plantId: 'pl-chart-1',
        taskId: 't-5',
        taskType: 'fertilizing',
        outcome: 'completed',
        completedAt: '2026-12-12',
      },
      // Another plant -> excluded
      {
        id: 'log-other',
        ownerId: 'u-1',
        plantId: 'pl-other',
        taskId: 't-6',
        taskType: 'watering',
        outcome: 'completed',
        completedAt: '2026-12-15',
      },
    ];

    const healthEntries: PlantHealthEntry[] = [
      {
        id: 'h-1',
        ownerId: 'u-1',
        plantId: 'pl-chart-1',
        eventDate: '2026-12-08',
        issueType: 'wilting',
        severity: 'moderate',
        description: 'Lower leaves drooping before watering',
        resolved: false,
      },
      {
        id: 'h-2',
        ownerId: 'u-1',
        plantId: 'pl-chart-1',
        eventDate: '2026-12-13',
        issueType: 'recovery_progress',
        severity: 'low',
        description: 'Stems perked back up',
        resolved: true,
      },
      {
        id: 'h-other',
        ownerId: 'u-1',
        plantId: 'pl-other',
        eventDate: '2026-12-14',
        issueType: 'pest_infestation',
        severity: 'high',
        description: 'Other plant spider mites',
        resolved: false,
      },
    ];

    const plantScans: PlantScanRecord[] = [
      // Diagnose scan on a fresh date -> counted as resolved/healthy check
      {
        id: 's-1',
        ownerId: 'u-1',
        mode: 'diagnose',
        plantId: 'pl-chart-1',
        identified: true,
        commonName: 'Monstera Deliciosa',
        scientificName: 'Monstera deliciosa',
        category: 'healthy',
        likelyIssue: 'Healthy',
        confidence: 0.94,
        treatmentApplied: false,
        reportedWrong: false,
        explanation: 'Leaves look vibrant and firm.',
        createdAt: '2026-12-15T10:00:00Z',
      },
      // Identify scan should not count as a health event
      {
        id: 's-2',
        ownerId: 'u-1',
        mode: 'identify',
        plantId: 'pl-chart-1',
        identified: true,
        commonName: 'Monstera Deliciosa',
        scientificName: 'Monstera deliciosa',
        confidence: 0.95,
        treatmentApplied: false,
        reportedWrong: false,
        explanation: 'Identified species.',
        createdAt: '2026-12-09T10:00:00Z',
      },
    ];

    const series14 = buildPlantHistoryFrequencySeries({
      plant: basePlant,
      profile: baseProfile,
      careLogs,
      healthEntries,
      plantScans,
      rangeDays: 14,
      todayStr: '2026-12-17',
      language: 'en',
    });

    expect(series14.buckets).toHaveLength(14);
    expect(series14.totalWaterings).toBe(3);
    expect(series14.activeIssuesInRange).toBe(1);
    expect(series14.resolvedEventsInRange).toBe(2);
    expect(series14.totalHealthEvents).toBe(3);
    expect(series14.avgWateringIntervalDays).toBe(5);
    expect(series14.targetWateringIntervalDays).toBe(5);
    expect(series14.hasAnyEvents).toBe(true);

    const series90 = buildPlantHistoryFrequencySeries({
      plant: basePlant,
      profile: baseProfile,
      careLogs,
      healthEntries,
      plantScans,
      rangeDays: 90,
      todayStr: '2026-12-17',
      language: 'en',
    });
    expect(series90.buckets).toHaveLength(13);
    expect(series90.totalWaterings).toBe(3);
  });

  it('adds plant.lastWateredDate fallback when no watering careLog matches and handles empty history', () => {
    const fallbackSeries = buildPlantHistoryFrequencySeries({
      plant: { ...basePlant, lastWateredDate: '2026-12-14' },
      profile: baseProfile,
      careLogs: [],
      healthEntries: [],
      plantScans: [],
      rangeDays: 30,
      todayStr: '2026-12-17',
      language: 'en',
    });

    expect(fallbackSeries.buckets).toHaveLength(10);
    expect(fallbackSeries.totalWaterings).toBe(1);
    expect(fallbackSeries.avgWateringIntervalDays).toBeNull();
    expect(fallbackSeries.hasAnyEvents).toBe(true);

    const emptySeries = buildPlantHistoryFrequencySeries({
      plant: { ...basePlant, lastWateredDate: undefined, lastWateredAt: undefined },
      profile: baseProfile,
      careLogs: [],
      healthEntries: [],
      plantScans: [],
      rangeDays: 30,
      todayStr: '2026-12-17',
      language: 'en',
    });

    expect(emptySeries.totalWaterings).toBe(0);
    expect(emptySeries.totalHealthEvents).toBe(0);
    expect(emptySeries.hasAnyEvents).toBe(false);
    expect(emptySeries.avgWateringIntervalDays).toBeNull();
  });

  it('renders Recharts chart markup cleanly in EN and Hindi inside PlantProfileView without altering tabs', async () => {
    const logs: TaskHistoryEntry[] = [
      {
        id: 'log-render-1',
        ownerId: 'u-1',
        plantId: basePlant.id,
        taskId: 't-1',
        taskType: 'watering',
        outcome: 'completed',
        completedAt: '2026-12-12',
      },
      {
        id: 'log-render-2',
        ownerId: 'u-1',
        plantId: basePlant.id,
        taskId: 't-2',
        taskType: 'watering',
        outcome: 'completed',
        completedAt: '2026-12-16',
      },
    ];
    const health: PlantHealthEntry[] = [
      {
        id: 'h-render-1',
        ownerId: 'u-1',
        plantId: basePlant.id,
        eventDate: '2026-12-14',
        issueType: 'disease',
        severity: 'low',
        description: 'Minor spot treated',
        resolved: true,
      },
    ];

    const chartHtmlEn = renderToStaticMarkup(
      React.createElement(PlantHistoryFrequencyChart, {
        plant: basePlant,
        profile: baseProfile,
        careLogs: logs,
        healthEntries: health,
        todayStr: '2026-12-17',
        language: 'en',
      }),
    );
    expect(chartHtmlEn).toContain('data-testid="plant-history-frequency-chart"');
    expect(chartHtmlEn).toContain('Watering &amp; Health Frequency');
    expect(chartHtmlEn).toContain('recharts-responsive-container');

    const prevLang = i18n.language;
    await i18n.changeLanguage('hi');
    try {
      const profileHtmlHi = renderToStaticMarkup(
        React.createElement(
          I18nextProvider,
          { i18n },
          React.createElement(PlantProfileView, {
            plant: basePlant,
            profile: baseProfile,
            tasks: [],
            healthEntries: health,
            careLogs: logs,
            todayStr: '2026-12-17',
            language: 'hi',
            onBack: () => {},
            onUpdateProfile: async () => {},
            onRefreshResearch: async () => {},
            onDeletePlant: async () => {},
            onAddHealthEntry: async () => {},
            onToggleHealthResolved: async () => {},
            onDeleteHealthEntry: async () => {},
            onCompleteTask: async () => {},
          }),
        ),
      );

      expect(profileHtmlHi).toContain('data-testid="plant-history-frequency-chart"');
      expect(profileHtmlHi).toContain('पानी और स्वास्थ्य आवृत्ति');
      expect(profileHtmlHi.match(/role="tab"/g)?.length).toBe(6);
    } finally {
      await i18n.changeLanguage(prevLang);
    }
  });
});
