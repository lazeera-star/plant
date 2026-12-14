import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { I18nextProvider } from 'react-i18next';
import { describe, expect, it, vi } from 'vitest';
import { CalendarView } from '../src/components/CalendarView.tsx';
import { DashboardView } from '../src/components/DashboardView.tsx';
import { EmergencyCaretakerPanel } from '../src/components/EmergencyCaretakerPanel.tsx';
import i18n from '../src/i18n/index.ts';
import {
  buildMonthGridDates,
  buildWeekGridDates,
  collectCalendarTasksForDisplay,
  formatMonthYearTitle,
  getLocalizedWeekdaysShort,
  stepYearMonth,
  summarizeCalendarDay,
} from '../src/lib/calendarUtils.ts';
import {
  applyCaretakerPatchToProfileRow,
  resolveOwnerName,
} from '../src/lib/profileName.ts';
import {
  buildWhatsAppChecklistMessage,
  getLocalTodayYYYYMMDD,
  type SupabasePlantRow,
  type SupabaseProfileRow,
} from '../src/lib/supabase.ts';
import type { CareTask, Plant } from '../src/types.ts';

function makeTask(overrides: Partial<CareTask>): CareTask {
  return {
    id: 'task-1',
    ownerId: 'user-a',
    plantId: 'plant-1',
    plantName: 'Tulsi',
    taskType: 'watering',
    scheduledDate: '2026-12-12',
    recommendedTime: '07:30',
    estimatedMinutes: 10,
    instructions: 'Water gently at topsoil',
    priority: 'medium',
    status: 'pending',
    needsExternalHelp: false,
    roomLocation: 'Balcony',
    ...overrides,
  };
}

