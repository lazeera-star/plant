import React, { useMemo, useState } from 'react';
import {
  AlertCircle,
  BookOpen,
  Camera,
  CheckCircle2,
  Cloud,
  CloudRain,
  CloudSun,
  Compass,
  Droplets,
  Flame,
  MessageCircle,
  Plus,
  RefreshCw,
  Sparkles,
  Sun,
  Volume2,
  Wind,
} from 'lucide-react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { useTranslation } from 'react-i18next';
import { sanitizeClientErrorMessage } from '../lib/apiClient';
import { getDisplayCommonName } from '../lib/botanicalPlainLanguage';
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
import { formatDateTime12h, formatTime12h } from '../lib/timeFormat';
import type { SupabasePlantRow, SupabaseProfileRow } from '../lib/supabase';
import type {
  CareTask,
  Plant,
  PlantCareProfile,
  PlantHealthEntry,
  SupportedLanguage,
  UserSchedule,
  WeatherAdjustmentRecord,
  WeatherCacheEntry,
} from '../types';
import { CareCardTracker } from './CareCardTracker';
import { EmergencyCaretakerPanel } from './EmergencyCaretakerPanel';
import { LiveWeatherRadarWidget } from './LiveWeatherRadarWidget';
import { PlantImage } from './PlantImage';
import { PostageStampPlantCard } from './PostageStampPlantCard';
import type { PlantImageCacheMeta } from '../hooks/useSupabasePlantify';

interface DashboardViewProps {
  language?: SupportedLanguage;
  plants: Plant[];
  plantRows: SupabasePlantRow[];
  dueTodayPlants: SupabasePlantRow[];
  profileRow: SupabaseProfileRow | null;
  ownerName?: string;
  showOwnerNamePrompt?: boolean;
  careProfiles: Record<string, PlantCareProfile>;
  healthHistory?: PlantHealthEntry[];
  tasks: CareTask[];
  schedule: UserSchedule | null;
  todayStr: string;
  careCard: CareCardState;
  recentCoinBurst: { id: number; coins: number; completedCard: boolean } | null;
  weatherCache?: WeatherCacheEntry | null;
  weatherBusy?: boolean;
  weatherError?: string | null;
  weatherAdjustments?: WeatherAdjustmentRecord[];
  homeCity?: string;
  catalogCount?: number;
  dataError?: string | null;
  onRetryLoad?: () => Promise<unknown>;
  onRefreshWeather?: (opts?: { lat?: number; lon?: number; city?: string; forceRefresh?: boolean }) => Promise<unknown>;
  onChangeLanguage?: (lang: SupportedLanguage) => void;
  onSaveOwnerName?: (fullName: string) => Promise<unknown>;
  onDismissOwnerNamePrompt?: () => void;
  onOpenVoiceHelper?: () => void;
  onOpenPlantHelperDrawer?: () => void;
  onCachePlantImage?: (plantId: string, imageUrl: string, meta?: PlantImageCacheMeta) => void;
  onOpenCatalog?: () => void;
  onNavigate: (view: 'dashboard' | 'plants' | 'identify' | 'planner' | 'calendar' | 'assistant' | 'settings') => void;
  onOpenPlant: (plantId: string) => void;
  onCompleteTask: (task: CareTask) => Promise<void>;
  onWaterPlantWithStamp: (plantId: string, displayName: string) => Promise<void>;
  onReassignRoom: (plantId: string, nextRoomLabel: string) => void;
  onSaveCaretaker: (caretakerName: string, caretakerPhone: string) => Promise<unknown>;
  onRemoveCaretaker?: () => Promise<unknown>;
}

function WeatherConditionIcon({ code, className }: { code: number; className?: string }) {
  if (code >= 51 && code <= 99) return <CloudRain className={className} />;
  if (code === 1 || code === 2) return <CloudSun className={className} />;
  if (code >= 3 && code <= 48) return <Cloud className={className} />;
  return <Sun className={className} />;
}

