import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { I18nextProvider } from 'react-i18next';
import { describe, expect, it, vi } from 'vitest';
import { CalendarView } from '../src/components/CalendarView.tsx';
import { PostageStampPlantCard } from '../src/components/PostageStampPlantCard.tsx';
import i18n from '../src/i18n/index.ts';
import {
  buildUpNextGroups,
  collectCalendarTasksForDisplay,
  computeNextDueDateForCareTask,
  generateCalendarCareTasks,
  getCalendarTaskCategoryColor,
  mergeCalendarTasksPerPlantPerDay,
  type PlantCareScheduleExtras,
} from '../src/lib/calendarUtils.ts';
import { getAvailableSlotsForDate } from '../src/lib/scheduler.ts';
import type {
  CareTask,
  Plant,
  PlantCareProfile,
  TaskHistoryEntry,
  UserSchedule,
} from '../src/types.ts';

function readProjectFile(relPath: string): string {
  return fs.readFileSync(path.resolve(process.cwd(), relPath), 'utf8');
}

const sampleSchedule: UserSchedule = {
  ownerId: 'u-cal-1',
  timezone: 'Asia/Kolkata',
  reminderMethod: 'in_app',
  unavailableDays: [3], // Wednesday unavailable
  weekday: {
    wakeUpTime: '06:30',
    sleepTime: '22:30',
    workStartTime: '09:00',
    workEndTime: '17:00',
    lunchStartTime: '13:00',
    lunchEndTime: '14:00',
    preferredCareStart: '07:00',
    preferredCareEnd: '08:30',
    freePeriods: [
      { id: 'fp-1', slotType: 'free', startTime: '18:00', endTime: '20:00', label: 'Evening free' },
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
    preferredCareStart: '08:00',
    preferredCareEnd: '10:00',
    freePeriods: [
      { id: 'fp-w1', slotType: 'free', startTime: '17:30', endTime: '19:30', label: 'Weekend evening' },
    ],
    busyPeriods: [],
  },
};

const samplePlant: Plant = {
  id: 'pl-monstera',
  ownerId: 'u-cal-1',
  commonName: 'Monstera',
  scientificName: 'Monstera deliciosa',
  confirmedLocation: 'Living Room Window',
  indoorOutdoor: 'indoor',
  growthStage: 'mature',
  lastWateredDate: '2026-12-08',
};

const sampleCareProfile: PlantCareProfile = {
  ownerId: 'u-cal-1',
  plantId: 'pl-monstera',
  wateringIntervalDays: 5,
  sunlight: 'Bright indirect light',
  fertilizingIntervalDays: 30,
  pruningIntervalDays: 45,
  pestInspectionDays: 14,
};

const primaryWaterTask: CareTask = {
  id: 'pl-monstera',
  ownerId: 'u-cal-1',
  plantId: 'pl-monstera',
  plantName: 'Monstera',
  taskType: 'watering',
  scheduledDate: '2026-12-13',
  recommendedTime: '08:00',
  estimatedMinutes: 10,
  instructions: 'Water evenly when top 2 cm is dry.',
  priority: 'medium',
  status: 'pending',
  needsExternalHelp: false,
  roomLocation: 'Living Room Window',
};

describe('Fix 1: Multi-Type Care Calendar Scheduler, Merging, History, Filters & Completion', () => {
  it('generates Water, Fertilize, Prune, Mist, Repot, and Pest check with Estimated defaults inside free-time windows and preserves past history', () => {
    const pastLogs: TaskHistoryEntry[] = [
      {
        id: 'log-fert-past',
        ownerId: 'u-cal-1',
        plantId: 'pl-monstera',
        taskId: 'cal_pl-monstera_fertilizing_2026-12-05',
        taskType: 'fertilizing',
        outcome: 'completed',
        notes: 'Fertilized on 2026-12-05',
        completedAt: '2026-12-05T12:30:00.000Z',
      },
    ];

    const extrasMap: Record<string, PlantCareScheduleExtras> = {
      'pl-monstera': {
        // Explicit fertilizing interval from care data -> NOT estimated
        fertilizingIntervalDays: 21,
        // Pruning, misting, repotting, pest inspection omitted -> safe defaults marked Estimated
        lastWateredDate: '2026-12-08',
      },
    };

    const tasks = generateCalendarCareTasks({
      plants: [samplePlant],
      careProfiles: { 'pl-monstera': sampleCareProfile },
      primaryTasks: [primaryWaterTask],
      extrasMap,
      careLogs: pastLogs,
      schedule: sampleSchedule,
      todayStr: '2026-12-12',
      horizonDays: 60,
    });

    const typesPresent = new Set(tasks.map((t) => t.taskType));
    expect(typesPresent.has('watering')).toBe(true);
    expect(typesPresent.has('fertilizing')).toBe(true);
    expect(typesPresent.has('pruning')).toBe(true);
    expect(typesPresent.has('misting')).toBe(true);
    expect(typesPresent.has('repotting')).toBe(true);
    expect(typesPresent.has('pest_inspection')).toBe(true);

    // Explicit care data vs Estimated defaults
    const futureFert = tasks.find((t) => t.taskType === 'fertilizing' && t.status !== 'completed');
    const futurePrune = tasks.find((t) => t.taskType === 'pruning' && t.status !== 'completed');
    const futureMist = tasks.find((t) => t.taskType === 'misting' && t.status !== 'completed');
    const futureRepot = tasks.find((t) => t.taskType === 'repotting' && t.status !== 'completed');
    const futurePest = tasks.find((t) => t.taskType === 'pest_inspection' && t.status !== 'completed');

    expect(futureFert?.isEstimated).toBe(false);
    expect(futurePrune?.isEstimated).toBe(true);
    expect(futureMist?.isEstimated).toBe(true);
    expect(futureRepot?.isEstimated).toBe(true);
    expect(futurePest?.isEstimated).toBe(true);

    // Past history preserved (both careLogs fertilizing on 2026-12-05 and lastWateredDate on 2026-12-08)
    expect(
      tasks.some(
        (t) => t.taskType === 'fertilizing' && t.scheduledDate === '2026-12-05' && t.status === 'completed',
      ),
    ).toBe(true);
    expect(
      tasks.some(
        (t) => t.taskType === 'watering' && t.scheduledDate === '2026-12-08' && t.status === 'completed',
      ),
    ).toBe(true);

    // Every generated future task sits inside an actual free-time window (never work/sleep or unavailable Wed)
    const futureGenerated = tasks.filter((t) => t.scheduledDate >= '2026-12-12' && t.status !== 'completed');
    for (const tk of futureGenerated) {
      const slots = getAvailableSlotsForDate(sampleSchedule, tk.scheduledDate);
      expect(slots.length).toBeGreaterThan(0);
      const insideSlot = slots.some(
        (s) => tk.recommendedTime >= s.startTime && tk.recommendedTime <= s.endTime,
      );
      expect(insideSlot).toBe(true);
    }
  });

  it('merges multiple care types per plant per day and updates next due date upon task completion', () => {
    const merged = mergeCalendarTasksPerPlantPerDay(
      [
        { ...primaryWaterTask, id: 't-w', scheduledDate: '2026-12-15', taskType: 'watering' },
        { ...primaryWaterTask, id: 't-m', scheduledDate: '2026-12-15', taskType: 'misting', isEstimated: true },
        { ...primaryWaterTask, id: 't-f', scheduledDate: '2026-12-15', taskType: 'fertilizing' },
      ],
      '2026-12-12',
    );
    expect(merged).toHaveLength(1);
    expect(merged[0].plantId).toBe('pl-monstera');
    expect(merged[0].tasks).toHaveLength(3);
    expect(merged[0].pendingCount).toBe(3);

    // Distinct category colors for all 6 types
    expect(getCalendarTaskCategoryColor('watering')).toBe('water');
    expect(getCalendarTaskCategoryColor('fertilizing')).toBe('fertilize');
    expect(getCalendarTaskCategoryColor('pruning')).toBe('prune');
    expect(getCalendarTaskCategoryColor('misting')).toBe('mist');
    expect(getCalendarTaskCategoryColor('repotting')).toBe('repot');
    expect(getCalendarTaskCategoryColor('pest_inspection')).toBe('pest');

    // Completing a fertilizing task moves its next due date forward by its interval
    const nextFertDue = computeNextDueDateForCareTask({
      taskType: 'fertilizing',
      todayStr: '2026-12-12',
      extras: { fertilizingIntervalDays: 21 },
    });
    expect(nextFertDue).toBe('2027-01-02');

    // Type filter narrows tasks accurately
    const allTasks = [
      { ...primaryWaterTask, id: 't1', taskType: 'watering' as const, scheduledDate: '2026-12-14' },
      { ...primaryWaterTask, id: 't2', taskType: 'misting' as const, scheduledDate: '2026-12-14' },
      { ...primaryWaterTask, id: 't3', taskType: 'repotting' as const, scheduledDate: '2026-12-20' },
    ];
    const mistOnly = collectCalendarTasksForDisplay(allTasks, [samplePlant], 'all', [], 'mist');
    expect(mistOnly).toHaveLength(1);
    expect(mistOnly[0].taskType).toBe('misting');
  });

  it('renders type filters, color+icon legend, Estimated badge, responsive 2-col layout, and Up Next without fixed cell heights', () => {
    const tasks = generateCalendarCareTasks({
      plants: [samplePlant],
      careProfiles: { 'pl-monstera': sampleCareProfile },
      primaryTasks: [primaryWaterTask],
      schedule: sampleSchedule,
      todayStr: '2026-12-12',
      horizonDays: 45,
    });

    const upNext = buildUpNextGroups({
      displayTasks: tasks,
      selectedDate: '2026-12-12',
      todayStr: '2026-12-12',
    });
    expect(upNext.length).toBeGreaterThan(0);
    expect(upNext.every((g) => g.scheduledDate > '2026-12-12')).toBe(true);

    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-12T06:00:00.000Z'));
    try {
      const html = renderToStaticMarkup(
        React.createElement(
          I18nextProvider,
          { i18n },
          React.createElement(CalendarView, {
            language: 'en',
            tasks,
            plants: [samplePlant],
            schedule: sampleSchedule,
            onCompleteTask: async () => {},
            onSnoozeTask: async () => {},
            onViewPlant: () => {},
          }),
        ),
      );

      expect(html).toContain('data-testid="calendar-type-filters"');
      expect(html).toContain('data-testid="calendar-legend"');
      expect(html).toContain('data-testid="calendar-layout-grid"');
      expect(html).toContain('data-testid="calendar-selected-day-panel"');
      expect(html).toContain('data-testid="calendar-up-next-panel"');
      expect(html).toContain('Up next');
      expect(html).toContain('Estimated');
      expect(html).toContain('Mist');
      expect(html).toContain('Repot');
      expect(html).toContain('Pest check');

      // Ensure wide-screen 2-column split is present and old tall fixed cell heights are removed
      const calSource = readProjectFile('src/components/CalendarView.tsx');
      expect(calSource).toContain('lg:grid-cols-[minmax(0,1.25fr)_minmax(320px,0.85fr)]');
      expect(calSource).not.toContain('sm:min-h-[76px]');
      expect(calSource).not.toContain('sm:min-h-[64px]');
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('Fix 3: In-Place Fixed-Size 3D Card Flip, Zero Layout Animations, Keyboard & Reduced Motion', () => {
  it('renders fixed-height stacked faces with backface-visibility hidden, internal back scroll, and keyboard attributes', () => {
    const html = renderToStaticMarkup(
      React.createElement(
        I18nextProvider,
        { i18n },
        React.createElement(PostageStampPlantCard, {
          plant: samplePlant,
          careProfile: sampleCareProfile,
          careTask: primaryWaterTask,
          todayStr: '2026-12-12',
          language: 'en',
          onWaterPlant: async () => {},
          onOpenFullProfile: () => {},
          onReassignRoom: () => {},
        }),
      ),
    );

    expect(html).toContain('stamp-flip-scene');
    expect(html).toContain('h-[536px] min-[375px]:h-[516px] sm:h-[468px]');
    expect(html).toContain('stamp-flipper');
    expect(html).toContain('stamp-face-preserve');
    expect(html).toContain('stamp-face-front');
    expect(html).toContain('stamp-face-back');
    expect(html).toContain('data-testid="stamp-back-scroll-pl-monstera"');
    expect(html).toContain('overflow-y-auto overscroll-contain');
    expect(html).toContain('aria-expanded="false"');
    expect(html).toContain('data-testid="stamp-flip-to-back-pl-monstera"');
    expect(html).toContain('data-testid="stamp-flip-to-front-pl-monstera"');
  });

  it('removes Framer Motion layout/height animations on cards and grids and defines rotateY + reduced-motion CSS', () => {
    const cardSource = readProjectFile('src/components/PostageStampPlantCard.tsx');
    const collectionSource = readProjectFile('src/components/PlantsCollectionView.tsx');
    const dashboardSource = readProjectFile('src/components/DashboardView.tsx');
    const cssSource = readProjectFile('src/index.css');

    // No Framer Motion layout props on card or card grids
    expect(cardSource).not.toContain('motion.article');
    expect(cardSource).not.toContain('layout=');
    expect(collectionSource).not.toContain('layout=');
    expect(dashboardSource).not.toContain('layout=');

    // Keyboard Escape handler + inert face sync
    expect(cardSource).toContain("e.key === 'Escape'");
    expect(cardSource).toContain('frontEl.inert = flipped');
    expect(cardSource).toContain('backEl.inert = !flipped');

    // CSS rotateY(180deg), backface-visibility: hidden, in-place inset: 0 override, and prefers-reduced-motion support
    expect(cssSource).toContain('transform: rotateY(180deg)');
    expect(cssSource).toContain('backface-visibility: hidden');
    expect(cssSource).toContain('.stamp-card-perforated.stamp-face-preserve');
    expect(cssSource).toContain('position: absolute;');
    expect(cssSource).toContain('inset: 0;');
    expect(cssSource).toContain('.stamp-card-interactive[data-flipped="true"]');
    expect(cssSource).toContain('@media (prefers-reduced-motion: reduce)');
    expect(cssSource).toContain('[data-reduced-motion="true"]');
  });
});
