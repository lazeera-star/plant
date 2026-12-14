import { addDays } from './scheduler';
import type {
  CareTask,
  Plant,
  PlantHealthEntry,
  PlantScanRecord,
  SupportedLanguage,
  TaskHistoryEntry,
  TaskType,
} from '../types';

export type GameActionKind =
  | 'watering'
  | 'fertilizing'
  | 'pruning'
  | 'misting'
  | 'pest_inspection'
  | 'repotting'
  | 'scan'
  | 'add_plant';

export const XP_BY_ACTION: Record<GameActionKind, number> = {
  watering: 10,
  fertilizing: 15,
  pruning: 15,
  misting: 10,
  pest_inspection: 10,
  repotting: 25,
  scan: 20,
  add_plant: 30,
};

export const COINS_BY_ACTION: Record<GameActionKind, number> = {
  watering: 10,
  fertilizing: 12,
  pruning: 12,
  misting: 8,
  pest_inspection: 10,
  repotting: 20,
  scan: 15,
  add_plant: 20,
};

/** Tasks completed more than 4 hours ahead of their due time do not award XP/coins. */
export const EARLY_COMPLETION_GRACE_HOURS = 4;

export interface LevelDefinition {
  level: number;
  titleEn: string;
  titleHi: string;
  minXp: number;
}

export const GAME_LEVELS: LevelDefinition[] = [
  { level: 1, titleEn: 'Seedling', titleHi: 'अंकुर', minXp: 0 },
  { level: 2, titleEn: 'Sprout', titleHi: 'कोंपल', minXp: 100 },
  { level: 3, titleEn: 'Gardener', titleHi: 'माली', minXp: 250 },
  { level: 4, titleEn: 'Green Thumb', titleHi: 'हरित हाथ', minXp: 500 },
  { level: 5, titleEn: 'Botanist', titleHi: 'वनस्पतिशास्त्री', minXp: 900 },
  { level: 6, titleEn: 'Plant Whisperer', titleHi: 'पौधा मित्र', minXp: 1500 },
];

export type CosmeticCategory = 'frame' | 'tint' | 'sound';

export interface CosmeticItem {
  id: string;
  category: CosmeticCategory;
  value: string;
  cost: number;
  labelEn: string;
  labelHi: string;
  descEn: string;
  descHi: string;
  swatchHex?: string;
}

export const COSMETIC_CATALOG: CosmeticItem[] = [
  // Stamp Frames
  {
    id: 'frame:classic',
    category: 'frame',
    value: 'classic',
    cost: 0,
    labelEn: 'Classic Sage',
    labelHi: 'क्लासिक सेज',
    descEn: 'Original perforated botanical stamp',
    descHi: 'मूल बोटैनिकल डाक टिकट',
    swatchHex: '#E4EAD9',
  },
  {
    id: 'frame:gold',
    category: 'frame',
    value: 'gold',
    cost: 40,
    labelEn: 'Botanical Gold Foil',
    labelHi: 'स्वर्ण बोटैनिकल फ्रेम',
    descEn: 'Warm gilded postmark trim',
    descHi: 'सुनहरी पोस्टमार्क बॉर्डर',
    swatchHex: '#F9E8B2',
  },
  {
    id: 'frame:terracotta',
    category: 'frame',
    value: 'terracotta',
    cost: 60,
    labelEn: 'Terracotta Clay',
    labelHi: 'टेराकोटा मिट्टी फ्रेम',
    descEn: 'Hand-pressed clay pot border',
    descHi: 'मिट्टी के गमले जैसी बॉर्डर',
    swatchHex: '#E8C5B0',
  },
  {
    id: 'frame:indigo',
    category: 'frame',
    value: 'indigo',
    cost: 80,
    labelEn: 'Indigo Herbarium',
    labelHi: 'इंडिगो हर्बेरियम',
    descEn: 'Archival pressed-leaf ink border',
    descHi: 'संग्रहालय शैली की नीली बॉर्डर',
    swatchHex: '#CBD5E1',
  },
  // Canvas Paper Tints
  {
    id: 'tint:cream',
    category: 'tint',
    value: 'cream',
    cost: 0,
    labelEn: 'Warm Cream',
    labelHi: 'गर्म क्रीम कागज़',
    descEn: 'Classic #F7F3E8 botanical canvas',
    descHi: 'क्लासिक क्रीम कैनवास',
    swatchHex: '#F7F3E8',
  },
  {
    id: 'tint:sage',
    category: 'tint',
    value: 'sage',
    cost: 50,
    labelEn: 'Morning Dew',
    labelHi: 'सुबह की ओस',
    descEn: 'Soft misted sage paper tone',
    descHi: 'हल्का हरा कोमल बैकग्राउंड',
    swatchHex: '#EEF3E7',
  },
  {
    id: 'tint:butter',
    category: 'tint',
    value: 'butter',
    cost: 70,
    labelEn: 'Sunlit Linen',
    labelHi: 'धूप वाली लिनन',
    descEn: 'Warm golden parchment wash',
    descHi: 'सुनहरा कोमल पार्चमेंट टोन',
    swatchHex: '#FBF5DF',
  },
  // Sound Packs
  {
    id: 'sound:botanical',
    category: 'sound',
    value: 'botanical',
    cost: 0,
    labelEn: 'Botanical Acoustic',
    labelHi: 'बोटैनिकल ध्वनि',
    descEn: 'Warm wooden taps & droplet pings',
    descHi: 'सौम्य लकड़ी और बूँदों की ध्वनि',
  },
  {
    id: 'sound:marimba',
    category: 'sound',
    value: 'marimba',
    cost: 50,
    labelEn: 'Raindrop Marimba',
    labelHi: 'बारिश मरिम्बा',
    descEn: 'Gentle warm marimba harmonics',
    descHi: 'मधुर मरिम्बा सुर',
  },
  {
    id: 'sound:windchime',
    category: 'sound',
    value: 'windchime',
    cost: 80,
    labelEn: 'Garden Windchime',
    labelHi: 'बगीचा विंडचाइम',
    descEn: 'Airy high-chime botanical sparkle',
    descHi: 'हल्की चमकदार विंडचाइम',
  },
];

