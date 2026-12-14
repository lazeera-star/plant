import type {
  CareTask,
  Plant,
  PlantHealthEntry,
  PlantScanRecord,
  SupportedLanguage,
  TaskHistoryEntry,
} from '../types.ts';
import type { SoundPackId } from './sound.ts';
import { addDaysToYYYYMMDD } from './supabase.ts';

// ---------------------------------------------------------------------------
// Positive-Only Gamification Rules & Constants
// ---------------------------------------------------------------------------

export type GameActionType =
  | 'watering'
  | 'fertilizing'
  | 'pruning'
  | 'pest_inspection'
  | 'repotting'
  | 'soil_inspection'
  | 'leaf_cleaning'
  | 'misting'
  | 'scan'
  | 'add_plant';

export const XP_BY_ACTION: Record<GameActionType, number> = {
  watering: 10,
  fertilizing: 15,
  pruning: 15,
  pest_inspection: 10,
  repotting: 25,
  soil_inspection: 10,
  leaf_cleaning: 10,
  misting: 10,
  scan: 20,
  add_plant: 30,
};

export const COINS_BY_ACTION: Record<GameActionType, number> = {
  watering: 10,
  fertilizing: 15,
  pruning: 15,
  pest_inspection: 10,
  repotting: 20,
  soil_inspection: 10,
  leaf_cleaning: 10,
  misting: 10,
  scan: 15,
  add_plant: 20,
};

export const STAMP_ALBUM_SIZE = 12;
export const EARLY_COMPLETION_GRACE_HOURS = 4;
export const DAILY_SCAN_REWARD_CAP = 5;

export interface LevelDefinition {
  level: number;
  titleEn: string;
  titleHi: string;
  minXp: number;
}

export const LEVEL_DEFINITIONS: readonly LevelDefinition[] = [
  { level: 1, titleEn: 'Seedling', titleHi: 'अंकुर', minXp: 0 },
  { level: 2, titleEn: 'Sprout', titleHi: 'कोंपल', minXp: 100 },
  { level: 3, titleEn: 'Gardener', titleHi: 'माली', minXp: 250 },
  { level: 4, titleEn: 'Green Thumb', titleHi: 'हरित अंगूठा', minXp: 500 },
  { level: 5, titleEn: 'Botanist', titleHi: 'वनस्पति प्रेमी', minXp: 900 },
  { level: 6, titleEn: 'Plant Whisperer', titleHi: 'पौधों के मित्र', minXp: 1400 },
];

export type CosmeticCategory = 'theme' | 'frame' | 'sound_pack';
export type GardenThemeId = 'classic_sage' | 'terracotta_pot' | 'monsoon_fern';
export type StampFrameId = 'classic_perforated' | 'gold_botanical' | 'pressed_herbarium';

export interface CosmeticItem {
  id: string;
  category: CosmeticCategory;
  cost: number;
  labelEn: string;
  labelHi: string;
  descEn: string;
  descHi: string;
  previewSwatch: string;
}

export const COSMETIC_CATALOG: readonly CosmeticItem[] = [
  // Themes
  {
    id: 'classic_sage',
    category: 'theme',
    cost: 0,
    labelEn: 'Botanical Cream',
    labelHi: 'बोटैनिकल क्रीम',
    descEn: 'Warm heritage paper and sage green.',
    descHi: 'सौम्य क्रीम और सेज हरा रंग।',
    previewSwatch: '#E4EAD9',
  },
  {
    id: 'terracotta_pot',
    category: 'theme',
    cost: 40,
    labelEn: 'Sunlit Terracotta',
    labelHi: 'धूप भरी टेराकोटा',
    descEn: 'Warm clay accents on cream canvas.',
    descHi: 'मिट्टी के गमले जैसी गर्म आभा।',
    previewSwatch: '#E9CFC2',
  },
  {
    id: 'monsoon_fern',
    category: 'theme',
    cost: 60,
    labelEn: 'Monsoon Fern',
    labelHi: 'मानसून फ़र्न',
    descEn: 'Cool misty dew and deep moss tones.',
    descHi: 'बारिश की बूँदों और काई जैसे शांत रंग।',
    previewSwatch: '#D5E5DC',
  },
  // Stamp Frames
  {
    id: 'classic_perforated',
    category: 'frame',
    cost: 0,
    labelEn: 'Classic Postmark',
    labelHi: 'क्लासिक डाक टिकट',
    descEn: 'Crisp cream perforated postage border.',
    descHi: 'साफ़ छिद्रित डाक टिकट बॉर्डर।',
    previewSwatch: '#FFFFFF',
  },
  {
    id: 'gold_botanical',
    category: 'frame',
    cost: 50,
    labelEn: 'Gilded Herbarium',
    labelHi: 'सुनहरा हर्बेरियम',
    descEn: 'Warm antique gold inner specimen line.',
    descHi: 'सुनहरी बारीक बॉर्डर वाला टिकट फ्रेम।',
    previewSwatch: '#D4A843',
  },
  {
    id: 'pressed_herbarium',
    category: 'frame',
    cost: 75,
    labelEn: 'Pressed Specimen',
    labelHi: 'संग्रहालय फ़्रेम',
    descEn: 'Double museum-sheet botanical border.',
    descHi: 'दोहरी संग्रहालय शैली की बॉर्डर।',
    previewSwatch: '#123524',
  },
  // Sound Packs
  {
    id: 'botanical',
    category: 'sound_pack',
    cost: 0,
    labelEn: 'Botanical Chimes',
    labelHi: 'बोटैनिकल धुन',
    descEn: 'Gentle droplets and soft paper taps.',
    descHi: 'कोमल बूँदें और हल्की कागज़ी ध्वनि।',
    previewSwatch: '#6C9A7B',
  },
  {
    id: 'marimba',
    category: 'sound_pack',
    cost: 45,
    labelEn: 'Woodland Marimba',
    labelHi: 'वुडलैंड मरिम्बा',
    descEn: 'Warm woody percussive notes.',
    descHi: 'लकड़ी के सुरों वाली मधुर ध्वनि।',
    previewSwatch: '#B47C4E',
  },
  {
    id: 'windchime',
    category: 'sound_pack',
    cost: 65,
    labelEn: 'Breeze Windchime',
    labelHi: 'पवन झंकार',
    descEn: 'Airy high harmonic chimes.',
    descHi: 'हवा में गूँजती हल्की झंकार।',
    previewSwatch: '#7CA3B8',
  },
];

