import Dexie, { type Table } from 'dexie';
import type {
  CareTask,
  OutboxEntityType,
  OutboxMutationItem,
  Plant,
  PlantHealthEntry,
  TaskHistoryEntry,
  UserSchedule,
  WeatherAdjustmentRecord,
} from '../types.ts';
import {
  computeSnooze1hDateAndTime,
  extractTimestampMs,
  filterNextDaysTasks,
  mergeLogsConflict,
  resolveTaskConflict,
  sortOutboxChronologically,
  taskHistoryFingerprint,
} from './offlineSync.ts';
import { formatTime12h } from './timeFormat.ts';

export interface StoredPlantRecord extends Plant {
  updatedAtMs: number;
}

export interface StoredCareTaskRecord extends CareTask {
  updatedAtMs: number;
}

export interface StoredHealthEntryRecord extends PlantHealthEntry {
  updatedAtMs: number;
}

export interface StoredTaskHistoryRecord extends TaskHistoryEntry {
  completedAtMs: number;
}

export interface StoredWeatherAdjustmentRecord extends WeatherAdjustmentRecord {
  createdAtMs: number;
}

export interface SyncMetaRecord {
  ownerId: string;
  lastSyncedAt: string | null;
  lastPrefetchedAt: string | null;
  prefetchedDays: number;
  prefetchedTaskCount: number;
  lastConflictCount: number;
}

export interface ScheduledLocalReminder {
  id: string; // ownerId:taskId:scheduledDate:recommendedTime
  ownerId: string;
  taskId: string;
  plantId: string;
  plantName: string;
  taskType: CareTask['taskType'];
  scheduledDate: string;
  recommendedTime: string;
  instructions: string;
  firedAtMs?: number;
}

export class PlantifyOfflineDatabase extends Dexie {
  plants!: Table<StoredPlantRecord, string>;
  careTasks!: Table<StoredCareTaskRecord, string>;
  plantHealthHistory!: Table<StoredHealthEntryRecord, string>;
  taskHistory!: Table<StoredTaskHistoryRecord, string>;
  weatherAdjustments!: Table<StoredWeatherAdjustmentRecord, string>;
  outbox!: Table<OutboxMutationItem, number>;
  syncMeta!: Table<SyncMetaRecord, string>;
  scheduledReminders!: Table<ScheduledLocalReminder, string>;

  constructor(name = 'plantify_offline_v1', options?: ConstructorParameters<typeof Dexie>[1]) {
    super(name, options);
    this.version(1).stores({
      plants: 'id, ownerId, updatedAtMs',
      careTasks: 'id, ownerId, plantId, scheduledDate, status, updatedAtMs',
      plantHealthHistory: 'id, ownerId, plantId, eventDate, updatedAtMs',
      taskHistory: 'id, ownerId, plantId, taskId, completedAtMs',
      weatherAdjustments: 'id, ownerId, createdAtMs',
      outbox: '++seq, opId, ownerId, entityType, docId, status, clientTimestampMs',
      syncMeta: 'ownerId',
      scheduledReminders: 'id, ownerId, scheduledDate, recommendedTime, firedAtMs',
    });
  }
}

let sharedDb: PlantifyOfflineDatabase | null = null;

export function getOfflineDb(): PlantifyOfflineDatabase {
  if (!sharedDb) {
    sharedDb = new PlantifyOfflineDatabase();
  }
  return sharedDb;
}

export function resetSharedOfflineDbForTests(instance?: PlantifyOfflineDatabase | null): void {
  sharedDb = instance ?? null;
}

export async function clearOwnerOfflineData(ownerId: string, db = getOfflineDb()): Promise<void> {
  await Promise.all([
    db.plants.where('ownerId').equals(ownerId).delete(),
    db.careTasks.where('ownerId').equals(ownerId).delete(),
    db.plantHealthHistory.where('ownerId').equals(ownerId).delete(),
    db.taskHistory.where('ownerId').equals(ownerId).delete(),
    db.weatherAdjustments.where('ownerId').equals(ownerId).delete(),
    db.outbox.where('ownerId').equals(ownerId).delete(),
    db.syncMeta.where('ownerId').equals(ownerId).delete(),
    db.scheduledReminders.where('ownerId').equals(ownerId).delete(),
  ]);
}