describe('PART 1: Owner Name Separation & Caretaker Isolation', () => {
  it('saving or removing a caretaker never changes the owner full_name', () => {
    const initialRow: SupabaseProfileRow = {
      id: 'user-owner-1',
      full_name: 'Aarav Sharma',
      caretaker_name: '',
      caretaker_phone: '',
      updated_at: '2026-12-10T08:00:00Z',
    };

    // Save caretaker
    const afterSave = applyCaretakerPatchToProfileRow(
      initialRow,
      'user-owner-1',
      'Ananya Neighbor',
      '+919876543210',
    );
    expect(afterSave.full_name).toBe('Aarav Sharma');
    expect(afterSave.caretaker_name).toBe('Ananya Neighbor');
    expect(
      resolveOwnerName({
        profileRow: afterSave,
        authUser: { id: 'user-owner-1', email: 'aarav@example.com' },
      }),
    ).toBe('Aarav Sharma');

    // Remove caretaker
    const afterRemove = applyCaretakerPatchToProfileRow(
      afterSave,
      'user-owner-1',
      '',
      '',
    );
    expect(afterRemove.full_name).toBe('Aarav Sharma');
    expect(afterRemove.caretaker_name).toBe('');
    expect(
      resolveOwnerName({
        profileRow: afterRemove,
        authUser: { id: 'user-owner-1', email: 'aarav@example.com' },
      }),
    ).toBe('Aarav Sharma');
  });

  it('never leaks caretaker_name and never guesses a name when owner name is empty', () => {
    const profileWithOnlyCaretaker: SupabaseProfileRow = {
      id: 'user-empty-owner',
      full_name: '',
      caretaker_name: 'Rohan Caretaker',
      caretaker_phone: '+919988776655',
      updated_at: '2026-12-12T08:00:00Z',
    };

    const resolved = resolveOwnerName({
      profileRow: profileWithOnlyCaretaker,
      authUser: {
        id: 'user-empty-owner',
        email: 'unnamed@example.com',
        user_metadata: {},
      },
      storedOwnerName: '',
    });

    expect(resolved).toBe('');

    const html = renderToStaticMarkup(
      React.createElement(
        I18nextProvider,
        { i18n },
        React.createElement(DashboardView, {
          language: 'en',
          plants: [],
          plantRows: [],
          dueTodayPlants: [],
          profileRow: profileWithOnlyCaretaker,
          ownerName: resolved,
          showOwnerNamePrompt: true,
          careProfiles: {},
          tasks: [],
          schedule: null,
          todayStr: '2026-12-12',
          careCard: {
            stamps: 0,
            completedCards: 0,
            coins: 0,
            lastStampedAt: null,
          },
          recentCoinBurst: null,
          onSaveOwnerName: async () => {},
          onDismissOwnerNamePrompt: () => {},
          onNavigate: () => {},
          onOpenPlant: () => {},
          onCompleteTask: async () => {},
          onWaterPlantWithStamp: async () => {},
          onReassignRoom: () => {},
          onSaveCaretaker: async () => {},
        }),
      ),
    );

    expect(html).toContain('data-testid="owner-name-one-time-prompt"');
    expect(html).not.toContain('Hi, Rohan');
    expect(html).not.toContain('Plant Keeper');
  });

  it('shows the distinct owner name on Dashboard and WhatsApp message for two different users', () => {
    const duePlants: SupabasePlantRow[] = [
      {
        id: 'pl-1',
        user_id: 'user-a',
        name: 'Tulsi',
        task_type: 'watering',
        frequency_days: 2,
        next_due_date: '2026-12-12',
        completed_today: false,
      },
    ];

    const userAProfile: SupabaseProfileRow = {
      id: 'user-a',
      full_name: 'Alice Verma',
      caretaker_name: 'Rohan Neighbor',
      caretaker_phone: '+919811111111',
      updated_at: null,
    };
    const userBProfile: SupabaseProfileRow = {
      id: 'user-b',
      full_name: 'Bhavna Nair',
      caretaker_name: 'Vikram Caretaker',
      caretaker_phone: '+919822222222',
      updated_at: null,
    };

    const ownerA = resolveOwnerName({ profileRow: userAProfile });
    const ownerB = resolveOwnerName({ profileRow: userBProfile });
    expect(ownerA).toBe('Alice Verma');
    expect(ownerB).toBe('Bhavna Nair');

    const renderDashboardFor = (profileRow: SupabaseProfileRow, ownerName: string) =>
      renderToStaticMarkup(
        React.createElement(
          I18nextProvider,
          { i18n },
          React.createElement(DashboardView, {
            language: 'en',
            plants: [],
            plantRows: duePlants,
            dueTodayPlants: duePlants,
            profileRow,
            ownerName,
            showOwnerNamePrompt: false,
            careProfiles: {},
            tasks: [],
            schedule: null,
            todayStr: '2026-12-12',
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
        ),
      );

    const htmlA = renderDashboardFor(userAProfile, ownerA);
    const htmlB = renderDashboardFor(userBProfile, ownerB);

    expect(htmlA).toContain('Hi, Alice Verma');
    expect(htmlA).not.toContain('Hi, Rohan Neighbor');
    expect(htmlA).not.toContain('Bhavna Nair');

    expect(htmlB).toContain('Hi, Bhavna Nair');
    expect(htmlB).not.toContain('Hi, Vikram Caretaker');
    expect(htmlB).not.toContain('Alice Verma');

    // WhatsApp checklist uses owner's name on Owner line and caretaker's name as recipient
    const waMsgA = buildWhatsAppChecklistMessage(
      userAProfile.caretaker_name!,
      duePlants,
      '2026-12-12',
      ownerA,
    );
    expect(waMsgA).toContain('Hi Rohan Neighbor');
    expect(waMsgA).toContain('Owner: Alice Verma');

    const waMsgB = buildWhatsAppChecklistMessage(
      userBProfile.caretaker_name!,
      duePlants,
      '2026-12-12',
      ownerB,
    );
    expect(waMsgB).toContain('Hi Vikram Caretaker');
    expect(waMsgB).toContain('Owner: Bhavna Nair');

    const panelHtmlA = renderToStaticMarkup(
      React.createElement(
        I18nextProvider,
        { i18n },
        React.createElement(EmergencyCaretakerPanel, {
          profileRow: userAProfile,
          ownerName: ownerA,
          dueTodayPlants: duePlants,
          today: '2026-12-12',
          onSaveCaretaker: async () => {},
        }),
      ),
    );
    expect(panelHtmlA).toContain(encodeURIComponent('Owner: Alice Verma'));
  });
});

describe('PART 2: Real Month & Week Calendar', () => {
  it('builds month grids with dimmed leading/trailing days and locale EN/HI labels', () => {
    const decGrid = buildMonthGridDates('2026-12');
    expect(decGrid.length).toBe(35);
    expect(decGrid[0]).toEqual({ date: '2026-11-29', dayNumber: 29, inCurrentMonth: false });
    expect(decGrid[2]).toEqual({ date: '2026-12-01', dayNumber: 1, inCurrentMonth: true });
    expect(decGrid[decGrid.length - 1]).toEqual({
      date: '2027-01-02',
      dayNumber: 2,
      inCurrentMonth: false,
    });

    // 6-row month (May 2026 starts on Friday) renders 42 cells without clipping end of month
    const mayGrid = buildMonthGridDates('2026-05');
    expect(mayGrid.length).toBe(42);
    expect(mayGrid.some((c) => c.date === '2026-05-31' && c.inCurrentMonth)).toBe(true);

    expect(stepYearMonth('2026-12', 1)).toBe('2027-01');
    expect(stepYearMonth('2026-01', -1)).toBe('2025-12');

    expect(formatMonthYearTitle('2026-12', 'en')).toBe('December 2026');
    expect(formatMonthYearTitle('2026-12', 'hi')).toContain('2026');
    expect(formatMonthYearTitle('2026-12', 'hi')).not.toBe('December 2026');

    expect(getLocalizedWeekdaysShort('en')).toHaveLength(7);
    expect(getLocalizedWeekdaysShort('hi')).toHaveLength(7);
    expect(getLocalizedWeekdaysShort('hi')[0]).not.toBe(getLocalizedWeekdaysShort('en')[0]);

    const week = buildWeekGridDates('2026-12-12');
    expect(week).toHaveLength(7);
    expect(week[0]).toBe('2026-12-06'); // Sunday
    expect(week[6]).toBe('2026-12-12'); // Saturday
  });

  it('computes timezone-correct "today" near midnight in Asia/Kolkata', () => {
    // 2026-12-12 18:00 UTC is 23:30 IST on Dec 12
    const beforeIstMidnight = new Date('2026-12-12T18:00:00.000Z');
    expect(getLocalTodayYYYYMMDD(beforeIstMidnight, 'Asia/Kolkata')).toBe('2026-12-12');

    // 2026-12-12 19:00 UTC is 00:30 IST on Dec 13 (next calendar day in Asia/Kolkata!)
    const afterIstMidnight = new Date('2026-12-12T19:00:00.000Z');
    expect(getLocalTodayYYYYMMDD(afterIstMidnight, 'UTC')).toBe('2026-12-12');
    expect(getLocalTodayYYYYMMDD(afterIstMidnight, 'Asia/Kolkata')).toBe('2026-12-13');
  });

  it('renders correct day markers (max 3 + overflow, overdue red, all-done checkmark) and updates when marked done', () => {
    const todayStr = '2026-12-12';

    const tasks: CareTask[] = [
      // Overdue day: 2026-12-10
      makeTask({
        id: 't-overdue',
        plantId: 'p1',
        plantName: 'Snake Plant',
        taskType: 'watering',
        scheduledDate: '2026-12-10',
        status: 'overdue',
      }),
      // All-done day: 2026-12-11
      makeTask({
        id: 't-done-1',
        plantId: 'p2',
        plantName: 'Money Plant',
        taskType: 'watering',
        scheduledDate: '2026-12-11',
        status: 'completed',
      }),
      // Busy day with 5 tasks (max 3 dots +2): 2026-12-15
      makeTask({ id: 't-b1', plantId: 'p1', taskType: 'watering', scheduledDate: '2026-12-15', status: 'pending' }),
      makeTask({ id: 't-b2', plantId: 'p2', taskType: 'fertilizing', scheduledDate: '2026-12-15', status: 'pending' }),
      makeTask({ id: 't-b3', plantId: 'p3', taskType: 'pruning', scheduledDate: '2026-12-15', status: 'pending' }),
      makeTask({ id: 't-b4', plantId: 'p4', taskType: 'watering', scheduledDate: '2026-12-15', status: 'pending' }),
      makeTask({ id: 't-b5', plantId: 'p5', taskType: 'fertilizing', scheduledDate: '2026-12-15', status: 'pending' }),
      // Today pending task: 2026-12-12
      makeTask({
        id: 't-today',
        plantId: 'p6',
        plantName: 'Curry Leaf',
        taskType: 'watering',
        scheduledDate: '2026-12-12',
        status: 'pending',
      }),
    ];

    const overdueSummary = summarizeCalendarDay(
      '2026-12-10',
      todayStr,
      tasks.filter((t) => t.scheduledDate === '2026-12-10'),
    );
    expect(overdueSummary.hasOverdue).toBe(true);
    expect(overdueSummary.allDone).toBe(false);

    const doneSummary = summarizeCalendarDay(
      '2026-12-11',
      todayStr,
      tasks.filter((t) => t.scheduledDate === '2026-12-11'),
    );
    expect(doneSummary.allDone).toBe(true);
    expect(doneSummary.hasOverdue).toBe(false);

    const busySummary = summarizeCalendarDay(
      '2026-12-15',
      todayStr,
      tasks.filter((t) => t.scheduledDate === '2026-12-15'),
    );
    expect(busySummary.visibleMarkers).toHaveLength(3);
    expect(busySummary.visibleMarkers.map((m) => m.color)).toEqual(['water', 'fertilize', 'prune']);
    expect(busySummary.overflowCount).toBe(2);

    // Verify marking today's task done updates today's marker to allDone === true
    const beforeDone = summarizeCalendarDay(
      todayStr,
      todayStr,
      tasks.filter((t) => t.scheduledDate === todayStr),
    );
    expect(beforeDone.allDone).toBe(false);

    // Simulate waterPlantWithUndo updating lastWateredDate=todayStr & moving next_due_date to 2026-12-16
    const updatedPlant: Plant = {
      id: 'p6',
      ownerId: 'user-a',
      commonName: 'Curry Leaf',
      scientificName: 'Murraya koenigii',
      confirmedLocation: 'Balcony',
      indoorOutdoor: 'outdoor',
      growthStage: 'mature',
      lastWateredDate: todayStr,
      createdAt: '2026-12-01T00:00:00Z',
    };
    const nextTasks = tasks.map((t) =>
      t.id === 't-today' ? { ...t, scheduledDate: '2026-12-16' } : t,
    );
    const displayAfterDone = collectCalendarTasksForDisplay(nextTasks, [updatedPlant], 'all');
    const afterDone = summarizeCalendarDay(
      todayStr,
      todayStr,
      displayAfterDone.filter((t) => t.scheduledDate === todayStr),
    );
    expect(afterDone.allDone).toBe(true);
    expect(afterDone.completedCount).toBe(1);

    // Render full CalendarView and check DOM markers & controls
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
            plants: [updatedPlant],
            schedule: {
              ownerId: 'user-a',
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
            },
            onCompleteTask: async () => {},
            onSnoozeTask: async () => {},
            onViewPlant: () => {},
          }),
        ),
      );

      expect(html).toContain('December 2026');
      expect(html).toContain('data-testid="calendar-overdue-2026-12-10"');
      expect(html).toContain('data-testid="calendar-done-2026-12-11"');
      expect(html).toContain('+2');
      expect(html).toContain('Watered');
      expect(html).toContain('Snooze');
      expect(html).toContain('All plants');
    } finally {
      vi.useRealTimers();
    }
  });
});
