import {
  addDays,
  getAvailableSlotsForDate,
  getDayOfWeek,
} from './scheduler.ts';
import { pickSmartFreeTimeSlotForTask } from './smartWateringEngine.ts';
import { getLocalTodayYYYYMMDD } from './supabase.ts';
import type {
  CareTask,
  Plant,
  PlantCareProfile,
  SupportedLanguage,
  TaskHistoryEntry,
  TaskType,
  UserSchedule,
} from '../types.ts';

export type CalendarDotCategory = 'water' | 'fertilize' | 'prune' | 'mist' | 'repot' | 'pest';
export type CalendarTaskFilter = 'all' | CalendarDotCategory;

export const PRIMARY_CALENDAR_TASK_TYPES = [
  'watering',
  'fertilizing',
  'pruning',
  'misting',
  'repotting',
  'pest_inspection',
] as const;

export type PrimaryCalendarTaskType = (typeof PRIMARY_CALENDAR_TASK_TYPES)[number];

export const DEFAULT_CARE_INTERVALS: Record<PrimaryCalendarTaskType, number> = {
  watering: 7,
  fertilizing: 30,
  pruning: 45,
  misting: 4,
  repotting: 180,
  pest_inspection: 14,
};

export interface CareTaskSnoozeRecord {
  scheduledDate: string;
  recommendedTime?: string;
  snoozed?: boolean;
  snoozeLabel?: string;
  updatedAt?: string;
}

export interface PlantCareScheduleExtras {
  fertilizingIntervalDays?: number;
  pruningIntervalDays?: number;
  mistingIntervalDays?: number;
  repottingMonths?: number;
  pestInspectionDays?: number;
  humidity?: string;
  plantCategory?: string;
  lastWateredDate?: string;
  lastWateredAt?: string;
  lastFertilizedDate?: string;
  lastPrunedDate?: string;
  lastMistedDate?: string;
  lastRepottedDate?: string;
  lastPestCheckDate?: string;
  careNextDueDates?: Partial<Record<TaskType, string>>;
  careSnoozes?: Partial<Record<TaskType, CareTaskSnoozeRecord>>;
}

export interface CalendarGridCell {
  date: string; // YYYY-MM-DD
  dayNumber: number;
  inCurrentMonth: boolean;
}

export interface CalendarDayMarker {
  taskId: string;
  plantId: string;
  plantName: string;
  plantPhoto?: string;
  taskType: TaskType;
  color: CalendarDotCategory;
  status: CareTask['status'];
}

export interface CalendarDaySummary {
  date: string;
  totalCount: number;
  pendingCount: number;
  completedCount: number;
  visibleMarkers: CalendarDayMarker[];
  overflowCount: number;
  hasOverdue: boolean;
  allDone: boolean;
}

export interface MergedPlantDayGroup {
  key: string;
  plantId: string;
  plantName: string;
  plantPhoto?: string;
  roomLocation?: string;
  scheduledDate: string;
  recommendedTime: string;
  tasks: CareTask[];
  allCompleted: boolean;
  hasOverdue: boolean;
  pendingCount: number;
}

function getLocaleTag(language: SupportedLanguage): string {
  return language === 'hi' ? 'hi-IN' : 'en-US';
}

export function getYearMonthFromDate(dateStr: string): string {
  if (/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
    return dateStr.slice(0, 7);
  }
  return getLocalTodayYYYYMMDD().slice(0, 7);
}

export function stepYearMonth(yearMonth: string, deltaMonths: number): string {
  const match = /^(\d{4})-(\d{2})$/.exec(yearMonth.trim());
  const baseYear = match ? Number(match[1]) : 2026;
  const baseMonth = match ? Number(match[2]) : 1; // 1..12
  const totalMonths = baseYear * 12 + (baseMonth - 1) + Math.trunc(deltaMonths);
  const nextYear = Math.floor(totalMonths / 12);
  const nextMonthIndex = ((totalMonths % 12) + 12) % 12; // 0..11
  return `${nextYear}-${String(nextMonthIndex + 1).padStart(2, '0')}`;
}

export function formatMonthYearTitle(yearMonth: string, language: SupportedLanguage): string {
  const match = /^(\d{4})-(\d{2})$/.exec(yearMonth.trim());
  if (!match) return yearMonth;
  const y = Number(match[1]);
  const m = Number(match[2]);
  const utcMidMonth = new Date(Date.UTC(y, m - 1, 15, 12, 0, 0));
  return new Intl.DateTimeFormat(getLocaleTag(language), {
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(utcMidMonth);
}

export function formatFullDayTitle(dateStr: string, language: SupportedLanguage): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr.trim());
  if (!match) return dateStr;
  const y = Number(match[1]);
  const m = Number(match[2]);
  const d = Number(match[3]);
  const utcMidDay = new Date(Date.UTC(y, m - 1, d, 12, 0, 0));
  return new Intl.DateTimeFormat(getLocaleTag(language), {
    weekday: 'long',
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  }).format(utcMidDay);
}

