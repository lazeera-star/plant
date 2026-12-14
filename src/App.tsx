import { Suspense, lazy, useEffect, useRef, useState } from 'react';
import {
  Award,
  Calendar,
  CalendarCheck2,
  Camera,
  CloudRain,
  Flame,
  Globe,
  Leaf,
  LogOut,
  MessageCircle,
  Mic,
  Settings,
  Sprout,
  SunMoon,
  ThermometerSun,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { AuthGate } from './components/AuthGate';
import { DashboardView } from './components/DashboardView';
import { TabErrorBoundary } from './components/ErrorBoundary';
import { OfflineIndicator, OfflineSyncStatusBadge, PWAInstallButton } from './components/PWAInstallButton';
import { PlantsCollectionView } from './components/PlantsCollectionView';
import { WaterUndoToast, type WaterToastPayload } from './components/WaterUndoToast';
import { useCareCardGamification } from './hooks/useCareCardGamification';
import { useGameProgress } from './hooks/useGameProgress';
import {
  useSupabasePlantify,
  type ScheduleUndoSnapshot,
  type WaterUndoSnapshot,
} from './hooks/useSupabasePlantify';
import i18n, { SUPPORTED_LANGUAGES, applyDocumentLanguage } from './i18n';
import { sanitizeClientErrorMessage } from './lib/apiClient';
import { getDisplayCommonName } from './lib/botanicalPlainLanguage';
import type { StampAwardReceipt } from './lib/careGamification';
import { normalizeGameActionType, type GameRewardReceipt } from './lib/gameEngine';
import { parseNotificationDeepLink } from './lib/mobileNotificationPlatform';
import { formatTimeInTimezone } from './lib/scheduler';
import { evaluateHeaderWeatherAlerts } from './lib/smartWateringEngine';
import {
  hasUserUnlockedSound,
  initSoundGestureListener,
  isCurrentlyQuietHours,
  play,
  playSequence,
  setSoundQuietHoursSchedule,
  useSoundPreferences,
} from './lib/sound';
import { requireSupabaseClient } from './lib/supabase';
import { formatTime12h } from './lib/timeFormat';
import type { CareTask, SupportedLanguage, ThemePreference } from './types';

const VictoryConfetti = lazy(() => import('./components/VictoryConfetti'));
const CalendarView = lazy(() =>
  import('./components/CalendarView').then((m) => ({ default: m.CalendarView })),
);
const DailyPlannerView = lazy(() =>
  import('./components/DailyPlannerView').then((m) => ({ default: m.DailyPlannerView })),
);
const EmergencyCaretakerPanel = lazy(() =>
  import('./components/EmergencyCaretakerPanel').then((m) => ({ default: m.EmergencyCaretakerPanel })),
);
const GameProgressSheet = lazy(() =>
  import('./components/GameProgressSheet').then((m) => ({ default: m.GameProgressSheet })),
);
const IdentifyPlantView = lazy(() =>
  import('./components/IdentifyPlantView').then((m) => ({ default: m.IdentifyPlantView })),
);
const LevelUpModal = lazy(() =>
  import('./components/LevelUpModal').then((m) => ({ default: m.LevelUpModal })),
);
const PlantAssistantView = lazy(() =>
  import('./components/PlantAssistantView').then((m) => ({ default: m.PlantAssistantView })),
);
const PlantHelperDrawer = lazy(() =>
  import('./components/PlantHelperDrawer').then((m) => ({ default: m.PlantHelperDrawer })),
);
const PlantProfileView = lazy(() =>
  import('./components/PlantProfileView').then((m) => ({ default: m.PlantProfileView })),
);
const SettingsSecurityView = lazy(() =>
  import('./components/SettingsSecurityView').then((m) => ({ default: m.SettingsSecurityView })),
);
const VoiceAssistantModal = lazy(() =>
  import('./components/VoiceAssistantModal').then((m) => ({ default: m.VoiceAssistantModal })),
);

function TabLoadingFallback({ language }: { language: SupportedLanguage }) {
  return (
    <div
      role="status"
      aria-live="polite"
      className="rounded-2xl border border-[#DED7C6] dark:border-[#2A3830] bg-white/80 dark:bg-[#1A231E]/80 p-10 min-h-[260px] flex flex-col items-center justify-center gap-3 text-sm text-[#526057] dark:text-[#B9C5BD]"
    >
      <Leaf className="w-5 h-5 text-[#1F4E3D] dark:text-[#98C3A4] animate-pulse" aria-hidden="true" />
      <span>{language === 'hi' ? 'लोड हो रहा है...' : 'Loading view...'}</span>
    </div>
  );
}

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
      gameReceipt?: GameRewardReceipt;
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
  const game = useGameProgress({
    userId: data.user?.id,
    todayYYYYMMDD: data.todayYYYYMMDD,
    plants: data.plants,
    careLogs: data.careLogs,
    plantScans: data.plantScans,
    healthHistory: data.healthHistory,
  });
  const soundPrefs = useSoundPreferences();

  const [activeView, setActiveView] = useState<NavView>('dashboard');
  const [selectedPlantId, setSelectedPlantId] = useState<string | null>(null);
  const [catalogOpen, setCatalogOpen] = useState(false);
  const [language, setLanguage] = useState<SupportedLanguage>(getInitialLanguage);
  const [theme, setTheme] = useState<ThemePreference>(getInitialTheme);
  const [plannerBanner, setPlannerBanner] = useState<string | null>(null);
  const [voiceModalOpen, setVoiceModalOpen] = useState(false);
  const [helperDrawerOpen, setHelperDrawerOpen] = useState(false);
  const [progressSheetOpen, setProgressSheetOpen] = useState(false);
  const [levelUpModalLevel, setLevelUpModalLevel] = useState<number | null>(null);
  const [victoryConfettiActive, setVictoryConfettiActive] = useState(false);

  const [recentCoinBurst, setRecentCoinBurst] = useState<{
    id: number;
    coins: number;
    xp?: number;
    completedCard: boolean;
  } | null>(null);
  const [waterToast, setWaterToast] = useState<WaterToastPayload | null>(null);
  const [headerNow, setHeaderNow] = useState(() => new Date());
  const [bootTimedOut, setBootTimedOut] = useState(false);
  const undoContextRef = useRef<UndoContext | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const prevStreakRef = useRef<number | null>(null);
  const prevUnlockedBadgeIdsRef = useRef<Set<string> | null>(null);
  const lastCelebrationSoundAtRef = useRef<number>(0);
  const seenReminderKeysRef = useRef<Set<string> | null>(null);

  const isTopLevelLoading = !data.authReady || (Boolean(data.user) && data.loading);

  useEffect(() => {
    if (!isTopLevelLoading) {
      setBootTimedOut(false);
      return;
    }
    const timer = window.setTimeout(() => {
      setBootTimedOut(true);
    }, 8000);
    return () => window.clearTimeout(timer);
  }, [isTopLevelLoading]);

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
    initSoundGestureListener();
    const clockTimer = window.setInterval(() => setHeaderNow(new Date()), 30_000);
    return () => {
      window.clearInterval(clockTimer);
      if (toastTimerRef.current) {
        window.clearTimeout(toastTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    setSoundQuietHoursSchedule(data.schedule);
  }, [data.schedule]);

  // Play celebration chime when a real user action increments streak or unlocks a new badge (never on page load)
  useEffect(() => {
    if (!data.user || data.loading) {
      prevStreakRef.current = null;
      prevUnlockedBadgeIdsRef.current = null;
      return;
    }
    const unlockedIds = new Set(game.badges.filter((b) => b.unlocked).map((b) => b.id));
    if (prevStreakRef.current === null || prevUnlockedBadgeIdsRef.current === null) {
      prevStreakRef.current = game.streak.currentStreak;
      prevUnlockedBadgeIdsRef.current = unlockedIds;
      return;
    }

    const streakIncreased = game.streak.currentStreak > prevStreakRef.current;
    let newlyUnlockedBadge = false;
    for (const id of unlockedIds) {
      if (!prevUnlockedBadgeIdsRef.current.has(id)) {
        newlyUnlockedBadge = true;
        break;
      }
    }

    prevStreakRef.current = game.streak.currentStreak;
    prevUnlockedBadgeIdsRef.current = unlockedIds;

    if ((streakIncreased || newlyUnlockedBadge) && Date.now() - lastCelebrationSoundAtRef.current > 1500) {
      lastCelebrationSoundAtRef.current = Date.now();
      play('levelUp');
    }
  }, [data.loading, data.user, game.badges, game.streak.currentStreak]);

  // Surface in-app reminder toast + play('notification') when a scheduled task reaches its due time (never on page load)
  useEffect(() => {
    if (!data.user || data.loading || data.betaInviteRequired) {
      seenReminderKeysRef.current = null;
      return;
    }
    const nowHHMM = formatTimeInTimezone(headerNow, data.schedule?.timezone);
    const dueNowToday = data.tasks.filter(
      (tk) =>
        tk.scheduledDate === data.todayYYYYMMDD &&
        tk.status !== 'completed' &&
        tk.status !== 'skipped' &&
        (tk.recommendedTime || '09:00') <= nowHHMM,
    );

    if (seenReminderKeysRef.current === null) {
      const seeded = new Set<string>();
      for (const tk of dueNowToday) {
        seeded.add(`${tk.id}:${data.todayYYYYMMDD}`);
      }
      seenReminderKeysRef.current = seeded;
      return;
    }

    if (isCurrentlyQuietHours(headerNow)) {
      return;
    }

    if (game.streak.vacationMode) {
      const holidayToastKey = `holiday_caretaker:${data.todayYYYYMMDD}`;
      if (dueNowToday.length > 0 && !seenReminderKeysRef.current.has(holidayToastKey)) {
        seenReminderKeysRef.current.add(holidayToastKey);
        if (hasUserUnlockedSound()) {
          play('notification');
        }
        const caretakerConfigured = Boolean((data.profileRow?.caretaker_phone || '').trim());
        showUndoToast(
          {
            kind: 'notification',
            plantName: language === 'hi' ? 'अवकाश मोड' : 'Holiday Mode',
            message: caretakerConfigured
              ? language === 'hi'
                ? 'अवकाश मोड सक्रिय है — केयरटेकर को WhatsApp अपडेट भेजने के लिए टैप करें।'
                : 'Holiday mode active — check Today & Caretaker to share an update.'
              : language === 'hi'
              ? 'अवकाश मोड सक्रिय है — पौधों की देखभाल के लिए केयरटेकर जोड़ें।'
              : 'Holiday mode active — add an emergency caretaker for due tasks.',
            canUndo: false,
          },
          null,
        );
      }
      return;
    }

    if (!hasUserUnlockedSound()) {
      return;
    }

    const freshDue = dueNowToday.find(
      (tk) => !seenReminderKeysRef.current!.has(`${tk.id}:${data.todayYYYYMMDD}`),
    );
    if (!freshDue) return;

    seenReminderKeysRef.current.add(`${freshDue.id}:${data.todayYYYYMMDD}`);
    const label = getDisplayCommonName(freshDue.plantName, undefined, language);
    const timeLabel = formatTime12h(freshDue.recommendedTime, language);
    showUndoToast(
      {
        kind: 'notification',
        plantName: label,
        message:
          language === 'hi'
            ? `देखभाल रिमाइंडर: ${label} (${timeLabel})`
            : `Care reminder: ${label} (${timeLabel})`,
        canUndo: false,
      },
      null,
    );
  }, [
    data.betaInviteRequired,
    data.loading,
    data.profileRow?.caretaker_phone,
    data.schedule,
    data.tasks,
    data.todayYYYYMMDD,
    data.user,
    game.streak.vacationMode,
    headerNow,
    language,
  ]);

  // Handle notification tap deep links from URL (?plantId=...&view=...) and active Service Worker messages
  useEffect(() => {
    if (!data.user || data.loading || data.betaInviteRequired || typeof window === 'undefined') return;

    const applyDeepLink = (payload: { plantId?: string; view?: string }) => {
      if (payload.plantId) {
        const exists = data.plants.some((p) => p.id === payload.plantId);
        if (exists) {
          setCatalogOpen(false);
          setSelectedPlantId(payload.plantId);
          setActiveView('plants');
          return;
        }
      }
      if (
        payload.view === 'dashboard' ||
        payload.view === 'plants' ||
        payload.view === 'identify' ||
        payload.view === 'planner' ||
        payload.view === 'calendar' ||
        payload.view === 'assistant' ||
        payload.view === 'settings'
      ) {
        setSelectedPlantId(null);
        setCatalogOpen(false);
        setActiveView(payload.view);
      }
    };

    const parsedFromUrl = parseNotificationDeepLink(window.location.search);
    if (parsedFromUrl.plantId || parsedFromUrl.view || parsedFromUrl.taskId) {
      applyDeepLink(parsedFromUrl);
      window.history.replaceState({}, '', window.location.pathname);
    }

    const onSwMessage = (event: MessageEvent) => {
      const msg = event.data as { type?: string; plantId?: string; view?: string } | undefined;
      if (msg?.type === 'SW_OPEN_PLANT_REMINDER') {
        applyDeepLink(msg);
      }
    };

    let channel: BroadcastChannel | null = null;
    if (typeof BroadcastChannel !== 'undefined') {
      try {
        channel = new BroadcastChannel('plantify-sw-sync');
        channel.onmessage = (event) => {
          const msg = event.data as { type?: string; plantId?: string; view?: string } | undefined;
          if (msg?.type === 'SW_OPEN_PLANT_REMINDER') {
            applyDeepLink(msg);
          }
        };
      } catch {
        channel = null;
      }
    }

    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.addEventListener('message', onSwMessage);
    }

    return () => {
      if ('serviceWorker' in navigator) {
        navigator.serviceWorker.removeEventListener('message', onSwMessage);
      }
      if (channel) {
        channel.close();
      }
    };
  }, [data.betaInviteRequired, data.loading, data.plants, data.user]);

  // Trigger Dexie/Service-Worker offline reminder checks on tab wake, visibility change, and clock ticks
  useEffect(() => {
    if (!data.user || data.loading || data.betaInviteRequired) return;
    const runReminderSync = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      void data.syncOfflineRemindersNow({
        vacationMode: game.streak.vacationMode,
        language,
      });
    };

    runReminderSync();
    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        runReminderSync();
      }
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [
    data.betaInviteRequired,
    data.loading,
    data.syncOfflineRemindersNow,
    data.user,
    game.streak.vacationMode,
    headerNow,
    language,
  ]);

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
    if (payload.kind === 'error') {
      play('error');
    } else if (payload.kind === 'notification') {
      play('notification');
    } else if (payload.kind === 'schedule') {
      play('toast');
    }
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

  const willFinishAllTodaysTasks = (completedPlantId: string, completedTaskType: string) => {
    const dueNow = data.tasks.filter(
      (tk) =>
        tk.scheduledDate <= data.todayYYYYMMDD &&
        tk.status !== 'completed' &&
        tk.status !== 'skipped',
    );
    if (dueNow.length === 0) return false;
    const remaining = dueNow.filter(
      (tk) => !(tk.plantId === completedPlantId && tk.taskType === completedTaskType),
    );
    return remaining.length === 0;
  };

  const showFriendlyErrorToast = (plantName: string, err: unknown, fallbackEn: string, fallbackHi: string) => {
    const raw = err instanceof Error ? err.message : '';
    const msg = sanitizeClientErrorMessage(raw, language === 'hi' ? fallbackHi : fallbackEn);
    showUndoToast(
      {
        kind: 'error',
        plantName,
        message: msg,
        canUndo: false,
      },
      null,
    );
  };

  const triggerRewardCelebrations = (
    receipt: GameRewardReceipt,
    finishedAllToday: boolean,
    burstId: number,
  ) => {
    if (receipt.leveledUp) {
      setLevelUpModalLevel(receipt.newLevel);
    }
    if (finishedAllToday) {
      setVictoryConfettiActive(true);
    }
    if (receipt.eligible && (receipt.coinsAwarded > 0 || receipt.xpAwarded > 0)) {
      setRecentCoinBurst({
        id: burstId,
        coins: receipt.coinsAwarded,
        xp: receipt.xpAwarded,
        completedCard: receipt.completedAlbumNow,
      });
      window.setTimeout(() => {
        setRecentCoinBurst((curr) => (curr?.id === burstId ? null : curr));
      }, 1800);
    }
  };

  const handleWaterPlantWithStamp = async (plantId: string, displayName?: string) => {
    const finishedAllToday = willFinishAllTodaysTasks(plantId, 'watering');
    const matchedTask =
      data.tasks.find((tk) => tk.plantId === plantId && tk.taskType === 'watering') ||
      data.tasks.find((tk) => tk.plantId === plantId);
    const matchedRow = data.plantRows.find((r) => r.id === plantId);
    const scheduledDate = matchedTask?.scheduledDate || matchedRow?.next_due_date;
    const scheduledTimeHHMM = matchedTask?.recommendedTime;

    try {
      const snapshot = await data.waterPlantWithUndo(plantId);
      if (!snapshot) return;

      const gameReceipt = game.recordAction({
        actionType: 'watering',
        plantId,
        scheduledDate,
        scheduledTimeHHMM,
        todayYYYYMMDD: data.todayYYYYMMDD,
        completesDailyGoal: finishedAllToday,
      });

      const stampReceipt = gameReceipt.eligible ? awardWaterStamp() : undefined;
      const label = displayName || snapshot.plantName;

      // Play sounds ONLY after watering succeeds; Victory overrides small sounds; sequences spaced 120ms apart
      if (finishedAllToday) {
        lastCelebrationSoundAtRef.current = Date.now();
        play('victory');
      } else if (gameReceipt.leveledUp || stampReceipt?.completedCardNow || gameReceipt.completedAlbumNow) {
        lastCelebrationSoundAtRef.current = Date.now();
        playSequence(['water', 'levelUp']);
      } else if (gameReceipt.eligible) {
        playSequence(['water', 'coin', 'stamp']);
      } else {
        play('water');
      }

      const rewardSuffixEn = gameReceipt.eligible
        ? ` · +${gameReceipt.xpAwarded} XP · +${gameReceipt.coinsAwarded} coins`
        : '';
      const rewardSuffixHi = gameReceipt.eligible
        ? ` · +${gameReceipt.xpAwarded} XP · +${gameReceipt.coinsAwarded} कॉइन`
        : '';

      const subMessage =
        finishedAllToday
          ? language === 'hi'
            ? 'बढ़िया काम — आप चाहें तो केयरटेकर को WhatsApp अपडेट भेज सकते हैं।'
            : 'Great care today — send your caretaker a quick WhatsApp update anytime.'
          : gameReceipt.reason === 'too_early'
          ? language === 'hi'
            ? 'देखभाल दर्ज हो गई (समय से पहले पूर्ण कार्य पर XP नहीं जुड़ता)।'
            : 'Care logged (tasks completed well before due time earn no XP).'
          : gameReceipt.reason === 'daily_cap'
          ? language === 'hi'
            ? 'देखभाल दर्ज हो गई (इस पौधे का आज का इनाम पहले मिल चुका है)।'
            : 'Care logged (today’s reward for this plant was already collected).'
          : undefined;

      const toastId = showUndoToast(
        finishedAllToday
          ? {
              kind: 'victory',
              plantName: label,
              coinsAwarded: gameReceipt.coinsAwarded,
              completedCardNow: Boolean(stampReceipt?.completedCardNow || gameReceipt.completedAlbumNow),
              message:
                language === 'hi'
                  ? `आज के सभी काम पूरे! ${label} को पानी दिया गया${rewardSuffixHi}`
                  : `All done for today! Watered ${label}${rewardSuffixEn}`,
              subMessage,
              canUndo: true,
            }
          : {
              kind: 'water',
              plantName: label,
              coinsAwarded: gameReceipt.coinsAwarded,
              completedCardNow: Boolean(stampReceipt?.completedCardNow || gameReceipt.completedAlbumNow),
              message:
                language === 'hi'
                  ? `${label} को पानी दिया गया${rewardSuffixHi}`
                  : `Watered ${label}${rewardSuffixEn}`,
              subMessage,
              canUndo: true,
            },
        {
          kind: 'water',
          snapshot,
          stampReceipt,
          gameReceipt,
        },
      );

      triggerRewardCelebrations(gameReceipt, finishedAllToday, toastId);
    } catch (err) {
      showFriendlyErrorToast(
        displayName || (language === 'hi' ? 'पौधा' : 'Plant'),
        err,
        'Could not save watering right now. Your plant state was restored.',
        'अभी पानी का रिकॉर्ड सहेजा नहीं जा सका। पिछली स्थिति वापस कर दी गई है।',
      );
    }
  };

  const handleSkipTaskWithUndo = async (task: CareTask) => {
    const label = getDisplayCommonName(task.plantName, undefined, language);
    try {
      const snapshot = await data.skipPlantTask(task.plantId);
      if (!snapshot) return;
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
    } catch (err) {
      showFriendlyErrorToast(
        label,
        err,
        'Could not skip this task right now. Please try again.',
        'अभी यह कार्य छोड़ा नहीं जा सका। कृपया फिर प्रयास करें।',
      );
    }
  };

  const handleCompleteCareTask = async (task: CareTask) => {
    if (task.taskType === 'watering') {
      await handleWaterPlantWithStamp(task.plantId, task.plantName);
      return;
    }
    const label = getDisplayCommonName(task.plantName, undefined, language);
    const finishedAllToday = willFinishAllTodaysTasks(task.plantId, task.taskType);
    try {
      const res = await data.completeCareTask(task);
      const actionType = normalizeGameActionType(task.taskType);
      const gameReceipt = game.recordAction({
        actionType,
        plantId: task.plantId,
        scheduledDate: task.scheduledDate,
        scheduledTimeHHMM: task.recommendedTime,
        todayYYYYMMDD: data.todayYYYYMMDD,
        completesDailyGoal: finishedAllToday,
      });

      const typeLabel = t(`taskTypes.${task.taskType}`);
      const nextDate = res.nextDueDate || '';

      // Play sounds ONLY after task completion succeeds; Victory overrides small sounds
      if (finishedAllToday) {
        lastCelebrationSoundAtRef.current = Date.now();
        play('victory');
      } else if (gameReceipt.leveledUp) {
        lastCelebrationSoundAtRef.current = Date.now();
        playSequence(['taskDone', 'levelUp']);
      } else if (gameReceipt.eligible) {
        playSequence(['taskDone', 'coin', 'stamp']);
      } else {
        play('taskDone');
      }

      const rewardSuffixEn = gameReceipt.eligible
        ? ` · +${gameReceipt.xpAwarded} XP · +${gameReceipt.coinsAwarded} coins`
        : '';
      const rewardSuffixHi = gameReceipt.eligible
        ? ` · +${gameReceipt.xpAwarded} XP · +${gameReceipt.coinsAwarded} कॉइन`
        : '';

      const toastId = showUndoToast(
        {
          kind: finishedAllToday ? 'victory' : 'task',
          plantName: label,
          coinsAwarded: gameReceipt.coinsAwarded,
          message: finishedAllToday
            ? language === 'hi'
              ? `आज के सभी काम पूरे! ${label} · ${typeLabel} पूर्ण${rewardSuffixHi}`
              : `All done for today! ${label} · ${typeLabel} complete${rewardSuffixEn}`
            : language === 'hi'
            ? `${label} · ${typeLabel} पूर्ण${rewardSuffixHi}${nextDate ? ` (अगला: ${nextDate})` : ''}`
            : `${label} · ${typeLabel} done${rewardSuffixEn}${nextDate ? ` (next: ${nextDate})` : ''}`,
          subMessage:
            gameReceipt.reason === 'too_early'
              ? language === 'hi'
                ? 'समय से पहले पूर्ण कार्य पर XP नहीं जुड़ता।'
                : 'Completed ahead of schedule — logged without early XP.'
              : undefined,
          canUndo: false,
        },
        null,
      );

      triggerRewardCelebrations(gameReceipt, finishedAllToday, toastId);
    } catch (err) {
      showFriendlyErrorToast(
        label,
        err,
        'Could not mark this care task done right now. Please try again.',
        'यह देखभाल कार्य अभी सहेजा नहीं जा सका। कृपया फिर प्रयास करें।',
      );
    }
  };

  const handleRescheduleWithUndo = async (
    task: CareTask,
    newDate: string,
    newTime?: string,
    snoozed?: boolean,
    snoozeLabel?: string,
  ) => {
    const label = getDisplayCommonName(task.plantName, undefined, language);
    try {
      const snapshot = await data.snoozeCareTask(
        task,
        newDate,
        newTime,
        snoozed,
        snoozeLabel,
      );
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
    } catch (err) {
      showFriendlyErrorToast(
        label,
        err,
        'Could not reschedule this task right now. Please try again.',
        'अभी समय बदला नहीं जा सका। कृपया फिर प्रयास करें।',
      );
    }
  };

  const handleKeepOriginalScheduleWithUndo = async (task: CareTask) => {
    const label = getDisplayCommonName(task.plantName, undefined, language);
    try {
      const originalDate = task.originalScheduledDate || task.scheduledDate;
      const snapshot = await data.keepOriginalSchedule(task.plantId, originalDate);
      if (!snapshot) return;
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
    } catch (err) {
      showFriendlyErrorToast(
        label,
        err,
        'Could not restore the original schedule right now.',
        'अभी मूल समय वापस नहीं किया जा सका।',
      );
    }
  };

  const handleReplan14Days = async () => {
    try {
      const summary = await data.replanSmartSchedule14Days();
      play('taskDone');
      setPlannerBanner(
        language === 'hi'
          ? `अगले 14 दिनों की योजना अपडेट हुई · ${summary.updatedCount} पौधे, ${summary.adjustmentsCount} मौसम समायोजन।`
          : `Smart 14-day schedule refreshed · ${summary.updatedCount} plant(s), ${summary.adjustmentsCount} weather adjustment(s).`,
      );
    } catch (err) {
      showFriendlyErrorToast(
        language === 'hi' ? 'शेड्यूल' : 'Schedule',
        err,
        'Could not refresh the 14-day plan right now.',
        'अभी 14 दिन की योजना अपडेट नहीं हो सकी।',
      );
    }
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
        if (ctx.gameReceipt) {
          game.undoAction(ctx.gameReceipt);
        }
      } else {
        await data.undoScheduleChange(ctx.snapshot);
      }
      play('undo');
      undoContextRef.current = null;
      setWaterToast(null);
    } catch (err) {
      setWaterToast((curr) => (curr ? { ...curr, undoing: false } : null));
      showFriendlyErrorToast(
        language === 'hi' ? 'पूर्ववत' : 'Undo',
        err,
        'Could not undo that change right now. Please try again.',
        'अभी बदलाव वापस नहीं किया जा सका। कृपया फिर प्रयास करें।',
      );
    }
  };

  const handleAddPlantWithReward: typeof data.addRealPlant = async (params) => {
    const created = await data.addRealPlant(params);
    const createdId =
      created && typeof created === 'object' && 'id' in created
        ? String((created as { id?: string }).id || '')
        : undefined;
    const receipt = game.recordAction({
      actionType: 'add_plant',
      plantId: createdId || `plant_${Date.now()}`,
      todayYYYYMMDD: data.todayYYYYMMDD,
    });
    if (receipt.leveledUp) {
      lastCelebrationSoundAtRef.current = Date.now();
      setLevelUpModalLevel(receipt.newLevel);
      playSequence(['stamp', 'levelUp']);
    } else if (receipt.eligible) {
      playSequence(['stamp', 'coin']);
    }
    return created;
  };

  const handleAddMultiplePlantsWithReward: typeof data.addMultiplePlantsFromCatalog = async (selections) => {
    const ids = await data.addMultiplePlantsFromCatalog(selections);
    let leveledUpTo: number | null = null;
    for (const id of ids) {
      const receipt = game.recordAction({
        actionType: 'add_plant',
        plantId: id,
        todayYYYYMMDD: data.todayYYYYMMDD,
      });
      if (receipt.leveledUp) {
        leveledUpTo = receipt.newLevel;
      }
    }
    if (leveledUpTo !== null) {
      lastCelebrationSoundAtRef.current = Date.now();
      setLevelUpModalLevel(leveledUpTo);
      playSequence(['stamp', 'levelUp']);
    } else if (ids.length > 0) {
      playSequence(['stamp', 'coin']);
    }
    return ids;
  };

  const handleAddIdentifiedPlantWithReward: typeof data.addIdentifiedPlantFromCamera = async (params) => {
    const created = await data.addIdentifiedPlantFromCamera(params);
    const receipt = game.recordAction({
      actionType: 'add_plant',
      plantId: created.plantId || `scan_plant_${Date.now()}`,
      todayYYYYMMDD: data.todayYYYYMMDD,
    });
    if (receipt.leveledUp) {
      lastCelebrationSoundAtRef.current = Date.now();
      setLevelUpModalLevel(receipt.newLevel);
      playSequence(['stamp', 'levelUp']);
    } else if (receipt.eligible) {
      playSequence(['stamp', 'coin']);
    }
    return created;
  };

  const handleSaveScanRecordWithReward: typeof data.savePlantScanRecord = (record) => {
    const saved = data.savePlantScanRecord(record);
    const receipt = game.recordAction({
      actionType: 'scan',
      todayYYYYMMDD: data.todayYYYYMMDD,
    });
    let isNewSpecies = false;
    if (record.mode === 'identify' && record.identified && (record.commonName || record.scientificName)) {
      isNewSpecies = game.recordSpeciesDiscovery({
        commonName: record.commonName || record.scientificName || 'Plant',
        scientificName: record.scientificName,
        category: record.category,
        date: data.todayYYYYMMDD,
      });
    }
    if (receipt.leveledUp) {
      lastCelebrationSoundAtRef.current = Date.now();
      setLevelUpModalLevel(receipt.newLevel);
      play('levelUp');
    } else if (isNewSpecies) {
      play('stamp');
    }
    return saved;
  };

  const handleApplyTreatmentPlanWithReward: typeof data.applyDiagnosisTreatmentPlan = async (params) => {
    const result = await data.applyDiagnosisTreatmentPlan(params);
    game.recordPlantTreatment();
    return result;
  };

  const handleToggleHealthResolvedWithReward: typeof data.toggleHealthResolved = async (
    entryId,
    resolved,
  ) => {
    await data.toggleHealthResolved(entryId, resolved);
    if (resolved) {
      game.recordPlantTreatment();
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

  const renderBootTimeoutError = () => (
    <div
      role="alert"
      data-testid="boot-timeout-error"
      className="min-h-[100dvh] flex items-center justify-center bg-[#F7F3E8] dark:bg-[#111714] px-4 py-8"
    >
      <div className="max-w-md w-full rounded-3xl border border-[#DED7C6] dark:border-[#2A3830] bg-white dark:bg-[#1A231E] p-6 sm:p-8 text-center space-y-4">
        <h2 className="font-display text-xl font-semibold text-[#123524] dark:text-[#F3EFE6]">
          {language === 'hi' ? 'पौधे लोड होने में समय लग रहा है' : 'Taking longer than expected'}
        </h2>
        <p className="text-sm text-[#526057] dark:text-[#B9C5BD] leading-relaxed">
          {language === 'hi'
            ? 'आपके पौधे अभी लोड नहीं हो सके। कृपया अपना नेटवर्क जाँचें और फिर कोशिश करें।'
            : 'We could not finish loading your garden within 8 seconds. Check your connection and tap Retry.'}
        </p>
        <button
          type="button"
          onClick={() => {
            setBootTimedOut(false);
            if (data.user) {
              void data.refreshPlants();
            } else {
              window.location.reload();
            }
          }}
          className="inline-flex items-center justify-center gap-2 rounded-xl bg-[#123524] px-5 py-2.5 text-sm font-semibold text-[#F7F3E8] hover:bg-[#1B4A33] min-h-[48px] transition-colors"
        >
          <span>{language === 'hi' ? 'फिर कोशिश करें' : 'Retry'}</span>
        </button>
      </div>
      <OfflineIndicator />
    </div>
  );

  if (bootTimedOut && isTopLevelLoading) {
    return renderBootTimeoutError();
  }

  if (!data.authReady) {
    return renderLoadingSkeleton();
  }

  if (!data.user || data.betaInviteRequired) {
    return (
      <>
        <AuthGate
          user={data.user}
          betaInviteRequired={data.betaInviteRequired}
          betaCheckError={data.betaCheckError}
          language={language}
          onChangeLanguage={(l) => void handleLanguageChange(l)}
          theme={theme}
          onChangeTheme={(tm) => void handleThemeChange(tm)}
          onVerifiedRefresh={async () => {
            const client = requireSupabaseClient();
            await client.auth.getUser();
          }}
          onAuthorizeBetaInvite={data.completeOAuthBetaInvite}
          onRetryBetaStatus={data.retryBetaStatusCheck}
          onCancelBetaInvite={data.cancelOAuthBetaInvite}
        />
        <OfflineIndicator />
      </>
    );
  }

  if (data.loading) {
    return renderLoadingSkeleton();
  }

  const primaryNavItems: Array<{
    id: NavView;
    matchViews: NavView[];
    label: string;
    icon: typeof Sprout;
  }> = [
    {
      id: 'dashboard',
      matchViews: ['dashboard', 'plants'],
      label: language === 'hi' ? 'पौधे' : 'Plants',
      icon: Sprout,
    },
    {
      id: 'calendar',
      matchViews: ['calendar', 'planner'],
      label: language === 'hi' ? 'शेड्यूल' : 'Schedule',
      icon: Calendar,
    },
    {
      id: 'identify',
      matchViews: ['identify'],
      label: language === 'hi' ? 'स्कैन' : 'Scan',
      icon: Camera,
    },
    {
      id: 'settings',
      matchViews: ['settings'],
      label: language === 'hi' ? 'सेटिंग्स' : 'Settings',
      icon: Settings,
    },
  ];

  const activePrimaryNav =
    primaryNavItems.find((item) => item.matchViews.includes(activeView)) || primaryNavItems[0];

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
      {/* Deep Forest Green Sidebar (#123524) — 4 Core Tabs */}
      <aside className="hidden lg:flex w-64 shrink-0 flex-col justify-between bg-[#123524] text-[#F7F3E8] p-5 sticky top-0 h-[100dvh] border-e border-[#0D281B]">
        <div className="space-y-6">
          <button
            type="button"
            onClick={() => handleNavigate('dashboard')}
            className="flex items-center gap-2.5 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#F9E8B2] rounded-xl min-h-[48px]"
          >
            <div className="w-9 h-9 rounded-xl bg-[#E4EAD9] flex items-center justify-center text-[#123524] shrink-0">
              <Leaf className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <span className="font-display text-lg font-bold tracking-tight block leading-none text-[#F7F3E8]">
                {t('appName')}
              </span>
              <span className="text-[11px] text-[#C4DEC9] truncate max-w-[160px] block mt-0.5">
                {data.ownerName || data.user.email}
              </span>
            </div>
          </button>

          <nav aria-label="Primary Navigation" className="space-y-1.5">
            {primaryNavItems.map((item) => {
              const Icon = item.icon;
              const isActive = item.matchViews.includes(activeView);
              return (
                <button
                  key={item.id}
                  type="button"
                  aria-current={isActive ? 'page' : undefined}
                  onClick={() => handleNavigate(item.id)}
                  className={`w-full flex items-center gap-3 rounded-xl px-3.5 py-2.5 text-sm font-medium transition-colors min-h-[48px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#F9E8B2] ${
                    isActive
                      ? 'bg-[#E4EAD9] text-[#123524] font-semibold shadow-xs'
                      : 'text-[#DFECE1]/90 hover:bg-[#1C4933] hover:text-white'
                  }`}
                >
                  <Icon className="w-4 h-4 shrink-0" />
                  <span className="truncate">{item.label}</span>
                </button>
              );
            })}
          </nav>

          <div className="pt-3 border-t border-white/15 space-y-1">
            <button
              type="button"
              onClick={() => handleNavigate('planner')}
              className={`w-full flex items-center gap-3 rounded-xl px-3.5 py-2 text-xs font-medium transition-colors min-h-[44px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#F9E8B2] ${
                activeView === 'planner'
                  ? 'bg-[#1C4933] text-[#F9E8B2] font-semibold'
                  : 'text-[#C4DEC9] hover:bg-[#1C4933] hover:text-white'
              }`}
            >
              <CalendarCheck2 className="w-4 h-4 shrink-0" />
              <span className="truncate">
                {language === 'hi' ? 'आज की योजना व केयरटेकर' : 'Today & Caretaker'}
              </span>
            </button>
            <button
              type="button"
              onClick={() => setHelperDrawerOpen(true)}
              className="w-full flex items-center gap-3 rounded-xl px-3.5 py-2 text-xs font-medium text-[#C4DEC9] hover:bg-[#1C4933] hover:text-white transition-colors min-h-[44px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#F9E8B2]"
            >
              <MessageCircle className="w-4 h-4 shrink-0" />
              <span className="truncate">{language === 'hi' ? 'पौधा सहायक' : 'Plant Helper'}</span>
            </button>
          </div>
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
                : activePrimaryNav.label}
            </span>
            <span aria-hidden="true">·</span>
            <span className="font-mono-tabular text-xs text-[#526057] dark:text-[#9BB39E] whitespace-nowrap">
              {liveTime12h}
            </span>
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            {/* Level Chip with XP Bar + Streak Flame (opens Progress Sheet) */}
            <button
              type="button"
              data-testid="header-level-chip"
              onClick={() => setProgressSheetOpen(true)}
              aria-label={
                language === 'hi'
                  ? `लेवल ${game.levelInfo.level} ${game.levelInfo.titleHi} · ${game.levelInfo.totalXp} XP · ${game.streak.currentStreak} दिन स्ट्रिक`
                  : `Level ${game.levelInfo.level} ${game.levelInfo.titleEn} · ${game.levelInfo.totalXp} XP · ${game.streak.currentStreak} day streak`
              }
              className="inline-flex items-center gap-1.5 sm:gap-2 rounded-xl border border-[#CBD5BC] dark:border-[#2E4438] bg-white dark:bg-[#1A231E] px-2 sm:px-2.5 py-1.5 min-h-[48px] sm:min-h-[40px] hover:bg-[#E4EAD9]/70 dark:hover:bg-[#223028] transition-colors shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#123524]"
            >
              <span className="w-6 h-6 rounded-lg bg-[#123524] text-[#F9E8B2] flex items-center justify-center shrink-0">
                <Award className="w-3.5 h-3.5" aria-hidden="true" />
              </span>
              <span className="flex flex-col items-start min-w-0 leading-none">
                <span className="text-[10px] sm:text-[11px] font-bold text-[#123524] dark:text-[#F3EFE6] whitespace-nowrap font-mono-tabular">
                  {language === 'hi' ? `Lv.${game.levelInfo.level}` : `Lv.${game.levelInfo.level}`}
                  <span className="hidden md:inline font-sans font-semibold">
                    {' '}
                    · {language === 'hi' ? game.levelInfo.titleHi : game.levelInfo.titleEn}
                  </span>
                </span>
                <span
                  aria-hidden="true"
                  className="mt-1 h-1.5 w-10 sm:w-14 rounded-full bg-[#E4EAD9] dark:bg-[#25362D] overflow-hidden"
                >
                  <span
                    className="block h-full rounded-full bg-[#123524] dark:bg-[#98C3A4] transition-[width] duration-300"
                    style={{ width: `${game.levelInfo.progressPct}%` }}
                  />
                </span>
              </span>
              <span
                data-testid="header-streak-flame"
                className="inline-flex items-center gap-0.5 rounded-lg bg-[#FDF2EE] dark:bg-[#2F1E18] px-1.5 py-0.5 text-[10px] font-mono-tabular font-bold text-[#9A3412] dark:text-[#F8B49A] shrink-0"
              >
                <Flame className="w-3 h-3 shrink-0" aria-hidden="true" />
                <span>{game.streak.currentStreak}</span>
              </span>
            </button>

            {headerWeatherAlert.active && (
              <button
                type="button"
                onClick={() => handleNavigate('planner')}
                title={headerWeatherAlert.detailSummary}
                data-testid="top-header-weather-alert"
                className={`hidden sm:inline-flex items-center gap-1.5 rounded-xl border px-2.5 py-1.5 text-xs font-semibold min-h-[40px] transition-colors ${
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
              className="hidden md:inline-flex items-center gap-1.5 rounded-xl bg-[#E4EAD9] dark:bg-[#223028] border border-[#123524]/20 dark:border-[#9BB39E]/25 px-2.5 py-1.5 text-xs font-semibold text-[#123524] dark:text-[#D9E5DC] hover:bg-[#d8e2c9] min-h-[40px]"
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
              className="hidden sm:inline-flex items-center gap-1.5 rounded-xl border border-[#DED7C6] dark:border-[#2A3830] bg-white dark:bg-[#1A231E] px-2.5 py-1.5 text-xs font-medium min-h-[40px]"
            >
              <SunMoon className="w-4 h-4" />
              <span className="hidden md:inline">{t(`settings.themes.${theme}`)}</span>
            </button>

            {/* Header Sound Mute / Unmute Toggle (synced with Settings & localStorage) */}
            <button
              type="button"
              data-testid="header-sound-mute-toggle"
              data-sound="none"
              aria-pressed={soundPrefs.muted}
              aria-label={
                soundPrefs.muted
                  ? language === 'hi'
                    ? 'आवाज़ चालू करें'
                    : 'Unmute sounds'
                  : language === 'hi'
                  ? 'आवाज़ बंद करें'
                  : 'Mute sounds'
              }
              title={
                soundPrefs.muted
                  ? language === 'hi'
                    ? 'आवाज़ बंद है — चालू करने के लिए टैप करें'
                    : 'Sounds muted — tap to unmute'
                  : soundPrefs.isQuietHoursNow
                  ? language === 'hi'
                    ? 'शांत समय सक्रिय — आवाज़ स्वतः बंद'
                    : 'Quiet hours active — sounds auto-muted'
                  : language === 'hi'
                  ? 'आवाज़ बंद करें'
                  : 'Mute sounds'
              }
              onClick={() => {
                const nextMuted = soundPrefs.toggleMuted();
                if (!nextMuted) {
                  play('tap');
                }
              }}
              className={`inline-flex items-center justify-center rounded-xl border min-h-[48px] min-w-[48px] sm:min-h-[40px] sm:min-w-[40px] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#123524] ${
                soundPrefs.muted
                  ? 'border-[#DED7C6] dark:border-[#2A3830] bg-[#FAF8F3] dark:bg-[#161E19] text-[#526057] dark:text-[#9BB39E]'
                  : 'border-[#CBD5BC] dark:border-[#2E4438] bg-[#E4EAD9]/75 dark:bg-[#1E2E25] text-[#123524] dark:text-[#D9E5DC]'
              }`}
            >
              {soundPrefs.muted ? (
                <VolumeX className="w-4 h-4" aria-hidden="true" />
              ) : (
                <Volume2 className="w-4 h-4" aria-hidden="true" />
              )}
            </button>

            {/* Explicit 2-Language Header Toggle (EN / हिन्दी) */}
            <div
              role="group"
              aria-label={t('settings.language')}
              className="inline-flex items-center rounded-xl border border-[#DED7C6] dark:border-[#2A3830] bg-white dark:bg-[#1A231E] p-0.5 min-h-[48px] sm:min-h-[40px]"
            >
              {SUPPORTED_LANGUAGES.map((l) => {
                const active = language === l.code;
                return (
                  <button
                    key={l.code}
                    type="button"
                    onClick={() => void handleLanguageChange(l.code)}
                    className={`rounded-lg px-2 sm:px-2.5 py-1.5 sm:py-1 text-[11px] sm:text-xs font-semibold transition-colors min-h-[40px] sm:min-h-[32px] whitespace-nowrap ${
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
          </div>
        </header>

        <main className="flex-1 w-full max-w-7xl mx-auto px-3 sm:px-6 lg:px-8 px-safe py-4 sm:py-5 lg:py-8 bottom-nav-spacer lg:pb-10 space-y-5 sm:space-y-6">
          {data.error && activeView !== 'dashboard' && (
            <div
              role="alert"
              className="rounded-xl border border-[#C26A4A]/40 bg-[#FDF2EE] dark:bg-[#3A211A] p-4 flex flex-wrap items-center justify-between gap-3 text-xs text-[#C26A4A]"
            >
              <span>
                {sanitizeClientErrorMessage(data.error, 'Something went wrong loading your plants. Please try again.')}
              </span>
              <button
                type="button"
                onClick={() => void data.refreshPlants()}
                className="rounded-xl border border-[#C26A4A]/40 bg-white dark:bg-[#1A231E] px-3.5 py-2 text-xs font-semibold text-[#8D381F] dark:text-[#F5B09A] min-h-[40px]"
              >
                {language === 'hi' ? 'फिर कोशिश करें' : 'Retry'}
              </button>
            </div>
          )}

          {selectedPlant && selectedCareProfile ? (
            <TabErrorBoundary
              tabLabel={language === 'hi' ? 'पौधे का विवरण' : 'Plant Profile'}
              language={language}
              resetKey={`profile-${selectedPlant.id}`}
              onRetry={() => void data.refreshPlants()}
            >
              <Suspense fallback={<TabLoadingFallback language={language} />}>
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
                  onToggleHealthResolved={handleToggleHealthResolvedWithReward}
                  onDeleteHealthEntry={data.deleteHealthHistoryEntry}
                  onCompleteTask={handleCompleteCareTask}
                  onCachePlantImage={(plantId, url, meta) => void data.cachePlantImageUrl(plantId, url, meta)}
                  onAutoFillCareGuide={data.autoFillPlantCareGuide}
                />
              </Suspense>
            </TabErrorBoundary>
          ) : (
            <>
              {activeView === 'dashboard' && (
                <TabErrorBoundary
                  tabLabel={language === 'hi' ? 'पौधे' : 'Plants'}
                  language={language}
                  resetKey="dashboard"
                  onRetry={() => void data.refreshPlants()}
                >
                  <DashboardView
                    language={language}
                    plants={data.plants}
                    plantRows={data.plantRows}
                    dueTodayPlants={data.dueTodayPlants}
                    profileRow={data.profileRow}
                    ownerName={data.ownerName}
                    showOwnerNamePrompt={!data.ownerNamePromptDismissed}
                    careProfiles={data.careProfiles}
                    careLogs={data.careLogs}
                    healthHistory={data.healthHistory}
                    tasks={data.tasks}
                    schedule={data.schedule}
                    todayStr={data.todayYYYYMMDD}
                    careCard={careCard}
                    recentCoinBurst={recentCoinBurst}
                    goalStampsCurrent={game.goalStampsCurrent}
                    completedAlbums={game.completedAlbums}
                    coins={game.coins}
                    streak={game.streak}
                    speciesStamps={game.speciesStamps}
                    badges={game.badges}
                    weeklyRecap={game.weeklyRecap}
                    stampFrame={game.equippedFrame}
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
                    onOpenProgressSheet={() => setProgressSheetOpen(true)}
                    onCachePlantImage={(plantId, url, meta) => void data.cachePlantImageUrl(plantId, url, meta)}
                    onOpenCatalog={handleOpenCatalog}
                    onNavigate={handleNavigate}
                    onOpenPlant={handleOpenPlant}
                    onCompleteTask={handleCompleteCareTask}
                    onWaterPlantWithStamp={handleWaterPlantWithStamp}
                    onReassignRoom={data.reassignPlantRoom}
                    onSaveCaretaker={data.saveCaretakerDetails}
                    onRemoveCaretaker={data.removeCaretakerDetails}
                    onCaretakerUpdateSent={game.recordCaretakerUpdateSent}
                  />
                </TabErrorBoundary>
              )}

              {activeView === 'plants' && (
                <TabErrorBoundary
                  tabLabel={language === 'hi' ? 'मेरे पौधे' : 'Plants'}
                  language={language}
                  resetKey="plants"
                  onRetry={() => void data.refreshPlants()}
                >
                  <PlantsCollectionView
                    language={language}
                    plants={data.plants}
                    plantRows={data.plantRows}
                    careProfiles={data.careProfiles}
                    tasks={data.tasks}
                    careLogs={data.careLogs}
                    healthHistory={data.healthHistory}
                    todayStr={data.todayYYYYMMDD}
                    stampFrame={game.equippedFrame}
                    catalogOpen={catalogOpen}
                    onOpenCatalog={() => setCatalogOpen(true)}
                    onCloseCatalog={() => setCatalogOpen(false)}
                    catalogItems={data.catalogItems}
                    liveSearchBusy={data.liveSearchBusy}
                    liveSearchError={data.liveSearchError}
                    onClearSearchError={() => data.setLiveSearchError(null)}
                    onSearchCatalog={data.searchAndCachePlantCatalog}
                    onAddMultiplePlants={handleAddMultiplePlantsWithReward}
                    onSelectPlant={handleOpenPlant}
                    onNavigateIdentify={() => handleNavigate('identify')}
                    onAddRealPlant={handleAddPlantWithReward}
                    onMarkPlantDone={handleWaterPlantWithStamp}
                    onReassignRoom={data.reassignPlantRoom}
                    onCachePlantImage={(plantId, url, meta) => void data.cachePlantImageUrl(plantId, url, meta)}
                    onAutoFillCareGuide={data.autoFillPlantCareGuide}
                  />
                </TabErrorBoundary>
              )}

              {activeView === 'identify' && (
                <TabErrorBoundary
                  tabLabel={language === 'hi' ? 'स्कैन' : 'Scan'}
                  language={language}
                  resetKey="identify"
                  onRetry={() => void data.refreshPlants()}
                >
                  <Suspense fallback={<TabLoadingFallback language={language} />}>
                    <IdentifyPlantView
                      language={language}
                      plants={data.plants}
                      schedule={data.schedule}
                      plantScans={data.plantScans}
                      onAddIdentifiedPlant={handleAddIdentifiedPlantWithReward}
                      onSaveScanRecord={handleSaveScanRecordWithReward}
                      onApplyTreatmentPlan={handleApplyTreatmentPlanWithReward}
                      onReportWrongScan={data.reportWrongScanResult}
                      onSearchCatalog={data.searchAndCachePlantCatalog}
                      onAutoFillCareGuide={data.autoFillPlantCareGuide}
                      onDoneNavigate={(plantId) => {
                        if (plantId) handleOpenPlant(plantId);
                        else handleNavigate('plants');
                      }}
                      onOpenPlanner={() => handleNavigate('planner')}
                    />
                  </Suspense>
                </TabErrorBoundary>
              )}

              {activeView === 'planner' && (
                <TabErrorBoundary
                  tabLabel={language === 'hi' ? 'आज की योजना' : 'Today & Caretaker'}
                  language={language}
                  resetKey="planner"
                  onRetry={() => void data.refreshPlants()}
                >
                  <Suspense fallback={<TabLoadingFallback language={language} />}>
                    <div className="space-y-6">
                      <EmergencyCaretakerPanel
                        profileRow={data.profileRow}
                        ownerName={data.ownerName}
                        dueTodayPlants={data.dueTodayPlants}
                        today={data.todayYYYYMMDD}
                        onSaveCaretaker={data.saveCaretakerDetails}
                        onRemoveCaretaker={data.removeCaretakerDetails}
                        onCaretakerUpdateSent={game.recordCaretakerUpdateSent}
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
                        onCompleteTask={handleCompleteCareTask}
                        onSkipTask={handleSkipTaskWithUndo}
                        onRescheduleTask={handleRescheduleWithUndo}
                        onKeepOriginalSchedule={handleKeepOriginalScheduleWithUndo}
                        onCachePlantImage={(plantId, url, meta) => void data.cachePlantImageUrl(plantId, url, meta)}
                        onViewPlant={handleOpenPlant}
                      />
                    </div>
                  </Suspense>
                </TabErrorBoundary>
              )}

              {activeView === 'calendar' && (
                <TabErrorBoundary
                  tabLabel={language === 'hi' ? 'शेड्यूल' : 'Schedule'}
                  language={language}
                  resetKey="calendar"
                  onRetry={() => void data.refreshPlants()}
                >
                  <Suspense fallback={<TabLoadingFallback language={language} />}>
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
                  </Suspense>
                </TabErrorBoundary>
              )}

              {activeView === 'assistant' && (
                <TabErrorBoundary
                  tabLabel={language === 'hi' ? 'पौधा सहायक' : 'Plant Helper'}
                  language={language}
                  resetKey="assistant"
                  onRetry={() => void data.refreshPlants()}
                >
                  <Suspense fallback={<TabLoadingFallback language={language} />}>
                    <PlantAssistantView
                      language={language}
                      plants={data.plants}
                      careProfiles={data.careProfiles}
                      tasks={data.tasks}
                      healthHistory={data.healthHistory}
                      plantScans={data.plantScans}
                      onNavigateVoiceIntent={(target) => handleNavigate(target)}
                    />
                  </Suspense>
                </TabErrorBoundary>
              )}

              {activeView === 'settings' && (
                <TabErrorBoundary
                  tabLabel={language === 'hi' ? 'सेटिंग्स' : 'Settings'}
                  language={language}
                  resetKey="settings"
                  onRetry={() => void data.refreshPlants()}
                >
                  <Suspense fallback={<TabLoadingFallback language={language} />}>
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
                      tasks={data.tasks}
                      vacationMode={game.streak.vacationMode}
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
                  </Suspense>
                </TabErrorBoundary>
              )}
            </>
          )}
        </main>
      </div>

      {/* Fixed Mobile Bottom Navigation — 4 Core Tabs: Plants, Schedule, Scan, Settings */}
      <nav
        aria-label="Mobile Navigation"
        data-testid="mobile-bottom-nav"
        className="lg:hidden fixed bottom-0 inset-x-0 z-30 pb-safe px-safe border-t border-[#DED7C6] dark:border-[#2A3830] bg-white/95 dark:bg-[#1A231E]/95 backdrop-blur-md grid grid-cols-4 items-center px-1.5"
      >
        {primaryNavItems.map((item) => {
          const Icon = item.icon;
          const isActive = item.matchViews.includes(activeView) && !helperDrawerOpen;
          const isScan = item.id === 'identify';
          return (
            <button
              key={item.id}
              type="button"
              aria-current={isActive ? 'page' : undefined}
              onClick={() => {
                setHelperDrawerOpen(false);
                handleNavigate(item.id);
              }}
              className={`relative flex flex-col items-center justify-center min-h-[54px] gap-0.5 text-[11px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#123524] rounded-xl transition-colors ${
                isScan
                  ? isActive
                    ? 'bg-[#123524] text-[#F7F3E8] font-semibold my-1 mx-1 shadow-xs'
                    : 'bg-[#E4EAD9] dark:bg-[#223028] text-[#123524] dark:text-[#D9E5DC] font-semibold my-1 mx-1'
                  : isActive
                  ? 'text-[#123524] dark:text-[#A9CBB2] font-semibold'
                  : 'text-[#526057] dark:text-[#B9C5BD]'
              }`}
            >
              {!isScan && isActive && (
                <span
                  aria-hidden="true"
                  className="absolute top-0.5 w-7 h-0.5 rounded-full bg-[#123524] dark:bg-[#A9CBB2]"
                />
              )}
              <Icon className="w-5 h-5 shrink-0" />
              <span className="truncate max-w-full whitespace-nowrap">{item.label}</span>
            </button>
          );
        })}
      </nav>

      {voiceModalOpen && (
        <Suspense fallback={null}>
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
        </Suspense>
      )}

      {helperDrawerOpen && (
        <Suspense fallback={null}>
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
        </Suspense>
      )}

      {progressSheetOpen && (
        <Suspense fallback={null}>
          <GameProgressSheet
            open={progressSheetOpen}
            onClose={() => setProgressSheetOpen(false)}
            language={language}
            levelInfo={game.levelInfo}
            coins={game.coins}
            streak={game.streak}
            badges={game.badges}
            weeklyRecap={game.weeklyRecap}
            unlockedCosmetics={game.state.unlockedCosmetics}
            equippedTheme={game.equippedTheme}
            equippedFrame={game.equippedFrame}
            equippedSoundPack={game.equippedSoundPack}
            onToggleVacationMode={game.toggleVacationMode}
            onSelectOrUnlockCosmetic={game.selectOrUnlockCosmetic}
          />
        </Suspense>
      )}

      {levelUpModalLevel !== null && (
        <Suspense fallback={null}>
          <LevelUpModal
            level={levelUpModalLevel}
            language={language}
            onClose={() => setLevelUpModalLevel(null)}
          />
        </Suspense>
      )}

      {victoryConfettiActive && (
        <Suspense fallback={null}>
          <VictoryConfetti
            active={victoryConfettiActive}
            language={language}
            onComplete={() => setVictoryConfettiActive(false)}
          />
        </Suspense>
      )}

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
