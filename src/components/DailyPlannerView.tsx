import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Calendar as CalendarIcon,
  Check,
  Clock,
  CloudRain,
  Droplets,
  Edit3,
  Eye,
  Home,
  RefreshCw,
  RotateCcw,
  SkipForward,
  Sparkles,
  Timer,
} from 'lucide-react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { useTranslation } from 'react-i18next';
import { PlantImage } from './PlantImage';
import { isUserOwnedPhotoRef } from '../lib/plantPhotoStorage';
import type { PlantImageCacheMeta } from '../hooks/useSupabasePlantify';
import { getDisplayCommonName } from '../lib/botanicalPlainLanguage';
import {
  addDays,
  formatLocalDate,
  formatTimeInTimezone,
  getAvailableSlotsForDate,
} from '../lib/scheduler';
import {
  computeSnoozePresets,
  getLocalizedAdjustmentReason,
  pickSmartFreeTimeSlotForTask,
} from '../lib/smartWateringEngine';
import { formatDateTime12h, formatTime12h, formatTimeRange12h } from '../lib/timeFormat';
import type {
  CareTask,
  DayType,
  OfflineSyncState,
  Plant,
  SupportedLanguage,
  TaskType,
  TimeBlock,
  UserSchedule,
  WeatherAdjustmentRecord,
  WeatherCacheEntry,
} from '../types';

function hhmmToMinutes(hhmm: string): number {
  const [h, m] = (hhmm || '08:00').split(':').map((n) => Number(n));
  return (Number.isFinite(h) ? h : 8) * 60 + (Number.isFinite(m) ? m : 0);
}