export function formatShortDateLabel(dateStr: string, language: SupportedLanguage): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr.trim());
  if (!match) return dateStr;
  const y = Number(match[1]);
  const m = Number(match[2]);
  const d = Number(match[3]);
  const utcMidDay = new Date(Date.UTC(y, m - 1, d, 12, 0, 0));
  return new Intl.DateTimeFormat(getLocaleTag(language), {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  }).format(utcMidDay);
}

export function formatShortWeekdayLabel(dateStr: string, language: SupportedLanguage): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr.trim());
  if (!match) return dateStr;
  const y = Number(match[1]);
  const m = Number(match[2]);
  const d = Number(match[3]);
  const utcMidDay = new Date(Date.UTC(y, m - 1, d, 12, 0, 0));
  return new Intl.DateTimeFormat(getLocaleTag(language), {
    weekday: 'short',
    timeZone: 'UTC',
  }).format(utcMidDay);
}

/**
 * Returns 7 localized weekday names starting at Sunday (index 0) .. Saturday (index 6).
 */
export function getLocalizedWeekdaysShort(language: SupportedLanguage): string[] {
  // 2026-12-06 is a known Sunday in UTC.
  const fmt = new Intl.DateTimeFormat(getLocaleTag(language), {
    weekday: 'short',
    timeZone: 'UTC',
  });
  return Array.from({ length: 7 }, (_, idx) => fmt.format(new Date(Date.UTC(2026, 11, 6 + idx, 12, 0, 0))));
}

/**
 * Builds a complete Sunday-to-Saturday month grid (35 or 42 cells) with leading and trailing
 * neighboring-month dates marked `inCurrentMonth: false`.
 */
export function buildMonthGridDates(yearMonth: string): CalendarGridCell[] {
  const match = /^(\d{4})-(\d{2})$/.exec(yearMonth.trim());
  const y = match ? Number(match[1]) : 2026;
  const m = match ? Number(match[2]) : 12;

  const firstOfMonth = `${y}-${String(m).padStart(2, '0')}-01`;
  const startOffset = getDayOfWeek(firstOfMonth); // 0=Sun .. 6=Sat
  const daysInMonth = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const totalRows = Math.ceil((startOffset + daysInMonth) / 7);
  const totalCells = totalRows * 7;
  const gridStart = addDays(firstOfMonth, -startOffset);

  return Array.from({ length: totalCells }, (_, idx) => {
    const date = addDays(gridStart, idx);
    return {
      date,
      dayNumber: Number(date.slice(8, 10)),
      inCurrentMonth: date.slice(0, 7) === `${y}-${String(m).padStart(2, '0')}`,
    };
  });
}

export function buildWeekGridDates(anchorDate: string): string[] {
  const dayOfWeek = getDayOfWeek(anchorDate);
  const startOfWeek = addDays(anchorDate, -dayOfWeek);
  return Array.from({ length: 7 }, (_, i) => addDays(startOfWeek, i));
}

export function getCalendarTaskCategoryColor(taskType: TaskType): CalendarDotCategory {
  switch (taskType) {
    case 'watering':
      return 'water';
    case 'fertilizing':
      return 'fertilize';
    case 'misting':
      return 'mist';
    case 'repotting':
      return 'repot';
    case 'pest_inspection':
      return 'pest';
    case 'pruning':
    default:
      return 'prune';
  }
}

export function isValidYYYYMMDD(val?: string | null): val is string {
  return typeof val === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(val.trim());
}

/**
 * Resolves the care interval in days for a given plant and task type,
 * clearly reporting `isEstimated: true` whenever a safe default is applied
 * instead of explicit species/AI/user care data.
 */
