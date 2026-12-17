import React, { useMemo, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  ArrowLeft,
  ArrowRight,
  Bell,
  BookOpen,
  CalendarClock,
  Camera,
  Check,
  Clock,
  Compass,
  Copy,
  MapPin,
  MoonStar,
  Plus,
  Sparkles,
  Sprout,
  Trash2,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { SUPPORTED_LANGUAGES } from '../i18n';
import { apiFetchJson } from '../lib/apiClient';
import { createDefaultSchedule, getSupabaseAuthHeaders } from '../lib/supabase';
import {
  formatHourTickLabels12h,
  formatTime12h,
  formatTimeRange12h,
} from '../lib/timeFormat';
import type {
  DayRoutine,
  DayType,
  ReminderMethod,
  SupportedLanguage,
  TimeBlock,
  UserProfile,
  UserSchedule,
} from '../types';

export interface OnboardingProgressPayload {
  step: number;
  displayName?: string;
  language?: SupportedLanguage;
  homeCity?: string;
  timezone?: string;
  schedule?: UserSchedule;
  completeOnboarding?: boolean;
}

interface RoutineOnboardingProps {
  ownerId: string;
  initialProfile?: UserProfile | null;
  initialSchedule: UserSchedule | null;
  language: SupportedLanguage;
  onChangeLanguage?: (lang: SupportedLanguage) => void;
  isOnboarding?: boolean;
  onSave: (schedule: UserSchedule, lang?: SupportedLanguage) => Promise<void>;
  onSaveOnboardingStep?: (payload: OnboardingProgressPayload) => Promise<void>;
  onFinishWithIdentify?: () => Promise<void>;
  onFinishWithCatalog?: () => Promise<void>;
}

const COMMON_TIMEZONES = [
  'Asia/Kolkata',
  'Asia/Dubai',
  'Asia/Singapore',
  'Asia/Tokyo',
  'Europe/London',
  'Europe/Berlin',
  'America/New_York',
  'America/Chicago',
  'America/Los_Angeles',
  'Australia/Sydney',
];

function hhmmToPercent(hhmm: string): number {
  const [h, m] = hhmm.split(':').map(Number);
  if (Number.isNaN(h) || Number.isNaN(m)) return 0;
  return Math.max(0, Math.min(100, ((h * 60 + m) / 1440) * 100));
}

function addMinutesToHHMM(hhmm: string, delta: number): string {
  const [h, m] = hhmm.split(':').map(Number);
  if (Number.isNaN(h) || Number.isNaN(m)) return hhmm;
  const total = Math.max(0, Math.min(1439, h * 60 + m + delta));
  return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
}

export const RoutineOnboarding: React.FC<RoutineOnboardingProps> = ({
  ownerId,
  initialProfile,
  initialSchedule,
  language,
  onChangeLanguage,
  isOnboarding = false,
  onSave,
  onSaveOnboardingStep,
  onFinishWithIdentify,
  onFinishWithCatalog,
}) => {
  const { t } = useTranslation();
  const detectedTz = Intl.DateTimeFormat().resolvedOptions().timeZone || 'Asia/Kolkata';

  const [step, setStep] = useState<number>(() => {
    const s = initialProfile?.onboardingStep || 1;
    return Math.max(1, Math.min(4, s));
  });
  const [displayName, setDisplayName] = useState<string>(initialProfile?.displayName || '');
  const [homeCity, setHomeCity] = useState<string>(initialProfile?.homeCity || '');
  const [timezone, setTimezone] = useState<string>(
    initialProfile?.timezone || initialSchedule?.timezone || detectedTz,
  );
  const [locating, setLocating] = useState(false);
  const [locationError, setLocationError] = useState<string | null>(null);

  const [form, setForm] = useState<UserSchedule>(() => initialSchedule || createDefaultSchedule(ownerId));
  const [scheduleMode, setScheduleMode] = useState<'presets' | 'per_day'>('presets');
  const [activeDayTab, setActiveDayTab] = useState<DayType>('weekday');
  const [activeDayIndex, setActiveDayIndex] = useState<number>(1); // Monday

  const [saving, setSaving] = useState(false);
  const [savedNote, setSavedNote] = useState<string | null>(null);
  const [wizardError, setWizardError] = useState<string | null>(null);

  const timezoneOptions = useMemo(() => {
    const set = new Set<string>([detectedTz, timezone, ...COMMON_TIMEZONES].filter(Boolean));
    return Array.from(set);
  }, [detectedTz, timezone]);

  const activeRoutine: DayRoutine = useMemo(() => {
    if (scheduleMode === 'presets') {
      return form[activeDayTab];
    }
    const custom = form.weeklyCustom?.[String(activeDayIndex)];
    if (custom) return custom;
    return activeDayIndex === 0 || activeDayIndex === 6 ? form.weekend : form.weekday;
  }, [form, scheduleMode, activeDayTab, activeDayIndex]);

  const updateActiveRoutine = (updater: (prev: DayRoutine) => DayRoutine) => {
    if (scheduleMode === 'presets') {
      setForm((prev) => ({
        ...prev,
        [activeDayTab]: updater(prev[activeDayTab]),
      }));
    } else {
      const key = String(activeDayIndex);
      setForm((prev) => {
        const base =
          prev.weeklyCustom?.[key] ||
          (activeDayIndex === 0 || activeDayIndex === 6 ? prev.weekend : prev.weekday);
        return {
          ...prev,
          weeklyCustom: {
            ...(prev.weeklyCustom || {}),
            [key]: updater(base),
          },
        };
      });
    }
  };

  const updateRoutineField = <K extends keyof DayRoutine>(field: K, value: DayRoutine[K]) => {
    updateActiveRoutine((prev) => ({ ...prev, [field]: value }));
  };

  const addTimeBlock = (kind: 'freePeriods' | 'busyPeriods') => {
    const idPrefix = scheduleMode === 'presets' ? activeDayTab : `day${activeDayIndex}`;
    const newBlock: TimeBlock = {
      id: `${idPrefix}_${kind}_${Date.now()}`,
      slotType: kind === 'freePeriods' ? 'free' : 'busy',
      startTime: kind === 'freePeriods' ? '18:00' : '15:00',
      endTime: kind === 'freePeriods' ? '19:00' : '16:00',
      label: kind === 'freePeriods' ? 'Free window' : 'Busy block',
    };
    updateRoutineField(kind, [...activeRoutine[kind], newBlock]);
  };

  const updateTimeBlock = (kind: 'freePeriods' | 'busyPeriods', id: string, patch: Partial<TimeBlock>) => {
    updateRoutineField(
      kind,
      activeRoutine[kind].map((b) => (b.id === id ? { ...b, ...patch } : b)),
    );
  };

  const removeTimeBlock = (kind: 'freePeriods' | 'busyPeriods', id: string) => {
    updateRoutineField(
      kind,
      activeRoutine[kind].filter((b) => b.id !== id),
    );
  };

  const copyPresetToDay = (preset: DayType) => {
    const key = String(activeDayIndex);
    setForm((prev) => ({
      ...prev,
      weeklyCustom: {
        ...(prev.weeklyCustom || {}),
        [key]: {
          ...prev[preset],
          freePeriods: prev[preset].freePeriods.map((b, i) => ({ ...b, id: `d${key}_f_${Date.now()}_${i}` })),
          busyPeriods: prev[preset].busyPeriods.map((b, i) => ({ ...b, id: `d${key}_b_${Date.now()}_${i}` })),
        },
      },
    }));
  };

  const resetCustomDay = () => {
    const key = String(activeDayIndex);
    setForm((prev) => {
      if (!prev.weeklyCustom) return prev;
      const next = { ...prev.weeklyCustom };
      delete next[key];
      return { ...prev, weeklyCustom: next };
    });
  };

  const toggleUnavailableDay = (dayIdx: number) => {
    setForm((prev) => ({
      ...prev,
      unavailableDays: prev.unavailableDays.includes(dayIdx)
        ? prev.unavailableDays.filter((d) => d !== dayIdx)
        : [...prev.unavailableDays, dayIdx],
    }));
  };

  const handleUseMyLocation = () => {
    setLocationError(null);
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      setLocationError('Geolocation is not supported in this browser. Please enter your city manually.');
      return;
    }
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        try {
          const headers = await getSupabaseAuthHeaders();
          const data = await apiFetchJson<{ displayLocation?: string; city?: string }>(
            `/api/location/reverse?lat=${encodeURIComponent(pos.coords.latitude)}&lon=${encodeURIComponent(pos.coords.longitude)}`,
            { headers, timeoutMs: 15_000 },
          );
          setHomeCity(data.displayLocation || data.city || '');
        } catch (err) {
          setLocationError(err instanceof Error ? err.message : 'Unable to detect city name.');
        } finally {
          setLocating(false);
        }
      },
      (geoErr) => {
        setLocating(false);
        setLocationError(
          geoErr.code === 1
            ? 'Location permission was declined. Enter your city manually below.'
            : 'Unable to determine your location right now.',
        );
      },
      { enableHighAccuracy: false, timeout: 10_000 },
    );
  };

  const handleNextStep = async (targetStep: number) => {
    setWizardError(null);
    if (step === 1 && !displayName.trim()) {
      setWizardError('Please enter your name so PLANTIFY can personalize your routine.');
      return;
    }
    setSaving(true);
    try {
      const updatedSchedule: UserSchedule = { ...form, timezone };
      setForm(updatedSchedule);
      if (onSaveOnboardingStep) {
        await onSaveOnboardingStep({
          step: targetStep,
          displayName: displayName.trim(),
          language,
          homeCity: homeCity.trim(),
          timezone,
          schedule: step >= 2 ? updatedSchedule : undefined,
          completeOnboarding: false,
        });
      }
      setStep(targetStep);
    } catch (err) {
      setWizardError(err instanceof Error ? err.message : 'Could not save onboarding progress.');
    } finally {
      setSaving(false);
    }
  };

  const handleCompleteOnboarding = async (action: 'skip' | 'identify' | 'catalog') => {
    setWizardError(null);
    setSaving(true);
    try {
      const updatedSchedule: UserSchedule = { ...form, timezone };
      if (onSaveOnboardingStep) {
        await onSaveOnboardingStep({
          step: 4,
          displayName: displayName.trim(),
          language,
          homeCity: homeCity.trim(),
          timezone,
          schedule: updatedSchedule,
          completeOnboarding: true,
        });
      } else {
        await onSave(updatedSchedule, language);
      }
      if (action === 'identify' && onFinishWithIdentify) {
        await onFinishWithIdentify();
      } else if (action === 'catalog' && onFinishWithCatalog) {
        await onFinishWithCatalog();
      }
    } catch (err) {
      setWizardError(err instanceof Error ? err.message : 'Could not complete onboarding.');
    } finally {
      setSaving(false);
    }
  };

  const handleSettingsSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setSavedNote(null);
    try {
      await onSave({ ...form, timezone }, language);
      setSavedNote(t('planner.scheduleUpdatedNote'));
    } finally {
      setSaving(false);
    }
  };

  const render24HourBar = () => {
    const commute = Math.max(0, Math.min(180, Number(form.commuteMinutes ?? 0) || 0));
    const workSpanStart = activeRoutine.workStartTime
      ? addMinutesToHHMM(activeRoutine.workStartTime, -commute)
      : '';
    const workSpanEnd = activeRoutine.workEndTime
      ? addMinutesToHHMM(activeRoutine.workEndTime, commute)
      : '';

    const wakePct = hhmmToPercent(activeRoutine.wakeUpTime);
    const sleepPct = hhmmToPercent(activeRoutine.sleepTime);
    const workLeft = workSpanStart ? hhmmToPercent(workSpanStart) : 0;
    const workRight = workSpanEnd ? hhmmToPercent(workSpanEnd) : 0;

    return (
      <div className="rounded-2xl border border-[#E4DDD0] dark:border-[#2A3830] bg-white dark:bg-[#1A231E] p-4 space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
          <span className="font-semibold text-[#1D2923] dark:text-[#F3EFE6]">
            {language === 'hi' ? 'दैनिक उपलब्धता पूर्वावलोकन (12-घंटे)' : 'Daily Availability Preview'}
          </span>
          <div className="flex flex-wrap items-center gap-3 text-[11px] text-[#526057] dark:text-[#B9C5BD]">
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-xs bg-[#1F4E3D] inline-block" /> Free Care Windows
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-xs bg-[#C26A4A]/65 inline-block" /> Work + Commute
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-xs bg-[#526057]/35 inline-block" /> Sleep
            </span>
          </div>
        </div>
        <div className="relative h-6 w-full rounded-lg bg-[#F3EFE6] dark:bg-[#111714] overflow-hidden border border-[#E4DDD0] dark:border-[#2A3830]">
          {/* Morning sleep */}
          <div
            style={{ left: '0%', width: `${wakePct}%` }}
            className="absolute inset-y-0 bg-[#526057]/25"
            title={`Sleep until ${formatTime12h(activeRoutine.wakeUpTime, language)}`}
          />
          {/* Night sleep */}
          <div
            style={{ left: `${sleepPct}%`, width: `${Math.max(0, 100 - sleepPct)}%` }}
            className="absolute inset-y-0 bg-[#526057]/25"
            title={`Sleep from ${formatTime12h(activeRoutine.sleepTime, language)}`}
          />
          {/* Work + commute */}
          {workRight > workLeft && (
            <div
              style={{ left: `${workLeft}%`, width: `${workRight - workLeft}%` }}
              className="absolute inset-y-0 bg-[#C26A4A]/55"
              title={`Work/College + commute (${formatTimeRange12h(workSpanStart, workSpanEnd, language)})`}
            />
          )}
          {/* Free care windows */}
          {activeRoutine.freePeriods.map((blk) => {
            const left = hhmmToPercent(blk.startTime);
            const right = hhmmToPercent(blk.endTime);
            if (right <= left) return null;
            return (
              <div
                key={blk.id}
                style={{ left: `${left}%`, width: `${right - left}%` }}
                className="absolute inset-y-0.5 bg-[#1F4E3D] dark:bg-[#3A7D63] rounded-xs"
                title={`${blk.label}: ${formatTimeRange12h(blk.startTime, blk.endTime, language)}`}
              />
            );
          })}
        </div>
        <div className="flex justify-between gap-1 font-mono-tabular text-[9px] min-[375px]:text-[10px] text-[#6B7A71] dark:text-[#9BB39E]">
          {formatHourTickLabels12h(language).map((tick, idx) => (
            <span key={`${tick}-${idx}`}>{tick}</span>
          ))}
        </div>
      </div>
    );
  };

  const renderScheduleEditorBody = () => (
    <div className="space-y-5">
      {/* Presets vs Per-Day Custom selector */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="grid grid-cols-1 min-[420px]:inline-flex gap-1 w-full sm:w-auto rounded-xl bg-[#F3EFE6] dark:bg-[#111714] p-1 border border-[#E4DDD0] dark:border-[#2A3830]">
          <button
            type="button"
            onClick={() => setScheduleMode('presets')}
            className={`rounded-lg px-3.5 py-2 text-xs font-semibold transition-colors min-h-[44px] ${
              scheduleMode === 'presets'
                ? 'bg-white dark:bg-[#1A231E] text-[#1D2923] dark:text-[#F3EFE6] shadow-xs'
                : 'text-[#526057] dark:text-[#B9C5BD]'
            }`}
          >
            Weekday / Weekend Presets
          </button>
          <button
            type="button"
            onClick={() => setScheduleMode('per_day')}
            className={`rounded-lg px-3.5 py-2 text-xs font-semibold transition-colors min-h-[44px] ${
              scheduleMode === 'per_day'
                ? 'bg-white dark:bg-[#1A231E] text-[#1D2923] dark:text-[#F3EFE6] shadow-xs'
                : 'text-[#526057] dark:text-[#B9C5BD]'
            }`}
          >
            Custom Per-Day (Sun–Sat)
          </button>
        </div>

        {scheduleMode === 'presets' ? (
          <div className="inline-flex gap-1 w-full min-[375px]:w-auto rounded-xl bg-[#F3EFE6] dark:bg-[#111714] p-1 border border-[#E4DDD0] dark:border-[#2A3830]">
            {(['weekday', 'weekend'] as DayType[]).map((tab) => (
              <button
                key={tab}
                type="button"
                onClick={() => setActiveDayTab(tab)}
                className={`flex-1 min-[375px]:flex-initial rounded-lg px-4 py-2 text-xs font-semibold transition-colors whitespace-nowrap min-h-[44px] ${
                  activeDayTab === tab
                    ? 'bg-white dark:bg-[#1A231E] text-[#1D2923] dark:text-[#F3EFE6] shadow-xs'
                    : 'text-[#526057] dark:text-[#B9C5BD]'
                }`}
              >
                {tab === 'weekday' ? t('onboarding.weekdayTab') : t('onboarding.weekendTab')}
              </button>
            ))}
          </div>
        ) : (
          <div className="flex flex-wrap items-center gap-2">
            {[1, 2, 3, 4, 5, 6, 0].map((dIdx) => {
              const hasOverride = Boolean(form.weeklyCustom?.[String(dIdx)]);
              const selected = activeDayIndex === dIdx;
              return (
                <button
                  key={dIdx}
                  type="button"
                  onClick={() => setActiveDayIndex(dIdx)}
                  className={`rounded-lg px-3.5 py-2 text-xs font-semibold min-h-[44px] transition-colors ${
                    selected
                      ? 'bg-[#1F4E3D] text-[#FAF8F3]'
                      : hasOverride
                      ? 'bg-[#EBF0EA] dark:bg-[#223028] text-[#1F4E3D] dark:text-[#D9E5DC]'
                      : 'border border-[#E4DDD0] dark:border-[#2A3830] text-[#526057] dark:text-[#B9C5BD]'
                  }`}
                >
                  {t(`days.${dIdx}`)}
                  {hasOverride ? ' *' : ''}
                </button>
              );
            })}
          </div>
        )}
      </div>

      {scheduleMode === 'per_day' && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-[#EBF0EA]/70 dark:bg-[#223028]/70 px-4 py-2.5 text-xs">
          <span className="font-medium text-[#1D2923] dark:text-[#F3EFE6]">
            Editing {t(`days.${activeDayIndex}`)}{' '}
            {form.weeklyCustom?.[String(activeDayIndex)]
              ? '(custom schedule active)'
              : `(inherits ${activeDayIndex === 0 || activeDayIndex === 6 ? 'Weekend' : 'Weekday'} preset)`}
          </span>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => copyPresetToDay('weekday')}
              className="inline-flex items-center gap-1 rounded-lg border border-[#E4DDD0] dark:border-[#2A3830] bg-white dark:bg-[#1A231E] px-2.5 py-1 text-[11px] font-medium"
            >
              <Copy className="w-3 h-3" /> Copy Weekday
            </button>
            <button
              type="button"
              onClick={() => copyPresetToDay('weekend')}
              className="inline-flex items-center gap-1 rounded-lg border border-[#E4DDD0] dark:border-[#2A3830] bg-white dark:bg-[#1A231E] px-2.5 py-1 text-[11px] font-medium"
            >
              <Copy className="w-3 h-3" /> Copy Weekend
            </button>
            {form.weeklyCustom?.[String(activeDayIndex)] && (
              <button
                type="button"
                onClick={resetCustomDay}
                className="text-[11px] font-medium text-[#C26A4A] underline px-1"
              >
                Revert to Preset
              </button>
            )}
          </div>
        </div>
      )}

      {render24HourBar()}

      {/* Core daily times + Commute buffer */}
      <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-4 rounded-2xl border border-[#E4DDD0] dark:border-[#2A3830] bg-white dark:bg-[#1A231E] p-5">
        <div>
          <label className="block text-xs font-medium text-[#526057] dark:text-[#B9C5BD] mb-1">
            {t('onboarding.wakeUp')} ({formatTime12h(activeRoutine.wakeUpTime, language)})
          </label>
          <input
            type="time"
            required
            value={activeRoutine.wakeUpTime}
            onChange={(e) => updateRoutineField('wakeUpTime', e.target.value)}
            className="w-full font-mono-tabular rounded-xl border border-[#E4DDD0] dark:border-[#2A3830] bg-[#FAF8F3] dark:bg-[#111714] px-3 py-2 text-sm text-[#1D2923] dark:text-[#F3EFE6] min-h-[42px]"
          />
        </div>
        <div>
          <label className="block text-xs font-medium text-[#526057] dark:text-[#B9C5BD] mb-1">
            {t('onboarding.sleep')} ({formatTime12h(activeRoutine.sleepTime, language)})
          </label>
          <input
            type="time"
            required
            value={activeRoutine.sleepTime}
            onChange={(e) => updateRoutineField('sleepTime', e.target.value)}
            className="w-full font-mono-tabular rounded-xl border border-[#E4DDD0] dark:border-[#2A3830] bg-[#FAF8F3] dark:bg-[#111714] px-3 py-2 text-sm text-[#1D2923] dark:text-[#F3EFE6] min-h-[42px]"
          />
        </div>
        <div>
          <label className="block text-xs font-medium text-[#526057] dark:text-[#B9C5BD] mb-1">
            {t('onboarding.workStart')} ({formatTime12h(activeRoutine.workStartTime, language)})
          </label>
          <input
            type="time"
            value={activeRoutine.workStartTime}
            onChange={(e) => updateRoutineField('workStartTime', e.target.value)}
            className="w-full font-mono-tabular rounded-xl border border-[#E4DDD0] dark:border-[#2A3830] bg-[#FAF8F3] dark:bg-[#111714] px-3 py-2 text-sm text-[#1D2923] dark:text-[#F3EFE6] min-h-[42px]"
          />
        </div>
        <div>
          <label className="block text-xs font-medium text-[#526057] dark:text-[#B9C5BD] mb-1">
            {t('onboarding.workEnd')} ({formatTime12h(activeRoutine.workEndTime, language)})
          </label>
          <input
            type="time"
            value={activeRoutine.workEndTime}
            onChange={(e) => updateRoutineField('workEndTime', e.target.value)}
            className="w-full font-mono-tabular rounded-xl border border-[#E4DDD0] dark:border-[#2A3830] bg-[#FAF8F3] dark:bg-[#111714] px-3 py-2 text-sm text-[#1D2923] dark:text-[#F3EFE6] min-h-[42px]"
          />
        </div>

        <div>
          <label className="block text-xs font-medium text-[#526057] dark:text-[#B9C5BD] mb-1">
            {t('onboarding.lunchStart')} ({formatTime12h(activeRoutine.lunchStartTime, language)})
          </label>
          <input
            type="time"
            value={activeRoutine.lunchStartTime}
            onChange={(e) => updateRoutineField('lunchStartTime', e.target.value)}
            className="w-full font-mono-tabular rounded-xl border border-[#E4DDD0] dark:border-[#2A3830] bg-[#FAF8F3] dark:bg-[#111714] px-3 py-2 text-sm text-[#1D2923] dark:text-[#F3EFE6] min-h-[42px]"
          />
        </div>
        <div>
          <label className="block text-xs font-medium text-[#526057] dark:text-[#B9C5BD] mb-1">
            {t('onboarding.lunchEnd')} ({formatTime12h(activeRoutine.lunchEndTime, language)})
          </label>
          <input
            type="time"
            value={activeRoutine.lunchEndTime}
            onChange={(e) => updateRoutineField('lunchEndTime', e.target.value)}
            className="w-full font-mono-tabular rounded-xl border border-[#E4DDD0] dark:border-[#2A3830] bg-[#FAF8F3] dark:bg-[#111714] px-3 py-2 text-sm text-[#1D2923] dark:text-[#F3EFE6] min-h-[42px]"
          />
        </div>
        <div>
          <label className="block text-xs font-medium text-[#526057] dark:text-[#B9C5BD] mb-1">
            {t('onboarding.careStart')} ({formatTime12h(activeRoutine.preferredCareStart, language)})
          </label>
          <input
            type="time"
            required
            value={activeRoutine.preferredCareStart}
            onChange={(e) => updateRoutineField('preferredCareStart', e.target.value)}
            className="w-full font-mono-tabular rounded-xl border border-[#E4DDD0] dark:border-[#2A3830] bg-[#FAF8F3] dark:bg-[#111714] px-3 py-2 text-sm text-[#1D2923] dark:text-[#F3EFE6] min-h-[42px]"
          />
        </div>
        <div>
          <label className="block text-xs font-medium text-[#526057] dark:text-[#B9C5BD] mb-1">
            {t('onboarding.careEnd')} ({formatTime12h(activeRoutine.preferredCareEnd, language)})
          </label>
          <input
            type="time"
            required
            value={activeRoutine.preferredCareEnd}
            onChange={(e) => updateRoutineField('preferredCareEnd', e.target.value)}
            className="w-full font-mono-tabular rounded-xl border border-[#E4DDD0] dark:border-[#2A3830] bg-[#FAF8F3] dark:bg-[#111714] px-3 py-2 text-sm text-[#1D2923] dark:text-[#F3EFE6] min-h-[42px]"
          />
        </div>

        <div className="sm:col-span-2 lg:col-span-4 pt-2 border-t border-[#E4DDD0]/60 dark:border-[#2A3830]/60 flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-2">
            <Clock className="w-4 h-4 text-[#1F4E3D] dark:text-[#9BB39E]" />
            <div>
              <p className="text-xs font-semibold text-[#1D2923] dark:text-[#F3EFE6]">
                Commute Buffer Around Work / College
              </p>
              <p className="text-[11px] text-[#526057] dark:text-[#B9C5BD]">
                Blocks travel time before start and after finish so tasks never clash with commuting.
              </p>
            </div>
          </div>
          <div className="flex items-center gap-3">
            <input
              type="range"
              min={0}
              max={120}
              step={5}
              value={form.commuteMinutes ?? 0}
              onChange={(e) => setForm((prev) => ({ ...prev, commuteMinutes: Number(e.target.value) }))}
              className="accent-[#1F4E3D] w-32 sm:w-44"
            />
            <span className="font-mono-tabular text-xs font-semibold w-16 text-right text-[#1D2923] dark:text-[#F3EFE6]">
              {form.commuteMinutes ?? 0} min
            </span>
          </div>
        </div>
      </div>

      {/* Interactive Free & Busy Time Windows */}
      <div className="grid md:grid-cols-2 gap-4">
        <div className="rounded-2xl border border-[#E4DDD0] dark:border-[#2A3830] bg-white dark:bg-[#1A231E] p-5 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-sm font-semibold text-[#1D2923] dark:text-[#F3EFE6]">
              {t('onboarding.freePeriods')}
            </h3>
            <button
              type="button"
              onClick={() => addTimeBlock('freePeriods')}
              className="inline-flex items-center gap-1 rounded-lg bg-[#EBF0EA] dark:bg-[#223028] px-3 py-1.5 text-xs font-semibold text-[#1F4E3D] dark:text-[#D9E5DC] min-h-[44px]"
            >
              <Plus className="w-3.5 h-3.5" />
              {t('onboarding.addFreePeriod')}
            </button>
          </div>
          <div className="space-y-2.5">
            {activeRoutine.freePeriods.map((blk) => (
              <div
                key={blk.id}
                className="flex flex-wrap items-center gap-2 pb-2 border-b border-[#E4DDD0]/60 dark:border-[#2A3830]/60 last:border-none"
              >
                <input
                  type="time"
                  value={blk.startTime}
                  onChange={(e) => updateTimeBlock('freePeriods', blk.id, { startTime: e.target.value })}
                  className="min-w-0 font-mono-tabular rounded-lg border border-[#E4DDD0] dark:border-[#2A3830] bg-[#FAF8F3] dark:bg-[#111714] px-2 py-1.5 text-xs min-h-[44px]"
                />
                <span className="text-xs text-[#6B7A71]">—</span>
                <input
                  type="time"
                  value={blk.endTime}
                  onChange={(e) => updateTimeBlock('freePeriods', blk.id, { endTime: e.target.value })}
                  className="min-w-0 font-mono-tabular rounded-lg border border-[#E4DDD0] dark:border-[#2A3830] bg-[#FAF8F3] dark:bg-[#111714] px-2 py-1.5 text-xs min-h-[44px]"
                />
                <span className="font-mono-tabular text-[11px] font-medium text-[#1F4E3D] dark:text-[#9BB39E] whitespace-nowrap">
                  ({formatTimeRange12h(blk.startTime, blk.endTime, language)})
                </span>
                <input
                  type="text"
                  value={blk.label}
                  onChange={(e) => updateTimeBlock('freePeriods', blk.id, { label: e.target.value })}
                  className="w-full sm:w-auto sm:flex-1 min-w-0 sm:min-w-[110px] rounded-lg border border-[#E4DDD0] dark:border-[#2A3830] bg-[#FAF8F3] dark:bg-[#111714] px-2.5 py-1.5 text-xs min-h-[44px]"
                />
                <button
                  type="button"
                  onClick={() => removeTimeBlock('freePeriods', blk.id)}
                  aria-label="Remove slot"
                  className="p-2 text-[#C26A4A] hover:bg-[#FDF2EE] dark:hover:bg-[#3A211A] rounded-lg min-h-[44px] min-w-[44px] flex items-center justify-center"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
            ))}
          </div>
        </div>

        <div className="rounded-2xl border border-[#E4DDD0] dark:border-[#2A3830] bg-white dark:bg-[#1A231E] p-5 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-sm font-semibold text-[#1D2923] dark:text-[#F3EFE6]">
              {t('onboarding.busyPeriods')}
            </h3>
            <button
              type="button"
              onClick={() => addTimeBlock('busyPeriods')}
              className="inline-flex items-center gap-1 rounded-lg bg-[#F3EFE6] dark:bg-[#223028] px-3 py-1.5 text-xs font-semibold text-[#526057] dark:text-[#D9E5DC] min-h-[44px]"
            >
              <Plus className="w-3.5 h-3.5" />
              {t('onboarding.addBusyPeriod')}
            </button>
          </div>
          <div className="space-y-2.5">
            {activeRoutine.busyPeriods.length === 0 && (
              <p className="text-xs text-[#6B7A71] dark:text-[#9BB39E]">
                College/work, commute buffers, and lunch hours are excluded automatically. Add extra busy blocks if needed.
              </p>
            )}
            {activeRoutine.busyPeriods.map((blk) => (
              <div
                key={blk.id}
                className="flex flex-wrap items-center gap-2 pb-2 border-b border-[#E4DDD0]/60 dark:border-[#2A3830]/60 last:border-none"
              >
                <input
                  type="time"
                  value={blk.startTime}
                  onChange={(e) => updateTimeBlock('busyPeriods', blk.id, { startTime: e.target.value })}
                  className="min-w-0 font-mono-tabular rounded-lg border border-[#E4DDD0] dark:border-[#2A3830] bg-[#FAF8F3] dark:bg-[#111714] px-2 py-1.5 text-xs min-h-[44px]"
                />
                <span className="text-xs text-[#6B7A71]">—</span>
                <input
                  type="time"
                  value={blk.endTime}
                  onChange={(e) => updateTimeBlock('busyPeriods', blk.id, { endTime: e.target.value })}
                  className="min-w-0 font-mono-tabular rounded-lg border border-[#E4DDD0] dark:border-[#2A3830] bg-[#FAF8F3] dark:bg-[#111714] px-2 py-1.5 text-xs min-h-[44px]"
                />
                <span className="font-mono-tabular text-[11px] font-medium text-[#526057] dark:text-[#B9C5BD] whitespace-nowrap">
                  ({formatTimeRange12h(blk.startTime, blk.endTime, language)})
                </span>
                <input
                  type="text"
                  value={blk.label}
                  onChange={(e) => updateTimeBlock('busyPeriods', blk.id, { label: e.target.value })}
                  className="w-full sm:w-auto sm:flex-1 min-w-0 sm:min-w-[110px] rounded-lg border border-[#E4DDD0] dark:border-[#2A3830] bg-[#FAF8F3] dark:bg-[#111714] px-2.5 py-1.5 text-xs min-h-[44px]"
                />
                <button
                  type="button"
                  onClick={() => removeTimeBlock('busyPeriods', blk.id)}
                  aria-label="Remove busy slot"
                  className="p-2 text-[#C26A4A] hover:bg-[#FDF2EE] dark:hover:bg-[#3A211A] rounded-lg min-h-[44px] min-w-[44px] flex items-center justify-center"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Unavailable days */}
      <div className="rounded-2xl border border-[#E4DDD0] dark:border-[#2A3830] bg-white dark:bg-[#1A231E] p-5">
        <span className="block text-xs font-semibold text-[#1D2923] dark:text-[#F3EFE6] mb-2">
          {t('onboarding.unavailableDays')}
        </span>
        <div className="flex flex-wrap gap-2">
          {[0, 1, 2, 3, 4, 5, 6].map((dIdx) => {
            const active = form.unavailableDays.includes(dIdx);
            return (
              <button
                key={dIdx}
                type="button"
                onClick={() => toggleUnavailableDay(dIdx)}
                className={`rounded-lg px-3.5 py-2 text-xs font-medium min-h-[44px] transition-colors ${
                  active
                    ? 'bg-[#C26A4A] text-white'
                    : 'border border-[#E4DDD0] dark:border-[#2A3830] text-[#526057] dark:text-[#B9C5BD]'
                }`}
              >
                {t(`days.${dIdx}`)}
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );

  // ---------------------------------------------------------------------------
  // Non-Onboarding Mode (Settings Routine Editor)
  // ---------------------------------------------------------------------------
  if (!isOnboarding) {
    return (
      <form onSubmit={(e) => void handleSettingsSubmit(e)} className="space-y-6">
        <div className="space-y-1.5">
          <div className="flex items-center gap-2.5 text-[#1F4E3D] dark:text-[#9BB39E]">
            <CalendarClock className="w-5 h-5" />
            <h2 className="font-display text-xl sm:text-2xl font-semibold text-[#1D2923] dark:text-[#F3EFE6]">
              {t('settings.routineSection')}
            </h2>
          </div>
          <p className="text-sm text-[#526057] dark:text-[#B9C5BD]">{t('onboarding.subtitle')}</p>
        </div>

        {renderScheduleEditorBody()}

        <div className="grid md:grid-cols-2 gap-4 rounded-2xl border border-[#E4DDD0] dark:border-[#2A3830] bg-white dark:bg-[#1A231E] p-5">
          <div>
            <label className="block text-xs font-semibold text-[#1D2923] dark:text-[#F3EFE6] mb-2">
              {t('onboarding.reminderMethod')}
            </label>
            <select
              value={form.reminderMethod === 'email' ? 'email' : 'in_app'}
              onChange={(e) => setForm((prev) => ({ ...prev, reminderMethod: e.target.value as ReminderMethod }))}
              className="w-full rounded-xl border border-[#E4DDD0] dark:border-[#2A3830] bg-[#FAF8F3] dark:bg-[#111714] px-3.5 py-2.5 text-sm text-[#1D2923] dark:text-[#F3EFE6] min-h-[44px]"
            >
              <option value="in_app">{t('onboarding.reminders.in_app')}</option>
              <option value="email">{t('onboarding.reminders.email')}</option>
            </select>
          </div>

          <div className="space-y-2">
            <label className="flex items-center justify-between gap-2 min-h-[44px] cursor-pointer">
              <span className="text-xs font-semibold text-[#1D2923] dark:text-[#F3EFE6]">
                Notification Quiet Hours ({formatTimeRange12h(form.quietHoursStart || '22:30', form.quietHoursEnd || '07:00', language)})
              </span>
              <input
                type="checkbox"
                checked={Boolean(form.quietHoursEnabled)}
                onChange={(e) => setForm((prev) => ({ ...prev, quietHoursEnabled: e.target.checked }))}
                className="w-5 h-5 accent-[#1F4E3D] shrink-0"
              />
            </label>
            <div className="flex items-center gap-2">
              <input
                type="time"
                disabled={!form.quietHoursEnabled}
                value={form.quietHoursStart || '22:30'}
                onChange={(e) => setForm((prev) => ({ ...prev, quietHoursStart: e.target.value }))}
                className="min-w-0 flex-1 font-mono-tabular rounded-xl border border-[#E4DDD0] dark:border-[#2A3830] bg-[#FAF8F3] dark:bg-[#111714] px-3 py-2 text-xs min-h-[44px] disabled:opacity-50"
              />
              <span className="text-xs text-[#6B7A71]">—</span>
              <input
                type="time"
                disabled={!form.quietHoursEnabled}
                value={form.quietHoursEnd || '07:00'}
                onChange={(e) => setForm((prev) => ({ ...prev, quietHoursEnd: e.target.value }))}
                className="min-w-0 flex-1 font-mono-tabular rounded-xl border border-[#E4DDD0] dark:border-[#2A3830] bg-[#FAF8F3] dark:bg-[#111714] px-3 py-2 text-xs min-h-[44px] disabled:opacity-50"
              />
            </div>
          </div>
        </div>

        {savedNote && (
          <div className="rounded-xl bg-[#EBF0EA] dark:bg-[#223028] p-3.5 text-xs font-medium text-[#1F4E3D] dark:text-[#D9E5DC]">
            {savedNote}
          </div>
        )}

        <div className="flex justify-end">
          <button
            type="submit"
            disabled={saving}
            className="inline-flex items-center justify-center gap-2 rounded-xl bg-[#1F4E3D] px-6 py-3 text-sm font-semibold text-[#FAF8F3] hover:bg-[#173B2E] transition-colors min-h-[46px] disabled:opacity-60"
          >
            {saving ? t('common.loading') : t('onboarding.updateRoutine')}
          </button>
        </div>
      </form>
    );
  }

  // ---------------------------------------------------------------------------
  // 4-Step Animated Resumable Onboarding Wizard
  // ---------------------------------------------------------------------------
  const steps = [
    { id: 1, title: 'Profile & Location' },
    { id: 2, title: 'Daily Schedule' },
    { id: 3, title: 'Reminders & Quiet Hours' },
    { id: 4, title: 'Add Plants' },
  ];

  const reminderChoices: Array<{ id: ReminderMethod; title: string; desc: string }> = [
    {
      id: 'in_app',
      title: t('onboarding.reminders.in_app'),
      desc: 'In-app planner queue and local offline browser reminders during your free windows.',
    },
    {
      id: 'email',
      title: t('onboarding.reminders.email'),
      desc: 'Combine your in-app daily planner with email care summaries.',
    },
  ];

  return (
    <div className="space-y-6">
      {/* Header & Progress Stepper */}
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-1">
            <div className="flex items-center gap-2 text-[#1F4E3D] dark:text-[#9BB39E]">
              <Sparkles className="w-4 h-4" />
              <span className="text-xs font-semibold uppercase tracking-wider">
                Step {step} of 4 · Progress Auto-Saved
              </span>
            </div>
            <h1 className="font-display text-2xl sm:text-3xl font-semibold text-[#1D2923] dark:text-[#F3EFE6]">
              {t('onboarding.title')}
            </h1>
          </div>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
          {steps.map((s) => {
            const done = step > s.id;
            const current = step === s.id;
            return (
              <button
                key={s.id}
                type="button"
                disabled={s.id > step}
                onClick={() => {
                  if (s.id <= step) setStep(s.id);
                }}
                className={`flex items-center gap-2.5 rounded-xl border px-3 py-2.5 text-left transition-colors min-h-[46px] ${
                  current
                    ? 'border-[#1F4E3D] bg-[#EBF0EA] dark:bg-[#223028] text-[#1F4E3D] dark:text-[#FAF8F3]'
                    : done
                    ? 'border-[#1F4E3D]/30 bg-white dark:bg-[#1A231E] text-[#1D2923] dark:text-[#F3EFE6]'
                    : 'border-[#E4DDD0] dark:border-[#2A3830] bg-white/50 dark:bg-[#1A231E]/50 text-[#6B7A71] opacity-70'
                }`}
              >
                <span
                  className={`w-6 h-6 rounded-lg flex items-center justify-center text-xs font-mono-tabular font-bold shrink-0 ${
                    current || done
                      ? 'bg-[#1F4E3D] text-[#FAF8F3]'
                      : 'bg-[#F3EFE6] dark:bg-[#111714] text-[#526057]'
                  }`}
                >
                  {done ? <Check className="w-3.5 h-3.5" /> : s.id}
                </span>
                <span className="text-xs font-semibold truncate">{s.title}</span>
              </button>
            );
          })}
        </div>
      </div>

      {wizardError && (
        <div className="rounded-xl bg-[#FDF2EE] dark:bg-[#3A211A] p-3.5 text-xs font-medium text-[#C26A4A]">
          {wizardError}
        </div>
      )}

      <AnimatePresence mode="wait">
        {step === 1 && (
          <motion.div
            key="step-1"
            initial={{ opacity: 0, x: 18 }}
            animate={{ opacity: 1, x: 0 }}
            exit={{ opacity: 0, x: -18 }}
            transition={{ duration: 0.22 }}
            className="rounded-3xl border border-[#E4DDD0] dark:border-[#2A3830] bg-white dark:bg-[#1A231E] p-6 sm:p-8 space-y-6"
          >
            <div className="space-y-1">
              <h2 className="font-display text-xl font-semibold text-[#1D2923] dark:text-[#F3EFE6]">
                Tell us about you & your home climate
              </h2>
              <p className="text-sm text-[#526057] dark:text-[#B9C5BD]">
                This personalizes your greeting, daylight scheduling, and seasonal watering adjustments.
              </p>
            </div>

            <div className="grid sm:grid-cols-2 gap-5">
              <div>
                <label className="block text-xs font-semibold text-[#1D2923] dark:text-[#F3EFE6] mb-1.5">
                  Your Name
                </label>
                <input
                  type="text"
                  required
                  placeholder="e.g., Aarav Sharma"
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  className="w-full rounded-xl border border-[#E4DDD0] dark:border-[#2A3830] bg-[#FAF8F3] dark:bg-[#111714] px-3.5 py-2.5 text-sm text-[#1D2923] dark:text-[#F3EFE6] min-h-[46px]"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-[#1D2923] dark:text-[#F3EFE6] mb-1.5">
                  Timezone
                </label>
                <div className="relative">
                  <Compass className="w-4 h-4 text-[#526057] absolute left-3.5 top-3.5 pointer-events-none" />
                  <select
                    value={timezone}
                    onChange={(e) => setTimezone(e.target.value)}
                    className="w-full rounded-xl border border-[#E4DDD0] dark:border-[#2A3830] bg-[#FAF8F3] dark:bg-[#111714] pl-10 pr-3.5 py-2.5 text-sm text-[#1D2923] dark:text-[#F3EFE6] min-h-[46px]"
                  >
                    {timezoneOptions.map((tz) => (
                      <option key={tz} value={tz}>
                        {tz}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            </div>

            <div className="space-y-2">
              <label className="block text-xs font-semibold text-[#1D2923] dark:text-[#F3EFE6]">
                Home City / Location
              </label>
              <div className="flex flex-col sm:flex-row gap-2.5">
                <div className="relative flex-1">
                  <MapPin className="w-4 h-4 text-[#526057] absolute left-3.5 top-3.5 pointer-events-none" />
                  <input
                    type="text"
                    placeholder="City, State (e.g., Bengaluru, Karnataka)"
                    value={homeCity}
                    onChange={(e) => setHomeCity(e.target.value)}
                    className="w-full rounded-xl border border-[#E4DDD0] dark:border-[#2A3830] bg-[#FAF8F3] dark:bg-[#111714] pl-10 pr-3.5 py-2.5 text-sm text-[#1D2923] dark:text-[#F3EFE6] min-h-[46px]"
                  />
                </div>
                <button
                  type="button"
                  disabled={locating}
                  onClick={handleUseMyLocation}
                  className="inline-flex items-center justify-center gap-2 rounded-xl border border-[#1F4E3D] dark:border-[#9BB39E] px-4 py-2.5 text-xs font-semibold text-[#1F4E3D] dark:text-[#D9E5DC] hover:bg-[#EBF0EA] dark:hover:bg-[#223028] min-h-[46px] whitespace-nowrap disabled:opacity-60"
                >
                  <MapPin className="w-4 h-4" />
                  <span>{locating ? 'Detecting...' : 'Use My Location'}</span>
                </button>
              </div>
              {locationError && (
                <p className="text-xs text-[#C26A4A]">{locationError}</p>
              )}
            </div>

            {onChangeLanguage && (
              <div className="space-y-2">
                <span className="block text-xs font-semibold text-[#1D2923] dark:text-[#F3EFE6]">
                  {t('onboarding.languageStep')}
                </span>
                <div className="flex flex-wrap gap-2">
                  {SUPPORTED_LANGUAGES.map((l) => (
                    <button
                      key={l.code}
                      type="button"
                      onClick={() => onChangeLanguage(l.code)}
                      className={`rounded-xl px-4 py-2 text-xs font-semibold transition-colors min-h-[42px] ${
                        language === l.code
                          ? 'bg-[#1F4E3D] text-[#FAF8F3]'
                          : 'border border-[#E4DDD0] dark:border-[#2A3830] text-[#1D2923] dark:text-[#F3EFE6] hover:bg-[#F3EFE6] dark:hover:bg-[#223028]'
                      }`}
                    >
                      {l.nativeName}
                    </button>
                  ))}
                </div>
              </div>
            )}

            <div className="flex justify-end pt-2">
              <button
                type="button"
                disabled={saving}
                onClick={() => void handleNextStep(2)}
                className="inline-flex items-center gap-2 rounded-xl bg-[#1F4E3D] px-6 py-3 text-sm font-semibold text-[#FAF8F3] hover:bg-[#173B2E] min-h-[46px] disabled:opacity-60"
              >
                <span>{saving ? t('common.loading') : 'Save & Continue'}</span>
                <ArrowRight className="w-4 h-4" />
              </button>
            </div>
          </motion.div>
        )}

        {step === 2 && (
          <motion.div
            key="step-2"
            initial={{ opacity: 0, x: 18 }}
            animate={{ opacity: 1, x: 0 }}
            exit={{ opacity: 0, x: -18 }}
            transition={{ duration: 0.22 }}
            className="space-y-5"
          >
            <div className="rounded-2xl border border-[#E4DDD0] dark:border-[#2A3830] bg-white dark:bg-[#1A231E] p-5 space-y-1">
              <h2 className="font-display text-xl font-semibold text-[#1D2923] dark:text-[#F3EFE6]">
                Build your daily rhythm & free windows
              </h2>
              <p className="text-sm text-[#526057] dark:text-[#B9C5BD]">
                Configure weekday & weekend presets or customize individual days (Sun–Sat) with commute buffers.
              </p>
            </div>

            {renderScheduleEditorBody()}

            <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
              <button
                type="button"
                onClick={() => setStep(1)}
                className="inline-flex items-center gap-2 rounded-xl border border-[#E4DDD0] dark:border-[#2A3830] bg-white dark:bg-[#1A231E] px-5 py-3 text-sm font-semibold min-h-[46px]"
              >
                <ArrowLeft className="w-4 h-4" />
                <span>Back</span>
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={() => void handleNextStep(3)}
                className="inline-flex items-center gap-2 rounded-xl bg-[#1F4E3D] px-6 py-3 text-sm font-semibold text-[#FAF8F3] hover:bg-[#173B2E] min-h-[46px] disabled:opacity-60"
              >
                <span>{saving ? t('common.loading') : 'Save & Continue'}</span>
                <ArrowRight className="w-4 h-4" />
              </button>
            </div>
          </motion.div>
        )}

        {step === 3 && (
          <motion.div
            key="step-3"
            initial={{ opacity: 0, x: 18 }}
            animate={{ opacity: 1, x: 0 }}
            exit={{ opacity: 0, x: -18 }}
            transition={{ duration: 0.22 }}
            className="rounded-3xl border border-[#E4DDD0] dark:border-[#2A3830] bg-white dark:bg-[#1A231E] p-6 sm:p-8 space-y-6"
          >
            <div className="space-y-1">
              <div className="flex items-center gap-2 text-[#1F4E3D] dark:text-[#9BB39E]">
                <Bell className="w-5 h-5" />
                <h2 className="font-display text-xl font-semibold text-[#1D2923] dark:text-[#F3EFE6]">
                  Reminder Style & Quiet Hours
                </h2>
              </div>
              <p className="text-sm text-[#526057] dark:text-[#B9C5BD]">
                Choose how PLANTIFY nudges you when a plant needs watering or care, and protect your sleep hours.
              </p>
            </div>

            <div className="grid sm:grid-cols-2 gap-3.5">
              {reminderChoices.map((choice) => {
                const selected = form.reminderMethod === choice.id;
                return (
                  <button
                    key={choice.id}
                    type="button"
                    onClick={() => setForm((prev) => ({ ...prev, reminderMethod: choice.id }))}
                    className={`rounded-2xl border p-4 text-left transition-colors min-h-[88px] ${
                      selected
                        ? 'border-[#1F4E3D] bg-[#EBF0EA] dark:bg-[#223028]'
                        : 'border-[#E4DDD0] dark:border-[#2A3830] bg-[#FAF8F3] dark:bg-[#111714] hover:border-[#1F4E3D]/50'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-sm font-semibold text-[#1D2923] dark:text-[#F3EFE6]">
                        {choice.title}
                      </span>
                      {selected && <Check className="w-4 h-4 text-[#1F4E3D] dark:text-[#9BB39E] shrink-0" />}
                    </div>
                    <p className="mt-1.5 text-xs text-[#526057] dark:text-[#B9C5BD] leading-relaxed">
                      {choice.desc}
                    </p>
                  </button>
                );
              })}
            </div>

            <div className="rounded-2xl border border-[#E4DDD0] dark:border-[#2A3830] bg-[#FAF8F3] dark:bg-[#111714] p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <MoonStar className="w-5 h-5 text-[#1F4E3D] dark:text-[#9BB39E]" />
                  <div>
                    <h3 className="text-sm font-semibold text-[#1D2923] dark:text-[#F3EFE6]">
                      Notification Quiet Hours
                    </h3>
                    <p className="text-xs text-[#526057] dark:text-[#B9C5BD]">
                      Hold non-urgent reminders silently overnight until morning.
                    </p>
                  </div>
                </div>
                <label className="inline-flex items-center gap-2 cursor-pointer text-xs font-semibold">
                  <input
                    type="checkbox"
                    checked={Boolean(form.quietHoursEnabled)}
                    onChange={(e) => setForm((prev) => ({ ...prev, quietHoursEnabled: e.target.checked }))}
                    className="w-4 h-4 accent-[#1F4E3D]"
                  />
                  <span>{form.quietHoursEnabled ? 'Enabled' : 'Disabled'}</span>
                </label>
              </div>

              {form.quietHoursEnabled && (
                <div className="grid sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs font-medium text-[#526057] dark:text-[#B9C5BD] mb-1">
                      Quiet Hours Start ({formatTime12h(form.quietHoursStart || '22:30', language)})
                    </label>
                    <input
                      type="time"
                      value={form.quietHoursStart || '22:30'}
                      onChange={(e) => setForm((prev) => ({ ...prev, quietHoursStart: e.target.value }))}
                      className="w-full font-mono-tabular rounded-xl border border-[#E4DDD0] dark:border-[#2A3830] bg-white dark:bg-[#1A231E] px-3 py-2 text-sm min-h-[44px]"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-[#526057] dark:text-[#B9C5BD] mb-1">
                      Quiet Hours End ({formatTime12h(form.quietHoursEnd || '07:00', language)})
                    </label>
                    <input
                      type="time"
                      value={form.quietHoursEnd || '07:00'}
                      onChange={(e) => setForm((prev) => ({ ...prev, quietHoursEnd: e.target.value }))}
                      className="w-full font-mono-tabular rounded-xl border border-[#E4DDD0] dark:border-[#2A3830] bg-white dark:bg-[#1A231E] px-3 py-2 text-sm min-h-[44px]"
                    />
                  </div>
                </div>
              )}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
              <button
                type="button"
                onClick={() => setStep(2)}
                className="inline-flex items-center gap-2 rounded-xl border border-[#E4DDD0] dark:border-[#2A3830] px-5 py-3 text-sm font-semibold min-h-[46px]"
              >
                <ArrowLeft className="w-4 h-4" />
                <span>Back</span>
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={() => void handleNextStep(4)}
                className="inline-flex items-center gap-2 rounded-xl bg-[#1F4E3D] px-6 py-3 text-sm font-semibold text-[#FAF8F3] hover:bg-[#173B2E] min-h-[46px] disabled:opacity-60"
              >
                <span>{saving ? t('common.loading') : 'Save & Continue'}</span>
                <ArrowRight className="w-4 h-4" />
              </button>
            </div>
          </motion.div>
        )}

        {step === 4 && (
          <motion.div
            key="step-4"
            initial={{ opacity: 0, x: 18 }}
            animate={{ opacity: 1, x: 0 }}
            exit={{ opacity: 0, x: -18 }}
            transition={{ duration: 0.22 }}
            className="rounded-3xl border border-[#E4DDD0] dark:border-[#2A3830] bg-white dark:bg-[#1A231E] p-6 sm:p-8 space-y-6"
          >
            <div className="space-y-2">
              <div className="flex items-center gap-2 text-[#1F4E3D] dark:text-[#9BB39E]">
                <Sprout className="w-5 h-5" />
                <h2 className="font-display text-2xl font-semibold text-[#1D2923] dark:text-[#F3EFE6]">
                  Ready to add your plants
                </h2>
              </div>
              <p className="text-sm text-[#526057] dark:text-[#B9C5BD] leading-relaxed">
                Your daily routine{homeCity ? ` in ${homeCity}` : ''} is saved. Add your first plant using the AI camera scanner, browse the catalog, or skip and explore your dashboard first.
              </p>
            </div>

            <div className="grid sm:grid-cols-2 gap-4">
              {onFinishWithCatalog && (
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => void handleCompleteOnboarding('catalog')}
                  className="rounded-2xl border-2 border-[#1F4E3D] bg-[#EBF0EA] dark:bg-[#223028] p-5 text-left space-y-2 hover:bg-[#dfe8de] dark:hover:bg-[#293a30] transition-colors min-h-[110px] disabled:opacity-60"
                >
                  <div className="flex items-center gap-2 text-[#1F4E3D] dark:text-[#D9E5DC] font-semibold text-sm">
                    <BookOpen className="w-4 h-4" />
                    <span>Browse Plant Catalog</span>
                  </div>
                  <p className="text-xs text-[#526057] dark:text-[#B9C5BD]">
                    Pick real houseplants &amp; garden plants to save directly to your Supabase collection.
                  </p>
                </button>
              )}

              <button
                type="button"
                disabled={saving}
                onClick={() => void handleCompleteOnboarding('identify')}
                className="rounded-2xl border border-[#E4DDD0] dark:border-[#2A3830] bg-[#FAF8F3] dark:bg-[#111714] p-5 text-left space-y-2 hover:border-[#1F4E3D] transition-colors min-h-[110px] disabled:opacity-60"
              >
                <div className="flex items-center gap-2 text-[#1D2923] dark:text-[#F3EFE6] font-semibold text-sm">
                  <Camera className="w-4 h-4 text-[#1F4E3D] dark:text-[#9BB39E]" />
                  <span>Scan a Plant with AI Vision</span>
                </div>
                <p className="text-xs text-[#526057] dark:text-[#B9C5BD]">
                  Complete setup and jump straight into AI photo identification &amp; live botanical research.
                </p>
              </button>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-[#E4DDD0] dark:border-[#2A3830]">
              <button
                type="button"
                onClick={() => setStep(3)}
                className="inline-flex items-center gap-2 rounded-xl border border-[#E4DDD0] dark:border-[#2A3830] px-5 py-3 text-sm font-semibold min-h-[46px]"
              >
                <ArrowLeft className="w-4 h-4" />
                <span>Back</span>
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={() => void handleCompleteOnboarding('skip')}
                className="inline-flex items-center gap-2 rounded-xl bg-[#1F4E3D] px-6 py-3 text-sm font-semibold text-[#FAF8F3] hover:bg-[#173B2E] min-h-[46px] disabled:opacity-60"
              >
                <span>{saving ? t('common.loading') : 'Skip for Now & Enter PLANTIFY'}</span>
                <ArrowRight className="w-4 h-4" />
              </button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
};
