import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  awardGameAction,
  buildSpeciesStampKey,
  computeBadges,
  computeCoinsBalance,
  computeStreakSummary,
  computeTotalXpFromState,
  computeWeeklyRecap,
  deriveSpeciesStamps,
  getLevelInfoForXp,
  INITIAL_GAME_PROGRESS_STATE,
  revertGameAction,
  STAMP_ALBUM_SIZE,
  unlockOrEquipCosmetic,
  type BadgeStatus,
  type GameProgressState,
  type GameRewardReceipt,
  type GardenThemeId,
  type LevelProgressInfo,
  type RewardEvaluationInput,
  type SpeciesStamp,
  type StampFrameId,
  type StreakSummary,
  type WeeklyRecapSummary,
} from '../lib/gameEngine';
import { setSoundPack, type SoundPackId } from '../lib/sound';
import type {
  Plant,
  PlantHealthEntry,
  PlantScanRecord,
  TaskHistoryEntry,
} from '../types';

const STORAGE_KEY_PREFIX = 'plantify_game_progress_v1_';

function readStoredGameProgress(storageKey: string): GameProgressState {
  if (typeof window === 'undefined') return INITIAL_GAME_PROGRESS_STATE;
  try {
    const raw = window.localStorage.getItem(storageKey);
    if (!raw) return INITIAL_GAME_PROGRESS_STATE;
    const parsed = JSON.parse(raw) as Partial<GameProgressState>;
    return {
      events: Array.isArray(parsed.events) ? parsed.events : [],
      coinsSpent: Number.isFinite(parsed.coinsSpent) ? Math.max(0, Number(parsed.coinsSpent)) : 0,
      goalMetDates: Array.isArray(parsed.goalMetDates) ? parsed.goalMetDates : [],
      speciesStamps: Array.isArray(parsed.speciesStamps) ? parsed.speciesStamps : [],
      unlockedCosmetics: Array.isArray(parsed.unlockedCosmetics)
        ? Array.from(
            new Set([
              'classic_sage',
              'classic_perforated',
              'botanical',
              ...parsed.unlockedCosmetics,
            ]),
          )
        : INITIAL_GAME_PROGRESS_STATE.unlockedCosmetics,
      equippedTheme:
        parsed.equippedTheme === 'terracotta_pot' || parsed.equippedTheme === 'monsoon_fern'
          ? parsed.equippedTheme
          : 'classic_sage',
      equippedFrame:
        parsed.equippedFrame === 'gold_botanical' || parsed.equippedFrame === 'pressed_herbarium'
          ? parsed.equippedFrame
          : 'classic_perforated',
      equippedSoundPack:
        parsed.equippedSoundPack === 'marimba' || parsed.equippedSoundPack === 'windchime'
          ? parsed.equippedSoundPack
          : 'botanical',
      vacationMode: Boolean(parsed.vacationMode),
      vacationDates: Array.isArray(parsed.vacationDates) ? parsed.vacationDates : [],
      caretakerUpdatesSent: Number.isFinite(parsed.caretakerUpdatesSent)
        ? Math.max(0, Number(parsed.caretakerUpdatesSent))
        : 0,
      plantTreatmentsCompleted: Number.isFinite(parsed.plantTreatmentsCompleted)
        ? Math.max(0, Number(parsed.plantTreatmentsCompleted))
        : 0,
    };
  } catch {
    return INITIAL_GAME_PROGRESS_STATE;
  }
}

export interface UseGameProgressInput {
  userId?: string | null;
  todayYYYYMMDD: string;
  plants: Plant[];
  careLogs: TaskHistoryEntry[];
  plantScans: PlantScanRecord[];
  healthHistory: PlantHealthEntry[];
}