export function getCareTaskIntervalDays(params: {
  taskType: TaskType;
  profile?: PlantCareProfile;
  extras?: PlantCareScheduleExtras;
  wateringFrequencyDays?: number;
}): { intervalDays: number; isEstimated: boolean } {
  const { taskType, profile, extras, wateringFrequencyDays } = params;

  switch (taskType) {
    case 'watering': {
      const explicit = wateringFrequencyDays ?? profile?.wateringIntervalDays;
      if (typeof explicit === 'number' && explicit >= 1) {
        return { intervalDays: Math.max(1, Math.round(explicit)), isEstimated: false };
      }
      return { intervalDays: DEFAULT_CARE_INTERVALS.watering, isEstimated: true };
    }
    case 'fertilizing': {
      const explicitFromExtras = extras?.fertilizingIntervalDays;
      if (typeof explicitFromExtras === 'number' && explicitFromExtras >= 7) {
        return { intervalDays: Math.round(explicitFromExtras), isEstimated: false };
      }
      if (!extras && profile?.fertilizingIntervalDays && profile.fertilizingIntervalDays >= 7) {
        const hasCareMeta = Boolean(
          profile.fertilizerType || profile.fertilizerScheduleNote || profile.lastResearchedAt || profile.careGuideSourceBadge,
        );
        return { intervalDays: Math.round(profile.fertilizingIntervalDays), isEstimated: !hasCareMeta };
      }
      return { intervalDays: DEFAULT_CARE_INTERVALS.fertilizing, isEstimated: true };
    }
    case 'pruning': {
      const explicitFromExtras = extras?.pruningIntervalDays;
      if (typeof explicitFromExtras === 'number' && explicitFromExtras >= 14) {
        return { intervalDays: Math.round(explicitFromExtras), isEstimated: false };
      }
      if (!extras && profile?.pruningIntervalDays && profile.pruningIntervalDays >= 14) {
        const hasCareMeta = Boolean(profile.pruningGuidance || profile.lastResearchedAt || profile.careGuideSourceBadge);
        return { intervalDays: Math.round(profile.pruningIntervalDays), isEstimated: !hasCareMeta };
      }
      return { intervalDays: DEFAULT_CARE_INTERVALS.pruning, isEstimated: true };
    }
    case 'misting': {
      const explicit = extras?.mistingIntervalDays ?? profile?.mistingIntervalDays;
      if (typeof explicit === 'number' && explicit >= 1) {
        return { intervalDays: Math.round(explicit), isEstimated: false };
      }
      const humidityText = (extras?.humidity || profile?.humidity || '').toLowerCase();
      if (/high|60%|65%|70%|75%|80%|humid|tropical/.test(humidityText)) {
        return { intervalDays: 3, isEstimated: true };
      }
      return { intervalDays: DEFAULT_CARE_INTERVALS.misting, isEstimated: true };
    }
    case 'repotting': {
      const explicitMonths = extras?.repottingMonths ?? profile?.repottingMonths;
      if (typeof explicitMonths === 'number' && explicitMonths >= 1) {
        return { intervalDays: Math.max(30, Math.round(explicitMonths * 30)), isEstimated: false };
      }
      return { intervalDays: DEFAULT_CARE_INTERVALS.repotting, isEstimated: true };
    }
    case 'pest_inspection': {
      const explicitFromExtras = extras?.pestInspectionDays;
      if (typeof explicitFromExtras === 'number' && explicitFromExtras >= 5) {
        return { intervalDays: Math.round(explicitFromExtras), isEstimated: false };
      }
      if (!extras && profile?.pestInspectionDays && profile.pestInspectionDays >= 5) {
        const hasCareMeta = Boolean(profile.lastResearchedAt || profile.careGuideSourceBadge);
        return { intervalDays: Math.round(profile.pestInspectionDays), isEstimated: !hasCareMeta };
      }
      return { intervalDays: DEFAULT_CARE_INTERVALS.pest_inspection, isEstimated: true };
    }
    default:
      return { intervalDays: 14, isEstimated: true };
  }
}

export function computeNextDueDateForCareTask(params: {
  taskType: TaskType;
  todayStr: string;
  profile?: PlantCareProfile;
  extras?: PlantCareScheduleExtras;
  wateringFrequencyDays?: number;
}): string {
  const { intervalDays } = getCareTaskIntervalDays(params);
  return addDays(params.todayStr, intervalDays);
}

function getLastCompletedDateForType(
  plant: Plant,
  extras: PlantCareScheduleExtras | undefined,
  taskType: PrimaryCalendarTaskType,
): string | undefined {
  switch (taskType) {
    case 'watering':
      return extras?.lastWateredDate || plant.lastWateredDate;
    case 'fertilizing':
      return extras?.lastFertilizedDate || plant.lastFertilizedDate;
    case 'pruning':
      return extras?.lastPrunedDate || plant.lastPrunedDate;
    case 'misting':
      return extras?.lastMistedDate || plant.lastMistedDate;
    case 'repotting':
      return extras?.lastRepottedDate || plant.lastRepottedDate;
    case 'pest_inspection':
      return extras?.lastPestCheckDate || plant.lastPestCheckDate;
  }
}