export type BadgeId =
  | 'first_plant'
  | 'first_scan'
  | 'streak_7'
  | 'streak_30'
  | 'early_bird'
  | 'plant_doctor'
  | 'collector_10'
  | 'good_neighbor';

export interface BadgeStatus {
  id: BadgeId;
  titleEn: string;
  titleHi: string;
  descEn: string;
  descHi: string;
  unlocked: boolean;
  progressLabelEn: string;
  progressLabelHi: string;
}

export interface SpeciesStamp {
  speciesKey: string;
  commonName: string;
  scientificName?: string;
  category?: string;
  discoveredDate: string; // YYYY-MM-DD
  photoUrl?: string;
}

export interface GameRewardEvent {
  id: string;
  actionType: GameActionType;
  plantId?: string;
  date: string; // YYYY-MM-DD
  xp: number;
  coins: number;
  timestampIso: string;
  localHour: number;
  goalMetByThisEvent?: boolean;
}

export interface GameProgressState {
  events: GameRewardEvent[];
  coinsSpent: number;
  goalMetDates: string[]; // YYYY-MM-DD
  speciesStamps: SpeciesStamp[];
  unlockedCosmetics: string[];
  equippedTheme: GardenThemeId;
  equippedFrame: StampFrameId;
  equippedSoundPack: SoundPackId;
  vacationMode: boolean;
  vacationDates: string[]; // YYYY-MM-DD
  caretakerUpdatesSent: number;
  plantTreatmentsCompleted: number;
}

export const INITIAL_GAME_PROGRESS_STATE: GameProgressState = {
  events: [],
  coinsSpent: 0,
  goalMetDates: [],
  speciesStamps: [],
  unlockedCosmetics: ['classic_sage', 'classic_perforated', 'botanical'],
  equippedTheme: 'classic_sage',
  equippedFrame: 'classic_perforated',
  equippedSoundPack: 'botanical',
  vacationMode: false,
  vacationDates: [],
  caretakerUpdatesSent: 0,
  plantTreatmentsCompleted: 0,
};

export interface LevelProgressInfo {
  level: number;
  titleEn: string;
  titleHi: string;
  totalXp: number;
  currentLevelMinXp: number;
  nextLevelMinXp: number | null;
  xpIntoLevel: number;
  xpNeededForNext: number;
  progressPct: number;
  isMaxLevel: boolean;
}

export interface RewardEvaluationInput {
  actionType: GameActionType;
  plantId?: string;
  /** Scheduled YYYY-MM-DD for task completions (checked against early-completion guard) */
  scheduledDate?: string;
  /** Optional HH:mm scheduled local time (default 08:00) */
  scheduledTimeHHMM?: string;
  /** Today's YYYY-MM-DD in user's local calendar */
  todayYYYYMMDD: string;
  /** Current timestamp (defaults to new Date()) */
  now?: Date;
  /** Whether completing this action finishes all of today's tasks */
  completesDailyGoal?: boolean;
}

export interface GameRewardReceipt {
  eligible: boolean;
  reason?: 'too_early' | 'daily_cap';
  eventId?: string;
  xpAwarded: number;
  coinsAwarded: number;
  previousLevel: number;
  newLevel: number;
  leveledUp: boolean;
  dailyGoalMetNow: boolean;
  completedAlbumNow: boolean;
}

export interface StreakSummary {
  currentStreak: number;
  bestStreak: number;
  goalMetToday: boolean;
  restDayUsedThisWeek: boolean;
  vacationMode: boolean;
  totalGoalDays: number;
}

export interface PlantHappinessInfo {
  score: number; // 45..100 (always positive, never 0)
  tier: 'thriving' | 'happy' | 'needs_boost';
  labelEn: string;
  labelHi: string;
  messageEn: string;
  messageHi: string;
}

export interface WeeklyRecapSummary {
  weekStartDate: string;
  weekEndDate: string;
  xpEarned: number;
  coinsEarned: number;
  tasksCompleted: number;
  stampsCollected: number;
  speciesDiscovered: number;
  badgesUnlockedCount: number;
  totalBadgesCount: number;
}

