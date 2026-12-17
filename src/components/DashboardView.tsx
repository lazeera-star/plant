import React, { useMemo, useState } from 'react';
import {
  AlertCircle,
  Award,
  BookOpen,
  Bug,
  Camera,
  Check,
  CheckCircle2,
  CloudRain,
  Droplets,
  Flame,
  Flower2,
  Layers,
  Leaf,
  Loader2,
  MapPin,
  MessageCircle,
  Plus,
  Scissors,
  Sparkles,
  Sprout,
  Sun,
  Wind,
} from 'lucide-react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { useTranslation } from 'react-i18next';
import { sanitizeClientErrorMessage } from '../lib/apiClient';
import { getDisplayCommonName } from '../lib/botanicalPlainLanguage';
import { play } from '../lib/sound';
import { SelectableListMenu } from './SelectableListMenu';
import {
  type CareCardState,
  getWateringCountdown,
  matchesRoomFilter,
  ROOM_FILTER_OPTIONS,
  roomFilterToDefaultLocation,
  type RoomFilterId,
} from '../lib/careGamification';
import { formatLocalDate, getAvailableSlotsForDate } from '../lib/scheduler';
import {
  evaluateHeaderWeatherAlerts,
  getLocalizedAdjustmentReason,
} from '../lib/smartWateringEngine';
import { formatTime12h } from '../lib/timeFormat';
import type { SupabasePlantRow, SupabaseProfileRow } from '../lib/supabase';
import type {
  BadgeStatus,
  LevelProgressInfo,
  SpeciesStamp,
  StampFrameId,
  StreakSummary,
  WeeklyRecapSummary,
} from '../lib/gameEngine';
import type {
  CareTask,
  Plant,
  PlantCareProfile,
  PlantHealthEntry,
  PlantScanRecord,
  SupportedLanguage,
  TaskHistoryEntry,
  TaskType,
  ThemePreference,
  UserSchedule,
  WeatherAdjustmentRecord,
  WeatherCacheEntry,
} from '../types';
import { BadgesGrid } from './BadgesGrid';
import { BotanicalStampArtwork } from './BotanicalStampArtwork';
import { CareCardTracker } from './CareCardTracker';
import { EmergencyCaretakerPanel } from './EmergencyCaretakerPanel';
import { MobileBottomSheet } from './MobileBottomSheet';
import { PlantImage } from './PlantImage';
import { PostageStampPlantCard } from './PostageStampPlantCard';
import { WeeklyRecapCard } from './WeeklyRecapCard';
import type { PlantImageCacheMeta } from '../hooks/useSupabasePlantify';

export type QuickLogCareType = TaskType;

export const ALL_QUICK_LOG_CARE_TYPES: readonly TaskType[] = [
  'watering',
  'fertilizing',
  'misting',
  'pruning',
  'pest_inspection',
  'soil_inspection',
  'leaf_cleaning',
  'sunlight_adjustment',
  'repotting',
] as const;

export interface QuickCareOption {
  taskType: TaskType;
  dueNow: boolean;
  recommended: boolean;
  loggedToday: boolean;
  hint: string;
}

const QUICK_CARE_MINUTES: Record<TaskType, number> = {
  watering: 3,
  fertilizing: 5,
  misting: 3,
  pruning: 10,
  pest_inspection: 6,
  soil_inspection: 4,
  leaf_cleaning: 5,
  sunlight_adjustment: 4,
  repotting: 20,
};

function isCareTypeLoggedToday(params: {
  plant: Plant;
  taskType: TaskType;
  today: string;
  careLogs?: TaskHistoryEntry[];
}): boolean {
  const { plant, taskType, today, careLogs = [] } = params;
  if (taskType === 'watering' && plant.lastWateredDate === today) return true;
  if (taskType === 'fertilizing' && plant.lastFertilizedDate === today) return true;
  if (taskType === 'pruning' && plant.lastPrunedDate === today) return true;
  if (taskType === 'misting' && plant.lastMistedDate === today) return true;
  if (taskType === 'repotting' && plant.lastRepottedDate === today) return true;
  if (taskType === 'pest_inspection' && plant.lastPestCheckDate === today) return true;

  return careLogs.some((log) => {
    if (log.plantId !== plant.id || log.taskType !== taskType || log.outcome !== 'completed') {
      return false;
    }
    const completedStr = typeof log.completedAt === 'string' ? log.completedAt : '';
    const notesStr = typeof log.notes === 'string' ? log.notes : '';
    return completedStr.startsWith(today) || notesStr.includes(today);
  });
}

export function getQuickCareOptionsForPlant(params: {
  plant: Plant | undefined;
  careProfile?: PlantCareProfile;
  tasks: CareTask[];
  careLogs?: TaskHistoryEntry[];
  healthHistory?: PlantHealthEntry[];
  today: string;
  language: SupportedLanguage;
}): QuickCareOption[] {
  const { plant, careProfile, tasks, careLogs = [], healthHistory = [], today, language } = params;
  const isHi = language === 'hi';

  const plantText = [
    plant?.commonName,
    plant?.scientificName,
    careProfile?.humidity,
    careProfile?.soilMoisturePreference,
    careProfile?.sunlight,
  ]
    .filter(Boolean)
    .join(' ')
    .toLowerCase();

  const isDryOrSucculent = /succulent|cactus|cacti|aloe|jade|echeveria|haworthia|agave|sansevieria|snake plant|zz plant|dry between/i.test(
    plantText,
  );
  const likesHumidity =
    !isDryOrSucculent &&
    (Boolean(careProfile?.mistingIntervalDays) ||
      /high|60%|65%|70%|75%|80%|humid|tropical|fern|calathea|maranta|monstera|peace lily|orchid|anthurium|pothos|philodendron|money plant/i.test(
        plantText,
      ));
  const isIndoor = plant?.indoorOutdoor !== 'outdoor';
  const hasActiveHealthIssue = Boolean(
    plant && healthHistory.some((h) => h.plantId === plant.id && !h.resolved),
  );

  const dueTypes = new Set<TaskType>(
    plant
      ? tasks
          .filter(
            (tk) =>
              tk.plantId === plant.id &&
              tk.scheduledDate <= today &&
              tk.status !== 'completed' &&
              tk.status !== 'skipped',
          )
          .map((tk) => tk.taskType)
      : [],
  );

  const buildHint = (taskType: TaskType, dueNow: boolean, loggedToday: boolean): string => {
    if (loggedToday) {
      return isHi ? 'आज दर्ज किया गया' : 'Logged today';
    }
    if (dueNow) {
      return isHi ? 'आज की आवश्यकता' : 'Due today for this plant';
    }
    switch (taskType) {
      case 'watering': {
        const days = careProfile?.wateringIntervalDays;
        if (days && days >= 1) {
          return isHi ? `लगभग हर ${days} दिन में` : `Usually every ${days} day${days === 1 ? '' : 's'}`;
        }
        return isHi ? 'मिट्टी की ऊपरी परत जांचकर पानी दें' : 'Check topsoil moisture before watering';
      }
      case 'fertilizing': {
        if (careProfile?.fertilizerType) {
          return careProfile.fertilizerType;
        }
        const days = careProfile?.fertilizingIntervalDays;
        if (days && days >= 7) {
          return isHi ? `हर ${days} दिन में पोषण` : `Feed every ${days} days`;
        }
        return isHi ? 'संतुलित खाद या पोषण दें' : 'Balanced feeding during active growth';
      }
      case 'misting':
        if (isDryOrSucculent) {
          return isHi ? 'सकुलेंट/कैक्टस के लिए अक्सर ज़रूरी नहीं' : 'Usually skipped for succulents & cacti';
        }
        if (likesHumidity) {
          return isHi ? 'उच्च नमी पसंद करने वाले पौधे के लिए उपयुक्त' : 'Great for humidity-loving foliage';
        }
        return isHi ? 'पत्तियों पर हल्का स्प्रे करें' : 'Light morning mist to boost humidity';
      case 'pruning':
        return isHi ? 'पीली पत्तियाँ या सूखी टहनियाँ छांटें' : 'Trim yellowing leaves or leggy stems';
      case 'pest_inspection':
        if (hasActiveHealthIssue) {
          return isHi ? 'सक्रिय स्वास्थ्य समस्या — पत्तियों की जांच करें' : 'Active health note — inspect leaves & stems';
        }
        return isHi ? 'पत्तियों के नीचे कीटों की जांच करें' : 'Check leaf undersides & stems for pests';
      case 'soil_inspection':
        if (isDryOrSucculent) {
          return isHi ? 'पानी से पहले मिट्टी पूरी तरह सूखी जांचें' : 'Verify soil is dry & draining cleanly';
        }
        return isHi ? 'मिट्टी की नमी और जल-निकासी जांचें' : 'Check soil moisture, aeration & drainage';
      case 'leaf_cleaning':
        return isHi
          ? 'धूल साफ करें ताकि बेहतर रोशनी मिले'
          : isIndoor
          ? 'Wipe dust off indoor leaves for better light'
          : 'Gently rinse or wipe foliage clean';
      case 'sunlight_adjustment':
        if (careProfile?.sunlight) {
          return careProfile.sunlight;
        }
        return isHi ? 'रोशनी के लिए गमला घुमाएँ या स्थान बदलें' : 'Rotate pot or adjust window light exposure';
      case 'repotting':
        return isHi ? 'जड़ें भरने पर मिट्टी बदलें या बड़ा गमला लें' : 'Refresh soil or move up a pot size';
    }
  };

  const options: QuickCareOption[] = ALL_QUICK_LOG_CARE_TYPES.map((taskType) => {
    const dueNow = dueTypes.has(taskType);
    const loggedToday = plant
      ? isCareTypeLoggedToday({ plant, taskType, today, careLogs })
      : false;
    const recommended =
      dueNow ||
      taskType === 'watering' ||
      taskType === 'fertilizing' ||
      (taskType === 'misting' && likesHumidity) ||
      (taskType === 'soil_inspection' && (isDryOrSucculent || hasActiveHealthIssue)) ||
      (taskType === 'pest_inspection' && hasActiveHealthIssue) ||
      (taskType === 'leaf_cleaning' && isIndoor && !isDryOrSucculent);

    return {
      taskType,
      dueNow,
      recommended,
      loggedToday,
      hint: buildHint(taskType, dueNow, loggedToday),
    };
  });

  const baseOrder = new Map<TaskType, number>(
    ALL_QUICK_LOG_CARE_TYPES.map((type, idx) => [type, idx]),
  );

  return options.sort((a, b) => {
    // 1. Due now first
    if (a.dueNow !== b.dueNow) return a.dueNow ? -1 : 1;
    // 2. Plant-specific recommended needs next (and deprioritize misting for succulents)
    if (a.recommended !== b.recommended) return a.recommended ? -1 : 1;
    if (isDryOrSucculent) {
      if (a.taskType === 'misting' && b.taskType !== 'misting') return 1;
      if (b.taskType === 'misting' && a.taskType !== 'misting') return -1;
    }
    return (baseOrder.get(a.taskType) ?? 99) - (baseOrder.get(b.taskType) ?? 99);
  });
}

export function toggleQuickCareSelection(
  current: QuickLogCareType[],
  target: QuickLogCareType,
): QuickLogCareType[] {
  if (current.includes(target)) {
    return current.filter((item) => item !== target);
  }
  return [...current, target];
}