function defaultInstructionsForCareType(
  taskType: PrimaryCalendarTaskType,
  profile?: PlantCareProfile,
): string {
  switch (taskType) {
    case 'watering':
      return profile?.wateringSummary || profile?.wateringAmount || 'Check topsoil moisture before watering evenly.';
    case 'fertilizing':
      return profile?.fertilizerScheduleNote || `Apply ${profile?.fertilizerType || 'diluted balanced fertilizer'} to moist soil.`;
    case 'pruning':
      return profile?.pruningGuidance || 'Trim yellowing leaves, spent blooms, or leggy stems with clean shears.';
    case 'misting':
      return 'Lightly mist foliage in the morning to refresh leaves and boost local humidity.';
    case 'repotting':
      return 'Check drainage holes for circling roots and refresh topsoil or move up one pot size if root-bound.';
    case 'pest_inspection':
      return 'Check leaf undersides, stems, and topsoil for spider mites, mealybugs, or fungus gnats.';
  }
}

function estimatedMinutesForCareType(taskType: PrimaryCalendarTaskType): number {
  switch (taskType) {
    case 'watering':
      return 10;
    case 'fertilizing':
      return 10;
    case 'pruning':
      return 12;
    case 'misting':
      return 5;
    case 'repotting':
      return 25;
    case 'pest_inspection':
      return 8;
  }
}

function adjustToAvailableFreeDay(
  candidateDate: string,
  schedule: UserSchedule | null | undefined,
  maxShiftDays = 3,
): string {
  if (!schedule) return candidateDate;
  for (let shift = 0; shift <= maxShiftDays; shift++) {
    const d = addDays(candidateDate, shift);
    if (getAvailableSlotsForDate(schedule, d).length > 0) {
      return d;
    }
  }
  return candidateDate;
}

function toLocalDateFromUnknownTimestamp(ts: unknown, timeZone?: string): string | null {
  if (!ts) return null;
  if (typeof ts === 'string') {
    if (isValidYYYYMMDD(ts)) return ts;
    const parsed = new Date(ts);
    if (!Number.isNaN(parsed.getTime())) {
      return getLocalTodayYYYYMMDD(parsed, timeZone);
    }
  } else if (ts instanceof Date && !Number.isNaN(ts.getTime())) {
    return getLocalTodayYYYYMMDD(ts, timeZone);
  }
  return null;
}

/**
 * Generates a full multi-type care calendar for every plant across a horizon (default 60 days):
 * - Watering (preserving primary Supabase task + recurring future dates)
 * - Fertilize, Prune, Mist, Repot, and Pest check from plant care data (safe defaults marked `isEstimated: true`)
 * - Scheduled inside the user's free-time windows
 * - Aligned per plant per day so same-plant tasks share a single care session time
 * - Preserves past completion history from `careLogs` and per-type last-completed dates
 */
