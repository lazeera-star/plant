import React, { useMemo, useRef, useState } from 'react';
import {
  Bug,
  CalendarClock,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  CloudDrizzle,
  Droplets,
  Filter,
  Flower2,
  RefreshCw,
  Scissors,
  Sprout,
  Timer,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { getDisplayCommonName } from '../lib/botanicalPlainLanguage';
import {
  buildMonthGridDates,
  buildUpNextGroups,
  buildWeekGridDates,
  collectCalendarTasksForDisplay,
  formatFullDayTitle,
  formatMonthYearTitle,
  formatShortDateLabel,
  formatShortWeekdayLabel,
  getCalendarTaskCategoryColor,
  getLocalizedWeekdaysShort,
  getYearMonthFromDate,
  mergeCalendarTasksPerPlantPerDay,
  stepYearMonth,
  summarizeCalendarDay,
  type CalendarDotCategory,
  type CalendarTaskFilter,
  type MergedPlantDayGroup,
} from '../lib/calendarUtils';
import { addDays } from '../lib/scheduler';
import { computeSnoozePresets, getLocalizedAdjustmentReason } from '../lib/smartWateringEngine';
import { getLocalTodayYYYYMMDD } from '../lib/supabase';
import { formatTime12h } from '../lib/timeFormat';
import type {
  CareTask,
  Plant,
  SupportedLanguage,
  TaskHistoryEntry,
  UserSchedule,
  WeatherCacheEntry,
} from '../types';
import type { PlantImageCacheMeta } from '../hooks/useSupabasePlantify';
import { PlantImage } from './PlantImage';
import { isUserOwnedPhotoRef } from '../lib/plantPhotoStorage';

interface CalendarViewProps {
  language?: SupportedLanguage;
  tasks: CareTask[];
  plants?: Plant[];
  careLogs?: TaskHistoryEntry[];
  schedule?: UserSchedule | null;
  weatherCache?: WeatherCacheEntry | null;
  replanBusy?: boolean;
  onReplan14Days?: () => Promise<unknown>;
  onCompleteTask: (task: CareTask) => Promise<void>;
  onSnoozeTask?: (
    task: CareTask,
    newDate: string,
    newTime: string,
    snoozed?: boolean,
    snoozeLabel?: string,
  ) => Promise<void>;
  onCachePlantImage?: (plantId: string, imageUrl: string, meta?: PlantImageCacheMeta) => void;
  onViewPlant: (plantId: string) => void;
}

interface CareTypeVisual {
  category: CalendarDotCategory;
  labelEn: string;
  labelHi: string;
  dotBgClass: string;
  iconTextClass: string;
  pillClass: string;
  activeFilterClass: string;
  Icon: React.ComponentType<{ className?: string; 'aria-hidden'?: boolean }>;
}

const CARE_TYPE_VISUALS: Record<CalendarDotCategory, CareTypeVisual> = {
  water: {
    category: 'water',
    labelEn: 'Water',
    labelHi: 'पानी',
    dotBgClass: 'bg-sky-500 dark:bg-sky-400',
    iconTextClass: 'text-sky-600 dark:text-sky-400',
    pillClass:
      'border-sky-300/80 dark:border-sky-700/70 bg-sky-50 dark:bg-sky-950/50 text-sky-800 dark:text-sky-200',
    activeFilterClass:
      'border-sky-600 bg-sky-600 text-white dark:border-sky-400 dark:bg-sky-500 dark:text-slate-950',
    Icon: Droplets,
  },
  fertilize: {
    category: 'fertilize',
    labelEn: 'Fertilize',
    labelHi: 'खाद',
    dotBgClass: 'bg-emerald-600 dark:bg-emerald-400',
    iconTextClass: 'text-emerald-600 dark:text-emerald-400',
    pillClass:
      'border-emerald-300/80 dark:border-emerald-700/70 bg-emerald-50 dark:bg-emerald-950/50 text-emerald-800 dark:text-emerald-200',
    activeFilterClass:
      'border-emerald-600 bg-emerald-600 text-white dark:border-emerald-400 dark:bg-emerald-500 dark:text-slate-950',
    Icon: Sprout,
  },
  prune: {
    category: 'prune',
    labelEn: 'Prune',
    labelHi: 'छंटाई',
    dotBgClass: 'bg-orange-500 dark:bg-orange-400',
    iconTextClass: 'text-orange-600 dark:text-orange-400',
    pillClass:
      'border-orange-300/80 dark:border-orange-700/70 bg-orange-50 dark:bg-orange-950/50 text-orange-800 dark:text-orange-200',
    activeFilterClass:
      'border-orange-600 bg-orange-600 text-white dark:border-orange-400 dark:bg-orange-500 dark:text-slate-950',
    Icon: Scissors,
  },
  mist: {
    category: 'mist',
    labelEn: 'Mist',
    labelHi: 'मिस्टिंग',
    dotBgClass: 'bg-cyan-500 dark:bg-cyan-400',
    iconTextClass: 'text-cyan-600 dark:text-cyan-400',
    pillClass:
      'border-cyan-300/80 dark:border-cyan-700/70 bg-cyan-50 dark:bg-cyan-950/50 text-cyan-800 dark:text-cyan-200',
    activeFilterClass:
      'border-cyan-600 bg-cyan-600 text-white dark:border-cyan-400 dark:bg-cyan-500 dark:text-slate-950',
    Icon: CloudDrizzle,
  },
  repot: {
    category: 'repot',
    labelEn: 'Repot',
    labelHi: 'गमला बदलें',
    dotBgClass: 'bg-amber-700 dark:bg-amber-400',
    iconTextClass: 'text-amber-700 dark:text-amber-400',
    pillClass:
      'border-amber-300/80 dark:border-amber-700/70 bg-amber-50 dark:bg-amber-950/50 text-amber-900 dark:text-amber-200',
    activeFilterClass:
      'border-amber-700 bg-amber-700 text-white dark:border-amber-400 dark:bg-amber-500 dark:text-slate-950',
    Icon: Flower2,
  },
  pest: {
    category: 'pest',
    labelEn: 'Pest check',
    labelHi: 'कीट जांच',
    dotBgClass: 'bg-rose-500 dark:bg-rose-400',
    iconTextClass: 'text-rose-600 dark:text-rose-400',
    pillClass:
      'border-rose-300/80 dark:border-rose-700/70 bg-rose-50 dark:bg-rose-950/50 text-rose-800 dark:text-rose-200',
    activeFilterClass:
      'border-rose-600 bg-rose-600 text-white dark:border-rose-400 dark:bg-rose-500 dark:text-slate-950',
    Icon: Bug,
  },
};

const FILTER_CATEGORIES: CalendarDotCategory[] = [
  'water',
  'fertilize',
  'prune',
  'mist',
  'repot',
  'pest',
];

export const CalendarView: React.FC<CalendarViewProps> = ({
  language = 'en',
  tasks,
  plants = [],
  careLogs = [],
  schedule,
  weatherCache,
  replanBusy = false,
  onReplan14Days,
  onCompleteTask,
  onSnoozeTask,
  onCachePlantImage,
  onViewPlant,
}) => {
  const { t } = useTranslation();
  const isHi = language === 'hi';
  const tz = schedule?.timezone;
  const todayStr = getLocalTodayYYYYMMDD(new Date(), tz);

  const [mode, setMode] = useState<'monthly' | 'weekly'>('monthly');
  const [selectedDate, setSelectedDate] = useState<string>(todayStr);
  const [activeYearMonth, setActiveYearMonth] = useState<string>(() => getYearMonthFromDate(todayStr));
  const [plantFilterId, setPlantFilterId] = useState<string>('all');
  const [typeFilter, setTypeFilter] = useState<CalendarTaskFilter>('all');
  const [busyTaskId, setBusyTaskId] = useState<string | null>(null);
  const [snoozeOpenTaskId, setSnoozeOpenTaskId] = useState<string | null>(null);

  const touchStartRef = useRef<{ x: number; y: number } | null>(null);

  const plantOptions = useMemo(() => {
    const map = new Map<string, { id: string; label: string }>();
    for (const p of plants) {
      map.set(p.id, {
        id: p.id,
        label: getDisplayCommonName(p.localizedCommonName || p.commonName, p.scientificName, language),
      });
    }
    for (const tk of tasks) {
      if (!map.has(tk.plantId)) {
        map.set(tk.plantId, {
          id: tk.plantId,
          label: getDisplayCommonName(tk.plantName, undefined, language),
        });
      }
    }
    return Array.from(map.values()).sort((a, b) => a.label.localeCompare(b.label));
  }, [plants, tasks, language]);

  const displayTasks = useMemo(
    () => collectCalendarTasksForDisplay(tasks, plants, plantFilterId, careLogs, typeFilter, tz),
    [tasks, plants, plantFilterId, careLogs, typeFilter, tz],
  );

  const tasksByDate = useMemo(() => {
    const grouped = new Map<string, CareTask[]>();
    for (const tk of displayTasks) {
      const list = grouped.get(tk.scheduledDate) || [];
      list.push(tk);
      grouped.set(tk.scheduledDate, list);
    }
    return grouped;
  }, [displayTasks]);

  const weekdayHeaders = useMemo(() => getLocalizedWeekdaysShort(language), [language]);
  const monthGridCells = useMemo(() => buildMonthGridDates(activeYearMonth), [activeYearMonth]);
  const weekDates = useMemo(() => buildWeekGridDates(selectedDate), [selectedDate]);
  const snoozePresets = useMemo(
    () => computeSnoozePresets({ schedule, now: new Date(), language }),
    [schedule, language],
  );

  const monthTitle = useMemo(() => {
    if (mode === 'monthly') {
      return formatMonthYearTitle(activeYearMonth, language);
    }
    const start = weekDates[0];
    const end = weekDates[6];
    const startMonth = formatMonthYearTitle(getYearMonthFromDate(start), language);
    const endMonth = formatMonthYearTitle(getYearMonthFromDate(end), language);
    return startMonth === endMonth ? startMonth : `${startMonth} – ${endMonth}`;
  }, [activeYearMonth, language, mode, weekDates]);

  const handleStep = (dir: -1 | 1) => {
    if (mode === 'monthly') {
      const nextYm = stepYearMonth(activeYearMonth, dir);
      setActiveYearMonth(nextYm);
      const targetDay = Number(selectedDate.slice(8, 10)) || 1;
      const [y, m] = nextYm.split('-').map(Number);
      const daysInNext = new Date(Date.UTC(y, m, 0)).getUTCDate();
      setSelectedDate(`${nextYm}-${String(Math.min(targetDay, daysInNext)).padStart(2, '0')}`);
    } else {
      const nextSelected = addDays(selectedDate, dir * 7);
      setSelectedDate(nextSelected);
      setActiveYearMonth(getYearMonthFromDate(nextSelected));
    }
  };

  const handleJumpToday = () => {
    const freshToday = getLocalTodayYYYYMMDD(new Date(), tz);
    setSelectedDate(freshToday);
    setActiveYearMonth(getYearMonthFromDate(freshToday));
  };

  const handleJumpToDate = (dateStr: string) => {
    setSelectedDate(dateStr);
    setActiveYearMonth(getYearMonthFromDate(dateStr));
  };

  const handleTouchStart = (e: React.TouchEvent) => {
    if (e.touches.length !== 1) return;
    touchStartRef.current = {
      x: e.touches[0].clientX,
      y: e.touches[0].clientY,
    };
  };

  const handleTouchEnd = (e: React.TouchEvent) => {
    const start = touchStartRef.current;
    touchStartRef.current = null;
    if (!start || e.changedTouches.length !== 1) return;
    const dx = e.changedTouches[0].clientX - start.x;
    const dy = e.changedTouches[0].clientY - start.y;
    if (Math.abs(dx) >= 48 && Math.abs(dx) > Math.abs(dy) * 1.2) {
      handleStep(dx < 0 ? 1 : -1);
    }
  };

  const handleMarkDone = async (task: CareTask) => {
    if (busyTaskId) return;
    setBusyTaskId(task.id);
    try {
      await onCompleteTask(task);
      setSnoozeOpenTaskId(null);
    } finally {
      setBusyTaskId(null);
    }
  };

  const handleMarkAllInGroupDone = async (group: MergedPlantDayGroup) => {
    if (busyTaskId) return;
    const pending = group.tasks.filter((tk) => tk.status !== 'completed' && tk.status !== 'skipped');
    if (pending.length === 0) return;
    setBusyTaskId(group.key);
    try {
      for (const tk of pending) {
        await onCompleteTask(tk);
      }
      setSnoozeOpenTaskId(null);
    } finally {
      setBusyTaskId(null);
    }
  };

  const handleSnoozeChoice = async (
    task: CareTask,
    preset: { scheduledDate: string; recommendedTime: string; label: string },
  ) => {
    if (!onSnoozeTask || busyTaskId) return;
    setBusyTaskId(task.id);
    try {
      await onSnoozeTask(task, preset.scheduledDate, preset.recommendedTime, true, preset.label);
      setSnoozeOpenTaskId(null);
    } finally {
      setBusyTaskId(null);
    }
  };

  const forecastForDate = (d: string) => weatherCache?.daily?.find((w) => w.date === d);
  const selectedDayTasks = tasksByDate.get(selectedDate) || [];
  const selectedDayGroups = useMemo(
    () => mergeCalendarTasksPerPlantPerDay(selectedDayTasks, todayStr),
    [selectedDayTasks, todayStr],
  );
  const upNextGroups = useMemo(
    () =>
      buildUpNextGroups({
        displayTasks,
        selectedDate,
        todayStr,
        maxGroups: 6,
      }),
    [displayTasks, selectedDate, todayStr],
  );
  const selectedDayForecast = forecastForDate(selectedDate);

  const renderMergedPlantDayCard = (group: MergedPlantDayGroup) => {
    const plantObj = plants.find((p) => p.id === group.plantId);
    const commonName = getDisplayCommonName(
      plantObj?.localizedCommonName || plantObj?.commonName || group.plantName,
      plantObj?.scientificName,
      language,
    );
    const photoSrc = plantObj?.photoDataUrl || group.plantPhoto;
    const isUserPhoto = isUserOwnedPhotoRef(photoSrc);
    const room = group.roomLocation || plantObj?.confirmedLocation;
    const isGroupBusy = busyTaskId === group.key;

    return (
      <div
        key={group.key}
        data-testid={`calendar-plant-day-${group.plantId}-${group.scheduledDate}`}
        className={`rounded-2xl border p-3.5 space-y-3 transition-colors ${
          group.allCompleted
            ? 'border-[#1F4E3D]/30 bg-[#EBF0EA]/55 dark:bg-[#1B2B22] dark:border-[#2E4639]'
            : group.hasOverdue
            ? 'border-red-500/45 bg-red-50/55 dark:bg-[#321B1B]/65 dark:border-red-500/40'
            : 'border-[#E4DDD0] dark:border-[#2A3830] bg-[#FAF8F3] dark:bg-[#111714]'
        }`}
      >
        {/* Plant Header (merged per plant per day) */}
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={() => onViewPlant(group.plantId)}
            aria-label={commonName}
            className="w-11 h-11 rounded-xl overflow-hidden border border-[#E4DDD0] dark:border-[#2A3830] bg-white dark:bg-[#1A231E] shrink-0"
          >
            <PlantImage
              userPhotoUrl={isUserPhoto ? photoSrc : undefined}
              catalogImageUrl={!isUserPhoto ? photoSrc : undefined}
              commonName={commonName}
              scientificName={plantObj?.scientificName}
              category={plantObj?.plantCategory}
              alt={commonName}
              aspectClassName="aspect-square"
              className="w-full h-full"
              imgClassName="w-full h-full object-cover"
              onResolvedImage={(res) => onCachePlantImage?.(group.plantId, res.imageUrl, res)}
            />
          </button>

          <div className="flex-1 min-w-0">
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => onViewPlant(group.plantId)}
                className="text-sm font-semibold text-[#1D2923] dark:text-[#F3EFE6] hover:underline truncate text-left"
              >
                {commonName}
              </button>
              {group.tasks.length > 1 && (
                <span className="rounded-md bg-[#E4EAD9] dark:bg-[#223028] px-1.5 py-0.5 text-[10px] font-semibold text-[#123524] dark:text-[#CFE1D2]">
                  {isHi ? `${group.tasks.length} कार्य` : `${group.tasks.length} tasks`}
                </span>
              )}
              {group.allCompleted && (
                <span className="inline-flex items-center gap-1 rounded-md bg-emerald-600/15 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-800 dark:text-emerald-300">
                  <Check className="w-3 h-3" />
                  {isHi ? 'पूर्ण' : 'Done'}
                </span>
              )}
            </div>
            <p className="text-xs text-[#526057] dark:text-[#B9C5BD] truncate">
              {room ? <span>{room} · </span> : null}
              <span className="font-mono-tabular">{formatTime12h(group.recommendedTime, language)}</span>
            </p>
          </div>

          {group.pendingCount > 1 && (
            <button
              type="button"
              data-sound="none"
              disabled={Boolean(busyTaskId)}
              onClick={() => void handleMarkAllInGroupDone(group)}
              className="shrink-0 rounded-xl bg-[#123524] px-3 py-2 text-xs font-semibold text-[#F7F3E8] hover:bg-[#1B4A33] min-h-[48px] disabled:opacity-60"
            >
              {isGroupBusy
                ? t('common.loading')
                : isHi
                ? `सभी पूर्ण (${group.pendingCount})`
                : `Done all (${group.pendingCount})`}
            </button>
          )}
        </div>

        {/* Individual Care Tasks inside this Plant-Day Session */}
        <div className="space-y-2.5">
          {group.tasks.map((task) => {
            const category = getCalendarTaskCategoryColor(task.taskType);
            const visual = CARE_TYPE_VISUALS[category];
            const TypeIcon = visual.Icon;
            const isCompleted = task.status === 'completed';
            const isSkipped = task.status === 'skipped';
            const isOverdue =
              task.status === 'overdue' ||
              (task.scheduledDate < todayStr && !isCompleted && !isSkipped);
            const isWaterTask = task.taskType === 'watering';
            const doneLabel = isWaterTask
              ? isHi
                ? 'पानी दिया'
                : 'Watered'
              : isHi
              ? 'पूर्ण'
              : 'Done';
            const weatherHint = getLocalizedAdjustmentReason(task, language) || task.rescheduleReason;
            const snoozeOpen = snoozeOpenTaskId === task.id;
            const rowBusy = busyTaskId === task.id || isGroupBusy;

            return (
              <div
                key={task.id}
                data-testid={`calendar-task-row-${task.id}`}
                className={`rounded-xl border p-2.5 space-y-2 ${
                  isCompleted
                    ? 'border-[#1F4E3D]/20 bg-white/65 dark:bg-[#16221B]/75'
                    : 'border-[#E4DDD0]/90 dark:border-[#2A3830] bg-white dark:bg-[#1A231E]'
                }`}
              >
                <div className="flex flex-wrap items-center justify-between gap-1.5">
                  <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                    <span
                      className={`inline-flex items-center gap-1 rounded-lg border px-2 py-0.5 text-[11px] font-semibold ${visual.pillClass}`}
                    >
                      <TypeIcon className="w-3 h-3 shrink-0" aria-hidden />
                      <span>{t(`taskTypes.${task.taskType}`)}</span>
                    </span>

                    {task.isEstimated && (
                      <span
                        data-testid={`calendar-estimated-${task.id}`}
                        className="inline-flex items-center rounded-md border border-[#DED7C6] dark:border-[#34463C] bg-[#F7F3E8] dark:bg-[#141E18] px-1.5 py-0.5 text-[10px] font-medium text-[#526057] dark:text-[#B9C5BD]"
                      >
                        {isHi ? 'अनुमानित' : 'Estimated'}
                      </span>
                    )}

                    {isOverdue && (
                      <span className="inline-flex items-center rounded-md bg-red-600/15 px-1.5 py-0.5 text-[10px] font-semibold text-red-700 dark:text-red-300">
                        {t('status.overdue')}
                      </span>
                    )}

                    {isCompleted && (
                      <span className="inline-flex items-center gap-0.5 rounded-md bg-emerald-600/15 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-800 dark:text-emerald-300">
                        <Check className="w-3 h-3" />
                        {isHi ? 'पूर्ण' : 'Done'}
                      </span>
                    )}
                  </div>

                  <span className="font-mono-tabular text-[11px] text-[#526057] dark:text-[#9BB39E]">
                    {formatTime12h(task.recommendedTime, language)}
                  </span>
                </div>

                {weatherHint && (
                  <p className="text-[11px] text-[#1F4E3D] dark:text-[#9BB39E] leading-snug">
                    {weatherHint}
                  </p>
                )}

                {!isCompleted && !isSkipped && (
                  <div className="space-y-2">
                    <div className="grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        data-sound="none"
                        disabled={Boolean(busyTaskId)}
                        onClick={() => void handleMarkDone(task)}
                        className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-[#123524] px-3 py-2 text-xs font-semibold text-[#F7F3E8] hover:bg-[#1B4A33] min-h-[48px] disabled:opacity-60"
                      >
                        {isWaterTask ? (
                          <Droplets className="w-3.5 h-3.5 shrink-0" />
                        ) : (
                          <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                        )}
                        <span>{rowBusy ? t('common.loading') : doneLabel}</span>
                      </button>

                      {onSnoozeTask && (
                        <button
                          type="button"
                          disabled={Boolean(busyTaskId)}
                          onClick={() => setSnoozeOpenTaskId((curr) => (curr === task.id ? null : task.id))}
                          aria-expanded={snoozeOpen}
                          className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-[#DED7C6] dark:border-[#2A3830] bg-[#F7F3E8] dark:bg-[#111714] px-3 py-2 text-xs font-semibold text-[#1D2923] dark:text-[#F3EFE6] hover:bg-[#E4EAD9] dark:hover:bg-[#223028] min-h-[48px] disabled:opacity-60"
                        >
                          <Timer className="w-3.5 h-3.5 shrink-0" />
                          <span>{t('planner.snooze')}</span>
                        </button>
                      )}
                    </div>

                    {snoozeOpen && onSnoozeTask && (
                      <div className="flex flex-wrap gap-1.5 pt-0.5">
                        {snoozePresets.map((preset) => {
                          const presetLabel = isHi ? preset.labelHi : preset.labelEn;
                          return (
                            <button
                              key={preset.id}
                              type="button"
                              disabled={Boolean(busyTaskId)}
                              onClick={() =>
                                void handleSnoozeChoice(task, {
                                  scheduledDate: preset.scheduledDate,
                                  recommendedTime: preset.recommendedTime,
                                  label: presetLabel,
                                })
                              }
                              className="rounded-xl border border-[#DED7C6] dark:border-[#2A3830] bg-white dark:bg-[#111714] px-3 py-2 text-xs font-medium text-[#1D2923] dark:text-[#F3EFE6] hover:bg-[#EBF0EA] dark:hover:bg-[#223028] min-h-[48px]"
                            >
                              {presetLabel}
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>
    );
  };

  return (
    <div className="space-y-4">
      {/* Header + Controls */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl sm:text-3xl font-semibold text-[#1D2923] dark:text-[#F3EFE6]">
            {t('calendar.title')}
          </h1>
          <p className="text-xs text-[#526057] dark:text-[#B9C5BD] mt-0.5">
            {isHi
              ? 'आपके उपलब्ध समय और पौधों की देखभाल आवश्यकताओं के अनुसार कैलेंडर'
              : 'All care tasks scheduled inside your free-time windows'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Month / Week toggle */}
          <div
            role="group"
            aria-label={isHi ? 'कैलेंडर दृश्य' : 'Calendar view'}
            className="inline-flex rounded-xl bg-[#F3EFE6] dark:bg-[#1A231E] border border-[#E4DDD0] dark:border-[#2A3830] p-1"
          >
            {(['monthly', 'weekly'] as const).map((m) => (
              <button
                key={m}
                type="button"
                onClick={() => setMode(m)}
                className={`rounded-lg px-3.5 py-2 text-xs font-semibold transition-colors min-h-[48px] ${
                  mode === m
                    ? 'bg-white dark:bg-[#223028] text-[#1D2923] dark:text-[#F3EFE6] shadow-xs'
                    : 'text-[#526057] dark:text-[#B9C5BD]'
                }`}
              >
                {m === 'monthly' ? t('calendar.monthly') : t('calendar.weekly')}
              </button>
            ))}
          </div>

          {onReplan14Days && (
            <button
              type="button"
              disabled={replanBusy}
              onClick={() => void onReplan14Days()}
              className="inline-flex items-center gap-1.5 rounded-xl border border-[#E4DDD0] dark:border-[#2A3830] bg-white dark:bg-[#1A231E] px-3.5 py-2 text-xs font-semibold text-[#1F4E3D] dark:text-[#9BB39E] min-h-[48px]"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${replanBusy ? 'animate-spin' : ''}`} />
              <span>{replanBusy ? (isHi ? 'योजना...' : 'Planning...') : isHi ? '14 दिन री-प्लान' : 'Re-plan 14d'}</span>
            </button>
          )}
        </div>
      </div>

      {/* Responsive Split: Phone stacks Grid -> Selected Day -> Up Next; Wide screens put Grid left, Day + Up Next right */}
      <div
        data-testid="calendar-layout-grid"
        className="grid grid-cols-1 lg:grid-cols-[minmax(0,1.25fr)_minmax(320px,0.85fr)] lg:items-start gap-4 lg:gap-5"
      >
        {/* LEFT COLUMN (1st on phone): Month/Week Grid + Filters + Legend */}
        <div className="rounded-2xl border border-[#E4DDD0] dark:border-[#2A3830] bg-white dark:bg-[#1A231E] p-2.5 sm:p-4 space-y-3">
          {/* Month/Year Navigation + Today + Plant Filter */}
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <div className="flex items-center gap-1 sm:gap-1.5 min-w-0">
              <button
                type="button"
                onClick={() => handleStep(-1)}
                aria-label={isHi ? 'पिछला' : 'Previous'}
                className="p-2 rounded-xl border border-[#E4DDD0] dark:border-[#2A3830] bg-[#FAF8F3] dark:bg-[#111714] min-h-[48px] min-w-[48px] flex items-center justify-center text-[#1D2923] dark:text-[#F3EFE6] shrink-0"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
              <h2
                data-testid="calendar-period-title"
                className="font-display text-sm sm:text-lg font-semibold px-1.5 sm:px-2 text-[#1D2923] dark:text-[#F3EFE6] truncate"
              >
                {monthTitle}
              </h2>
              <button
                type="button"
                onClick={() => handleStep(1)}
                aria-label={isHi ? 'अगला' : 'Next'}
                className="p-2 rounded-xl border border-[#E4DDD0] dark:border-[#2A3830] bg-[#FAF8F3] dark:bg-[#111714] min-h-[48px] min-w-[48px] flex items-center justify-center text-[#1D2923] dark:text-[#F3EFE6] shrink-0"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-2 max-w-full">
              <button
                type="button"
                onClick={handleJumpToday}
                className="rounded-xl border border-[#1F4E3D]/30 bg-[#EBF0EA]/70 dark:bg-[#223028] px-3.5 py-2 text-xs font-semibold text-[#1F4E3D] dark:text-[#D9E5DC] min-h-[48px]"
              >
                {isHi ? 'आज' : 'Today'}
              </button>

              <div className="relative inline-flex items-center max-w-full">
                <Filter className="w-3.5 h-3.5 text-[#526057] dark:text-[#9BB39E] absolute left-3 pointer-events-none" />
                <select
                  aria-label={isHi ? 'पौधे के अनुसार फ़िल्टर करें' : 'Filter by plant'}
                  value={plantFilterId}
                  onChange={(e) => setPlantFilterId(e.target.value)}
                  className="rounded-xl border border-[#E4DDD0] dark:border-[#2A3830] bg-[#FAF8F3] dark:bg-[#111714] pl-8 pr-3 py-2 text-xs font-medium text-[#1D2923] dark:text-[#F3EFE6] min-h-[48px] max-w-full sm:max-w-[180px]"
                >
                  <option value="all">{isHi ? 'सभी पौधे' : 'All plants'}</option>
                  {plantOptions.map((opt) => (
                    <option key={opt.id} value={opt.id}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          </div>

          {/* Care Type Filter Bar */}
          <div
            data-testid="calendar-type-filters"
            role="group"
            aria-label={isHi ? 'देखभाल प्रकार फ़िल्टर' : 'Filter by care type'}
            className="flex flex-nowrap sm:flex-wrap items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5"
          >
            <button
              type="button"
              aria-pressed={typeFilter === 'all'}
              onClick={() => setTypeFilter('all')}
              className={`shrink-0 inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-semibold transition-colors min-h-[48px] ${
                typeFilter === 'all'
                  ? 'border-[#123524] bg-[#123524] text-[#F7F3E8] dark:border-[#A9CBB2] dark:bg-[#A9CBB2] dark:text-[#111714]'
                  : 'border-[#E4DDD0] dark:border-[#2A3830] bg-[#FAF8F3] dark:bg-[#111714] text-[#2B4334] dark:text-[#C5D5CA]'
              }`}
            >
              <span>{isHi ? 'सभी' : 'All types'}</span>
            </button>

            {FILTER_CATEGORIES.map((cat) => {
              const v = CARE_TYPE_VISUALS[cat];
              const Icon = v.Icon;
              const active = typeFilter === cat;
              return (
                <button
                  key={cat}
                  type="button"
                  data-testid={`calendar-filter-${cat}`}
                  aria-pressed={active}
                  onClick={() => setTypeFilter((curr) => (curr === cat ? 'all' : cat))}
                  className={`shrink-0 inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-semibold transition-colors min-h-[48px] ${
                    active
                      ? v.activeFilterClass
                      : 'border-[#E4DDD0] dark:border-[#2A3830] bg-[#FAF8F3] dark:bg-[#111714] text-[#2B4334] dark:text-[#C5D5CA] hover:bg-[#E4EAD9]/60 dark:hover:bg-[#223028]'
                  }`}
                >
                  <Icon
                    className={`w-3.5 h-3.5 shrink-0 ${active ? '' : v.iconTextClass}`}
                    aria-hidden
                  />
                  <span>{isHi ? v.labelHi : v.labelEn}</span>
                </button>
              );
            })}
          </div>

          {/* Color + Icon Legend */}
          <div
            data-testid="calendar-legend"
            aria-label={isHi ? 'संकेत सूची' : 'Calendar legend'}
            className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-[11px] text-[#526057] dark:text-[#B9C5BD] pt-2 border-t border-[#E4DDD0]/70 dark:border-[#2A3830]/70"
          >
            {FILTER_CATEGORIES.map((cat) => {
              const v = CARE_TYPE_VISUALS[cat];
              const Icon = v.Icon;
              return (
                <span key={cat} className="inline-flex items-center gap-1">
                  <span className={`w-2 h-2 rounded-full ${v.dotBgClass} inline-block shrink-0`} />
                  <Icon className={`w-3 h-3 shrink-0 ${v.iconTextClass}`} aria-hidden />
                  <span>{isHi ? v.labelHi : v.labelEn}</span>
                </span>
              );
            })}
            <span className="inline-flex items-center gap-1">
              <span className="w-2 h-2 rounded-full bg-red-600 dark:bg-red-400 inline-block shrink-0" />
              <span>{isHi ? 'अतिदेय' : 'Overdue'}</span>
            </span>
            <span className="inline-flex items-center gap-1">
              <Check className="w-3 h-3 text-emerald-700 dark:text-emerald-300 shrink-0" />
              <span>{isHi ? 'सभी पूर्ण' : 'All done'}</span>
            </span>
          </div>

          {/* Monthly Grid */}
          {mode === 'monthly' && (
            <div
              onTouchStart={handleTouchStart}
              onTouchEnd={handleTouchEnd}
              style={{ touchAction: 'pan-y' }}
              className="space-y-1 pt-1"
            >
              {/* Weekday Header Row */}
              <div className="grid grid-cols-7 gap-1 sm:gap-1.5">
                {weekdayHeaders.map((label, idx) => (
                  <div
                    key={`${label}-${idx}`}
                    className="text-center text-[11px] sm:text-xs font-semibold text-[#526057] dark:text-[#B9C5BD] py-1 truncate"
                  >
                    {label}
                  </div>
                ))}
              </div>

              {/* Compact Natural-Height Month Grid (no oversized fixed cell heights) */}
              <div className="grid grid-cols-7 gap-1 sm:gap-1.5">
                {monthGridCells.map((cell) => {
                  const dayTasks = tasksByDate.get(cell.date) || [];
                  const summary = summarizeCalendarDay(cell.date, todayStr, dayTasks);
                  const isToday = cell.date === todayStr;
                  const isSelected = cell.date === selectedDate;

                  return (
                    <button
                      key={cell.date}
                      type="button"
                      data-testid={`calendar-day-${cell.date}`}
                      aria-label={`${cell.date}${summary.totalCount > 0 ? `, ${summary.totalCount} tasks` : ''}`}
                      aria-pressed={isSelected}
                      onClick={() => {
                        setSelectedDate(cell.date);
                        if (!cell.inCurrentMonth) {
                          setActiveYearMonth(getYearMonthFromDate(cell.date));
                        }
                      }}
                      className={`min-h-[48px] rounded-xl border py-1.5 px-1 sm:py-2 sm:px-2 text-left flex flex-col justify-between gap-1.5 transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#123524] ${
                        isToday
                          ? 'bg-[#E4EAD9] dark:bg-[#1E3529]'
                          : cell.inCurrentMonth
                          ? 'bg-[#FAF8F3] dark:bg-[#111714]'
                          : 'bg-[#F3EFE6]/50 dark:bg-[#0D120F]/70 opacity-45'
                      } ${
                        isSelected
                          ? 'border-[#123524] dark:border-[#A9CBB2] ring-2 ring-[#123524] dark:ring-[#A9CBB2]'
                          : isToday
                          ? 'border-[#1F4E3D]/60 dark:border-[#6BA383]'
                          : 'border-[#E4DDD0] dark:border-[#2A3830] hover:border-[#1F4E3D]/45'
                      }`}
                    >
                      <div className="w-full flex items-center justify-between gap-0.5">
                        <span
                          className={`font-mono-tabular text-[11px] sm:text-xs font-semibold leading-none ${
                            isToday
                              ? 'text-[#123524] dark:text-[#D9E5DC] underline decoration-2 underline-offset-2'
                              : 'text-[#1D2923] dark:text-[#F3EFE6]'
                          }`}
                        >
                          {cell.dayNumber}
                        </span>

                        {summary.hasOverdue ? (
                          <span
                            data-testid={`calendar-overdue-${cell.date}`}
                            title={isHi ? 'अतिदेय' : 'Overdue'}
                            className="w-2 h-2 rounded-full bg-red-600 dark:bg-red-400 shrink-0"
                          />
                        ) : summary.allDone ? (
                          <Check
                            data-testid={`calendar-done-${cell.date}`}
                            aria-label={isHi ? 'सभी कार्य पूर्ण' : 'All tasks done'}
                            className="w-3 h-3 text-emerald-700 dark:text-emerald-300 shrink-0"
                          />
                        ) : null}
                      </div>

                      {summary.totalCount > 0 && (
                        <div className="flex flex-wrap items-center gap-0.5 sm:gap-1">
                          {summary.visibleMarkers.map((mk) => {
                            const v = CARE_TYPE_VISUALS[mk.color];
                            const MarkerIcon = v.Icon;
                            return (
                              <span
                                key={mk.taskId}
                                title={`${mk.plantName} (${t(`taskTypes.${mk.taskType}`)})`}
                                className="inline-flex items-center"
                              >
                                <span
                                  className={`sm:hidden w-1.5 h-1.5 rounded-full ${v.dotBgClass}`}
                                />
                                <MarkerIcon
                                  className={`hidden sm:inline-block w-3 h-3 ${v.iconTextClass}`}
                                  aria-hidden
                                />
                              </span>
                            );
                          })}
                          {summary.overflowCount > 0 && (
                            <span className="font-mono-tabular text-[9px] sm:text-[10px] font-bold text-[#526057] dark:text-[#B9C5BD] leading-none">
                              +{summary.overflowCount}
                            </span>
                          )}
                        </div>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* Weekly Mode */}
          {mode === 'weekly' && (
            <div className="space-y-3 pt-1">
              <div className="grid grid-cols-7 gap-1 sm:gap-1.5">
                {weekDates.map((d) => {
                  const list = tasksByDate.get(d) || [];
                  const summary = summarizeCalendarDay(d, todayStr, list);
                  const isToday = d === todayStr;
                  const isSelected = d === selectedDate;
                  return (
                    <button
                      key={d}
                      type="button"
                      onClick={() => setSelectedDate(d)}
                      aria-pressed={isSelected}
                      className={`min-h-[48px] rounded-xl border py-1.5 px-1 sm:p-2 text-center flex flex-col items-center justify-between gap-1 transition-all ${
                        isToday
                          ? 'bg-[#E4EAD9] dark:bg-[#1E3529]'
                          : 'bg-[#FAF8F3] dark:bg-[#111714]'
                      } ${
                        isSelected
                          ? 'border-[#123524] dark:border-[#A9CBB2] ring-2 ring-[#123524] dark:ring-[#A9CBB2]'
                          : 'border-[#E4DDD0] dark:border-[#2A3830]'
                      }`}
                    >
                      <span className="text-[10px] sm:text-xs font-medium text-[#526057] dark:text-[#B9C5BD] truncate max-w-full">
                        {formatShortWeekdayLabel(d, language)}
                      </span>
                      <span className="font-mono-tabular text-xs sm:text-sm font-semibold text-[#1D2923] dark:text-[#F3EFE6]">
                        {Number(d.slice(8, 10))}
                      </span>
                      <div className="flex items-center justify-center gap-0.5">
                        {summary.hasOverdue && (
                          <span className="w-1.5 h-1.5 rounded-full bg-red-600 dark:bg-red-400" />
                        )}
                        {summary.allDone ? (
                          <Check className="w-3 h-3 text-emerald-700 dark:text-emerald-300" />
                        ) : (
                          summary.visibleMarkers.slice(0, 3).map((mk) => {
                            const v = CARE_TYPE_VISUALS[mk.color];
                            return (
                              <span
                                key={mk.taskId}
                                className={`w-1.5 h-1.5 rounded-full ${v.dotBgClass}`}
                              />
                            );
                          })
                        )}
                      </div>
                    </button>
                  );
                })}
              </div>

              <div className="space-y-2.5">
                {weekDates.map((d) => {
                  const list = tasksByDate.get(d) || [];
                  const dayGroups = mergeCalendarTasksPerPlantPerDay(list, todayStr);
                  const isToday = d === todayStr;
                  const isSelected = d === selectedDate;
                  const fc = forecastForDate(d);
                  return (
                    <div
                      key={`week-day-${d}`}
                      className={`rounded-2xl border p-3 sm:p-3.5 space-y-2.5 transition-colors ${
                        isSelected
                          ? 'border-[#123524] dark:border-[#A9CBB2] bg-white dark:bg-[#1A231E]'
                          : 'border-[#E4DDD0] dark:border-[#2A3830] bg-[#FAF8F3]/60 dark:bg-[#111714]/60'
                      }`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <button
                          type="button"
                          onClick={() => setSelectedDate(d)}
                          className="text-left text-xs sm:text-sm font-semibold text-[#1D2923] dark:text-[#F3EFE6] hover:underline"
                        >
                          {formatFullDayTitle(d, language)}
                          {isToday ? ` · ${isHi ? 'आज' : 'Today'}` : ''}
                        </button>
                        {fc && (
                          <span className="font-mono-tabular text-[11px] text-[#526057] dark:text-[#9BB39E]">
                            {Math.round(fc.tempMaxC)}°C · {Math.round(fc.precipitationChance)}% {isHi ? 'बारिश' : 'rain'}
                          </span>
                        )}
                      </div>

                      {dayGroups.length === 0 ? (
                        <p className="text-xs text-[#6B7A71] dark:text-[#9BB39E]">
                          {t('calendar.noEvents')}
                        </p>
                      ) : (
                        <div className="space-y-2.5">
                          {dayGroups.map((group) => renderMergedPlantDayCard(group))}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>

        {/* RIGHT COLUMN (2nd & 3rd on phone): Selected Day Tasks + Up Next */}
        <div className="space-y-4">
          {/* Selected Day Tasks Panel */}
          <section
            data-testid="calendar-selected-day-panel"
            aria-label={isHi ? 'चयनित दिन के कार्य' : 'Selected day tasks'}
            className="rounded-2xl border border-[#E4DDD0] dark:border-[#2A3830] bg-white dark:bg-[#1A231E] p-3.5 sm:p-4 space-y-3"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="font-display text-base sm:text-lg font-semibold text-[#1D2923] dark:text-[#F3EFE6]">
                  {formatFullDayTitle(selectedDate, language)}
                </h3>
                <p className="font-mono-tabular text-[11px] text-[#526057] dark:text-[#9BB39E]">
                  {selectedDate}
                  {selectedDate === todayStr ? ` · ${isHi ? 'आज' : 'Today'}` : ''}
                </p>
              </div>
              {selectedDayForecast && (
                <span className="font-mono-tabular text-[11px] text-[#526057] dark:text-[#9BB39E]">
                  {selectedDayForecast.conditionLabel} · {Math.round(selectedDayForecast.tempMaxC)}°C ·{' '}
                  {Math.round(selectedDayForecast.precipitationChance)}% {isHi ? 'बारिश' : 'rain'}
                </span>
              )}
            </div>

            {selectedDayGroups.length === 0 ? (
              <p className="text-xs text-[#526057] dark:text-[#B9C5BD] py-1">
                {t('calendar.noEvents')}
              </p>
            ) : (
              <div className="space-y-2.5">
                {selectedDayGroups.map((group) => renderMergedPlantDayCard(group))}
              </div>
            )}
          </section>

          {/* Up Next Panel */}
          <section
            data-testid="calendar-up-next-panel"
            aria-label={isHi ? 'आगे आने वाले कार्य' : 'Up next'}
            className="rounded-2xl border border-[#E4DDD0] dark:border-[#2A3830] bg-white dark:bg-[#1A231E] p-3.5 sm:p-4 space-y-3"
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <CalendarClock className="w-4 h-4 text-[#123524] dark:text-[#A9CBB2] shrink-0" />
                <h3 className="font-display text-base font-semibold text-[#1D2923] dark:text-[#F3EFE6]">
                  {isHi ? 'आगे आने वाले' : 'Up next'}
                </h3>
              </div>
              {upNextGroups.length > 0 && (
                <span className="font-mono-tabular text-[11px] text-[#526057] dark:text-[#9BB39E]">
                  {upNextGroups.length}
                </span>
              )}
            </div>

            {upNextGroups.length === 0 ? (
              <p className="text-xs text-[#526057] dark:text-[#B9C5BD] py-1">
                {isHi
                  ? 'इस फ़िल्टर के लिए आगे कोई लंबित कार्य नहीं है।'
                  : 'No upcoming tasks for the active filter.'}
              </p>
            ) : (
              <div className="space-y-2">
                {upNextGroups.map((group) => {
                  const plantObj = plants.find((p) => p.id === group.plantId);
                  const commonName = getDisplayCommonName(
                    plantObj?.localizedCommonName || plantObj?.commonName || group.plantName,
                    plantObj?.scientificName,
                    language,
                  );
                  const hasEstimated = group.tasks.some((tk) => tk.isEstimated);

                  return (
                    <button
                      key={`upnext-${group.key}`}
                      type="button"
                      onClick={() => handleJumpToDate(group.scheduledDate)}
                      className="w-full text-left rounded-xl border border-[#E4DDD0] dark:border-[#2A3830] bg-[#FAF8F3] dark:bg-[#111714] hover:border-[#1F4E3D]/55 px-3 py-2.5 flex items-start justify-between gap-2.5 transition-colors min-h-[48px]"
                    >
                      <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="text-xs font-semibold text-[#1D2923] dark:text-[#F3EFE6] truncate">
                            {commonName}
                          </span>
                          {hasEstimated && (
                            <span className="rounded bg-[#E4EAD9]/80 dark:bg-[#223028] px-1.5 py-0.5 text-[10px] font-medium text-[#526057] dark:text-[#B9C5BD]">
                              {isHi ? 'अनुमानित' : 'Estimated'}
                            </span>
                          )}
                        </div>
                        <div className="flex flex-wrap items-center gap-1">
                          {group.tasks.map((tk) => {
                            const cat = getCalendarTaskCategoryColor(tk.taskType);
                            const v = CARE_TYPE_VISUALS[cat];
                            const Icon = v.Icon;
                            return (
                              <span
                                key={tk.id}
                                className={`inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 text-[10px] font-semibold ${v.pillClass}`}
                              >
                                <Icon className="w-2.5 h-2.5 shrink-0" aria-hidden />
                                <span>{isHi ? v.labelHi : v.labelEn}</span>
                              </span>
                            );
                          })}
                        </div>
                      </div>

                      <div className="text-right shrink-0 space-y-0.5">
                        <p className="text-[11px] font-semibold text-[#123524] dark:text-[#CFE1D2] whitespace-nowrap">
                          {formatShortDateLabel(group.scheduledDate, language)}
                        </p>
                        <p className="font-mono-tabular text-[10px] text-[#526057] dark:text-[#9BB39E] whitespace-nowrap">
                          {formatTime12h(group.recommendedTime, language)}
                        </p>
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </section>
        </div>
      </div>
    </div>
  );
};
