import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { I18nextProvider } from 'react-i18next';
import { describe, expect, it, vi } from 'vitest';
import { AuthGate } from '../src/components/AuthGate.tsx';
import { CalendarView } from '../src/components/CalendarView.tsx';
import { DailyPlannerView } from '../src/components/DailyPlannerView.tsx';
import { DashboardView } from '../src/components/DashboardView.tsx';
import { EmergencyCaretakerPanel } from '../src/components/EmergencyCaretakerPanel.tsx';
import { IdentifyPlantView } from '../src/components/IdentifyPlantView.tsx';
import { PlantAssistantView } from '../src/components/PlantAssistantView.tsx';
import { PlantProfileView } from '../src/components/PlantProfileView.tsx';
import { PlantsCollectionView } from '../src/components/PlantsCollectionView.tsx';
import { SettingsSecurityView } from '../src/components/SettingsSecurityView.tsx';
import i18n from '../src/i18n/index.ts';
import type { Plant, PlantCareProfile, UserSchedule } from '../src/types.ts';

function readProjectFile(relPath: string): string {
  return fs.readFileSync(path.resolve(process.cwd(), relPath), 'utf8');
}

const samplePlant: Plant = {
  id: 'pl-1',
  ownerId: 'u-1',
  commonName: 'Monstera',
  scientificName: 'Monstera deliciosa',
  confirmedLocation: 'Living Room Window',
  indoorOutdoor: 'indoor',
  growthStage: 'mature',
  lastWateredDate: '2026-12-10',
};

const sampleProfile: PlantCareProfile = {
  ownerId: 'u-1',
  plantId: 'pl-1',
  wateringIntervalDays: 7,
  sunlight: 'Bright indirect light',
  fertilizingIntervalDays: 30,
  pruningIntervalDays: 60,
  pestInspectionDays: 14,
};

const sampleSchedule: UserSchedule = {
  ownerId: 'u-1',
  timezone: 'Asia/Kolkata',
  reminderMethod: 'in_app',
  unavailableDays: [],
  weekday: {
    wakeUpTime: '06:30',
    sleepTime: '22:30',
    workStartTime: '09:00',
    workEndTime: '17:00',
    lunchStartTime: '13:00',
    lunchEndTime: '14:00',
    preferredCareStart: '07:00',
    preferredCareEnd: '08:30',
    freePeriods: [],
    busyPeriods: [],
  },
  weekend: {
    wakeUpTime: '07:30',
    sleepTime: '23:00',
    workStartTime: '',
    workEndTime: '',
    lunchStartTime: '13:00',
    lunchEndTime: '14:00',
    preferredCareStart: '08:00',
    preferredCareEnd: '10:00',
    freePeriods: [],
    busyPeriods: [],
  },
};