function getPracticalWeatherTip(weather: WeatherCacheEntry | null | undefined, isHi: boolean): string {
  if (!weather) {
    return isHi
      ? 'अपने शहर का मौसम जोड़ें ताकि बारिश और गर्मी के अनुसार पानी देने की सलाह मिल सके।'
      : 'Connect your city or GPS to get practical local watering & sun-shade tips.';
  }
  if (weather.currentPrecipitationChance >= 55) {
    return isHi
      ? `बारिश की संभावना (${weather.currentPrecipitationChance}%) है — बालकनी के पौधों को ओवरवॉटरिंग से बचाएँ।`
      : `High rain chance (${weather.currentPrecipitationChance}%) — skip watering outdoor balcony pots today.`;
  }
  if (weather.currentTempC >= 32) {
    return isHi
      ? `तेज़ गर्मी (${weather.currentTempC}°C) — दोपहर की धूप से बचाकर सुबह या शाम में मिट्टी जांचें।`
      : `Warm day (${weather.currentTempC}°C) — check thirsty balcony & windowsill pots before evening.`;
  }
  if (weather.currentHumidity <= 38) {
    return isHi
      ? `हवा सूखी है (नमी ${weather.currentHumidity}%) — पत्तियों वाले इनडोर पौधों के पास पानी की ट्रे रखें।`
      : `Dry air (${weather.currentHumidity}% humidity) — group tropical foliage or mist leaves lightly.`;
  }
  return isHi
    ? `संतुलित मौसम (${weather.currentTempC}°C, नमी ${weather.currentHumidity}%) — सामान्य नियम से पानी देने से पहले मिट्टी की ऊपरी सतह देखें।`
    : `Balanced weather (${weather.currentTempC}°C, ${weather.currentHumidity}% humidity) — touch top 2 cm of soil before watering.`;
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
  healthHistory = [],
  tasks,
  schedule,
  todayStr,
  careCard,
  recentCoinBurst,
  weatherCache,
  weatherBusy = false,
  weatherError,
  weatherAdjustments = [],
  homeCity = '',
  catalogCount = 224,
  dataError,
  onRetryLoad,
  onRefreshWeather,
  onChangeLanguage,
  onSaveOwnerName,
  onDismissOwnerNamePrompt,
  onOpenVoiceHelper,
  onOpenPlantHelperDrawer,
  onCachePlantImage,
  onOpenCatalog,
  onNavigate,
  onOpenPlant,
  onCompleteTask,
  onWaterPlantWithStamp,
  onReassignRoom,
  onSaveCaretaker,
  onRemoveCaretaker,
}) => {
  const { t } = useTranslation();
  const isHi = language === 'hi';
  const reduceMotion = useReducedMotion();

  const [cityInput, setCityInput] = useState(homeCity);
  const [showWeatherForm, setShowWeatherForm] = useState(false);
  const [weatherAlertOpen, setWeatherAlertOpen] = useState(false);
  const [promptNameInput, setPromptNameInput] = useState('');
  const [promptBusy, setPromptBusy] = useState(false);
  const [promptError, setPromptError] = useState<string | null>(null);
  const [activeRoom, setActiveRoom] = useState<RoomFilterId>('all');
  const [filteringSkeleton, setFilteringSkeleton] = useState(false);
  const [wateringId, setWateringId] = useState<string | null>(null);
  const [draggingPlantId, setDraggingPlantId] = useState<string | null>(null);
  const [dropHoverRoom, setDropHoverRoom] = useState<RoomFilterId | null>(null);
  const [roomMovedNotice, setRoomMovedNotice] = useState<string | null>(null);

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

  const filteredPlants = useMemo(
    () => plants.filter((p) => matchesRoomFilter(p.confirmedLocation, activeRoom)),
    [activeRoom, plants],
  );

  const roomCounts = useMemo(() => {
    const map: Record<RoomFilterId, number> = {
      all: plants.length,
      balcony: 0,
      bathroom: 0,
      bedroom: 0,
      hallway: 0,
      kitchen: 0,
      living_room: 0,
    };
    for (const p of plants) {
      for (const opt of ROOM_FILTER_OPTIONS) {
        if (opt.id !== 'all' && matchesRoomFilter(p.confirmedLocation, opt.id)) {
          map[opt.id] += 1;
        }
      }
    }
    return map;
  }, [plants]);

  const handleSelectRoomFilter = (roomId: RoomFilterId) => {
    if (roomId === activeRoom) return;
    setActiveRoom(roomId);
    setFilteringSkeleton(true);
    window.setTimeout(() => setFilteringSkeleton(false), 180);
  };

  const handleDropPlantOnRoom = (e: React.DragEvent, targetRoom: RoomFilterId) => {
    e.preventDefault();
    setDropHoverRoom(null);
    if (targetRoom === 'all') return;
    const droppedPlantId = e.dataTransfer.getData('text/plain') || draggingPlantId;
    if (!droppedPlantId) return;
    const roomMeta = ROOM_FILTER_OPTIONS.find((r) => r.id === targetRoom);
    const nextLocation = roomFilterToDefaultLocation(targetRoom);
    onReassignRoom(droppedPlantId, nextLocation);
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

  const handleUseBrowserGps = () => {
    if (!onRefreshWeather || typeof navigator === 'undefined' || !navigator.geolocation) return;
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        void onRefreshWeather({
          lat: pos.coords.latitude,
          lon: pos.coords.longitude,
          forceRefresh: true,
        });
        setShowWeatherForm(false);
      },
      () => {
        setShowWeatherForm(true);
      },
      { timeout: 8000 },
    );
  };

  const handleCityWeatherFetch = (e: React.FormEvent) => {
    e.preventDefault();
    if (!onRefreshWeather || !cityInput.trim()) return;
    void onRefreshWeather({ city: cityInput.trim(), forceRefresh: true });
    setShowWeatherForm(false);
  };

  const weatherTip = getPracticalWeatherTip(weatherCache, isHi);
  const headerWeatherAlert = useMemo(
    () => evaluateHeaderWeatherAlerts(weatherCache, language),
    [weatherCache, language],
  );

  return (
    <div className="space-y-6">
      {/* Friendly Error Retry Banner */}
      {dataError && (
        <div
          role="alert"
          className="rounded-2xl border border-[#C26A4A]/40 bg-[#FDF2EE] dark:bg-[#3A211A] px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs text-[#8D381F] dark:text-[#F5B09A]"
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

      {/* 1. Greeting Header + Quick Action Bar */}
      <section className="rounded-3xl border border-[#DED7C6] dark:border-[#2A3830] bg-white dark:bg-[#1A231E] p-4 sm:p-6 space-y-3.5">
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
          <div className="space-y-1.5 min-w-0">
            <div className="flex flex-wrap items-center gap-2 text-xs text-[#526057] dark:text-[#9BB39E]">
              <span data-testid="dashboard-owner-greeting">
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
              {headerWeatherAlert.active && (
                <button
                  type="button"
                  onClick={() => setWeatherAlertOpen((v) => !v)}
                  aria-expanded={weatherAlertOpen}
                  data-testid="dashboard-weather-alert-badge"
                  className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[11px] font-semibold min-h-[32px] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#123524] ${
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
                  <span className="whitespace-nowrap">{headerWeatherAlert.badgeLabel}</span>
                </button>
              )}
            </div>
            <h1 className="font-display text-2xl sm:text-3xl font-semibold text-[#123524] dark:text-[#F3EFE6] leading-tight">
              {ownerName.trim()
                ? isHi
                  ? `${ownerName.trim()} का बोटैनिकल संग्रह`
                  : `${ownerName.trim()}'s Botanical Studio`
                : isHi
                ? 'आपके बगीचे की रोज़ाना देखभाल'
                : 'Your Botanical Stamp Collection'}
            </h1>
            <p className="text-xs sm:text-sm text-[#526057] dark:text-[#B9C5BD] max-w-2xl">
              {isHi
                ? 'सरल सामान्य नाम, समय पर पानी देने का अलर्ट, और आवाज़ व फोटो से तुरंत मदद।'
                : 'Everyday plant names first, gentle watering countdowns, and instant camera or voice guidance.'}
            </p>
          </div>

        <div className="flex flex-wrap items-center gap-2">
          <motion.button
            type="button"
            whileTap={reduceMotion ? undefined : { scale: 0.95 }}
            onClick={() => onNavigate('identify')}
            className="inline-flex items-center gap-2 rounded-xl bg-[#123524] px-4 py-2.5 text-xs font-semibold text-[#F7F3E8] hover:bg-[#1B4A33] transition-colors min-h-[44px] whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#123524] focus-visible:ring-offset-2"
          >
            <Camera className="w-4 h-4 shrink-0" />
            <span>{isHi ? 'पौधा स्कैन करें' : 'Scan Plant'}</span>
          </motion.button>

          <motion.button
            type="button"
            whileTap={reduceMotion ? undefined : { scale: 0.95 }}
            onClick={() => {
              if (onOpenPlantHelperDrawer) onOpenPlantHelperDrawer();
              else onNavigate('assistant');
            }}
            className="inline-flex items-center gap-2 rounded-xl border border-[#123524]/25 dark:border-[#9BB39E]/30 bg-[#E4EAD9] dark:bg-[#223028] px-4 py-2.5 text-xs font-semibold text-[#123524] dark:text-[#D9E5DC] hover:bg-[#d8e2c9] dark:hover:bg-[#2a3b31] transition-colors min-h-[44px] whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#123524]"
          >
            <MessageCircle className="w-4 h-4 shrink-0" />
            <span>{isHi ? 'पौधा सहायक से पूछें' : 'Ask Plant Helper'}</span>
          </motion.button>

          {onOpenVoiceHelper && (
            <motion.button
              type="button"
              whileTap={reduceMotion ? undefined : { scale: 0.95 }}
              onClick={onOpenVoiceHelper}
              className="inline-flex items-center gap-1.5 rounded-xl border border-[#DED7C6] dark:border-[#2A3830] bg-[#F7F3E8] dark:bg-[#111714] px-3 py-2.5 text-xs font-semibold text-[#123524] dark:text-[#D9E5DC] hover:bg-[#efe9d8] min-h-[44px] whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#123524]"
            >
              <Volume2 className="w-3.5 h-3.5 shrink-0" />
              <span>{isHi ? 'सुनें' : 'Voice'}</span>
            </motion.button>
          )}

          {onChangeLanguage && (
            <div
              role="group"
              aria-label={isHi ? 'भाषा चुनें' : 'Switch language'}
              className="hidden sm:inline-flex items-center rounded-xl border border-[#DED7C6] dark:border-[#2A3830] bg-[#F7F3E8] dark:bg-[#111714] p-0.5 min-h-[44px]"
            >
              <button
                type="button"
                onClick={() => onChangeLanguage('en')}
                className={`rounded-lg px-2.5 py-1.5 text-xs font-semibold transition-colors min-h-[36px] ${
                  language === 'en'
                    ? 'bg-[#123524] text-[#F7F3E8]'
                    : 'text-[#526057] dark:text-[#B9C5BD] hover:text-[#1D2923]'
                }`}
              >
                EN
              </button>
              <button
                type="button"
                onClick={() => onChangeLanguage('hi')}
                className={`rounded-lg px-2.5 py-1.5 text-xs font-semibold transition-colors min-h-[36px] ${
                  language === 'hi'
                    ? 'bg-[#123524] text-[#F7F3E8]'
                    : 'text-[#526057] dark:text-[#B9C5BD] hover:text-[#1D2923]'
                }`}
              >
                हिन्दी
              </button>
            </div>
          )}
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
              className="self-start sm:self-center shrink-0 rounded-xl bg-[#123524] px-3.5 py-2 text-xs font-semibold text-[#F7F3E8] min-h-[38px]"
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
                setPromptError(isHi ? 'कृपया अपना नाम लिखें।' : 'Please enter your name.');
                return;
              }
              setPromptBusy(true);
              void onSaveOwnerName(trimmed)
                .catch((err) => {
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

      {/* 2. Soft Butter/Amber Weather Card (#F9E8B2) + Practical Care Tip */}
      <section
        aria-label={isHi ? 'स्थानीय मौसम और देखभाल सुझाव' : 'Local Weather & Practical Care Tip'}
        className="rounded-2xl border border-[#E6CE82] dark:border-[#4A3F1F] bg-[#F9E8B2] dark:bg-[#2B2514] p-4 sm:p-5 space-y-3"
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-white/75 dark:bg-[#1D190C] flex items-center justify-center text-[#5A4304] dark:text-[#F6DC8C] shrink-0">
              <WeatherConditionIcon code={weatherCache?.currentWeatherCode ?? 0} className="w-5 h-5" />
            </div>
            <div className="min-w-0 space-y-0.5">
              <div className="flex flex-wrap items-baseline gap-2">
                {weatherCache ? (
                  <>
                    <span className="font-mono-tabular text-lg font-bold text-[#3D2E06] dark:text-[#FAF0CB]">
                      {weatherCache.currentTempC}°C
                    </span>
                    <span className="text-xs font-semibold text-[#4A3806] dark:text-[#F6DC8C]">
                      {weatherCache.currentCondition} · {weatherCache.locationLabel}
                    </span>
                  </>
                ) : (
                  <span className="text-sm font-semibold text-[#3D2E06] dark:text-[#FAF0CB]">
                    {isHi ? 'स्थानीय मौसम सुझाव' : 'Local Garden Weather Tip'}
                  </span>
                )}
              </div>
              <p className="text-xs text-[#4A3806] dark:text-[#E9D79E] leading-relaxed">
                {weatherTip}
              </p>
            </div>
          </div>

          {onRefreshWeather && (
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={handleUseBrowserGps}
                disabled={weatherBusy}
                className="inline-flex items-center gap-1.5 rounded-xl bg-white/80 dark:bg-[#1D190C] px-3 py-1.5 text-xs font-semibold text-[#3D2E06] dark:text-[#F6DC8C] hover:bg-white min-h-[44px] sm:min-h-[36px]"
              >
                <Compass className="w-3.5 h-3.5" />
                <span>GPS</span>
              </button>
              <button
                type="button"
                onClick={() => setShowWeatherForm((v) => !v)}
                className="inline-flex items-center gap-1.5 rounded-xl bg-white/80 dark:bg-[#1D190C] px-3 py-1.5 text-xs font-semibold text-[#3D2E06] dark:text-[#F6DC8C] hover:bg-white min-h-[44px] sm:min-h-[36px]"
              >
                <span>{weatherCache ? (isHi ? 'शहर बदलें' : 'City') : isHi ? 'शहर चुनें' : 'Set city'}</span>
              </button>
              {weatherCache && (
                <button
                  type="button"
                  disabled={weatherBusy}
                  onClick={() => void onRefreshWeather({ forceRefresh: true })}
                  aria-label={isHi ? 'मौसम रिफ्रेश करें' : 'Refresh weather'}
                  className="inline-flex items-center justify-center rounded-xl bg-[#123524] px-2.5 py-1.5 text-xs font-semibold text-[#F7F3E8] min-h-[44px] min-w-[44px] sm:min-h-[36px] sm:min-w-[36px]"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${weatherBusy ? 'animate-spin' : ''}`} />
                </button>
              )}
            </div>
          )}
        </div>

        {showWeatherForm && onRefreshWeather && (
          <form
            onSubmit={handleCityWeatherFetch}
            className="flex flex-wrap items-center gap-2 pt-2 border-t border-[#E6CE82]/80 dark:border-[#4A3F1F]"
          >
            <input
              type="text"
              value={cityInput}
              onChange={(e) => setCityInput(e.target.value)}
              placeholder={isHi ? 'शहर का नाम (जैसे बेंगलुरु, दिल्ली, मुंबई)' : 'Enter city name (e.g. Bengaluru, Mumbai, Pune)'}
              className="flex-1 min-w-0 rounded-xl border border-[#D4BC6A] bg-white/95 dark:bg-[#1D190C] px-3 py-2 text-sm sm:text-xs text-[#1D2923] dark:text-[#F3EFE6] min-h-[44px] sm:min-h-[36px]"
            />
            <button
              type="submit"
              disabled={weatherBusy || !cityInput.trim()}
              className="rounded-xl bg-[#123524] px-4 py-2 text-xs font-semibold text-[#F7F3E8] min-h-[44px] sm:min-h-[36px] disabled:opacity-60"
            >
              {weatherBusy ? (isHi ? 'लोड हो रहा है...' : 'Updating...') : isHi ? 'सहेजें' : 'Update Weather'}
            </button>
          </form>
        )}

        {weatherError && (
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-medium text-[#7C2D12] dark:text-[#FCA5A5]">
            <span>
              {sanitizeClientErrorMessage(
                weatherError,
                isHi ? 'मौसम अभी उपलब्ध नहीं है — फिर कोशिश करें।' : 'Weather forecast is temporarily unavailable.',
              )}
            </span>
            {onRefreshWeather && (
              <button
                type="button"
                onClick={() => void onRefreshWeather({ forceRefresh: true })}
                className="underline font-semibold"
              >
                {isHi ? 'फिर प्रयास करें' : 'Retry'}
              </button>
            )}
          </div>
        )}
      </section>

      {/* 2b. Dedicated Live Weather Radar & Real-Time Storm / Humidity Alerts */}
      <LiveWeatherRadarWidget
        language={language}
        weatherCache={weatherCache}
        weatherBusy={weatherBusy}
        plants={plants}
        onRefreshWeather={onRefreshWeather}
        onRequestGps={handleUseBrowserGps}
        onOpenCityPicker={() => setShowWeatherForm(true)}
      />

      {/* 3. Care Card (12 Stamps + Coins) */}
      <CareCardTracker
        careCard={careCard}
        language={language}
        recentCoinBurst={recentCoinBurst}
      />

      {/* 4. Needs Care Now Banner */}
      <section
        aria-label={isHi ? 'अभी पानी की ज़रूरत वाले पौधे' : 'Needs Care Now'}
        className={`rounded-2xl border p-4 sm:p-5 space-y-3 ${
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
                  ? 'सब पौधे खुश और समय पर हैं!'
                  : 'All caught up for now'}
              </h2>
              <p className="text-xs text-[#526057] dark:text-[#B9C5BD]">
                {needsCareNowList.length > 0
                  ? isHi
                    ? 'आज या पहले से बाकी पौधों को एक टैप में पानी दें और स्टैम्प पाएँ।'
                    : 'Water overdue or due-today plants in one tap to collect your next stamp.'
                  : isHi
                  ? 'आज के सभी पानी और देखभाल कार्य समय पर हैं।'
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
          <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
            {needsCareNowList.slice(0, 6).map(({ plant, task, countdown, displayName }) => (
              <div
                key={plant.id}
                className="plant-card-elevate-subtle rounded-xl border border-[#E4DDD0] dark:border-[#3B2B25] hover:border-[#C26A4A]/55 dark:hover:border-[#C26A4A]/65 bg-white dark:bg-[#1A231E] px-3 py-2.5 flex items-center justify-between gap-2.5"
              >
                <button
                  type="button"
                  onClick={() => onOpenPlant(plant.id)}
                  className="text-left min-w-0 flex-1"
                >
                  <p className="text-xs font-semibold text-[#1D2923] dark:text-[#F3EFE6] truncate">
                    {displayName}
                  </p>
                  <p className="text-[11px] font-mono-tabular text-[#B34B2D] dark:text-[#F4A088]">
                    {countdown.badgeLabel}
                    {task?.recommendedTime ? ` · ${formatTime12h(task.recommendedTime, language)}` : ''} ·{' '}
                    {plant.confirmedLocation}
                  </p>
                </button>
                <motion.button
                  type="button"
                  whileTap={reduceMotion ? undefined : { scale: 0.94 }}
                  disabled={wateringId === plant.id}
                  onClick={() => void handleWater(plant.id, displayName)}
                  className="inline-flex items-center gap-1 rounded-lg bg-[#123524] px-3 py-2 text-xs sm:text-[11px] font-semibold text-[#F7F3E8] hover:bg-[#1B4A33] disabled:opacity-60 min-h-[44px] sm:min-h-[36px] shrink-0"
                >
                  <Droplets className="w-3.5 h-3.5 sm:w-3 sm:h-3" />
                  <span>{isHi ? 'पानी दें' : 'Water'}</span>
                </motion.button>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* 5. Room Filter Pills + Drag-and-Drop Targets + Postage Stamp Collection */}
      <section className="space-y-4">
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

          <div className="flex items-center gap-2">
            {onOpenCatalog && (
              <button
                type="button"
                onClick={onOpenCatalog}
                className="inline-flex items-center gap-1.5 rounded-xl border border-[#CBD5BC] dark:border-[#2A3830] bg-white dark:bg-[#1A231E] px-3 py-2 text-xs font-semibold text-[#123524] dark:text-[#D9E5DC] hover:bg-[#E4EAD9]/60 min-h-[38px]"
              >
                <BookOpen className="w-3.5 h-3.5" />
                <span>{isHi ? `कैटलॉग (${catalogCount}+)` : `Catalog (${catalogCount}+)`}</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => onNavigate('plants')}
              className="inline-flex items-center gap-1 text-xs font-semibold text-[#123524] dark:text-[#A9CBB2] hover:underline whitespace-nowrap min-h-[38px] px-1"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>{isHi ? 'सभी देखें' : 'View All'}</span>
            </button>
          </div>
        </div>

        {/* Interactive Room Filter Pills (Also Drop Targets for Reassigning Plant Room) */}
        <div
          role="tablist"
          aria-label={isHi ? 'कमरे के अनुसार फ़िल्टर करें' : 'Filter plants by room'}
          className="flex flex-nowrap sm:flex-wrap items-center gap-2 overflow-x-auto no-scrollbar pb-1 -mx-1 px-1"
        >
          {ROOM_FILTER_OPTIONS.map((room) => {
            const active = activeRoom === room.id;
            const isDropTarget = dropHoverRoom === room.id && room.id !== 'all';
            const count = roomCounts[room.id] ?? 0;

            return (
              <motion.button
                key={room.id}
                type="button"
                role="tab"
                aria-selected={active}
                whileTap={reduceMotion ? undefined : { scale: 0.96 }}
                onClick={() => handleSelectRoomFilter(room.id)}
                onDragOver={(e) => {
                  if (room.id === 'all') return;
                  e.preventDefault();
                  setDropHoverRoom(room.id);
                }}
                onDragLeave={() => {
                  if (dropHoverRoom === room.id) setDropHoverRoom(null);
                }}
                onDrop={(e) => handleDropPlantOnRoom(e, room.id)}
                className={`shrink-0 inline-flex items-center gap-1.5 rounded-xl border px-3.5 py-2 text-xs font-semibold transition-all min-h-[44px] sm:min-h-[38px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#123524] ${
                  isDropTarget
                    ? 'border-[#123524] bg-[#F9E8B2] text-[#123524] scale-105 shadow-sm'
                    : active
                    ? 'border-[#123524] bg-[#123524] text-[#F7F3E8]'
                    : 'border-[#D8DEC9] dark:border-[#2A3830] bg-white dark:bg-[#1A231E] text-[#2B4334] dark:text-[#C5D5CA] hover:bg-[#E4EAD9]/70 dark:hover:bg-[#223028]'
                }`}
              >
                <span>{isHi ? room.labelHi : room.labelEn}</span>
                <span
                  className={`font-mono-tabular text-[10px] rounded-md px-1.5 py-0.5 ${
                    active
                      ? 'bg-white/15 text-[#F7F3E8]'
                      : 'bg-[#F7F3E8] dark:bg-[#111714] text-[#526057] dark:text-[#9BB39E]'
                  }`}
                >
                  {count}
                </span>
              </motion.button>
            );
          })}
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

        {/* Warm Cream & Sage Skeleton Loaders during Room Filtering */}
        {filteringSkeleton ? (
          <div aria-busy="true" className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5 animate-pulse">
            {[0, 1, 2].map((idx) => (
              <div key={idx} className="stamp-card-perforated h-[488px] sm:h-[468px]">
                <div className="rounded-xl bg-[#E4EAD9]/80 dark:bg-[#1C2922] h-full p-4 space-y-3">
                  <div className="h-4 w-28 rounded bg-[#CBD5BC] dark:bg-[#2C3E34]" />
                  <div className="h-44 w-full rounded-xl bg-[#F7F3E8] dark:bg-[#141E18]" />
                  <div className="h-5 w-2/3 rounded bg-[#CBD5BC] dark:bg-[#2C3E34]" />
                  <div className="h-4 w-1/2 rounded bg-[#CBD5BC]/70 dark:bg-[#2C3E34]/70" />
                </div>
              </div>
            ))}
          </div>
        ) : filteredPlants.length === 0 ? (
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
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5">
            {filteredPlants.map((p) => (
              <PostageStampPlantCard
                key={p.id}
                plant={p}
                rawRow={plantRows.find((r) => r.id === p.id)}
                careProfile={careProfiles[p.id]}
                careTask={tasks.find((tk) => tk.plantId === p.id && tk.taskType === 'watering') || tasks.find((tk) => tk.plantId === p.id)}
                healthEntries={healthHistory}
                todayStr={today}
                language={language}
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

      {/* 6. Secondary Row: Today's Queue + Forecast Snapshot */}
      <div className="grid lg:grid-cols-12 gap-6">
        <section className="lg:col-span-6 rounded-2xl border border-[#DED7C6] dark:border-[#2A3830] bg-white dark:bg-[#1A231E] p-5 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <h2 className="font-display text-lg font-semibold text-[#1D2923] dark:text-[#F3EFE6]">
              {t('dashboard.todaysTasks')}
            </h2>
            <button
              type="button"
              onClick={() => onNavigate('planner')}
              className="text-xs font-semibold text-[#123524] dark:text-[#9BB39E] hover:underline whitespace-nowrap"
            >
              {t('dashboard.viewPlanner')}
            </button>
          </div>

          {todaysTasks.length === 0 ? (
            <div className="py-7 text-center space-y-1">
              <p className="text-sm font-medium text-[#1D2923] dark:text-[#F3EFE6]">
                {isHi ? 'आज के सभी काम पूरे हैं' : 'All caught up for today'}
              </p>
              <p className="text-xs text-[#526057] dark:text-[#B9C5BD]">
                {isHi ? 'अगले देखभाल कार्य समय पर यहाँ दिखेंगे।' : 'No overdue watering or care tasks right now.'}
              </p>
            </div>
          ) : (
            <div className="divide-y divide-[#E4DDD0]/70 dark:divide-[#2A3830]/70">
              {todaysTasks.slice(0, 5).map((task) => {
                const matchedPlant = plants.find((pl) => pl.id === task.plantId);
                const taskPlantName = getDisplayCommonName(
                  matchedPlant?.localizedCommonName || task.plantName,
                  matchedPlant?.scientificName,
                  language,
                );
                return (
                  <div key={task.id} className="py-3 flex items-center justify-between gap-3">
                    <div className="flex items-center gap-3 min-w-0">
                      <PlantImage
                        commonName={taskPlantName}
                        scientificName={matchedPlant?.scientificName}
                        userPhotoUrl={
                          (task.plantPhoto || matchedPlant?.photoDataUrl)?.startsWith('data:image/') ||
                          (task.plantPhoto || matchedPlant?.photoDataUrl)?.includes('/storage/')
                            ? task.plantPhoto || matchedPlant?.photoDataUrl
                            : undefined
                        }
                        catalogImageUrl={
                          !(
                            (task.plantPhoto || matchedPlant?.photoDataUrl)?.startsWith('data:image/') ||
                            (task.plantPhoto || matchedPlant?.photoDataUrl)?.includes('/storage/')
                          )
                            ? task.plantPhoto || matchedPlant?.photoDataUrl
                            : undefined
                        }
                        category={matchedPlant?.plantCategory}
                        alt={taskPlantName}
                        aspectClassName="aspect-square"
                        className="w-10 h-10 rounded-xl shrink-0"
                        onResolvedImage={(res) => onCachePlantImage?.(task.plantId, res.imageUrl, res)}
                      />
                      <div className="min-w-0">
                        <button
                          type="button"
                          onClick={() => onOpenPlant(task.plantId)}
                          className="text-sm font-semibold text-[#1D2923] dark:text-[#F3EFE6] hover:underline truncate block text-left"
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
                      onClick={() => void onCompleteTask(task)}
                      className="inline-flex items-center gap-1.5 rounded-xl bg-[#E4EAD9] dark:bg-[#223028] px-3 py-2 text-xs font-semibold text-[#123524] dark:text-[#D9E5DC] hover:bg-[#d7e1c7] shrink-0 min-h-[44px] sm:min-h-[38px]"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      <span>{isHi ? 'पानी दें' : 'Water'}</span>
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </section>

        <section className="lg:col-span-6 rounded-2xl border border-[#DED7C6] dark:border-[#2A3830] bg-white dark:bg-[#1A231E] p-5 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h2 className="font-display text-lg font-semibold text-[#1D2923] dark:text-[#F3EFE6]">
                {weatherCache
                  ? `${isHi ? 'मौसम विवरण' : 'Weather Metrics'} · ${weatherCache.locationLabel}`
                  : isHi
                  ? '7-दिन का बगीचा मौसम'
                  : 'Garden Weather Metrics'}
              </h2>
              <p className="text-xs text-[#526057] dark:text-[#9BB39E]">
                {weatherCache
                  ? `Open-Meteo · ${formatDateTime12h(weatherCache.fetchedAt, language)}`
                  : isHi
                  ? 'तापमान, नमी और बारिश की जानकारी।'
                  : 'Temperature, humidity, rain probability, and UV exposure.'}
              </p>
            </div>
            <span className="font-mono-tabular text-xs font-semibold text-[#123524] dark:text-[#9BB39E]">
              {dueTodayPlants.length} {isHi ? 'आज बाकी' : 'due today'}
            </span>
          </div>

          {weatherCache ? (
            <div className="space-y-3">
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                <div className="rounded-xl bg-[#F7F3E8] dark:bg-[#111714] p-3">
                  <p className="text-[11px] text-[#526057] dark:text-[#9BB39E]">
                    {isHi ? 'तापमान' : 'Temp'}
                  </p>
                  <p className="mt-0.5 font-mono-tabular text-lg font-semibold text-[#1D2923] dark:text-[#F3EFE6]">
                    {weatherCache.currentTempC}°C
                  </p>
                </div>
                <div className="rounded-xl bg-[#F7F3E8] dark:bg-[#111714] p-3">
                  <p className="text-[11px] text-[#526057] dark:text-[#9BB39E]">
                    {isHi ? 'नमी' : 'Humidity'}
                  </p>
                  <p className="mt-0.5 font-mono-tabular text-lg font-semibold text-[#1D2923] dark:text-[#F3EFE6]">
                    {weatherCache.currentHumidity}%
                  </p>
                </div>
                <div className="rounded-xl bg-[#F7F3E8] dark:bg-[#111714] p-3">
                  <p className="text-[11px] text-[#526057] dark:text-[#9BB39E]">
                    {isHi ? 'बारिश' : 'Rain'}
                  </p>
                  <p className="mt-0.5 font-mono-tabular text-lg font-semibold text-[#123524] dark:text-[#9BB39E]">
                    {weatherCache.currentPrecipitationChance}%
                  </p>
                </div>
                <div className="rounded-xl bg-[#F7F3E8] dark:bg-[#111714] p-3">
                  <p className="text-[11px] text-[#526057] dark:text-[#9BB39E]">UV</p>
                  <p className="mt-0.5 font-mono-tabular text-lg font-semibold text-[#C26A4A]">
                    {weatherCache.currentUvIndex}
                  </p>
                </div>
              </div>

              {weatherAdjustments.length > 0 && (
                <div className="rounded-xl bg-[#E4EAD9]/60 dark:bg-[#223028]/70 px-3.5 py-2.5 space-y-1">
                  <p className="text-xs font-semibold text-[#123524] dark:text-[#D9E5DC] flex items-center gap-1.5">
                    <Wind className="w-3.5 h-3.5 shrink-0" />
                    <span>{isHi ? 'मौसम के अनुसार बदलाव' : 'Weather Care Adjustments'}</span>
                  </p>
                  {weatherAdjustments.slice(0, 2).map((adj) => (
                    <p key={adj.id} className="text-xs text-[#1D2923] dark:text-[#F3EFE6]">
                      <span className="font-semibold">
                        {getDisplayCommonName(adj.plantName, undefined, language)}:
                      </span>{' '}
                      {getLocalizedAdjustmentReason(adj, language)}
                    </p>
                  ))}
                </div>
              )}
            </div>
          ) : (
            <div className="py-5 text-center text-xs text-[#526057] dark:text-[#B9C5BD]">
              {isHi
                ? 'मौसम डेटा जोड़ने के लिए ऊपर मौसम कार्ड में "शहर चुनें" या "GPS" दबाएँ।'
                : 'Use "Set city" or "GPS" in the weather banner above to load live metrics.'}
            </div>
          )}
        </section>
      </div>

      {/* 7. Emergency Caretaker WhatsApp Handoff */}
      <EmergencyCaretakerPanel
        profileRow={profileRow}
        ownerName={ownerName}
        dueTodayPlants={dueTodayPlants}
        today={today}
        onSaveCaretaker={onSaveCaretaker}
        onRemoveCaretaker={onRemoveCaretaker}
      />
    </div>
  );
};