export function buildQuickCareTaskForToday(params: {
  plant: Plant;
  displayName: string;
  taskType: QuickLogCareType;
  today: string;
  existingTasks: CareTask[];
  careProfile?: PlantCareProfile;
  customNote?: string;
}): CareTask {
  const { plant, displayName, taskType, today, existingTasks, careProfile, customNote } = params;
  const trimmedNote = customNote?.trim() || undefined;
  const existing = existingTasks.find(
    (tk) => tk.plantId === plant.id && tk.taskType === taskType && tk.status !== 'completed',
  );
  if (existing) {
    return trimmedNote ? { ...existing, customNote: trimmedNote } : existing;
  }

  const instructionsByType: Record<TaskType, string> = {
    watering: careProfile?.wateringSummary || `Water ${displayName} evenly at the base.`,
    fertilizing:
      careProfile?.fertilizerScheduleNote || `Apply balanced fertilizer for ${displayName}.`,
    misting: `Lightly mist ${displayName} foliage to refresh leaves and boost humidity.`,
    pruning:
      careProfile?.pruningGuidance || `Trim yellowing leaves or overgrown stems on ${displayName}.`,
    pest_inspection: `Inspect ${displayName} leaves and stems for pests or discoloration.`,
    soil_inspection: `Check ${displayName} topsoil moisture and drainage condition.`,
    leaf_cleaning: `Gently wipe dust from ${displayName} leaves with a damp cloth.`,
    sunlight_adjustment:
      careProfile?.sunlightPlacementAdvice || `Rotate or adjust ${displayName} for balanced light.`,
    repotting: `Refresh potting mix or upsize container for ${displayName}.`,
  };

  return {
    id: `quick-${taskType}-${plant.id}-${today}`,
    ownerId: plant.ownerId,
    plantId: plant.id,
    plantName: displayName,
    roomLocation: plant.confirmedLocation,
    taskType,
    scheduledDate: today,
    recommendedTime: taskType === 'fertilizing' ? '18:00' : '08:00',
    estimatedMinutes: QUICK_CARE_MINUTES[taskType] ?? 5,
    instructions: instructionsByType[taskType],
    status: 'pending',
    priority: 'medium',
    needsExternalHelp: false,
    weatherAdjusted: false,
    ...(trimmedNote ? { customNote: trimmedNote } : {}),
  };
}

interface DashboardViewProps {
  language?: SupportedLanguage;
  plants: Plant[];
  plantRows: SupabasePlantRow[];
  dueTodayPlants: SupabasePlantRow[];
  profileRow: SupabaseProfileRow | null;
  ownerName?: string;
  showOwnerNamePrompt?: boolean;
  careProfiles: Record<string, PlantCareProfile>;
  careLogs?: TaskHistoryEntry[];
  healthHistory?: PlantHealthEntry[];
  plantScans?: PlantScanRecord[];
  tasks: CareTask[];
  schedule: UserSchedule | null;
  todayStr: string;
  careCard: CareCardState;
  recentCoinBurst: { id: number; coins: number; xp?: number; completedCard: boolean } | null;
  goalStampsCurrent?: number;
  completedAlbums?: number;
  coins?: number;
  streak?: StreakSummary;
  levelInfo?: LevelProgressInfo;
  speciesStamps?: SpeciesStamp[];
  badges?: BadgeStatus[];
  weeklyRecap?: WeeklyRecapSummary;
  stampFrame?: StampFrameId;
  weatherCache?: WeatherCacheEntry | null;
  weatherBusy?: boolean;
  weatherError?: string | null;
  weatherAdjustments?: WeatherAdjustmentRecord[];
  homeCity?: string;
  catalogCount?: number;
  theme?: ThemePreference;
  dataError?: string | null;
  onRetryLoad?: () => Promise<unknown>;
  onRefreshWeather?: (opts?: { lat?: number; lon?: number; city?: string; forceRefresh?: boolean }) => Promise<unknown>;
  onChangeLanguage?: (lang: SupportedLanguage) => void;
  onChangeTheme?: (nextTheme: ThemePreference) => void | Promise<void>;
  onSaveOwnerName?: (fullName: string) => Promise<unknown>;
  onDismissOwnerNamePrompt?: () => void;
  onOpenPlantHelperDrawer?: () => void;
  onOpenProgressSheet?: () => void;
  onCachePlantImage?: (plantId: string, imageUrl: string, meta?: PlantImageCacheMeta) => void;
  onOpenCatalog?: () => void;
  onNavigate: (view: 'dashboard' | 'plants' | 'identify' | 'planner' | 'calendar' | 'assistant' | 'settings') => void;
  onOpenPlant: (plantId: string) => void;
  onCompleteTask: (task: CareTask) => Promise<void>;
  onWaterPlantWithStamp: (plantId: string, displayName: string) => Promise<void>;
  onReassignRoom: (plantId: string, nextRoomLabel: string) => void;
  onSaveCaretaker: (caretakerName: string, caretakerPhone: string) => Promise<unknown>;
  onRemoveCaretaker?: () => Promise<unknown>;
  onCaretakerUpdateSent?: () => void;
}

