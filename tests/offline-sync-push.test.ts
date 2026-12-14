import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  PlantifyOfflineDatabase,
  applyLocalTaskActionToDexie,
  enqueueOutboxWrite,
  flushOutboxQueue,
  mirrorOwnerCollectionsToDexie,
  prefetchNext7DaysToDexie,
  readOwnerOfflineSnapshot,
} from '../src/lib/offlineDb.ts';
import { findDueLocalReminders } from '../src/lib/localReminders.ts';
import {
  computeSnooze1hDateAndTime,
  filterNextDaysTasks,
  mergeLogsConflict,
  resolveTaskConflict,
  sortOutboxChronologically,
  taskHistoryFingerprint,
} from '../src/lib/offlineSync.ts';
import type { CareTask, Plant, PlantHealthEntry, TaskHistoryEntry, UserSchedule } from '../src/types.ts';

function makeSchedule(ownerId: string, overrides?: Partial<UserSchedule>): UserSchedule {
  return {
    ownerId,
    timezone: 'UTC',
    reminderMethod: 'in_app',
    quietHoursEnabled: true,
    quietHoursStart: '22:00',
    quietHoursEnd: '07:00',
    unavailableDays: [],
    weekday: {
      wakeUpTime: '06:30',
      sleepTime: '22:30',
      workStartTime: '09:00',
      workEndTime: '17:00',
      lunchStartTime: '13:00',
      lunchEndTime: '13:45',
      preferredCareStart: '07:30',
      preferredCareEnd: '08:30',
      freePeriods: [],
      busyPeriods: [],
    },
    weekend: {
      wakeUpTime: '08:00',
      sleepTime: '23:00',
      workStartTime: '',
      workEndTime: '',
      lunchStartTime: '13:00',
      lunchEndTime: '14:00',
      preferredCareStart: '08:30',
      preferredCareEnd: '10:00',
      freePeriods: [],
      busyPeriods: [],
    },
    ...overrides,
  };
}

function makeTask(id: string, overrides?: Partial<CareTask>): CareTask {
  return {
    id,
    ownerId: 'uid_alice',
    plantId: 'plant_1',
    plantName: 'Monstera Deliciosa',
    taskType: 'watering',
    scheduledDate: '2026-12-01',
    recommendedTime: '08:00',
    safeWindowStart: '2026-12-01',
    safeWindowEnd: '2026-12-02',
    estimatedMinutes: 5,
    instructions: 'Check top 3cm soil dryness.',
    priority: 'medium',
    status: 'pending',
    needsExternalHelp: false,
    ...overrides,
  };
}