export function generateCalendarCareTasks(params: {
  plants: Plant[];
  careProfiles: Record<string, PlantCareProfile>;
  primaryTasks: CareTask[];
  extrasMap?: Record<string, PlantCareScheduleExtras>;
  careLogs?: TaskHistoryEntry[];
  schedule: UserSchedule | null;
  todayStr: string;
  horizonDays?: number;
}): CareTask[] {
  const {
    plants,
    careProfiles,
    primaryTasks,
    extrasMap = {},
    careLogs = [],
    schedule,
    todayStr,
    horizonDays = 60,
  } = params;

  const horizonEnd = addDays(todayStr, Math.max(14, horizonDays));
  const generated: CareTask[] = [];
  const plantDaySessionTime = new Map<string, string>();
  const completedKeys = new Set<string>();

  const plantById = new Map<string, Plant>();
  for (const p of plants) {
    plantById.set(p.id, p);
  }

  // 1. Preserve past completed history from careLogs
  for (const log of careLogs) {
    if (log.outcome !== 'completed') continue;
    const completedDate = toLocalDateFromUnknownTimestamp(log.completedAt, schedule?.timezone);
    if (!completedDate) continue;
    const plant = plantById.get(log.plantId);
    if (!plant) continue;
    const dedupKey = `${log.plantId}::${log.taskType}::${completedDate}`;
    if (completedKeys.has(dedupKey)) continue;
    completedKeys.add(dedupKey);

    const slot = pickSmartFreeTimeSlotForTask({
      schedule,
      dateStr: completedDate,
      taskType: log.taskType,
    });
    generated.push({
      id: `hist_${log.id}`,
      ownerId: log.ownerId || plant.ownerId,
      plantId: plant.id,
      plantName: plant.localizedCommonName || plant.commonName,
      plantPhoto: plant.photoDataUrl,
      taskType: log.taskType,
      scheduledDate: completedDate,
      recommendedTime: slot.recommendedTime,
      estimatedMinutes: 10,
      instructions: log.notes || 'Completed plant care',
      priority: 'low',
      status: 'completed',
      needsExternalHelp: false,
      roomLocation: plant.confirmedLocation,
      sessionGroup: `${plant.id}_${completedDate}`,
      completedAt: typeof log.completedAt === 'string' ? log.completedAt : undefined,
      lastWateredAt: log.taskType === 'watering' ? plant.lastWateredAt : undefined,
    });
  }

  // 2. Preserve per-type last-completed dates if not already in careLogs
  for (const plant of plants) {
    const extras = extrasMap[plant.id];
    for (const taskType of PRIMARY_CALENDAR_TASK_TYPES) {
      const lastDate = getLastCompletedDateForType(plant, extras, taskType);
      if (!isValidYYYYMMDD(lastDate)) continue;
      const dedupKey = `${plant.id}::${taskType}::${lastDate}`;
      if (completedKeys.has(dedupKey)) continue;
      completedKeys.add(dedupKey);

      const slot = pickSmartFreeTimeSlotForTask({
        schedule,
        dateStr: lastDate,
        taskType,
      });
      generated.push({
        id: `done_${plant.id}_${taskType}_${lastDate}`,
        ownerId: plant.ownerId,
        plantId: plant.id,
        plantName: plant.localizedCommonName || plant.commonName,
        plantPhoto: plant.photoDataUrl,
        taskType,
        scheduledDate: lastDate,
        recommendedTime: slot.recommendedTime,
        estimatedMinutes: estimatedMinutesForCareType(taskType),
        instructions: defaultInstructionsForCareType(taskType, careProfiles[plant.id]),
        priority: 'low',
        status: 'completed',
        needsExternalHelp: false,
        roomLocation: plant.confirmedLocation,
        sessionGroup: `${plant.id}_${lastDate}`,
        lastWateredAt: taskType === 'watering' ? plant.lastWateredAt : undefined,
      });
    }
  }

  // 3. Emit primary watering tasks + recurring future occurrences and all 5 other care types
  plants.forEach((plant, plantIdx) => {
    const profile = careProfiles[plant.id];
    const extras = extrasMap[plant.id];
    const primary = primaryTasks.find((t) => t.plantId === plant.id);

    const resolveUnifiedTimeForPlantDay = (dateStr: string, taskType: TaskType): string => {
      const plantDayKey = `${plant.id}::${dateStr}`;
      const existingTime = plantDaySessionTime.get(plantDayKey);
      if (existingTime) return existingTime;

      const slot = pickSmartFreeTimeSlotForTask({
        schedule,
        dateStr,
        taskType,
        preferredSessionTime: profile?.preferredWateringTime,
        offsetSlotIdx: plantIdx,
      });
      plantDaySessionTime.set(plantDayKey, slot.recommendedTime);
      return slot.recommendedTime;
    };

    // 3a. Watering (primary occurrence + future recurring occurrences)
    const waterInterval = getCareTaskIntervalDays({
      taskType: 'watering',
      profile,
      extras,
    });

    let firstWaterDate = primary?.scheduledDate || addDays(todayStr, waterInterval.intervalDays);
    if (primary) {
      const primaryTime = primary.recommendedTime || resolveUnifiedTimeForPlantDay(primary.scheduledDate, primary.taskType);
      plantDaySessionTime.set(`${plant.id}::${primary.scheduledDate}`, primaryTime);
      generated.push({
        ...primary,
        recommendedTime: primaryTime,
        sessionGroup: `${plant.id}_${primary.scheduledDate}`,
        isEstimated: false,
      });
      firstWaterDate = primary.scheduledDate;
    }

    let nextWater = addDays(firstWaterDate < todayStr ? todayStr : firstWaterDate, waterInterval.intervalDays);
    let waterCycle = 1;
    while (nextWater <= horizonEnd && waterCycle <= 24) {
      const scheduledDate = adjustToAvailableFreeDay(nextWater, schedule, 2);
      if (scheduledDate <= horizonEnd && !completedKeys.has(`${plant.id}::watering::${scheduledDate}`)) {
        const recTime = resolveUnifiedTimeForPlantDay(scheduledDate, 'watering');
        generated.push({
          id: `cal_${plant.id}_watering_${scheduledDate}`,
          ownerId: plant.ownerId,
          plantId: plant.id,
          plantName: plant.localizedCommonName || plant.commonName,
          plantPhoto: plant.photoDataUrl,
          taskType: 'watering',
          scheduledDate,
          recommendedTime: recTime,
          estimatedMinutes: estimatedMinutesForCareType('watering'),
          instructions: defaultInstructionsForCareType('watering', profile),
          priority: 'medium',
          status: 'pending',
          needsExternalHelp: false,
          roomLocation: plant.confirmedLocation,
          sessionGroup: `${plant.id}_${scheduledDate}`,
          isEstimated: waterInterval.isEstimated,
        });
      }
      nextWater = addDays(nextWater, waterInterval.intervalDays);
      waterCycle++;
    }

    // 3b. Fertilize, Prune, Mist, Repot, Pest check
    const secondaryTypes: Array<{
      taskType: PrimaryCalendarTaskType;
      initialOffsetDays: number;
      priority: CareTask['priority'];
    }> = [
      { taskType: 'misting', initialOffsetDays: 2 + (plantIdx % 3), priority: 'low' },
      { taskType: 'pest_inspection', initialOffsetDays: 4 + (plantIdx % 4), priority: 'low' },
      { taskType: 'fertilizing', initialOffsetDays: 6 + (plantIdx % 5), priority: 'medium' },
      { taskType: 'pruning', initialOffsetDays: 10 + (plantIdx % 6), priority: 'low' },
      { taskType: 'repotting', initialOffsetDays: 16 + (plantIdx % 8), priority: 'low' },
    ];

    for (const cfg of secondaryTypes) {
      const { taskType, initialOffsetDays, priority } = cfg;
      const { intervalDays, isEstimated } = getCareTaskIntervalDays({
        taskType,
        profile,
        extras,
      });

      const explicitNext = extras?.careNextDueDates?.[taskType];
      const lastDone = getLastCompletedDateForType(plant, extras, taskType);
      const snooze = extras?.careSnoozes?.[taskType];

      let anchorDate: string;
      if (isValidYYYYMMDD(explicitNext)) {
        anchorDate = explicitNext;
      } else if (isValidYYYYMMDD(lastDone)) {
        anchorDate = addDays(lastDone, intervalDays);
      } else {
        // Align first occurrence cleanly within the upcoming calendar month
        anchorDate = addDays(todayStr, Math.min(intervalDays, initialOffsetDays));
      }

      let occIndex = 0;
      let cursorDate = anchorDate;

      while (cursorDate <= horizonEnd && occIndex < 16) {
        const isSnoozedFirst = occIndex === 0 && snooze && isValidYYYYMMDD(snooze.scheduledDate);
        const rawDate = isSnoozedFirst ? snooze.scheduledDate : cursorDate;
        const scheduledDate = isSnoozedFirst
          ? rawDate
          : rawDate >= todayStr
          ? adjustToAvailableFreeDay(rawDate, schedule, 2)
          : rawDate;

        const dedupKey = `${plant.id}::${taskType}::${scheduledDate}`;
        if (scheduledDate <= horizonEnd && !completedKeys.has(dedupKey)) {
          const recTime =
            (isSnoozedFirst && snooze?.recommendedTime) ||
            resolveUnifiedTimeForPlantDay(scheduledDate, taskType);

          const isOverdue = scheduledDate < todayStr;
          generated.push({
            id: `cal_${plant.id}_${taskType}_${scheduledDate}`,
            ownerId: plant.ownerId,
            plantId: plant.id,
            plantName: plant.localizedCommonName || plant.commonName,
            plantPhoto: plant.photoDataUrl,
            taskType,
            scheduledDate,
            recommendedTime: recTime,
            estimatedMinutes: estimatedMinutesForCareType(taskType),
            instructions: defaultInstructionsForCareType(taskType, profile),
            priority: isOverdue ? 'high' : priority,
            status: isSnoozedFirst && snooze?.snoozed ? 'snoozed' : isOverdue ? 'overdue' : 'pending',
            needsExternalHelp: false,
            roomLocation: plant.confirmedLocation,
            sessionGroup: `${plant.id}_${scheduledDate}`,
            snoozeLabel: isSnoozedFirst ? snooze?.snoozeLabel : undefined,
            isEstimated,
            estimatedReason: isEstimated ? 'Default safe care interval' : undefined,
          });
        }

        const stepBase = cursorDate < todayStr ? todayStr : cursorDate;
        cursorDate = addDays(stepBase, intervalDays);
        occIndex++;
      }
    }
  });

  // Deduplicate exact (plantId, taskType, scheduledDate) keeping completed/primary entries first
  const dedupMap = new Map<string, CareTask>();
  for (const task of generated) {
    const key = `${task.plantId}::${task.taskType}::${task.scheduledDate}`;
    const existing = dedupMap.get(key);
    if (!existing) {
      dedupMap.set(key, task);
    } else if (existing.status !== 'completed' && task.status === 'completed') {
      dedupMap.set(key, task);
    }
  }

  return Array.from(dedupMap.values()).sort((a, b) =>
    `${a.scheduledDate} ${a.recommendedTime} ${a.plantName}`.localeCompare(
      `${b.scheduledDate} ${b.recommendedTime} ${b.plantName}`,
    ),
  );
}