export async function readOwnerOfflineSnapshot(ownerId: string, db = getOfflineDb()) {
  const [plants, careTasks, healthHistory, taskHistory, weatherAdjustments, outbox, syncMeta] =
    await Promise.all([
      db.plants.where('ownerId').equals(ownerId).toArray(),
      db.careTasks.where('ownerId').equals(ownerId).toArray(),
      db.plantHealthHistory.where('ownerId').equals(ownerId).toArray(),
      db.taskHistory.where('ownerId').equals(ownerId).toArray(),
      db.weatherAdjustments.where('ownerId').equals(ownerId).toArray(),
      db.outbox.where('ownerId').equals(ownerId).toArray(),
      db.syncMeta.get(ownerId),
    ]);

  return {
    plants,
    careTasks: careTasks.sort((a, b) =>
      `${a.scheduledDate} ${a.recommendedTime}`.localeCompare(`${b.scheduledDate} ${b.recommendedTime}`),
    ),
    healthHistory: healthHistory.sort((a, b) => b.eventDate.localeCompare(a.eventDate)),
    taskHistory,
    weatherAdjustments,
    outbox: sortOutboxChronologically(outbox),
    syncMeta: syncMeta || {
      ownerId,
      lastSyncedAt: null,
      lastPrefetchedAt: null,
      prefetchedDays: 7,
      prefetchedTaskCount: 0,
      lastConflictCount: 0,
    },
  };
}

/**
 * Mirrors remote Firestore state into Dexie while preserving unsynced local outbox mutations
 * using LWW for tasks and union-merge for logs.
 */