// ---------------------------------------------------------------------------
// Pure Helpers
// ---------------------------------------------------------------------------

export function normalizeGameActionType(taskType?: string): GameActionType {
  const clean = (taskType || 'watering').trim().toLowerCase();
  switch (clean) {
    case 'watering':
    case 'water':
      return 'watering';
    case 'fertilizing':
    case 'fertilize':
      return 'fertilizing';
    case 'pruning':
    case 'prune':
      return 'pruning';
    case 'pest_inspection':
    case 'pest_check':
    case 'pest':
      return 'pest_inspection';
    case 'repotting':
    case 'repot':
      return 'repotting';
    case 'soil_inspection':
      return 'soil_inspection';
    case 'leaf_cleaning':
      return 'leaf_cleaning';
    case 'misting':
    case 'mist':
      return 'misting';
    case 'scan':
      return 'scan';
    case 'add_plant':
      return 'add_plant';
    default:
      return 'watering';
  }
}

export function getLevelInfoForXp(totalXp: number): LevelProgressInfo {
  const safeXp = Math.max(0, Math.floor(Number.isFinite(totalXp) ? totalXp : 0));
  let current = LEVEL_DEFINITIONS[0];
  let next: LevelDefinition | null = LEVEL_DEFINITIONS[1] ?? null;

  for (let i = 0; i < LEVEL_DEFINITIONS.length; i++) {
    if (safeXp >= LEVEL_DEFINITIONS[i].minXp) {
      current = LEVEL_DEFINITIONS[i];
      next = LEVEL_DEFINITIONS[i + 1] ?? null;
    }
  }

  if (!next) {
    return {
      level: current.level,
      titleEn: current.titleEn,
      titleHi: current.titleHi,
      totalXp: safeXp,
      currentLevelMinXp: current.minXp,
      nextLevelMinXp: null,
      xpIntoLevel: safeXp - current.minXp,
      xpNeededForNext: 0,
      progressPct: 100,
      isMaxLevel: true,
    };
  }

  const span = Math.max(1, next.minXp - current.minXp);
  const xpIntoLevel = Math.max(0, safeXp - current.minXp);
  const progressPct = Math.min(100, Math.round((xpIntoLevel / span) * 100));

  return {
    level: current.level,
    titleEn: current.titleEn,
    titleHi: current.titleHi,
    totalXp: safeXp,
    currentLevelMinXp: current.minXp,
    nextLevelMinXp: next.minXp,
    xpIntoLevel,
    xpNeededForNext: Math.max(0, next.minXp - safeXp),
    progressPct,
    isMaxLevel: false,
  };
}

function parseScheduledDueTimestampMs(
  scheduledDate: string,
  scheduledTimeHHMM?: string,
): number | null {
  const dateMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec((scheduledDate || '').trim());
  if (!dateMatch) return null;
  const year = Number(dateMatch[1]);
  const month = Number(dateMatch[2]);
  const day = Number(dateMatch[3]);

  let hour = 8;
  let minute = 0;
  const timeMatch = /^(\d{1,2}):(\d{2})$/.exec((scheduledTimeHHMM || '').trim());
  if (timeMatch) {
    hour = Math.max(0, Math.min(23, Number(timeMatch[1])));
    minute = Math.max(0, Math.min(59, Number(timeMatch[2])));
  }

  return new Date(year, month - 1, day, hour, minute, 0, 0).getTime();
}

/**
 * Integrity check: returns true if a task is scheduled more than
 * EARLY_COMPLETION_GRACE_HOURS (4 hours) in the future.
 */
export function isTaskTooEarlyForReward(
  scheduledDate: string | undefined,
  todayYYYYMMDD: string,
  now: Date = new Date(),
  scheduledTimeHHMM?: string,
): boolean {
  if (!scheduledDate) return false;
  const cleanDate = scheduledDate.trim().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(cleanDate)) return false;

  // Due today or overdue is always eligible
  if (cleanDate <= todayYYYYMMDD) return false;

  // Future date: only eligible if within EARLY_COMPLETION_GRACE_HOURS of due timestamp
  const dueMs = parseScheduledDueTimestampMs(cleanDate, scheduledTimeHHMM);
  if (dueMs === null) return true;

  const graceMs = EARLY_COMPLETION_GRACE_HOURS * 60 * 60 * 1000;
  return dueMs - now.getTime() > graceMs;
}

function extractIsoStringFromUnknown(value: unknown): string {
  if (typeof value === 'string') return value;
  if (value instanceof Date && Number.isFinite(value.getTime())) {
    return value.toISOString();
  }
  if (
    value &&
    typeof value === 'object' &&
    'toDate' in value &&
    typeof (value as { toDate?: unknown }).toDate === 'function'
  ) {
    try {
      const d = (value as { toDate: () => Date }).toDate();
      if (d instanceof Date && Number.isFinite(d.getTime())) return d.toISOString();
    } catch {
      return '';
    }
  }
  return '';
}