export const DashboardView: React.FC<DashboardViewProps> = ({
  language = 'en',
  plants,
  plantRows,
  dueTodayPlants,
  profileRow,
  ownerName = '',
  showOwnerNamePrompt = false,
  careProfiles,
  careLogs = [],
  healthHistory = [],
  plantScans = [],
  tasks,
  schedule,
  todayStr,
  careCard,
  recentCoinBurst,
  goalStampsCurrent,
  completedAlbums,
  coins,
  streak,
  levelInfo,
  speciesStamps = [],
  badges = [],
  weeklyRecap,
  stampFrame = 'classic_perforated',
  weatherCache,
  homeCity = '',
  catalogCount = 224,
  dataError,
  onRetryLoad,
  onSaveOwnerName,
  onDismissOwnerNamePrompt,
  onOpenPlantHelperDrawer,
  onOpenProgressSheet,
  onCachePlantImage,
  onOpenCatalog,
  onNavigate,
  onOpenPlant,
  onCompleteTask,
  onWaterPlantWithStamp,
  onReassignRoom,
  onSaveCaretaker,
  onRemoveCaretaker,
  onCaretakerUpdateSent,
}) => {
  const { t } = useTranslation();
  const isHi = language === 'hi';
  const reduceMotion = useReducedMotion();

  const [activeSubTab, setActiveSubTab] = useState<'my_plants' | 'stamp_album'>('my_plants');
  const [weatherAlertOpen, setWeatherAlertOpen] = useState(false);
  const [promptNameInput, setPromptNameInput] = useState('');
  const [promptBusy, setPromptBusy] = useState(false);
  const [promptError, setPromptError] = useState<string | null>(null);
  const [activeRoom, setActiveRoom] = useState<string>('all');
  const [wateringId, setWateringId] = useState<string | null>(null);
  const [draggingPlantId, setDraggingPlantId] = useState<string | null>(null);
  const [dropHoverRoom, setDropHoverRoom] = useState<string | null>(null);
  const [roomMovedNotice, setRoomMovedNotice] = useState<string | null>(null);
  const [quickLogOpen, setQuickLogOpen] = useState(false);
  const [quickLogTypes, setQuickLogTypes] = useState<QuickLogCareType[]>(['watering']);
  const [quickLogPlantId, setQuickLogPlantId] = useState<string>('');
  const [quickLogNote, setQuickLogNote] = useState<string>('');
  const [quickLogBusy, setQuickLogBusy] = useState(false);
  const [quickLogError, setQuickLogError] = useState<string | null>(null);

  const today = todayStr || formatLocalDate(new Date(), schedule?.timezone);
  const todaysTasks = tasks.filter(
    (x) => x.scheduledDate <= today && x.status !== 'completed' && x.status !== 'skipped',
  );
  const slotsToday = schedule ? getAvailableSlotsForDate(schedule, today) : [];

  const needsCareNowList = useMemo(() => {
    return plants
      .map((p) => {
        const row = plantRows.find((r) => r.id === p.id);
        const task = tasks.find((tk) => tk.plantId === p.id);
        const countdown = getWateringCountdown(task?.scheduledDate || row?.next_due_date, today, language);
        const displayName = getDisplayCommonName(
          p.localizedCommonName || p.commonName,
          p.scientificName,
          language,
        );
        return { plant: p, row, task, countdown, displayName };
      })
      .filter((item) => item.countdown.status === 'overdue' || item.countdown.status === 'due_today');
  }, [language, plantRows, plants, tasks, today]);

  // Derive real room filter chips from the user's actual plants (plus drop targets while dragging)
  const roomChips = useMemo(() => {
    const chips: Array<{
      id: string;
      labelEn: string;
      labelHi: string;
      count: number;
      presetId?: RoomFilterId;
      rawRoomName?: string;
    }> = [
      {
        id: 'all',
        labelEn: 'All',
        labelHi: 'सभी',
        count: plants.length,
        presetId: 'all',
      },
    ];

    const presetCounts = new Map<RoomFilterId, number>();
    const customRoomCounts = new Map<string, number>();

    for (const p of plants) {
      const loc = (p.confirmedLocation || '').trim();
      if (!loc) continue;
      const matchedPreset = ROOM_FILTER_OPTIONS.find(
        (opt) => opt.id !== 'all' && matchesRoomFilter(loc, opt.id),
      );
      if (matchedPreset) {
        presetCounts.set(matchedPreset.id, (presetCounts.get(matchedPreset.id) || 0) + 1);
      } else {
        customRoomCounts.set(loc, (customRoomCounts.get(loc) || 0) + 1);
      }
    }

    for (const opt of ROOM_FILTER_OPTIONS) {
      if (opt.id === 'all') continue;
      const count = presetCounts.get(opt.id) || 0;
      // Show rooms the user actually has plants in (or all targets while dragging to reassign)
      if (count > 0 || draggingPlantId) {
        chips.push({
          id: opt.id,
          labelEn: opt.labelEn,
          labelHi: opt.labelHi,
          count,
          presetId: opt.id,
        });
      }
    }

    for (const [roomName, count] of customRoomCounts.entries()) {
      chips.push({
        id: `custom:${roomName}`,
        labelEn: roomName,
        labelHi: roomName,
        count,
        rawRoomName: roomName,
      });
    }

    return chips;
  }, [draggingPlantId, plants]);

  const filteredPlants = useMemo(() => {
    if (activeRoom === 'all') return plants;
    if (activeRoom.startsWith('custom:')) {
      const target = activeRoom.slice('custom:'.length).toLowerCase();
      return plants.filter((p) => (p.confirmedLocation || '').trim().toLowerCase() === target);
    }
    return plants.filter((p) => matchesRoomFilter(p.confirmedLocation, activeRoom as RoomFilterId));
  }, [activeRoom, plants]);

  const handleSelectRoomFilter = (roomId: string) => {
    if (roomId === activeRoom) return;
    setActiveRoom(roomId);
  };

  const handleDropPlantOnRoom = (e: React.DragEvent, targetRoomId: string) => {
    e.preventDefault();
    setDropHoverRoom(null);
    if (targetRoomId === 'all') return;
    const droppedPlantId = e.dataTransfer.getData('text/plain') || draggingPlantId;
    if (!droppedPlantId) return;
    const isCustom = targetRoomId.startsWith('custom:');
    const roomMeta = isCustom
      ? null
      : ROOM_FILTER_OPTIONS.find((r) => r.id === (targetRoomId as RoomFilterId));
    const nextLocation = isCustom
      ? targetRoomId.slice('custom:'.length)
      : roomFilterToDefaultLocation(targetRoomId as RoomFilterId);
    onReassignRoom(droppedPlantId, nextLocation);
    play('stamp');
    const plantObj = plants.find((p) => p.id === droppedPlantId);
    const plantLabel = plantObj
      ? getDisplayCommonName(plantObj.localizedCommonName || plantObj.commonName, plantObj.scientificName, language)
      : isHi
      ? 'पौधा'
      : 'Plant';
    setRoomMovedNotice(
      isHi
        ? `${plantLabel} को "${roomMeta?.labelHi || nextLocation}" में ले जाया गया`
        : `Moved ${plantLabel} to ${roomMeta?.labelEn || nextLocation}`,
    );
    window.setTimeout(() => setRoomMovedNotice(null), 3200);
  };

  const handleWater = async (plantId: string, displayName: string) => {
    if (wateringId) return;
    setWateringId(plantId);
    try {
      await onWaterPlantWithStamp(plantId, displayName);
    } finally {
      setWateringId(null);
    }
  };

  const selectedQuickLogPlant = useMemo(
    () => plants.find((p) => p.id === quickLogPlantId) || plants[0],
    [plants, quickLogPlantId],
  );

  const quickCareOptions = useMemo(
    () =>
      getQuickCareOptionsForPlant({
        plant: selectedQuickLogPlant,
        careProfile: selectedQuickLogPlant ? careProfiles[selectedQuickLogPlant.id] : undefined,
        tasks,
        careLogs,
        healthHistory,
        today,
        language,
      }),
    [selectedQuickLogPlant, careProfiles, tasks, careLogs, healthHistory, today, language],
  );

  const handleSelectQuickLogPlant = (plantId: string) => {
    setQuickLogPlantId(plantId);
    setQuickLogError(null);
    const nextPlant = plants.find((p) => p.id === plantId);
    if (nextPlant) {
      const nextOptions = getQuickCareOptionsForPlant({
        plant: nextPlant,
        careProfile: careProfiles[nextPlant.id],
        tasks,
        careLogs,
        healthHistory,
        today,
        language,
      });
      const dueUnlogged = nextOptions
        .filter((opt) => opt.dueNow && !opt.loggedToday)
        .map((opt) => opt.taskType);
      if (dueUnlogged.length > 0) {
        setQuickLogTypes(dueUnlogged);
      } else if (quickLogTypes.length === 0) {
        setQuickLogTypes([nextOptions[0]?.taskType || 'watering']);
      }
    }
  };

  const handleToggleQuickLogType = (taskType: QuickLogCareType) => {
    setQuickLogError(null);
    setQuickLogTypes((prev) => toggleQuickCareSelection(prev, taskType));
  };

  const openQuickLogSheet = (defaultType?: QuickLogCareType) => {
    setQuickLogError(null);
    setQuickLogNote('');
    const hasCurrent = plants.some((p) => p.id === quickLogPlantId);
    const nextPlantId = hasCurrent
      ? quickLogPlantId
      : needsCareNowList[0]?.plant.id || plants[0]?.id || '';
    setQuickLogPlantId(nextPlantId);

    if (defaultType) {
      setQuickLogTypes([defaultType]);
    } else {
      const targetPlant = plants.find((p) => p.id === nextPlantId) || plants[0];
      const nextOptions = getQuickCareOptionsForPlant({
        plant: targetPlant,
        careProfile: targetPlant ? careProfiles[targetPlant.id] : undefined,
        tasks,
        careLogs,
        healthHistory,
        today,
        language,
      });
      const dueUnlogged = nextOptions
        .filter((opt) => opt.dueNow && !opt.loggedToday)
        .map((opt) => opt.taskType);
      setQuickLogTypes(
        dueUnlogged.length > 0 ? dueUnlogged : [nextOptions[0]?.taskType || 'watering'],
      );
    }
    setQuickLogOpen(true);
  };

  const handleSubmitQuickLog = async () => {
    const selectedPlant = plants.find((p) => p.id === quickLogPlantId) || plants[0];
    if (!selectedPlant) {
      setQuickLogError(
        isHi ? 'कृपया पहले एक पौधा चुनें।' : 'Please choose a plant first.',
      );
      return;
    }
    if (quickLogTypes.length === 0) {
      setQuickLogError(
        isHi
          ? 'कृपया दर्ज करने के लिए कम से कम एक देखभाल चुनें।'
          : 'Please select at least one care need to log.',
      );
      return;
    }

    const displayName = getDisplayCommonName(
      selectedPlant.localizedCommonName || selectedPlant.commonName,
      selectedPlant.scientificName,
      language,
    );

    setQuickLogBusy(true);
    setQuickLogError(null);
    try {
      for (const careType of quickLogTypes) {
        if (careType === 'watering') {
          await onWaterPlantWithStamp(selectedPlant.id, displayName);
        } else {
          const careTask = buildQuickCareTaskForToday({
            plant: selectedPlant,
            displayName,
            taskType: careType,
            today,
            existingTasks: tasks,
            careProfile: careProfiles[selectedPlant.id],
            customNote: quickLogNote,
          });
          await onCompleteTask(careTask);
        }
      }
      setQuickLogNote('');
      setQuickLogOpen(false);
    } catch (err) {
      play('error');
      setQuickLogError(
        sanitizeClientErrorMessage(
          err instanceof Error ? err.message : String(err || ''),
          isHi
            ? 'अभी देखभाल दर्ज नहीं हो सकी। कृपया फिर प्रयास करें।'
            : 'Could not log care right now. Please try again.',
        ),
      );
    } finally {
      setQuickLogBusy(false);
    }
  };

  const headerWeatherAlert = useMemo(
    () => evaluateHeaderWeatherAlerts(weatherCache, language),
    [weatherCache, language],
  );
  const savedLocationText = (weatherCache?.locationLabel || homeCity || '').trim();
  const unlockedBadgesCount = badges.filter((b) => b.unlocked).length;
  const activeLevelNumber = levelInfo?.level ?? 1;
  const activeLevelTitle = isHi
    ? levelInfo?.titleHi || 'अंकुर रक्षक'
    : levelInfo?.titleEn || 'Seedling Steward';
  const activeXpPct = levelInfo?.progressPct ?? 0;
  const activeTotalXp = levelInfo?.totalXp ?? 0;

  return (
    <div className="space-y-3.5 sm:space-y-6">
      {/* Plants Tab Segmented Control: My plants | Stamp album + Catalog Control */}
      <div className="flex flex-wrap items-center justify-between gap-2.5 sm:gap-4">
        <div
          role="tablist"
          data-testid="plants-tab-segmented"
          aria-label={isHi ? 'पौधे और स्टैम्प एल्बम दृश्य' : 'Plants and Stamp Album view'}
          className="inline-grid grid-cols-2 gap-1.5 rounded-2xl border border-[#DED7C6] dark:border-[#2A3830] bg-white dark:bg-[#1A231E] p-1.5 w-full sm:w-auto"
        >
          <button
            type="button"
            role="tab"
            aria-selected={activeSubTab === 'my_plants'}
            onClick={() => setActiveSubTab('my_plants')}
            className={`rounded-xl px-2.5 min-[375px]:px-4 py-2 text-xs font-semibold min-h-[44px] min-w-0 whitespace-nowrap transition-colors ${
              activeSubTab === 'my_plants'
                ? 'bg-[#123524] text-[#F7F3E8]'
                : 'text-[#526057] dark:text-[#B9C5BD] hover:text-[#123524] dark:hover:text-[#F3EFE6]'
            }`}
          >
            {isHi ? 'मेरे पौधे' : 'My plants'}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeSubTab === 'stamp_album'}
            onClick={() => setActiveSubTab('stamp_album')}
            className={`rounded-xl px-2.5 min-[375px]:px-4 py-2 text-xs font-semibold min-h-[44px] min-w-0 whitespace-nowrap transition-colors inline-flex items-center justify-center gap-1.5 min-[375px]:gap-2 ${
              activeSubTab === 'stamp_album'
                ? 'bg-[#123524] text-[#F7F3E8]'
                : 'text-[#526057] dark:text-[#B9C5BD] hover:text-[#123524] dark:hover:text-[#F3EFE6]'
            }`}
          >
            <span>{isHi ? 'स्टैम्प एल्बम' : 'Stamp album'}</span>
            <span
              className={`font-mono-tabular text-[10px] rounded-md px-1.5 py-0.5 shrink-0 ${
                activeSubTab === 'stamp_album'
                  ? 'bg-white/20 text-[#F7F3E8]'
                  : 'bg-[#E4EAD9] dark:bg-[#223028] text-[#123524] dark:text-[#A9CBB2]'
              }`}
            >
              {typeof goalStampsCurrent === 'number' ? goalStampsCurrent : careCard.stamps}/12
            </span>
          </button>
        </div>

        {onOpenCatalog && (
          <div className="flex items-center justify-end w-full sm:w-auto">
            <button
              type="button"
              onClick={onOpenCatalog}
              className="w-full sm:w-auto inline-flex items-center justify-center gap-2 rounded-xl border border-[#CBD5BC] dark:border-[#2A3830] bg-white dark:bg-[#1A231E] px-3.5 sm:px-4 py-2 text-xs font-semibold text-[#123524] dark:text-[#D9E5DC] hover:bg-[#E4EAD9]/60 min-h-[44px] whitespace-nowrap"
            >
              <BookOpen className="w-4 h-4 shrink-0" />
              <span>{isHi ? `कैटलॉग (${catalogCount}+)` : `Catalog (${catalogCount}+)`}</span>
            </button>
          </div>
        )}
      </div>

      {/* Friendly Error Retry Banner */}
      {dataError && (
        <div
          role="alert"
          className="rounded-2xl border border-[#C26A4A]/40 bg-[#FDF2EE] dark:bg-[#3A211A] px-3.5 py-2.5 sm:px-4 sm:py-3 flex flex-wrap items-center justify-between gap-2.5 text-xs text-[#8D381F] dark:text-[#F5B09A]"
        >
          <div className="flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>
              {sanitizeClientErrorMessage(
                dataError,
                isHi ? 'पौधों की जानकारी लोड करने में परेशानी हुई।' : 'Could not load all plant updates right now.',
              )}
            </span>
          </div>
          {onRetryLoad && (
            <button
              type="button"
              onClick={() => void onRetryLoad()}
              className="rounded-xl border border-[#C26A4A]/40 bg-white dark:bg-[#1A231E] px-3 py-1.5 font-semibold hover:bg-[#FAF8F3]"
            >
              {isHi ? 'फिर कोशिश करें' : 'Try again'}
            </button>
          )}
        </div>
      )}

      {/* 1. Compact Greeting Header with Owner Name + Quick Actions */}
      <section className="rounded-2xl sm:rounded-3xl border border-[#DED7C6] dark:border-[#2A3830] bg-white dark:bg-[#1A231E] p-3.5 sm:p-5 space-y-2.5 sm:space-y-3">
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3 lg:gap-4">
          <div className="space-y-1.5 min-w-0">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5 text-xs text-[#526057] dark:text-[#9BB39E]">
              <span data-testid="dashboard-owner-greeting" className="font-semibold text-[#123524] dark:text-[#D9E5DC]">
                {ownerName.trim()
                  ? isHi
                    ? `नमस्ते, ${ownerName.trim()}`
                    : `Hi, ${ownerName.trim()}`
                  : t('dashboard.greeting')}
              </span>
              <span aria-hidden="true">·</span>
              <span className="font-mono-tabular">{today}</span>
              <span aria-hidden="true">·</span>
              <span className="font-mono-tabular font-semibold text-[#123524] dark:text-[#A9CBB2]">
                {plants.length} {isHi ? 'पौधे' : plants.length === 1 ? 'plant' : 'plants'}
              </span>
              <button
                type="button"
                data-testid="dashboard-location-temp"
                onClick={() => onNavigate('settings')}
                aria-label={
                  savedLocationText
                    ? isHi
                      ? `${savedLocationText}${weatherCache ? ` ${weatherCache.currentTempC}°C` : ''} — सेटिंग्स में स्थान बदलें`
                      : `${savedLocationText}${weatherCache ? ` ${weatherCache.currentTempC}°C` : ''} — change location in Settings`
                    : isHi
                    ? 'सेटिंग्स में अपना स्थान चुनें'
                    : 'Set your location in Settings'
                }
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#DED7C6] dark:border-[#2A3830] bg-[#FAF8F3] dark:bg-[#111714] px-2.5 py-1 text-[11px] font-medium text-[#123524] dark:text-[#D9E5DC] hover:bg-[#E4EAD9]/60 dark:hover:bg-[#223028] transition-colors min-h-[32px] max-w-full"
              >
                <MapPin className="w-3.5 h-3.5 shrink-0 text-[#526057] dark:text-[#9BB39E]" aria-hidden="true" />
                <span className="truncate">
                  {savedLocationText
                    ? weatherCache
                      ? `${savedLocationText} · ${weatherCache.currentTempC}°C`
                      : savedLocationText
                    : isHi
                    ? 'स्थान चुनें'
                    : 'Set location'}
                </span>
                <span className="text-[10px] font-semibold underline underline-offset-2 text-[#1F4E3D] dark:text-[#A9CBB2] shrink-0">
                  {savedLocationText ? (isHi ? 'बदलें' : 'Change') : isHi ? 'सेटिंग्स' : 'Settings'}
                </span>
              </button>
              {headerWeatherAlert.active && (
                <button
                  type="button"
                  onClick={() => setWeatherAlertOpen((v) => !v)}
                  aria-expanded={weatherAlertOpen}
                  data-testid="dashboard-weather-alert-badge"
                  className={`inline-flex items-center gap-1.5 max-w-full rounded-lg border px-2.5 py-1 text-[11px] font-semibold min-h-[32px] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#123524] ${
                    headerWeatherAlert.hasExtremeHeat && !headerWeatherAlert.hasHeavyRain
                      ? 'border-[#C26A4A]/50 bg-[#FDF2EE] dark:bg-[#3A211A] text-[#9A3412] dark:text-[#FCA5A5]'
                      : 'border-[#B45309]/40 bg-[#FEF6E7] dark:bg-[#2E2414] text-[#8F530B] dark:text-[#FCD34D]'
                  }`}
                >
                  {headerWeatherAlert.hasHeavyRain ? (
                    <CloudRain className="w-3.5 h-3.5 shrink-0" />
                  ) : (
                    <Flame className="w-3.5 h-3.5 shrink-0" />
                  )}
                  <span className="truncate">{headerWeatherAlert.badgeLabel}</span>
                </button>
              )}
            </div>
            <h1 className="font-display text-xl sm:text-2xl font-semibold text-[#123524] dark:text-[#F3EFE6] leading-tight">
              {ownerName.trim()
                ? isHi
                  ? `${ownerName.trim()} का बोटैनिकल संग्रह`
                  : `${ownerName.trim()}'s Botanical Studio`
                : isHi
                ? 'आपके बगीचे की रोज़ाना देखभाल'
                : 'Your Botanical Stamp Collection'}
            </h1>
          </div>

          <div className="grid grid-cols-2 sm:flex sm:flex-wrap items-stretch sm:items-center gap-2.5 pt-0.5 lg:pt-0 w-full lg:w-auto">
            <motion.button
              type="button"
              data-testid="studio-my-plants-btn"
              whileTap={reduceMotion ? undefined : { scale: 0.96 }}
              onClick={() => onNavigate('plants')}
              className="flex-1 min-[400px]:flex-initial inline-flex items-center justify-center gap-2 rounded-xl border border-[#CBD5BC] dark:border-[#2A3830] bg-[#FAF8F3] dark:bg-[#111714] px-3.5 sm:px-4 py-2.5 text-xs font-semibold text-[#123524] dark:text-[#D9E5DC] hover:bg-[#E4EAD9]/70 dark:hover:bg-[#223028] transition-colors min-h-[48px] whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#123524]"
            >
              <Leaf className="w-4 h-4 shrink-0" />
              <span>{isHi ? 'मेरे पौधे' : 'My Plants'}</span>
            </motion.button>

            <motion.button
              type="button"
              data-testid="studio-scan-plant-btn"
              whileTap={reduceMotion ? undefined : { scale: 0.96 }}
              onClick={() => onNavigate('identify')}
              className="flex-1 min-[400px]:flex-initial inline-flex items-center justify-center gap-2 rounded-xl bg-[#123524] px-3.5 sm:px-4 py-2.5 text-xs font-semibold text-[#F7F3E8] hover:bg-[#1B4A33] transition-colors min-h-[48px] whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#123524] focus-visible:ring-offset-2"
            >
              <Camera className="w-4 h-4 shrink-0" />
              <span>{isHi ? 'पौधा स्कैन करें' : 'Scan Plant'}</span>
            </motion.button>

            <motion.button
              type="button"
              data-testid="dashboard-quick-log-btn"
              whileTap={reduceMotion ? undefined : { scale: 0.96 }}
              onClick={() => openQuickLogSheet()}
              className="flex-1 min-[400px]:flex-initial inline-flex items-center justify-center gap-2 rounded-xl border border-[#1F4E3D]/35 dark:border-[#9BB39E]/40 bg-[#EBF0EA] dark:bg-[#1E2E24] px-3.5 sm:px-4 py-2.5 text-xs font-semibold text-[#123524] dark:text-[#D9E5DC] hover:bg-[#dce6db] dark:hover:bg-[#273B2E] transition-colors min-h-[48px] whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#123524]"
            >
              <Droplets className="w-4 h-4 shrink-0" />
              <span>{isHi ? 'देखभाल दर्ज करें' : 'Log Care'}</span>
            </motion.button>

            <motion.button
              type="button"
              whileTap={reduceMotion ? undefined : { scale: 0.96 }}
              onClick={() => {
                if (onOpenPlantHelperDrawer) onOpenPlantHelperDrawer();
                else onNavigate('assistant');
              }}
              className="flex-1 min-[400px]:flex-initial inline-flex items-center justify-center gap-2 rounded-xl border border-[#123524]/25 dark:border-[#9BB39E]/30 bg-[#E4EAD9] dark:bg-[#223028] px-3.5 sm:px-4 py-2.5 text-xs font-semibold text-[#123524] dark:text-[#D9E5DC] hover:bg-[#d8e2c9] dark:hover:bg-[#2a3b31] transition-colors min-h-[48px] whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#123524]"
            >
              <MessageCircle className="w-4 h-4 shrink-0" />
              <span>{isHi ? 'पौधा सहायक' : 'Plant Helper'}</span>
            </motion.button>
          </div>
        </div>

        {headerWeatherAlert.active && weatherAlertOpen && (
          <div
            role="status"
            className="rounded-2xl border border-[#D97706]/35 bg-[#FEF8ED] dark:bg-[#2B2212] px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 text-xs"
          >
            <div className="space-y-0.5 text-[#7C3D12] dark:text-[#FDE68A]">
              <p className="font-semibold">{headerWeatherAlert.detailSummary}</p>
              <p className="opacity-95 leading-relaxed">{headerWeatherAlert.tip}</p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('planner')}
              className="self-start sm:self-center shrink-0 rounded-xl bg-[#123524] px-3.5 py-2 text-xs font-semibold text-[#F7F3E8] min-h-[48px]"
            >
              {isHi ? 'आज की योजना देखें' : 'Review Today Plan'}
            </button>
          </div>
        )}

        {!ownerName.trim() && showOwnerNamePrompt && onSaveOwnerName && (
          <form
            data-testid="owner-name-one-time-prompt"
            onSubmit={(e) => {
              e.preventDefault();
              setPromptError(null);
              const trimmed = promptNameInput.trim();
              if (!trimmed) {
                play('error');
                setPromptError(isHi ? 'कृपया अपना नाम लिखें।' : 'Please enter your name.');
                return;
              }
              setPromptBusy(true);
              void onSaveOwnerName(trimmed)
                .then(() => {
                  play('taskDone');
                })
                .catch((err) => {
                  play('error');
                  setPromptError(err instanceof Error ? err.message : 'Unable to save your name.');
                })
                .finally(() => setPromptBusy(false));
            }}
            className="rounded-2xl border border-[#123524]/25 dark:border-[#9BB39E]/30 bg-[#E4EAD9]/65 dark:bg-[#1E2B23] p-4 space-y-2.5"
          >
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <p className="text-xs font-semibold text-[#123524] dark:text-[#F3EFE6]">
                  {isHi ? 'अपना नाम जोड़ें' : 'Set your name'}
                </p>
                <p className="text-[11px] text-[#526057] dark:text-[#B9C5BD]">
                  {isHi
                    ? 'आपकी प्रोफ़ाइल में अभी मालिक का नाम खाली है। इसे यहाँ से सहेजें (या बाद में Settings > Profile से जोड़ें)।'
                    : 'Your profile name is empty. Add your own name for greetings and WhatsApp handoff (kept separate from caretaker).'}
                </p>
              </div>
              {onDismissOwnerNamePrompt && (
                <button
                  type="button"
                  onClick={onDismissOwnerNamePrompt}
                  className="text-[11px] font-semibold text-[#526057] dark:text-[#B9C5BD] hover:underline min-h-[36px] px-2"
                >
                  {isHi ? 'अभी नहीं' : 'Not now'}
                </button>
              )}
            </div>
            <div className="flex flex-col sm:flex-row gap-2">
              <input
                type="text"
                value={promptNameInput}
                onChange={(e) => setPromptNameInput(e.target.value)}
                placeholder={isHi ? 'मेरा नाम' : 'My name'}
                aria-label={isHi ? 'मेरा नाम' : 'My name'}
                className="flex-1 rounded-xl border border-[#DED7C6] dark:border-[#2A3830] bg-white dark:bg-[#111714] px-3.5 py-2 text-xs text-[#1D2923] dark:text-[#F3EFE6] min-h-[44px]"
              />
              <button
                type="submit"
                disabled={promptBusy}
                className="rounded-xl bg-[#123524] px-4 py-2 text-xs font-semibold text-[#F7F3E8] hover:bg-[#1B4A33] min-h-[44px] disabled:opacity-60"
              >
                {promptBusy ? t('common.loading') : isHi ? 'नाम सहेजें' : 'Save my name'}
              </button>
            </div>
            {promptError && <p className="text-xs font-medium text-[#C26A4A]">{promptError}</p>}
          </form>
        )}
      </section>

      {/* Stamp Album Tab View */}
      {activeSubTab === 'stamp_album' ? (
        <div className="space-y-3.5 sm:space-y-6" data-testid="stamp-album-panel">
          <CareCardTracker
            careCard={careCard}
            language={language}
            recentCoinBurst={recentCoinBurst}
            goalStampsCurrent={goalStampsCurrent}
            completedAlbums={completedAlbums}
            coinsOverride={coins}
            streak={streak}
          />

          {/* Collectible Species Discovery Stamps (from Camera Identifications) */}
          <section
            data-testid="species-stamps-section"
            className="rounded-2xl border border-[#DED7C6] dark:border-[#2A3830] bg-white dark:bg-[#1A231E] p-3.5 sm:p-6 space-y-3 sm:space-y-4"
          >
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="font-display text-lg sm:text-xl font-semibold text-[#123524] dark:text-[#F3EFE6]">
                  {isHi ? 'कैमरा से खोजी गई प्रजातियों के स्टैम्प' : 'Discovered Species Stamps'}
                </h2>
                <p className="text-xs text-[#526057] dark:text-[#B9C5BD]">
                  {isHi
                    ? `कैमरे से पहचानी गई हर नई प्रजाति पर एक संग्रहणीय डाक टिकट · ${speciesStamps.length} प्रजातियाँ अर्जित`
                    : `Collect a botanical stamp for every new species identified by camera · ${speciesStamps.length} collected`}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {onOpenProgressSheet && (
                  <button
                    type="button"
                    onClick={onOpenProgressSheet}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-[#CBD5BC] dark:border-[#2A3830] bg-[#F7F3E8] dark:bg-[#111714] px-3.5 py-2 text-xs font-semibold text-[#123524] dark:text-[#D9E5DC] min-h-[48px]"
                  >
                    <Sparkles className="w-4 h-4 shrink-0" />
                    <span>{isHi ? 'कॉस्मेटिक शॉप' : 'Cosmetics & Levels'}</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => onNavigate('identify')}
                  className="inline-flex items-center gap-2 rounded-xl bg-[#123524] px-4 py-2 text-xs font-semibold text-[#F7F3E8] hover:bg-[#1B4A33] min-h-[48px]"
                >
                  <Camera className="w-4 h-4 shrink-0" />
                  <span>{isHi ? 'नई प्रजाति स्कैन करें' : 'Scan new species'}</span>
                </button>
              </div>
            </div>

            {speciesStamps.length === 0 ? (
              <div className="rounded-xl border border-dashed border-[#DED7C6] dark:border-[#2A3830] bg-[#F7F3E8] dark:bg-[#111714] p-6 text-center space-y-2.5">
                <p className="text-sm font-medium text-[#123524] dark:text-[#F3EFE6]">
                  {isHi
                    ? 'अपना पहला प्रजाति स्टैम्प पाने के लिए किसी पौधे को स्कैन करें!'
                    : 'Scan a plant with your camera to mint your first species stamp!'}
                </p>
                <p className="text-xs text-[#526057] dark:text-[#B9C5BD]">
                  {isHi
                    ? 'हर नई प्रजाति पहचानने पर +20 XP और एक दुर्लभ डाक टिकट मिलता है।'
                    : 'Every new plant species identified earns +20 XP and a collectible stamp.'}
                </p>
              </div>
            ) : (
              <div className="grid grid-cols-1 min-[360px]:grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3.5 sm:gap-4">
                {speciesStamps.map((sp) => (
                  <div key={sp.speciesKey} className="stamp-card-interactive">
                    <div className="stamp-album-scalloped">
                      <div className="rounded-sm bg-[#FAF7EF] dark:bg-[#1A2620] border border-[#CBD5BC] dark:border-[#2E4237] p-2.5 space-y-2">
                        <div className="flex flex-wrap items-center justify-between gap-x-1.5 gap-y-0.5 text-[10px] font-mono-tabular font-semibold text-[#123524]/80 dark:text-[#B9CEBE]">
                          <span className="truncate">{isHi ? 'खोज' : 'FOUND'}</span>
                          <span>{sp.discoveredDate || today}</span>
                        </div>
                        <div className="h-28 rounded-sm overflow-hidden border border-[#DED7C6] dark:border-[#2B3B32]">
                          <BotanicalStampArtwork
                            commonName={sp.commonName}
                            scientificName={sp.scientificName}
                            category={sp.category}
                            label={sp.commonName}
                            testId={`species-stamp-art-${sp.speciesKey}`}
                          />
                        </div>
                        <div className="min-w-0">
                          <p className="font-display text-xs font-semibold text-[#123524] dark:text-[#F3EFE6] truncate">
                            {sp.commonName}
                          </p>
                          {sp.scientificName && (
                            <p className="text-[10px] italic text-[#355342] dark:text-[#A9CBB2] truncate">
                              {sp.scientificName}
                            </p>
                          )}
                        </div>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* 7-Day Weekly Recap Card */}
          {weeklyRecap && streak && (
            <WeeklyRecapCard recap={weeklyRecap} streak={streak} language={language} />
          )}

          {/* Badges Grid */}
          {badges.length > 0 && (
            <section className="rounded-2xl border border-[#DED7C6] dark:border-[#2A3830] bg-white dark:bg-[#1A231E] p-3.5 sm:p-6 space-y-3 sm:space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="font-display text-lg sm:text-xl font-semibold text-[#123524] dark:text-[#F3EFE6]">
                    {isHi ? 'बगीचा बैज' : 'Garden Badges'}
                  </h2>
                  <p className="text-xs text-[#526057] dark:text-[#B9C5BD]">
                    {isHi
                      ? `${badges.filter((b) => b.unlocked).length} / ${badges.length} बैज अर्जित`
                      : `${badges.filter((b) => b.unlocked).length} of ${badges.length} badges earned`}
                  </p>
                </div>
              </div>
              <BadgesGrid badges={badges} language={language} />
            </section>
          )}

          <section className="rounded-2xl border border-[#DED7C6] dark:border-[#2A3830] bg-white dark:bg-[#1A231E] p-3.5 sm:p-6 space-y-3 sm:space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="font-display text-xl font-semibold text-[#123524] dark:text-[#F3EFE6]">
                  {isHi ? 'मेरा बोटैनिकल स्टैम्प एल्बम' : 'Botanical Stamp Album'}
                </h2>
                <p className="text-xs text-[#526057] dark:text-[#B9C5BD]">
                  {isHi
                    ? `${plants.length} पौधों के डाक टिकट · किसी भी स्टैम्प पर टैप कर पूरा विवरण देखें।`
                    : `${plants.length} collected plant stamps · tap any stamp to inspect its full care ledger.`}
                </p>
              </div>
              <button
                type="button"
                onClick={() => onNavigate('identify')}
                className="inline-flex items-center gap-2 rounded-xl bg-[#123524] px-4 py-2 text-xs font-semibold text-[#F7F3E8] hover:bg-[#1B4A33] min-h-[48px]"
              >
                <Camera className="w-4 h-4" />
                <span>{isHi ? 'नया पौधा स्कैन करें' : 'Scan new plant'}</span>
              </button>
            </div>

            {plants.length === 0 ? (
              <div className="rounded-xl border border-dashed border-[#DED7C6] dark:border-[#2A3830] bg-[#F7F3E8] dark:bg-[#111714] p-8 text-center space-y-3">
                <p className="text-sm font-medium text-[#123524] dark:text-[#F3EFE6]">
                  {isHi ? 'आपका स्टैम्प एल्बम अभी खाली है।' : 'Your stamp album is ready for its first plant.'}
                </p>
                <button
                  type="button"
                  onClick={() => {
                    if (onOpenCatalog) onOpenCatalog();
                    else onNavigate('identify');
                  }}
                  className="inline-flex items-center gap-2 rounded-xl bg-[#123524] px-4 py-2.5 text-xs font-semibold text-[#F7F3E8] min-h-[48px]"
                >
                  <Plus className="w-4 h-4" />
                  <span>{isHi ? 'पहला पौधा जोड़ें' : 'Add your first plant'}</span>
                </button>
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                {plants.map((p) => {
                  const name = getDisplayCommonName(
                    p.localizedCommonName || p.commonName,
                    p.scientificName,
                    language,
                  );
                  return (
                    <button
                      key={`album-${p.id}`}
                      type="button"
                      onClick={() => onOpenPlant(p.id)}
                      className="stamp-card-interactive text-left w-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#123524] rounded-xl"
                    >
                      <div className="stamp-album-scalloped">
                        <div className="rounded-sm bg-[#FAF7EF] dark:bg-[#1A2620] border border-[#CBD5BC] dark:border-[#2E4237] p-3 space-y-2.5">
                          <div className="flex flex-wrap items-center justify-between gap-1.5 text-[10px] font-mono-tabular font-semibold uppercase text-[#123524]/80 dark:text-[#B9CEBE]">
                            <span>{p.lastWateredDate || today}</span>
                            <span className="truncate max-w-[120px]">{p.confirmedLocation}</span>
                          </div>
                          <div className="rounded-sm overflow-hidden border border-[#DED7C6] dark:border-[#2B3B32] h-36">
                            <BotanicalStampArtwork
                              commonName={name}
                              scientificName={p.scientificName}
                              category={p.plantCategory}
                              label={name}
                              testId={`album-stamp-art-${p.id}`}
                            />
                          </div>
                          <div className="min-w-0">
                            <p className="font-display text-base font-semibold text-[#123524] dark:text-[#F3EFE6] truncate">
                              {name}
                            </p>
                            {p.scientificName && p.scientificName !== 'Species undetermined' && (
                              <p className="text-[11px] italic text-[#355342] dark:text-[#A9CBB2] truncate">
                                {p.scientificName}
                              </p>
                            )}
                          </div>
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </section>
        </div>
      ) : (
        <>
          {/* 3. Needs Care Now Banner */}
      <section
        aria-label={isHi ? 'अभी पानी की ज़रूरत वाले पौधे' : 'Needs Care Now'}
        className={`rounded-2xl border p-3.5 sm:p-5 space-y-2.5 sm:space-y-3 ${
          needsCareNowList.length > 0
            ? 'border-[#C26A4A]/35 bg-[#FDF2EE] dark:bg-[#2E1E19]'
            : 'border-[#CBD5BC] dark:border-[#2A3830] bg-[#E4EAD9]/75 dark:bg-[#1C2922]'
        }`}
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            {needsCareNowList.length > 0 ? (
              <Droplets className="w-5 h-5 text-[#C26A4A] shrink-0" />
            ) : (
              <CheckCircle2 className="w-5 h-5 text-[#123524] dark:text-[#98C3A4] shrink-0" />
            )}
            <div>
              <h2 className="font-display text-base sm:text-lg font-semibold text-[#1D2923] dark:text-[#F3EFE6]">
                {needsCareNowList.length > 0
                  ? isHi
                    ? `अभी देखभाल ज़रूरी (${needsCareNowList.length})`
                    : `Needs Care Now (${needsCareNowList.length})`
                  : isHi
                  ? 'सब पौधे समय पर हैं!'
                  : 'All caught up for now'}
              </h2>
              <p className="text-xs text-[#526057] dark:text-[#B9C5BD]">
                {needsCareNowList.length > 0
                  ? isHi
                    ? 'आज या पहले से बाकी पौधों को एक टैप में पानी दें और स्टैम्प पाएँ।'
                    : 'Water overdue or due-today plants in one tap to collect your next stamp.'
                  : isHi
                  ? 'आज के सभी निर्धारित देखभाल कार्य समय पर हैं।'
                  : `All scheduled care tasks are up to date · ${slotsToday.length} free time window(s) today.`}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => onNavigate('planner')}
            className="text-xs font-semibold text-[#123524] dark:text-[#A9CBB2] hover:underline whitespace-nowrap"
          >
            {isHi ? 'आज की योजना खोलें →' : 'Open Planner →'}
          </button>
        </div>

        {needsCareNowList.length > 0 && (
          <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-2 sm:gap-2.5">
            {needsCareNowList.slice(0, 6).map(({ plant, task, countdown, displayName }) => (
              <div
                key={plant.id}
                className="plant-card-elevate-subtle rounded-xl border border-[#E4DDD0] dark:border-[#3B2B25] hover:border-[#C26A4A]/55 dark:hover:border-[#C26A4A]/65 bg-white dark:bg-[#1A231E] px-3 py-2.5 flex flex-col min-[400px]:flex-row min-[400px]:items-center justify-between gap-2 sm:gap-2.5"
              >
                <button
                  type="button"
                  onClick={() => onOpenPlant(plant.id)}
                  className="text-left min-w-0 flex-1 w-full min-[400px]:w-auto"
                >
                  <p className="text-xs font-semibold text-[#1D2923] dark:text-[#F3EFE6] truncate">
                    {displayName}
                  </p>
                  <p className="text-[11px] font-mono-tabular text-[#B34B2D] dark:text-[#F4A088] break-words">
                    {countdown.badgeLabel}
                    {task?.recommendedTime ? ` · ${formatTime12h(task.recommendedTime, language)}` : ''} ·{' '}
                    {plant.confirmedLocation}
                  </p>
                </button>
                <motion.button
                  type="button"
                  data-sound="none"
                  whileTap={reduceMotion ? undefined : { scale: 0.94 }}
                  disabled={wateringId === plant.id}
                  onClick={() => void handleWater(plant.id, displayName)}
                  className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-[#123524] px-3.5 py-2 text-xs font-semibold text-[#F7F3E8] hover:bg-[#1B4A33] disabled:opacity-60 min-h-[48px] w-full min-[400px]:w-auto shrink-0"
                >
                  <Droplets className="w-3.5 h-3.5" />
                  <span>{isHi ? 'पानी दें' : 'Water'}</span>
                </motion.button>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* 5. Room Filter Pills + Drag-and-Drop Targets + Postage Stamp Collection */}
      <section className="space-y-3 sm:space-y-4">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h2 className="font-display text-xl sm:text-2xl font-semibold text-[#123524] dark:text-[#F3EFE6]">
              {isHi ? 'आपके पौधों के डाक टिकट' : 'My Plant Stamps'}
            </h2>
            <p className="text-xs text-[#526057] dark:text-[#9BB39E]">
              {isHi
                ? 'फिल्टर करने के लिए कमरा चुनें — या किसी कार्ड को कमरा बटन पर ड्रैग करें!'
                : 'Filter by room — or drag any plant stamp onto a room filter button to move it.'}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {onOpenCatalog && (
              <button
                type="button"
                onClick={onOpenCatalog}
                className="inline-flex items-center gap-1.5 rounded-xl border border-[#CBD5BC] dark:border-[#2A3830] bg-white dark:bg-[#1A231E] px-3.5 py-2 text-xs font-semibold text-[#123524] dark:text-[#D9E5DC] hover:bg-[#E4EAD9]/60 min-h-[48px]"
              >
                <BookOpen className="w-4 h-4" />
                <span>{isHi ? `कैटलॉग (${catalogCount}+)` : `Catalog (${catalogCount}+)`}</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => onNavigate('plants')}
              className="inline-flex items-center gap-1 text-xs font-semibold text-[#123524] dark:text-[#A9CBB2] hover:underline whitespace-nowrap min-h-[48px] px-2"
            >
              <Plus className="w-4 h-4" />
              <span>{isHi ? 'सभी देखें' : 'View All'}</span>
            </button>
          </div>
        </div>

        {/* Interactive Real Room Filter List Menu + Conditional Drag Targets */}
        <div className="space-y-2.5">
          <div className="w-full sm:max-w-xs">
            <SelectableListMenu<string>
              testId="dashboard-room-filter"
              optionTestIdPrefix="dashboard-room-option"
              ariaLabel={isHi ? 'कमरे के अनुसार फ़िल्टर करें' : 'Filter plants by room'}
              leadingIcon={<MapPin className="w-3.5 h-3.5" />}
              value={activeRoom}
              onChange={(roomId) => handleSelectRoomFilter(roomId)}
              options={roomChips.map((room) => ({
                value: room.id,
                label: isHi ? room.labelHi : room.labelEn,
                count: room.count,
              }))}
            />
          </div>

          {draggingPlantId && (
            <div
              role="region"
              aria-label={isHi ? 'पौधे को नए कमरे में छोड़ें' : 'Drop plant onto a room'}
              className="flex flex-wrap items-center gap-2 rounded-2xl border border-dashed border-[#1F4E3D] dark:border-[#9BB39E] bg-[#EBF0EA]/80 dark:bg-[#1E2E24]/80 p-2.5"
            >
              <span className="text-[11px] font-semibold text-[#123524] dark:text-[#D9E5DC] px-1">
                {isHi ? 'यहाँ छोड़ें:' : 'Drop to move:'}
              </span>
              {roomChips
                .filter((room) => room.id !== 'all')
                .map((room) => {
                  const isDropTarget = dropHoverRoom === room.id;
                  return (
                    <div
                      key={room.id}
                      onDragOver={(e) => {
                        e.preventDefault();
                        setDropHoverRoom(room.id);
                      }}
                      onDragLeave={() => {
                        if (dropHoverRoom === room.id) setDropHoverRoom(null);
                      }}
                      onDrop={(e) => handleDropPlantOnRoom(e, room.id)}
                      className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-semibold transition-all min-h-[44px] ${
                        isDropTarget
                          ? 'border-[#123524] bg-[#F9E8B2] text-[#123524] scale-105 shadow-sm'
                          : 'border-[#CBD5BC] dark:border-[#2A3830] bg-white dark:bg-[#1A231E] text-[#1F4E3D] dark:text-[#D9E5DC]'
                      }`}
                    >
                      <span>{isHi ? room.labelHi : room.labelEn}</span>
                    </div>
                  );
                })}
            </div>
          )}
        </div>

        <AnimatePresence>
          {roomMovedNotice && (
            <motion.div
              initial={{ opacity: 0, y: -6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -6 }}
              className="rounded-xl border border-[#CBD5BC] bg-[#E4EAD9] dark:bg-[#223028] px-3.5 py-2 text-xs font-semibold text-[#123524] dark:text-[#D9E5DC] inline-flex items-center gap-2"
            >
              <Sparkles className="w-3.5 h-3.5" />
              <span>{roomMovedNotice}</span>
            </motion.div>
          )}
        </AnimatePresence>

        {filteredPlants.length === 0 ? (
          <div className="rounded-2xl border border-[#DED7C6] dark:border-[#2A3830] bg-white dark:bg-[#1A231E] py-10 px-6 text-center space-y-4">
            <p className="text-sm text-[#526057] dark:text-[#B9C5BD]">
              {plants.length === 0
                ? t('dashboard.emptyPlants')
                : isHi
                ? 'इस कमरे में अभी कोई पौधा नहीं है। ऊपर किसी अन्य कमरे का चयन करें या नया पौधा स्कैन करें।'
                : 'No plants in this room yet. Choose another room filter or scan/add a plant.'}
            </p>
            <div className="flex flex-wrap items-center justify-center gap-2.5">
              {activeRoom !== 'all' && (
                <button
                  type="button"
                  onClick={() => handleSelectRoomFilter('all')}
                  className="rounded-xl border border-[#123524]/30 bg-[#E4EAD9] px-4 py-2.5 text-xs font-semibold text-[#123524] min-h-[42px]"
                >
                  {isHi ? 'सभी कमरे दिखाएँ' : 'Show all rooms'}
                </button>
              )}
              {onOpenCatalog && (
                <button
                  type="button"
                  onClick={onOpenCatalog}
                  className="inline-flex items-center gap-2 rounded-xl bg-[#123524] px-4 py-2.5 text-xs font-semibold text-[#F7F3E8] min-h-[42px]"
                >
                  <BookOpen className="w-4 h-4" />
                  <span>{isHi ? `कैटलॉग देखें (${catalogCount}+)` : `Browse Catalog (${catalogCount}+)`}</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => onNavigate('identify')}
                className="inline-flex items-center gap-2 rounded-xl border border-[#DED7C6] dark:border-[#2A3830] bg-[#F7F3E8] dark:bg-[#111714] px-4 py-2.5 text-xs font-semibold min-h-[42px]"
              >
                <Camera className="w-4 h-4" />
                <span>{isHi ? 'पौधा स्कैन करें' : 'Scan Plant'}</span>
              </button>
            </div>
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 sm:gap-5">
            {filteredPlants.map((p) => (
              <PostageStampPlantCard
                key={p.id}
                plant={p}
                rawRow={plantRows.find((r) => r.id === p.id)}
                careProfile={careProfiles[p.id]}
                careTask={tasks.find((tk) => tk.plantId === p.id && tk.taskType === 'watering') || tasks.find((tk) => tk.plantId === p.id)}
                careLogs={careLogs}
                healthEntries={healthHistory}
                plantScans={plantScans}
                weatherCache={weatherCache}
                todayStr={today}
                language={language}
                stampFrame={stampFrame}
                wateringBusy={wateringId === p.id}
                onWaterPlant={handleWater}
                onOpenFullProfile={onOpenPlant}
                onReassignRoom={onReassignRoom}
                onCachePlantImage={onCachePlantImage}
                onDragStartPlant={(pid) => setDraggingPlantId(pid)}
                onDragEndPlant={() => {
                  setDraggingPlantId(null);
                  setDropHoverRoom(null);
                }}
              />
            ))}
          </div>
        )}
      </section>

      {/* 6. Today's Tasks Queue (Weather details live in Settings) */}
      <section className="rounded-2xl border border-[#DED7C6] dark:border-[#2A3830] bg-white dark:bg-[#1A231E] p-3.5 sm:p-5 space-y-3 sm:space-y-4">
        <div className="flex items-center justify-between gap-2">
          <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 min-w-0">
            <h2 className="font-display text-lg font-semibold text-[#1D2923] dark:text-[#F3EFE6]">
              {t('dashboard.todaysTasks')}
            </h2>
            <span className="font-mono-tabular text-xs font-semibold text-[#526057] dark:text-[#9BB39E]">
              {dueTodayPlants.length} {isHi ? 'आज बाकी' : 'due today'}
            </span>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('planner')}
            className="text-xs font-semibold text-[#123524] dark:text-[#9BB39E] hover:underline whitespace-nowrap min-h-[36px]"
          >
            {t('dashboard.viewPlanner')}
          </button>
        </div>

        {todaysTasks.length === 0 ? (
          <div className="py-5 sm:py-6 text-center space-y-1">
            <p className="text-sm font-medium text-[#1D2923] dark:text-[#F3EFE6]">
              {isHi ? 'आज के सभी काम पूरे हैं' : 'All caught up for today'}
            </p>
            <p className="text-xs text-[#526057] dark:text-[#B9C5BD]">
              {isHi ? 'अगले देखभाल कार्य समय पर यहाँ दिखेंगे।' : 'No overdue watering or care tasks right now.'}
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 sm:gap-3">
            {todaysTasks.slice(0, 6).map((task) => {
              const matchedPlant = plants.find((pl) => pl.id === task.plantId);
              const taskPlantName = getDisplayCommonName(
                matchedPlant?.localizedCommonName || task.plantName,
                matchedPlant?.scientificName,
                language,
              );
              const isWaterTask = task.taskType === 'watering';
              return (
                <div
                  key={task.id}
                  className="rounded-xl sm:rounded-2xl border border-[#DED7C6] dark:border-[#2A3830] bg-[#F7F3E8]/70 dark:bg-[#111714] p-3 sm:p-3.5 flex flex-col min-[430px]:flex-row min-[430px]:items-center justify-between gap-2.5 sm:gap-3 min-h-[64px]"
                >
                  <div className="flex items-center gap-3 min-w-0 w-full min-[430px]:w-auto">
                    <PlantImage
                      commonName={taskPlantName}
                      scientificName={matchedPlant?.scientificName}
                      userPhotoUrl={
                        (task.plantPhoto || matchedPlant?.photoDataUrl)?.startsWith('data:image/') ||
                        (task.plantPhoto || matchedPlant?.photoDataUrl)?.includes('/storage/') ||
                        (task.plantPhoto || matchedPlant?.photoDataUrl)?.startsWith('storage://')
                          ? task.plantPhoto || matchedPlant?.photoDataUrl
                          : undefined
                      }
                      catalogImageUrl={
                        !(
                          (task.plantPhoto || matchedPlant?.photoDataUrl)?.startsWith('data:image/') ||
                          (task.plantPhoto || matchedPlant?.photoDataUrl)?.includes('/storage/') ||
                          (task.plantPhoto || matchedPlant?.photoDataUrl)?.startsWith('storage://')
                        )
                          ? task.plantPhoto || matchedPlant?.photoDataUrl
                          : undefined
                      }
                      category={matchedPlant?.plantCategory}
                      alt={taskPlantName}
                      aspectClassName="aspect-square"
                      className="w-12 h-12 rounded-xl shrink-0"
                      onResolvedImage={(res) => onCachePlantImage?.(task.plantId, res.imageUrl, res)}
                    />
                    <div className="min-w-0">
                      <button
                        type="button"
                        onClick={() => onOpenPlant(task.plantId)}
                        className="text-sm font-semibold text-[#123524] dark:text-[#F3EFE6] hover:underline truncate block text-left max-w-full"
                      >
                        {taskPlantName}
                      </button>
                      <p className="text-xs text-[#526057] dark:text-[#B9C5BD] mt-0.5">
                        {t(`taskTypes.${task.taskType}`, { defaultValue: task.taskType })} ·{' '}
                        <span className="font-mono-tabular">
                          {isHi ? `तिथि ${task.scheduledDate}` : `Due ${task.scheduledDate}`} ·{' '}
                          {formatTime12h(task.recommendedTime, language)}
                        </span>
                      </p>
                      {task.weatherAdjusted && !task.weatherOverrideKept && (
                        <p className="text-[11px] font-medium text-[#123524] dark:text-[#A9CBB2] mt-0.5 truncate">
                          {getLocalizedAdjustmentReason(task, language)}
                        </p>
                      )}
                    </div>
                  </div>
                  <button
                    type="button"
                    data-sound="none"
                    disabled={wateringId === task.plantId}
                    onClick={() => void onCompleteTask(task)}
                    className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-[#123524] px-4 py-2.5 text-xs font-semibold text-[#F7F3E8] hover:bg-[#1B4A33] w-full min-[430px]:w-auto shrink-0 min-h-[48px] disabled:opacity-60"
                  >
                    {isWaterTask ? (
                      <Droplets className="w-4 h-4 shrink-0" />
                    ) : (
                      <CheckCircle2 className="w-4 h-4 shrink-0" />
                    )}
                    <span>
                      {isWaterTask
                        ? isHi
                          ? 'पानी दें'
                          : 'Water'
                        : isHi
                        ? 'पूर्ण'
                        : 'Done'}
                    </span>
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* 7. Emergency Caretaker WhatsApp Handoff */}
      <EmergencyCaretakerPanel
        profileRow={profileRow}
        ownerName={ownerName}
        dueTodayPlants={dueTodayPlants}
        today={today}
        onSaveCaretaker={onSaveCaretaker}
        onRemoveCaretaker={onRemoveCaretaker}
        onCaretakerUpdateSent={onCaretakerUpdateSent}
      />
        </>
      )}

      {/* Bottom Gardener Level & Achievements Progress Tracker */}
      <section
        data-testid="bottom-progress-tracker"
        aria-label={isHi ? 'माली प्रगति और उपलब्धियाँ' : 'Garden Level & Achievements Tracker'}
        className="rounded-2xl border border-[#CBD5BC] dark:border-[#2E4438] bg-[#E4EAD9]/65 dark:bg-[#18241D] p-3.5 sm:p-5 space-y-3"
      >
        <div className="flex flex-col min-[375px]:flex-row min-[375px]:items-center justify-between gap-2.5">
          <div className="flex items-center gap-3 min-w-0">
            <span className="w-10 h-10 rounded-xl bg-[#123524] text-[#F9E8B2] flex items-center justify-center shrink-0">
              <Award className="w-5 h-5" aria-hidden="true" />
            </span>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-mono-tabular text-xs font-bold rounded-md bg-[#123524] text-[#F7F3E8] px-2 py-0.5">
                  Lv.{activeLevelNumber}
                </span>
                <span className="font-display text-base font-semibold text-[#123524] dark:text-[#F3EFE6] truncate">
                  {activeLevelTitle}
                </span>
                {streak && (
                  <span className="inline-flex items-center gap-1 rounded-md bg-[#FDF2EE] dark:bg-[#2F1E18] px-2 py-0.5 text-[11px] font-mono-tabular font-semibold text-[#9A3412] dark:text-[#F8B49A]">
                    <Flame className="w-3 h-3 shrink-0" aria-hidden="true" />
                    <span>{streak.currentStreak}d</span>
                  </span>
                )}
              </div>
              <p className="text-[11px] font-mono-tabular text-[#526057] dark:text-[#9BB39E] mt-0.5">
                {activeTotalXp} XP ·{' '}
                {levelInfo && levelInfo.nextLevelMinXp !== null
                  ? isHi
                    ? `अगले स्तर के लिए ${Math.max(0, levelInfo.nextLevelMinXp - levelInfo.totalXp)} XP`
                    : `${Math.max(0, levelInfo.nextLevelMinXp - levelInfo.totalXp)} XP to Lv.${activeLevelNumber + 1}`
                  : isHi
                  ? 'शीर्ष स्तर प्राप्त'
                  : 'Max level achieved'}
              </p>
            </div>
          </div>

          {onOpenProgressSheet && (
            <button
              type="button"
              onClick={onOpenProgressSheet}
              className="w-full min-[375px]:w-auto inline-flex items-center justify-center gap-1.5 rounded-xl bg-white dark:bg-[#1A231E] border border-[#CBD5BC] dark:border-[#2A3830] px-3.5 py-2 text-xs font-semibold text-[#123524] dark:text-[#D9E5DC] hover:bg-[#FAF8F3] min-h-[44px] whitespace-nowrap"
            >
              <Sparkles className="w-4 h-4 shrink-0" />
              <span>{isHi ? 'उपलब्धियाँ और स्तर' : 'Achievements & Levels'}</span>
            </button>
          )}
        </div>

        <div
          role="progressbar"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={activeXpPct}
          aria-label={isHi ? 'लेवल प्रगति बार' : 'Level XP progress'}
          className="h-2.5 w-full rounded-full bg-white/80 dark:bg-[#111714] overflow-hidden border border-[#CBD5BC]/60 dark:border-[#2A3830]"
        >
          <div
            className="h-full rounded-full bg-[#123524] dark:bg-[#98C3A4] transition-[width] duration-300"
            style={{ width: `${activeXpPct}%` }}
          />
        </div>

        <div className="grid grid-cols-3 gap-2 text-center">
          <button
            type="button"
            onClick={() => onNavigate('plants')}
            className="rounded-xl bg-white/85 dark:bg-[#111714]/85 border border-[#DED7C6]/80 dark:border-[#2A3830] px-2 py-2 min-h-[44px] hover:border-[#123524] transition-colors"
          >
            <span className="block font-mono-tabular text-sm font-bold text-[#123524] dark:text-[#F3EFE6]">
              {plants.length}
            </span>
            <span className="block text-[11px] text-[#526057] dark:text-[#9BB39E]">
              {isHi ? 'पौधे' : 'Plants'}
            </span>
          </button>
          <div className="rounded-xl bg-white/85 dark:bg-[#111714]/85 border border-[#DED7C6]/80 dark:border-[#2A3830] px-2 py-2 min-h-[44px]">
            <span className="block font-mono-tabular text-sm font-bold text-[#123524] dark:text-[#F3EFE6]">
              {badges.length > 0 ? `${unlockedBadgesCount}/${badges.length}` : '0'}
            </span>
            <span className="block text-[11px] text-[#526057] dark:text-[#9BB39E]">
              {isHi ? 'उपलब्धियाँ' : 'Badges'}
            </span>
          </div>
          <button
            type="button"
            onClick={() => setActiveSubTab('stamp_album')}
            className="rounded-xl bg-white/85 dark:bg-[#111714]/85 border border-[#DED7C6]/80 dark:border-[#2A3830] px-2 py-2 min-h-[44px] hover:border-[#123524] transition-colors"
          >
            <span className="block font-mono-tabular text-sm font-bold text-[#123524] dark:text-[#F3EFE6]">
              {typeof goalStampsCurrent === 'number' ? goalStampsCurrent : careCard.stamps}/12
            </span>
            <span className="block text-[11px] text-[#526057] dark:text-[#9BB39E]">
              {isHi ? 'स्टैम्प' : 'Stamps'}
            </span>
          </button>
        </div>
      </section>

      {/* Quick Log Care Sheet (Tailored to Each Plant's Needs) */}
      <MobileBottomSheet
        open={quickLogOpen}
        onClose={() => {
          if (!quickLogBusy) setQuickLogOpen(false);
        }}
        title={isHi ? 'आज की देखभाल दर्ज करें' : 'Log Care for Today'}
        subtitle={
          selectedQuickLogPlant
            ? `${getDisplayCommonName(
                selectedQuickLogPlant.localizedCommonName || selectedQuickLogPlant.commonName,
                selectedQuickLogPlant.scientificName,
                language,
              )} · ${today}`
            : today
        }
        footer={
          plants.length > 0 ? (
            <button
              type="button"
              data-testid="dashboard-quick-log-submit-btn"
              disabled={quickLogBusy || !quickLogPlantId || quickLogTypes.length === 0}
              onClick={() => void handleSubmitQuickLog()}
              className="w-full inline-flex items-center justify-center gap-2 rounded-xl bg-[#123524] px-4 py-3 text-sm font-semibold text-[#F7F3E8] hover:bg-[#1B4A33] disabled:opacity-55 min-h-[48px] transition-colors"
            >
              {quickLogBusy ? (
                <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
              ) : (
                (() => {
                  const primaryType = quickLogTypes[0] || 'watering';
                  const CareIcon =
                    quickLogTypes.length > 1
                      ? CheckCircle2
                      : primaryType === 'watering'
                      ? Droplets
                      : primaryType === 'fertilizing'
                      ? Sprout
                      : primaryType === 'misting'
                      ? Wind
                      : primaryType === 'pruning'
                      ? Scissors
                      : primaryType === 'pest_inspection'
                      ? Bug
                      : primaryType === 'soil_inspection'
                      ? Layers
                      : primaryType === 'leaf_cleaning'
                      ? Sparkles
                      : primaryType === 'sunlight_adjustment'
                      ? Sun
                      : Flower2;
                  return <CareIcon className="w-4 h-4 shrink-0" aria-hidden="true" />;
                })()
              )}
              <span>
                {quickLogBusy
                  ? isHi
                    ? 'सहेजा जा रहा है...'
                    : 'Saving...'
                  : quickLogTypes.length === 0
                  ? isHi
                    ? 'देखभाल चुनें'
                    : 'Select Care Needs'
                  : quickLogTypes.length === 1
                  ? isHi
                    ? `आज की ${t(`taskTypes.${quickLogTypes[0]}`)} दर्ज करें`
                    : `Log ${t(`taskTypes.${quickLogTypes[0]}`)} for Today`
                  : isHi
                  ? `आज की ${quickLogTypes.length} देखभाल दर्ज करें`
                  : `Log ${quickLogTypes.length} Care Needs for Today`}
              </span>
            </button>
          ) : undefined
        }
      >
        {plants.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-[#DED7C6] dark:border-[#2A3830] bg-white dark:bg-[#111714] p-6 text-center space-y-3">
            <p className="text-sm font-medium text-[#123524] dark:text-[#F3EFE6]">
              {isHi
                ? 'देखभाल दर्ज करने के लिए पहले एक पौधा जोड़ें।'
                : 'Add a plant first before logging today’s care.'}
            </p>
            <button
              type="button"
              onClick={() => {
                setQuickLogOpen(false);
                if (onOpenCatalog) onOpenCatalog();
                else onNavigate('identify');
              }}
              className="inline-flex items-center justify-center gap-2 rounded-xl bg-[#123524] px-4 py-2.5 text-xs font-semibold text-[#F7F3E8] min-h-[48px]"
            >
              <Plus className="w-4 h-4" />
              <span>{isHi ? 'पौधा जोड़ें' : 'Add a Plant'}</span>
            </button>
          </div>
        ) : (
          <div className="space-y-4">
            {/* Step 1: Selectable Plant List */}
            <div className="space-y-1.5">
              <p className="text-xs font-semibold text-[#526057] dark:text-[#B9C5BD]">
                {isHi ? '1. पौधा चुनें' : '1. Choose plant'}
              </p>
              <div
                role="listbox"
                data-testid="quick-log-plant-list"
                aria-label={isHi ? 'पौधा चुनें' : 'Choose plant'}
                className="max-h-44 overflow-y-auto rounded-2xl border border-[#DED7C6] dark:border-[#2A3830] bg-white dark:bg-[#111714] divide-y divide-[#E4DDD0]/70 dark:divide-[#2A3830]"
              >
                {plants.map((p) => {
                  const selected = (quickLogPlantId || plants[0]?.id) === p.id;
                  const displayName = getDisplayCommonName(
                    p.localizedCommonName || p.commonName,
                    p.scientificName,
                    language,
                  );
                  const pendingCount = tasks.filter(
                    (tk) =>
                      tk.plantId === p.id &&
                      tk.scheduledDate <= today &&
                      tk.status !== 'completed' &&
                      tk.status !== 'skipped',
                  ).length;

                  return (
                    <button
                      key={p.id}
                      type="button"
                      role="option"
                      aria-selected={selected}
                      data-testid={`quick-log-plant-${p.id}`}
                      onClick={() => handleSelectQuickLogPlant(p.id)}
                      className={`w-full min-h-[48px] px-3.5 py-2.5 text-left flex items-center justify-between gap-2.5 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#123524] ${
                        selected
                          ? 'bg-[#EBF0EA] dark:bg-[#223028] text-[#123524] dark:text-[#F3EFE6]'
                          : 'text-[#1D2923] dark:text-[#E5EBE7] hover:bg-[#FAF8F3] dark:hover:bg-[#1A231E]'
                      }`}
                    >
                      <span className="min-w-0 flex-1">
                        <span className="block text-xs font-semibold truncate">{displayName}</span>
                        <span className="block text-[11px] text-[#526057] dark:text-[#9BB39E] truncate">
                          {p.confirmedLocation}
                          {pendingCount > 0
                            ? isHi
                              ? ` · ${pendingCount} देखभाल आज देय`
                              : ` · ${pendingCount} care due`
                            : ''}
                        </span>
                      </span>
                      <span
                        aria-hidden="true"
                        className={`w-5 h-5 rounded-full flex items-center justify-center shrink-0 ${
                          selected
                            ? 'bg-[#123524] text-[#F7F3E8] dark:bg-[#9BB39E] dark:text-[#111714]'
                            : 'border border-[#CBD5BC] dark:border-[#2A3830] text-transparent'
                        }`}
                      >
                        <Check className="w-3.5 h-3.5" />
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Step 2: Plant-Specific Multi-Select Care Needs List */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <p className="text-xs font-semibold text-[#526057] dark:text-[#B9C5BD]">
                  {isHi
                    ? '2. पौधे की आवश्यकताएँ चुनें (एक या अधिक)'
                    : '2. Choose care needs (select one or more)'}
                </p>
                <span
                  data-testid="quick-log-selected-count"
                  className="text-[11px] font-semibold text-[#123524] dark:text-[#A9CBB2] shrink-0"
                >
                  {isHi
                    ? `${quickLogTypes.length} चयनित`
                    : `${quickLogTypes.length} selected`}
                </span>
              </div>
              <div
                role="group"
                data-testid="quick-log-type-group"
                aria-label={isHi ? 'पौधे की देखभाल की आवश्यकताएँ' : 'Plant care needs'}
                className="max-h-56 overflow-y-auto rounded-2xl border border-[#DED7C6] dark:border-[#2A3830] bg-white dark:bg-[#111714] divide-y divide-[#E4DDD0]/70 dark:divide-[#2A3830]"
              >
                {quickCareOptions.map((option) => {
                  const selected = quickLogTypes.includes(option.taskType);
                  const CareIcon =
                    option.taskType === 'watering'
                      ? Droplets
                      : option.taskType === 'fertilizing'
                      ? Sprout
                      : option.taskType === 'misting'
                      ? Wind
                      : option.taskType === 'pruning'
                      ? Scissors
                      : option.taskType === 'pest_inspection'
                      ? Bug
                      : option.taskType === 'soil_inspection'
                      ? Layers
                      : option.taskType === 'leaf_cleaning'
                      ? Sparkles
                      : option.taskType === 'sunlight_adjustment'
                      ? Sun
                      : Flower2;

                  return (
                    <button
                      key={option.taskType}
                      type="button"
                      role="checkbox"
                      aria-checked={selected}
                      data-testid={`quick-log-type-${option.taskType}`}
                      onClick={() => handleToggleQuickLogType(option.taskType)}
                      className={`w-full min-h-[52px] px-3.5 py-2.5 text-left flex items-center gap-3 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#123524] ${
                        selected
                          ? 'bg-[#EBF0EA] dark:bg-[#223028] text-[#123524] dark:text-[#F3EFE6]'
                          : 'text-[#1D2923] dark:text-[#E5EBE7] hover:bg-[#FAF8F3] dark:hover:bg-[#1A231E]'
                      }`}
                    >
                      <span
                        aria-hidden="true"
                        className={`w-8 h-8 rounded-xl flex items-center justify-center shrink-0 ${
                          selected
                            ? 'bg-[#123524] text-[#F7F3E8] dark:bg-[#9BB39E] dark:text-[#111714]'
                            : 'bg-[#F3EFE6] dark:bg-[#1A231E] text-[#123524] dark:text-[#A3D9A5]'
                        }`}
                      >
                        <CareIcon className="w-4 h-4" />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="flex items-center gap-1.5 flex-wrap">
                          <span className="text-xs font-semibold">
                            {t(`taskTypes.${option.taskType}`)}
                          </span>
                          {option.dueNow && !option.loggedToday && (
                            <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-[#FDF2EE] text-[#9A3412] dark:bg-[#2E1E19] dark:text-[#FCA5A5]">
                              {isHi ? 'आज देय' : 'Due'}
                            </span>
                          )}
                          {!option.dueNow && option.recommended && !option.loggedToday && (
                            <span className="text-[10px] font-medium px-1.5 py-0.5 rounded bg-[#E4ECE4] text-[#1F4E3D] dark:bg-[#1F3127] dark:text-[#A3D9A5]">
                              {isHi ? 'सुझावित' : 'Suggested'}
                            </span>
                          )}
                        </span>
                        <span className="block text-[11px] text-[#526057] dark:text-[#9BB39E] truncate">
                          {option.hint}
                        </span>
                      </span>
                      <span
                        aria-hidden="true"
                        className={`w-5 h-5 rounded-md flex items-center justify-center shrink-0 transition-colors ${
                          selected
                            ? 'bg-[#123524] text-[#F7F3E8] dark:bg-[#9BB39E] dark:text-[#111714]'
                            : 'border border-[#CBD5BC] dark:border-[#2A3830] text-transparent'
                        }`}
                      >
                        <Check className="w-3.5 h-3.5" />
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Step 3: Optional Plant-Specific Note */}
            <div className="space-y-1.5">
              <label
                htmlFor="quick-log-care-note"
                className="block text-xs font-semibold text-[#526057] dark:text-[#B9C5BD]"
              >
                {isHi ? '3. वैकल्पिक नोट (पौधे की विशेष देखभाल)' : '3. Optional note (specific care detail)'}
              </label>
              <input
                id="quick-log-care-note"
                type="text"
                maxLength={140}
                data-testid="quick-log-note-input"
                value={quickLogNote}
                onChange={(e) => setQuickLogNote(e.target.value)}
                placeholder={
                  isHi
                    ? 'उदा. नीम का तेल छिड़का, गमला घुमाया, हल्की खाद दी...'
                    : 'e.g. Neem oil spray, rotated 90°, half-strength feed...'
                }
                className="w-full min-h-[44px] rounded-xl border border-[#DED7C6] dark:border-[#2A3830] bg-white dark:bg-[#111714] px-3.5 py-2 text-xs text-[#1D2923] dark:text-[#F3EFE6] placeholder:text-[#7A887E] focus:outline-none focus:ring-2 focus:ring-[#123524]"
              />
            </div>

            {quickLogError && (
              <p
                role="alert"
                className="rounded-xl border border-[#C26A4A]/40 bg-[#FDF2EE] dark:bg-[#2E1E19] px-3 py-2 text-xs font-medium text-[#9A3412] dark:text-[#FCA5A5]"
              >
                {quickLogError}
              </p>
            )}
          </div>
        )}
      </MobileBottomSheet>
    </div>
  );
};