export async function mirrorOwnerCollectionsToDexie(
  ownerId: string,
  remote: {
    plants?: Plant[];
    careTasks?: CareTask[];
    healthHistory?: PlantHealthEntry[];
    taskHistory?: TaskHistoryEntry[];
    weatherAdjustments?: WeatherAdjustmentRecord[];
    todayDateStr?: string;
  },
  db = getOfflineDb(),
): Promise<{ conflictCount: number; prefetchedTaskCount: number }> {
  let conflictCount = 0;
  let prefetchedTaskCount = 0;
  const nowIso = new Date().toISOString();

  await db.transaction(
    'rw',
    [
      db.plants,
      db.careTasks,
      db.plantHealthHistory,
      db.taskHistory,
      db.weatherAdjustments,
      db.outbox,
      db.syncMeta,
      db.scheduledReminders,
    ],
    async () => {
      const pendingOutbox = await db.outbox
        .where('ownerId')
        .equals(ownerId)
        .filter((o) => o.status !== 'syncing')
        .toArray();
      const pendingTaskIds = new Set(
        pendingOutbox.filter((o) => o.entityType === 'careTask').map((o) => o.docId),
      );
      const pendingPlantIds = new Set(
        pendingOutbox.filter((o) => o.entityType === 'plant').map((o) => o.docId),
      );

      if (remote.plants) {
        const localPlants = await db.plants.where('ownerId').equals(ownerId).toArray();
        const localMap = new Map(localPlants.map((p) => [p.id, p]));
        const nextRows: StoredPlantRecord[] = [];
        const seen = new Set<string>();

        for (const rp of remote.plants) {
          seen.add(rp.id);
          const lp = localMap.get(rp.id);
          const rTs = extractTimestampMs(rp.updatedAt) || Date.now();
          if (lp && (pendingPlantIds.has(rp.id) || lp.updatedAtMs > rTs)) {
            nextRows.push(lp);
          } else {
            nextRows.push({ ...rp, updatedAtMs: rTs });
          }
        }
        // Keep locally-created offline plants waiting in outbox
        for (const lp of localPlants) {
          if (!seen.has(lp.id) && pendingPlantIds.has(lp.id)) {
            nextRows.push(lp);
          }
        }
        await db.plants.where('ownerId').equals(ownerId).delete();
        if (nextRows.length > 0) await db.plants.bulkPut(nextRows);
      }

      if (remote.careTasks) {
        const localTasks = await db.careTasks.where('ownerId').equals(ownerId).toArray();
        const localMap = new Map(localTasks.map((t) => [t.id, t]));
        const nextTasks: StoredCareTaskRecord[] = [];
        const seen = new Set<string>();

        for (const rt of remote.careTasks) {
          seen.add(rt.id);
          const remoteTs = extractTimestampMs(rt.updatedAt) || Date.now();
          const remoteRow: StoredCareTaskRecord = { ...rt, updatedAtMs: remoteTs };
          const localRow = localMap.get(rt.id);
          if (localRow && (pendingTaskIds.has(rt.id) || localRow.updatedAtMs !== remoteTs)) {
            const res = resolveTaskConflict(localRow, remoteRow);
            if (res.hadConflict) conflictCount++;
            nextTasks.push({
              ...res.resolved,
              updatedAtMs: res.resolved.updatedAtMs ?? Math.max(localRow.updatedAtMs, remoteTs),
            });
          } else {
            nextTasks.push(remoteRow);
          }
        }

        for (const lt of localTasks) {
          if (!seen.has(lt.id) && pendingTaskIds.has(lt.id)) {
            nextTasks.push(lt);
          }
        }

        await db.careTasks.where('ownerId').equals(ownerId).delete();
        if (nextTasks.length > 0) await db.careTasks.bulkPut(nextTasks);

        // Pre-fetch next 7 days into scheduledReminders while preserving firedAtMs flags
        if (remote.todayDateStr) {
          const next7 = filterNextDaysTasks(
            nextTasks.filter((t) => t.status === 'pending' || t.status === 'snoozed'),
            remote.todayDateStr,
            7,
          );
          prefetchedTaskCount = next7.length;
          const existingReminders = await db.scheduledReminders.where('ownerId').equals(ownerId).toArray();
          const firedMap = new Map(existingReminders.map((r) => [r.id, r.firedAtMs]));

          await db.scheduledReminders.where('ownerId').equals(ownerId).delete();
          if (next7.length > 0) {
            await db.scheduledReminders.bulkPut(
              next7.map((task) => {
                const rid = `${ownerId}:${task.id}:${task.scheduledDate}:${task.recommendedTime}`;
                return {
                  id: rid,
                  ownerId,
                  taskId: task.id,
                  plantId: task.plantId,
                  plantName: task.plantName,
                  taskType: task.taskType,
                  scheduledDate: task.scheduledDate,
                  recommendedTime: task.recommendedTime,
                  instructions: task.instructions,
                  firedAtMs: firedMap.get(rid),
                };
              }),
            );
          }
        }
      }

      if (remote.healthHistory) {
        const localHealth = await db.plantHealthHistory.where('ownerId').equals(ownerId).toArray();
        const remoteHealth: StoredHealthEntryRecord[] = remote.healthHistory.map((h) => ({
          ...h,
          updatedAtMs: extractTimestampMs(h.updatedAt) || extractTimestampMs(h.createdAt) || Date.now(),
        }));
        const { merged, conflictsResolved } = mergeLogsConflict(localHealth, remoteHealth);
        conflictCount += conflictsResolved;
        await db.plantHealthHistory.where('ownerId').equals(ownerId).delete();
        if (merged.length > 0) await db.plantHealthHistory.bulkPut(merged);
      }

      if (remote.taskHistory) {
        const localHist = await db.taskHistory.where('ownerId').equals(ownerId).toArray();
        const remoteHist: StoredTaskHistoryRecord[] = remote.taskHistory.map((h) => ({
          ...h,
          completedAtMs: extractTimestampMs(h.completedAt) || Date.now(),
        }));
        const { merged, conflictsResolved } = mergeLogsConflict(
          localHist,
          remoteHist,
          taskHistoryFingerprint,
        );
        conflictCount += conflictsResolved;
        await db.taskHistory.where('ownerId').equals(ownerId).delete();
        if (merged.length > 0) await db.taskHistory.bulkPut(merged);
      }

      if (remote.weatherAdjustments) {
        const localAdj = await db.weatherAdjustments.where('ownerId').equals(ownerId).toArray();
        const remoteAdj: StoredWeatherAdjustmentRecord[] = remote.weatherAdjustments.map((w) => ({
          ...w,
          createdAtMs: extractTimestampMs(w.createdAt) || Date.now(),
        }));
        const { merged, conflictsResolved } = mergeLogsConflict(localAdj, remoteAdj);
        conflictCount += conflictsResolved;
        await db.weatherAdjustments.where('ownerId').equals(ownerId).delete();
        if (merged.length > 0) await db.weatherAdjustments.bulkPut(merged);
      }

      const prevMeta = await db.syncMeta.get(ownerId);
      await db.syncMeta.put({
        ownerId,
        lastSyncedAt: prevMeta?.lastSyncedAt || nowIso,
        lastPrefetchedAt: remote.todayDateStr ? nowIso : prevMeta?.lastPrefetchedAt || null,
        prefetchedDays: 7,
        prefetchedTaskCount:
          remote.todayDateStr ? prefetchedTaskCount : prevMeta?.prefetchedTaskCount || 0,
        lastConflictCount: conflictCount,
      });
    },
  );

  return { conflictCount, prefetchedTaskCount };
}