export function computeTotalXpFromState(
  state: GameProgressState,
  historicalCareLogs: TaskHistoryEntry[] = [],
): number {
  const eventXp = state.events.reduce((sum, ev) => sum + Math.max(0, ev.xp || 0), 0);

  // Backfill credit from historical care logs not already represented in reward events
  // (deduplicated by date + plantId + normalized actionType, respecting daily cap).
  const rewardedKeys = new Set<string>();
  for (const ev of state.events) {
    if (ev.plantId) {
      rewardedKeys.add(`${ev.date}|${ev.plantId}|${ev.actionType}`);
    }
  }

  let logXp = 0;
  for (const log of historicalCareLogs) {
    if (log.outcome !== 'completed') continue;
    const logDate = extractIsoStringFromUnknown(log.completedAt).slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(logDate)) continue;
    const actionType = normalizeGameActionType(log.taskType);
    const key = `${logDate}|${log.plantId}|${actionType}`;
    if (rewardedKeys.has(key)) continue;
    rewardedKeys.add(key);
    logXp += XP_BY_ACTION[actionType] ?? 10;
  }

  return eventXp + logXp;
}

export function computeCoinsBalance(
  state: GameProgressState,
  historicalCareLogs: TaskHistoryEntry[] = [],
): number {
  const eventCoins = state.events.reduce((sum, ev) => sum + Math.max(0, ev.coins || 0), 0);
  const rewardedKeys = new Set<string>();
  for (const ev of state.events) {
    if (ev.plantId) {
      rewardedKeys.add(`${ev.date}|${ev.plantId}|${ev.actionType}`);
    }
  }

  let logCoins = 0;
  for (const log of historicalCareLogs) {
    if (log.outcome !== 'completed') continue;
    const logDate = extractIsoStringFromUnknown(log.completedAt).slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(logDate)) continue;
    const actionType = normalizeGameActionType(log.taskType);
    const key = `${logDate}|${log.plantId}|${actionType}`;
    if (rewardedKeys.has(key)) continue;
    rewardedKeys.add(key);
    logCoins += COINS_BY_ACTION[actionType] ?? 10;
  }

  return Math.max(0, eventCoins + logCoins - Math.max(0, state.coinsSpent || 0));
}

export function awardGameAction(
  state: GameProgressState,
  input: RewardEvaluationInput,
  historicalCareLogs: TaskHistoryEntry[] = [],
): { nextState: GameProgressState; receipt: GameRewardReceipt } {
  const now = input.now ?? new Date();
  const actionType = input.actionType;
  const previousXp = computeTotalXpFromState(state, historicalCareLogs);
  const previousLevel = getLevelInfoForXp(previousXp).level;

  // 1. Integrity: No reward for completing tasks more than 4 hours before due
  const isCareTaskAction = actionType !== 'scan' && actionType !== 'add_plant';
  if (
    isCareTaskAction &&
    isTaskTooEarlyForReward(
      input.scheduledDate,
      input.todayYYYYMMDD,
      now,
      input.scheduledTimeHHMM,
    )
  ) {
    return {
      nextState: state,
      receipt: {
        eligible: false,
        reason: 'too_early',
        xpAwarded: 0,
        coinsAwarded: 0,
        previousLevel,
        newLevel: previousLevel,
        leveledUp: false,
        dailyGoalMetNow: false,
        completedAlbumNow: false,
      },
    };
  }

  // 2. Integrity: Daily cap per plant and task type (and daily scan cap)
  if (actionType === 'scan') {
    const scansToday = state.events.filter(
      (ev) => ev.actionType === 'scan' && ev.date === input.todayYYYYMMDD,
    ).length;
    if (scansToday >= DAILY_SCAN_REWARD_CAP) {
      return {
        nextState: state,
        receipt: {
          eligible: false,
          reason: 'daily_cap',
          xpAwarded: 0,
          coinsAwarded: 0,
          previousLevel,
          newLevel: previousLevel,
          leveledUp: false,
          dailyGoalMetNow: false,
          completedAlbumNow: false,
        },
      };
    }
  } else if (actionType === 'add_plant' && input.plantId) {
    const alreadyAdded = state.events.some(
      (ev) => ev.actionType === 'add_plant' && ev.plantId === input.plantId,
    );
    if (alreadyAdded) {
      return {
        nextState: state,
        receipt: {
          eligible: false,
          reason: 'daily_cap',
          xpAwarded: 0,
          coinsAwarded: 0,
          previousLevel,
          newLevel: previousLevel,
          leveledUp: false,
          dailyGoalMetNow: false,
          completedAlbumNow: false,
        },
      };
    }
  } else if (input.plantId) {
    const alreadyRewardedToday = state.events.some(
      (ev) =>
        ev.date === input.todayYYYYMMDD &&
        ev.plantId === input.plantId &&
        ev.actionType === actionType,
    );
    if (alreadyRewardedToday) {
      return {
        nextState: state,
        receipt: {
          eligible: false,
          reason: 'daily_cap',
          xpAwarded: 0,
          coinsAwarded: 0,
          previousLevel,
          newLevel: previousLevel,
          leveledUp: false,
          dailyGoalMetNow: false,
          completedAlbumNow: false,
        },
      };
    }
  }

  const xpAwarded = XP_BY_ACTION[actionType] ?? 10;
  const coinsAwarded = COINS_BY_ACTION[actionType] ?? 10;
  const alreadyMetGoalToday = state.goalMetDates.includes(input.todayYYYYMMDD);
  const dailyGoalMetNow = Boolean(input.completesDailyGoal && !alreadyMetGoalToday);

  const eventId = `gev_${now.getTime()}_${Math.random().toString(36).slice(2, 8)}`;
  const newEvent: GameRewardEvent = {
    id: eventId,
    actionType,
    plantId: input.plantId,
    date: input.todayYYYYMMDD,
    xp: xpAwarded,
    coins: coinsAwarded,
    timestampIso: now.toISOString(),
    localHour: now.getHours(),
    goalMetByThisEvent: dailyGoalMetNow,
  };

  const nextGoalDates = dailyGoalMetNow
    ? Array.from(new Set([...state.goalMetDates, input.todayYYYYMMDD])).sort()
    : state.goalMetDates;

  const nextState: GameProgressState = {
    ...state,
    events: [newEvent, ...state.events].slice(0, 500),
    goalMetDates: nextGoalDates,
  };

  const newXp = computeTotalXpFromState(nextState, historicalCareLogs);
  const newLevel = getLevelInfoForXp(newXp).level;
  const completedAlbumNow =
    dailyGoalMetNow &&
    nextGoalDates.length > 0 &&
    nextGoalDates.length % STAMP_ALBUM_SIZE === 0;

  return {
    nextState,
    receipt: {
      eligible: true,
      eventId,
      xpAwarded,
      coinsAwarded,
      previousLevel,
      newLevel,
      leveledUp: newLevel > previousLevel,
      dailyGoalMetNow,
      completedAlbumNow,
    },
  };
}