export interface UseGameProgressResult {
  state: GameProgressState;
  levelInfo: LevelProgressInfo;
  coins: number;
  streak: StreakSummary;
  goalStampsCurrent: number;
  completedAlbums: number;
  speciesStamps: SpeciesStamp[];
  badges: BadgeStatus[];
  weeklyRecap: WeeklyRecapSummary;
  equippedTheme: GardenThemeId;
  equippedFrame: StampFrameId;
  equippedSoundPack: SoundPackId;
  recordAction: (input: RewardEvaluationInput) => GameRewardReceipt;
  undoAction: (receipt?: GameRewardReceipt | null) => void;
  recordSpeciesDiscovery: (params: {
    commonName: string;
    scientificName?: string;
    category?: string;
    photoUrl?: string;
    date: string;
  }) => boolean;
  recordCaretakerUpdateSent: () => void;
  recordPlantTreatment: () => void;
  toggleVacationMode: () => boolean;
  selectOrUnlockCosmetic: (
    cosmeticId: string,
  ) => 'equipped' | 'unlocked_and_equipped' | 'insufficient_coins' | 'not_found';
}

export function useGameProgress({
  userId,
  todayYYYYMMDD,
  plants,
  careLogs,
  plantScans,
  healthHistory,
}: UseGameProgressInput): UseGameProgressResult {
  const storageKey = `${STORAGE_KEY_PREFIX}${userId || 'guest'}`;
  const [state, setState] = useState<GameProgressState>(() => readStoredGameProgress(storageKey));
  const stateRef = useRef(state);
  stateRef.current = state;

  useEffect(() => {
    const loaded = readStoredGameProgress(storageKey);
    stateRef.current = loaded;
    setState(loaded);
  }, [storageKey]);

  const persistState = useCallback(
    (next: GameProgressState) => {
      stateRef.current = next;
      setState(next);
      if (typeof window !== 'undefined') {
        try {
          window.localStorage.setItem(storageKey, JSON.stringify(next));
        } catch {
          // Ignore storage quota errors
        }
      }
    },
    [storageKey],
  );

  // Apply equipped cosmetic sound pack & canvas theme attribute
  useEffect(() => {
    setSoundPack(state.equippedSoundPack);
    if (typeof document !== 'undefined') {
      document.documentElement.dataset.gardenTheme = state.equippedTheme;
    }
  }, [state.equippedSoundPack, state.equippedTheme]);

  // Keep today's date recorded in vacationDates while vacationMode is enabled
  useEffect(() => {
    if (!state.vacationMode) return;
    if (state.vacationDates.includes(todayYYYYMMDD)) return;
    persistState({
      ...stateRef.current,
      vacationDates: Array.from(new Set([...stateRef.current.vacationDates, todayYYYYMMDD])).sort(),
    });
  }, [persistState, state.vacationDates, state.vacationMode, todayYYYYMMDD]);

  const totalXp = useMemo(
    () => computeTotalXpFromState(state, careLogs),
    [careLogs, state],
  );
  const levelInfo = useMemo(() => getLevelInfoForXp(totalXp), [totalXp]);
  const coins = useMemo(() => computeCoinsBalance(state, careLogs), [careLogs, state]);
  const streak = useMemo(
    () => computeStreakSummary(state, todayYYYYMMDD, careLogs),
    [careLogs, state, todayYYYYMMDD],
  );
  const speciesStamps = useMemo(
    () => deriveSpeciesStamps(state, plantScans),
    [plantScans, state],
  );
  const badges = useMemo(
    () =>
      computeBadges({
        state,
        plants,
        careLogs,
        plantScans,
        healthHistory,
        streak,
      }),
    [careLogs, healthHistory, plantScans, plants, state, streak],
  );
  const weeklyRecap = useMemo(
    () =>
      computeWeeklyRecap({
        state,
        todayYYYYMMDD,
        careLogs,
        badges,
        speciesStamps,
      }),
    [badges, careLogs, speciesStamps, state, todayYYYYMMDD],
  );

  const completedAlbums = Math.floor(streak.totalGoalDays / STAMP_ALBUM_SIZE);
  const goalStampsCurrent =
    streak.totalGoalDays > 0 && streak.totalGoalDays % STAMP_ALBUM_SIZE === 0
      ? STAMP_ALBUM_SIZE
      : streak.totalGoalDays % STAMP_ALBUM_SIZE;

  const recordAction = useCallback(
    (input: RewardEvaluationInput): GameRewardReceipt => {
      const { nextState, receipt } = awardGameAction(stateRef.current, input, careLogs);
      if (receipt.eligible) {
        persistState(nextState);
      }
      return receipt;
    },
    [careLogs, persistState],
  );

  const undoAction = useCallback(
    (receipt?: GameRewardReceipt | null) => {
      if (!receipt) return;
      const reverted = revertGameAction(stateRef.current, receipt);
      persistState(reverted);
    },
    [persistState],
  );

  const recordSpeciesDiscovery = useCallback(
    (params: {
      commonName: string;
      scientificName?: string;
      category?: string;
      photoUrl?: string;
      date: string;
    }): boolean => {
      const key = buildSpeciesStampKey(params.commonName, params.scientificName);
      if (!key || key === 'unknown') return false;
      const existing = deriveSpeciesStamps(stateRef.current, plantScans);
      if (existing.some((s) => s.speciesKey === key)) {
        return false;
      }
      const stamp: SpeciesStamp = {
        speciesKey: key,
        commonName: params.commonName.trim() || params.scientificName?.trim() || 'Plant',
        scientificName:
          params.scientificName && params.scientificName !== 'Species undetermined'
            ? params.scientificName.trim()
            : undefined,
        category: params.category,
        discoveredDate: params.date,
        photoUrl: params.photoUrl,
      };
      persistState({
        ...stateRef.current,
        speciesStamps: [stamp, ...stateRef.current.speciesStamps],
      });
      return true;
    },
    [persistState, plantScans],
  );

  const recordCaretakerUpdateSent = useCallback(() => {
    persistState({
      ...stateRef.current,
      caretakerUpdatesSent: stateRef.current.caretakerUpdatesSent + 1,
    });
  }, [persistState]);

  const recordPlantTreatment = useCallback(() => {
    persistState({
      ...stateRef.current,
      plantTreatmentsCompleted: stateRef.current.plantTreatmentsCompleted + 1,
    });
  }, [persistState]);

  const toggleVacationMode = useCallback((): boolean => {
    const nextEnabled = !stateRef.current.vacationMode;
    const nextDates = nextEnabled
      ? Array.from(new Set([...stateRef.current.vacationDates, todayYYYYMMDD])).sort()
      : stateRef.current.vacationDates;
    persistState({
      ...stateRef.current,
      vacationMode: nextEnabled,
      vacationDates: nextDates,
    });
    return nextEnabled;
  }, [persistState, todayYYYYMMDD]);

  const selectOrUnlockCosmetic = useCallback(
    (cosmeticId: string) => {
      const currentBalance = computeCoinsBalance(stateRef.current, careLogs);
      const { nextState, status } = unlockOrEquipCosmetic(
        stateRef.current,
        cosmeticId,
        currentBalance,
      );
      if (status === 'equipped' || status === 'unlocked_and_equipped') {
        persistState(nextState);
      }
      return status;
    },
    [careLogs, persistState],
  );

  return {
    state,
    levelInfo,
    coins,
    streak,
    goalStampsCurrent,
    completedAlbums,
    speciesStamps,
    badges,
    weeklyRecap,
    equippedTheme: state.equippedTheme,
    equippedFrame: state.equippedFrame,
    equippedSoundPack: state.equippedSoundPack,
    recordAction,
    undoAction,
    recordSpeciesDiscovery,
    recordCaretakerUpdateSent,
    recordPlantTreatment,
    toggleVacationMode,
    selectOrUnlockCosmetic,
  };
}