describe('Offline Dexie Mirror, Outbox Queue & Conflict Resolution', () => {
  let testDb: PlantifyOfflineDatabase;

  beforeEach(async () => {
    const dbName = `plantify_test_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    testDb = new PlantifyOfflineDatabase(dbName);
    await testDb.open();
  });

  it('queues offline Done & Snooze 1h mutations in FIFO outbox, handles retry failures, and flushes cleanly when back online', async () => {
    const uid = 'uid_alice';
    const plant: Plant = {
      id: 'plant_1',
      ownerId: uid,
      commonName: 'Monstera',
      scientificName: 'Monstera deliciosa',
      confirmedLocation: 'Living Room Window',
      indoorOutdoor: 'indoor',
      growthStage: 'mature',
    };
    const task1 = makeTask('task_1', { scheduledDate: '2026-12-01', recommendedTime: '08:00' });
    const task2 = makeTask('task_2', { scheduledDate: '2026-12-01', recommendedTime: '10:00', taskType: 'pruning' });

    await mirrorOwnerCollectionsToDexie(
      uid,
      {
        plants: [plant],
        careTasks: [task1, task2],
        healthHistory: [],
        taskHistory: [],
        todayDateStr: '2026-12-01',
      },
      testDb,
    );

    // Offline actions at sequential timestamps
    const doneRes = await applyLocalTaskActionToDexie(
      {
        ownerId: uid,
        taskId: 'task_1',
        action: 'done',
        nowMs: 1_700_000_100_000,
      },
      testDb,
    );
    expect(doneRes.updatedTask?.status).toBe('completed');
    expect(doneRes.historyEntry?.outcome).toBe('completed');

    const snoozeRes = await applyLocalTaskActionToDexie(
      {
        ownerId: uid,
        taskId: 'task_2',
        action: 'snooze_1h',
        timezone: 'UTC',
        nowMs: 1_700_000_200_000,
      },
      testDb,
    );
    expect(snoozeRes.updatedTask?.status).toBe('snoozed');

    const snapBeforeFlush = await readOwnerOfflineSnapshot(uid, testDb);
    expect(snapBeforeFlush.outbox).toHaveLength(4); // 2 careTask updates + 2 taskHistory creates
    const ordered = sortOutboxChronologically(snapBeforeFlush.outbox);
    expect(ordered[0].docId).toBe('task_1');

    // Simulate transient network failure during partial flush
    let callCount = 0;
    const partialRes = await flushOutboxQueue(
      uid,
      async () => {
        callCount++;
        if (callCount === 2) throw new Error('Simulated offline interruption');
      },
      testDb,
    );
    expect(partialRes.syncedCount).toBe(3);
    expect(partialRes.failedCount).toBe(1);
    expect(partialRes.remainingCount).toBe(1);

    // Reconnect retry flushes the remaining failed item cleanly
    const processedDocs: string[] = [];
    const retryRes = await flushOutboxQueue(
      uid,
      async (item) => {
        processedDocs.push(`${item.entityType}:${item.docId}`);
      },
      testDb,
    );
    expect(retryRes.syncedCount).toBe(1);
    expect(retryRes.failedCount).toBe(0);
    expect(retryRes.remainingCount).toBe(0);
    expect(processedDocs).toHaveLength(1);

    const snapAfter = await readOwnerOfflineSnapshot(uid, testDb);
    expect(snapAfter.syncMeta.lastSyncedAt).not.toBeNull();
  });

  it('resolves CareTask conflicts via Last-Write-Wins (timestamp) with completion-precedence tie-breaker', () => {
    const localOlder = {
      ...makeTask('t1', { status: 'snoozed', scheduledDate: '2026-12-02' }),
      updatedAtMs: 1000,
    };
    const remoteNewer = {
      ...makeTask('t1', { status: 'completed', scheduledDate: '2026-12-01' }),
      updatedAtMs: 2000,
    };
    const resRemoteWins = resolveTaskConflict(localOlder, remoteNewer);
    expect(resRemoteWins.winner).toBe('remote');
    expect(resRemoteWins.hadConflict).toBe(true);
    expect(resRemoteWins.resolved.status).toBe('completed');

    const localNewer = {
      ...makeTask('t1', { status: 'snoozed', scheduledDate: '2026-12-02' }),
      updatedAtMs: 3000,
    };
    const resLocalWins = resolveTaskConflict(localNewer, remoteNewer);
    expect(resLocalWins.winner).toBe('local');
    expect(resLocalWins.resolved.status).toBe('snoozed');

    // Equal timestamp tie: completed beats pending
    const tieA = { ...makeTask('t1', { status: 'pending' }), updatedAtMs: 5000 };
    const tieB = { ...makeTask('t1', { status: 'completed' }), updatedAtMs: 5000 };
    const tieRes = resolveTaskConflict(tieA, tieB);
    expect(tieRes.winner).toBe('remote');
    expect(tieRes.resolved.status).toBe('completed');
  });

  it('merges care logs without losing offline or remote records and updates mutable log edits cleanly', () => {
    const localLogs: PlantHealthEntry[] = [
      {
        id: 'h_local_only',
        ownerId: 'uid_alice',
        plantId: 'plant_1',
        eventDate: '2026-12-01',
        issueType: 'wilting',
        severity: 'moderate',
        description: 'Logged while offline in greenhouse',
        resolved: false,
        updatedAt: '2026-12-01T10:00:00Z',
      },
      {
        id: 'h_shared',
        ownerId: 'uid_alice',
        plantId: 'plant_1',
        eventDate: '2026-11-30',
        issueType: 'disease',
        severity: 'low',
        description: 'Leaf spot resolved offline',
        resolved: true,
        updatedAt: '2026-12-01T12:00:00Z',
      },
    ];

    const remoteLogs: PlantHealthEntry[] = [
      {
        id: 'h_remote_only',
        ownerId: 'uid_alice',
        plantId: 'plant_2',
        eventDate: '2026-11-29',
        issueType: 'recovery_progress',
        severity: 'low',
        description: 'New leaf unfurling logged from phone',
        resolved: true,
        updatedAt: '2026-11-29T08:00:00Z',
      },
      {
        id: 'h_shared',
        ownerId: 'uid_alice',
        plantId: 'plant_1',
        eventDate: '2026-11-30',
        issueType: 'disease',
        severity: 'low',
        description: 'Leaf spot initial',
        resolved: false,
        updatedAt: '2026-11-30T08:00:00Z',
      },
    ];

    const { merged, conflictsResolved } = mergeLogsConflict(localLogs, remoteLogs);
    expect(conflictsResolved).toBe(1);
    expect(merged).toHaveLength(3);
    expect(merged.map((m) => m.id)).toContain('h_local_only');
    expect(merged.map((m) => m.id)).toContain('h_remote_only');
    expect(merged.find((m) => m.id === 'h_shared')?.resolved).toBe(true);

    const histA: TaskHistoryEntry[] = [
      {
        id: 'hist_1',
        ownerId: 'uid_alice',
        plantId: 'plant_1',
        taskId: 't_1',
        taskType: 'watering',
        outcome: 'completed',
        completedAt: '2026-12-01T08:00:00Z',
      },
    ];
    const histB: TaskHistoryEntry[] = [
      {
        id: 'hist_2',
        ownerId: 'uid_alice',
        plantId: 'plant_1',
        taskId: 't_2',
        taskType: 'pruning',
        outcome: 'skipped',
        completedAt: '2026-12-01T09:00:00Z',
      },
    ];
    const histMerge = mergeLogsConflict(histA, histB, taskHistoryFingerprint);
    expect(histMerge.merged).toHaveLength(2);
  });

  it('pre-fetches next 7 days into Dexie and evaluates local offline fallback reminders while honoring quiet hours', async () => {
    const uid = 'uid_alice';
    const sched = makeSchedule(uid, {
      quietHoursEnabled: true,
      quietHoursStart: '22:00',
      quietHoursEnd: '07:00',
      timezone: 'UTC',
    });

    const tasks: CareTask[] = [
      makeTask('t_today', { scheduledDate: '2026-12-01', recommendedTime: '08:00' }),
      makeTask('t_day6', { scheduledDate: '2026-12-07', recommendedTime: '09:00' }),
      makeTask('t_day10_outside_7d', { scheduledDate: '2026-12-11', recommendedTime: '09:00' }),
    ];

    const nowMorning = new Date('2026-12-01T08:15:00Z');
    const filtered7 = filterNextDaysTasks(tasks, '2026-12-01', 7);
    expect(filtered7.map((t) => t.id)).toEqual(['t_today', 't_day6']);

    const reminders = await prefetchNext7DaysToDexie(uid, tasks, sched, nowMorning, testDb);
    expect(reminders).toHaveLength(2);

    // Due at 08:15 UTC (outside quiet hours)
    const dueMorning = findDueLocalReminders(reminders, sched, nowMorning);
    expect(dueMorning).toHaveLength(1);
    expect(dueMorning[0].taskId).toBe('t_today');

    // Suppressed during quiet hours (23:15 UTC)
    const dueQuiet = findDueLocalReminders(reminders, sched, new Date('2026-12-01T23:15:00Z'));
    expect(dueQuiet).toHaveLength(0);

    // Snooze 1h calculation wraps cleanly
    const snoozed = computeSnooze1hDateAndTime(new Date('2026-12-01T23:30:00Z'), 'UTC');
    expect(snoozed).toEqual({ scheduledDate: '2026-12-02', recommendedTime: '00:30' });
  });

  it('preserves pending offline outbox records across snapshot mirrors via enqueueOutboxWrite + LWW', async () => {
    const uid = 'uid_alice';
    const task = makeTask('t_offline', { status: 'pending', updatedAt: '2026-12-01T06:00:00Z' });
    await mirrorOwnerCollectionsToDexie(uid, { careTasks: [task], todayDateStr: '2026-12-01' }, testDb);

    await applyLocalTaskActionToDexie(
      { ownerId: uid, taskId: 't_offline', action: 'done', nowMs: Date.parse('2026-12-01T09:00:00Z') },
      testDb,
    );
    await enqueueOutboxWrite(
      {
        ownerId: uid,
        entityType: 'healthHistory',
        operation: 'create',
        docId: 'h_offline_1',
        payload: {
          ownerId: uid,
          plantId: 'plant_1',
          eventDate: '2026-12-01',
          issueType: 'recovery_progress',
          severity: 'low',
          description: 'Offline note queued via enqueueOutboxWrite',
          resolved: true,
        },
        clientTimestampMs: Date.parse('2026-12-01T09:05:00Z'),
      },
      testDb,
    );

    // Remote still reports older 'pending' snapshot
    await mirrorOwnerCollectionsToDexie(
      uid,
      {
        careTasks: [{ ...task, status: 'pending', updatedAt: '2026-12-01T07:00:00Z' }],
        todayDateStr: '2026-12-01',
      },
      testDb,
    );

    const snap = await readOwnerOfflineSnapshot(uid, testDb);
    expect(snap.careTasks.find((t) => t.id === 't_offline')?.status).toBe('completed');
    expect(snap.outbox.some((o) => o.entityType === 'healthHistory' && o.docId === 'h_offline_1')).toBe(true);
  });
});