/**
 * Reverses XP, coins, daily-cap entry, and any daily-goal stamp granted by a
 * specific reward receipt when the user taps Undo.
 */
export function revertGameAction(
  state: GameProgressState,
  receipt?: GameRewardReceipt | null,
): GameProgressState {
  if (!receipt || !receipt.eligible || !receipt.eventId) {
    return state;
  }

  const target = state.events.find((ev) => ev.id === receipt.eventId);
  if (!target) {
    return state;
  }

  const remainingEvents = state.events.filter((ev) => ev.id !== receipt.eventId);
  const nextGoalDates = target.goalMetByThisEvent
    ? state.goalMetDates.filter((d) => d !== target.date)
    : state.goalMetDates;

  return {
    ...state,
    events: remainingEvents,
    goalMetDates: nextGoalDates,
  };
}

// ---------------------------------------------------------------------------
// Streak Engine (1 Free Rest Day per Week + Vacation Mode Protection)
// ---------------------------------------------------------------------------

function getIsoWeekKey(dateYYYYMMDD: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateYYYYMMDD);
  if (!match) return dateYYYYMMDD;
  const d = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
  const dayNum = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
  const weekNo = Math.ceil(((d.getTime() - yearStart.getTime()) / 86400000 + 1) / 7);
  return `${d.getUTCFullYear()}-W${String(weekNo).padStart(2, '0')}`;
}

export function getEffectiveGoalMetDates(
  state: GameProgressState,
  careLogs: TaskHistoryEntry[] = [],
): string[] {
  const dateSet = new Set<string>(state.goalMetDates);
  for (const log of careLogs) {
    if (log.outcome === 'completed') {
      const d = extractIsoStringFromUnknown(log.completedAt).slice(0, 10);
      if (/^\d{4}-\d{2}-\d{2}$/.test(d)) {
        dateSet.add(d);
      }
    }
  }
  return Array.from(dateSet).sort();
}

export function computeStreakSummary(
  state: GameProgressState,
  todayYYYYMMDD: string,
  careLogs: TaskHistoryEntry[] = [],
): StreakSummary {
  const effectiveGoalDates = getEffectiveGoalMetDates(state, careLogs);
  const goalSet = new Set<string>(effectiveGoalDates);
  const vacationSet = new Set<string>(state.vacationDates);
  if (state.vacationMode) {
    vacationSet.add(todayYYYYMMDD);
  }

  const goalMetToday = goalSet.has(todayYYYYMMDD);
  const currentWeekKey = getIsoWeekKey(todayYYYYMMDD);

  // Walk backwards from today (or yesterday if today isn't completed yet)
  let cursor = goalMetToday ? todayYYYYMMDD : addDaysToYYYYMMDD(todayYYYYMMDD, -1);
  let currentStreak = 0;
  const restUsedByWeek = new Map<string, number>();

  for (let i = 0; i < 365; i++) {
    if (goalSet.has(cursor)) {
      currentStreak += 1;
      cursor = addDaysToYYYYMMDD(cursor, -1);
      continue;
    }
    if (vacationSet.has(cursor)) {
      // Vacation mode pauses the streak without breaking or inflating it
      cursor = addDaysToYYYYMMDD(cursor, -1);
      continue;
    }
    const wk = getIsoWeekKey(cursor);
    const used = restUsedByWeek.get(wk) || 0;
    // Allow 1 free rest day per week ONLY if there is an earlier goal day to bridge to
    const prevDay = addDaysToYYYYMMDD(cursor, -1);
    if (used < 1 && (goalSet.has(prevDay) || vacationSet.has(prevDay))) {
      restUsedByWeek.set(wk, used + 1);
      cursor = prevDay;
      continue;
    }
    break;
  }

  // Compute best historical streak (also respecting 1 free rest day per week & vacation dates)
  let bestStreak = currentStreak;
  if (effectiveGoalDates.length > 0) {
    const firstDate = effectiveGoalDates[0];
    let run = 0;
    let scan = firstDate;
    const histRestByWeek = new Map<string, number>();

    for (let guard = 0; guard < 1000 && scan <= todayYYYYMMDD; guard++) {
      if (goalSet.has(scan)) {
        run += 1;
        if (run > bestStreak) bestStreak = run;
      } else if (vacationSet.has(scan)) {
        // Vacation day preserves current run
      } else if (run > 0) {
        const wk = getIsoWeekKey(scan);
        const used = histRestByWeek.get(wk) || 0;
        if (used < 1) {
          histRestByWeek.set(wk, used + 1);
        } else {
          run = 0;
        }
      }
      scan = addDaysToYYYYMMDD(scan, 1);
    }
  }

  return {
    currentStreak,
    bestStreak,
    goalMetToday,
    restDayUsedThisWeek: (restUsedByWeek.get(currentWeekKey) || 0) > 0,
    vacationMode: state.vacationMode,
    totalGoalDays: effectiveGoalDates.length,
  };
}