export interface RewardLedgerEntry {
  id: string;
  action: GameActionKind;
  plantId: string;
  dateStr: string; // YYYY-MM-DD in user's local timezone
  xp: number;
  coins: number;
  createdAtIso: string;
}

export interface PersistedGameState {
  ledger: RewardLedgerEntry[];
  spentCoins: number;
  unlockedCosmetics: string[];
  activeFrame: string;
  activePaperTint: string;
  activeSoundPack: 'botanical' | 'marimba' | 'windchime';
  vacationMode: boolean;
  goodNeighborSentAt: string | null;
  goalCompletedDates: string[]; // YYYY-MM-DD dates when all tasks for that day were finished
}

export const INITIAL_PERSISTED_GAME_STATE: PersistedGameState = {
  ledger: [],
  spentCoins: 0,
  unlockedCosmetics: ['frame:classic', 'tint:cream', 'sound:botanical'],
  activeFrame: 'classic',
  activePaperTint: 'cream',
  activeSoundPack: 'botanical',
  vacationMode: false,
  goodNeighborSentAt: null,
  goalCompletedDates: [],
};

export interface RewardGrantReceipt {
  id: string;
  granted: boolean;
  reason?: 'future_task' | 'daily_cap';
  xpAwarded: number;
  coinsAwarded: number;
  prevLevel: LevelDefinition;
  nextLevel: LevelDefinition;
  leveledUp: boolean;
}

export function getLevelForXp(totalXp: number): {
  current: LevelDefinition;
  next: LevelDefinition | null;
  progressPct: number;
  xpIntoLevel: number;
  xpForNextLevel: number;
} {
  const safeXp = Math.max(0, Math.floor(totalXp));
  let idx = 0;
  for (let i = 0; i < GAME_LEVELS.length; i++) {
    if (safeXp >= GAME_LEVELS[i].minXp) {
      idx = i;
    }
  }
  const current = GAME_LEVELS[idx];
  const next = GAME_LEVELS[idx + 1] ?? null;
  if (!next) {
    return {
      current,
      next: null,
      progressPct: 100,
      xpIntoLevel: safeXp - current.minXp,
      xpForNextLevel: 0,
    };
  }
  const span = Math.max(1, next.minXp - current.minXp);
  const into = safeXp - current.minXp;
  return {
    current,
    next,
    progressPct: Math.min(100, Math.max(0, Math.round((into / span) * 100))),
    xpIntoLevel: into,
    xpForNextLevel: next.minXp - safeXp,
  };
}

/**
 * Integrity check: tasks scheduled in the future (> todayStr) or more than
 * EARLY_COMPLETION_GRACE_HOURS ahead of their scheduled time today cannot award XP/coins.
 */