/**
 * Combines active/completed tasks from `tasks` with recent completion dates from `plants`
 * and `careLogs`, filtered by optional plant and care-type filters.
 */
export function collectCalendarTasksForDisplay(
  tasks: CareTask[],
  plants: Plant[] = [],
  plantFilterId: string = 'all',
  careLogs: TaskHistoryEntry[] = [],
  typeFilter: CalendarTaskFilter = 'all',
  timeZone?: string,
): CareTask[] {
  const result: CareTask[] = [];
  const existingKeys = new Set<string>();

  const matchesFilters = (plantId: string, taskType: TaskType): boolean => {
    if (plantFilterId && plantFilterId !== 'all' && plantId !== plantFilterId) return false;
    if (typeFilter && typeFilter !== 'all' && getCalendarTaskCategoryColor(taskType) !== typeFilter) {
      return false;
    }
    return true;
  };

  for (const t of tasks) {
    if (!matchesFilters(t.plantId, t.taskType)) continue;
    const key = `${t.plantId}::${t.taskType}::${t.scheduledDate}`;
    if (existingKeys.has(key)) continue;
    existingKeys.add(key);
    result.push(t);
  }

  // Backfill from careLogs (all care types past history)
  const plantById = new Map(plants.map((p) => [p.id, p]));
  for (const log of careLogs) {
    if (log.outcome !== 'completed') continue;
    if (!matchesFilters(log.plantId, log.taskType)) continue;
    const dateStr = toLocalDateFromUnknownTimestamp(log.completedAt, timeZone);
    if (!dateStr) continue;
    const key = `${log.plantId}::${log.taskType}::${dateStr}`;
    if (existingKeys.has(key)) continue;

    const plant = plantById.get(log.plantId);
    const matchingTask = tasks.find((t) => t.plantId === log.plantId);
    result.push({
      id: `log_done_${log.id}`,
      ownerId: log.ownerId || plant?.ownerId || '',
      plantId: log.plantId,
      plantName: plant?.localizedCommonName || plant?.commonName || matchingTask?.plantName || 'Plant',
      plantPhoto: plant?.photoDataUrl || matchingTask?.plantPhoto,
      taskType: log.taskType,
      scheduledDate: dateStr,
      recommendedTime: matchingTask?.recommendedTime || '08:00',
      estimatedMinutes: 10,
      instructions: log.notes || 'Completed plant care',
      priority: 'low',
      status: 'completed',
      needsExternalHelp: false,
      roomLocation: plant?.confirmedLocation || matchingTask?.roomLocation,
      completedAt: typeof log.completedAt === 'string' ? log.completedAt : undefined,
    });
    existingKeys.add(key);
  }

  // Backfill from plant.lastWateredDate & per-type last dates when not already present
  for (const plant of plants) {
    const perTypeLastDates: Array<{ taskType: TaskType; date?: string }> = [
      { taskType: 'watering', date: plant.lastWateredDate },
      { taskType: 'fertilizing', date: plant.lastFertilizedDate },
      { taskType: 'pruning', date: plant.lastPrunedDate },
      { taskType: 'misting', date: plant.lastMistedDate },
      { taskType: 'repotting', date: plant.lastRepottedDate },
      { taskType: 'pest_inspection', date: plant.lastPestCheckDate },
    ];

    for (const entry of perTypeLastDates) {
      if (!isValidYYYYMMDD(entry.date)) continue;
      if (!matchesFilters(plant.id, entry.taskType)) continue;
      const key = `${plant.id}::${entry.taskType}::${entry.date}`;
      const anyTaskForPlantOnDate = tasks.some(
        (t) => t.plantId === plant.id && t.scheduledDate === entry.date && t.taskType === entry.taskType,
      );
      if (existingKeys.has(key) || anyTaskForPlantOnDate) continue;

      const matchingTask = tasks.find((t) => t.plantId === plant.id && t.taskType === entry.taskType) ||
        tasks.find((t) => t.plantId === plant.id);

      result.push({
        id: `done_${plant.id}_${entry.taskType}_${entry.date}`,
        ownerId: plant.ownerId,
        plantId: plant.id,
        plantName: plant.localizedCommonName || plant.commonName,
        plantPhoto: plant.photoDataUrl,
        taskType: entry.taskType,
        scheduledDate: entry.date,
        recommendedTime: matchingTask?.recommendedTime || '08:00',
        estimatedMinutes: matchingTask?.estimatedMinutes || 10,
        instructions: matchingTask?.instructions || 'Completed plant care',
        priority: 'low',
        status: 'completed',
        needsExternalHelp: false,
        roomLocation: plant.confirmedLocation,
        lastWateredAt: entry.taskType === 'watering' ? plant.lastWateredAt : undefined,
      });
      existingKeys.add(key);
    }
  }

  return result;
}