export async function enqueueOutboxWrite(
  params: {
    opId?: string;
    ownerId: string;
    entityType: OutboxEntityType;
    operation: 'create' | 'update' | 'delete';
    docId: string;
    payload: Record<string, unknown>;
    clientTimestampMs?: number;
  },
  db = getOfflineDb(),
): Promise<OutboxMutationItem> {
  const ts = params.clientTimestampMs ?? Date.now();
  const item: OutboxMutationItem = {
    opId: params.opId || `op_${ts}_${Math.random().toString(36).slice(2, 8)}`,
    ownerId: params.ownerId,
    entityType: params.entityType,
    operation: params.operation,
    docId: params.docId,
    payload: params.payload,
    clientTimestampMs: ts,
    status: 'pending',
    attempts: 0,
    createdAtMs: ts,
  };

  await db.outbox.add(item);
  return item;
}

export async function applyLocalTaskActionToDexie(
  params: {
    ownerId: string;
    taskId: string;
    action: 'done' | 'snooze_1h' | 'skip' | 'reschedule';
    newDate?: string;
    newTime?: string;
    notes?: string;
    timezone?: string;
    nowMs?: number;
  },
  db = getOfflineDb(),
): Promise<{ updatedTask: StoredCareTaskRecord | null; historyEntry: StoredTaskHistoryRecord | null }> {
  const nowMs = params.nowMs ?? Date.now();
  const existing = await db.careTasks.get(params.taskId);
  if (!existing || existing.ownerId !== params.ownerId) {
    return { updatedTask: null, historyEntry: null };
  }

  let status: CareTask['status'] = existing.status;
  let scheduledDate = existing.scheduledDate;
  let recommendedTime = existing.recommendedTime;
  let rescheduleReason = existing.rescheduleReason || '';
  let histOutcome: TaskHistoryEntry['outcome'] | null = null;

  if (params.action === 'done') {
    status = 'completed';
    rescheduleReason = existing.rescheduleReason || 'Completed by user.';
    histOutcome = 'completed';
  } else if (params.action === 'skip') {
    status = 'skipped';
    rescheduleReason = 'Skipped by user; next cycle will proceed without double watering.';
    histOutcome = 'skipped';
  } else if (params.action === 'snooze_1h') {
    const snoozed = computeSnooze1hDateAndTime(new Date(nowMs), params.timezone);
    status = 'snoozed';
    scheduledDate = snoozed.scheduledDate;
    recommendedTime = snoozed.recommendedTime;
    rescheduleReason = `Snoozed 1h to ${scheduledDate} at ${formatTime12h(recommendedTime)}.`;
    histOutcome = 'snoozed';
  } else if (params.action === 'reschedule') {
    status = 'pending';
    scheduledDate = params.newDate || existing.scheduledDate;
    recommendedTime = params.newTime || existing.recommendedTime;
    rescheduleReason = `Rescheduled to ${scheduledDate} at ${formatTime12h(recommendedTime)}.`;
  }

  const updatedTask: StoredCareTaskRecord = {
    ...existing,
    status,
    scheduledDate,
    recommendedTime,
    rescheduleReason,
    updatedAtMs: nowMs,
  };

  let historyEntry: StoredTaskHistoryRecord | null = null;
  if (histOutcome) {
    historyEntry = {
      id: `hist_${nowMs}_${Math.random().toString(36).slice(2, 8)}`,
      ownerId: params.ownerId,
      plantId: existing.plantId,
      taskId: existing.id,
      taskType: existing.taskType,
      outcome: histOutcome,
      notes: (params.notes || '').slice(0, 500),
      completedAt: new Date(nowMs).toISOString(),
      completedAtMs: nowMs,
    };
  }

  await db.transaction('rw', [db.careTasks, db.taskHistory, db.outbox, db.scheduledReminders], async () => {
    await db.careTasks.put(updatedTask);
    await enqueueOutboxWrite(
      {
        ownerId: params.ownerId,
        entityType: 'careTask',
        operation: 'update',
        docId: existing.id,
        payload: {
          plantId: existing.plantId,
          taskType: existing.taskType,
          status,
          scheduledDate,
          recommendedTime,
          rescheduleReason,
        },
        clientTimestampMs: nowMs,
      },
      db,
    );

    // Keep scheduledReminders aligned with local Done/Skip/Snooze/Reschedule actions
    const matchingReminders = await db.scheduledReminders
      .where('ownerId')
      .equals(params.ownerId)
      .filter((r) => r.taskId === existing.id)
      .toArray();
    if (matchingReminders.length > 0) {
      await db.scheduledReminders.bulkDelete(matchingReminders.map((r) => r.id));
    }
    if (params.action === 'snooze_1h' || params.action === 'reschedule') {
      const nextReminderId = `${params.ownerId}:${existing.id}:${scheduledDate}:${recommendedTime}`;
      await db.scheduledReminders.put({
        id: nextReminderId,
        ownerId: params.ownerId,
        taskId: existing.id,
        plantId: existing.plantId,
        plantName: existing.plantName,
        taskType: existing.taskType,
        scheduledDate,
        recommendedTime,
        instructions: existing.instructions,
        firedAtMs: undefined,
      });
    }

    if (historyEntry) {
      await db.taskHistory.put(historyEntry);
      await enqueueOutboxWrite(
        {
          ownerId: params.ownerId,
          entityType: 'taskHistory',
          operation: 'create',
          docId: historyEntry.id,
          payload: {
            ownerId: historyEntry.ownerId,
            plantId: historyEntry.plantId,
            taskId: historyEntry.taskId,
            taskType: historyEntry.taskType,
            outcome: historyEntry.outcome,
            notes: historyEntry.notes || '',
          },
          clientTimestampMs: nowMs,
        },
        db,
      );
    }
  });

  return { updatedTask, historyEntry };
}