// ---------------------------------------------------------------------------
// Species Discovery Stamps (Camera Identifications)
// ---------------------------------------------------------------------------

export function buildSpeciesStampKey(commonName?: string, scientificName?: string): string {
  const sci = (scientificName || '').trim().toLowerCase();
  if (sci && sci !== 'species undetermined' && sci !== 'species to confirm') {
    return sci;
  }
  return (commonName || 'unknown').trim().toLowerCase();
}

export function deriveSpeciesStamps(
  state: GameProgressState,
  plantScans: PlantScanRecord[] = [],
): SpeciesStamp[] {
  const byKey = new Map<string, SpeciesStamp>();

  for (const stamp of state.speciesStamps) {
    if (stamp.speciesKey) {
      byKey.set(stamp.speciesKey, stamp);
    }
  }

  // Also derive from existing camera identification scans
  for (const scan of plantScans) {
    if (scan.mode !== 'identify') continue;
    const common = (scan.commonName || '').trim();
    const sci = (scan.scientificName || '').trim();
    if (!common && !sci) continue;
    const key = buildSpeciesStampKey(common, sci);
    if (!key || key === 'unknown' || byKey.has(key)) continue;
    byKey.set(key, {
      speciesKey: key,
      commonName: common || sci,
      scientificName: sci && sci !== 'Species undetermined' ? sci : undefined,
      category: scan.category,
      discoveredDate: extractIsoStringFromUnknown(scan.createdAt).slice(0, 10),
      photoUrl: scan.imageStorageKey,
    });
  }

  return Array.from(byKey.values()).sort((a, b) =>
    (b.discoveredDate || '').localeCompare(a.discoveredDate || ''),
  );
}

// ---------------------------------------------------------------------------
// 8 Positive Badges
// ---------------------------------------------------------------------------