export function isTaskEligibleForReward(params: {
  scheduledDate?: string;
  recommendedTime?: string;
  todayStr: string;
  nowHHMM?: string;
}): boolean {
  const { scheduledDate, recommendedTime, todayStr, nowHHMM } = params;
  if (!scheduledDate) return true;
  if (scheduledDate > todayStr) return false;
  if (scheduledDate < todayStr) return true; // Overdue or due earlier -> eligible

  // Same day: check if more than EARLY_COMPLETION_GRACE_HOURS ahead of recommendedTime
  if (recommendedTime && nowHHMM) {
    const parseMin = (hhmm: string) => {
      const m = /^(\d{1,2}):(\d{2})$/.exec(hhmm.trim());
      if (!m) return null;
      return Number(m[1]) * 60 + Number(m[2]);
    };
    const dueMin = parseMin(recommendedTime);
    const curMin = parseMin(nowHHMM);
    if (dueMin !== null && curMin !== null) {
      if (dueMin - curMin > EARLY_COMPLETION_GRACE_HOURS * 60) {
        return false;
      }
    }
  }
  return true;
}

export function computeLedgerTotals(state: PersistedGameState): {
  totalXp: number;
  earnedCoins: number;
  availableCoins: number;
} {
  let totalXp = 0;
  let earnedCoins = 0;
  for (const entry of state.ledger) {
    totalXp += Math.max(0, entry.xp);
    earnedCoins += Math.max(0, entry.coins);
  }
  return {
    totalXp,
    earnedCoins,
    availableCoins: Math.max(0, earnedCoins - Math.max(0, state.spentCoins)),
  };
}

