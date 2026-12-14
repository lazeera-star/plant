import { useEffect, useRef, useState } from 'react';
import {
  BookOpen,
  Calendar,
  CalendarCheck2,
  Camera,
  CloudRain,
  Globe,
  Home,
  Leaf,
  LogOut,
  MessageCircle,
  Mic,
  Settings,
  Sprout,
  SunMoon,
  ThermometerSun,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { ApiDebugPanel } from './components/ApiDebugPanel';
import { AuthGate } from './components/AuthGate';
import { CalendarView } from './components/CalendarView';
import { DailyPlannerView } from './components/DailyPlannerView';
import { DashboardView } from './components/DashboardView';
import { EmergencyCaretakerPanel } from './components/EmergencyCaretakerPanel';
import { IdentifyPlantView } from './components/IdentifyPlantView';
import { OfflineIndicator, OfflineSyncStatusBadge, PWAInstallButton } from './components/PWAInstallButton';
import { PlantAssistantView } from './components/PlantAssistantView';
import { PlantHelperDrawer } from './components/PlantHelperDrawer';
import { PlantProfileView } from './components/PlantProfileView';
import { PlantsCollectionView } from './components/PlantsCollectionView';
import { SettingsSecurityView } from './components/SettingsSecurityView';
import { VoiceAssistantModal } from './components/VoiceAssistantModal';
import { WaterUndoToast, type WaterToastPayload } from './components/WaterUndoToast';
import { useCareCardGamification } from './hooks/useCareCardGamification';
import {
  useSupabasePlantify,
  type ScheduleUndoSnapshot,
  type WaterUndoSnapshot,
} from './hooks/useSupabasePlantify';
import i18n, { SUPPORTED_LANGUAGES, applyDocumentLanguage } from './i18n';
import { sanitizeClientErrorMessage } from './lib/apiClient';
import { getDisplayCommonName } from './lib/botanicalPlainLanguage';
import type { StampAwardReceipt } from './lib/careGamification';
import { formatTimeInTimezone } from './lib/scheduler';
import { evaluateHeaderWeatherAlerts } from './lib/smartWateringEngine';
import { requireSupabaseClient } from './lib/supabase';
import { formatTime12h } from './lib/timeFormat';
import type { CareTask, SupportedLanguage, ThemePreference } from './types';

type NavView =
  | 'dashboard'
  | 'plants'
  | 'identify'
  | 'planner'
  | 'calendar'
  | 'assistant'
  | 'settings';

const STORAGE_LANG_KEY = 'plantify_lang';
const STORAGE_THEME_KEY = 'plantify_theme';

type UndoContext =
  | {
      kind: 'water';
      snapshot: WaterUndoSnapshot;
      stampReceipt?: StampAwardReceipt;
    }
  | {
      kind: 'schedule';
      snapshot: ScheduleUndoSnapshot;
    };

function getInitialLanguage(): SupportedLanguage {
  if (typeof window === 'undefined') return 'en';
  const stored = window.localStorage.getItem(STORAGE_LANG_KEY);
  if (stored === 'en' || stored === 'hi') {
    return stored;
  }
  return 'en';
}

function getInitialTheme(): ThemePreference {
  if (typeof window === 'undefined') return 'system';
  const stored = window.localStorage.getItem(STORAGE_THEME_KEY);
  if (stored === 'system' || stored === 'light' || stored === 'dark') {
    return stored;
  }
  return 'system';
}

export default function App() {
  const { t } = useTranslation();
  const data = useSupabasePlantify();
  const { careCard, awardWaterStamp, undoStampReceipt } = useCareCardGamification(data.user?.id);

  const [activeView, setActiveView] = useState<NavView>('dashboard');
  const [selectedPlantId, setSelectedPlantId] = useState<string | null>(null);
  const [catalogOpen, setCatalogOpen] = useState(false);
  const [language, setLanguage] = useState<SupportedLanguage>(getInitialLanguage);
  const [theme, setTheme] = useState<ThemePreference>(getInitialTheme);
  const [plannerBanner, setPlannerBanner] = useState<string | null>(null);
  const [voiceModalOpen, setVoiceModalOpen] = useState(false);
  const [helperDrawerOpen, setHelperDrawerOpen] = useState(false);

  const [recentCoinBurst, setRecentCoinBurst] = useState<{
    id: number;
    coins: number;
    completedCard: boolean;
  } | null>(null);
  const [waterToast, setWaterToast] = useState<WaterToastPayload | null>(null);
  const [headerNow, setHeaderNow] = useState(() => new Date());
  const undoContextRef = useRef<UndoContext | null>(null);
  const toastTimerRef = useRef<number | null>(null);

  useEffect(() => {
    if (data.profile?.language) {
      setLanguage(data.profile.language);
      window.localStorage.setItem(STORAGE_LANG_KEY, data.profile.language);
    }
    if (data.profile?.theme) {
      setTheme(data.profile.theme);
      window.localStorage.setItem(STORAGE_THEME_KEY, data.profile.theme);
    }
  }, [data.profile?.language, data.profile?.theme]);

  useEffect(() => {
    void i18n.changeLanguage(language);
    applyDocumentLanguage(language);
  }, [language]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const apply = () => {
      const isDark = theme === 'dark' || (theme === 'system' && mq.matches);
      document.documentElement.classList.toggle('dark', isDark);
    };
    apply();
    mq.addEventListener('change', apply);
    return () => mq.removeEventListener('change', apply);
  }, [theme]);

  useEffect(() => {
    const clockTimer = window.setInterval(() => setHeaderNow(new Date()), 30_000);
    return () => {
      window.clearInterval(clockTimer);
      if (toastTimerRef.current) {
        window.clearTimeout(toastTimerRef.current);
      }
    };
  }, []);

  const handleLanguageChange = async (lang: SupportedLanguage) => {
    setLanguage(lang);
    if (typeof window !== 'undefined') {
      window.localStorage.setItem(STORAGE_LANG_KEY, lang);
    }
    if (data.user) {
      await data.saveLanguage(lang);
    }
  };

  const handleThemeChange = async (nextTheme: ThemePreference) => {
    setTheme(nextTheme);
    if (typeof window !== 'undefined') {
      window.localStorage.setItem(STORAGE_THEME_KEY, nextTheme);
    }
    if (data.user) {
      await data.saveTheme(nextTheme);
    }
  };

  const handleNavigate = (view: NavView) => {
    setSelectedPlantId(null);
    setCatalogOpen(false);
    setActiveView(view);
  };

  const handleOpenPlant = (plantId: string) => {
    setCatalogOpen(false);
    setSelectedPlantId(plantId);
    setActiveView('plants');
  };

  const handleOpenCatalog = () => {
    setSelectedPlantId(null);
    setActiveView('plants');
    setCatalogOpen(true);
  };

  const showUndoToast = (payload: Omit<WaterToastPayload, 'id'>, ctx: UndoContext | null) => {
    const toastId = Date.now();
    undoContextRef.current = ctx;
    setWaterToast({
      ...payload,
      id: toastId,
      undoing: false,
    });
    if (toastTimerRef.current) {
      window.clearTimeout(toastTimerRef.current);
    }
    toastTimerRef.current = window.setTimeout(() => {
      setWaterToast(null);
    }, 6500);
    return toastId;
  };

  const handleWaterPlantWithStamp = async (plantId: string, displayName?: string) => {
    const snapshot = await data.waterPlantWithUndo(plantId);
    if (!snapshot) return;
    const receipt = awardWaterStamp();
    const label = displayName || snapshot.plantName;
    const toastId = showUndoToast(
      {
        kind: 'water',
        plantName: label,
        coinsAwarded: receipt.coinsAwarded,
        completedCardNow: receipt.completedCardNow,
        canUndo: true,
      },
      {
        kind: 'water',
        snapshot,
        stampReceipt: receipt,
      },
    );

    setRecentCoinBurst({
      id: toastId,
      coins: receipt.coinsAwarded,
      completedCard: receipt.completedCardNow,
    });
    window.setTimeout(() => {
      setRecentCoinBurst((curr) => (curr?.id === toastId ? null : curr));
    }, 1800);
  };

  const handleSkipTaskWithUndo = async (task: CareTask) => {
    const snapshot = await data.skipPlantTask(task.plantId);
    if (!snapshot) return;
    const label = getDisplayCommonName(task.plantName, undefined, language);
    showUndoToast(
      {
        kind: 'schedule',
        plantName: label,
        message:
          language === 'hi'
            ? `${label} के लिए इस बार पानी छोड़ा गया`
            : `Skipped watering cycle for ${label}`,
        canUndo: true,
      },
      { kind: 'water', snapshot },
    );
  };

  const handleCompleteCareTask = async (task: CareTask) => {
    if (task.taskType === 'watering') {
      await handleWaterPlantWithStamp(task.plantId, task.plantName);
      return;
    }
    const res = await data.completeCareTask(task);
    const label = getDisplayCommonName(task.plantName, undefined, language);
    const typeLabel = t(`taskTypes.${task.taskType}`);
    const nextDate = res.nextDueDate || '';
    showUndoToast(
      {
        kind: 'schedule',
        plantName: label,
        message:
          language === 'hi'
            ? `${label} · ${typeLabel} पूर्ण${nextDate ? ` (अगला: ${nextDate})` : ''}`
            : `${label} · ${typeLabel} done${nextDate ? ` (next: ${nextDate})` : ''}`,
        canUndo: false,
      },
      null,
    );
  };

  const handleRescheduleWithUndo = async (
    task: CareTask,
    newDate: string,
    newTime?: string,
    snoozed?: boolean,
    snoozeLabel?: string,
  ) => {
    const snapshot = await data.snoozeCareTask(
      task,
      newDate,
      newTime,
      snoozed,
      snoozeLabel,
    );
    const label = getDisplayCommonName(task.plantName, undefined, language);
    const time12 = formatTime12h(newTime || task.recommendedTime, language);
    showUndoToast(
      {
        kind: 'schedule',
        plantName: label,
        message: snoozed
          ? language === 'hi'
            ? `${label} को ${newDate} · ${time12} पर स्नूज़ किया गया`
            : `Snoozed ${label} to ${newDate} · ${time12}`
          : language === 'hi'
          ? `${label} का समय बदला: ${newDate} · ${time12}`
          : `Rescheduled ${label} to ${newDate} · ${time12}`,
        canUndo: Boolean(snapshot),
      },
      snapshot ? { kind: 'schedule', snapshot } : null,
    );
  };

  const handleKeepOriginalScheduleWithUndo = async (task: CareTask) => {
    const originalDate = task.originalScheduledDate || task.scheduledDate;
    const snapshot = await data.keepOriginalSchedule(task.plantId, originalDate);
    if (!snapshot) return;
    const label = getDisplayCommonName(task.plantName, undefined, language);
    showUndoToast(
      {
        kind: 'schedule',
        plantName: label,
        message:
          language === 'hi'
            ? `${label} के लिए मूल समय (${originalDate}) रखा गया`
            : `Kept original schedule for ${label} (${originalDate})`,
        canUndo: true,
      },
      { kind: 'schedule', snapshot },
    );
  };

  const handleReplan14Days = async () => {
    const summary = await data.replanSmartSchedule14Days();
    setPlannerBanner(
      language === 'hi'
        ? `अगले 14 दिनों की योजना अपडेट हुई · ${summary.updatedCount} पौधे, ${summary.adjustmentsCount} मौसम समायोजन।`
        : `Smart 14-day schedule refreshed · ${summary.updatedCount} plant(s), ${summary.adjustmentsCount} weather adjustment(s).`,
    );
  };

  const handleUndoAction = async () => {
    const ctx = undoContextRef.current;
    if (!ctx) return;
    setWaterToast((curr) => (curr ? { ...curr, undoing: true } : null));
    try {
      if (ctx.kind === 'water') {
        await data.undoWaterPlant(ctx.snapshot);
        if (ctx.stampReceipt) {
          undoStampReceipt(ctx.stampReceipt);
        }
      } else {
        await data.undoScheduleChange(ctx.snapshot);
      }
      undoContextRef.current = null;
      setWaterToast(null);
    } catch {
      setWaterToast((curr) => (curr ? { ...curr, undoing: false } : null));
    }
  };

  const renderLoadingSkeleton = () => (
    <div
      aria-busy="true"
      aria-label={t('common.loading')}
      className="min-h-[100dvh] bg-[#F7F3E8] dark:bg-[#111714] px-3.5 sm:px-6 lg:px-8 py-6 px-safe"
    >
      <div className="max-w-6xl mx-auto space-y-6 animate-pulse">
        <div className="h-24 rounded-3xl bg-white dark:bg-[#1A231E] border border-[#DED7C6] dark:border-[#2A3830]" />
        <div className="h-20 rounded-2xl bg-[#F9E8B2]/70 dark:bg-[#2B2514] border border-[#E6CE82] dark:border-[#4A3F1F]" />
        <div className="h-28 rounded-2xl bg-white dark:bg-[#1A231E] border border-[#DED7C6] dark:border-[#2A3830]" />
        <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-5">
          {[0, 1, 2].map((k) => (
            <div key={k} className="stamp-card-perforated">
              <div className="rounded-xl bg-[#E4EAD9] dark:bg-[#1C2922] h-[420px] p-4 space-y-3">
                <div className="h-4 w-28 rounded bg-[#CBD5BC] dark:bg-[#2C3E34]" />
                <div className="h-44 rounded-xl bg-[#F7F3E8] dark:bg-[#141E18]" />
                <div className="h-5 w-3/5 rounded bg-[#CBD5BC] dark:bg-[#2C3E34]" />
                <div className="h-4 w-2/5 rounded bg-[#CBD5BC]/75 dark:bg-[#2C3E34]/75" />
              </div>
            </div>
          ))}
        </div>
      </div>
      <OfflineIndicator />
    </div>
  );

  if (!data.authReady) {
    return renderLoadingSkeleton();
  }

  if (!data.user) {
    return (
      <>
        <AuthGate
          user={data.user}
          language={language}
          onChangeLanguage={(l) => void handleLanguageChange(l)}
          theme={theme}
          onChangeTheme={(tm) => void handleThemeChange(tm)}
          onVerifiedRefresh={async () => {
            const client = requireSupabaseClient();
            await client.auth.getUser();
          }}
        />
        <OfflineIndicator />
      </>
    );
  }

  if (data.loading) {
    return renderLoadingSkeleton();
  }

  const desktopNavItems: Array<{ id: NavView; label: string; icon: typeof Home }> = [
    { id: 'dashboard', label: t('nav.dashboard'), icon: Home },
    { id: 'plants', label: t('nav.myPlants'), icon: Sprout },
    { id: 'identify', label: t('nav.identify'), icon: Camera },
    { id: 'planner', label: language === 'en' ? 'Today & Caretaker' : t('nav.planner'), icon: CalendarCheck2 },
    { id: 'calendar', label: t('nav.calendar'), icon: Calendar },
    { id: 'assistant', label: t('nav.assistant'), icon: MessageCircle },
    { id: 'settings', label: t('nav.settings'), icon: Settings },
  ];

  const selectedPlant = selectedPlantId ? data.plants.find((p) => p.id === selectedPlantId) : undefined;
  const selectedCareProfile = selectedPlant ? data.careProfiles[selectedPlant.id] : undefined;

  const liveClockHHMM = formatTimeInTimezone(headerNow, data.schedule?.timezone);
  const liveTime12h = formatTime12h(liveClockHHMM, language);
  const liveHour = Number(liveClockHHMM.split(':')[0] || 9);
  const mobileGreeting =
    language === 'hi'
      ? liveHour < 12
        ? 'सुप्रभात'
        : liveHour < 17
        ? 'नमस्ते'
        : 'शुभ संध्या'
      : liveHour < 12
      ? 'Good morning'
      : liveHour < 17
      ? 'Good afternoon'
      : 'Good evening';

  const headerWeatherAlert = evaluateHeaderWeatherAlerts(data.weatherCache, language);

  return (
    <div className="min-h-[100dvh] bg-[#F7F3E8] dark:bg-[#111714] text-[#1D2923] dark:text-[#F3EFE6] flex">
      {/* Deep Forest Green Sidebar (#123524) */}
      <aside className="hidden lg:flex w-64 shrink-0 flex-col justify-between bg-[#123524] text-[#F7F3E8] p-5 sticky top-0 h-[100dvh] border-e border-[#0D281B]">
        <div className="space-y-6">
          <button
            type="button"
            onClick={() => handleNavigate('dashboard')}
            className="flex items-center gap-2.5 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#F9E8B2] rounded-xl"
          >
            <div className="w-9 h-9 rounded-xl bg-[#E4EAD9] flex items-center justify-center text-[#123524] shrink-0">
              <Leaf className="w-5 h-5" />
            </div>
            <div>
              <span className="font-display text-lg font-bold tracking-tight block leading-none text-[#F7F3E8]">
                {t('appName')}
              </span>
              <span className="text-[11px] text-[#C4DEC9] truncate max-w-[160px] block">
                {data.ownerName || data.user.email}
              </span>
            </div>
          </button>

          <nav className="space-y-1">
            {desktopNavItems.map((item) => {
              const Icon = item.icon;
              const isActive = activeView === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => handleNavigate(item.id)}
                  className={`w-full flex items-center gap-3 rounded-xl px-3.5 py-2.5 text-sm font-medium transition-colors min-h-[42px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#F9E8B2] ${
                    isActive
                      ? 'bg-[#E4EAD9] text-[#123524] font-semibold shadow-xs'
                      : 'text-[#DFECE1]/85 hover:bg-[#1C4933] hover:text-white'
                  }`}
                >
                  <Icon className="w-4 h-4 shrink-0" />
                  <span className="truncate">{item.label}</span>
                </button>
              );
            })}
          </nav>
        </div>

        <div className="space-y-2.5 pt-4 border-t border-white/15">
          <div className="flex items-center gap-2 rounded-xl border border-white/15 bg-[#0E2B1D] px-3 py-2">
            <Globe className="w-4 h-4 text-[#C4DEC9] shrink-0" />
            <select
              aria-label={t('settings.language')}
              value={language}
              onChange={(e) => void handleLanguageChange(e.target.value as SupportedLanguage)}
              className="w-full bg-transparent text-xs font-medium text-[#F7F3E8] focus:outline-none"
            >
              {SUPPORTED_LANGUAGES.map((l) => (
                <option key={l.code} value={l.code} className="bg-[#123524] text-[#F7F3E8]">
                  {l.nativeName}
                </option>
              ))}
            </select>
          </div>

          <button
            type="button"
            onClick={() => void data.signOut()}
            className="w-full flex items-center gap-2.5 rounded-xl px-3 py-2 text-xs font-medium text-[#F9E8B2] hover:bg-[#1C4933] min-h-[40px]"
          >
            <LogOut className="w-4 h-4 shrink-0" />
            <span>{t('auth.signOut')}</span>
          </button>
        </div>
      </aside>

      {/* Main Column */}
      <div className="flex-1 min-w-0 flex flex-col">
        <header className="sticky top-0 z-30 min-h-[50px] lg:h-14 pt-safe px-safe border-b border-[#DED7C6] dark:border-[#2A3830] bg-[#F7F3E8]/95 dark:bg-[#111714]/95 backdrop-blur-sm px-2.5 sm:px-4 lg:px-8 flex items-center justify-between gap-1.5 sm:gap-2">
          {/* Compact Mobile Header: Brand + Live 12h Time + Greeting */}
          <button
            type="button"
            onClick={() => handleNavigate('dashboard')}
            className="flex items-center gap-1.5 sm:gap-2 min-w-0 lg:hidden text-left min-h-[44px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#123524] rounded-xl"
          >
            <div className="w-7 h-7 sm:w-8 sm:h-8 rounded-lg bg-[#123524] flex items-center justify-center text-[#F7F3E8] shrink-0">
              <Leaf className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
            </div>
            <div className="min-w-0 leading-tight">
              <div className="flex items-center gap-1 sm:gap-1.5">
                <span className="font-display text-xs sm:text-sm font-bold text-[#123524] dark:text-[#F3EFE6] whitespace-nowrap">
                  {t('appName')}
                </span>
                <span aria-hidden="true" className="hidden xs:inline text-xs text-[#526057] dark:text-[#9BB39E]">
                  ·
                </span>
                <span className="font-mono-tabular text-[10px] sm:text-[11px] font-semibold text-[#123524] dark:text-[#A9CBB2] whitespace-nowrap">
                  {liveTime12h}
                </span>
              </div>
              <p data-testid="mobile-header-greeting" className="text-[10px] sm:text-[11px] text-[#526057] dark:text-[#9BB39E] truncate">
                {data.ownerName ? `${mobileGreeting}, ${data.ownerName}` : mobileGreeting}
              </p>
            </div>
          </button>

          <div className="hidden lg:flex items-center gap-2 text-sm font-medium text-[#355342] dark:text-[#B9C5BD] min-w-0">
            <span className="truncate">
              {selectedPlant
                ? getDisplayCommonName(
                    selectedPlant.localizedCommonName || selectedPlant.commonName,
                    selectedPlant.scientificName,
                    language,
                  )
                : desktopNavItems.find((n) => n.id === activeView)?.label}
            </span>
            <span aria-hidden="true">·</span>
            <span className="font-mono-tabular text-xs text-[#526057] dark:text-[#9BB39E] whitespace-nowrap">
              {liveTime12h}
            </span>
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            {headerWeatherAlert.active && (
              <button
                type="button"
                onClick={() => handleNavigate('planner')}
                title={headerWeatherAlert.detailSummary}
                data-testid="top-header-weather-alert"
                className={`hidden sm:inline-flex items-center gap-1.5 rounded-xl border px-2.5 py-1.5 text-xs font-semibold min-h-[36px] transition-colors ${
                  headerWeatherAlert.hasExtremeHeat && !headerWeatherAlert.hasHeavyRain
                    ? 'border-[#C26A4A]/45 bg-[#FDF2EE] dark:bg-[#3A211A] text-[#9A3412] dark:text-[#FCA5A5]'
                    : 'border-[#3B6B82]/45 bg-[#E6F1F5] dark:bg-[#192A33] text-[#1E4B63] dark:text-[#A9D6EC]'
                }`}
              >
                {headerWeatherAlert.hasHeavyRain ? (
                  <CloudRain className="w-3.5 h-3.5 shrink-0" />
                ) : (
                  <ThermometerSun className="w-3.5 h-3.5 shrink-0" />
                )}
                <span className="whitespace-nowrap">{headerWeatherAlert.badgeLabel}</span>
              </button>
            )}
            <div className="hidden sm:inline-flex items-center gap-2">
              <OfflineSyncStatusBadge
                syncState={data.offlineSyncState}
                onSyncNow={data.refreshPlants}
                onOpenSettings={() => handleNavigate('settings')}
              />
              <PWAInstallButton compact />
            </div>

            {/* Voice Assistant ("Explain This to Me") Quick Trigger */}
            <button
              type="button"
              onClick={() => setVoiceModalOpen(true)}
              aria-label={t('voice.buttonLabel')}
              className="hidden md:inline-flex items-center gap-1.5 rounded-xl bg-[#E4EAD9] dark:bg-[#223028] border border-[#123524]/20 dark:border-[#9BB39E]/25 px-2.5 py-1.5 text-xs font-semibold text-[#123524] dark:text-[#D9E5DC] hover:bg-[#d8e2c9] min-h-[36px]"
            >
              <Mic className="w-3.5 h-3.5 shrink-0" />
              <span className="hidden md:inline">{t('voice.buttonLabel')}</span>
            </button>

            <button
              type="button"
              onClick={() =>
                void handleThemeChange(theme === 'dark' ? 'light' : theme === 'light' ? 'system' : 'dark')
              }
              aria-label={t('settings.theme')}
              className="hidden sm:inline-flex items-center gap-1.5 rounded-xl border border-[#DED7C6] dark:border-[#2A3830] bg-white dark:bg-[#1A231E] px-2.5 py-1.5 text-xs font-medium min-h-[36px]"
            >
              <SunMoon className="w-4 h-4" />
              <span className="hidden md:inline">{t(`settings.themes.${theme}`)}</span>
            </button>

            {/* Explicit 2-Language Header Toggle (EN / हिन्दी) */}
            <div
              role="group"
              aria-label={t('settings.language')}
              className="inline-flex items-center rounded-xl border border-[#DED7C6] dark:border-[#2A3830] bg-white dark:bg-[#1A231E] p-0.5 min-h-[44px] sm:min-h-[36px]"
            >
              {SUPPORTED_LANGUAGES.map((l) => {
                const active = language === l.code;
                return (
                  <button
                    key={l.code}
                    type="button"
                    onClick={() => void handleLanguageChange(l.code)}
                    className={`rounded-lg px-2 sm:px-2.5 py-1.5 sm:py-1 text-[11px] sm:text-xs font-semibold transition-colors min-h-[36px] sm:min-h-[30px] whitespace-nowrap ${
                      active
                        ? 'bg-[#123524] text-[#F7F3E8]'
                        : 'text-[#526057] dark:text-[#B9C5BD] hover:text-[#1D2923] dark:hover:text-[#F3EFE6]'
                    }`}
                  >
                    {l.code === 'en' ? 'EN' : l.nativeName}
                  </button>
                );
              })}
            </div>

            <button
              type="button"
              onClick={() => handleNavigate('settings')}
              aria-label={t('nav.settings')}
              className={`lg:hidden inline-flex items-center justify-center rounded-xl border min-h-[44px] min-w-[44px] transition-colors ${
                activeView === 'settings'
                  ? 'border-[#123524] bg-[#123524] text-[#F7F3E8]'
                  : 'border-[#DED7C6] dark:border-[#2A3830] bg-white dark:bg-[#1A231E] text-[#1D2923] dark:text-[#F3EFE6]'
              }`}
            >
              <Settings className="w-4 h-4" />
            </button>
          </div>
        </header>

        <main className="flex-1 w-full max-w-7xl mx-auto px-3 sm:px-6 lg:px-8 px-safe py-4 sm:py-5 lg:py-8 bottom-nav-spacer lg:pb-10 space-y-5 sm:space-y-6">
          <ApiDebugPanel />
          {data.error && activeView !== 'dashboard' && (
            <div className="rounded-xl border border-[#C26A4A]/40 bg-[#FDF2EE] dark:bg-[#3A211A] p-4 text-xs text-[#C26A4A]">
              {sanitizeClientErrorMessage(data.error, 'Something went wrong loading your plants. Please try again.')}
            </div>
          )}

          {selectedPlant && selectedCareProfile ? (
            <PlantProfileView
              plant={selectedPlant}
              profile={selectedCareProfile}
              tasks={data.tasks}
              healthEntries={data.healthHistory}
              language={language}
              onBack={() => setSelectedPlantId(null)}
              onUpdateProfile={async (plantId, plantPatch, profilePatch) => {
                await data.updateRealPlant(plantId, plantPatch, profilePatch);
              }}
              onRefreshResearch={data.refreshPlantResearch}
              onDeletePlant={async (plantId) => {
                await data.deleteRealPlant(plantId);
                setSelectedPlantId(null);
              }}
              onAddHealthEntry={data.addHealthHistoryEntry}
              onToggleHealthResolved={data.toggleHealthResolved}
              onDeleteHealthEntry={data.deleteHealthHistoryEntry}
              onCompleteTask={async (task) => {
                await handleWaterPlantWithStamp(task.plantId, task.plantName);
              }}
              onCachePlantImage={(plantId, url, meta) => void data.cachePlantImageUrl(plantId, url, meta)}
              onAutoFillCareGuide={data.autoFillPlantCareGuide}
            />
          ) : (
            <>
              {activeView === 'dashboard' && (
                <DashboardView
                  language={language}
                  plants={data.plants}
                  plantRows={data.plantRows}
                  dueTodayPlants={data.dueTodayPlants}
                  profileRow={data.profileRow}
                  ownerName={data.ownerName}
                  showOwnerNamePrompt={!data.ownerNamePromptDismissed}
                  careProfiles={data.careProfiles}
                  healthHistory={data.healthHistory}
                  tasks={data.tasks}
                  schedule={data.schedule}
                  todayStr={data.todayYYYYMMDD}
                  careCard={careCard}
                  recentCoinBurst={recentCoinBurst}
                  weatherCache={data.weatherCache}
                  weatherBusy={data.weatherBusy}
                  weatherError={data.weatherError}
                  weatherAdjustments={data.weatherAdjustments}
                  homeCity={data.profile?.homeCity || ''}
                  catalogCount={data.catalogItems.length}
                  dataError={data.error}
                  onRetryLoad={data.refreshPlants}
                  onRefreshWeather={data.refreshWeather}
                  onChangeLanguage={(lang) => void handleLanguageChange(lang)}
                  onSaveOwnerName={data.saveOwnerName}
                  onDismissOwnerNamePrompt={data.dismissOwnerNamePrompt}
                  onOpenVoiceHelper={() => setVoiceModalOpen(true)}
                  onOpenPlantHelperDrawer={() => setHelperDrawerOpen(true)}
                  onCachePlantImage={(plantId, url, meta) => void data.cachePlantImageUrl(plantId, url, meta)}
                  onOpenCatalog={handleOpenCatalog}
                  onNavigate={handleNavigate}
                  onOpenPlant={handleOpenPlant}
                  onCompleteTask={async (task) => {
                    await handleWaterPlantWithStamp(task.plantId, task.plantName);
                  }}
                  onWaterPlantWithStamp={handleWaterPlantWithStamp}
                  onReassignRoom={data.reassignPlantRoom}
                  onSaveCaretaker={data.saveCaretakerDetails}
                  onRemoveCaretaker={data.removeCaretakerDetails}
                />
              )}

              {activeView === 'plants' && (
                <PlantsCollectionView
                  language={language}
                  plants={data.plants}
                  plantRows={data.plantRows}
                  careProfiles={data.careProfiles}
                  tasks={data.tasks}
                  healthHistory={data.healthHistory}
                  todayStr={data.todayYYYYMMDD}
                  catalogOpen={catalogOpen}
                  onOpenCatalog={() => setCatalogOpen(true)}
                  onCloseCatalog={() => setCatalogOpen(false)}
                  catalogItems={data.catalogItems}
                  liveSearchBusy={data.liveSearchBusy}
                  liveSearchError={data.liveSearchError}
                  onClearSearchError={() => data.setLiveSearchError(null)}
                  onSearchCatalog={data.searchAndCachePlantCatalog}
                  onAddMultiplePlants={data.addMultiplePlantsFromCatalog}
                  onSelectPlant={handleOpenPlant}
                  onNavigateIdentify={() => handleNavigate('identify')}
                  onAddRealPlant={data.addRealPlant}
                  onMarkPlantDone={handleWaterPlantWithStamp}
                  onReassignRoom={data.reassignPlantRoom}
                  onCachePlantImage={(plantId, url, meta) => void data.cachePlantImageUrl(plantId, url, meta)}
                  onAutoFillCareGuide={data.autoFillPlantCareGuide}
                />
              )}

              {activeView === 'identify' && (
                <IdentifyPlantView
                  language={language}
                  plants={data.plants}
                  schedule={data.schedule}
                  plantScans={data.plantScans}
                  onAddIdentifiedPlant={data.addIdentifiedPlantFromCamera}
                  onSaveScanRecord={data.savePlantScanRecord}
                  onApplyTreatmentPlan={data.applyDiagnosisTreatmentPlan}
                  onReportWrongScan={data.reportWrongScanResult}
                  onSearchCatalog={data.searchAndCachePlantCatalog}
                  onAutoFillCareGuide={data.autoFillPlantCareGuide}
                  onDoneNavigate={(plantId) => {
                    if (plantId) handleOpenPlant(plantId);
                    else handleNavigate('plants');
                  }}
                  onOpenPlanner={() => handleNavigate('planner')}
                />
              )}

              {activeView === 'planner' && (
                <div className="space-y-6">
                  <EmergencyCaretakerPanel
                    profileRow={data.profileRow}
                    ownerName={data.ownerName}
                    dueTodayPlants={data.dueTodayPlants}
                    today={data.todayYYYYMMDD}
                    onSaveCaretaker={data.saveCaretakerDetails}
                    onRemoveCaretaker={data.removeCaretakerDetails}
                  />
                  <DailyPlannerView
                    language={language}
                    tasks={data.tasks}
                    plants={data.plants}
                    schedule={data.schedule}
                    weatherCache={data.weatherCache}
                    weatherAdjustments={data.weatherAdjustments}
                    replanBusy={data.replanBusy}
                    scheduleBanner={plannerBanner}
                    offlineSyncState={data.offlineSyncState}
                    onDismissBanner={() => setPlannerBanner(null)}
                    onReplan14Days={handleReplan14Days}
                    onSaveRoutine={data.saveRoutine}
                    onOpenCalendar={() => handleNavigate('calendar')}
                    onCompleteTask={async (task) => {
                      await handleWaterPlantWithStamp(task.plantId, task.plantName);
                    }}
                    onSkipTask={handleSkipTaskWithUndo}
                    onRescheduleTask={handleRescheduleWithUndo}
                    onKeepOriginalSchedule={handleKeepOriginalScheduleWithUndo}
                    onCachePlantImage={(plantId, url, meta) => void data.cachePlantImageUrl(plantId, url, meta)}
                    onViewPlant={handleOpenPlant}
                  />
                </div>
              )}

              {activeView === 'calendar' && (
                <CalendarView
                  language={language}
                  tasks={data.calendarTasks}
                  plants={data.plants}
                  careLogs={data.careLogs}
                  schedule={data.schedule}
                  weatherCache={data.weatherCache}
                  replanBusy={data.replanBusy}
                  onReplan14Days={handleReplan14Days}
                  onCompleteTask={handleCompleteCareTask}
                  onSnoozeTask={handleRescheduleWithUndo}
                  onCachePlantImage={(plantId, url, meta) => void data.cachePlantImageUrl(plantId, url, meta)}
                  onViewPlant={handleOpenPlant}
                />
              )}

              {activeView === 'assistant' && (
                <PlantAssistantView
                  language={language}
                  plants={data.plants}
                  careProfiles={data.careProfiles}
                  tasks={data.tasks}
                  healthHistory={data.healthHistory}
                  plantScans={data.plantScans}
                  onNavigateVoiceIntent={(target) => handleNavigate(target)}
                />
              )}

              {activeView === 'settings' && (
                <SettingsSecurityView
                  user={data.user}
                  profile={data.profile}
                  profileRow={data.profileRow}
                  ownerName={data.ownerName}
                  dueTodayPlants={data.dueTodayPlants}
                  todayStr={data.todayYYYYMMDD}
                  language={language}
                  theme={theme}
                  schedule={data.schedule}
                  onSaveOwnerName={data.saveOwnerName}
                  onChangeLanguage={handleLanguageChange}
                  onChangeTheme={handleThemeChange}
                  onSaveRoutine={data.saveRoutine}
                  onSaveCaretaker={data.saveCaretakerDetails}
                  onRemoveCaretaker={data.removeCaretakerDetails}
                  onExportData={data.exportPersonalData}
                  onDeleteAccount={data.deleteMyAccount}
                  onSignOut={data.signOut}
                  onSignOutAll={data.signOutAll}
                />
              )}
            </>
          )}
        </main>
      </div>

      {/* Fixed Mobile Bottom Navigation (Home, Catalog, Scan, Today, Helper) */}
      <nav
        aria-label="Mobile Navigation"
        className="lg:hidden fixed bottom-0 inset-x-0 z-30 pb-safe px-safe border-t border-[#DED7C6] dark:border-[#2A3830] bg-white/95 dark:bg-[#1A231E]/95 backdrop-blur-md grid grid-cols-5 items-center px-1"
      >
        <button
          type="button"
          onClick={() => {
            setHelperDrawerOpen(false);
            handleNavigate('dashboard');
          }}
          className={`relative flex flex-col items-center justify-center min-h-[52px] gap-0.5 text-[11px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#123524] rounded-xl ${
            activeView === 'dashboard' && !helperDrawerOpen
              ? 'text-[#123524] dark:text-[#A9CBB2] font-semibold'
              : 'text-[#526057] dark:text-[#B9C5BD]'
          }`}
        >
          {activeView === 'dashboard' && !helperDrawerOpen && (
            <span aria-hidden="true" className="absolute top-0.5 w-6 h-0.5 rounded-full bg-[#123524] dark:bg-[#A9CBB2]" />
          )}
          <Home className="w-5 h-5" />
          <span className="truncate max-w-full whitespace-nowrap">
            {language === 'hi' ? 'होम' : 'Home'}
          </span>
        </button>

        <button
          type="button"
          onClick={() => {
            setHelperDrawerOpen(false);
            handleOpenCatalog();
          }}
          className={`relative flex flex-col items-center justify-center min-h-[52px] gap-0.5 text-[11px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#123524] rounded-xl ${
            activeView === 'plants' && !helperDrawerOpen
              ? 'text-[#123524] dark:text-[#A9CBB2] font-semibold'
              : 'text-[#526057] dark:text-[#B9C5BD]'
          }`}
        >
          {activeView === 'plants' && !helperDrawerOpen && (
            <span aria-hidden="true" className="absolute top-0.5 w-6 h-0.5 rounded-full bg-[#123524] dark:bg-[#A9CBB2]" />
          )}
          <BookOpen className="w-5 h-5" />
          <span className="truncate max-w-full whitespace-nowrap">
            {language === 'hi' ? 'कैटलॉग' : 'Catalog'}
          </span>
        </button>

        <button
          type="button"
          onClick={() => {
            setHelperDrawerOpen(false);
            handleNavigate('identify');
          }}
          className={`relative flex flex-col items-center justify-center min-h-[46px] my-1 mx-1 rounded-xl gap-0.5 text-[11px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#123524] ${
            activeView === 'identify' && !helperDrawerOpen
              ? 'bg-[#123524] text-[#F7F3E8] font-semibold shadow-xs'
              : 'bg-[#E4EAD9] dark:bg-[#223028] text-[#123524] dark:text-[#D9E5DC] font-semibold'
          }`}
        >
          <Camera className="w-5 h-5" />
          <span className="truncate max-w-full whitespace-nowrap">
            {language === 'hi' ? 'स्कैन' : 'Scan'}
          </span>
        </button>

        <button
          type="button"
          onClick={() => {
            setHelperDrawerOpen(false);
            handleNavigate('planner');
          }}
          className={`relative flex flex-col items-center justify-center min-h-[52px] gap-0.5 text-[11px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#123524] rounded-xl ${
            activeView === 'planner' && !helperDrawerOpen
              ? 'text-[#123524] dark:text-[#A9CBB2] font-semibold'
              : 'text-[#526057] dark:text-[#B9C5BD]'
          }`}
        >
          {activeView === 'planner' && !helperDrawerOpen && (
            <span aria-hidden="true" className="absolute top-0.5 w-6 h-0.5 rounded-full bg-[#123524] dark:bg-[#A9CBB2]" />
          )}
          <CalendarCheck2 className="w-5 h-5" />
          <span className="truncate max-w-full whitespace-nowrap">
            {language === 'hi' ? 'आज' : 'Today'}
          </span>
        </button>

        <button
          type="button"
          onClick={() => setHelperDrawerOpen(true)}
          className={`relative flex flex-col items-center justify-center min-h-[52px] gap-0.5 text-[11px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#123524] rounded-xl ${
            helperDrawerOpen || activeView === 'assistant'
              ? 'text-[#123524] dark:text-[#A9CBB2] font-semibold'
              : 'text-[#526057] dark:text-[#B9C5BD]'
          }`}
        >
          {(helperDrawerOpen || activeView === 'assistant') && (
            <span aria-hidden="true" className="absolute top-0.5 w-6 h-0.5 rounded-full bg-[#123524] dark:bg-[#A9CBB2]" />
          )}
          <MessageCircle className="w-5 h-5" />
          <span className="truncate max-w-full whitespace-nowrap">
            {language === 'hi' ? 'सहायक' : 'Helper'}
          </span>
        </button>
      </nav>

      <VoiceAssistantModal
        open={voiceModalOpen}
        onClose={() => setVoiceModalOpen(false)}
        language={language}
        plants={data.plants}
        careProfiles={data.careProfiles}
        tasks={data.tasks}
        healthHistory={data.healthHistory}
        plantScans={data.plantScans}
      />

      <PlantHelperDrawer
        open={helperDrawerOpen}
        onClose={() => setHelperDrawerOpen(false)}
        language={language}
        plants={data.plants}
        careProfiles={data.careProfiles}
        tasks={data.tasks}
        healthHistory={data.healthHistory}
        plantScans={data.plantScans}
        onNavigateVoiceIntent={(target) => handleNavigate(target)}
      />

      <WaterUndoToast
        toast={waterToast}
        language={language}
        onUndo={handleUndoAction}
        onDismiss={() => setWaterToast(null)}
      />

      <OfflineIndicator syncState={data.offlineSyncState} onSyncNow={data.refreshPlants} />
    </div>
  );
}