export function computeBadges(params: {
  state: GameProgressState;
  plants: Plant[];
  careLogs: TaskHistoryEntry[];
  plantScans: PlantScanRecord[];
  healthHistory: PlantHealthEntry[];
  streak: StreakSummary;
}): BadgeStatus[] {
  const { state, plants, careLogs, plantScans, healthHistory, streak } = params;

  const hasFirstPlant = plants.length >= 1 || state.events.some((e) => e.actionType === 'add_plant');
  const hasFirstScan = plantScans.length >= 1 || state.events.some((e) => e.actionType === 'scan');

  const hasEarlyBird =
    state.events.some((e) => e.localHour < 8 && e.actionType !== 'add_plant') ||
    careLogs.some((log) => {
      if (log.outcome !== 'completed') return false;
      const iso = extractIsoStringFromUnknown(log.completedAt);
      if (!iso) return false;
      const d = new Date(iso);
      return Number.isFinite(d.getTime()) && d.getHours() < 8;
    });

  const hasPlantDoctor =
    state.plantTreatmentsCompleted > 0 ||
    healthHistory.some((h) => h.resolved) ||
    plantScans.some((s) => s.mode === 'diagnose' && (s.treatmentApplied || Boolean(s.likelyIssue)));

  const uniqueSpecies = new Set<string>();
  for (const p of plants) {
    const key = buildSpeciesStampKey(p.commonName, p.scientificName);
    if (key && key !== 'unknown') uniqueSpecies.add(key);
  }
  for (const s of deriveSpeciesStamps(state, plantScans)) {
    uniqueSpecies.add(s.speciesKey);
  }
  const speciesCount = uniqueSpecies.size;

  const hasGoodNeighbor = state.caretakerUpdatesSent > 0;

  return [
    {
      id: 'first_plant',
      titleEn: 'First Plant',
      titleHi: 'पहला पौधा',
      descEn: 'Welcomed your first plant to the garden.',
      descHi: 'अपने बगीचे में पहला पौधा जोड़ा।',
      unlocked: hasFirstPlant,
      progressLabelEn: hasFirstPlant ? 'Earned' : '0 / 1 plant',
      progressLabelHi: hasFirstPlant ? 'अर्जित' : '0 / 1 पौधा',
    },
    {
      id: 'first_scan',
      titleEn: 'First Scan',
      titleHi: 'पहला स्कैन',
      descEn: 'Used the camera to identify or check a plant.',
      descHi: 'कैमरे से पौधे की पहचान या जांच की।',
      unlocked: hasFirstScan,
      progressLabelEn: hasFirstScan ? 'Earned' : '0 / 1 scan',
      progressLabelHi: hasFirstScan ? 'अर्जित' : '0 / 1 स्कैन',
    },
    {
      id: 'streak_7',
      titleEn: '7-Day Streak',
      titleHi: '7-दिन की लय',
      descEn: 'Met your daily care goal for 7 days.',
      descHi: '7 दिनों तक रोज़ाना देखभाल लक्ष्य पूरा किया।',
      unlocked: streak.bestStreak >= 7,
      progressLabelEn: streak.bestStreak >= 7 ? 'Earned' : `${Math.min(7, streak.bestStreak)} / 7 days`,
      progressLabelHi: streak.bestStreak >= 7 ? 'अर्जित' : `${Math.min(7, streak.bestStreak)} / 7 दिन`,
    },
    {
      id: 'streak_30',
      titleEn: '30-Day Streak',
      titleHi: '30-दिन की लय',
      descEn: 'Kept your care rhythm glowing for 30 days.',
      descHi: '30 दिनों तक देखभाल की लय बनाए रखी।',
      unlocked: streak.bestStreak >= 30,
      progressLabelEn: streak.bestStreak >= 30 ? 'Earned' : `${Math.min(30, streak.bestStreak)} / 30 days`,
      progressLabelHi: streak.bestStreak >= 30 ? 'अर्जित' : `${Math.min(30, streak.bestStreak)} / 30 दिन`,
    },
    {
      id: 'early_bird',
      titleEn: 'Early Bird',
      titleHi: 'प्रातःकालीन माली',
      descEn: 'Finished a plant care task before 8:00 AM.',
      descHi: 'सुबह 8 बजे से पहले पौधे की देखभाल की।',
      unlocked: hasEarlyBird,
      progressLabelEn: hasEarlyBird ? 'Earned' : 'Care before 8 AM',
      progressLabelHi: hasEarlyBird ? 'अर्जित' : 'सुबह 8 बजे से पहले',
    },
    {
      id: 'plant_doctor',
      titleEn: 'Plant Doctor',
      titleHi: 'पौधा चिकित्सक',
      descEn: 'Helped a plant recover from a health issue.',
      descHi: 'पौधे की समस्या के उपचार में मदद की।',
      unlocked: hasPlantDoctor,
      progressLabelEn: hasPlantDoctor ? 'Earned' : 'Treat 1 issue',
      progressLabelHi: hasPlantDoctor ? 'अर्जित' : '1 उपचार करें',
    },
    {
      id: 'collector_10',
      titleEn: 'Collector',
      titleHi: 'संग्रहकर्ता',
      descEn: 'Collected 10 unique plant species.',
      descHi: '10 अलग-अलग पौधों की प्रजातियाँ जोड़ीं।',
      unlocked: speciesCount >= 10,
      progressLabelEn: speciesCount >= 10 ? 'Earned' : `${Math.min(10, speciesCount)} / 10 species`,
      progressLabelHi: speciesCount >= 10 ? 'अर्जित' : `${Math.min(10, speciesCount)} / 10 प्रजातियाँ`,
    },
    {
      id: 'good_neighbor',
      titleEn: 'Good Neighbor',
      titleHi: 'अच्छा पड़ोसी',
      descEn: 'Shared a care update with your caretaker.',
      descHi: 'अपने केयरटेकर को देखभाल अपडेट भेजा।',
      unlocked: hasGoodNeighbor,
      progressLabelEn: hasGoodNeighbor ? 'Earned' : 'Send 1 update',
      progressLabelHi: hasGoodNeighbor ? 'अर्जित' : '1 अपडेट भेजें',
    },
  ];
}

// ---------------------------------------------------------------------------
// Plant Happiness Bar (Positive-Only, Encouraging Recovery Messages)
// ---------------------------------------------------------------------------

