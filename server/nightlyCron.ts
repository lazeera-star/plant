import {
  formatLocalDate,
  scheduleGardenHorizon,
  type GardenScheduleResult,
} from '../src/lib/scheduler.ts';
import type {
  CareTask,
  DailyWeatherForecast,
  Plant,
  PlantCareProfile,
  PlantHealthEntry,
  UserSchedule,
} from '../src/types.ts';
import { BoundedTtlCache } from './boundedCache.ts';
import { fetchOpenMeteoForecast } from './weather.ts';

export interface UserPlanningSnapshot {
  ownerId: string;
  city?: string;
  latitude?: number;
  longitude?: number;
  schedule: UserSchedule;
  plants: Plant[];
  careProfiles: Record<string, PlantCareProfile>;
  existingTasks: CareTask[];
  healthHistory: PlantHealthEntry[];
  weatherDaily?: DailyWeatherForecast[];
  lastPlannedAt?: string;
  latestResult?: GardenScheduleResult;
}

const SNAPSHOT_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days
const MAX_ACTIVE_SNAPSHOTS = 500;
const activeSnapshots = new BoundedTtlCache<string, UserPlanningSnapshot>({
  maxEntries: MAX_ACTIVE_SNAPSHOTS,
  defaultTtlMs: SNAPSHOT_TTL_MS,
});

let cronTimer: ReturnType<typeof setTimeout> | null = null;
let lastCronRunAt: string | null = null;
let nextCronRunAt: string | null = null;
let lastUsersReplanned = 0;

export function clearNightlyPlannerSnapshotsForTests(): void {
  activeSnapshots.clear();
  lastCronRunAt = null;
  lastUsersReplanned = 0;
}

export function registerUserPlanningSnapshot(snapshot: UserPlanningSnapshot): void {
  if (!snapshot.ownerId || !snapshot.schedule) return;
  activeSnapshots.set(snapshot.ownerId, snapshot, SNAPSHOT_TTL_MS);
}

export function getUserLatestReplannedResult(uid: string): UserPlanningSnapshot | undefined {
  return activeSnapshots.get(uid);
}

export async function runNightlyReplanCycle(referenceDate = new Date()): Promise<{
  ranAt: string;
  usersProcessed: number;
  horizonDays: number;
}> {
  const ranAt = referenceDate.toISOString();
  let processed = 0;

  for (const [uid, snap] of activeSnapshots.entries()) {
    try {
      let weatherDaily = snap.weatherDaily;
      if (snap.city || (typeof snap.latitude === 'number' && typeof snap.longitude === 'number')) {
        try {
          const fresh = await fetchOpenMeteoForecast({
            city: snap.city,
            lat: snap.latitude,
            lon: snap.longitude,
            timezone: snap.schedule.timezone,
            forceRefresh: true,
          });
          weatherDaily = fresh.daily;
        } catch {
          // Retain last known weather forecast if Open-Meteo is temporarily unreachable
        }
      }

      const todayStr = formatLocalDate(referenceDate, snap.schedule.timezone);
      const result = scheduleGardenHorizon({
        ownerId: uid,
        plants: snap.plants,
        careProfiles: snap.careProfiles,
        schedule: snap.schedule,
        existingTasks: snap.existingTasks.filter((t) => t.status === 'completed' || t.status === 'skipped'),
        healthHistory: snap.healthHistory,
        weatherDaily,
        todayStr,
        horizonDays: 14,
      });

      activeSnapshots.set(
        uid,
        {
          ...snap,
          weatherDaily,
          lastPlannedAt: ranAt,
          latestResult: result,
        },
        SNAPSHOT_TTL_MS,
      );
      processed++;
    } catch {
      // Isolate per-user planning failure so other users still replan cleanly
    }
  }

  lastCronRunAt = ranAt;
  lastUsersReplanned = processed;
  return { ranAt, usersProcessed: processed, horizonDays: 14 };
}

export function computeMsUntilNextNightlyRun(now = new Date(), targetHour = 2): number {
  const next = new Date(now.getTime());
  next.setHours(targetHour, 0, 0, 0);
  if (next.getTime() <= now.getTime()) {
    next.setDate(next.getDate() + 1);
  }
  return Math.max(60_000, next.getTime() - now.getTime());
}

export function startNightlyPlannerCron(): void {
  if (cronTimer) return;

  const scheduleNext = () => {
    const now = new Date();
    const delayMs = computeMsUntilNextNightlyRun(now, 2);
    nextCronRunAt = new Date(now.getTime() + delayMs).toISOString();
    cronTimer = setTimeout(() => {
      cronTimer = null;
      void runNightlyReplanCycle(new Date()).finally(() => {
        scheduleNext();
      });
    }, delayMs);
    if (typeof cronTimer.unref === 'function') {
      cronTimer.unref();
    }
  };

  scheduleNext();
}

export function stopNightlyPlannerCron(): void {
  if (cronTimer) {
    clearTimeout(cronTimer);
    cronTimer = null;
  }
  nextCronRunAt = null;
}

export function getNightlyCronStatus() {
  return {
    active: Boolean(cronTimer),
    horizonDays: 14,
    lastRunAt: lastCronRunAt,
    nextRunAt: nextCronRunAt,
    registeredUsers: activeSnapshots.size,
    lastUsersReplanned,
  };
}