export function recordGameReward(
  state: PersistedGameState,
  params: {
    action: GameActionKind;
    plantId: string;
    todayStr: string;
    scheduledDate?: string;
    recommendedTime?: string;
    nowHHMM?: string;
    nowIso?: string;
  },
): { nextState: PersistedGameState; receipt: RewardGrantReceipt } {
  const beforeTotals = computeLedgerTotals(state);
  const prevLevel = getLevelForXp(beforeTotals.totalXp).current;

  // 1. Integrity check: no reward for future-dated tasks or completions far ahead of due time
  const isTaskAction =
    params.action !== 'scan' && params.action !== 'add_plant';
  if (
    isTaskAction &&
    !isTaskEligibleForReward({
      scheduledDate: params.scheduledDate,
      recommendedTime: params.recommendedTime,
      todayStr: params.todayStr,
      nowHHMM: params.nowHHMM,
    })
  ) {
    return {
      nextState: state,
      receipt: {
        id: '',
        granted: false,
        reason: 'future_task',
        xpAwarded: 0,
        coinsAwarded: 0,
        prevLevel,
        nextLevel: prevLevel,
        leveledUp: false,
      },
    };
  }

  // 2. Integrity check: daily cap of 1 reward per (plantId, action, dateStr)
  const capPlantKey = params.plantId || 'general';
  const alreadyRewardedToday = state.ledger.some(
    (entry) =>
      entry.dateStr === params.todayStr &&
      entry.plantId === capPlantKey &&
      entry.action === params.action,
  );
  if (alreadyRewardedToday) {
    return {
      nextState: state,
      receipt: {
        id: '',
        granted: false,
        reason: 'daily_cap',
        xpAwarded: 0,
        coinsAwarded: 0,
        prevLevel,
        nextLevel: prevLevel,
        leveledUp: false,
      },
    };
  }

  const xp = XP_BY_ACTION[params.action] ?? 10;
  const coins = COINS_BY_ACTION[params.action] ?? 10;
  const entryId = `xp_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  const entry: RewardLedgerEntry = {
    id: entryId,
    action: params.action,
    plantId: capPlantKey,
    dateStr: params.todayStr,
    xp,
    coins,
    createdAtIso: params.nowIso || new Date().toISOString(),
  };

  const nextState: PersistedGameState = {
    ...state,
    ledger: [entry, ...state.ledger].slice(0, 500),
  };

  const afterTotals = computeLedgerTotals(nextState);
  const nextLevel = getLevelForXp(afterTotals.totalXp).current;

  return {
    nextState,
    receipt: {
      id: entryId,
      granted: true,
      xpAwarded: xp,
      coinsAwarded: coins,
      prevLevel,
      nextLevel,
      leveledUp: nextLevel.level > prevLevel.level,
    },
  };
}

/**
 * Reverses an XP + coin reward entry when the user taps Undo.
 */
export function reverseGameReward(
  state: PersistedGameState,
  receiptId: string,
): PersistedGameState {
  if (!receiptId) return state;
  const filtered = state.ledger.filter((e) => e.id !== receiptId);
  if (filtered.length === state.ledger.length) return state;
  return {
    ...state,
    ledger: filtered,
  };
}

export function markDailyGoalMet(
  state: PersistedGameState,
  todayStr: string,
): PersistedGameState {
  if (!todayStr || state.goalCompletedDates.includes(todayStr)) return state;
  return {
    ...state,
    goalCompletedDates: [todayStr, ...state.goalCompletedDates].slice(0, 365),
  };
}

/**
 * Computes consecutive streak days with:
 * - 1 free "rest day" per rolling 7-day window
 * - Vacation mode protecting the active streak without breaking it
 */
export function computeCareStreak(params: {
  goalDates: string[];
  careLogs: TaskHistoryEntry[];
  todayStr: string;
  vacationMode: boolean;
}): {
  streakDays: number;
  goalMetToday: boolean;
  restDayUsedThisWeek: boolean;
  totalGoalDays: number;
} {
  const { goalDates, careLogs, todayStr, vacationMode } = params;
  const activeDates = new Set<string>(goalDates);
  for (const log of careLogs) {
    if (log.outcome === 'completed' && typeof log.completedAt === 'string') {
      const datePart = log.completedAt.slice(0, 10);
      if (/^\d{4}-\d{2}-\d{2}$/.test(datePart)) {
        activeDates.add(datePart);
      }
    }
  }

  const goalMetToday = activeDates.has(todayStr);
  if (activeDates.size === 0) {
    return { streakDays: 0, goalMetToday: false, restDayUsedThisWeek: false, totalGoalDays: 0 };
  }

  // Start checking from today if met today, otherwise yesterday (so morning doesn't show 0!)
  const startCursor = goalMetToday ? todayStr : addDays(todayStr, -1);
  let streak = 0;
  let restDayUsedThisWeek = false;

  // Walk backwards day by day, tracking missed days inside each 7-day bucket
  let missedInWindow: number[] = [];
  let consecutiveMisses = 0;

  for (let offset = 0; offset < 365; offset++) {
    const cursor = addDays(startCursor, -offset);
    if (activeDates.has(cursor)) {
      streak += 1;
      consecutiveMisses = 0;
    } else if (vacationMode) {
      // Vacation mode shields the streak without incrementing or breaking
      continue;
    } else {
      consecutiveMisses += 1;
      // Prune misses outside the trailing 7-day window
      missedInWindow = missedInWindow.filter((idx) => offset - idx < 7);
      if (missedInWindow.length === 0 && consecutiveMisses === 1) {
        // 1 free rest day per week!
        missedInWindow.push(offset);
        if (offset < 7) restDayUsedThisWeek = true;
        continue;
      }
      break;
    }
  }

  return {
    streakDays: streak,
    goalMetToday,
    restDayUsedThisWeek,
    totalGoalDays: activeDates.size,
  };
}

export interface BadgeStatus {
  id:
    | 'first_plant'
    | 'first_scan'
    | 'streak_7'
    | 'streak_30'
    | 'early_bird'
    | 'plant_doctor'
    | 'collector_10'
    | 'good_neighbor';
  unlocked: boolean;
  titleEn: string;
  titleHi: string;
  descEn: string;
  descHi: string;
  progressLabel?: string;
}

export interface CollectibleSpeciesStamp {
  speciesKey: string;
  commonName: string;
  scientificName: string;
  discoveredDate: string;
  scanId: string;
}

export function extractCollectibleSpeciesStamps(
  scans: PlantScanRecord[],
): CollectibleSpeciesStamp[] {
  const seen = new Map<string, CollectibleSpeciesStamp>();
  for (const s of scans) {
    if (s.mode !== 'identify' || !s.identified) continue;
    const rawKey = (s.scientificName && s.scientificName !== 'Species undetermined'
      ? s.scientificName
      : s.commonName || ''
    )
      .trim()
      .toLowerCase();
    if (!rawKey || rawKey === 'unknown plant') continue;
    if (!seen.has(rawKey)) {
      seen.set(rawKey, {
        speciesKey: rawKey,
        commonName: s.commonName || s.scientificName || 'Botanical Specimen',
        scientificName: s.scientificName || '',
        discoveredDate: (typeof s.createdAt === 'string' ? s.createdAt : '').slice(0, 10) || '',
        scanId: s.id,
      });
    }
  }
  return Array.from(seen.values());
}

export function computeBadges(params: {
  plants: Plant[];
  scans: PlantScanRecord[];
  careLogs: TaskHistoryEntry[];
  healthHistory: PlantHealthEntry[];
  streakDays: number;
  goodNeighborSentAt: string | null;
  timezone?: string;
}): BadgeStatus[] {
  const { plants, scans, careLogs, healthHistory, streakDays, goodNeighborSentAt, timezone } = params;

  const uniqueSpecies = new Set<string>();
  for (const p of plants) {
    const k = (p.scientificName && p.scientificName !== 'Species undetermined'
      ? p.scientificName
      : p.commonName
    )
      .trim()
      .toLowerCase();
    if (k) uniqueSpecies.add(k);
  }
  for (const s of extractCollectibleSpeciesStamps(scans)) {
    uniqueSpecies.add(s.speciesKey);
  }

  const hasEarlyBird = careLogs.some((log) => {
    if (log.outcome !== 'completed' || (typeof log.completedAt !== 'string' && typeof log.completedAt !== 'number')) return false;
    try {
      const dt = new Date(log.completedAt);
      if (Number.isNaN(dt.getTime())) return false;
      const parts = new Intl.DateTimeFormat('en-GB', {
        timeZone: timezone || undefined,
        hour: '2-digit',
        hour12: false,
      }).formatToParts(dt);
      const hr = Number(parts.find((p) => p.type === 'hour')?.value ?? '12');
      return hr < 8;
    } catch {
      return false;
    }
  });

  const hasPlantDoctor =
    scans.some((s) => s.mode === 'diagnose' && Boolean(s.treatmentApplied)) ||
    healthHistory.some((h) => Boolean(h.resolved));

  return [
    {
      id: 'first_plant',
      unlocked: plants.length >= 1,
      titleEn: 'First Plant',
      titleHi: 'पहला पौधा',
      descEn: 'Welcome your first plant to the studio',
      descHi: 'अपने संग्रह में पहला पौधा जोड़ें',
      progressLabel: `${Math.min(1, plants.length)}/1`,
    },
    {
      id: 'first_scan',
      unlocked: scans.length >= 1,
      titleEn: 'First Scan',
      titleHi: 'पहला स्कैन',
      descEn: 'Identify or inspect a plant with the camera',
      descHi: 'कैमरे से पहला पौधा स्कैन करें',
      progressLabel: `${Math.min(1, scans.length)}/1`,
    },
    {
      id: 'streak_7',
      unlocked: streakDays >= 7,
      titleEn: '7-Day Streak',
      titleHi: '7-दिन की स्ट्रीक',
      descEn: 'Keep up your gentle rhythm for 7 days',
      descHi: 'लगातार 7 दिन लक्ष्य पूरा करें',
      progressLabel: `${Math.min(7, streakDays)}/7`,
    },
    {
      id: 'streak_30',
      unlocked: streakDays >= 30,
      titleEn: '30-Day Streak',
      titleHi: '30-दिन की स्ट्रीक',
      descEn: 'A whole month of mindful plant care',
      descHi: 'पूरे 30 दिन की देखभाल स्ट्रीक',
      progressLabel: `${Math.min(30, streakDays)}/30`,
    },
    {
      id: 'early_bird',
      unlocked: hasEarlyBird,
      titleEn: 'Early Bird',
      titleHi: 'प्रातःकालीन माली',
      descEn: 'Finish a care task before 8:00 AM',
      descHi: 'सुबह 8 बजे से पहले देखभाल पूरी करें',
    },
    {
      id: 'plant_doctor',
      unlocked: hasPlantDoctor,
      titleEn: 'Plant Doctor',
      titleHi: 'पौधा चिकित्सक',
      descEn: 'Apply a care treatment to help a plant recover',
      descHi: 'किसी पौधे के सुधार के लिए उपचार लागू करें',
    },
    {
      id: 'collector_10',
      unlocked: uniqueSpecies.size >= 10,
      titleEn: 'Collector',
      titleHi: 'प्रजाति संग्राहक',
      descEn: 'Collect 10 unique plant species',
      descHi: '10 अलग-अलग पौधों की प्रजातियाँ जोड़ें',
      progressLabel: `${Math.min(10, uniqueSpecies.size)}/10`,
    },
    {
      id: 'good_neighbor',
      unlocked: Boolean(goodNeighborSentAt),
      titleEn: 'Good Neighbor',
      titleHi: 'अच्छा पड़ोसी',
      descEn: 'Share a care update with your caretaker',
      descHi: 'अपने केयरटेकर को अपडेट संदेश भेजें',
    },
  ];
}

export interface PlantHappinessInfo {
  score: number; // 25..100 (always positive, never 0 / never "dead")
  tone: 'thriving' | 'ready' | 'thirsty';
  labelEn: string;
  labelHi: string;
  encouragementEn: string;
  encouragementHi: string;
}

/**
 * Positive-only Plant Happiness bar based on on-time care.
 * Always encouraging — never shows guilt, shame, or "plant died" states.
 */
export function computePlantHappiness(params: {
  daysUntilDue: number;
  lastWateredDate?: string;
  recentCompletedCount?: number;
}): PlantHappinessInfo {
  const { daysUntilDue, recentCompletedCount = 0 } = params;
  const bonus = Math.min(8, recentCompletedCount * 2);

  if (daysUntilDue >= 1) {
    const score = Math.min(100, 90 + bonus);
    return {
      score,
      tone: 'thriving',
      labelEn: 'Happy & hydrated',
      labelHi: 'खुश और तरोताज़ा',
      encouragementEn: 'Right on rhythm — basking calmly.',
      encouragementHi: 'सही समय पर देखभाल — पौधा खुश है।',
    };
  }
  if (daysUntilDue === 0) {
    return {
      score: Math.min(92, 80 + bonus),
      tone: 'ready',
      labelEn: 'Ready for a drink',
      labelHi: 'पानी के लिए तैयार',
      encouragementEn: 'A fresh drink today keeps those leaves perky!',
      encouragementHi: 'आज थोड़ा पानी पत्तियों को तरोताज़ा रखेगा!',
    };
  }

  // Overdue: gentle recovery score (clamped >= 35, strictly encouraging)
  const overdueDays = Math.abs(daysUntilDue);
  const score = Math.max(35, 72 - overdueDays * 8 + bonus);
  return {
    score,
    tone: 'thirsty',
    labelEn: 'Waiting for a sip',
    labelHi: 'थोड़े पानी का इंतज़ार',
    encouragementEn: 'One gentle watering brings this plant right back to happy!',
    encouragementHi: 'एक बार प्यार से पानी दें — पौधा तुरंत खिल उठेगा!',
  };
}

export interface WeeklyRecapSummary {
  weekStart: string;
  weekEnd: string;
  xpEarnedThisWeek: number;
  tasksCompletedThisWeek: number;
  stampsThisWeek: number;
  badgesUnlockedCount: number;
  totalBadgesCount: number;
}

export function computeWeeklyRecap(params: {
  state: PersistedGameState;
  careLogs: TaskHistoryEntry[];
  badges: BadgeStatus[];
  todayStr: string;
}): WeeklyRecapSummary {
  const { state, careLogs, badges, todayStr } = params;
  const weekStart = addDays(todayStr, -6);

  const xpEarnedThisWeek = state.ledger
    .filter((e) => e.dateStr >= weekStart && e.dateStr <= todayStr)
    .reduce((acc, e) => acc + e.xp, 0);

  const tasksCompletedThisWeek = careLogs.filter((l) => {
    const d = (typeof l.completedAt === 'string' ? l.completedAt : '').slice(0, 10);
    return l.outcome === 'completed' && d >= weekStart && d <= todayStr;
  }).length;

  const stampsSet = new Set<string>();
  for (const d of state.goalCompletedDates) {
    if (d >= weekStart && d <= todayStr) stampsSet.add(d);
  }
  for (const l of careLogs) {
    const d = (typeof l.completedAt === 'string' ? l.completedAt : '').slice(0, 10);
    if (l.outcome === 'completed' && d >= weekStart && d <= todayStr) stampsSet.add(d);
  }

  return {
    weekStart,
    weekEnd: todayStr,
    xpEarnedThisWeek,
    tasksCompletedThisWeek,
    stampsThisWeek: stampsSet.size,
    badgesUnlockedCount: badges.filter((b) => b.unlocked).length,
    totalBadgesCount: badges.length,
  };
}

export function taskTypeToGameAction(taskType: TaskType): GameActionKind {
  switch (taskType) {
    case 'fertilizing':
      return 'fertilizing';
    case 'pruning':
      return 'pruning';
    case 'misting':
      return 'misting';
    case 'pest_inspection':
      return 'pest_inspection';
    case 'repotting':
      return 'repotting';
    default:
      return 'watering';
  }
}

export function formatLevelTitle(level: LevelDefinition, language: SupportedLanguage): string {
  return language === 'hi' ? level.titleHi : level.titleEn;
}