export function computePlantHappiness(params: {
  plant: Plant;
  careLogs?: TaskHistoryEntry[];
  careTask?: CareTask;
  nextDueDate?: string;
  todayStr: string;
}): PlantHappinessInfo {
  const { plant, careLogs = [], careTask, nextDueDate, todayStr } = params;
  const effectiveDue = careTask?.scheduledDate || nextDueDate || '';

  let daysOverdue = 0;
  if (/^\d{4}-\d{2}-\d{2}$/.test(effectiveDue) && /^\d{4}-\d{2}-\d{2}$/.test(todayStr)) {
    const dueMs = Date.parse(`${effectiveDue}T12:00:00Z`);
    const todayMs = Date.parse(`${todayStr}T12:00:00Z`);
    if (Number.isFinite(dueMs) && Number.isFinite(todayMs) && todayMs > dueMs) {
      daysOverdue = Math.round((todayMs - dueMs) / 86400000);
    }
  }

  const plantLogs = careLogs.filter(
    (l) => l.plantId === plant.id && l.outcome === 'completed',
  );
  const recentBonus = Math.min(12, plantLogs.length * 3);

  // Positive-only baseline: 88 when on time, gently eases down (never below 48)
  let score = 88 + recentBonus;
  if (effectiveDue === todayStr && careTask?.status !== 'completed') {
    score = Math.min(score, 80);
  } else if (daysOverdue > 0) {
    score = Math.max(48, 78 - Math.min(30, daysOverdue * 7));
  }
  score = Math.max(48, Math.min(100, Math.round(score)));

  if (score >= 85) {
    return {
      score,
      tier: 'thriving',
      labelEn: 'Thriving',
      labelHi: 'खिल रहा है',
      messageEn: 'Right on rhythm — loving your care!',
      messageHi: 'समय पर देखभाल से बहुत खुश है!',
    };
  }
  if (score >= 68) {
    return {
      score,
      tier: 'happy',
      labelEn: 'Happy',
      labelHi: 'खुशहाल',
      messageEn: 'Steady and content — ready whenever you are.',
      messageHi: 'स्वस्थ और संतुलित — आपकी देखभाल से प्रसन्न।',
    };
  }
  return {
    score,
    tier: 'needs_boost',
    labelEn: 'Ready for a boost',
    labelHi: 'ताज़गी के लिए तैयार',
    messageEn: 'One gentle water will perk it right back up!',
    messageHi: 'बस एक बार पानी देते ही फिर ताज़ा हो जाएगा!',
  };
}

// ---------------------------------------------------------------------------
// Weekly Recap Card
// ---------------------------------------------------------------------------

export function computeWeeklyRecap(params: {
  state: GameProgressState;
  todayYYYYMMDD: string;
  careLogs: TaskHistoryEntry[];
  badges: BadgeStatus[];
  speciesStamps: SpeciesStamp[];
}): WeeklyRecapSummary {
  const { state, todayYYYYMMDD, careLogs, badges, speciesStamps } = params;
  const weekStartDate = addDaysToYYYYMMDD(todayYYYYMMDD, -6);

  const weekEvents = state.events.filter(
    (ev) => ev.date >= weekStartDate && ev.date <= todayYYYYMMDD,
  );
  const xpEarned = weekEvents.reduce((sum, ev) => sum + ev.xp, 0);
  const coinsEarned = weekEvents.reduce((sum, ev) => sum + ev.coins, 0);

  const careTasksFromEvents = weekEvents.filter(
    (ev) => ev.actionType !== 'scan' && ev.actionType !== 'add_plant',
  ).length;
  const careTasksFromLogs = careLogs.filter((l) => {
    if (l.outcome !== 'completed') return false;
    const d = extractIsoStringFromUnknown(l.completedAt).slice(0, 10);
    return d >= weekStartDate && d <= todayYYYYMMDD;
  }).length;
  const tasksCompleted = Math.max(careTasksFromEvents, careTasksFromLogs);

  const effectiveGoalDates = getEffectiveGoalMetDates(state, careLogs);
  const stampsCollected = effectiveGoalDates.filter(
    (d) => d >= weekStartDate && d <= todayYYYYMMDD,
  ).length;

  const speciesDiscovered = speciesStamps.filter(
    (s) => s.discoveredDate >= weekStartDate && s.discoveredDate <= todayYYYYMMDD,
  ).length;

  return {
    weekStartDate,
    weekEndDate: todayYYYYMMDD,
    xpEarned,
    coinsEarned,
    tasksCompleted,
    stampsCollected,
    speciesDiscovered,
    badgesUnlockedCount: badges.filter((b) => b.unlocked).length,
    totalBadgesCount: badges.length,
  };
}

export function unlockOrEquipCosmetic(
  state: GameProgressState,
  cosmeticId: string,
  currentBalance: number,
): { nextState: GameProgressState; status: 'equipped' | 'unlocked_and_equipped' | 'insufficient_coins' | 'not_found' } {
  const item = COSMETIC_CATALOG.find((c) => c.id === cosmeticId);
  if (!item) return { nextState: state, status: 'not_found' };

  const alreadyUnlocked = state.unlockedCosmetics.includes(item.id) || item.cost === 0;
  if (!alreadyUnlocked && currentBalance < item.cost) {
    return { nextState: state, status: 'insufficient_coins' };
  }

  const nextUnlocked = alreadyUnlocked
    ? state.unlockedCosmetics
    : Array.from(new Set([...state.unlockedCosmetics, item.id]));
  const nextCoinsSpent = alreadyUnlocked ? state.coinsSpent : state.coinsSpent + item.cost;

  const nextState: GameProgressState = {
    ...state,
    unlockedCosmetics: nextUnlocked,
    coinsSpent: nextCoinsSpent,
    equippedTheme: item.category === 'theme' ? (item.id as GardenThemeId) : state.equippedTheme,
    equippedFrame: item.category === 'frame' ? (item.id as StampFrameId) : state.equippedFrame,
    equippedSoundPack:
      item.category === 'sound_pack' ? (item.id as SoundPackId) : state.equippedSoundPack,
  };

  return {
    nextState,
    status: alreadyUnlocked ? 'equipped' : 'unlocked_and_equipped',
  };
}

export function getLevelTitle(level: number, language: SupportedLanguage = 'en'): string {
  const found = LEVEL_DEFINITIONS.find((l) => l.level === level) || LEVEL_DEFINITIONS[0];
  return language === 'hi' ? found.titleHi : found.titleEn;
}
