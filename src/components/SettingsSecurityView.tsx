import React, { useEffect, useState } from 'react';
import type { User } from '@supabase/supabase-js';
import { AlertTriangle, Check, Download, KeyRound, LogOut, ShieldCheck, Trash2, UserRound } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { SUPPORTED_LANGUAGES } from '../i18n';
import {
  updateSupabasePassword,
  type SupabasePlantRow,
  type SupabaseProfileRow,
} from '../lib/supabase';
import type { SupportedLanguage, ThemePreference, UserProfile, UserSchedule } from '../types';
import { EmergencyCaretakerPanel } from './EmergencyCaretakerPanel';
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

  useEffect(() => {
    setMyNameInput(ownerName);
  }, [ownerName]);

  const handleSaveMyName = async (e: React.FormEvent) => {
    e.preventDefault();
    setNameMsg(null);
    setNameErr(null);
    const trimmed = myNameInput.trim();
    if (!trimmed) {
      setNameErr(isHi ? 'कृपया अपना नाम दर्ज करें।' : 'Please enter your name.');
      return;
    }
    setNameBusy(true);
    try {
      await onSaveOwnerName(trimmed);
      setNameMsg(isHi ? 'आपका नाम प्रोफ़ाइल में सहेजा गया।' : 'Your name has been saved to your profile.');
    } catch (err) {
      setNameErr(err instanceof Error ? err.message : 'Unable to save your name.');
    } finally {
      setNameBusy(false);
    }
  };

  const handlePasswordUpdate = async (e: React.FormEvent) => {
    e.preventDefault();
    setPwMsg(null);
    setPwErr(null);
    if (newPassword.length < 8) {
      setPwErr(t('auth.passwordMinHint'));
      return;
    }
    setPwBusy(true);
    try {
      await updateSupabasePassword(newPassword);
      setNewPassword('');
      setPwMsg('Password updated for your Supabase account.');
    } catch (err) {
      setPwErr(err instanceof Error ? err.message : 'Unable to update password.');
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
      setExportMsg(
        isHi
          ? 'आपका व्यक्तिगत डेटा JSON फ़ाइल के रूप में डाउनलोड हो गया है।'
          : 'Your personal data JSON file has been downloaded.',
      );
    } catch (err) {
      setExportErr(err instanceof Error ? err.message : 'Unable to export personal data.');
    } finally {
      setExportBusy(false);
    }
  };

  const handleConfirmDeleteAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    setDeleteErr(null);
    if (deleteConfirmInput !== 'DELETE') {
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
      setDeleteErr(err instanceof Error ? err.message : 'Unable to delete account.');
      setDeleteBusy(false);
    }
  };

  return (
    <div className="space-y-8 max-w-5xl">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="font-display text-2xl sm:text-3xl font-semibold text-[#1D2923] dark:text-[#F3EFE6]">
          {t('settings.title')}
        </h1>
        <PWAInstallButton />
      </div>

      {/* Profile ("My name") — strictly separate from Emergency Caretaker */}
      <section
        aria-label={isHi ? 'प्रोफ़ाइल' : 'Profile'}
        className="rounded-2xl border border-[#E4DDD0] dark:border-[#2A3830] bg-white dark:bg-[#1A231E] p-5 sm:p-6 space-y-4"
      >
        <div className="flex items-center gap-2 text-[#1F4E3D] dark:text-[#9BB39E]">
          <UserRound className="w-4 h-4 shrink-0" />
          <h2 className="font-display text-lg sm:text-xl font-semibold text-[#1D2923] dark:text-[#F3EFE6]">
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
              className="w-full rounded-xl border border-[#E4DDD0] dark:border-[#2A3830] bg-[#FAF8F3] dark:bg-[#111714] px-3.5 py-2.5 text-sm text-[#1D2923] dark:text-[#F3EFE6] min-h-[44px]"
            />
          </div>
          <button
            type="submit"
            disabled={nameBusy}
            className="inline-flex items-center justify-center gap-2 rounded-xl bg-[#1F4E3D] px-5 py-2.5 text-xs font-semibold text-[#FAF8F3] hover:bg-[#173B2E] transition-colors min-h-[44px] disabled:opacity-60"
          >
            <Check className="w-3.5 h-3.5 shrink-0" />
            <span>{nameBusy ? t('common.loading') : t('common.save')}</span>
          </button>
        </form>

        {nameMsg && (
          <p className="text-xs font-medium text-[#1F4E3D] dark:text-[#9BB39E]">{nameMsg}</p>
        )}
        {nameErr && (
          <p className="text-xs font-medium text-[#C26A4A]">{nameErr}</p>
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

      {/* Language & Theme */}
      <section className="rounded-2xl border border-[#E4DDD0] dark:border-[#2A3830] bg-white dark:bg-[#1A231E] p-6 grid sm:grid-cols-2 gap-6">
        <div>
          <label className="block text-xs font-semibold text-[#1D2923] dark:text-[#F3EFE6] mb-2">
            {t('settings.language')}
          </label>
          <div className="flex flex-wrap gap-2">
            {SUPPORTED_LANGUAGES.map((l) => (
              <button
                key={l.code}
                type="button"
                onClick={() => void onChangeLanguage(l.code)}
                className={`rounded-xl px-3.5 py-2 text-xs font-semibold min-h-[40px] ${
                  language === l.code
                    ? 'bg-[#1F4E3D] text-[#FAF8F3]'
                    : 'border border-[#E4DDD0] dark:border-[#2A3830] text-[#1D2923] dark:text-[#F3EFE6]'
                }`}
              >
                {l.nativeName}
              </button>
            ))}
          </div>
        </div>

        <div>
          <label className="block text-xs font-semibold text-[#1D2923] dark:text-[#F3EFE6] mb-2">
            {t('settings.theme')}
          </label>
          <div className="flex flex-wrap gap-2">
            {(['system', 'light', 'dark'] as ThemePreference[]).map((tm) => (
              <button
                key={tm}
                type="button"
                onClick={() => void onChangeTheme(tm)}
                className={`rounded-xl px-3.5 py-2 text-xs font-semibold min-h-[40px] ${
                  theme === tm
                    ? 'bg-[#1F4E3D] text-[#FAF8F3]'
                    : 'border border-[#E4DDD0] dark:border-[#2A3830] text-[#1D2923] dark:text-[#F3EFE6]'
                }`}
              >
                {t(`settings.themes.${tm}`)}
              </button>
            ))}
          </div>
        </div>
      </section>

      {/* Editable Daily Routine */}
      <section className="rounded-3xl border border-[#E4DDD0] dark:border-[#2A3830] bg-[#FAF8F3] dark:bg-[#111714] p-5 sm:p-6">
        <RoutineOnboarding
          ownerId={user.id}
          initialProfile={profile}
          initialSchedule={schedule}
          language={language}
          onSave={onSaveRoutine}
        />
      </section>

      {/* Supabase Account Session & Export */}
      <section className="rounded-3xl border border-[#E4DDD0] dark:border-[#2A3830] bg-white dark:bg-[#1A231E] p-6 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 text-[#1F4E3D] dark:text-[#9BB39E]">
            <ShieldCheck className="w-5 h-5" />
            <div>
              <h2 className="font-display text-xl font-semibold text-[#1D2923] dark:text-[#F3EFE6]">
                Supabase Account & Privacy
              </h2>
              <p className="text-xs text-[#526057] dark:text-[#B9C5BD]">
                Signed in as {user.email || user.id} · Session authenticated via Supabase Auth
              </p>
            </div>
          </div>
        </div>

        <form onSubmit={(e) => void handlePasswordUpdate(e)} className="flex flex-wrap items-end gap-3">
          <div className="flex-1 min-w-[220px]">
            <label className="block text-xs font-medium text-[#526057] dark:text-[#B9C5BD] mb-1">
              Update Account Password
            </label>
            <input
              type="password"
              minLength={8}
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              placeholder="New password (min 8 chars)"
              className="w-full rounded-xl border border-[#E4DDD0] dark:border-[#2A3830] bg-[#FAF8F3] dark:bg-[#111714] px-3.5 py-2.5 text-sm min-h-[42px]"
            />
          </div>
          <button
            type="submit"
            disabled={pwBusy || newPassword.length < 8}
            className="inline-flex items-center gap-2 rounded-xl bg-[#1F4E3D] px-4 py-2.5 text-xs font-semibold text-[#FAF8F3] min-h-[42px] disabled:opacity-60"
          >
            <KeyRound className="w-3.5 h-3.5" />
            <span>{pwBusy ? 'Updating...' : 'Update Password'}</span>
          </button>
        </form>

        {pwMsg && (
          <p className="text-xs font-medium text-[#1F4E3D] dark:text-[#9BB39E]">{pwMsg}</p>
        )}
        {pwErr && (
          <p className="text-xs font-medium text-[#C26A4A]">{pwErr}</p>
        )}

        <div className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-[#E4DDD0] dark:border-[#2A3830]">
          <button
            type="button"
            disabled={exportBusy}
            onClick={() => void handleExportData()}
            className="inline-flex items-center gap-2 rounded-xl border border-[#E4DDD0] dark:border-[#2A3830] px-4 py-2.5 text-xs font-semibold min-h-[42px] disabled:opacity-60"
          >
            <Download className="w-4 h-4" />
            <span>{exportBusy ? t('common.loading') : t('settings.exportData')}</span>
          </button>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void onSignOut()}
              className="inline-flex items-center gap-1.5 rounded-xl border border-[#E4DDD0] dark:border-[#2A3830] px-4 py-2.5 text-xs font-semibold min-h-[42px]"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span>{t('auth.signOut')}</span>
            </button>

            <button
              type="button"
              onClick={() => void onSignOutAll()}
              className="inline-flex items-center gap-1.5 rounded-xl border border-[#C26A4A]/40 px-4 py-2.5 text-xs font-semibold text-[#C26A4A] min-h-[42px]"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span>{t('settings.signOutAll')}</span>
            </button>
          </div>
        </div>

        {exportMsg && (
          <p className="text-xs font-medium text-[#1F4E3D] dark:text-[#9BB39E]">{exportMsg}</p>
        )}
        {exportErr && <p className="text-xs font-medium text-[#C26A4A]">{exportErr}</p>}

        {/* Permanent Self-Service Account Deletion */}
        <div className="pt-4 border-t border-[#E4DDD0] dark:border-[#2A3830] space-y-3">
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
                className="inline-flex items-center gap-1.5 rounded-xl border border-red-600/40 bg-red-50/70 dark:bg-red-950/30 px-4 py-2.5 text-xs font-semibold text-red-700 dark:text-red-300 hover:bg-red-100/80 dark:hover:bg-red-950/50 transition-colors min-h-[42px]"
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
                  className="flex-1 rounded-xl border border-red-600/35 bg-white dark:bg-[#111714] px-3.5 py-2.5 text-base text-[#1D2923] dark:text-[#F3EFE6] min-h-[44px]"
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
                    className="rounded-xl border border-[#E4DDD0] dark:border-[#2A3830] bg-white dark:bg-[#1A231E] px-4 py-2.5 text-xs font-semibold text-[#1D2923] dark:text-[#F3EFE6] min-h-[44px]"
                  >
                    {t('common.cancel')}
                  </button>
                  <button
                    type="submit"
                    disabled={deleteBusy || deleteConfirmInput !== 'DELETE'}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-red-700 hover:bg-red-800 px-4 py-2.5 text-xs font-semibold text-white min-h-[44px] disabled:opacity-50"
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
    </div>
  );
};
