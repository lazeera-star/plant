import React, { useState } from 'react';
import type { User } from '@supabase/supabase-js';
import {
  AlertTriangle,
  Globe,
  Leaf,
  Lock,
  Mail,
  RefreshCw,
  ShieldCheck,
  SunMoon,
} from 'lucide-react';
import { motion } from 'motion/react';
import { useTranslation } from 'react-i18next';
import { SUPPORTED_LANGUAGES } from '../i18n';
import {
  isSupabaseConfigured,
  resendSupabaseConfirmation,
  sendSupabasePasswordReset,
  signInWithSupabaseEmail,
  signInWithSupabaseGoogle,
  signOutSupabase,
  signUpWithSupabaseEmail,
} from '../lib/supabase';
import type { SupportedLanguage, ThemePreference } from '../types';
import { PWAInstallButton } from './PWAInstallButton';

interface AuthGateProps {
  user: User | null;
  language: SupportedLanguage;
  onChangeLanguage: (lang: SupportedLanguage) => void;
  theme: ThemePreference;
  onChangeTheme: (theme: ThemePreference) => void;
  onVerifiedRefresh?: () => Promise<void>;
}

export const AuthGate: React.FC<AuthGateProps> = ({
  user,
  language,
  onChangeLanguage,
  theme,
  onChangeTheme,
  onVerifiedRefresh,
}) => {
  const { t } = useTranslation();
  const [mode, setMode] = useState<'signin' | 'signup'>('signin');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [pendingConfirmationEmail, setPendingConfirmationEmail] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);

  const handleGoogle = async () => {
    setBusy(true);
    setError(null);
    setInfo(null);
    try {
      await signInWithSupabaseGoogle();
    } catch (err) {
      setError(err instanceof Error ? err.message : t('auth.authErrorGeneric'));
    } finally {
      setBusy(false);
    }
  };

  const handleEmailAuth = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setInfo(null);
    try {
      if (mode === 'signup') {
        if (password.length < 8) {
          setError(t('auth.passwordMinHint'));
          setBusy(false);
          return;
        }
        const res = await signUpWithSupabaseEmail(email.trim(), password, displayName.trim());
        if (res.needsEmailConfirmation) {
          setPendingConfirmationEmail(email.trim());
          setInfo(t('auth.verifySubtitle'));
        }
      } else {
        await signInWithSupabaseEmail(email.trim(), password);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : t('auth.authErrorGeneric'));
    } finally {
      setBusy(false);
    }
  };

  const handleReset = async () => {
    if (!email.trim()) {
      setError('Enter your email address first to reset your password.');
      return;
    }
    setBusy(true);
    setError(null);
    setInfo(null);
    try {
      await sendSupabasePasswordReset(email.trim());
      setInfo(t('auth.resetSent'));
    } catch (err) {
      setError(err instanceof Error ? err.message : t('auth.authErrorGeneric'));
    } finally {
      setBusy(false);
    }
  };

  // Pending email confirmation state after Supabase signUp
  if (pendingConfirmationEmail && !user) {
    return (
      <div className="min-h-[100dvh] bg-[#FAF8F3] dark:bg-[#111714] flex items-center justify-center p-4 sm:p-6">
        <motion.div
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          className="max-w-md w-full rounded-2xl border border-[#E4DDD0] dark:border-[#2A3830] bg-white dark:bg-[#1A231E] p-8 space-y-5"
        >
          <div className="flex items-center gap-3 text-[#1F4E3D] dark:text-[#9BB39E]">
            <Mail className="w-6 h-6" />
            <h1 className="font-display text-2xl font-semibold text-[#1D2923] dark:text-[#F3EFE6]">
              {t('auth.verifyTitle')}
            </h1>
          </div>
          <p className="text-sm text-[#526057] dark:text-[#B9C5BD] leading-relaxed">
            {t('auth.verifySubtitle')} ({pendingConfirmationEmail})
          </p>
          {info && (
            <div className="rounded-xl bg-[#EBF0EA] dark:bg-[#223028] p-3 text-xs text-[#1F4E3D] dark:text-[#D9E5DC]">
              {info}
            </div>
          )}
          {error && (
            <div className="rounded-xl bg-[#FDF2EE] dark:bg-[#3A211A] p-3 text-xs text-[#C26A4A]">
              {error}
            </div>
          )}
          <div className="flex flex-col gap-3">
            {onVerifiedRefresh && (
              <button
                type="button"
                disabled={busy}
                onClick={async () => {
                  setBusy(true);
                  setError(null);
                  try {
                    await onVerifiedRefresh();
                  } catch (err) {
                    setError(err instanceof Error ? err.message : t('auth.authErrorGeneric'));
                  } finally {
                    setBusy(false);
                  }
                }}
                className="w-full inline-flex items-center justify-center gap-2 rounded-xl bg-[#1F4E3D] px-4 py-3 text-sm font-semibold text-[#FAF8F3] hover:bg-[#173B2E] min-h-[44px]"
              >
                <RefreshCw className="w-4 h-4" />
                <span>{t('auth.refreshVerification')}</span>
              </button>
            )}
            <button
              type="button"
              disabled={busy}
              onClick={async () => {
                setBusy(true);
                setError(null);
                try {
                  await resendSupabaseConfirmation(pendingConfirmationEmail);
                  setInfo('Verification email resent.');
                } catch (err) {
                  setError(err instanceof Error ? err.message : t('auth.authErrorGeneric'));
                } finally {
                  setBusy(false);
                }
              }}
              className="w-full rounded-xl border border-[#E4DDD0] dark:border-[#2A3830] px-4 py-2.5 text-sm font-medium text-[#1D2923] dark:text-[#F3EFE6] min-h-[44px]"
            >
              {t('auth.resendVerification')}
            </button>
            <button
              type="button"
              onClick={() => {
                setPendingConfirmationEmail(null);
                setMode('signin');
                void signOutSupabase('local');
              }}
              className="text-xs text-[#526057] dark:text-[#B9C5BD] underline py-2"
            >
              Back to Sign In
            </button>
          </div>
        </motion.div>
      </div>
    );
  }

  return (
    <div className="min-h-[100dvh] bg-[#FAF8F3] dark:bg-[#111714] flex flex-col">
      <header className="w-full max-w-7xl mx-auto px-3 sm:px-8 py-4 flex items-center justify-between gap-2 sm:gap-4 pt-safe px-safe">
        <div className="flex items-center gap-2.5 shrink-0">
          <div className="w-9 h-9 rounded-xl bg-[#1F4E3D] flex items-center justify-center text-[#FAF8F3]">
            <Leaf className="w-5 h-5" />
          </div>
          <span className="font-display text-xl font-bold tracking-tight text-[#1D2923] dark:text-[#F3EFE6] whitespace-nowrap">
            {t('appName')}
          </span>
        </div>

        <div className="flex items-center gap-2 sm:gap-3">
          <div className="flex items-center gap-1.5 rounded-xl border border-[#E4DDD0] dark:border-[#2A3830] bg-white dark:bg-[#1A231E] px-2.5 py-1.5">
            <Globe className="w-4 h-4 text-[#526057] dark:text-[#B9C5BD]" />
            <select
              aria-label={t('settings.language')}
              value={language}
              onChange={(e) => onChangeLanguage(e.target.value as SupportedLanguage)}
              className="bg-transparent text-xs font-medium text-[#1D2923] dark:text-[#F3EFE6] focus:outline-none"
            >
              {SUPPORTED_LANGUAGES.map((l) => (
                <option key={l.code} value={l.code} className="bg-white dark:bg-[#1A231E]">
                  {l.nativeName}
                </option>
              ))}
            </select>
          </div>

          <button
            type="button"
            aria-label={t('settings.theme')}
            onClick={() => onChangeTheme(theme === 'dark' ? 'light' : theme === 'light' ? 'system' : 'dark')}
            className="inline-flex items-center gap-1.5 rounded-xl border border-[#E4DDD0] dark:border-[#2A3830] bg-white dark:bg-[#1A231E] px-3 py-1.5 text-xs font-medium text-[#1D2923] dark:text-[#F3EFE6] min-h-[38px]"
          >
            <SunMoon className="w-4 h-4" />
            <span className="hidden sm:inline">{t(`settings.themes.${theme}`)}</span>
          </button>

          <PWAInstallButton compact />
        </div>
      </header>

      <main className="flex-1 w-full max-w-7xl mx-auto px-4 sm:px-8 py-6 lg:py-12 grid lg:grid-cols-12 gap-8 items-stretch">
        <section className="lg:col-span-7 flex flex-col justify-between rounded-3xl overflow-hidden border border-[#E4DDD0] dark:border-[#2A3830] bg-[#F3EFE6] dark:bg-[#1A231E]">
          <div className="relative h-64 sm:h-80 lg:h-96 overflow-hidden">
            <img
              src="/src/assets/images/hero_botanical_conservatory_1795509819807.jpg"
              alt="Sunlit indoor botanical collection"
              loading="lazy"
              decoding="async"
              referrerPolicy="no-referrer"
              className="w-full h-full object-cover"
            />
            <div className="absolute inset-0 bg-gradient-to-t from-black/75 via-black/30 to-transparent flex flex-col justify-end p-6 sm:p-8">
              <p className="text-xs font-medium text-[#D9E5DC] mb-2">
                {t('tagline')}
              </p>
              <h1 className="font-display text-2xl sm:text-4xl font-semibold text-white leading-tight">
                {t('auth.welcomeTitle')}
              </h1>
            </div>
          </div>

          <div className="p-6 sm:p-8 grid sm:grid-cols-3 gap-4 border-t border-[#E4DDD0] dark:border-[#2A3830]">
            <div>
              <h2 className="text-sm font-semibold text-[#1D2923] dark:text-[#F3EFE6]">
                {t('nav.planner')}
              </h2>
              <p className="mt-1 text-xs text-[#526057] dark:text-[#B9C5BD] leading-relaxed">
                Real plant schedules synced to your Supabase account with automatic due-date updates.
              </p>
            </div>
            <div>
              <h2 className="text-sm font-semibold text-[#1D2923] dark:text-[#F3EFE6]">
                {t('nav.identify')}
              </h2>
              <p className="mt-1 text-xs text-[#526057] dark:text-[#B9C5BD] leading-relaxed">
                AI vision species identification + live Google Search botanical care verification.
              </p>
            </div>
            <div>
              <h2 className="text-sm font-semibold text-[#1D2923] dark:text-[#F3EFE6]">
                Emergency Caretaker
              </h2>
              <p className="mt-1 text-xs text-[#526057] dark:text-[#B9C5BD] leading-relaxed">
                Share today&apos;s real pending tasks checklist directly to your caretaker on WhatsApp.
              </p>
            </div>
          </div>
        </section>

        <section className="lg:col-span-5 rounded-3xl border border-[#E4DDD0] dark:border-[#2A3830] bg-white dark:bg-[#1A231E] p-6 sm:p-8 flex flex-col justify-center space-y-5">
          <div className="space-y-2">
            <div className="inline-flex items-center gap-2 text-xs font-semibold text-[#1F4E3D] dark:text-[#9BB39E]">
              <ShieldCheck className="w-4 h-4" />
              <span>Supabase Authenticated Account</span>
            </div>
            <p className="text-sm text-[#526057] dark:text-[#B9C5BD] leading-relaxed">
              {t('auth.welcomeSubtitle')}
            </p>
          </div>

          {!isSupabaseConfigured && (
            <div className="rounded-2xl border border-[#C26A4A]/40 bg-[#FDF2EE] dark:bg-[#3A211A] p-4 space-y-1.5 text-xs text-[#C26A4A]">
              <p className="font-semibold flex items-center gap-1.5">
                <AlertTriangle className="w-4 h-4 shrink-0" />
                <span>Supabase Environment Not Configured</span>
              </p>
              <p>
                Set <span className="font-mono-tabular">VITE_SUPABASE_URL</span> and{' '}
                <span className="font-mono-tabular">VITE_SUPABASE_ANON_KEY</span> in your environment configuration to sign in.
              </p>
            </div>
          )}

          <button
            type="button"
            disabled={busy || !isSupabaseConfigured}
            onClick={() => void handleGoogle()}
            className="w-full flex items-center justify-center gap-3 rounded-xl bg-[#1F4E3D] px-4 py-3 text-sm font-semibold text-[#FAF8F3] hover:bg-[#173B2E] transition-colors min-h-[48px] disabled:opacity-60"
          >
            <span>{t('auth.continueGoogle')}</span>
          </button>

          <div className="relative flex items-center py-1">
            <div className="flex-grow border-t border-[#E4DDD0] dark:border-[#2A3830]" />
            <span className="mx-3 text-xs text-[#6B7A71] dark:text-[#9BB39E]">or</span>
            <div className="flex-grow border-t border-[#E4DDD0] dark:border-[#2A3830]" />
          </div>

          <div className="flex rounded-xl bg-[#F3EFE6] dark:bg-[#111714] p-1">
            <button
              type="button"
              onClick={() => {
                setMode('signin');
                setError(null);
              }}
              className={`flex-1 rounded-lg py-2 text-xs font-semibold transition-colors ${
                mode === 'signin'
                  ? 'bg-white dark:bg-[#1A231E] text-[#1D2923] dark:text-[#F3EFE6] shadow-xs'
                  : 'text-[#526057] dark:text-[#B9C5BD]'
              }`}
            >
              {t('auth.signInEmail')}
            </button>
            <button
              type="button"
              onClick={() => {
                setMode('signup');
                setError(null);
              }}
              className={`flex-1 rounded-lg py-2 text-xs font-semibold transition-colors ${
                mode === 'signup'
                  ? 'bg-white dark:bg-[#1A231E] text-[#1D2923] dark:text-[#F3EFE6] shadow-xs'
                  : 'text-[#526057] dark:text-[#B9C5BD]'
              }`}
            >
              {t('auth.createAccount')}
            </button>
          </div>

          <form onSubmit={(e) => void handleEmailAuth(e)} className="space-y-3.5">
            {mode === 'signup' && (
              <div>
                <label className="block text-xs font-medium text-[#526057] dark:text-[#B9C5BD] mb-1">
                  {t('auth.nameLabel')}
                </label>
                <input
                  type="text"
                  required
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  className="w-full rounded-xl border border-[#E4DDD0] dark:border-[#2A3830] bg-[#FAF8F3] dark:bg-[#111714] px-3.5 py-2.5 text-sm text-[#1D2923] dark:text-[#F3EFE6] focus:outline-none focus:ring-2 focus:ring-[#1F4E3D] min-h-[44px]"
                />
              </div>
            )}

            <div>
              <label className="block text-xs font-medium text-[#526057] dark:text-[#B9C5BD] mb-1">
                {t('auth.emailLabel')}
              </label>
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="w-full rounded-xl border border-[#E4DDD0] dark:border-[#2A3830] bg-[#FAF8F3] dark:bg-[#111714] px-3.5 py-2.5 text-sm text-[#1D2923] dark:text-[#F3EFE6] focus:outline-none focus:ring-2 focus:ring-[#1F4E3D] min-h-[44px]"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-[#526057] dark:text-[#B9C5BD] mb-1">
                {t('auth.passwordLabel')}
              </label>
              <input
                type="password"
                required
                minLength={8}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="w-full rounded-xl border border-[#E4DDD0] dark:border-[#2A3830] bg-[#FAF8F3] dark:bg-[#111714] px-3.5 py-2.5 text-sm text-[#1D2923] dark:text-[#F3EFE6] focus:outline-none focus:ring-2 focus:ring-[#1F4E3D] min-h-[44px]"
              />
              {mode === 'signup' && (
                <p className="mt-1 text-[11px] text-[#6B7A71] dark:text-[#9BB39E]">
                  {t('auth.passwordMinHint')}
                </p>
              )}
            </div>

            {error && (
              <div className="rounded-xl bg-[#FDF2EE] dark:bg-[#3A211A] p-3 text-xs text-[#C26A4A]">
                {error}
              </div>
            )}
            {info && (
              <div className="rounded-xl bg-[#EBF0EA] dark:bg-[#223028] p-3 text-xs text-[#1F4E3D] dark:text-[#D9E5DC]">
                {info}
              </div>
            )}

            <button
              type="submit"
              disabled={busy || !isSupabaseConfigured}
              className="w-full flex items-center justify-center gap-2 rounded-xl border border-[#1F4E3D] dark:border-[#9BB39E] px-4 py-2.5 text-sm font-semibold text-[#1F4E3D] dark:text-[#D9E5DC] hover:bg-[#EBF0EA] dark:hover:bg-[#223028] transition-colors min-h-[44px] disabled:opacity-60"
            >
              <Lock className="w-4 h-4" />
              <span>{mode === 'signin' ? t('auth.signInEmail') : t('auth.createAccount')}</span>
            </button>

            {mode === 'signin' && (
              <div className="flex justify-end">
                <button
                  type="button"
                  disabled={!isSupabaseConfigured}
                  onClick={() => void handleReset()}
                  className="text-xs text-[#526057] dark:text-[#B9C5BD] hover:underline"
                >
                  {t('auth.forgotPassword')}
                </button>
              </div>
            )}
          </form>
        </section>
      </main>
    </div>
  );
};
