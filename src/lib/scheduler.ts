import { inferPlantTypeCategory } from './catalogCategories.ts';
import { evaluateLocationLightFit, inferLightNeedFromText } from './homeLocations.ts';
import { formatTime12h } from './timeFormat.ts';
import type {
  CareTask,
  DailyWeatherForecast,
  DayRoutine,
  Plant,
  PlantCareProfile,
  PlantHealthEntry,
  TaskPriority,
  TaskType,
  UserSchedule,
  WeatherAdjustmentRecord,
} from '../types.ts';

// ---------------------------------------------------------------------------
// Timezone & DST-Safe Pure Calendar Date Math
// ---------------------------------------------------------------------------

/**
 * Formats an instant `Date` as YYYY-MM-DD in the user's configured IANA timezone
 * (never shifts across DST transitions). Falls back cleanly if timezone is invalid.
 */
export function formatLocalDate(date: Date, timeZone?: string): string {
  if (timeZone) {
    try {
      const parts = new Intl.DateTimeFormat('en-CA', {
        timeZone,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
      }).formatToParts(date);
      const y = parts.find((p) => p.type === 'year')?.value;
      const m = parts.find((p) => p.type === 'month')?.value;
      const d = parts.find((p) => p.type === 'day')?.value;
      if (y && m && d) return `${y}-${m}-${d}`;
    } catch {
      // Fallback to local calendar date if IANA string is unsupported
    }
  }
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function formatTimeInTimezone(date: Date, timeZone?: string): string {
  if (timeZone) {
    try {
      const parts = new Intl.DateTimeFormat('en-GB', {
        timeZone,
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
      }).formatToParts(date);
      const h = parts.find((p) => p.type === 'hour')?.value;
      const m = parts.find((p) => p.type === 'minute')?.value;
      if (h && m) return `${h === '24' ? '00' : h}:${m}`;
    } catch {
      // fallback below
    }
  }
  return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
}

/**
 * Adds integer calendar days using pure UTC date math so 23-hour (spring-forward)
 * and 25-hour (fall-back) DST days never skip or duplicate a calendar date.
 */
export function addDays(dateStr: string, days: number): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  const utc = new Date(Date.UTC(y, m - 1, d + days));
  const yy = utc.getUTCFullYear();
  const mm = String(utc.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(utc.getUTCDate()).padStart(2, '0');
  return `${yy}-${mm}-${dd}`;
}

/**
 * Exact calendar day difference (b - a) using pure UTC math (DST invariant).
 */
export function daysBetween(a: string, b: string): number {
  const [ay, am, ad] = a.split('-').map(Number);
  const [by, bm, bd] = b.split('-').map(Number);
  const t1 = Date.UTC(ay, am - 1, ad);
  const t2 = Date.UTC(by, bm - 1, bd);
  return Math.round((t2 - t1) / 86_400_000);
}

/**
 * Returns 0..6 (Sun..Sat) using pure UTC date math (DST & timezone invariant).
 */
export function getDayOfWeek(dateStr: string): number {
  const [y, m, d] = dateStr.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}

function toMinutes(hhmm: string): number {
  const [h, m] = (hhmm || '').split(':').map(Number);
  if (Number.isNaN(h) || Number.isNaN(m)) return 0;
  return h * 60 + m;
}

function toHHMM(mins: number): string {
  const clamped = Math.max(0, Math.min(23 * 60 + 59, Math.round(mins)));
  const h = Math.floor(clamped / 60);
  const m = clamped % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

function overlaps(aStart: number, aEnd: number, bStart: number, bEnd: number): boolean {
  return aStart < bEnd && bStart < aEnd;
}

export function isTimeWithinQuietHours(hhmm: string, quietStart: string, quietEnd: string): boolean {
  const t = toMinutes(hhmm);
  const qs = toMinutes(quietStart);
  const qe = toMinutes(quietEnd);
  if (qs === qe) return false;
  if (qs < qe) {
    return t >= qs && t < qe;
  }
  return t >= qs || t < qe;
}

/**
 * Subtracts a list of blocked intervals from [winStart, winEnd], returning
 * remaining disjoint clear segments of at least `minDuration` minutes.
 */
function subtractBlockedIntervals(
  winStart: number,
  winEnd: number,
  blockedRanges: Array<[number, number]>,
  minDuration = 5,
): Array<[number, number]> {
  if (winEnd - winStart < minDuration) return [];
  let segments: Array<[number, number]> = [[winStart, winEnd]];

  for (const [bs, be] of blockedRanges) {
    if (be <= bs) continue;
    const nextSegments: Array<[number, number]> = [];
    for (const [ss, se] of segments) {
      if (!overlaps(ss, se, bs, be)) {
        nextSegments.push([ss, se]);
      } else {
        if (bs - ss >= minDuration) nextSegments.push([ss, bs]);
        if (se - be >= minDuration) nextSegments.push([be, se]);
      }
    }
    segments = nextSegments;
    if (segments.length === 0) break;
  }

  return segments;
}

export function getDayRoutine(schedule: UserSchedule, dateStr: string): DayRoutine {
  const day = getDayOfWeek(dateStr);
  const custom = schedule.weeklyCustom?.[String(day)];
  if (custom) return custom;
  return day === 0 || day === 6 ? schedule.weekend : schedule.weekday;
}

export interface AvailableSlot {
  startTime: string;
  endTime: string;
  label: string;
  isPreferredCare: boolean;
}

/**
 * Extracts exact available free-time segments for a calendar date, strictly excluding:
 * - Unavailable days of week
 * - Sleep hours (before wakeUpTime and after sleepTime)
 * - Work/college hours expanded by commuteMinutes
 * - Lunch break & custom busyPeriods
 * - Notification quiet hours (quietHoursEnabled, including overnight ranges like 22:30 -> 07:00)
 */
export function getAvailableSlotsForDate(schedule: UserSchedule, dateStr: string): AvailableSlot[] {
  const dayOfWeek = getDayOfWeek(dateStr);
  if ((schedule.unavailableDays || []).includes(dayOfWeek)) {
    return [];
  }

  const routine = getDayRoutine(schedule, dateStr);
  const wake = toMinutes(routine.wakeUpTime || '06:30');
  const sleep = toMinutes(routine.sleepTime || '22:30');
  const prefStart = toMinutes(routine.preferredCareStart);
  const prefEnd = toMinutes(routine.preferredCareEnd);
  const commute = Math.max(0, Math.min(180, schedule.commuteMinutes || 0));

  const blockedRanges: Array<[number, number]> = [];

  // Sleep exclusion (handles both standard wake < sleep and late-night wrap wake >= sleep)
  if (wake < sleep) {
    if (wake > 0) blockedRanges.push([0, wake]);
    if (sleep < 24 * 60) blockedRanges.push([sleep, 24 * 60]);
  } else if (sleep < wake) {
    blockedRanges.push([sleep, wake]);
  }

  // Work / college + commute buffer
  if (routine.workStartTime && routine.workEndTime) {
    const ws = Math.max(0, toMinutes(routine.workStartTime) - commute);
    const we = Math.min(24 * 60, toMinutes(routine.workEndTime) + commute);
    if (we > ws) blockedRanges.push([ws, we]);
  }

  // Lunch break
  if (routine.lunchStartTime && routine.lunchEndTime) {
    const ls = toMinutes(routine.lunchStartTime);
    const le = toMinutes(routine.lunchEndTime);
    if (le > ls) blockedRanges.push([ls, le]);
  }

  // Custom busy periods
  for (const b of routine.busyPeriods || []) {
    const bs = toMinutes(b.startTime);
    const be = toMinutes(b.endTime);
    if (be > bs) blockedRanges.push([bs, be]);
  }

  // Quiet hours exclusion (including overnight ranges like 22:30 - 07:00)
  if (schedule.quietHoursEnabled && schedule.quietHoursStart && schedule.quietHoursEnd) {
    const qs = toMinutes(schedule.quietHoursStart);
    const qe = toMinutes(schedule.quietHoursEnd);
    if (qs < qe) {
      blockedRanges.push([qs, qe]);
    } else if (qs > qe) {
      if (qe > 0) blockedRanges.push([0, qe]);
      if (qs < 24 * 60) blockedRanges.push([qs, 24 * 60]);
    }
  }

  const candidates: AvailableSlot[] = [];

  // 1. Preferred plant-care hours (trimmed safely around blocked blocks)
  if (prefEnd > prefStart) {
    const clearSegments = subtractBlockedIntervals(prefStart, prefEnd, blockedRanges, 5);
    for (const [ss, se] of clearSegments) {
      candidates.push({
        startTime: toHHMM(ss),
        endTime: toHHMM(se),
        label: 'Preferred plant-care hours',
        isPreferredCare: true,
      });
    }
  }

  // 2. Explicit free periods entered by the user (trimmed safely around blocked blocks)
  for (const fp of routine.freePeriods || []) {
    const fs = toMinutes(fp.startTime);
    const fe = toMinutes(fp.endTime);
    if (fe <= fs) continue;
    const clearSegments = subtractBlockedIntervals(fs, fe, blockedRanges, 5);
    for (const [ss, se] of clearSegments) {
      const wasTrimmed = ss !== fs || se !== fe;
      const baseLabel = fp.label || 'Free time';
      candidates.push({
        startTime: toHHMM(ss),
        endTime: toHHMM(se),
        label: wasTrimmed ? `${baseLabel} (clear segment)` : baseLabel,
        isPreferredCare: overlaps(ss, se, prefStart, prefEnd),
      });
    }
  }

  // Deduplicate identical [startTime, endTime] ranges, keeping isPreferredCare first
  const sorted = candidates.sort((a, b) => {
    if (a.isPreferredCare !== b.isPreferredCare) return a.isPreferredCare ? -1 : 1;
    return toMinutes(a.startTime) - toMinutes(b.startTime);
  });

  const seen = new Set<string>();
  return sorted.filter((slot) => {
    const key = `${slot.startTime}-${slot.endTime}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

// ---------------------------------------------------------------------------
// Biological Interval Calculation
// ---------------------------------------------------------------------------

/**
 * Factor 1: Compute biological interval adjusted by actual environment and growth stage.
 * Rule 1: Never assumes daily watering unless species + conditions genuinely require it.
 */
export function computeEffectiveIntervals(plant: Plant, profile: PlantCareProfile) {
  let wateringDays = Math.max(1, Math.round(profile.wateringIntervalDays || 7));

  if (plant.indoorOutdoor === 'outdoor') {
    wateringDays = Math.max(1, Math.round(wateringDays * 0.85));
  }
  if (plant.growthStage === 'dormant') {
    wateringDays = Math.round(wateringDays * 1.4);
  } else if (plant.growthStage === 'flowering') {
    wateringDays = Math.max(2, Math.round(wateringDays * 0.9));
  }

  const potLower = (profile.potSize || '').toLowerCase();
  if (potLower.includes('small')) {
    wateringDays = Math.max(2, wateringDays - 1);
  } else if (potLower.includes('large')) {
    wateringDays = wateringDays + 1;
  }

  return {
    wateringDays,
    fertilizingDays: Math.max(14, Math.round(profile.fertilizingIntervalDays || 30)),
    pruningDays: Math.max(14, Math.round(profile.pruningIntervalDays || 60)),
    pestInspectionDays: Math.max(7, Math.round(profile.pestInspectionDays || 14)),
  };
}

export function isPlantPlacedOutdoors(plant: Plant): boolean {
  if (plant.indoorOutdoor === 'outdoor') return true;
  if (plant.indoorOutdoor === 'indoor') return false;
  return /balcony|terrace|garden|patio|outdoor|yard|deck|roof/i.test(plant.confirmedLocation || '');
}

// ---------------------------------------------------------------------------
// Weather Auto-Adjustment Engine
// ---------------------------------------------------------------------------

export interface WeatherAdjustmentOutcome {
  action: 'none' | 'skipped' | 'delayed' | 'advanced' | 'extended';
  adjustedDate: string;
  reason: string;
  reasonHi?: string;
  weatherSummary?: string;
}

export function evaluateWeatherAdjustment(params: {
  plant: Plant;
  targetDate: string;
  todayStr: string;
  safeForwardDays?: number;
  weatherDaily?: DailyWeatherForecast[];
}): WeatherAdjustmentOutcome {
  const { plant, targetDate, todayStr, safeForwardDays = 2, weatherDaily } = params;
  if (!weatherDaily || weatherDaily.length === 0) {
    return { action: 'none', adjustedDate: targetDate, reason: '' };
  }

  const forecast = weatherDaily.find((d) => d.date === targetDate);
  if (!forecast) {
    return { action: 'none', adjustedDate: targetDate, reason: '' };
  }

  const outdoor = isPlantPlacedOutdoors(plant);
  const locLower = (plant.confirmedLocation || '').toLowerCase();
  const isBathroom = /bath|washroom|shower/.test(locLower);
  const isHallway = /hall|corridor|entry|low-light|corner/.test(locLower);
  const category = inferPlantTypeCategory({
    commonName: plant.commonName,
    scientificName: plant.scientificName,
    category: plant.plantCategory || '',
    careSummary: plant.notes || '',
  });
  const roomLabel = plant.confirmedLocation || (outdoor ? 'Balcony' : 'Home');
  const rainPct = Math.round(forecast.precipitationChance);
  const humidityPct = Math.round(forecast.humidityAvg);
  const tempMax = Math.round(forecast.tempMaxC);
  const summary = `${forecast.conditionLabel}, ${tempMax}°C max, ${humidityPct}% RH, ${rainPct}% rain`;
  const isTodayTarget = targetDate === todayStr;

  // Rule 1: Rain forecast for outdoor / balcony plants -> delay to dry day or skip watering
  if (outdoor && (forecast.precipitationChance >= 60 || forecast.precipitationMm >= 4)) {
    const heavyRain = forecast.precipitationChance >= 80 || forecast.precipitationMm >= 10;
    const clearDay = !heavyRain
      ? Array.from({ length: safeForwardDays }, (_, i) => addDays(targetDate, i + 1)).find((candDate) => {
          const cf = weatherDaily.find((d) => d.date === candDate);
          return cf && cf.precipitationChance < 50 && cf.precipitationMm < 3;
        })
      : undefined;

    if (clearDay) {
      return {
        action: 'delayed',
        adjustedDate: clearDay,
        reason: `Delayed watering to ${clearDay}: ${rainPct}% rain expected on ${targetDate} in ${roomLabel}`,
        reasonHi: `बारिश (${rainPct}%) की संभावना के कारण ${roomLabel} के पौधे को पानी ${clearDay} तक टाला गया`,
        weatherSummary: summary,
      };
    }

    return {
      action: 'skipped',
      adjustedDate: targetDate,
      reason: `Skipped watering: ${rainPct}% rain expected ${isTodayTarget ? 'today' : `on ${targetDate}`}`,
      reasonHi: `${isTodayTarget ? 'आज' : targetDate} को ${rainPct}% बारिश की संभावना है — बाहरी गमलों को अतिरिक्त पानी से बचाया गया`,
      weatherSummary: summary,
    };
  }

  // Rule 2: Succulents & Cacti stay protected from rot during cool/damp or humid weather
  if (
    category === 'succulents_cacti' &&
    (forecast.humidityAvg >= 72 || (forecast.tempMaxC <= 18 && forecast.humidityAvg >= 65))
  ) {
    const extendDays = forecast.humidityAvg >= 82 ? 2 : 1;
    const extendedDate = addDays(targetDate, extendDays);
    return {
      action: 'extended',
      adjustedDate: extendedDate,
      reason: `Extended watering by ${extendDays} day${extendDays > 1 ? 's' : ''}: cool/damp air (${humidityPct}% humidity) keeps succulent soil moist`,
      reasonHi: `ठंडी व नम हवा (${humidityPct}% नमी) में सक्युलेंट की मिट्टी देर से सूखेगी — पानी ${extendDays} दिन आगे बढ़ाया गया`,
      weatherSummary: summary,
    };
  }

  // Rule 3: Heatwave or very dry air (sooner for thirsty balcony fruits/veggies/flowers) -> advance watering
  const thirstyOutdoorCrop =
    outdoor && (category === 'fruits' || category === 'vegetables' || category === 'flowers');
  const heatTriggered = forecast.tempMaxC >= (thirstyOutdoorCrop ? 30 : 34);
  const dryTriggered = forecast.humidityAvg <= (thirstyOutdoorCrop ? 34 : 28);

  if (heatTriggered || dryTriggered) {
    const advancedDate = addDays(targetDate, -1);
    if (advancedDate >= todayStr) {
      const reason =
        forecast.tempMaxC >= 34
          ? `Advanced watering by 1 day: heatwave (${tempMax}°C) expected`
          : heatTriggered
          ? `Moved 1 day earlier: warm sun (${tempMax}°C) dries ${roomLabel} pots faster`
          : `Advanced watering by 1 day: very dry air (${humidityPct}% humidity)`;
      const reasonHi = heatTriggered
        ? `तेज़ गर्मी (${tempMax}°C) के कारण ${roomLabel} में मिट्टी जल्दी सूखेगी — पानी 1 दिन पहले तय किया गया`
        : `सूखी हवा (${humidityPct}% नमी) के कारण पानी 1 दिन पहले तय किया गया`;
      return {
        action: 'advanced',
        adjustedDate: advancedDate,
        reason,
        reasonHi,
        weatherSummary: summary,
      };
    }
    const reason =
      forecast.tempMaxC >= 34
        ? `Priority watering today: heatwave (${tempMax}°C) increases evaporation`
        : heatTriggered
        ? `Water sooner today: warm weather (${tempMax}°C) dries ${roomLabel} pots faster`
        : `Priority watering today: very dry air (${humidityPct}% humidity)`;
    const reasonHi = heatTriggered
      ? `आज तेज़ गर्मी (${tempMax}°C) है — ${roomLabel} के गमलों की नमी जांचें`
      : `आज हवा सूखी (${humidityPct}% नमी) है — पौधे को समय पर पानी दें`;
    return {
      action: 'advanced',
      adjustedDate: targetDate,
      reason,
      reasonHi,
      weatherSummary: summary,
    };
  }

  // Rule 4: High humidity / Bathroom steam / Cool damp Hallway -> extend indoor interval
  if (
    !outdoor &&
    (forecast.humidityAvg >= 75 ||
      (isBathroom && forecast.humidityAvg >= 68) ||
      (isHallway && forecast.tempMaxC <= 19 && forecast.humidityAvg >= 65))
  ) {
    const extendDays = forecast.humidityAvg >= 85 ? 2 : 1;
    const extendedDate = addDays(targetDate, extendDays);
    return {
      action: 'extended',
      adjustedDate: extendedDate,
      reason: `Extended indoor watering by ${extendDays} day${extendDays > 1 ? 's' : ''}: high humidity (${humidityPct}%) in ${roomLabel}`,
      reasonHi: `${roomLabel} में अधिक नमी (${humidityPct}%) से मिट्टी देर से सूखेगी — पानी ${extendDays} दिन आगे बढ़ाया गया`,
      weatherSummary: summary,
    };
  }

  return { action: 'none', adjustedDate: targetDate, reason: '' };
}

// ---------------------------------------------------------------------------
// Time-of-Day Preference & Same-Room Slot Selection
// ---------------------------------------------------------------------------

function getTimeAffinityForTask(taskType: TaskType): 'morning' | 'evening' | 'any' {
  if (taskType === 'watering' || taskType === 'misting') return 'morning';
  if (taskType === 'fertilizing') return 'evening';
  return 'any';
}

function scoreSlotForAffinity(slot: AvailableSlot, affinity: 'morning' | 'evening' | 'any'): number {
  const startM = toMinutes(slot.startTime);
  const endM = toMinutes(slot.endTime);
  let score = slot.isPreferredCare ? 10 : 0;

  if (affinity === 'morning') {
    if (startM < 12 * 60) score += 100;
    else if (startM < 15 * 60) score += 20;
  } else if (affinity === 'evening') {
    if (startM >= 16 * 60 || endM >= 17 * 60) score += 100;
    else if (startM >= 12 * 60) score += 20;
  }
  return score;
}

function chooseStartInSlot(
  slot: AvailableSlot,
  affinity: 'morning' | 'evening' | 'any',
  durationMins: number,
  offsetIdx: number,
): string | null {
  const startM = toMinutes(slot.startTime);
  const endM = toMinutes(slot.endTime);
  if (endM - startM < durationMins) return null;

  // If fertilizing spans across 16:00 inside a wider afternoon/evening window, nudge into >= 16:00
  if (affinity === 'evening' && startM < 16 * 60 && endM >= 16 * 60 + durationMins) {
    const eveStart = Math.max(startM, 16 * 60);
    if (eveStart + durationMins <= endM) {
      return toHHMM(eveStart);
    }
  }

  const maxShift = Math.max(0, endM - startM - durationMins);
  if (maxShift === 0 || offsetIdx === 0) {
    return toHHMM(startM);
  }
  const step = Math.min(maxShift, (offsetIdx * 10) % (maxShift + 1));
  return toHHMM(startM + step);
}

export function pickTimeForDateWithPreference(params: {
  schedule: UserSchedule;
  dateStr: string;
  durationMins: number;
  taskType: TaskType;
  preferredSessionTime?: string;
  offsetSlotIdx?: number;
}): { time: string; foundSlot: boolean } {
  const { schedule, dateStr, durationMins, taskType, preferredSessionTime, offsetSlotIdx = 0 } = params;
  const slots = getAvailableSlotsForDate(schedule, dateStr);
  if (slots.length === 0) {
    return { time: taskType === 'fertilizing' ? '18:00' : '08:00', foundSlot: false };
  }

  const affinity = getTimeAffinityForTask(taskType);

  // Room grouping: if another plant in the same room already has a session time inside an available slot today, share it!
  if (preferredSessionTime) {
    const prefM = toMinutes(preferredSessionTime);
    const matchingSlot = slots.find((s) => {
      const ss = toMinutes(s.startTime);
      const se = toMinutes(s.endTime);
      return prefM >= ss && prefM + durationMins <= se;
    });
    if (matchingSlot) {
      return { time: preferredSessionTime, foundSlot: true };
    }
  }

  const ordered = [...slots].sort((a, b) => {
    const scoreDiff = scoreSlotForAffinity(b, affinity) - scoreSlotForAffinity(a, affinity);
    if (scoreDiff !== 0) return scoreDiff;
    return toMinutes(a.startTime) - toMinutes(b.startTime);
  });

  for (const slot of ordered) {
    const chosen = chooseStartInSlot(slot, affinity, durationMins, offsetSlotIdx);
    if (chosen) {
      return { time: chosen, foundSlot: true };
    }
  }

  return { time: taskType === 'fertilizing' ? '18:00' : '08:00', foundSlot: false };
}

export function findSafeScheduledSlot(params: {
  schedule: UserSchedule;
  idealDate: string;
  todayStr: string;
  safeBackwardDays?: number;
  safeForwardDays: number;
  durationMins: number;
  taskType: TaskType;
  slotOffset: number;
  dailyCounts?: Map<string, number>;
  maxTasksPerDay?: number;
  roomSessions?: Map<string, string>;
  roomLocation?: string;
}): {
  scheduledDate: string;
  recommendedTime: string;
  needsExternalHelp: boolean;
  movedReason?: string;
  sessionGroup?: string;
} {
  const {
    schedule,
    idealDate,
    todayStr,
    safeBackwardDays = 0,
    safeForwardDays,
    durationMins,
    taskType,
    slotOffset,
    dailyCounts,
    maxTasksPerDay = 4,
    roomSessions,
    roomLocation,
  } = params;

  const roomKeyPrefix = (roomLocation || '').trim().toLowerCase();
  const affinity = getTimeAffinityForTask(taskType);

  // Candidate days within biological safe care window:
  // idealDate first, then forward +1..safeForwardDays, then backward -1..-safeBackwardDays
  const candidateDates: string[] = [idealDate];
  for (let d = 1; d <= safeForwardDays; d++) {
    candidateDates.push(addDays(idealDate, d));
  }
  for (let d = 1; d <= safeBackwardDays; d++) {
    const prev = addDays(idealDate, -d);
    if (prev >= todayStr && !candidateDates.includes(prev)) {
      candidateDates.push(prev);
    }
  }

  // Filter days that have an open free-time slot
  const viable: Array<{
    date: string;
    time: string;
    load: number;
    hasSameRoom: boolean;
    distance: number;
  }> = [];

  for (const candDate of candidateDates) {
    const roomSessionKey = roomKeyPrefix ? `${candDate}::${roomKeyPrefix}::${affinity}` : '';
    const existingRoomTime = roomSessionKey ? roomSessions?.get(roomSessionKey) : undefined;
    const pick = pickTimeForDateWithPreference({
      schedule,
      dateStr: candDate,
      durationMins,
      taskType,
      preferredSessionTime: existingRoomTime,
      offsetSlotIdx: existingRoomTime ? 0 : slotOffset,
    });
    if (!pick.foundSlot) continue;

    const load = dailyCounts?.get(candDate) ?? 0;
    viable.push({
      date: candDate,
      time: pick.time,
      load,
      hasSameRoom: Boolean(existingRoomTime && pick.time === existingRoomTime),
      distance: Math.abs(daysBetween(idealDate, candDate)),
    });
  }

  if (viable.length === 0) {
    return {
      scheduledDate: idealDate,
      recommendedTime: taskType === 'fertilizing' ? '18:00' : '08:00',
      needsExternalHelp: true,
      movedReason:
        'No available free-time slot found within the safe biological care window. Ask a household member or neighbor for help.',
    };
  }

  // Pick optimal date considering:
  // 1. Keep under maxTasksPerDay whenever another safe day has room
  // 2. Group same-room plants on the same session when possible
  // 3. Stay close to idealDate when load is balanced
  viable.sort((a, b) => {
    const aOver = a.load >= maxTasksPerDay ? 1 : 0;
    const bOver = b.load >= maxTasksPerDay ? 1 : 0;
    if (aOver !== bOver) return aOver - bOver;

    if (a.hasSameRoom !== b.hasSameRoom) return a.hasSameRoom ? -1 : 1;

    // Prefer idealDate unless idealDate is heavier than a nearby day by >=2 tasks or saturated
    if (a.distance !== b.distance) {
      if (a.load >= maxTasksPerDay || b.load >= maxTasksPerDay) {
        return a.load - b.load;
      }
      if (Math.abs(a.load - b.load) >= 2) {
        return a.load - b.load;
      }
      return a.distance - b.distance;
    }

    return a.load - b.load;
  });

  const best = viable[0];
  const sessionGroup = roomKeyPrefix ? `${best.date}::${roomKeyPrefix}` : undefined;
  const sessionLookupKey = roomKeyPrefix ? `${best.date}::${roomKeyPrefix}::${affinity}` : undefined;
  if (sessionLookupKey && roomSessions && !roomSessions.has(sessionLookupKey)) {
    roomSessions.set(sessionLookupKey, best.time);
  }
  if (dailyCounts) {
    dailyCounts.set(best.date, (dailyCounts.get(best.date) ?? 0) + 1);
  }

  let movedReason: string | undefined;
  if (best.date !== idealDate) {
    const idealLoad = dailyCounts?.get(idealDate) ?? 0;
    const formattedTime = formatTime12h(best.time);
    if (idealLoad >= maxTasksPerDay) {
      movedReason = `Balanced workload to ${best.date} at ${formattedTime} to avoid overloading ${idealDate}.`;
    } else {
      movedReason = `Adjusted to ${best.date} at ${formattedTime} to fit your available free-time window within the plant's safe care range.`;
    }
  }

  return {
    scheduledDate: best.date,
    recommendedTime: best.time,
    needsExternalHelp: false,
    movedReason,
    sessionGroup,
  };
}

// ---------------------------------------------------------------------------
// Garden-Wide 14-Day Cohort Scheduler & Single-Plant Wrapper
// ---------------------------------------------------------------------------

export interface GardenScheduleResult {
  tasks: Array<Omit<CareTask, 'id' | 'createdAt' | 'updatedAt'>>;
  adjustments: Array<Omit<WeatherAdjustmentRecord, 'id' | 'createdAt'>>;
  workloadByDay: Record<string, number>;
}

export function scheduleGardenHorizon(params: {
  ownerId: string;
  plants: Plant[];
  careProfiles: Record<string, PlantCareProfile>;
  schedule: UserSchedule;
  existingTasks: CareTask[];
  healthHistory: PlantHealthEntry[];
  weatherDaily?: DailyWeatherForecast[];
  todayStr?: string;
  horizonDays?: number;
  maxTasksPerDay?: number;
}): GardenScheduleResult {
  const today = params.todayStr || formatLocalDate(new Date(), params.schedule.timezone);
  const horizonDays = params.horizonDays ?? 14;
  const horizonEnd = addDays(today, horizonDays);
  const maxTasksPerDay = Math.max(1, params.maxTasksPerDay ?? 4);

  const generated: Array<Omit<CareTask, 'id' | 'createdAt' | 'updatedAt'>> = [];
  const adjustments: Array<Omit<WeatherAdjustmentRecord, 'id' | 'createdAt'>> = [];

  const dailyCounts = new Map<string, number>();
  const roomSessions = new Map<string, string>();

  // Seed load map from preserved existing tasks (e.g. completed or already kept today)
  for (const existing of params.existingTasks) {
    if (existing.status === 'skipped') continue;
    if (existing.scheduledDate >= today && existing.scheduledDate <= horizonEnd) {
      dailyCounts.set(existing.scheduledDate, (dailyCounts.get(existing.scheduledDate) ?? 0) + 1);
      const plant = params.plants.find((p) => p.id === existing.plantId);
      const room = (existing.roomLocation || plant?.confirmedLocation || '').trim().toLowerCase();
      const existingAffinity = getTimeAffinityForTask(existing.taskType);
      const seedKey = room ? `${existing.scheduledDate}::${room}::${existingAffinity}` : '';
      if (seedKey && !roomSessions.has(seedKey)) {
        roomSessions.set(seedKey, existing.recommendedTime);
      }
    }
  }

  interface RawCandidate {
    plant: Plant;
    profile: PlantCareProfile;
    taskType: TaskType;
    originalDate: string;
    idealDate: string;
    safeBackwardDays: number;
    safeForwardDays: number;
    estimatedMinutes: number;
    priority: TaskPriority;
    instructions: string;
    weatherOutcome: WeatherAdjustmentOutcome;
    cycleOffset: number;
  }

  const rawCandidates: RawCandidate[] = [];

  for (const plant of params.plants) {
    const profile = params.careProfiles[plant.id];
    if (!profile) continue;

    const intervals = computeEffectiveIntervals(plant, profile);
    const lightNeed = inferLightNeedFromText(profile.sunlight);
    const lightFit = evaluateLocationLightFit(plant.confirmedLocation, lightNeed, plant.commonName);
    const lightNote =
      lightFit.fitStatus === 'mismatch'
        ? ` Location note (${plant.confirmedLocation}): ${lightFit.hintText}`
        : '';

    const hasRecentCompletion = (taskType: TaskType, targetDate: string) =>
      params.existingTasks.some(
        (t) =>
          t.plantId === plant.id &&
          t.taskType === taskType &&
          t.status === 'completed' &&
          Math.abs(daysBetween(t.scheduledDate, targetDate)) <= 1,
      );

    // 1. Watering cycles
    const lastWatered = plant.lastWateredDate || addDays(today, -intervals.wateringDays);
    let nextWaterDate = addDays(lastWatered, intervals.wateringDays);
    if (nextWaterDate < today) {
      nextWaterDate = today;
    }

    let cycleOffset = 0;
    while (nextWaterDate <= horizonEnd) {
      if (!hasRecentCompletion('watering', nextWaterDate)) {
        const safeWindowDays = Math.max(1, Math.min(2, Math.floor(intervals.wateringDays / 3)));
        const weatherOutcome = evaluateWeatherAdjustment({
          plant,
          targetDate: nextWaterDate,
          todayStr: today,
          safeForwardDays: safeWindowDays,
          weatherDaily: params.weatherDaily,
        });

        const effectiveIdealDate =
          weatherOutcome.action === 'delayed' ||
          weatherOutcome.action === 'advanced' ||
          weatherOutcome.action === 'extended'
            ? weatherOutcome.adjustedDate
            : nextWaterDate;

        const isUrgent =
          nextWaterDate <= today &&
          daysBetween(lastWatered, today) > intervals.wateringDays &&
          weatherOutcome.action !== 'skipped';

        if (effectiveIdealDate <= horizonEnd) {
          rawCandidates.push({
            plant,
            profile,
            taskType: 'watering',
            originalDate: nextWaterDate,
            idealDate: effectiveIdealDate,
            safeBackwardDays: weatherOutcome.action === 'none' && isPlantPlacedOutdoors(plant) ? 0 : 1,
            safeForwardDays: safeWindowDays,
            estimatedMinutes: 10,
            priority: isUrgent ? 'urgent' : 'high',
            instructions: `Check top soil moisture first (${profile.soilMoisturePreference || 'feel top 2-3 cm'}). ${profile.wateringAmount || 'Water evenly until drainage begins.'}${lightNote}`,
            weatherOutcome,
            cycleOffset,
          });
        }
      }
      nextWaterDate = addDays(nextWaterDate, intervals.wateringDays);
      cycleOffset++;
    }

    // 2. Fertilizing schedule (prefers evening)
    const lastFert = plant.lastFertilizedDate || addDays(today, -Math.floor(intervals.fertilizingDays / 2));
    let nextFertDate = addDays(lastFert, intervals.fertilizingDays);
    if (nextFertDate < today) nextFertDate = addDays(today, 1);
    if (nextFertDate <= horizonEnd && !hasRecentCompletion('fertilizing', nextFertDate)) {
      rawCandidates.push({
        plant,
        profile,
        taskType: 'fertilizing',
        originalDate: nextFertDate,
        idealDate: nextFertDate,
        safeBackwardDays: 1,
        safeForwardDays: 4,
        estimatedMinutes: 10,
        priority: 'medium',
        instructions: `Apply ${profile.fertilizerType || 'balanced diluted fertilizer'} to moist soil only (evening feeding reduces leaf scorch).`,
        weatherOutcome: { action: 'none', adjustedDate: nextFertDate, reason: '' },
        cycleOffset: 1,
      });
    }

    // 3. Pruning schedule
    const nextPruneDate = addDays(today, Math.min(horizonDays, intervals.pruningDays));
    if (intervals.pruningDays <= horizonDays && nextPruneDate <= horizonEnd && !hasRecentCompletion('pruning', nextPruneDate)) {
      rawCandidates.push({
        plant,
        profile,
        taskType: 'pruning',
        originalDate: nextPruneDate,
        idealDate: nextPruneDate,
        safeBackwardDays: 2,
        safeForwardDays: 4,
        estimatedMinutes: 12,
        priority: 'low',
        instructions: 'Trim spent blooms, yellowing leaves, or leggy stems cleanly with sanitized shears.',
        weatherOutcome: { action: 'none', adjustedDate: nextPruneDate, reason: '' },
        cycleOffset: 2,
      });
    }

    // 4. Pest & Soil Inspection
    const nextInspectDate = addDays(today, Math.min(7, intervals.pestInspectionDays));
    if (nextInspectDate <= horizonEnd && !hasRecentCompletion('pest_inspection', nextInspectDate)) {
      rawCandidates.push({
        plant,
        profile,
        taskType: 'pest_inspection',
        originalDate: nextInspectDate,
        idealDate: nextInspectDate,
        safeBackwardDays: 1,
        safeForwardDays: 3,
        estimatedMinutes: 8,
        priority: 'low',
        instructions: 'Inspect leaf undersides, stems, and topsoil for spider mites, mealybugs, or fungus gnats.',
        weatherOutcome: { action: 'none', adjustedDate: nextInspectDate, reason: '' },
        cycleOffset: 2,
      });
    }

    // 5. Urgent follow-up if unresolved health history entry exists
    const activeIssue = params.healthHistory.find(
      (h) => h.plantId === plant.id && !h.resolved && h.issueType !== 'recovery_progress',
    );
    if (activeIssue && !hasRecentCompletion('soil_inspection', today)) {
      rawCandidates.push({
        plant,
        profile,
        taskType: activeIssue.issueType === 'pest_infestation' ? 'pest_inspection' : 'soil_inspection',
        originalDate: today,
        idealDate: today,
        safeBackwardDays: 0,
        safeForwardDays: 1,
        estimatedMinutes: 12,
        priority: 'urgent',
        instructions: `Follow-up check for logged ${activeIssue.issueType.replace(/_/g, ' ')}: ${activeIssue.description.slice(0, 140)}`,
        weatherOutcome: { action: 'none', adjustedDate: today, reason: '' },
        cycleOffset: 3,
      });
    }
  }

  // Order candidates so urgent/high tasks claim slots and establish room sessions first,
  // allowing fertilizing/pruning/pest checks to spread naturally to lighter adjacent days.
  const priorityWeight: Record<TaskPriority, number> = {
    urgent: 0,
    high: 1,
    medium: 2,
    low: 3,
  };
  rawCandidates.sort((a, b) => {
    if (a.idealDate !== b.idealDate) return a.idealDate.localeCompare(b.idealDate);
    if (priorityWeight[a.priority] !== priorityWeight[b.priority]) {
      return priorityWeight[a.priority] - priorityWeight[b.priority];
    }
    return (a.plant.confirmedLocation || '').localeCompare(b.plant.confirmedLocation || '');
  });

  for (const cand of rawCandidates) {
    const roomLocation = cand.plant.confirmedLocation || 'Living Room';

    // Record weather adjustment if triggered
    if (cand.weatherOutcome.action !== 'none') {
      adjustments.push({
        ownerId: params.ownerId,
        plantId: cand.plant.id,
        plantName: cand.plant.commonName,
        taskType: cand.taskType,
        action: cand.weatherOutcome.action,
        originalDate: cand.originalDate,
        adjustedDate: cand.weatherOutcome.adjustedDate,
        reason: cand.weatherOutcome.reason,
        reasonHi: cand.weatherOutcome.reasonHi,
        weatherSummary: cand.weatherOutcome.weatherSummary || '',
      });
    }

    // If weather auto-skipped outdoor watering, emit a skipped record with clear reason
    if (cand.weatherOutcome.action === 'skipped') {
      generated.push({
        ownerId: params.ownerId,
        plantId: cand.plant.id,
        plantName: cand.plant.commonName,
        plantPhoto: cand.plant.photoDataUrl || '',
        taskType: cand.taskType,
        scheduledDate: cand.weatherOutcome.adjustedDate,
        recommendedTime: '08:00',
        safeWindowStart: cand.weatherOutcome.adjustedDate,
        safeWindowEnd: addDays(cand.weatherOutcome.adjustedDate, 1),
        estimatedMinutes: cand.estimatedMinutes,
        instructions: cand.instructions,
        priority: 'medium',
        status: 'skipped',
        rescheduleReason: cand.weatherOutcome.reason,
        needsExternalHelp: false,
        roomLocation,
        sessionGroup: `${cand.weatherOutcome.adjustedDate}::${roomLocation.toLowerCase()}`,
        weatherAdjusted: true,
        adjustmentReason: cand.weatherOutcome.reason,
        weatherAction: 'skipped',
        originalScheduledDate: cand.originalDate,
        weatherReasonEn: cand.weatherOutcome.reason,
        weatherReasonHi: cand.weatherOutcome.reasonHi,
      });
      continue;
    }

    const slot = findSafeScheduledSlot({
      schedule: params.schedule,
      idealDate: cand.idealDate,
      todayStr: today,
      safeBackwardDays: cand.safeBackwardDays,
      safeForwardDays: cand.safeForwardDays,
      durationMins: cand.estimatedMinutes,
      taskType: cand.taskType,
      slotOffset: cand.cycleOffset,
      dailyCounts,
      maxTasksPerDay,
      roomSessions,
      roomLocation,
    });

    const weatherAdjusted = cand.weatherOutcome.action !== 'none';
    const combinedReason = [cand.weatherOutcome.reason, slot.movedReason].filter(Boolean).join(' · ');

    generated.push({
      ownerId: params.ownerId,
      plantId: cand.plant.id,
      plantName: cand.plant.commonName,
      plantPhoto: cand.plant.photoDataUrl || '',
      taskType: cand.taskType,
      scheduledDate: slot.scheduledDate,
      recommendedTime: slot.recommendedTime,
      safeWindowStart: cand.idealDate,
      safeWindowEnd: addDays(cand.idealDate, cand.safeForwardDays),
      estimatedMinutes: cand.estimatedMinutes,
      instructions: cand.instructions,
      priority: slot.needsExternalHelp ? 'urgent' : cand.priority,
      status: slot.scheduledDate < today ? 'overdue' : 'pending',
      rescheduleReason: combinedReason,
      needsExternalHelp: slot.needsExternalHelp,
      roomLocation,
      sessionGroup: slot.sessionGroup || `${slot.scheduledDate}::${roomLocation.toLowerCase()}`,
      weatherAdjusted,
      weatherAction: cand.weatherOutcome.action,
      originalScheduledDate: cand.originalDate,
      originalRecommendedTime: slot.recommendedTime,
      weatherReasonEn: cand.weatherOutcome.reason,
      weatherReasonHi: cand.weatherOutcome.reasonHi,
      ...(weatherAdjusted ? { adjustmentReason: cand.weatherOutcome.reason } : {}),
    });
  }

  const workloadByDay: Record<string, number> = {};
  for (const [day, count] of dailyCounts.entries()) {
    workloadByDay[day] = count;
  }

  return {
    tasks: generated.sort((a, b) =>
      `${a.scheduledDate} ${a.recommendedTime}`.localeCompare(`${b.scheduledDate} ${b.recommendedTime}`),
    ),
    adjustments,
    workloadByDay,
  };
}

export function generatePlantTasksForHorizon(params: {
  ownerId: string;
  plant: Plant;
  profile: PlantCareProfile;
  schedule: UserSchedule;
  existingTasks: CareTask[];
  healthHistory: PlantHealthEntry[];
  weatherDaily?: DailyWeatherForecast[];
  todayStr?: string;
  horizonDays?: number;
}): Array<Omit<CareTask, 'id' | 'createdAt' | 'updatedAt'>> {
  const result = scheduleGardenHorizon({
    ownerId: params.ownerId,
    plants: [params.plant],
    careProfiles: { [params.plant.id]: params.profile },
    schedule: params.schedule,
    existingTasks: params.existingTasks,
    healthHistory: params.healthHistory,
    weatherDaily: params.weatherDaily,
    todayStr: params.todayStr,
    horizonDays: params.horizonDays ?? 21,
  });
  return result.tasks;
}

export function recalculatePendingTasksForRoutineChange(params: {
  pendingTasks: CareTask[];
  newSchedule: UserSchedule;
  todayStr?: string;
}): Array<{
  taskId: string;
  scheduledDate: string;
  recommendedTime: string;
  rescheduleReason: string;
  needsExternalHelp: boolean;
}> {
  const today = params.todayStr || formatLocalDate(new Date(), params.newSchedule.timezone);
  const updates: Array<{
    taskId: string;
    scheduledDate: string;
    recommendedTime: string;
    rescheduleReason: string;
    needsExternalHelp: boolean;
  }> = [];

  const dailyCounts = new Map<string, number>();
  const roomSessions = new Map<string, string>();

  params.pendingTasks.forEach((task, idx) => {
    if (task.status === 'completed' || task.status === 'skipped') return;
    const safeDays = task.priority === 'urgent' ? 1 : 2;
    const slot = findSafeScheduledSlot({
      schedule: params.newSchedule,
      idealDate: task.scheduledDate,
      todayStr: today,
      safeBackwardDays: 0,
      safeForwardDays: safeDays,
      durationMins: task.estimatedMinutes || 10,
      taskType: task.taskType,
      slotOffset: idx,
      dailyCounts,
      maxTasksPerDay: 5,
      roomSessions,
      roomLocation: task.roomLocation,
    });

    const moved =
      slot.scheduledDate !== task.scheduledDate ||
      slot.recommendedTime !== task.recommendedTime ||
      slot.needsExternalHelp !== task.needsExternalHelp;

    if (moved) {
      const reason = slot.needsExternalHelp
        ? slot.movedReason || 'Updated routine leaves no free slot in safe care window; consider asking someone for help.'
        : `Moved from ${task.scheduledDate} ${formatTime12h(task.recommendedTime)} to ${slot.scheduledDate} ${formatTime12h(slot.recommendedTime)} to match your updated daily routine.`;
      updates.push({
        taskId: task.id,
        scheduledDate: slot.scheduledDate,
        recommendedTime: slot.recommendedTime,
        rescheduleReason: reason,
        needsExternalHelp: slot.needsExternalHelp,
      });
    }
  });

  return updates;
}
