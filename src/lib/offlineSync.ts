import { addDays, isTimeWithinQuietHours } from './scheduler.ts';
import type {
  CareTask,
  OutboxMutationItem,
  PlantHealthEntry,
  TaskHistoryEntry,
  UserSchedule,
  WeatherAdjustmentRecord,
} from '../types.ts';

export type TaskConflictCandidate = CareTask & {
  updatedAtMs?: number;
};

export interface ConflictResolutionResult<T> {
  winner: 'local' | 'remote' | 'equal';
  resolved: T;
  hadConflict: boolean;
}

const STATUS_PRECEDENCE: Record<CareTask['status'], number> = {
  completed: 5,
  skipped: 4,
  snoozed: 3,
  overdue: 2,
  pending: 1,
};

export function extractTimestampMs(value: unknown): number {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value;
  }
  if (typeof value === 'string' && value.trim()) {
    const parsed = Date.parse(value);
    if (!Number.isNaN(parsed)) return parsed;
  }
  if (value && typeof value === 'object') {
    const rec = value as { toMillis?: () => number; seconds?: number; nanoseconds?: number };
    if (typeof rec.toMillis === 'function') {
      try {
        const ms = rec.toMillis();
        if (Number.isFinite(ms)) return ms;
      } catch {
        // ignore
      }
    }
    if (typeof rec.seconds === 'number' && Number.isFinite(rec.seconds)) {
      const nanoMs = typeof rec.nanoseconds === 'number' ? Math.floor(rec.nanoseconds / 1_000_000) : 0;
      return rec.seconds * 1000 + nanoMs;
    }
  }
  return 0;
}

/**
 * Last-Write-Wins (LWW) conflict resolution by timestamp for CareTask state.
 * Tie-breaker prefers higher completion permanence (completed > skipped > snoozed > overdue > pending).
 */
export function resolveTaskConflict(
  local: TaskConflictCandidate,
  remote: TaskConflictCandidate,
): ConflictResolutionResult<TaskConflictCandidate> {
  const localTs = local.updatedAtMs ?? extractTimestampMs(local.updatedAt);
  const remoteTs = remote.updatedAtMs ?? extractTimestampMs(remote.updatedAt);

  const differs =
    local.status !== remote.status ||
    local.scheduledDate !== remote.scheduledDate ||
    local.recommendedTime !== remote.recommendedTime;

  if (localTs > remoteTs) {
    return {
      winner: 'local',
      resolved: { ...remote, ...local, updatedAtMs: localTs },
      hadConflict: differs,
    };
  }
  if (remoteTs > localTs) {
    return {
      winner: 'remote',
      resolved: { ...local, ...remote, updatedAtMs: remoteTs },
      hadConflict: differs,
    };
  }

  // Exact timestamp tie: prefer stronger status transition
  const localRank = STATUS_PRECEDENCE[local.status] || 0;
  const remoteRank = STATUS_PRECEDENCE[remote.status] || 0;
  if (localRank > remoteRank) {
    return {
      winner: 'local',
      resolved: { ...remote, ...local, updatedAtMs: localTs },
      hadConflict: differs,
    };
  }
  if (remoteRank > localRank) {
    return {
      winner: 'remote',
      resolved: { ...local, ...remote, updatedAtMs: remoteTs },
      hadConflict: differs,
    };
  }

  return {
    winner: 'equal',
    resolved: { ...remote, updatedAtMs: Math.max(localTs, remoteTs) },
    hadConflict: false,
  };
}

export interface MergeableLogBase {
  id: string;
  updatedAt?: unknown;
  updatedAtMs?: number;
  createdAt?: unknown;
  completedAt?: unknown;
}

/**
 * Conflict-free union merge for append-only or editable logs (taskHistory, plantHealthHistory, weatherAdjustmentLogs).
 * - Preserves all unique log records from both local and remote sources.
 * - Deduplicates matching IDs (or matching semantic fingerprint if provided) picking the latest timestamp for mutable fields.
 */