describe('IdentifyPlantView and app-wide React hook / i18next context integrity', () => {
  it('renders IdentifyPlantView with real useTranslation() and I18nextProvider without invalid hook call errors', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      await i18n.changeLanguage('en');
      const enHtml = renderToStaticMarkup(
        React.createElement(
          I18nextProvider,
          { i18n },
          React.createElement(IdentifyPlantView, {
            language: 'en',
            plants: [samplePlant],
            schedule: sampleSchedule,
            plantScans: [],
            onAddIdentifiedPlant: async () => ({ plantId: 'pl-1', scanId: 'sc-1', scheduledTasks: [] }),
            onSaveScanRecord: async () => ({ scanId: 'sc-1' }),
            onApplyTreatmentPlan: async () => ({ addedTasksCount: 0, targetPlantName: 'Monstera' }),
            onReportWrongScan: async () => {},
            onSearchCatalog: async () => ({ item: {} as never, cached: true }),
            onDoneNavigate: () => {},
            onOpenPlanner: () => {},
          }),
        ),
      );
      expect(enHtml).toContain('Camera');

      await i18n.changeLanguage('hi');
      const hiHtml = renderToStaticMarkup(
        React.createElement(
          I18nextProvider,
          { i18n },
          React.createElement(IdentifyPlantView, {
            language: 'hi',
            plants: [samplePlant],
            schedule: sampleSchedule,
            plantScans: [],
            onAddIdentifiedPlant: async () => ({ plantId: 'pl-1', scanId: 'sc-1', scheduledTasks: [] }),
            onSaveScanRecord: async () => ({ scanId: 'sc-1' }),
            onApplyTreatmentPlan: async () => ({ addedTasksCount: 0, targetPlantName: 'Monstera' }),
            onReportWrongScan: async () => {},
            onSearchCatalog: async () => ({ item: {} as never, cached: true }),
            onDoneNavigate: () => {},
            onOpenPlanner: () => {},
          }),
        ),
      );
      expect(hiHtml.length).toBeGreaterThan(1000);
      expect(errorSpy).not.toHaveBeenCalled();
    } finally {
      await i18n.changeLanguage('en');
      errorSpy.mockRestore();
    }
  });

  it('renders all other app views cleanly without React hook or context errors', () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const renderView = (el: React.ReactElement) =>
        renderToStaticMarkup(React.createElement(I18nextProvider, { i18n }, el));

      const dashboardHtml = renderView(
        React.createElement(DashboardView, {
          language: 'en',
          plants: [samplePlant],
          plantRows: [],
          dueTodayPlants: [],
          profileRow: null,
          ownerName: 'Tester',
          showOwnerNamePrompt: false,
          careProfiles: { 'pl-1': sampleProfile },
          careLogs: [],
          healthHistory: [],
          tasks: [],
          schedule: sampleSchedule,
          todayStr: '2026-12-14',
          careCard: {
            stamps: 0,
            completedCards: 0,
            coins: 0,
            lastStampedAt: null,
          },
          recentCoinBurst: null,
          onNavigate: () => {},
          onOpenPlant: () => {},
          onCompleteTask: async () => {},
          onWaterPlantWithStamp: async () => {},
          onReassignRoom: () => {},
          onSaveCaretaker: async () => {},
        }),
      );
      expect(dashboardHtml.length).toBeGreaterThan(500);

      const plantsHtml = renderView(
        React.createElement(PlantsCollectionView, {
          language: 'en',
          plants: [samplePlant],
          plantRows: [],
          careProfiles: { 'pl-1': sampleProfile },
          tasks: [],
          careLogs: [],
          healthHistory: [],
          todayStr: '2026-12-14',
          catalogOpen: false,
          onOpenCatalog: () => {},
          onCloseCatalog: () => {},
          catalogItems: [],
          liveSearchBusy: false,
          liveSearchError: null,
          onClearSearchError: () => {},
          onSearchCatalog: async () => ({ item: {} as never, cached: true }),
          onAddMultiplePlants: async () => ['pl-1'],
          onSelectPlant: () => {},
          onNavigateIdentify: () => {},
          onAddRealPlant: async () => ({ plantId: 'pl-1' }),
          onMarkPlantDone: async () => {},
          onReassignRoom: async () => {},
          onCachePlantImage: () => {},
        }),
      );
      expect(plantsHtml).toContain('Monstera');

      const plannerHtml = renderView(
        React.createElement(DailyPlannerView, {
          language: 'en',
          tasks: [],
          plants: [samplePlant],
          schedule: sampleSchedule,
          weatherCache: null,
          weatherAdjustments: [],
          replanBusy: false,
          scheduleBanner: null,
          offlineSyncState: {
            isOnline: true,
            pendingCount: 0,
            failedCount: 0,
            syncing: false,
            lastSyncedAt: null,
            lastPrefetchedAt: null,
            prefetchedDays: 7,
            prefetchedTaskCount: 0,
            lastConflictCount: 0,
            backgroundSyncSupported: false,
          },
          onDismissBanner: () => {},
          onReplan14Days: async () => ({ replannedCount: 0, deferredCount: 0, conflictsAvoided: 0 }),
          onSaveRoutine: async () => {},
          onOpenCalendar: () => {},
          onCompleteTask: async () => {},
          onSkipTask: async () => {},
          onRescheduleTask: async () => {},
          onKeepOriginalSchedule: async () => {},
          onCachePlantImage: () => {},
          onViewPlant: () => {},
        }),
      );
      expect(plannerHtml.length).toBeGreaterThan(500);

      const caretakerHtml = renderView(
        React.createElement(EmergencyCaretakerPanel, {
          profileRow: null,
          ownerName: 'Tester',
          dueTodayPlants: [],
          today: '2026-12-14',
          onSaveCaretaker: async () => {},
          onRemoveCaretaker: async () => {},
        }),
      );
      expect(caretakerHtml.length).toBeGreaterThan(300);

      const calendarHtml = renderView(
        React.createElement(CalendarView, {
          language: 'en',
          tasks: [],
          plants: [samplePlant],
          careLogs: [],
          schedule: sampleSchedule,
          weatherCache: null,
          replanBusy: false,
          onReplan14Days: async () => ({ replannedCount: 0, deferredCount: 0, conflictsAvoided: 0 }),
          onCompleteTask: async () => {},
          onSnoozeTask: async () => {},
          onCachePlantImage: () => {},
          onViewPlant: () => {},
        }),
      );
      expect(calendarHtml.length).toBeGreaterThan(500);

      const assistantHtml = renderView(
        React.createElement(PlantAssistantView, {
          language: 'en',
          plants: [samplePlant],
          careProfiles: { 'pl-1': sampleProfile },
          tasks: [],
          healthHistory: [],
          plantScans: [],
          onNavigateVoiceIntent: () => {},
        }),
      );
      expect(assistantHtml.length).toBeGreaterThan(300);

      const profileHtml = renderView(
        React.createElement(PlantProfileView, {
          plant: samplePlant,
          profile: sampleProfile,
          tasks: [],
          healthEntries: [],
          language: 'en',
          onBack: () => {},
          onUpdateProfile: async () => {},
          onRefreshResearch: async () => {},
          onDeletePlant: async () => {},
          onAddHealthEntry: async () => {},
          onToggleHealthResolved: async () => {},
          onDeleteHealthEntry: async () => {},
          onCompleteTask: async () => {},
          onCachePlantImage: () => {},
        }),
      );
      expect(profileHtml).toContain('Monstera');

      const settingsHtml = renderView(
        React.createElement(SettingsSecurityView, {
          user: {
            id: 'u-1',
            email: 'tester@example.com',
            app_metadata: {},
            user_metadata: {},
            aud: 'authenticated',
            created_at: '2026-12-14T00:00:00.000Z',
          },
          profile: null,
          profileRow: null,
          ownerName: 'Tester',
          dueTodayPlants: [],
          todayStr: '2026-12-14',
          language: 'en',
          theme: 'light',
          schedule: sampleSchedule,
          tasks: [],
          vacationMode: false,
          onSaveOwnerName: async () => {},
          onChangeLanguage: async () => {},
          onChangeTheme: async () => {},
          onSaveRoutine: async () => {},
          onSaveCaretaker: async () => {},
          onRemoveCaretaker: async () => {},
          onExportData: async () => {},
          onDeleteAccount: async () => {},
          onSignOut: async () => {},
          onSignOutAll: async () => {},
        }),
      );
      expect(settingsHtml.length).toBeGreaterThan(1000);

      const authHtml = renderView(
        React.createElement(AuthGate, {
          user: null,
          language: 'en',
          onChangeLanguage: () => {},
          theme: 'light',
          onChangeTheme: () => {},
          onVerifiedRefresh: async () => {},
        }),
      );
      expect(authHtml.length).toBeGreaterThan(500);

      expect(errorSpy).not.toHaveBeenCalled();
    } finally {
      errorSpy.mockRestore();
    }
  });

  it('configures Vite React/i18next deduplication, eager pre-bundling, and root I18nextProvider', () => {
    const viteConfig = readProjectFile('vite.config.ts');
    expect(viteConfig).toContain('dedupe:');
    expect(viteConfig).toContain("'react'");
    expect(viteConfig).toContain("'react-dom'");
    expect(viteConfig).toContain("'react-i18next'");
    expect(viteConfig).toContain('optimizeDeps:');
    expect(viteConfig).toContain("'motion/react'");
    expect(viteConfig).not.toContain("return 'i18n-vendor'");

    const mainTsx = readProjectFile('src/main.tsx');
    expect(mainTsx).toContain('I18nextProvider');
    expect(mainTsx).toContain('<I18nextProvider i18n={i18n}>');
  });
});