export async function flushOutboxQueue(
  ownerId: string,
  executor: (item: OutboxMutationItem) => Promise<{ conflictDetected?: boolean } | void>,
  db = getOfflineDb(),
): Promise<{
  syncedCount: number;
  failedCount: number;
  conflictCount: number;
  remainingCount: number;
}> {
  const pending = sortOutboxChronologically(
    await db.outbox
      .where('ownerId')
      .equals(ownerId)
      .filter((o) => o.status === 'pending' || o.status === 'failed')
      .toArray(),
  );

  let syncedCount = 0;
  let failedCount = 0;
  let conflictCount = 0;

  for (const item of pending) {
    if (!item.seq) continue;
    await db.outbox.update(item.seq, { status: 'syncing' });
    try {
      const res = await executor(item);
      if (res && res.conflictDetected) conflictCount++;
      await db.outbox.delete(item.seq);
      syncedCount++;
    } catch (err) {
      failedCount++;
      const msg = err instanceof Error ? err.message : String(err);
      await db.outbox.update(item.seq, {
        status: 'failed',
        attempts: item.attempts + 1,
        lastError: msg.slice(0, 240),
      });
    }
  }

  const remainingCount = await db.outbox.where('ownerId').equals(ownerId).count();
  const prevMeta = await db.syncMeta.get(ownerId);
  const nowIso = new Date().toISOString();
  await db.syncMeta.put({
    ownerId,
    lastSyncedAt: syncedCount > 0 || remainingCount === 0 ? nowIso : prevMeta?.lastSyncedAt || null,
    lastPrefetchedAt: prevMeta?.lastPrefetchedAt || null,
    prefetchedDays: prevMeta?.prefetchedDays ?? 7,
    prefetchedTaskCount: prevMeta?.prefetchedTaskCount ?? 0,
    lastConflictCount: (prevMeta?.lastConflictCount || 0) + conflictCount,
  });

  return { syncedCount, failedCount, conflictCount, remainingCount };
}