export function mergeLogsConflict<T extends MergeableLogBase>(
  localLogs: T[],
  remoteLogs: T[],
  fingerprintFn?: (item: T) => string,
): { merged: T[]; conflictsResolved: number } {
  const byKey = new Map<string, T>();
  let conflictsResolved = 0;

  const getItemTs = (item: T): number =>
    item.updatedAtMs ??
    Math.max(
      extractTimestampMs(item.updatedAt),
      extractTimestampMs(item.completedAt),
      extractTimestampMs(item.createdAt),
    );

  const ingest = (list: T[]) => {
    for (const item of list) {
      const key = item.id || (fingerprintFn ? fingerprintFn(item) : '');
      if (!key) continue;
      const existing = byKey.get(key);
      if (!existing) {
        byKey.set(key, item);
        continue;
      }
      const existingTs = getItemTs(existing);
      const nextTs = getItemTs(item);
      if (nextTs > existingTs) {
        byKey.set(key, { ...existing, ...item });
        conflictsResolved++;
      } else if (existingTs === nextTs && JSON.stringify(existing) !== JSON.stringify(item)) {
        byKey.set(key, { ...item, ...existing });
        conflictsResolved++;
      }
    }
  };

  ingest(remoteLogs);
  ingest(localLogs);

  const merged = Array.from(byKey.values()).sort((a, b) => getItemTs(b) - getItemTs(a));
  return { merged, conflictsResolved };
}

export function taskHistoryFingerprint(entry: TaskHistoryEntry): string {
  const ts = extractTimestampMs(entry.completedAt);
  const bucket = ts > 0 ? Math.floor(ts / 60_000) : 0;
  return `${entry.ownerId}:${entry.taskId}:${entry.outcome}:${bucket}`;
}

export function healthHistoryFingerprint(entry: PlantHealthEntry): string {
  return `${entry.ownerId}:${entry.plantId}:${entry.eventDate}:${entry.issueType}:${entry.description.slice(0, 48)}`;
}

export function weatherAdjustmentFingerprint(entry: WeatherAdjustmentRecord): string {
  return `${entry.ownerId}:${entry.plantId}:${entry.action}:${entry.originalDate}:${entry.adjustedDate}`;
}

export function filterNextDaysTasks(
  tasks: CareTask[],
  startDateStr: string,
  days = 7,
): CareTask[] {
  const endDateStr = addDays(startDateStr, Math.max(0, days - 1));
  return tasks
    .filter((t) => t.scheduledDate >= startDateStr && t.scheduledDate <= endDateStr)
    .sort((a, b) =>
      `${a.scheduledDate} ${a.recommendedTime}`.localeCompare(`${b.scheduledDate} ${b.recommendedTime}`),
    );
}

export function sortOutboxChronologically(items: OutboxMutationItem[]): OutboxMutationItem[] {
  return [...items].sort((a, b) => {
    if (a.clientTimestampMs !== b.clientTimestampMs) {
      return a.clientTimestampMs - b.clientTimestampMs;
    }
    return (a.seq || 0) - (b.seq || 0);
  });
}

export function computeSnooze1hDateAndTime(
  now = new Date(),
  timezone?: string,
): { scheduledDate: string; recommendedTime: string } {
  const target = new Date(now.getTime() + 60 * 60 * 1000);
  const tz = timezone || 'UTC';
  try {
    const dateParts = new Intl.DateTimeFormat('en-CA', {
      timeZone: tz,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).formatToParts(target);
    const get = (t: string) => dateParts.find((p) => p.type === t)?.value || '00';
    const hour = get('hour') === '24' ? '00' : get('hour');
    return {
      scheduledDate: `${get('year')}-${get('month')}-${get('day')}`,
      recommendedTime: `${hour}:${get('minute')}`,
    };
  } catch {
    return {
      scheduledDate: target.toISOString().slice(0, 10),
      recommendedTime: target.toISOString().slice(11, 16),
    };
  }
}

export function isLocalTimeQuietHours(hhmm: string, schedule?: UserSchedule | null): boolean {
  if (!schedule?.quietHoursEnabled) return false;
  return isTimeWithinQuietHours(hhmm, schedule.quietHoursStart || '22:30', schedule.quietHoursEnd || '07:00');
}