const CARE_TYPE_ORDER: Record<string, number> = {
  watering: 0,
  misting: 1,
  fertilizing: 2,
  pruning: 3,
  pest_inspection: 4,
  repotting: 5,
};

/**
 * Merges tasks for the same plant on the same calendar date into one plant-day group,
 * keeping each individual care task actionable inside the merged card.
 */
export function mergeCalendarTasksPerPlantPerDay(
  dayTasks: CareTask[],
  todayStr: string,
): MergedPlantDayGroup[] {
  const byPlantDay = new Map<string, CareTask[]>();

  for (const task of dayTasks) {
    const key = `${task.scheduledDate}::${task.plantId}`;
    const list = byPlantDay.get(key) || [];
    list.push(task);
    byPlantDay.set(key, list);
  }

  const groups: MergedPlantDayGroup[] = [];
  for (const [key, list] of byPlantDay.entries()) {
    const sortedTasks = [...list].sort((a, b) => {
      const aDone = a.status === 'completed' || a.status === 'skipped' ? 1 : 0;
      const bDone = b.status === 'completed' || b.status === 'skipped' ? 1 : 0;
      if (aDone !== bDone) return aDone - bDone;
      const oa = CARE_TYPE_ORDER[a.taskType] ?? 9;
      const ob = CARE_TYPE_ORDER[b.taskType] ?? 9;
      if (oa !== ob) return oa - ob;
      return a.recommendedTime.localeCompare(b.recommendedTime);
    });

    const lead = sortedTasks[0];
    const pendingCount = sortedTasks.filter(
      (t) => t.status !== 'completed' && t.status !== 'skipped',
    ).length;
    const allCompleted =
      sortedTasks.length > 0 && sortedTasks.every((t) => t.status === 'completed');
    const hasOverdue = sortedTasks.some(
      (t) =>
        t.status === 'overdue' ||
        (t.scheduledDate < todayStr && t.status !== 'completed' && t.status !== 'skipped'),
    );

    groups.push({
      key,
      plantId: lead.plantId,
      plantName: lead.plantName,
      plantPhoto: lead.plantPhoto,
      roomLocation: lead.roomLocation,
      scheduledDate: lead.scheduledDate,
      recommendedTime: lead.recommendedTime,
      tasks: sortedTasks,
      allCompleted,
      hasOverdue,
      pendingCount,
    });
  }

  return groups.sort((a, b) => {
    if (a.scheduledDate !== b.scheduledDate) return a.scheduledDate.localeCompare(b.scheduledDate);
    if (a.allCompleted !== b.allCompleted) return a.allCompleted ? 1 : -1;
    if (a.recommendedTime !== b.recommendedTime) {
      return a.recommendedTime.localeCompare(b.recommendedTime);
    }
    return a.plantName.localeCompare(b.plantName);
  });
}

