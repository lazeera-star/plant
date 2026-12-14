import React, { useEffect, useState } from 'react';
import type { User } from '@supabase/supabase-js';
import {
  AlertTriangle,
  Bell,
  Check,
  Download,
  FileText,
  KeyRound,
  LogOut,
  Moon,
  ShieldCheck,
  Trash2,
  UserRound,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { SUPPORTED_LANGUAGES } from '../i18n';
import {
  getBrowserNotificationPermission,
  requestBrowserNotificationPermission,
  showLocalTaskNotification,
} from '../lib/localReminders';
import { play, useSoundPreferences } from '../lib/sound';
import {
  updateSupabasePassword,
  type SupabasePlantRow,
  type SupabaseProfileRow,
} from '../lib/supabase';
import type { SupportedLanguage, ThemePreference, UserProfile, UserSchedule } from '../types';
import { EmergencyCaretakerPanel } from './EmergencyCaretakerPanel';
import { PrivacyNoticePage } from './PrivacyNoticePage';
import { PWAInstallButton } from './PWAInstallButton';
import { RoutineOnboarding } from './RoutineOnboarding';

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

  const [notifPermission, setNotifPermission] = useState(() => getBrowserNotificationPermission());
  const [notifFeedback, setNotifFeedback] = useState<string | null>(null);
  const [showPrivacyNotice, setShowPrivacyNotice] = useState(false);

  useEffect(() => {
    setMyNameInput(ownerName);
  }, [ownerName]);

  const handleEnableNotifications = async () => {
    const result = await requestBrowserNotificationPermission();
    setNotifPermission(result);
    if (result === 'granted') {
      play('notification');
      setNotifFeedback(
        isHi
          ? 'ब्राउज़र रिमाइंडर चालू हो गए हैं।'
          : 'Browser care reminders are now enabled.',
      );
    } else if (result === 'denied') {
      play('error');
      setNotifFeedback(
        isHi
          ? 'ब्राउज़र सेटिंग में नोटिफ़िकेशन अवरुद्ध हैं — आप इन-ऐप नोटिफ़िकेशन सेंटर उपयोग कर सकते हैं।'
          : 'Notifications are blocked in browser settings — in-app alerts remain active.',
      );
    }
  };

  const handleSendTestNotification = () => {
    play('notification');
    if (notifPermission === 'granted') {
      showLocalTaskNotification({
        title: isHi ? 'Plantify देखभाल रिमाइंडर' : 'Plantify Care Reminder',
        body: isHi
          ? 'यह एक परीक्षण सूचना है — शांत समय में सूचनाएँ अपने आप रुक जाती हैं।'
          : 'Test alert — reminders automatically pause during quiet hours.',
        tag: 'plantify-test-reminder',
      });
    }
    setNotifFeedback(
      isHi
        ? 'परीक्षण सूचना भेजी गई।'
        : 'Test care alert sent.',
    );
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

  return (
    <div className="space-y-6 sm:space-y-8 max-w-5xl">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="font-display text-2xl sm:text-3xl font-semibold text-[#123524] dark:text-[#F3EFE6]">
          {t('settings.title')}
        </h1>
        <PWAInstallButton />
      </div>

      {/* Language & Theme */}
      <section className="rounded-2xl border border-[#DED7C6] dark:border-[#2A3830] bg-white dark:bg-[#1A231E] p-5 sm:p-6 grid sm:grid-cols-2 gap-6">
        <div>
          <label className="block text-xs font-semibold text-[#123524] dark:text-[#F3EFE6] mb-2">
            {t('settings.language')}
          </label>
          <div className="flex flex-wrap gap-2">
            {SUPPORTED_LANGUAGES.map((l) => (
              <button
                key={l.code}
                type="button"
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
          <div className="flex flex-wrap gap-2">
            {(['system', 'light', 'dark'] as ThemePreference[]).map((tm) => (
              <button
                key={tm}
                type="button"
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

      {/* Sounds & Haptics (Toggle + Volume Slider only) */}
      <section
        aria-label={isHi ? 'ध्वनि और हैप्टिक सेटिंग्स' : 'Sounds & Haptics'}
        data-testid="settings-sounds-section"
        className="rounded-2xl border border-[#DED7C6] dark:border-[#2A3830] bg-white dark:bg-[#1A231E] p-5 sm:p-6 space-y-4"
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
        <div className="rounded-xl border border-[#DED7C6] dark:border-[#2A3830] bg-[#F7F3E8] dark:bg-[#111714] p-4 space-y-2">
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
        className="rounded-2xl border border-[#DED7C6] dark:border-[#2A3830] bg-white dark:bg-[#1A231E] p-5 sm:p-6 space-y-4"
      >
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1">
            <div className="flex items-center gap-2 text-[#123524] dark:text-[#9BB39E]">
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
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {notifPermission !== 'granted' && notifPermission !== 'unsupported' && (
              <button
                type="button"
                onClick={() => void handleEnableNotifications()}
                className="inline-flex items-center gap-1.5 rounded-xl bg-[#123524] px-4 py-2 text-xs font-semibold text-[#F7F3E8] hover:bg-[#1B4A33] min-h-[48px]"
              >
                <Bell className="w-4 h-4" />
                <span>{isHi ? 'रिमाइंडर चालू करें' : 'Enable reminders'}</span>
              </button>
            )}
            <button
              type="button"
              data-sound="none"
              onClick={handleSendTestNotification}
              className="inline-flex items-center gap-1.5 rounded-xl border border-[#DED7C6] dark:border-[#2A3830] bg-[#F7F3E8] dark:bg-[#111714] px-4 py-2 text-xs font-semibold text-[#123524] dark:text-[#F3EFE6] hover:bg-[#E4EAD9] dark:hover:bg-[#223028] min-h-[48px]"
            >
              <Bell className="w-3.5 h-3.5" />
              <span>{isHi ? 'टेस्ट अलर्ट' : 'Test alert'}</span>
            </button>
          </div>
        </div>

        <div className="text-xs text-[#526057] dark:text-[#B9C5BD] flex flex-wrap items-center gap-2">
          <span className="font-semibold text-[#123524] dark:text-[#F3EFE6]">
            {isHi ? 'ब्राउज़र स्थिति:' : 'Browser status:'}
          </span>
          <span>
            {notifPermission === 'granted'
              ? isHi
                ? 'अनुमति मिली'
                : 'Enabled'
              : notifPermission === 'denied'
              ? isHi
                ? 'अवरुद्ध (इन-ऐप अलर्ट चालू)'
                : 'Blocked (in-app alerts active)'
              : notifPermission === 'unsupported'
              ? isHi
                ? 'इस ब्राउज़र में समर्थित नहीं'
                : 'In-app alerts only'
              : isHi
              ? 'अभी अनुमति नहीं मांगी गई'
              : 'Not yet enabled'}
          </span>
        </div>

        {notifFeedback && (
          <p role="status" className="text-xs font-medium text-[#123524] dark:text-[#A9CBB2]">
            {notifFeedback}
          </p>
        )}
      </section>

      {/* Profile ("My name") — strictly separate from Emergency Caretaker */}
      <section
        aria-label={isHi ? 'प्रोफ़ाइल' : 'Profile'}
        className="rounded-2xl border border-[#DED7C6] dark:border-[#2A3830] bg-white dark:bg-[#1A231E] p-5 sm:p-6 space-y-4"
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

        <form onSubmit={(e) => void handleSaveMyName(e)} className="flex flex-col sm:flex-row sm:items-end gap-3">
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
      <section className="rounded-3xl border border-[#DED7C6] dark:border-[#2A3830] bg-[#F7F3E8] dark:bg-[#111714] p-5 sm:p-6">
        <RoutineOnboarding
          ownerId={user.id}
          initialProfile={profile}
          initialSchedule={schedule}
          language={language}
          onSave={onSaveRoutine}
        />
      </section>

      {/* Account, Privacy, Export & Delete */}
      <section className="rounded-3xl border border-[#DED7C6] dark:border-[#2A3830] bg-white dark:bg-[#1A231E] p-5 sm:p-6 space-y-5">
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
            ? 'आपके पौधे और निजी फ़ोटो आपके खाते में सहेजे जाते हैं। स्कैन फ़ोटो और सहायक प्रश्न Google Gemini को भेजे जाते हैं। केयरटेकर फ़ोन नंबर तीसरे पक्ष का डेटा है जिसे आप कभी भी हटा सकते हैं।'
            : 'Your plants and private photos are stored in your account. Scan photos and assistant messages are sent to Google Gemini. Caretaker phone numbers are third-party data you can remove at any time.'}
        </p>

        <form onSubmit={(e) => void handlePasswordUpdate(e)} className="flex flex-wrap items-end gap-3">
          <div className="flex-1 min-w-[200px]">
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
        <PrivacyNoticePage
          language={language}
          onClose={() => setShowPrivacyNotice(false)}
        />
      )}
    </div>
  );
};