function minutesToHHMM(totalMinutes: number): string {
  const clamped = Math.max(0, Math.min(23 * 60 + 55, Math.round(totalMinutes)));
  const h = Math.floor(clamped / 60);
  const m = clamped % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

export interface RescheduledFreeSlotResult {
  scheduledDate: string;
  recommendedTime: string;
  slotLabel: string;
  daysAhead: number;
}

/**
 * Finds the next suitable free-time slot within the owner's 14-day schedule
 * when a weather-adjusted care recommendation has not been completed yet.
 */
export function findNextSuitableFreeSlotIn14Days(params: {
  schedule: UserSchedule | null;
  today: string;
  currentDate?: string;
  currentTime?: string;
  currentTimeHHMM?: string;
  taskType: TaskType;
}): RescheduledFreeSlotResult {
  const { schedule, today, currentDate, currentTime, currentTimeHHMM = '08:00', taskType } = params;
  const fallbackTime = taskType === 'fertilizing' ? '18:00' : '08:00';

  if (!schedule) {
    const baseDate = currentDate && currentDate > today ? currentDate : today;
    return {
      scheduledDate: addDays(baseDate, 1),
      recommendedTime: fallbackTime,
      slotLabel: 'Morning free window',
      daysAhead: 1,
    };
  }

  // First check remaining free-time slots later today (at least 30 min ahead)
  const nowMin = hhmmToMinutes(currentTimeHHMM);
  const curMin = currentDate === today && currentTime ? hhmmToMinutes(currentTime) : -1;
  const minTodayTarget = Math.max(nowMin + 30, curMin + 30);
  const todaySlots = getAvailableSlotsForDate(schedule, today);
  for (const slot of todaySlots) {
    const startMin = hhmmToMinutes(slot.startTime);
    const endMin = hhmmToMinutes(slot.endTime);
    const candidateMin = Math.max(startMin, minTodayTarget);
    if (candidateMin + 10 <= endMin) {
      const candidateTime = minutesToHHMM(candidateMin);
      if (!(currentDate === today && currentTime === candidateTime)) {
        return {
          scheduledDate: today,
          recommendedTime: candidateTime,
          slotLabel: slot.label || 'Today free window',
          daysAhead: 0,
        };
      }
    }
  }

  // Otherwise scan the next 1..14 days for the next available free-time slot
  for (let offset = 1; offset <= 14; offset++) {
    const candidateDate = addDays(today, offset);
    const slots = getAvailableSlotsForDate(schedule, candidateDate);
    if (slots.length === 0) continue;

    const picked = pickSmartFreeTimeSlotForTask({
      schedule,
      dateStr: candidateDate,
      taskType,
    });
    if (candidateDate === currentDate && picked.recommendedTime === currentTime) {
      // Try a second slot on the same day if one exists, otherwise continue scanning
      const altSlot = slots.find((s) => s.startTime !== currentTime);
      if (altSlot) {
        return {
          scheduledDate: candidateDate,
          recommendedTime: altSlot.startTime,
          slotLabel: altSlot.label || 'Free window',
          daysAhead: offset,
        };
      }
      continue;
    }

    return {
      scheduledDate: candidateDate,
      recommendedTime: picked.recommendedTime,
      slotLabel: picked.slotLabel,
      daysAhead: offset,
    };
  }

  const fallbackDate = addDays(today, 1);
  return {
    scheduledDate: fallbackDate,
    recommendedTime: fallbackTime,
    slotLabel: 'Next day window',
    daysAhead: 1,
  };
}

export function resolveWeatherAdjustmentTask(params: {
  adjustment: WeatherAdjustmentRecord;
  tasks: CareTask[];
  plants: Plant[];
}): CareTask {
  const { adjustment, tasks, plants } = params;
  const exact = tasks.find(
    (tk) => tk.plantId === adjustment.plantId && tk.taskType === adjustment.taskType,
  );
  if (exact) return exact;

  const byPlant = tasks.find((tk) => tk.plantId === adjustment.plantId);
  if (byPlant) return byPlant;

  const matchedPlant = plants.find((p) => p.id === adjustment.plantId);
  return {
    id: `weather-adj-task-${adjustment.id}`,
    ownerId: adjustment.ownerId,
    plantId: adjustment.plantId,
    plantName: adjustment.plantName,
    roomLocation: matchedPlant?.confirmedLocation,
    taskType: adjustment.taskType,
    scheduledDate: adjustment.adjustedDate,
    recommendedTime: adjustment.taskType === 'fertilizing' ? '18:00' : '08:00',
    estimatedMinutes: 5,
    instructions: adjustment.reason,
    priority: 'medium',
    status: 'pending',
    needsExternalHelp: false,
    weatherAdjusted: true,
    weatherAction: adjustment.action,
    originalScheduledDate: adjustment.originalDate,
    adjustmentReason: adjustment.reason,
    weatherReasonEn: adjustment.reason,
    weatherReasonHi: adjustment.reasonHi,
  };
}

interface DailyPlannerViewProps {
  language?: SupportedLanguage;
  tasks: CareTask[];
  plants?: Plant[];
  schedule: UserSchedule | null;
  weatherCache?: WeatherCacheEntry | null;
  weatherAdjustments?: WeatherAdjustmentRecord[];
  replanBusy?: boolean;
  scheduleBanner: string | null;
  offlineSyncState?: OfflineSyncState;
  onDismissBanner: () => void;
  onReplan14Days?: () => Promise<unknown>;
  onSaveRoutine?: (nextSchedule: UserSchedule) => Promise<void>;
  onOpenCalendar?: () => void;
  onCompleteTask: (task: CareTask) => Promise<void>;
  onSkipTask: (task: CareTask) => Promise<void>;
  onRescheduleTask: (
    task: CareTask,
    newDate: string,
    newTime: string,
    snoozed?: boolean,
    snoozeLabel?: string,
  ) => Promise<void>;
  onKeepOriginalSchedule?: (task: CareTask) => Promise<void>;
  onCachePlantImage?: (plantId: string, imageUrl: string, meta?: PlantImageCacheMeta) => void;
  onViewPlant: (plantId: string) => void;
}

export const DailyPlannerView: React.FC<DailyPlannerViewProps> = ({
  language = 'en',
  tasks,
  plants = [],
  schedule,
  weatherCache,
  weatherAdjustments = [],
  replanBusy = false,
  scheduleBanner,
  onDismissBanner,
  onReplan14Days,
  onSaveRoutine,
  onOpenCalendar,
  onCompleteTask,
  onSkipTask,
  onRescheduleTask,
  onKeepOriginalSchedule,
  onCachePlantImage,
  onViewPlant,
}) => {
  const { t } = useTranslation();
  const isHi = language === 'hi';
  const prefersReducedMotion = useReducedMotion();
  const [now, setNow] = useState(() => new Date());
  const [filterTab, setFilterTab] = useState<'pending' | 'upcoming' | 'overdue' | 'adjusted' | 'completed'>('pending');
  const [editingTaskId, setEditingTaskId] = useState<string | null>(null);
  const [snoozeMenuTaskId, setSnoozeMenuTaskId] = useState<string | null>(null);
  const [rescheduleDate, setRescheduleDate] = useState('');
  const [rescheduleTime, setRescheduleTime] = useState('');
  const [actionToast, setActionToast] = useState<string | null>(null);
  const [busyTaskId, setBusyTaskId] = useState<string | null>(null);
  const [busyWeatherAdjId, setBusyWeatherAdjId] = useState<string | null>(null);
  const [weatherCheckInState, setWeatherCheckInState] = useState<
    Record<
      string,
      {
        outcome: 'done' | 'rescheduled';
        scheduledDate?: string;
        recommendedTime?: string;
        slotLabel?: string;
      }
    >
  >({});

  // Inline Free-Time Window quick editor state
  const [editingWindows, setEditingWindows] = useState(false);
  const [windowDayType, setWindowDayType] = useState<DayType>('weekday');
  const [draftSchedule, setDraftSchedule] = useState<UserSchedule | null>(schedule);
  const [savingWindows, setSavingWindows] = useState(false);

  useEffect(() => {
    setDraftSchedule(schedule);
  }, [schedule]);

  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), 30_000);
    return () => clearInterval(id);
  }, []);

  useEffect(() => {
    if (!actionToast) return;
    const tId = setTimeout(() => setActionToast(null), 3200);
    return () => clearTimeout(tId);
  }, [actionToast]);

  const tz = schedule?.timezone;
  const today = formatLocalDate(now, tz);
  const currentTimeStr = formatTime12h(formatTimeInTimezone(now, tz), language);
  const slotsToday = schedule ? getAvailableSlotsForDate(schedule, today) : [];
  const snoozePresets = useMemo(
    () => computeSnoozePresets({ schedule, now, language }),
    [schedule, now, language],
  );

  const attentionPlants = tasks.filter(
    (task) =>
      task.status !== 'completed' &&
      task.status !== 'skipped' &&
      (task.needsExternalHelp || task.priority === 'urgent' || task.scheduledDate < today),
  );

  const todaysPendingCount = tasks.filter(
    (task) => task.scheduledDate <= today && task.status !== 'completed' && task.status !== 'skipped',
  ).length;
  const todaysCompletedCount = tasks.filter(
    (task) => task.scheduledDate === today && task.status === 'completed',
  ).length;
  const todayForecast = weatherCache?.daily?.find((d) => d.date === today);

  const filteredTasks = useMemo(() => {
    return tasks.filter((task) => {
      if (filterTab === 'completed') return task.status === 'completed';
      if (filterTab === 'adjusted') {
        return Boolean(task.weatherAdjusted || (task.status === 'skipped' && task.adjustmentReason));
      }
      if (filterTab === 'overdue') {
        return (
          (task.status === 'overdue' || task.scheduledDate < today) &&
          task.status !== 'completed' &&
          task.status !== 'skipped'
        );
      }
      if (filterTab === 'upcoming') {
        return task.scheduledDate > today && task.status !== 'completed' && task.status !== 'skipped';
      }
      return task.scheduledDate <= today && task.status !== 'completed' && task.status !== 'skipped';
    });
  }, [tasks, filterTab, today]);

  const groupedSections = useMemo(() => {
    if (filterTab !== 'pending') {
      return [{ groupTitle: null as string | null, items: filteredTasks }];
    }
    const map = new Map<string, CareTask[]>();
    for (const item of filteredTasks) {
      const room = item.roomLocation || (isHi ? 'सामान्य देखभाल स्थान' : 'Home Spot');
      const key = `${room} · ${formatTime12h(item.recommendedTime, language)}`;
      const list = map.get(key) || [];
      list.push(item);
      map.set(key, list);
    }
    return Array.from(map.entries()).map(([groupTitle, items]) => ({ groupTitle, items }));
  }, [filteredTasks, filterTab, isHi, language]);

  const openReschedule = (task: CareTask) => {
    setSnoozeMenuTaskId(null);
    setEditingTaskId(task.id);
    setRescheduleDate(task.scheduledDate);
    setRescheduleTime(task.recommendedTime);
  };

  const handleDone = async (task: CareTask) => {
    setBusyTaskId(task.id);
    setSnoozeMenuTaskId(null);
    const label = getDisplayCommonName(task.plantName, undefined, language);
    try {
      await onCompleteTask(task);
      setActionToast(
        isHi
          ? `${label} को पानी दिया गया।`
          : `Watered ${label} (${formatDateTime12h(new Date(), language)}).`,
      );
    } finally {
      setBusyTaskId(null);
    }
  };

  const handleSnoozePreset = async (
    task: CareTask,
    preset: { scheduledDate: string; recommendedTime: string; labelEn: string; labelHi: string },
  ) => {
    setBusyTaskId(task.id);
    setSnoozeMenuTaskId(null);
    const label = getDisplayCommonName(task.plantName, undefined, language);
    const presetLabel = isHi ? preset.labelHi : preset.labelEn;
    try {
      await onRescheduleTask(task, preset.scheduledDate, preset.recommendedTime, true, presetLabel);
      setActionToast(
        isHi
          ? `${label} को "${presetLabel}" पर टाला गया।`
          : `Snoozed ${label}: ${presetLabel}.`,
      );
    } finally {
      setBusyTaskId(null);
    }
  };

  const handleKeepOriginal = async (task: CareTask) => {
    if (!onKeepOriginalSchedule) return;
    setBusyTaskId(task.id);
    const label = getDisplayCommonName(task.plantName, undefined, language);
    try {
      await onKeepOriginalSchedule(task);
      setActionToast(
        isHi
          ? `${label} के लिए मूल समय रखा गया।`
          : `Kept original watering date for ${label}.`,
      );
    } finally {
      setBusyTaskId(null);
    }
  };

  const handleSkip = async (task: CareTask) => {
    setBusyTaskId(task.id);
    setSnoozeMenuTaskId(null);
    const label = getDisplayCommonName(task.plantName, undefined, language);
    try {
      await onSkipTask(task);
      setActionToast(isHi ? `${label} के लिए यह बार छोड़ा गया।` : `Skipped ${label} for this cycle.`);
    } finally {
      setBusyTaskId(null);
    }
  };

  const visibleWeatherAdjustments = useMemo(() => {
    return weatherAdjustments.filter((adj) => {
      if (weatherCheckInState[adj.id]) return true;
      const matched = tasks.find(
        (tk) => tk.plantId === adj.plantId && tk.taskType === adj.taskType,
      );
      return matched ? matched.status !== 'completed' : true;
    });
  }, [weatherAdjustments, weatherCheckInState, tasks]);

  const handleWeatherAdjDone = async (adj: WeatherAdjustmentRecord) => {
    if (busyWeatherAdjId) return;
    setBusyWeatherAdjId(adj.id);
    const task = resolveWeatherAdjustmentTask({ adjustment: adj, tasks, plants });
    const label = getDisplayCommonName(adj.plantName, undefined, language);
    try {
      await onCompleteTask(task);
      setWeatherCheckInState((prev) => ({
        ...prev,
        [adj.id]: { outcome: 'done' },
      }));
      setActionToast(
        isHi
          ? `${label} की देखभाल पूर्ण दर्ज की गई और इतिहास में सहेजी गई।`
          : `Marked ${label} done and logged it in care history.`,
      );
    } finally {
      setBusyWeatherAdjId(null);
    }
  };

  const handleWeatherAdjReschedule = async (adj: WeatherAdjustmentRecord) => {
    if (busyWeatherAdjId) return;
    setBusyWeatherAdjId(adj.id);
    const task = resolveWeatherAdjustmentTask({ adjustment: adj, tasks, plants });
    const label = getDisplayCommonName(adj.plantName, undefined, language);
    const currentTimeHHMM = formatTimeInTimezone(now, tz);
    const nextSlot = findNextSuitableFreeSlotIn14Days({
      schedule,
      today,
      currentDate: task.scheduledDate || adj.adjustedDate,
      currentTime: task.recommendedTime,
      currentTimeHHMM,
      taskType: task.taskType,
    });
    const formattedNewTime = formatTime12h(nextSlot.recommendedTime, language);
    try {
      await onRescheduleTask(
        task,
        nextSlot.scheduledDate,
        nextSlot.recommendedTime,
        false,
        nextSlot.slotLabel,
      );
      setWeatherCheckInState((prev) => ({
        ...prev,
        [adj.id]: {
          outcome: 'rescheduled',
          scheduledDate: nextSlot.scheduledDate,
          recommendedTime: nextSlot.recommendedTime,
          slotLabel: nextSlot.slotLabel,
        },
      }));
      setActionToast(
        isHi
          ? `${label} को अगले खाली समय (${nextSlot.scheduledDate} · ${formattedNewTime}) पर पुनर्निर्धारित किया गया।`
          : `Rescheduled ${label} to ${nextSlot.scheduledDate} at ${formattedNewTime}.`,
      );
    } finally {
      setBusyWeatherAdjId(null);
    }
  };

  const handleUpdateFreeBlock = (blockId: string, patch: Partial<TimeBlock>) => {
    setDraftSchedule((prev) => {
      if (!prev) return prev;
      const routine = prev[windowDayType];
      return {
        ...prev,
        [windowDayType]: {
          ...routine,
          freePeriods: routine.freePeriods.map((b) => (b.id === blockId ? { ...b, ...patch } : b)),
        },
      };
    });
  };

  const handleUpdatePreferredWindow = (field: 'preferredCareStart' | 'preferredCareEnd', val: string) => {
    setDraftSchedule((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        [windowDayType]: {
          ...prev[windowDayType],
          [field]: val,
        },
      };
    });
  };

  const handleSaveFreeWindows = async () => {
    if (!draftSchedule || !onSaveRoutine) return;
    setSavingWindows(true);
    try {
      await onSaveRoutine(draftSchedule);
      setEditingWindows(false);
      setActionToast(
        isHi
          ? 'आपके खाली समय स्लॉट सहेजे गए — रिमाइंडर इन्हीं समय में सेट होंगे।'
          : 'Free-time windows saved — reminders now fit your preferred slots.',
      );
    } finally {
      setSavingWindows(false);
    }
  };

  const progressTotal = todaysPendingCount + todaysCompletedCount;
  const progressPct = progressTotal > 0 ? Math.round((todaysCompletedCount / progressTotal) * 100) : 100;
  const activeDraftRoutine = draftSchedule?.[windowDayType];

  return (
    <div className="space-y-3.5 sm:space-y-6">
      {/* Header with Date, Live 12h Time, Progress & 14-Day Re-Plan Control */}
      <div className="flex flex-wrap items-end justify-between gap-2.5 sm:gap-4">
        <div className="space-y-1">
          <h1 className="font-display text-2xl sm:text-3xl font-semibold text-[#1D2923] dark:text-[#F3EFE6]">
            {isHi ? `आज · ${t('planner.pageTitle')}` : `Today · ${t('planner.pageTitle')}`}
          </h1>
          <p className="text-xs text-[#526057] dark:text-[#B9C5BD]">
            {t('planner.soilCheckReminder')}
            {schedule?.lastReplannedAt ? (
              <>
                {' '}· {isHi ? '14-दिन योजना अपडेट' : '14-day smart plan synced'}{' '}
                <span className="font-mono-tabular">
                  {formatDateTime12h(schedule.lastReplannedAt, language)}
                </span>
              </>
            ) : null}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {onOpenCalendar && (
            <button
              type="button"
              onClick={onOpenCalendar}
              className="inline-flex items-center gap-1.5 rounded-xl border border-[#E4DDD0] dark:border-[#2A3830] bg-white dark:bg-[#1A231E] px-3.5 py-2 text-xs font-semibold text-[#1D2923] dark:text-[#F3EFE6] hover:bg-[#FAF8F3] dark:hover:bg-[#223028] min-h-[44px]"
            >
              <CalendarIcon className="w-3.5 h-3.5" />
              <span>{t('nav.calendar')}</span>
            </button>
          )}

          {onReplan14Days && (
            <button
              type="button"
              disabled={replanBusy}
              onClick={() => void onReplan14Days()}
              className="inline-flex items-center gap-1.5 rounded-xl bg-[#1F4E3D] px-4 py-2 text-xs font-semibold text-[#FAF8F3] hover:bg-[#173B2E] disabled:opacity-60 min-h-[44px]"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${replanBusy ? 'animate-spin' : ''}`} />
              <span>
                {replanBusy
                  ? isHi
                    ? 'योजना अपडेट हो रही है...'
                    : 'Re-planning 14 days...'
                  : isHi
                  ? '14 दिन स्मार्ट योजना अपडेट करें'
                  : 'Re-plan Next 14 Days'}
              </span>
            </button>
          )}

          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-[#526057] dark:text-[#B9C5BD] bg-white dark:bg-[#1A231E] border border-[#E4DDD0] dark:border-[#2A3830] rounded-xl px-3.5 py-2.5 min-h-[44px]">
            <span>
              <strong className="font-mono-tabular text-[#1D2923] dark:text-[#F3EFE6]">{today}</strong>
            </span>
            <span aria-hidden="true">·</span>
            <span>
              <strong className="font-mono-tabular text-[#1D2923] dark:text-[#F3EFE6]">{currentTimeStr}</strong>
            </span>
            {todayForecast && (
              <>
                <span aria-hidden="true">·</span>
                <span className="font-mono-tabular text-[#1F4E3D] dark:text-[#9BB39E]">
                  {Math.round(todayForecast.tempMaxC)}°C · {Math.round(todayForecast.precipitationChance)}%{' '}
                  {isHi ? 'बारिश' : 'rain'}
                </span>
              </>
            )}
          </div>
        </div>
      </div>

      {/* Daily Progress Strip */}
      {progressTotal > 0 && (
        <div className="rounded-2xl border border-[#E4DDD0] dark:border-[#2A3830] bg-white dark:bg-[#1A231E] p-3.5 sm:p-4 space-y-2">
          <div className="flex items-center justify-between text-xs">
            <span className="font-semibold text-[#1D2923] dark:text-[#F3EFE6]">
              {isHi ? 'आज की देखभाल प्रगति' : "Today's Completion Progress"}
            </span>
            <span className="font-mono-tabular font-semibold text-[#1F4E3D] dark:text-[#9BB39E]">
              {todaysCompletedCount} / {progressTotal} ({progressPct}%)
            </span>
          </div>
          <div className="h-2 rounded-lg bg-[#EBF0EA] dark:bg-[#223028] overflow-hidden">
            <motion.div
              className="h-full bg-[#1F4E3D] dark:bg-[#9BB39E]"
              initial={prefersReducedMotion ? false : { width: 0 }}
              animate={{ width: `${progressPct}%` }}
              transition={prefersReducedMotion ? { duration: 0 } : { type: 'spring', stiffness: 180, damping: 24 }}
            />
          </div>
        </div>
      )}

      {/* Action / Schedule Feedback Banners */}
      <AnimatePresence>
        {(actionToast || scheduleBanner) && (
          <motion.div
            initial={prefersReducedMotion ? { opacity: 1 } : { opacity: 0, y: -8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={prefersReducedMotion ? { opacity: 0 } : { opacity: 0, y: -8 }}
            transition={{ duration: 0.2 }}
            className="rounded-2xl border border-[#1F4E3D]/30 bg-[#EBF0EA] dark:bg-[#223028] p-3.5 sm:p-4 flex items-center justify-between gap-2.5 sm:gap-3"
          >
            <div className="flex items-center gap-2 text-xs font-medium text-[#1F4E3D] dark:text-[#D9E5DC]">
              <Sparkles className="w-4 h-4 shrink-0" />
              <span>{actionToast || scheduleBanner}</span>
            </div>
            <button
              type="button"
              onClick={() => {
                setActionToast(null);
                onDismissBanner();
              }}
              className="text-xs underline shrink-0 min-h-[36px] px-2"
            >
              {t('common.close')}
            </button>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Free-Time Slots (with Inline Quick Editor), Weather Auto-Adjustments, Attention Needed */}
      <div className="grid md:grid-cols-3 gap-3 sm:gap-4">
        <section className="rounded-2xl border border-[#E4DDD0] dark:border-[#2A3830] bg-white dark:bg-[#1A231E] p-3.5 sm:p-5 space-y-2.5 sm:space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-sm font-semibold text-[#1D2923] dark:text-[#F3EFE6] flex items-center gap-2">
              <Clock className="w-4 h-4 text-[#1F4E3D] dark:text-[#9BB39E]" />
              <span>{t('planner.availableSlots')}</span>
            </h2>
            {onSaveRoutine && draftSchedule && (
              <button
                type="button"
                onClick={() => setEditingWindows((v) => !v)}
                className="inline-flex items-center gap-1 rounded-lg border border-[#E4DDD0] dark:border-[#2A3830] px-3 py-1.5 text-[11px] font-semibold text-[#1F4E3D] dark:text-[#9BB39E] hover:bg-[#FAF8F3] dark:hover:bg-[#223028] min-h-[44px]"
              >
                <Edit3 className="w-3 h-3" />
                <span>{editingWindows ? t('common.cancel') : isHi ? 'समय बदलें' : 'Edit windows'}</span>
              </button>
            )}
          </div>

          {!editingWindows ? (
            slotsToday.length === 0 ? (
              <p className="text-xs text-[#526057] dark:text-[#B9C5BD]">{t('planner.noSlotsToday')}</p>
            ) : (
              <div className="space-y-2">
                {slotsToday.map((s, idx) => (
                  <div
                    key={idx}
                    className="flex items-center justify-between text-xs py-1.5 border-b border-[#E4DDD0]/60 dark:border-[#2A3830]/60 last:border-none"
                  >
                    <span className="font-medium text-[#1D2923] dark:text-[#F3EFE6]">
                      {s.label} {s.isPreferredCare ? '★' : ''}
                    </span>
                    <span className="font-mono-tabular text-[#1F4E3D] dark:text-[#9BB39E]">
                      {formatTimeRange12h(s.startTime, s.endTime, language)}
                    </span>
                  </div>
                ))}
              </div>
            )
          ) : (
            activeDraftRoutine && (
              <div className="space-y-3 pt-1">
                <div className="flex gap-1 rounded-xl bg-[#F3EFE6] dark:bg-[#111714] p-1">
                  {(['weekday', 'weekend'] as const).map((dt) => (
                    <button
                      key={dt}
                      type="button"
                      onClick={() => setWindowDayType(dt)}
                      className={`flex-1 rounded-lg py-1.5 text-xs font-semibold min-h-[44px] ${
                        windowDayType === dt
                          ? 'bg-white dark:bg-[#223028] text-[#1D2923] dark:text-[#F3EFE6] shadow-xs'
                          : 'text-[#526057] dark:text-[#B9C5BD]'
                      }`}
                    >
                      {dt === 'weekday' ? (isHi ? 'कार्यदिवस' : 'Weekdays') : isHi ? 'सप्ताहांत' : 'Weekends'}
                    </button>
                  ))}
                </div>

                <div className="space-y-2 rounded-xl bg-[#FAF8F3] dark:bg-[#111714] p-3">
                  <p className="text-[11px] font-semibold text-[#1F4E3D] dark:text-[#9BB39E]">
                    {isHi ? 'पसंदीदा देखभाल समय ★' : 'Preferred care window ★'} (
                    {formatTimeRange12h(
                      activeDraftRoutine.preferredCareStart,
                      activeDraftRoutine.preferredCareEnd,
                      language,
                    )}
                    )
                  </p>
                  <div className="grid grid-cols-2 gap-2">
                    <input
                      type="time"
                      value={activeDraftRoutine.preferredCareStart}
                      onChange={(e) => handleUpdatePreferredWindow('preferredCareStart', e.target.value)}
                      className="min-w-0 w-full rounded-lg border border-[#E4DDD0] dark:border-[#2A3830] bg-white dark:bg-[#1A231E] px-2 py-1.5 text-xs font-mono-tabular min-h-[44px]"
                    />
                    <input
                      type="time"
                      value={activeDraftRoutine.preferredCareEnd}
                      onChange={(e) => handleUpdatePreferredWindow('preferredCareEnd', e.target.value)}
                      className="min-w-0 w-full rounded-lg border border-[#E4DDD0] dark:border-[#2A3830] bg-white dark:bg-[#1A231E] px-2 py-1.5 text-xs font-mono-tabular min-h-[44px]"
                    />
                  </div>
                </div>

                {activeDraftRoutine.freePeriods.slice(0, 2).map((blk) => (
                  <div key={blk.id} className="space-y-1.5 rounded-xl bg-[#FAF8F3] dark:bg-[#111714] p-3">
                    <p className="text-[11px] font-medium text-[#1D2923] dark:text-[#F3EFE6]">
                      {blk.label} ({formatTimeRange12h(blk.startTime, blk.endTime, language)})
                    </p>
                    <div className="grid grid-cols-2 gap-2">
                      <input
                        type="time"
                        value={blk.startTime}
                        onChange={(e) => handleUpdateFreeBlock(blk.id, { startTime: e.target.value })}
                        className="min-w-0 w-full rounded-lg border border-[#E4DDD0] dark:border-[#2A3830] bg-white dark:bg-[#1A231E] px-2 py-1.5 text-xs font-mono-tabular min-h-[44px]"
                      />
                      <input
                        type="time"
                        value={blk.endTime}
                        onChange={(e) => handleUpdateFreeBlock(blk.id, { endTime: e.target.value })}
                        className="min-w-0 w-full rounded-lg border border-[#E4DDD0] dark:border-[#2A3830] bg-white dark:bg-[#1A231E] px-2 py-1.5 text-xs font-mono-tabular min-h-[44px]"
                      />
                    </div>
                  </div>
                ))}

                <button
                  type="button"
                  disabled={savingWindows}
                  onClick={() => void handleSaveFreeWindows()}
                  className="w-full inline-flex items-center justify-center gap-1.5 rounded-xl bg-[#1F4E3D] px-3 py-2 text-xs font-semibold text-[#FAF8F3] hover:bg-[#173B2E] min-h-[44px]"
                >
                  <Check className="w-3.5 h-3.5" />
                  <span>{savingWindows ? t('common.loading') : isHi ? 'समय स्लॉट सहेजें' : 'Save Windows'}</span>
                </button>
              </div>
            )
          )}
        </section>

        <section
          data-testid="weather-auto-adjustments-section"
          className="rounded-2xl border border-[#E4DDD0] dark:border-[#2A3830] bg-white dark:bg-[#1A231E] p-3.5 sm:p-5 space-y-2.5 sm:space-y-3"
        >
          <h2 className="text-sm font-semibold text-[#1D2923] dark:text-[#F3EFE6] flex items-center gap-2">
            <CloudRain className="w-4 h-4 text-[#1F4E3D] dark:text-[#9BB39E]" />
            <span>{isHi ? 'मौसम के अनुसार स्मार्ट बदलाव' : 'Weather Auto-Adjustments'}</span>
          </h2>
          {visibleWeatherAdjustments.length === 0 ? (
            <p className="text-xs text-[#526057] dark:text-[#B9C5BD]">
              {isHi
                ? 'अभी किसी पौधे के समय में मौसम के कारण बदलाव नहीं हुआ है।'
                : 'No weather-triggered watering shifts right now.'}
            </p>
          ) : (
            <div className="space-y-2.5">
              {visibleWeatherAdjustments.slice(0, 4).map((adj) => {
                const displayPlantName = getDisplayCommonName(adj.plantName, undefined, language);
                const localizedReason = getLocalizedAdjustmentReason(adj, language);
                const confirmation = weatherCheckInState[adj.id];
                const isBusy = busyWeatherAdjId === adj.id;
                return (
                  <div
                    key={adj.id}
                    data-testid={`weather-adj-item-${adj.id}`}
                    className="rounded-xl border border-[#E4DDD0]/80 dark:border-[#2A3830] bg-[#FAF8F3]/75 dark:bg-[#111714]/70 p-2.5 space-y-2 text-xs"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-0.5">
                      <span className="font-semibold text-[#1D2923] dark:text-[#F3EFE6] min-w-0">
                        {displayPlantName}
                      </span>
                      <span className="font-mono-tabular text-[11px] text-[#1F4E3D] dark:text-[#9BB39E]">
                        {confirmation?.outcome === 'rescheduled' && confirmation.scheduledDate
                          ? `${confirmation.scheduledDate} · ${formatTime12h(confirmation.recommendedTime || '08:00', language)}`
                          : adj.adjustedDate}
                      </span>
                    </div>
                    <p className="text-[11px] text-[#526057] dark:text-[#B9C5BD] leading-snug">
                      {localizedReason}
                    </p>

                    {confirmation ? (
                      <div
                        role="status"
                        data-testid={`weather-adj-confirmation-${adj.id}`}
                        className={`rounded-lg px-2.5 py-2 text-[11px] font-medium flex items-start gap-1.5 ${
                          confirmation.outcome === 'done'
                            ? 'bg-[#E4EAD9] dark:bg-[#1E3326] text-[#123524] dark:text-[#CFE5D4]'
                            : 'bg-[#E6F1F5] dark:bg-[#192A33] text-[#1E4B63] dark:text-[#A9D6EC]'
                        }`}
                      >
                        {confirmation.outcome === 'done' ? (
                          <Check className="w-3.5 h-3.5 shrink-0 mt-0.5" aria-hidden="true" />
                        ) : (
                          <CalendarIcon className="w-3.5 h-3.5 shrink-0 mt-0.5" aria-hidden="true" />
                        )}
                        <span>
                          {confirmation.outcome === 'done'
                            ? isHi
                              ? 'पूर्ण दर्ज किया गया और देखभाल इतिहास में सहेजा गया।'
                              : 'Marked completed and logged in care history.'
                            : isHi
                            ? `अगले खाली समय में पुनर्निर्धारित: ${confirmation.scheduledDate} · ${formatTime12h(confirmation.recommendedTime || '08:00', language)}${confirmation.slotLabel ? ` (${confirmation.slotLabel})` : ''}`
                            : `Rescheduled to next free slot: ${confirmation.scheduledDate} at ${formatTime12h(confirmation.recommendedTime || '08:00', language)}${confirmation.slotLabel ? ` (${confirmation.slotLabel})` : ''}`}
                        </span>
                      </div>
                    ) : (
                      <div className="pt-1 border-t border-[#E4DDD0]/70 dark:border-[#2A3830]/70 space-y-1.5">
                        <p className="text-[11px] font-semibold text-[#123524] dark:text-[#CFE1D2]">
                          {isHi ? 'क्या आपने यह पूरा किया?' : 'Did you do this?'}
                        </p>
                        <div className="flex flex-wrap items-center gap-1.5">
                          <button
                            type="button"
                            disabled={isBusy}
                            data-testid={`weather-adj-done-${adj.id}`}
                            onClick={() => void handleWeatherAdjDone(adj)}
                            className="flex-1 min-w-[116px] inline-flex items-center justify-center gap-1.5 rounded-lg bg-[#123524] px-2.5 py-2 text-[11px] font-semibold text-[#F7F3E8] hover:bg-[#1B4A33] disabled:opacity-55 min-h-[44px] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#123524]"
                          >
                            <Check className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                            <span>{isHi ? 'हाँ, पूरा किया' : 'Yes, done'}</span>
                          </button>
                          <button
                            type="button"
                            disabled={isBusy}
                            data-testid={`weather-adj-reschedule-${adj.id}`}
                            onClick={() => void handleWeatherAdjReschedule(adj)}
                            className="flex-1 min-w-[144px] inline-flex items-center justify-center gap-1.5 rounded-lg border border-[#123524]/30 dark:border-[#9BB39E]/35 bg-white dark:bg-[#1A231E] px-2.5 py-2 text-[11px] font-semibold text-[#123524] dark:text-[#D9E5DC] hover:bg-[#EBF0EA] dark:hover:bg-[#223028] disabled:opacity-55 min-h-[44px] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#123524]"
                          >
                            <Clock className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                            <span>{isHi ? 'अभी नहीं — पुनर्निर्धारित करें' : 'Not yet — reschedule'}</span>
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </section>

        <section className="rounded-2xl border border-[#E4DDD0] dark:border-[#2A3830] bg-white dark:bg-[#1A231E] p-3.5 sm:p-5 space-y-2.5 sm:space-y-3">
          <h2 className="text-sm font-semibold text-[#1D2923] dark:text-[#F3EFE6] flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 text-[#C26A4A]" />
            <span>{t('planner.needsAttention')}</span>
          </h2>
          {attentionPlants.length === 0 ? (
            <p className="text-xs text-[#526057] dark:text-[#B9C5BD]">
              {isHi
                ? 'सभी पौधे आपके खाली समय के भीतर समय पर हैं।'
                : 'All plants are on track within your free-time schedule.'}
            </p>
          ) : (
            <div className="space-y-2">
              {attentionPlants.slice(0, 4).map((ap) => (
                <div
                  key={ap.id}
                  className="text-xs py-1.5 border-b border-[#E4DDD0]/60 dark:border-[#2A3830]/60 last:border-none"
                >
                  <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-0.5">
                    <span className="font-semibold text-[#1D2923] dark:text-[#F3EFE6] min-w-0">
                      {getDisplayCommonName(ap.plantName, undefined, language)} · {t(`taskTypes.${ap.taskType}`)}
                    </span>
                    <span className="font-mono-tabular text-[#C26A4A]">
                      {ap.scheduledDate} · {formatTime12h(ap.recommendedTime, language)}
                    </span>
                  </div>
                  {ap.needsExternalHelp && (
                    <p className="text-[11px] text-[#C26A4A] mt-0.5">{t('planner.externalHelpBanner')}</p>
                  )}
                </div>
              ))}
            </div>
          )}
        </section>
      </div>

      {/* Filter Tabs */}
      <div
        role="tablist"
        aria-label={isHi ? 'कार्य फ़िल्टर टैब' : 'Schedule filter tabs'}
        className="flex flex-nowrap lg:flex-wrap items-center gap-1.5 sm:gap-2 p-1.5 rounded-xl bg-[#F3EFE6] dark:bg-[#1A231E] border border-[#E4DDD0] dark:border-[#2A3830] w-full lg:w-fit overflow-x-auto snap-x snap-mandatory scroll-px-1.5 no-scrollbar"
      >
        {(['pending', 'upcoming', 'overdue', 'adjusted', 'completed'] as const).map((tab) => (
          <button
            key={tab}
            type="button"
            role="tab"
            aria-selected={filterTab === tab}
            onClick={() => setFilterTab(tab)}
            className={`snap-start shrink-0 rounded-lg px-3.5 py-2 text-xs font-semibold transition-colors whitespace-nowrap min-h-[44px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#123524] ${
              filterTab === tab
                ? 'bg-white dark:bg-[#223028] text-[#1D2923] dark:text-[#F3EFE6] shadow-xs ring-1 ring-[#123524]/15 dark:ring-[#9BB39E]/25'
                : 'text-[#526057] dark:text-[#B9C5BD]'
            }`}
          >
            {tab === 'pending'
              ? `${isHi ? 'आज' : 'Today'} (${todaysPendingCount})`
              : tab === 'upcoming'
              ? t('planner.upcomingTasks')
              : tab === 'overdue'
              ? t('planner.overdueTasks')
              : tab === 'adjusted'
              ? isHi
                ? 'मौसम समायोजित'
                : 'Weather Adjusted'
              : t('planner.completedTasks')}
          </button>
        ))}
      </div>

      {/* Animated Task Cards Grouped by Room Session */}
      {filteredTasks.length === 0 ? (
        <div className="rounded-2xl border border-[#E4DDD0] dark:border-[#2A3830] bg-white dark:bg-[#1A231E] p-10 text-center">
          <p className="text-sm text-[#526057] dark:text-[#B9C5BD]">{t('planner.emptyQueue')}</p>
        </div>
      ) : (
        <div className="space-y-6">
          {groupedSections.map((group) => (
            <div key={group.groupTitle || 'flat'} className="space-y-3">
              {group.groupTitle && (
                <div className="flex items-center gap-2 text-xs font-semibold text-[#1F4E3D] dark:text-[#9BB39E] px-1">
                  <Home className="w-3.5 h-3.5 shrink-0" />
                  <span>
                    {isHi ? 'सत्र:' : 'Session:'} {group.groupTitle}
                  </span>
                  <span className="text-[#526057] dark:text-[#B9C5BD] font-mono-tabular">
                    ({group.items.length} {isHi ? 'पौधे' : group.items.length === 1 ? 'plant' : 'plants'})
                  </span>
                </div>
              )}

              <AnimatePresence mode="popLayout">
                {group.items.map((task) => {
                  const isBusy = busyTaskId === task.id;
                  const matchedPlant = plants.find((p) => p.id === task.plantId);
                  const plantDisplay = getDisplayCommonName(
                    matchedPlant?.localizedCommonName || matchedPlant?.commonName || task.plantName,
                    matchedPlant?.scientificName,
                    language,
                  );
                  const rawPhoto = task.plantPhoto || matchedPlant?.photoDataUrl;
                  const isUserUpload = isUserOwnedPhotoRef(rawPhoto);
                  const localizedWeatherMsg = getLocalizedAdjustmentReason(task, language);
                  const canKeepOriginal =
                    Boolean(task.weatherAdjusted) &&
                    !task.weatherOverrideKept &&
                    Boolean(onKeepOriginalSchedule);
                  const snoozeOpen = snoozeMenuTaskId === task.id;

                  return (
                    <motion.article
                      layout={!prefersReducedMotion}
                      key={task.id}
                      initial={prefersReducedMotion ? { opacity: 1 } : { opacity: 0, y: 10, scale: 0.985 }}
                      animate={{ opacity: isBusy ? 0.65 : 1, y: 0, scale: 1 }}
                      exit={
                        prefersReducedMotion
                          ? { opacity: 0 }
                          : { opacity: 0, x: 28, scale: 0.96, transition: { duration: 0.22 } }
                      }
                      transition={
                        prefersReducedMotion
                          ? { duration: 0 }
                          : { type: 'spring', stiffness: 320, damping: 26 }
                      }
                      className="rounded-2xl border border-[#E4DDD0] dark:border-[#2A3830] bg-white dark:bg-[#1A231E] p-3.5 sm:p-5 flex flex-col gap-3 sm:gap-4"
                    >
                      <div className="flex flex-col md:flex-row gap-3 sm:gap-4 justify-between">
                        <div className="flex gap-3 sm:gap-4 min-w-0">
                          <button
                            type="button"
                            onClick={() => onViewPlant(task.plantId)}
                            aria-label={plantDisplay}
                            className="w-16 h-16 sm:w-20 sm:h-20 rounded-xl overflow-hidden shrink-0 border border-[#E4DDD0] dark:border-[#2A3830] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1F4E3D]"
                          >
                            <PlantImage
                              commonName={plantDisplay}
                              scientificName={matchedPlant?.scientificName}
                              userPhotoUrl={isUserUpload ? rawPhoto : undefined}
                              catalogImageUrl={!isUserUpload ? rawPhoto : undefined}
                              category={matchedPlant?.plantCategory}
                              alt={plantDisplay}
                              aspectClassName="aspect-square"
                              className="w-full h-full"
                              onResolvedImage={(res) =>
                                onCachePlantImage?.(task.plantId, res.imageUrl, res)
                              }
                            />
                          </button>

                          <div className="space-y-1.5 min-w-0">
                            <div className="flex flex-wrap items-center gap-2 text-xs text-[#526057] dark:text-[#B9C5BD]">
                              <span className="font-semibold text-base text-[#1D2923] dark:text-[#F3EFE6]">
                                {plantDisplay}
                              </span>
                              <span aria-hidden="true">·</span>
                              <span className="font-medium text-[#1F4E3D] dark:text-[#9BB39E]">
                                {t(`taskTypes.${task.taskType}`)}
                              </span>
                              <span aria-hidden="true">·</span>
                              <span className="font-mono-tabular font-semibold text-[#1D2923] dark:text-[#F3EFE6]">
                                {task.scheduledDate} · {formatTime12h(task.recommendedTime, language)}
                              </span>
                              {task.roomLocation && (
                                <>
                                  <span aria-hidden="true">·</span>
                                  <span>{task.roomLocation}</span>
                                </>
                              )}
                              <span aria-hidden="true">·</span>
                              <span className="font-mono-tabular">
                                {task.estimatedMinutes} {t('planner.minutes')}
                              </span>
                            </div>

                            <p className="text-xs sm:text-sm text-[#526057] dark:text-[#B9C5BD] leading-relaxed">
                              {task.instructions}
                            </p>

                            {task.lastWateredAt && (
                              <p className="text-[11px] font-mono-tabular text-[#526057] dark:text-[#9BB39E]">
                                {isHi ? 'पिछली बार पानी:' : 'Last watered:'}{' '}
                                {task.lastWateredAt.slice(0, 10)} · {formatDateTime12h(task.lastWateredAt, language)}
                              </p>
                            )}

                            {(localizedWeatherMsg || task.rescheduleReason || task.weatherOverrideKept) && (
                              <p className="text-xs font-medium text-[#1F4E3D] dark:text-[#9BB39E]">
                                {task.weatherOverrideKept
                                  ? isHi
                                    ? 'आपकी पसंद से मूल समय रखा गया।'
                                    : 'Original schedule kept by your choice.'
                                  : localizedWeatherMsg || task.rescheduleReason}
                              </p>
                            )}

                            <p className="text-xs text-[#6B7A71] dark:text-[#9BB39E]">
                              {t(`priority.${task.priority}`)} · {t(`status.${task.status}`)}
                              {task.snoozeLabel ? ` · ${task.snoozeLabel}` : ''}
                            </p>

                            {task.needsExternalHelp && (
                              <p className="text-xs font-medium text-[#C26A4A]">
                                {t('planner.externalHelpBanner')}
                              </p>
                            )}
                          </div>
                        </div>

                        {/* Mobile-friendly Action Buttons (>= 44px height touch targets) */}
                        <div className="flex flex-wrap md:flex-col items-start md:items-end justify-center gap-2.5 sm:gap-2 shrink-0">
                          {task.status !== 'completed' && (
                            <div className="flex flex-wrap gap-2.5 sm:gap-2">
                              <motion.button
                                type="button"
                                data-sound="none"
                                disabled={isBusy}
                                whileTap={prefersReducedMotion ? undefined : { scale: 0.96 }}
                                onClick={() => void handleDone(task)}
                                className="inline-flex items-center gap-1.5 rounded-xl bg-[#1F4E3D] px-3.5 py-2 text-xs font-semibold text-[#FAF8F3] hover:bg-[#173B2E] min-h-[44px]"
                              >
                                <Droplets className="w-3.5 h-3.5" />
                                <span>{isHi ? 'अभी पानी दें' : 'Water Now'}</span>
                              </motion.button>

                              <motion.button
                                type="button"
                                disabled={isBusy}
                                whileTap={prefersReducedMotion ? undefined : { scale: 0.96 }}
                                onClick={() => setSnoozeMenuTaskId(snoozeOpen ? null : task.id)}
                                className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-medium min-h-[44px] ${
                                  snoozeOpen
                                    ? 'border-[#1F4E3D] bg-[#EBF0EA] dark:bg-[#223028] text-[#1F4E3D] dark:text-[#D9E5DC]'
                                    : 'border-[#E4DDD0] dark:border-[#2A3830] text-[#526057] dark:text-[#B9C5BD]'
                                }`}
                              >
                                <Timer className="w-3.5 h-3.5" />
                                <span>{isHi ? 'बाद में (स्नूज़)' : 'Snooze'}</span>
                              </motion.button>

                              {canKeepOriginal && (
                                <motion.button
                                  type="button"
                                  disabled={isBusy}
                                  whileTap={prefersReducedMotion ? undefined : { scale: 0.96 }}
                                  onClick={() => void handleKeepOriginal(task)}
                                  className="inline-flex items-center gap-1.5 rounded-xl border border-[#1F4E3D]/35 bg-[#FAF8F3] dark:bg-[#141E18] px-3 py-2 text-xs font-semibold text-[#1F4E3D] dark:text-[#9BB39E] min-h-[44px]"
                                >
                                  <RotateCcw className="w-3.5 h-3.5" />
                                  <span>{isHi ? 'मूल समय रखें' : 'Keep Original'}</span>
                                </motion.button>
                              )}

                              {task.status !== 'skipped' && (
                                <motion.button
                                  type="button"
                                  disabled={isBusy}
                                  whileTap={prefersReducedMotion ? undefined : { scale: 0.96 }}
                                  onClick={() => void handleSkip(task)}
                                  className="inline-flex items-center gap-1.5 rounded-xl border border-[#E4DDD0] dark:border-[#2A3830] px-3 py-2 text-xs font-medium text-[#C26A4A] min-h-[44px]"
                                >
                                  <SkipForward className="w-3.5 h-3.5" />
                                  <span>{t('planner.skip')}</span>
                                </motion.button>
                              )}
                            </div>
                          )}

                          <button
                            type="button"
                            onClick={() => onViewPlant(task.plantId)}
                            className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#1F4E3D] dark:text-[#9BB39E] hover:underline py-1 min-h-[38px]"
                          >
                            <Eye className="w-3.5 h-3.5" />
                            <span>{t('planner.viewPlant')}</span>
                          </button>
                        </div>
                      </div>

                      {/* One-Tap Snooze Presets Drawer */}
                      {snoozeOpen && (
                        <div className="pt-2 border-t border-[#E4DDD0]/70 dark:border-[#2A3830]/70 flex flex-wrap items-center gap-2">
                          <span className="text-[11px] font-semibold text-[#526057] dark:text-[#9BB39E] mr-1">
                            {isHi ? 'कब याद दिलाएं:' : 'Remind me:'}
                          </span>
                          {snoozePresets.map((preset) => (
                            <button
                              key={preset.id}
                              type="button"
                              disabled={isBusy}
                              onClick={() => void handleSnoozePreset(task, preset)}
                              className="inline-flex items-center gap-1.5 rounded-xl border border-[#1F4E3D]/30 bg-[#EBF0EA]/70 dark:bg-[#223028] px-3 py-2 text-xs font-semibold text-[#1F4E3D] dark:text-[#D9E5DC] hover:bg-[#DDE6DC] min-h-[44px]"
                            >
                              <Clock className="w-3.5 h-3.5 shrink-0" />
                              <span>{isHi ? preset.labelHi : preset.labelEn}</span>
                            </button>
                          ))}
                          <button
                            type="button"
                            onClick={() => openReschedule(task)}
                            className="inline-flex items-center gap-1.5 rounded-xl border border-[#E4DDD0] dark:border-[#2A3830] px-3 py-2 text-xs font-medium text-[#1D2923] dark:text-[#F3EFE6] min-h-[44px]"
                          >
                            <CalendarIcon className="w-3.5 h-3.5" />
                            <span>{isHi ? 'अपना समय चुनें...' : 'Custom time...'}</span>
                          </button>
                        </div>
                      )}
                    </motion.article>
                  );
                })}
              </AnimatePresence>
            </div>
          ))}
        </div>
      )}

      {/* Inline Reschedule Modal (Bottom Sheet on Mobile) */}
      {editingTaskId && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/50 p-0 sm:p-4 backdrop-blur-sm"
          onClick={(e) => {
            if (e.target === e.currentTarget) setEditingTaskId(null);
          }}
        >
          <div className="w-full sm:max-w-sm rounded-t-3xl sm:rounded-2xl border border-[#E4DDD0] dark:border-[#2A3830] bg-white dark:bg-[#1A231E] p-5 sm:p-6 pb-safe max-h-[90dvh] overflow-y-auto space-y-4">
            <div className="sm:hidden flex justify-center -mt-1 mb-1">
              <span className="h-1 w-10 rounded-full bg-[#CBD5BC] dark:bg-[#2C3E34]" aria-hidden="true" />
            </div>
            <h3 className="font-display text-lg font-semibold text-[#1D2923] dark:text-[#F3EFE6]">
              {t('planner.reschedule')}
            </h3>
            <div className="space-y-3">
              <div>
                <label className="block text-xs text-[#526057] dark:text-[#B9C5BD] mb-1">
                  {isHi ? 'तिथि' : 'Date'}
                </label>
                <input
                  type="date"
                  value={rescheduleDate}
                  onChange={(e) => setRescheduleDate(e.target.value)}
                  className="w-full font-mono-tabular rounded-xl border border-[#E4DDD0] dark:border-[#2A3830] bg-[#FAF8F3] dark:bg-[#111714] px-3 py-2 text-sm min-h-[44px]"
                />
              </div>
              <div>
                <label className="block text-xs text-[#526057] dark:text-[#B9C5BD] mb-1">
                  {isHi ? 'समय' : 'Time'} ({formatTime12h(rescheduleTime, language)})
                </label>
                <input
                  type="time"
                  value={rescheduleTime}
                  onChange={(e) => setRescheduleTime(e.target.value)}
                  className="w-full font-mono-tabular rounded-xl border border-[#E4DDD0] dark:border-[#2A3830] bg-[#FAF8F3] dark:bg-[#111714] px-3 py-2 text-sm min-h-[44px]"
                />
              </div>
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setEditingTaskId(null)}
                className="rounded-xl border border-[#E4DDD0] dark:border-[#2A3830] px-4 py-2 text-xs font-medium min-h-[44px]"
              >
                {t('common.cancel')}
              </button>
              <button
                type="button"
                onClick={async () => {
                  const found = tasks.find((x) => x.id === editingTaskId);
                  if (found && rescheduleDate && rescheduleTime) {
                    await onRescheduleTask(found, rescheduleDate, rescheduleTime, false);
                  }
                  setEditingTaskId(null);
                }}
                className="rounded-xl bg-[#1F4E3D] px-4 py-2 text-xs font-semibold text-[#FAF8F3] min-h-[44px]"
              >
                {t('common.save')}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