/**
 * Builds upcoming pending merged plant-day groups for the "Up next" section
 * (chronological, excluding `selectedDate` so nothing is duplicated).
 */
export function buildUpNextGroups(params: {
  displayTasks: CareTask[];
  selectedDate: string;
  todayStr: string;
  maxGroups?: number;
}): MergedPlantDayGroup[] {
  const { displayTasks, selectedDate, todayStr, maxGroups = 6 } = params;
  const startFloor = selectedDate >= todayStr ? selectedDate : todayStr;
  const upcomingPending = displayTasks.filter(
    (t) =>
      t.status !== 'completed' &&
      t.status !== 'skipped' &&
      t.scheduledDate !== selectedDate &&
      t.scheduledDate >= startFloor,
  );
  return mergeCalendarTasksPerPlantPerDay(upcomingPending, todayStr).slice(0, maxGroups);
}

export function summarizeCalendarDay(
  date: string,
  todayStr: string,
  dayTasks: CareTask[],
): CalendarDaySummary {
  const totalCount = dayTasks.length;
  const completedCount = dayTasks.filter((t) => t.status === 'completed').length;
  const hasOverdue = dayTasks.some(
    (t) =>
      t.status === 'overdue' ||
      (date < todayStr && t.status !== 'completed' && t.status !== 'skipped'),
  );
  const pendingCount = dayTasks.filter(
    (t) => t.status !== 'completed' && t.status !== 'skipped',
  ).length;
  const allDone = totalCount > 0 && completedCount === totalCount;

  const visibleMarkers: CalendarDayMarker[] = dayTasks.slice(0, 3).map((t) => ({
    taskId: t.id,
    plantId: t.plantId,
    plantName: t.plantName,
    plantPhoto: t.plantPhoto,
    taskType: t.taskType,
    color: getCalendarTaskCategoryColor(t.taskType),
    status: t.status,
  }));

  return {
    date,
    totalCount,
    pendingCount,
    completedCount,
    visibleMarkers,
    overflowCount: Math.max(0, totalCount - 3),
    hasOverdue,
    allDone,
  };
}
