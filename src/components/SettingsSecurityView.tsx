import React, { Suspense, lazy, useCallback, useEffect, useState } from 'react';
import type { User } from '@supabase/supabase-js';
import {
  AlertTriangle,
  Bell,
  BellOff,
  Check,
  CheckCircle2,
  Compass,
  Download,
  FileText,
  KeyRound,
  LogOut,
  MapPin,
  Moon,
  PlusSquare,
  RefreshCw,
  Share,
  ShieldCheck,
  Smartphone,
  Trash2,
  UserRound,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { sanitizeClientErrorMessage } from '../lib/apiClient';
import { SUPPORTED_LANGUAGES } from '../i18n';
import {
  fetchWebPushServerConfig,
  getExistingWebPushSubscription,
  notifyServiceWorkerScheduleRefresh,
  requestBrowserNotificationPermission,
  sendMobileTestNotification,
  subscribeDeviceToWebPush,
  syncMobilePushScheduleToServer,
  unsubscribeDeviceFromWebPush,
} from '../lib/localReminders';
import {
  readNotificationEnvironmentSnapshot,
  resolveMobileNotificationUiState,
} from '../lib/mobileNotificationPlatform';
import { play, useSoundPreferences } from '../lib/sound';
import { formatDateTime12h } from '../lib/timeFormat';
import {
  isDemoAuthUser,
  readSavedDemoProfiles,
  signInDemoInstant,
} from '../lib/demoAuth';
import {
  updateSupabasePassword,
  type SupabasePlantRow,
  type SupabaseProfileRow,
} from '../lib/supabase';
import type {
  CareTask,
  SupportedLanguage,
  ThemePreference,
  UserProfile,
  UserSchedule,
  WeatherCacheEntry,
} from '../types';
import { EmergencyCaretakerPanel } from './EmergencyCaretakerPanel';
import { PWAInstallButton } from './PWAInstallButton';
import { RoutineOnboarding } from './RoutineOnboarding';

const PrivacyNoticePage = lazy(() =>
  import('./PrivacyNoticePage').then((m) => ({ default: m.PrivacyNoticePage })),
);

interface SettingsSecurityViewProps {
  user: User;
  profile: UserProfile | null;
  profileRow: SupabaseProfileRow | null;
  ownerName: string;
  dueTodayPlants: SupabasePlantRow[];
  todayStr: string;
  language: SupportedLanguage;
  theme: ThemePreference;
  schedule: UserSchedule | null;
  tasks?: CareTask[];
  vacationMode?: boolean;
  weatherCache?: WeatherCacheEntry | null;
  weatherBusy?: boolean;
  weatherError?: string | null;
  onRefreshWeather?: (opts?: { lat?: number; lon?: number; city?: string; forceRefresh?: boolean }) => Promise<unknown>;
  onSaveOwnerName: (fullName: string) => Promise<unknown>;
  onChangeLanguage: (lang: SupportedLanguage) => Promise<void>;
  onChangeTheme: (theme: ThemePreference) => Promise<void>;
  onSaveRoutine: (schedule: UserSchedule) => Promise<void>;
  onSaveCaretaker: (caretakerName: string, caretakerPhone: string) => Promise<unknown>;
  onRemoveCaretaker?: () => Promise<unknown>;
  onExportData: () => Promise<void> | void;
  onDeleteAccount: (confirmationText: string) => Promise<void>;
  onSignOut: () => Promise<void>;
  onSignOutAll: () => Promise<void>;
}

export const SettingsSecurityView: React.FC<SettingsSecurityViewProps> = ({
  user,
  profile,
  profileRow,
  ownerName,
  dueTodayPlants,
  todayStr,
  language,
  theme,
  schedule,
  tasks = [],
  vacationMode = false,
  weatherCache,
  weatherBusy = false,
  weatherError = null,
  onRefreshWeather,
  onSaveOwnerName,
  onChangeLanguage,
  onChangeTheme,
  onSaveRoutine,
  onSaveCaretaker,
  onRemoveCaretaker,
  onExportData,
  onDeleteAccount,
  onSignOut,
  onSignOutAll,
}) => {
  const { t } = useTranslation();
  const isHi = language === 'hi';
  const { muted, volume, isQuietHoursNow, setMuted, setVolume } = useSoundPreferences();

  const savedLocationLabel = (profile?.homeCity || weatherCache?.locationLabel || '').trim();
  const [cityInput, setCityInput] = useState(savedLocationLabel);
  const [gpsBusy, setGpsBusy] = useState(false);
  const [locationMsg, setLocationMsg] = useState<string | null>(null);
  const [locationErr, setLocationErr] = useState<string | null>(null);

  const [myNameInput, setMyNameInput] = useState(ownerName);
  const [nameBusy, setNameBusy] = useState(false);
  const [nameMsg, setNameMsg] = useState<string | null>(null);
  const [nameErr, setNameErr] = useState<string | null>(null);

  const [newPassword, setNewPassword] = useState('');
  const [pwBusy, setPwBusy] = useState(false);
  const [pwMsg, setPwMsg] = useState<string | null>(null);
  const [pwErr, setPwErr] = useState<string | null>(null);

  const [exportBusy, setExportBusy] = useState(false);
  const [exportErr, setExportErr] = useState<string | null>(null);
  const [exportMsg, setExportMsg] = useState<string | null>(null);

  const [deletePanelOpen, setDeletePanelOpen] = useState(false);
  const [deleteConfirmInput, setDeleteConfirmInput] = useState('');
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [deleteErr, setDeleteErr] = useState<string | null>(null);

  const [notifSnapshot, setNotifSnapshot] = useState(() => readNotificationEnvironmentSnapshot());
  const [explainingPermission, setExplainingPermission] = useState(false);
  const [pushSubscribed, setPushSubscribed] = useState(false);
  const [vapidConfigured, setVapidConfigured] = useState(false);
  const [notifBusy, setNotifBusy] = useState(false);
  const [notifFeedback, setNotifFeedback] = useState<string | null>(null);
  const [showPrivacyNotice, setShowPrivacyNotice] = useState(false);

  const caretakerConfigured = Boolean(
    profileRow?.caretaker_phone?.trim() || profileRow?.caretaker_name?.trim(),
  );

  const refreshPassiveNotificationState = useCallback(async () => {
    setNotifSnapshot(readNotificationEnvironmentSnapshot());
    const [existingSub, serverCfg] = await Promise.all([
      getExistingWebPushSubscription(),
      fetchWebPushServerConfig(),
    ]);
    setPushSubscribed(Boolean(existingSub));
    setVapidConfigured(serverCfg.webPushConfigured);
  }, []);

  useEffect(() => {
    setMyNameInput(ownerName);
  }, [ownerName]);

  useEffect(() => {
    if (savedLocationLabel) {
      setCityInput(savedLocationLabel);
    }
  }, [savedLocationLabel]);

  useEffect(() => {
    void refreshPassiveNotificationState();
    const handleVisibilityOrFocus = () => {
      if (document.visibilityState === 'visible') {
        void refreshPassiveNotificationState();
      }
    };
    window.addEventListener('focus', handleVisibilityOrFocus);
    document.addEventListener('visibilitychange', handleVisibilityOrFocus);
    return () => {
      window.removeEventListener('focus', handleVisibilityOrFocus);
      document.removeEventListener('visibilitychange', handleVisibilityOrFocus);
    };
  }, [refreshPassiveNotificationState]);

  const notifUi = resolveMobileNotificationUiState({
    snapshot: notifSnapshot,
    explainingPermission,
    pushSubscribed,
  });

  const handleStartEnableFlow = () => {
    const snap = readNotificationEnvironmentSnapshot();
    setNotifSnapshot(snap);
    setNotifFeedback(null);
    if (snap.notificationPermission === 'denied') {
      // Never repeatedly prompt when already denied.
      setExplainingPermission(false);
      return;
    }
    setExplainingPermission(true);
  };

  const handleConfirmEnableNotifications = async () => {
    setNotifBusy(true);
    setNotifFeedback(null);
    try {
      const result = await requestBrowserNotificationPermission();
      const updatedSnap = readNotificationEnvironmentSnapshot();
      setNotifSnapshot(updatedSnap);
      setExplainingPermission(false);

      if (result === 'granted') {
        const subRes = await subscribeDeviceToWebPush({
          schedule,
          language,
          vacationMode,
          caretakerConfigured,
        });
        setPushSubscribed(subRes.subscribed);
        setVapidConfigured(subRes.vapidConfigured);

        if (subRes.subscribed && tasks.length > 0) {
          await syncMobilePushScheduleToServer({
            tasks,
            schedule,
            todayStr,
            language,
            vacationMode,
            caretakerConfigured,
          });
        }
        await notifyServiceWorkerScheduleRefresh(user.id, schedule, {
          language,
          vacationMode,
          caretakerConfigured,
        });

        play('notification');
        setNotifFeedback(
          subRes.subscribed
            ? isHi
              ? 'नोटिफ़िकेशन और बैकग्राउंड Web Push चालू हो गए हैं।'
              : 'Notifications enabled — background Web Push is active for this device.'
            : isHi
            ? 'रिमाइंडर चालू हो गए हैं (ऐप खुला या सक्रिय होने पर सूचनाएँ आएँगी)।'
            : 'Notifications enabled for active Service Worker reminders.',
        );
      } else if (result === 'denied') {
        play('error');
        setPushSubscribed(false);
        setNotifFeedback(
          isHi
            ? 'ब्राउज़र सेटिंग में नोटिफ़िकेशन अवरुद्ध हैं — इन-ऐप अलर्ट सक्रिय हैं।'
            : 'Browser notifications are blocked — in-app alerts remain active as a fallback.',
        );
      }
    } finally {
      setNotifBusy(false);
    }
  };

  const handleTurnOffPush = async () => {
    setNotifBusy(true);
    setNotifFeedback(null);
    try {
      await unsubscribeDeviceFromWebPush();
      setPushSubscribed(false);
      setNotifFeedback(
        isHi
          ? 'इस डिवाइस के लिए बैकग्राउंड पुश बंद कर दिया गया है। इन-ऐप अलर्ट सक्रिय रहेंगे।'
          : 'Background push disabled for this device. In-app alerts remain active.',
      );
    } finally {
      setNotifBusy(false);
    }
  };

  const handleRecheckBlockedPermission = async () => {
    setNotifBusy(true);
    setNotifFeedback(null);
    try {
      const snap = readNotificationEnvironmentSnapshot();
      setNotifSnapshot(snap);
      if (snap.notificationPermission === 'granted') {
        const subRes = await subscribeDeviceToWebPush({
          schedule,
          language,
          vacationMode,
          caretakerConfigured,
        });
        setPushSubscribed(subRes.subscribed);
        setVapidConfigured(subRes.vapidConfigured);
        play('notification');
        setNotifFeedback(
          isHi
            ? 'अनुमति पुनः सक्रिय पाई गई — रिमाइंडर चालू हो गए हैं।'
            : 'Permission detected — care reminders are now enabled.',
        );
      } else {
        setNotifFeedback(
          isHi
            ? 'ब्राउज़र सेटिंग में अभी भी अवरुद्ध है — इन-ऐप अलर्ट सक्रिय हैं।'
            : 'Still blocked in browser settings — in-app alerts remain active.',
        );
      }
    } finally {
      setNotifBusy(false);
    }
  };

  const handleSendTestNotification = async () => {
    setNotifBusy(true);
    play('notification');
    try {
      const res = await sendMobileTestNotification({ language });
      if (res.channel === 'web_push') {
        setNotifFeedback(
          isHi
            ? 'बैकग्राउंड Web Push परीक्षण सूचना भेजी गई।'
            : 'Test care alert sent via background Web Push.',
        );
      } else if (res.channel === 'service_worker') {
        setNotifFeedback(
          isHi
            ? 'सर्विस वर्कर परीक्षण सूचना भेजी गई।'
            : 'Test care alert delivered via Service Worker.',
        );
      } else if (res.channel === 'window_notification') {
        setNotifFeedback(
          isHi ? 'परीक्षण सूचना भेजी गई।' : 'Test care alert sent.',
        );
      } else {
        setNotifFeedback(
          isHi
            ? 'ब्राउज़र अनुमति न होने से केवल इन-ऐप अलर्ट सक्रिय है।'
            : 'In-app alerts are active (enable browser notifications above for system alerts).',
        );
      }
    } finally {
      setNotifBusy(false);
    }
  };

  const handleSaveMyName = async (e: React.FormEvent) => {
    e.preventDefault();
    setNameMsg(null);
    setNameErr(null);
    const trimmed = myNameInput.trim();
    if (!trimmed) {
      play('error');
      setNameErr(isHi ? 'कृपया अपना नाम दर्ज करें।' : 'Please enter your name.');
      return;
    }
    setNameBusy(true);
    try {
      await onSaveOwnerName(trimmed);
      play('taskDone');
      setNameMsg(isHi ? 'आपका नाम प्रोफ़ाइल में सहेजा गया।' : 'Your name has been saved to your profile.');
    } catch (err) {
      play('error');
      setNameErr(
        err instanceof Error
          ? err.message
          : isHi
          ? 'आपका नाम सहेजा नहीं जा सका।'
          : 'Unable to save your name.',
      );
    } finally {
      setNameBusy(false);
    }
  };

  const handlePasswordUpdate = async (e: React.FormEvent) => {
    e.preventDefault();
    setPwMsg(null);
    setPwErr(null);
    if (newPassword.length < 8) {
      play('error');
      setPwErr(t('auth.passwordMinHint'));
      return;
    }
    setPwBusy(true);
    try {
      await updateSupabasePassword(newPassword);
      setNewPassword('');
      play('taskDone');
      setPwMsg(
        isHi
          ? 'आपके खाते का पासवर्ड अपडेट हो गया है।'
          : 'Password updated for your account.',
      );
    } catch (err) {
      play('error');
      setPwErr(
        err instanceof Error
          ? err.message
          : isHi
          ? 'पासवर्ड अपडेट नहीं हो सका।'
          : 'Unable to update password.',
      );
    } finally {
      setPwBusy(false);
    }
  };

  const handleExportData = async () => {
    setExportBusy(true);
    setExportErr(null);
    setExportMsg(null);
    try {
      await onExportData();
      play('taskDone');
      setExportMsg(
        isHi
          ? 'आपका व्यक्तिगत डेटा JSON फ़ाइल के रूप में डाउनलोड हो गया है।'
          : 'Your personal data JSON file has been downloaded.',
      );
    } catch (err) {
      play('error');
      setExportErr(
        err instanceof Error
          ? err.message
          : isHi
          ? 'डेटा निर्यात नहीं हो सका।'
          : 'Unable to export personal data.',
      );
    } finally {
      setExportBusy(false);
    }
  };

  const handleConfirmDeleteAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    setDeleteErr(null);
    if (deleteConfirmInput !== 'DELETE') {
      play('error');
      setDeleteErr(
        isHi
          ? 'स्थायी रूप से हटाने की पुष्टि करने के लिए बिल्कुल "DELETE" लिखें।'
          : 'Please type "DELETE" exactly to confirm permanent account deletion.',
      );
      return;
    }
    setDeleteBusy(true);
    try {
      await onDeleteAccount(deleteConfirmInput);
    } catch (err) {
      play('error');
      setDeleteErr(
        err instanceof Error
          ? err.message
          : isHi
          ? 'खाता हटाया नहीं जा सका।'
          : 'Unable to delete account.',
      );
      setDeleteBusy(false);
    }
  };

  const handleSaveCityLocation = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!onRefreshWeather) return;
    const trimmed = cityInput.trim();
    if (!trimmed) {
      play('error');
      setLocationErr(isHi ? 'कृपया शहर का नाम लिखें।' : 'Please enter a city name.');
      setLocationMsg(null);
      return;
    }
    setLocationErr(null);
    setLocationMsg(null);
    const result = (await onRefreshWeather({ city: trimmed, forceRefresh: true })) as
      | WeatherCacheEntry
      | null
      | undefined;
    if (result && typeof result === 'object') {
      play('taskDone');
      setCityInput(result.locationLabel || trimmed);
      setLocationMsg(
        isHi
          ? `स्थान सहेजा गया: ${result.locationLabel || trimmed}`
          : `Location saved: ${result.locationLabel || trimmed}`,
      );
    } else if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      play('taskDone');
      setLocationMsg(
        isHi
          ? `शहर सहेजा गया (${trimmed}) — ऑनलाइन होने पर मौसम अपडेट होगा।`
          : `Location saved (${trimmed}) — weather will sync when online.`,
      );
    } else {
      play('error');
    }
  };

  const handleUseBrowserGps = () => {
    if (!onRefreshWeather) return;
    setLocationErr(null);
    setLocationMsg(null);
    if (typeof window !== 'undefined' && window.isSecureContext === false) {
      play('error');
      setLocationErr(
        isHi
          ? 'GPS स्थान के लिए सुरक्षित HTTPS कनेक्शन आवश्यक है। कृपया ऊपर शहर का नाम दर्ज करें।'
          : 'GPS requires a secure HTTPS connection. Enter your city name above instead.',
      );
      return;
    }
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      play('error');
      setLocationErr(
        isHi
          ? 'इस ब्राउज़र में GPS उपलब्ध नहीं है। कृपया अपना शहर दर्ज करें।'
          : 'GPS location is unavailable in this browser. Enter your city name instead.',
      );
      return;
    }
    setGpsBusy(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        void Promise.resolve(
          onRefreshWeather({
            lat: pos.coords.latitude,
            lon: pos.coords.longitude,
            forceRefresh: true,
          }),
        )
          .then((res) => {
            const resolved = res as WeatherCacheEntry | null | undefined;
            if (resolved && typeof resolved === 'object') {
              play('taskDone');
              setCityInput(resolved.locationLabel || '');
              setLocationMsg(
                isHi
                  ? `GPS स्थान सहेजा गया: ${resolved.locationLabel}`
                  : `GPS location saved: ${resolved.locationLabel}`,
              );
            }
          })
          .finally(() => setGpsBusy(false));
      },
      (geoErr) => {
        setGpsBusy(false);
        play('error');
        setLocationErr(
          geoErr.code === 1
            ? isHi
              ? 'लोकेशन अनुमति अस्वीकार की गई। कृपया ऊपर शहर का नाम दर्ज करें।'
              : 'Location permission was denied. Enter your city name above instead.'
            : isHi
            ? 'GPS से स्थान प्राप्त नहीं हो सका। कृपया ऊपर शहर का नाम दर्ज करें।'
            : 'Could not detect GPS coordinates. Enter your city name above instead.',
        );
      },
      { enableHighAccuracy: false, timeout: 8000 },
    );
  };

  return (
    <div className="space-y-3.5 sm:space-y-8 max-w-5xl">
      <div className="flex flex-wrap items-center justify-between gap-2.5 sm:gap-3">
        <h1 className="font-display text-2xl sm:text-3xl font-semibold text-[#123524] dark:text-[#F3EFE6]">
          {t('settings.title')}
        </h1>
        <PWAInstallButton />
      </div>

      {/* Language & Theme */}
      <section className="rounded-2xl border border-[#DED7C6] dark:border-[#2A3830] bg-white dark:bg-[#1A231E] p-3.5 sm:p-6 grid sm:grid-cols-2 gap-4 sm:gap-6">
        <div>
          <label className="block text-xs font-semibold text-[#123524] dark:text-[#F3EFE6] mb-2">
            {t('settings.language')}
          </label>
          <div role="group" aria-label={t('settings.language')} className="flex flex-wrap gap-2">
            {SUPPORTED_LANGUAGES.map((l) => (
              <button
                key={l.code}
                type="button"
                aria-pressed={language === l.code}
                onClick={() => void onChangeLanguage(l.code)}
                className={`rounded-xl px-4 py-2 text-xs font-semibold min-h-[48px] transition-colors ${
                  language === l.code
                    ? 'bg-[#123524] text-[#F7F3E8]'
                    : 'border border-[#DED7C6] dark:border-[#2A3830] bg-[#F7F3E8] dark:bg-[#111714] text-[#123524] dark:text-[#F3EFE6]'
                }`}
              >
                {l.nativeName}
              </button>
            ))}
          </div>
        </div>

        <div>
          <label className="block text-xs font-semibold text-[#123524] dark:text-[#F3EFE6] mb-2">
            {t('settings.theme')}
          </label>
          <div role="group" aria-label={t('settings.theme')} className="flex flex-wrap gap-2">
            {(['system', 'light', 'dark'] as ThemePreference[]).map((tm) => (
              <button
                key={tm}
                type="button"
                aria-pressed={theme === tm}
                onClick={() => void onChangeTheme(tm)}
                className={`rounded-xl px-4 py-2 text-xs font-semibold min-h-[48px] transition-colors ${
                  theme === tm
                    ? 'bg-[#123524] text-[#F7F3E8]'
                    : 'border border-[#DED7C6] dark:border-[#2A3830] bg-[#F7F3E8] dark:bg-[#111714] text-[#123524] dark:text-[#F3EFE6]'
                }`}
              >
                {t(`settings.themes.${tm}`)}
              </button>
            ))}
          </div>
        </div>
      </section>

      {/* Location & Local Weather */}
      {onRefreshWeather && (
        <section
          aria-label={isHi ? 'स्थान और मौसम' : 'Location & Weather'}
          data-testid="settings-location-section"
          className="rounded-2xl border border-[#DED7C6] dark:border-[#2A3830] bg-white dark:bg-[#1A231E] p-3.5 sm:p-6 space-y-3 sm:space-y-4"
        >
          <div className="flex flex-wrap items-start justify-between gap-2.5">
            <div className="space-y-1 min-w-0">
              <div className="flex items-center gap-2 text-[#123524] dark:text-[#9BB39E]">
                <MapPin className="w-4 h-4 shrink-0" />
                <h2 className="font-display text-lg sm:text-xl font-semibold text-[#123524] dark:text-[#F3EFE6]">
                  {isHi ? 'मेरा स्थान और स्थानीय मौसम' : 'Garden Location & Weather'}
                </h2>
              </div>
              <p className="text-xs text-[#526057] dark:text-[#B9C5BD]">
                {savedLocationLabel
                  ? isHi
                    ? `सहेजा गया स्थान: ${savedLocationLabel}${weatherCache ? ` (${weatherCache.currentTempC}°C)` : ''}`
                    : `Saved location: ${savedLocationLabel}${weatherCache ? ` (${weatherCache.currentTempC}°C)` : ''}`
                  : isHi
                  ? 'पानी देने और धूप के सुझावों के लिए अपना शहर सहेजें या GPS उपयोग करें।'
                  : 'Save your city or use GPS once — Plantify remembers it for local watering tips.'}
              </p>
            </div>
          </div>

          <form
            onSubmit={(e) => void handleSaveCityLocation(e)}
            className="flex flex-col sm:flex-row sm:items-end gap-2.5 sm:gap-3"
          >
            <div className="flex-1 min-w-0">
              <label
                htmlFor="settings-city-input"
                className="block text-xs font-semibold text-[#1D2923] dark:text-[#F3EFE6] mb-1.5"
              >
                {isHi ? 'शहर चुनें या बदलें' : 'City or locality'}
              </label>
              <input
                id="settings-city-input"
                type="text"
                value={cityInput}
                onChange={(e) => setCityInput(e.target.value)}
                placeholder={isHi ? 'जैसे बेंगलुरु, दिल्ली, मुंबई' : 'Enter city name (e.g. Bengaluru, Mumbai, Pune)'}
                className="w-full rounded-xl border border-[#DED7C6] dark:border-[#2A3830] bg-[#F7F3E8] dark:bg-[#111714] px-3.5 py-2.5 text-sm text-[#1D2923] dark:text-[#F3EFE6] min-h-[48px]"
              />
            </div>

            <div className="flex flex-wrap sm:flex-nowrap items-center gap-2 shrink-0">
              <button
                type="submit"
                disabled={weatherBusy || gpsBusy || !cityInput.trim()}
                className="flex-1 sm:flex-initial inline-flex items-center justify-center gap-2 rounded-xl bg-[#123524] px-4 py-2.5 text-xs font-semibold text-[#F7F3E8] hover:bg-[#1B4A33] transition-colors min-h-[48px] disabled:opacity-60 whitespace-nowrap"
              >
                <Check className="w-3.5 h-3.5 shrink-0" />
                <span>{weatherBusy && !gpsBusy ? t('common.loading') : t('common.save')}</span>
              </button>

              <button
                type="button"
                data-testid="settings-use-gps-btn"
                disabled={weatherBusy || gpsBusy}
                onClick={handleUseBrowserGps}
                className="flex-1 sm:flex-initial inline-flex items-center justify-center gap-1.5 rounded-xl border border-[#CBD5BC] dark:border-[#2A3830] bg-[#E4EAD9]/75 dark:bg-[#223028] px-4 py-2.5 text-xs font-semibold text-[#123524] dark:text-[#D9E5DC] hover:bg-[#E4EAD9] dark:hover:bg-[#2B3C32] transition-colors min-h-[48px] disabled:opacity-60 whitespace-nowrap"
              >
                <Compass className="w-4 h-4 shrink-0" />
                <span>{gpsBusy ? (isHi ? 'खोज रहा है...' : 'Locating...') : isHi ? 'GPS से चुनें' : 'Use GPS'}</span>
              </button>
            </div>
          </form>

          {weatherCache && (
            <div
              data-testid="settings-weather-details"
              className="rounded-xl border border-[#DED7C6] dark:border-[#2A3830] bg-[#F7F3E8] dark:bg-[#111714] p-3.5 sm:p-4 space-y-3"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-[#123524] dark:text-[#F3EFE6]">
                    {weatherCache.currentCondition} · {weatherCache.locationLabel}
                  </p>
                  <p className="text-[11px] text-[#526057] dark:text-[#9BB39E]">
                    Open-Meteo · {formatDateTime12h(weatherCache.fetchedAt, language)}
                  </p>
                </div>
                <button
                  type="button"
                  data-testid="settings-refresh-weather-btn"
                  disabled={weatherBusy || gpsBusy}
                  onClick={() => void onRefreshWeather({ forceRefresh: true })}
                  className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-[#CBD5BC] dark:border-[#2A3830] bg-white dark:bg-[#1A231E] px-3 py-2 text-xs font-semibold text-[#123524] dark:text-[#D9E5DC] hover:bg-[#E4EAD9]/60 min-h-[44px] disabled:opacity-60 whitespace-nowrap"
                >
                  <RefreshCw className={`w-3.5 h-3.5 shrink-0 ${weatherBusy ? 'animate-spin' : ''}`} />
                  <span>{isHi ? 'मौसम ताज़ा करें' : 'Refresh weather'}</span>
                </button>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 sm:gap-2.5">
                <div className="rounded-xl bg-white dark:bg-[#1A231E] border border-[#DED7C6]/80 dark:border-[#2A3830] p-2.5 sm:p-3">
                  <p className="text-[11px] text-[#526057] dark:text-[#9BB39E]">
                    {isHi ? 'तापमान' : 'Temp'}
                  </p>
                  <p className="mt-0.5 font-mono-tabular text-base sm:text-lg font-semibold text-[#1D2923] dark:text-[#F3EFE6]">
                    {weatherCache.currentTempC}°C
                  </p>
                </div>
                <div className="rounded-xl bg-white dark:bg-[#1A231E] border border-[#DED7C6]/80 dark:border-[#2A3830] p-2.5 sm:p-3">
                  <p className="text-[11px] text-[#526057] dark:text-[#9BB39E]">
                    {isHi ? 'नमी' : 'Humidity'}
                  </p>
                  <p className="mt-0.5 font-mono-tabular text-base sm:text-lg font-semibold text-[#1D2923] dark:text-[#F3EFE6]">
                    {weatherCache.currentHumidity}%
                  </p>
                </div>
                <div className="rounded-xl bg-white dark:bg-[#1A231E] border border-[#DED7C6]/80 dark:border-[#2A3830] p-2.5 sm:p-3">
                  <p className="text-[11px] text-[#526057] dark:text-[#9BB39E]">
                    {isHi ? 'बारिश' : 'Rain'}
                  </p>
                  <p className="mt-0.5 font-mono-tabular text-base sm:text-lg font-semibold text-[#123524] dark:text-[#9BB39E]">
                    {weatherCache.currentPrecipitationChance}%
                  </p>
                </div>
                <div className="rounded-xl bg-white dark:bg-[#1A231E] border border-[#DED7C6]/80 dark:border-[#2A3830] p-2.5 sm:p-3">
                  <p className="text-[11px] text-[#526057] dark:text-[#9BB39E]">UV</p>
                  <p className="mt-0.5 font-mono-tabular text-base sm:text-lg font-semibold text-[#C26A4A]">
                    {weatherCache.currentUvIndex}
                  </p>
                </div>
              </div>
            </div>
          )}

          {locationMsg && (
            <p role="status" className="text-xs font-medium text-[#123524] dark:text-[#A9CBB2]">
              {locationMsg}
            </p>
          )}
          {(locationErr || weatherError) && (
            <p role="alert" className="text-xs font-medium text-[#B34B2D] dark:text-[#F4A088]">
              {locationErr ||
                sanitizeClientErrorMessage(
                  weatherError || '',
                  isHi ? 'मौसम स्थान सहेजा नहीं जा सका।' : 'Could not update weather location right now.',
                )}
            </p>
          )}
        </section>
      )}

      {/* Sounds & Haptics (Toggle + Volume Slider only) */}
      <section
        aria-label={isHi ? 'ध्वनि और हैप्टिक सेटिंग्स' : 'Sounds & Haptics'}
        data-testid="settings-sounds-section"
        className="rounded-2xl border border-[#DED7C6] dark:border-[#2A3830] bg-white dark:bg-[#1A231E] p-3.5 sm:p-6 space-y-3 sm:space-y-4"
      >
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1">
            <div className="flex items-center gap-2 text-[#123524] dark:text-[#9BB39E]">
              {muted ? <VolumeX className="w-4 h-4 shrink-0" /> : <Volume2 className="w-4 h-4 shrink-0" />}
              <h2 className="font-display text-lg sm:text-xl font-semibold text-[#123524] dark:text-[#F3EFE6]">
                {isHi ? 'ध्वनि और स्पर्श (Haptics)' : 'Sounds & Haptics'}
              </h2>
            </div>
            <p className="text-xs text-[#526057] dark:text-[#B9C5BD]">
              {isHi
                ? 'सौम्य ध्वनियाँ — शांत समय (Quiet Hours) और टैब छिपा होने पर अपने आप बंद रहती हैं।'
                : 'Gentle interaction sounds — automatically silent during quiet hours and when the tab is hidden.'}
            </p>
          </div>

          <button
            type="button"
            data-testid="settings-sound-mute-toggle"
            data-sound="none"
            aria-pressed={muted}
            onClick={() => {
              const nextMuted = !muted;
              setMuted(nextMuted);
              if (!nextMuted) {
                play('tap');
              }
            }}
            className={`inline-flex items-center gap-2 rounded-xl px-4 py-2 text-xs font-semibold min-h-[48px] transition-colors ${
              muted
                ? 'border border-[#DED7C6] dark:border-[#2A3830] bg-[#F7F3E8] dark:bg-[#111714] text-[#526057] dark:text-[#B9C5BD]'
                : 'bg-[#123524] text-[#F7F3E8]'
            }`}
          >
            {muted ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
            <span>
              {muted
                ? isHi
                  ? 'ध्वनि बंद (Muted)'
                  : 'Muted'
                : isHi
                ? 'ध्वनि चालू'
                : 'Sounds on'}
            </span>
          </button>
        </div>

        {/* Master Volume Slider */}
        <div className="rounded-xl border border-[#DED7C6] dark:border-[#2A3830] bg-[#F7F3E8] dark:bg-[#111714] p-3.5 sm:p-4 space-y-2">
          <div className="flex items-center justify-between text-xs">
            <label htmlFor="settings-sound-volume" className="font-semibold text-[#123524] dark:text-[#F3EFE6]">
              {isHi ? 'मास्टर वॉल्यूम' : 'Master volume'}
            </label>
            <span className="font-mono-tabular font-semibold text-[#123524] dark:text-[#A9CBB2]">
              {Math.round(volume * 100)}%
            </span>
          </div>
          <input
            id="settings-sound-volume"
            type="range"
            min={0}
            max={100}
            step={5}
            value={Math.round(volume * 100)}
            disabled={muted}
            onChange={(e) => setVolume(Number(e.target.value) / 100)}
            className="w-full accent-[#123524] dark:accent-[#A9CBB2] h-2 cursor-pointer disabled:opacity-45"
          />
          {isQuietHoursNow && (
            <p className="inline-flex items-center gap-1.5 text-[11px] font-medium text-[#526057] dark:text-[#B9C5BD]">
              <Moon className="w-3.5 h-3.5 shrink-0" />
              <span>
                {isHi
                  ? 'अभी शांत समय सक्रिय है — सभी ध्वनियाँ स्वतः शांत हैं।'
                  : 'Quiet hours are active — sounds are paused automatically.'}
              </span>
            </p>
          )}
        </div>
      </section>

      {/* Notifications & Quiet Hours Summary */}
      <section
        aria-label={isHi ? 'नोटिफ़िकेशन सेटिंग्स' : 'Notifications'}
        data-testid="settings-notifications-section"
        className="rounded-2xl border border-[#DED7C6] dark:border-[#2A3830] bg-white dark:bg-[#1A231E] p-3.5 sm:p-6 space-y-3 sm:space-y-4"
      >
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1 min-w-0">
            <div className="flex flex-wrap items-center gap-2 text-[#123524] dark:text-[#9BB39E]">
              <Bell className="w-4 h-4 shrink-0" />
              <h2 className="font-display text-lg sm:text-xl font-semibold text-[#123524] dark:text-[#F3EFE6]">
                {isHi ? 'सूचनाएँ और रिमाइंडर' : 'Notifications'}
              </h2>
            </div>
            <p className="text-xs text-[#526057] dark:text-[#B9C5BD]">
              {schedule?.quietHoursEnabled
                ? isHi
                  ? `शांत समय सक्रिय: ${schedule.quietHoursStart || '22:30'} से ${schedule.quietHoursEnd || '07:00'} तक।`
                  : `Quiet hours active: ${schedule.quietHoursStart || '22:30'} to ${schedule.quietHoursEnd || '07:00'}.`
                : isHi
                ? 'नीचे दैनिक दिनचर्या में शांत समय (Quiet Hours) सेट कर सकते हैं।'
                : 'Configure quiet hours in your daily routine below.'}
            </p>
            {vacationMode && (
              <p className="text-[11px] font-medium text-[#8C6239] dark:text-[#E5B88B]">
                {isHi
                  ? 'अवकाश मोड सक्रिय: प्रति दिन अधिकतम एक केयरटेकर रिमाइंडर भेजा जाता है।'
                  : 'Holiday Mode active: sends at most one caretaker handoff reminder per day.'}
              </p>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {notifUi.status === 'not_enabled' && (
              <button
                type="button"
                data-testid="enable-reminders-btn"
                disabled={notifBusy}
                onClick={handleStartEnableFlow}
                className="inline-flex items-center gap-1.5 rounded-xl bg-[#123524] px-4 py-2 text-xs font-semibold text-[#F7F3E8] hover:bg-[#1B4A33] min-h-[48px] disabled:opacity-60"
              >
                <Bell className="w-4 h-4 shrink-0" />
                <span>{isHi ? 'रिमाइंडर चालू करें' : 'Enable reminders'}</span>
              </button>
            )}

            {notifUi.status === 'enabled' && pushSubscribed && (
              <button
                type="button"
                data-testid="turn-off-push-btn"
                disabled={notifBusy}
                onClick={() => void handleTurnOffPush()}
                className="inline-flex items-center gap-1.5 rounded-xl border border-[#DED7C6] dark:border-[#2A3830] bg-[#F7F3E8] dark:bg-[#111714] px-4 py-2 text-xs font-semibold text-[#123524] dark:text-[#F3EFE6] hover:bg-[#E4EAD9] dark:hover:bg-[#223028] min-h-[48px] disabled:opacity-60"
              >
                <BellOff className="w-3.5 h-3.5 shrink-0" />
                <span>{isHi ? 'बैकग्राउंड पुश बंद करें' : 'Turn off push'}</span>
              </button>
            )}

            {notifUi.status === 'enabled' && !pushSubscribed && vapidConfigured && (
              <button
                type="button"
                data-testid="connect-background-push-btn"
                disabled={notifBusy}
                onClick={() => void handleConfirmEnableNotifications()}
                className="inline-flex items-center gap-1.5 rounded-xl bg-[#123524] px-4 py-2 text-xs font-semibold text-[#F7F3E8] hover:bg-[#1B4A33] min-h-[48px] disabled:opacity-60"
              >
                <Smartphone className="w-4 h-4 shrink-0" />
                <span>{isHi ? 'बैकग्राउंड पुश जोड़ें' : 'Connect background push'}</span>
              </button>
            )}

            <button
              type="button"
              data-testid="test-alert-btn"
              data-sound="none"
              disabled={notifBusy}
              onClick={() => void handleSendTestNotification()}
              className="inline-flex items-center gap-1.5 rounded-xl border border-[#DED7C6] dark:border-[#2A3830] bg-[#F7F3E8] dark:bg-[#111714] px-4 py-2 text-xs font-semibold text-[#123524] dark:text-[#F3EFE6] hover:bg-[#E4EAD9] dark:hover:bg-[#223028] min-h-[48px] disabled:opacity-60"
            >
              <Bell className="w-3.5 h-3.5 shrink-0" />
              <span>{isHi ? 'टेस्ट अलर्ट' : 'Test alert'}</span>
            </button>
          </div>
        </div>

        {/* Clear Status Summary Bar */}
        <div
          data-testid="notification-status-summary"
          className="rounded-xl border border-[#DED7C6] dark:border-[#2A3830] bg-[#F7F3E8] dark:bg-[#111714] px-3.5 py-3 flex flex-wrap items-center justify-between gap-2 text-xs"
        >
          <div className="flex items-center gap-2 min-w-0">
            {notifUi.status === 'enabled' ? (
              <CheckCircle2 className="w-4 h-4 text-[#123524] dark:text-[#A9CBB2] shrink-0" />
            ) : notifUi.status === 'install_required_ios' ? (
              <Smartphone className="w-4 h-4 text-[#8C6239] dark:text-[#E5B88B] shrink-0" />
            ) : (
              <Bell className="w-4 h-4 text-[#526057] dark:text-[#B9C5BD] shrink-0" />
            )}
            <span className="font-semibold text-[#123524] dark:text-[#F3EFE6]">
              {notifUi.status === 'enabled'
                ? isHi
                  ? 'सूचनाएँ चालू हैं'
                  : 'Notifications enabled'
                : notifUi.status === 'permission_required'
                ? isHi
                  ? 'अनुमति आवश्यक है'
                  : 'Permission required'
                : notifUi.status === 'blocked'
                ? isHi
                  ? 'ब्राउज़र सूचनाएँ अवरुद्ध हैं'
                  : 'Browser notifications blocked'
                : notifUi.status === 'install_required_ios'
                ? isHi
                  ? 'सूचनाएँ चालू करने के लिए Plantify इंस्टॉल करें'
                  : 'Install Plantify to enable notifications'
                : notifUi.status === 'unsupported'
                ? isHi
                  ? 'इस ब्राउज़र में वेब पुश समर्थित नहीं'
                  : 'Browser push unavailable'
                : isHi
                ? 'सूचनाएँ अभी चालू नहीं हैं'
                : 'Notifications not enabled'}
            </span>
          </div>

          <span className="text-[11px] font-medium text-[#526057] dark:text-[#B9C5BD]">
            {notifUi.status === 'enabled'
              ? pushSubscribed
                ? isHi
                  ? 'बैकग्राउंड Web Push सक्रिय'
                  : 'Background Web Push active'
                : isHi
                ? 'सर्विस वर्कर और इन-ऐप अलर्ट सक्रिय'
                : 'Service Worker & in-app alerts active'
              : isHi
              ? 'इन-ऐप अलर्ट सक्रिय हैं'
              : 'In-app alerts active'}
          </span>
        </div>

        {/* Pre-Permission Explanation Card (only after explicit tap on Enable reminders) */}
        {notifUi.status === 'permission_required' && (
          <div
            data-testid="notification-permission-explanation"
            className="rounded-xl border border-[#123524]/25 dark:border-[#9BB39E]/30 bg-[#EBF2EA] dark:bg-[#15241B] p-4 space-y-3"
          >
            <div className="space-y-1">
              <p className="text-xs font-semibold text-[#123524] dark:text-[#F3EFE6]">
                {isHi
                  ? 'Plantify को सूचना अनुमति क्यों चाहिए?'
                  : 'Why Plantify asks for notification permission'}
              </p>
              <p className="text-xs text-[#314237] dark:text-[#C8D4CC] leading-relaxed">
                {isHi
                  ? 'हम केवल आपके पौधों को पानी देने, खाद देने और अवकाश मोड केयरटेकर रिमाइंडर भेजते हैं। शांत समय (22:30–07:00) का हमेशा सम्मान किया जाता है।'
                  : 'We only send helpful watering, fertilizing, plant care, and Holiday Mode caretaker reminders. Quiet hours (22:30–07:00) are always respected — zero spam.'}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                data-testid="confirm-allow-notifications-btn"
                disabled={notifBusy}
                onClick={() => void handleConfirmEnableNotifications()}
                className="inline-flex items-center gap-1.5 rounded-xl bg-[#123524] px-4 py-2 text-xs font-semibold text-[#F7F3E8] hover:bg-[#1B4A33] min-h-[48px] disabled:opacity-60"
              >
                <Check className="w-4 h-4 shrink-0" />
                <span>{isHi ? 'सूचनाओं की अनुमति दें' : 'Allow notifications'}</span>
              </button>
              <button
                type="button"
                data-testid="cancel-allow-notifications-btn"
                disabled={notifBusy}
                onClick={() => setExplainingPermission(false)}
                className="inline-flex items-center rounded-xl border border-[#DED7C6] dark:border-[#2A3830] bg-white dark:bg-[#111714] px-4 py-2 text-xs font-semibold text-[#526057] dark:text-[#B9C5BD] min-h-[48px]"
              >
                {isHi ? 'अभी नहीं' : 'Not now'}
              </button>
            </div>
          </div>
        )}

        {/* iOS Safari Home Screen Installation Guide */}
        {notifUi.status === 'install_required_ios' && (
          <div
            data-testid="ios-install-instructions"
            className="rounded-xl border border-[#D4B483]/50 bg-[#FDF8EF] dark:bg-[#231D14] p-4 space-y-2.5 text-xs text-[#3D2E18] dark:text-[#F0DFC4]"
          >
            <p className="font-semibold">
              {isHi
                ? 'iPhone / iPad पर सूचनाएँ पाने के लिए होम स्क्रीन पर जोड़ें'
                : 'Add Plantify to your Home Screen for iPhone & iPad alerts'}
            </p>
            <p className="leading-relaxed opacity-90">
              {isHi
                ? 'Apple iOS पर वेब पुश सूचनाएँ केवल होम स्क्रीन पर इंस्टॉल किए गए Safari वेब ऐप में काम करती हैं। सामान्य ब्राउज़र टैब या बैकग्राउंड टाइमर iOS पर गारंटीड अलर्ट नहीं भेज सकते।'
                : 'iOS requires installing Plantify to your Home Screen before web push notifications can be enabled. Local browser timers in a tab cannot guarantee background notifications on iOS.'}
            </p>
            <ol className="space-y-1.5 pl-1 list-none">
              <li className="flex items-center gap-2">
                <Share className="w-3.5 h-3.5 shrink-0" />
                <span>
                  {notifUi.platformInfo.isIOSSafari
                    ? isHi
                      ? '1. नीचे Safari टूलबार में Share (साझा करें) बटन टैप करें।'
                      : '1. Tap the Share button in the Safari toolbar.'
                    : isHi
                    ? '1. इस लिंक को पहले Apple Safari में खोलें और Share बटन टैप करें।'
                    : '1. Open Plantify in Apple Safari and tap the Share button.'}
                </span>
              </li>
              <li className="flex items-center gap-2">
                <PlusSquare className="w-3.5 h-3.5 shrink-0" />
                <span>
                  {isHi
                    ? '2. नीचे स्क्रॉल करके "Add to Home Screen" चुनें और जोड़ें।'
                    : '2. Scroll down and tap "Add to Home Screen".'}
                </span>
              </li>
              <li className="flex items-center gap-2">
                <Smartphone className="w-3.5 h-3.5 shrink-0" />
                <span>
                  {isHi
                    ? '3. होम स्क्रीन आइकन से Plantify खोलकर "रिमाइंडर चालू करें" दबाएँ।'
                    : '3. Open Plantify from your Home Screen icon, then tap "Enable reminders".'}
                </span>
              </li>
            </ol>
          </div>
        )}

        {/* Blocked Permission Help + Recheck (No repeated auto-prompting) */}
        {notifUi.status === 'blocked' && (
          <div
            data-testid="notification-blocked-guide"
            className="rounded-xl border border-[#DED7C6] dark:border-[#2A3830] bg-[#F7F3E8] dark:bg-[#111714] p-4 space-y-2.5 text-xs text-[#526057] dark:text-[#B9C5BD]"
          >
            <p className="font-semibold text-[#123524] dark:text-[#F3EFE6]">
              {isHi
                ? 'सूचना अनुमति ब्राउज़र सेटिंग में अवरुद्ध है'
                : 'Notifications are blocked in your browser settings'}
            </p>
            <p className="leading-relaxed">
              {notifUi.platformInfo.isIOS
                ? isHi
                  ? 'iPhone / iPad पर बदलने के लिए: Settings ऐप खोलें → Plantify (या Notifications) → Allow Notifications चालू करें, फिर नीचे पुनः जांचें दबाएँ।'
                  : 'On iPhone/iPad: open Settings → Notifications → Plantify (or Safari Website Settings) → Allow Notifications, then tap Recheck below.'
                : notifUi.platformInfo.isAndroid
                ? isHi
                  ? 'Android Chrome पर बदलने के लिए: एड्रेस बार के पास लॉक/सेटिंग आइकन टैप करें → Permissions → Notifications → Allow चुनें।'
                  : 'On Android Chrome: tap the site settings/lock icon beside the address bar → Permissions → Notifications → Allow.'
                : isHi
                ? 'एड्रेस बार के पास साइट अनुमति (Lock/Tune) आइकन से Notifications को Allow करें।'
                : 'Open the site permissions icon beside the address bar and set Notifications to Allow.'}
            </p>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                data-testid="recheck-notification-permission-btn"
                disabled={notifBusy}
                onClick={() => void handleRecheckBlockedPermission()}
                className="inline-flex items-center gap-1.5 rounded-xl border border-[#DED7C6] dark:border-[#2A3830] bg-white dark:bg-[#1A231E] px-4 py-2 text-xs font-semibold text-[#123524] dark:text-[#F3EFE6] min-h-[48px] disabled:opacity-60"
              >
                <RefreshCw className="w-3.5 h-3.5 shrink-0" />
                <span>{isHi ? 'अनुमति पुनः जांचें' : 'Recheck permission'}</span>
              </button>
            </div>
          </div>
        )}

        {/* Enabled State Hint (e.g. Android/iOS active SW vs closed-app VAPID push) */}
        {notifUi.status === 'enabled' && !pushSubscribed && (
          <p className="text-[11px] text-[#526057] dark:text-[#B9C5BD] leading-relaxed">
            {vapidConfigured
              ? isHi
                ? 'फोन बंद या ऐप बंद होने पर भी रिमाइंडर पाने के लिए ऊपर "बैकग्राउंड पुश जोड़ें" टैप करें।'
                : 'Tap "Connect background push" above to receive care alerts even when Plantify is closed.'
              : isHi
              ? 'ऐप खुला या सक्रिय होने पर सर्विस वर्कर रिमाइंडर चलेंगे; बंद-ऐप बैकग्राउंड पुश के लिए सर्वर VAPID कुंजियाँ आवश्यक हैं।'
              : 'Service Worker alerts run when Plantify is active; server VAPID keys enable closed-app background push.'}
          </p>
        )}

        {notifUi.status === 'unsupported' && (
          <p className="text-xs text-[#526057] dark:text-[#B9C5BD] leading-relaxed">
            {isHi
              ? 'यह ब्राउज़र वेब नोटिफ़िकेशन समर्थित नहीं करता। आपके इन-ऐप नोटिफ़िकेशन सेंटर में सभी रिमाइंडर सक्रिय रहेंगे।'
              : 'This browser does not support Web Push notifications. In-app alerts and your notification center remain active.'}
          </p>
        )}

        {notifFeedback && (
          <p role="status" className="text-xs font-medium text-[#123524] dark:text-[#A9CBB2]">
            {notifFeedback}
          </p>
        )}
      </section>

      {/* Profile ("My name") — strictly separate from Emergency Caretaker */}
      <section
        aria-label={isHi ? 'प्रोफ़ाइल' : 'Profile'}
        className="rounded-2xl border border-[#DED7C6] dark:border-[#2A3830] bg-white dark:bg-[#1A231E] p-3.5 sm:p-6 space-y-3 sm:space-y-4"
      >
        <div className="flex items-center gap-2 text-[#123524] dark:text-[#9BB39E]">
          <UserRound className="w-4 h-4 shrink-0" />
          <h2 className="font-display text-lg sm:text-xl font-semibold text-[#123524] dark:text-[#F3EFE6]">
            {isHi ? 'प्रोफ़ाइल' : 'Profile'}
          </h2>
        </div>
        <p className="text-xs text-[#526057] dark:text-[#B9C5BD]">
          {isHi
            ? 'यह नाम आपके डैशबोर्ड अभिवादन और WhatsApp संदेश में मालिक के नाम के रूप में दिखता है (केयरटेकर से अलग)।'
            : 'Used for your dashboard greeting and the owner line in WhatsApp handoff messages (kept separate from your emergency caretaker).'}
        </p>

        <form onSubmit={(e) => void handleSaveMyName(e)} className="flex flex-col sm:flex-row sm:items-end gap-2.5 sm:gap-3">
          <div className="flex-1 min-w-0">
            <label
              htmlFor="settings-my-name-input"
              className="block text-xs font-semibold text-[#1D2923] dark:text-[#F3EFE6] mb-1.5"
            >
              {isHi ? 'मेरा नाम' : 'My name'}
            </label>
            <input
              id="settings-my-name-input"
              type="text"
              value={myNameInput}
              onChange={(e) => setMyNameInput(e.target.value)}
              placeholder={isHi ? 'अपना पूरा नाम लिखें' : 'Enter your name'}
              className="w-full rounded-xl border border-[#DED7C6] dark:border-[#2A3830] bg-[#F7F3E8] dark:bg-[#111714] px-3.5 py-2.5 text-sm text-[#1D2923] dark:text-[#F3EFE6] min-h-[48px]"
            />
          </div>
          <button
            type="submit"
            disabled={nameBusy}
            className="inline-flex items-center justify-center gap-2 rounded-xl bg-[#123524] px-5 py-2.5 text-xs font-semibold text-[#F7F3E8] hover:bg-[#1B4A33] transition-colors min-h-[48px] disabled:opacity-60"
          >
            <Check className="w-3.5 h-3.5 shrink-0" />
            <span>{nameBusy ? t('common.loading') : t('common.save')}</span>
          </button>
        </form>

        {nameMsg && (
          <p className="text-xs font-medium text-[#123524] dark:text-[#9BB39E]">{nameMsg}</p>
        )}
        {nameErr && (
          <p className="text-xs font-medium text-[#B34B2D] dark:text-[#F4A088]">{nameErr}</p>
        )}
      </section>

      {/* Emergency Caretaker (Supabase profiles + WhatsApp Handoff) */}
      <EmergencyCaretakerPanel
        profileRow={profileRow}
        ownerName={ownerName}
        dueTodayPlants={dueTodayPlants}
        today={todayStr}
        onSaveCaretaker={onSaveCaretaker}
        onRemoveCaretaker={onRemoveCaretaker}
      />

      {/* Editable Daily Routine */}
      <section className="rounded-2xl sm:rounded-3xl border border-[#DED7C6] dark:border-[#2A3830] bg-[#F7F3E8] dark:bg-[#111714] p-3.5 sm:p-6">
        <RoutineOnboarding
          ownerId={user.id}
          initialProfile={profile}
          initialSchedule={schedule}
          language={language}
          onSave={onSaveRoutine}
        />
      </section>

      {/* Account, Privacy, Export & Delete */}
      <section className="rounded-2xl sm:rounded-3xl border border-[#DED7C6] dark:border-[#2A3830] bg-white dark:bg-[#1A231E] p-3.5 sm:p-6 space-y-3.5 sm:space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 text-[#123524] dark:text-[#9BB39E]">
            <ShieldCheck className="w-5 h-5 shrink-0" />
            <div>
              <h2 className="font-display text-xl font-semibold text-[#123524] dark:text-[#F3EFE6]">
                {isHi ? 'खाता और गोपनीयता' : 'Account & Privacy'}
              </h2>
              <p className="text-xs text-[#526057] dark:text-[#B9C5BD]">
                {isHi
                  ? `साइन-इन खाता: ${user.email || user.id}`
                  : `Signed in as ${user.email || user.id}`}
                {isDemoAuthUser(user) ? (isHi ? ' · डेमो मोड' : ' · Demo Mode') : ''}
              </p>
            </div>
          </div>

          <button
            type="button"
            data-testid="settings-privacy-notice-btn"
            onClick={() => setShowPrivacyNotice(true)}
            className="inline-flex items-center gap-2 rounded-xl border border-[#DED7C6] dark:border-[#2A3830] bg-[#F7F3E8] dark:bg-[#111714] px-4 py-2.5 text-xs font-semibold text-[#123524] dark:text-[#F3EFE6] hover:bg-[#E4EAD9] dark:hover:bg-[#223028] transition-colors min-h-[48px]"
          >
            <FileText className="w-4 h-4 shrink-0" />
            <span>{isHi ? 'गोपनीयता सूचना पढ़ें' : 'Privacy Notice'}</span>
          </button>
        </div>

        <p className="text-xs text-[#526057] dark:text-[#B9C5BD] leading-relaxed rounded-xl border border-[#DED7C6] dark:border-[#2A3830] bg-[#F7F3E8] dark:bg-[#111714] p-3.5">
          {isHi
            ? 'आपके पौधे और निजी फ़ोटो आपके खाते में सहेजे जाते हैं। स्कैन फ़ोटो Pl@ntNet और Google Gemini को भेजी जाती हैं, और सहायक प्रश्न Google Gemini को भेजे जाते हैं। केयरटेकर फ़ोन नंबर तीसरे पक्ष का डेटा है जिसे आप कभी भी हटा सकते हैं।'
            : 'Your plants and private photos are stored in your account. Scan photos are sent to Pl@ntNet and Google Gemini, and assistant messages are sent to Google Gemini. Caretaker phone numbers are third-party data you can remove at any time.'}
        </p>

        {isDemoAuthUser(user) && (
          <div
            data-testid="settings-demo-switcher"
            className="rounded-2xl border border-[#DED7C6] dark:border-[#2A3830] bg-[#F7F3E8] dark:bg-[#111714] p-3.5 sm:p-4 space-y-2.5"
          >
            <div className="space-y-0.5">
              <h3 className="text-sm font-semibold text-[#123524] dark:text-[#F3EFE6]">
                {isHi ? 'डेमो खाता बदलें' : 'Switch Demo Account'}
              </h3>
              <p className="text-xs text-[#526057] dark:text-[#B9C5BD]">
                {isHi
                  ? 'प्रत्येक डेमो प्रोफ़ाइल के अपने अलग पौधे और शेड्यूल होते हैं। किसी भी समय बदलें या साइन आउट करें।'
                  : 'Each demo profile keeps its own separate plants and schedule. Switch anytime or sign out below.'}
              </p>
            </div>
            <div className="space-y-1.5">
              {readSavedDemoProfiles().map((preset) => {
                const isCurrent =
                  (user.email || '').trim().toLowerCase() === preset.email.trim().toLowerCase();
                return (
                  <button
                    key={preset.email}
                    type="button"
                    disabled={isCurrent}
                    onClick={() => {
                      void signInDemoInstant({
                        mode: 'login',
                        identifier: preset.email,
                        displayName: preset.displayName,
                      });
                    }}
                    className={`w-full text-left rounded-xl border px-3 py-2.5 min-h-[48px] flex items-center justify-between gap-2 transition-colors ${
                      isCurrent
                        ? 'border-[#123524] dark:border-[#9BB39E] bg-[#E4EAD9] dark:bg-[#223028] text-[#123524] dark:text-[#F3EFE6]'
                        : 'border-[#DED7C6] dark:border-[#2A3830] bg-white dark:bg-[#1A231E] text-[#1D2923] dark:text-[#F3EFE6] hover:border-[#123524] dark:hover:border-[#9BB39E]'
                    }`}
                  >
                    <div className="min-w-0">
                      <span className="text-xs font-semibold block truncate">
                        {preset.displayName}
                      </span>
                      <span className="text-[11px] font-mono-tabular text-[#526057] dark:text-[#B9C5BD] block truncate">
                        {preset.email}
                      </span>
                    </div>
                    <span className="text-[11px] font-semibold shrink-0 text-[#1F4E3D] dark:text-[#9BB39E]">
                      {isCurrent
                        ? isHi
                          ? 'सक्रिय'
                          : 'Active'
                        : isHi
                        ? 'बदलें'
                        : 'Switch'}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {!isDemoAuthUser(user) && (
          <>
            <form onSubmit={(e) => void handlePasswordUpdate(e)} className="flex flex-wrap items-end gap-3">
              <div className="w-full sm:flex-1 sm:min-w-[200px] min-w-0">
                <label className="block text-xs font-medium text-[#526057] dark:text-[#B9C5BD] mb-1">
                  {isHi ? 'खाते का पासवर्ड बदलें' : 'Update Account Password'}
                </label>
                <input
                  type="password"
                  minLength={8}
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  placeholder={isHi ? 'नया पासवर्ड (कम से कम 8 अक्षर)' : 'New password (min 8 chars)'}
                  className="w-full rounded-xl border border-[#DED7C6] dark:border-[#2A3830] bg-[#F7F3E8] dark:bg-[#111714] px-3.5 py-2.5 text-sm min-h-[48px]"
                />
              </div>
              <button
                type="submit"
                disabled={pwBusy || newPassword.length < 8}
                className="inline-flex items-center gap-2 rounded-xl bg-[#123524] px-4 py-2.5 text-xs font-semibold text-[#F7F3E8] min-h-[48px] disabled:opacity-60"
              >
                <KeyRound className="w-3.5 h-3.5" />
                <span>
                  {pwBusy
                    ? isHi
                      ? 'अपडेट हो रहा है...'
                      : 'Updating...'
                    : isHi
                    ? 'पासवर्ड अपडेट करें'
                    : 'Update Password'}
                </span>
              </button>
            </form>

            {pwMsg && (
              <p className="text-xs font-medium text-[#123524] dark:text-[#9BB39E]">{pwMsg}</p>
            )}
            {pwErr && (
              <p className="text-xs font-medium text-[#B34B2D] dark:text-[#F4A088]">{pwErr}</p>
            )}
          </>
        )}

        <div className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-[#DED7C6] dark:border-[#2A3830]">
          <button
            type="button"
            disabled={exportBusy}
            onClick={() => void handleExportData()}
            className="inline-flex items-center gap-2 rounded-xl border border-[#DED7C6] dark:border-[#2A3830] px-4 py-2.5 text-xs font-semibold text-[#123524] dark:text-[#F3EFE6] min-h-[48px] disabled:opacity-60"
          >
            <Download className="w-4 h-4" />
            <span>{exportBusy ? t('common.loading') : t('settings.exportData')}</span>
          </button>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void onSignOut()}
              className="inline-flex items-center gap-1.5 rounded-xl border border-[#DED7C6] dark:border-[#2A3830] px-4 py-2.5 text-xs font-semibold text-[#123524] dark:text-[#F3EFE6] min-h-[48px]"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span>{t('auth.signOut')}</span>
            </button>

            <button
              type="button"
              onClick={() => void onSignOutAll()}
              className="inline-flex items-center gap-1.5 rounded-xl border border-[#C26A4A]/40 px-4 py-2.5 text-xs font-semibold text-[#B34B2D] dark:text-[#F4A088] min-h-[48px]"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span>{t('settings.signOutAll')}</span>
            </button>
          </div>
        </div>

        {exportMsg && (
          <p className="text-xs font-medium text-[#123524] dark:text-[#9BB39E]">{exportMsg}</p>
        )}
        {exportErr && <p className="text-xs font-medium text-[#B34B2D] dark:text-[#F4A088]">{exportErr}</p>}

        {/* Permanent Self-Service Account Deletion */}
        <div className="pt-4 border-t border-[#DED7C6] dark:border-[#2A3830] space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="space-y-0.5">
              <h3 className="text-sm font-semibold text-[#9E3524] dark:text-[#F09A8A] flex items-center gap-1.5">
                <AlertTriangle className="w-4 h-4 shrink-0" />
                <span>{isHi ? 'मेरा खाता हटाएँ' : 'Delete My Account'}</span>
              </h3>
              <p className="text-xs text-[#526057] dark:text-[#B9C5BD]">
                {isHi
                  ? 'यह आपके सभी पौधे, निजी फ़ोटो, प्रोफ़ाइल और स्थानीय कैश को स्थायी रूप से हटा देगा।'
                  : 'Permanently removes your account, plants, private photos, profile, and local offline data.'}
              </p>
            </div>

            {!deletePanelOpen && (
              <button
                type="button"
                onClick={() => {
                  setDeletePanelOpen(true);
                  setDeleteConfirmInput('');
                  setDeleteErr(null);
                }}
                className="inline-flex items-center gap-1.5 rounded-xl border border-red-600/40 bg-red-50/70 dark:bg-red-950/30 px-4 py-2.5 text-xs font-semibold text-red-700 dark:text-red-300 hover:bg-red-100/80 dark:hover:bg-red-950/50 transition-colors min-h-[48px]"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>{isHi ? 'खाता हटाएँ' : 'Delete Account'}</span>
              </button>
            )}
          </div>

          {deletePanelOpen && (
            <form
              onSubmit={(e) => void handleConfirmDeleteAccount(e)}
              className="rounded-2xl border border-red-600/35 bg-red-50/60 dark:bg-red-950/25 p-4 space-y-3"
            >
              <label
                htmlFor="settings-delete-account-confirm"
                className="block text-xs font-semibold text-red-800 dark:text-red-200"
              >
                {isHi
                  ? 'स्थायी रूप से हटाने की पुष्टि करने के लिए नीचे DELETE लिखें:'
                  : 'Type DELETE below to permanently delete your account and private photos:'}
              </label>
              <div className="flex flex-col sm:flex-row sm:items-center gap-3">
                <input
                  id="settings-delete-account-confirm"
                  type="text"
                  autoComplete="off"
                  spellCheck={false}
                  value={deleteConfirmInput}
                  onChange={(e) => setDeleteConfirmInput(e.target.value)}
                  placeholder="DELETE"
                  className="flex-1 rounded-xl border border-red-600/35 bg-white dark:bg-[#111714] px-3.5 py-2.5 text-base text-[#1D2923] dark:text-[#F3EFE6] min-h-[48px]"
                />
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={deleteBusy}
                    onClick={() => {
                      setDeletePanelOpen(false);
                      setDeleteConfirmInput('');
                      setDeleteErr(null);
                    }}
                    className="rounded-xl border border-[#DED7C6] dark:border-[#2A3830] bg-white dark:bg-[#1A231E] px-4 py-2.5 text-xs font-semibold text-[#1D2923] dark:text-[#F3EFE6] min-h-[48px]"
                  >
                    {t('common.cancel')}
                  </button>
                  <button
                    type="submit"
                    disabled={deleteBusy || deleteConfirmInput !== 'DELETE'}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-red-700 hover:bg-red-800 px-4 py-2.5 text-xs font-semibold text-white min-h-[48px] disabled:opacity-50"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>
                      {deleteBusy
                        ? isHi
                          ? 'हटाया जा रहा है...'
                          : 'Deleting...'
                        : isHi
                        ? 'स्थायी रूप से हटाएँ'
                        : 'Confirm Delete'}
                    </span>
                  </button>
                </div>
              </div>
              {deleteErr && <p className="text-xs font-medium text-red-700 dark:text-red-300">{deleteErr}</p>}
            </form>
          )}
        </div>
      </section>

      {showPrivacyNotice && (
        <Suspense fallback={null}>
          <PrivacyNoticePage
            language={language}
            onClose={() => setShowPrivacyNotice(false)}
          />
        </Suspense>
      )}
    </div>
  );
};