export async function prefetchNext7DaysToDexie(
  ownerId: string,
  tasks: CareTask[],
  schedule?: UserSchedule | null,
  now = new Date(),
  db = getOfflineDb(),
): Promise<ScheduledLocalReminder[]> {
  const tz = schedule?.timezone || Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  let todayStr = now.toISOString().slice(0, 10);
  try {
    todayStr = new Intl.DateTimeFormat('en-CA', {
      timeZone: tz,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(now);
  } catch {
    // keep UTC ISO slice fallback
  }

  const upcoming = filterNextDaysTasks(
    tasks.filter((t) => t.status === 'pending' || t.status === 'snoozed'),
    todayStr,
    7,
  );

  const existing = await db.scheduledReminders.where('ownerId').equals(ownerId).toArray();
  const firedMap = new Map(existing.map((r) => [r.id, r.firedAtMs]));

  const rows: ScheduledLocalReminder[] = upcoming.map((task) => {
    const id = `${ownerId}:${task.id}:${task.scheduledDate}:${task.recommendedTime}`;
    return {
      id,
      ownerId,
      taskId: task.id,
      plantId: task.plantId,
      plantName: task.plantName,
      taskType: task.taskType,
      scheduledDate: task.scheduledDate,
      recommendedTime: task.recommendedTime,
      instructions: task.instructions,
      firedAtMs: firedMap.get(id),
    };
  });

  await db.transaction('rw', [db.scheduledReminders, db.syncMeta], async () => {
    await db.scheduledReminders.where('ownerId').equals(ownerId).delete();
    if (rows.length > 0) await db.scheduledReminders.bulkPut(rows);
    const prevMeta = await db.syncMeta.get(ownerId);
    await db.syncMeta.put({
      ownerId,
      lastSyncedAt: prevMeta?.lastSyncedAt || new Date(now.getTime()).toISOString(),
      lastPrefetchedAt: new Date(now.getTime()).toISOString(),
      prefetchedDays: 7,
      prefetchedTaskCount: rows.length,
      lastConflictCount: prevMeta?.lastConflictCount || 0,
    });
  });

  return rows;
}
