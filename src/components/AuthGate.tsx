import React, { Suspense, lazy, useEffect, useState } from 'react';
import type { User } from '@supabase/supabase-js';
import {
  AlertTriangle,
  Clock,
  FileText,
  FlaskConical,
  Globe,
  KeyRound,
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
  fetchAuthConfig,
  requestDemoOtp,
  verifyDemoOtp,
  type AuthRuntimeConfig,
  type DemoOtpRequestResult,
} from '../lib/demoAuth';
import {
  isSupabaseConfigured,
  resendSupabaseConfirmation,
  sendSupabaseEmailOtp,
  sendSupabasePasswordReset,
  signInWithSupabaseEmail,
  signInWithSupabaseGoogle,
  signOutSupabase,
  signUpWithBetaInviteCode,
  verifySupabaseEmailOtp,
} from '../lib/supabase';
import { CURATED_PLANT_IMAGE_PATHS } from '../lib/curatedPlantImages';
import type { SupportedLanguage, ThemePreference } from '../types';
import { PWAInstallButton } from './PWAInstallButton';

const PrivacyNoticePage = lazy(() =>
  import('./PrivacyNoticePage').then((m) => ({ default: m.PrivacyNoticePage })),
);

type AuthMethod = 'demo_otp' | 'email_otp' | 'password';

interface AuthGateProps {
  user: User | null;
  language: SupportedLanguage;
  onChangeLanguage: (lang: SupportedLanguage) => void;
  theme: ThemePreference;
  onChangeTheme: (theme: ThemePreference) => void;
  onVerifiedRefresh?: () => Promise<void>;
}

function formatCountdown(seconds: number): string {
  const safe = Math.max(0, Math.floor(seconds));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${mins}:${String(secs).padStart(2, '0')}`;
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
  const isHi = language === 'hi';

  const [runtimeConfig, setRuntimeConfig] = useState<AuthRuntimeConfig>({
    demoOtpEnabled: true,
    supabaseConfigured: isSupabaseConfigured,
    emailOtpSupported: isSupabaseConfigured,
    googleOAuthSupported: isSupabaseConfigured,
  });

  const [authMethod, setAuthMethod] = useState<AuthMethod>(
    isSupabaseConfigured ? 'email_otp' : 'demo_otp',
  );
  const [passwordMode, setPasswordMode] = useState<'signin' | 'signup'>('signin');

  // Shared identity fields
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [displayName, setDisplayName] = useState('');

  // Demo OTP state
  const [demoChallenge, setDemoChallenge] = useState<DemoOtpRequestResult | null>(null);
  const [demoOtpInput, setDemoOtpInput] = useState('');
  const [demoAttemptsRemaining, setDemoAttemptsRemaining] = useState<number>(5);
  const [demoSecondsLeft, setDemoSecondsLeft] = useState<number>(0);

  // Real Supabase Email OTP state
  const [emailOtpSentTo, setEmailOtpSentTo] = useState<string | null>(null);
  const [emailOtpInput, setEmailOtpInput] = useState('');

  const [showPrivacyNotice, setShowPrivacyNotice] = useState(false);
  const [pendingConfirmationEmail, setPendingConfirmationEmail] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    void fetchAuthConfig()
      .then((cfg) => {
        if (!active) return;
        setRuntimeConfig(cfg);
        if (!cfg.demoOtpEnabled) {
          setAuthMethod((prev) => (prev === 'demo_otp' ? 'email_otp' : prev));
        } else if (!cfg.supabaseConfigured) {
          setAuthMethod('demo_otp');
        }
      })
      .catch(() => {
        // Keep initial config fallback when offline
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!demoChallenge) {
      setDemoSecondsLeft(0);
      return;
    }
    const updateRemaining = () => {
      const expiresMs = Date.parse(demoChallenge.expiresAt);
      if (Number.isNaN(expiresMs)) {
        setDemoSecondsLeft(0);
        return;
      }
      setDemoSecondsLeft(Math.max(0, Math.ceil((expiresMs - Date.now()) / 1000)));
    };
    updateRemaining();
    const timer = window.setInterval(updateRemaining, 1000);
    return () => window.clearInterval(timer);
  }, [demoChallenge]);

  const supabaseEnabled = isSupabaseConfigured || runtimeConfig.supabaseConfigured;

  const switchMethod = (next: AuthMethod) => {
    setAuthMethod(next);
    setError(null);
    setInfo(null);
  };

  // ---------------------------------------------------------------------------
  // Demo OTP Handlers (Explicitly simulated; never pretends an email was sent)
  // ---------------------------------------------------------------------------
  const handleRequestDemoOtp = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const trimmedEmail = email.trim();
    if (!trimmedEmail) {
      setError(isHi ? 'कृपया अपना ईमेल पता दर्ज करें।' : 'Please enter your email address.');
      return;
    }
    setBusy(true);
    setError(null);
    setInfo(null);
    try {
      const challenge = await requestDemoOtp({
        email: trimmedEmail,
        displayName: displayName.trim() || undefined,
      });
      setDemoChallenge(challenge);
      setDemoOtpInput('');
      setDemoAttemptsRemaining(challenge.maxAttempts);
      setDemoSecondsLeft(challenge.expiresInSeconds);
      setInfo(
        isHi
          ? 'डेमो मोड: नीचे दिखाया गया 6-अंकीय अस्थायी OTP दर्ज करें (कोई ईमेल नहीं भेजा गया)।'
          : 'DEMO MODE: Enter the temporary 6-digit OTP shown below (no email was sent).',
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : t('auth.authErrorGeneric'));
    } finally {
      setBusy(false);
    }
  };

  const handleVerifyDemoOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!demoChallenge) return;
    const cleanedOtp = demoOtpInput.replace(/\s+/g, '');
    if (!/^\d{6}$/.test(cleanedOtp)) {
      setError(isHi ? 'कृपया 6-अंकीय डेमो OTP दर्ज करें।' : 'Enter the 6-digit demo OTP code.');
      return;
    }
    setBusy(true);
    setError(null);
    setInfo(null);
    try {
      await verifyDemoOtp({
        challengeId: demoChallenge.challengeId,
        email: demoChallenge.email,
        otp: cleanedOtp,
        displayName: displayName.trim() || undefined,
      });
      setDemoChallenge(null);
      setDemoOtpInput('');
    } catch (err) {
      const msg = err instanceof Error ? err.message : t('auth.authErrorGeneric');
      setError(msg);
      const match = /(\d+)\s+attempt/i.exec(msg);
      if (match) {
        setDemoAttemptsRemaining(Math.max(0, Number(match[1])));
      } else if (/expired|too many|used/i.test(msg)) {
        setDemoAttemptsRemaining(0);
      }
    } finally {
      setBusy(false);
    }
  };

  // ---------------------------------------------------------------------------
  // Real Supabase Email OTP Handlers
  // ---------------------------------------------------------------------------
  const handleSendRealEmailOtp = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const trimmedEmail = email.trim();
    if (!trimmedEmail) {
      setError(isHi ? 'कृपया अपना ईमेल पता दर्ज करें।' : 'Please enter your email address.');
      return;
    }
    setBusy(true);
    setError(null);
    setInfo(null);
    try {
      await sendSupabaseEmailOtp(trimmedEmail, displayName.trim() || undefined);
      setEmailOtpSentTo(trimmedEmail);
      setEmailOtpInput('');
      setInfo(
        isHi
          ? `${trimmedEmail} पर एक 6-अंकीय सत्यापन कोड भेजा गया है। अपना इनबॉक्स जाँचें।`
          : `We sent a 6-digit verification code to ${trimmedEmail}. Check your inbox to continue.`,
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : t('auth.authErrorGeneric'));
    } finally {
      setBusy(false);
    }
  };

  const handleVerifyRealEmailOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    const targetEmail = (emailOtpSentTo || email).trim();
    const cleanedOtp = emailOtpInput.replace(/\s+/g, '');
    if (!targetEmail || !/^\d{6,8}$/.test(cleanedOtp)) {
      setError(
        isHi
          ? 'कृपया अपने ईमेल में प्राप्त 6-अंकीय OTP दर्ज करें।'
          : 'Enter the 6-digit OTP code from your email.',
      );
      return;
    }
    setBusy(true);
    setError(null);
    setInfo(null);
    try {
      await verifySupabaseEmailOtp(targetEmail, cleanedOtp);
    } catch (err) {
      setError(err instanceof Error ? err.message : t('auth.authErrorGeneric'));
    } finally {
      setBusy(false);
    }
  };

  // ---------------------------------------------------------------------------
  // Password & Google OAuth Handlers (Public registration — no invite code)
  // ---------------------------------------------------------------------------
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

  const handleEmailPasswordAuth = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setInfo(null);
    try {
      if (passwordMode === 'signup') {
        if (password.length < 8) {
          setError(t('auth.passwordMinHint'));
          setBusy(false);
          return;
        }
        const res = await signUpWithBetaInviteCode({
          email: email.trim(),
          password,
          displayName: displayName.trim(),
        });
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

  // Pending email confirmation state after Supabase password signUp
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
                setAuthMethod('password');
                setPasswordMode('signin');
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
      <header className="w-full max-w-7xl mx-auto px-3 sm:px-8 py-3 sm:py-4 flex flex-wrap items-center justify-between gap-2 sm:gap-4 pt-safe px-safe">
        <div className="flex items-center gap-2 sm:gap-2.5 shrink-0">
          <div className="w-9 h-9 rounded-xl bg-[#1F4E3D] flex items-center justify-center text-[#FAF8F3]">
            <Leaf className="w-5 h-5" />
          </div>
          <span className="font-display text-xl font-bold tracking-tight text-[#1D2923] dark:text-[#F3EFE6] whitespace-nowrap">
            {t('appName')}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 sm:gap-3 ml-auto">
          <div className="flex items-center gap-1.5 rounded-xl border border-[#E4DDD0] dark:border-[#2A3830] bg-white dark:bg-[#1A231E] px-2.5 py-1.5 min-h-[40px]">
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
            className="inline-flex items-center gap-1.5 rounded-xl border border-[#E4DDD0] dark:border-[#2A3830] bg-white dark:bg-[#1A231E] px-3 py-1.5 text-xs font-medium text-[#1D2923] dark:text-[#F3EFE6] min-h-[40px]"
          >
            <SunMoon className="w-4 h-4" />
            <span className="hidden sm:inline">{t(`settings.themes.${theme}`)}</span>
          </button>

          <PWAInstallButton compact />
        </div>
      </header>

      <main className="flex-1 w-full max-w-7xl mx-auto px-3 sm:px-8 py-4 sm:py-6 lg:py-12 grid lg:grid-cols-12 gap-6 sm:gap-8 items-stretch">
        <section className="lg:col-span-7 flex flex-col justify-between rounded-3xl overflow-hidden border border-[#E4DDD0] dark:border-[#2A3830] bg-[#F3EFE6] dark:bg-[#1A231E]">
          <div className="relative h-64 sm:h-80 lg:h-96 overflow-hidden">
            <img
              src={CURATED_PLANT_IMAGE_PATHS.heroConservatory}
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
                Real plant schedules synced to your account with automatic due-date updates.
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

        <section className="lg:col-span-5 rounded-3xl border border-[#E4DDD0] dark:border-[#2A3830] bg-white dark:bg-[#1A231E] p-4 sm:p-8 flex flex-col justify-center space-y-5">
          <div className="space-y-2">
            <div className="inline-flex items-center gap-2 text-xs font-semibold text-[#1F4E3D] dark:text-[#9BB39E]">
              <ShieldCheck className="w-4 h-4 shrink-0" />
              <span>{t('auth.publicAccessBadge')}</span>
            </div>
            <p className="text-sm text-[#526057] dark:text-[#B9C5BD] leading-relaxed">
              {t('auth.welcomeSubtitle')}
            </p>
          </div>

          {/* Auth Method Selector */}
          <div
            role="tablist"
            aria-label={isHi ? 'साइन-इन तरीका' : 'Authentication method'}
            className="flex flex-wrap sm:flex-nowrap rounded-xl bg-[#F3EFE6] dark:bg-[#111714] p-1 gap-1"
          >
            {runtimeConfig.demoOtpEnabled && (
              <button
                type="button"
                role="tab"
                aria-selected={authMethod === 'demo_otp'}
                data-testid="auth-tab-demo-otp"
                onClick={() => switchMethod('demo_otp')}
                className={`flex-1 min-w-[84px] rounded-lg py-2 px-2 text-xs font-semibold transition-colors min-h-[44px] ${
                  authMethod === 'demo_otp'
                    ? 'bg-white dark:bg-[#1A231E] text-[#1D2923] dark:text-[#F3EFE6] shadow-xs'
                    : 'text-[#526057] dark:text-[#B9C5BD]'
                }`}
              >
                {t('auth.demoOtpTab')}
              </button>
            )}
            <button
              type="button"
              role="tab"
              aria-selected={authMethod === 'email_otp'}
              data-testid="auth-tab-email-otp"
              onClick={() => switchMethod('email_otp')}
              className={`flex-1 min-w-[84px] rounded-lg py-2 px-2 text-xs font-semibold transition-colors min-h-[44px] ${
                authMethod === 'email_otp'
                  ? 'bg-white dark:bg-[#1A231E] text-[#1D2923] dark:text-[#F3EFE6] shadow-xs'
                  : 'text-[#526057] dark:text-[#B9C5BD]'
              }`}
            >
              {t('auth.emailOtpTab')}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={authMethod === 'password'}
              data-testid="auth-tab-password"
              onClick={() => switchMethod('password')}
              className={`flex-1 min-w-[84px] rounded-lg py-2 px-2 text-xs font-semibold transition-colors min-h-[44px] ${
                authMethod === 'password'
                  ? 'bg-white dark:bg-[#1A231E] text-[#1D2923] dark:text-[#F3EFE6] shadow-xs'
                  : 'text-[#526057] dark:text-[#B9C5BD]'
              }`}
            >
              {t('auth.passwordTab')}
            </button>
          </div>

          {/* -----------------------------------------------------------------
              METHOD 1: DEMO OTP FLOW (Clearly labelled, no email claimed)
             ----------------------------------------------------------------- */}
          {authMethod === 'demo_otp' && runtimeConfig.demoOtpEnabled && (
            <div className="space-y-4">
              <div
                data-testid="demo-mode-banner"
                className="rounded-2xl border border-[#D4B483]/60 bg-[#FDF8EF] dark:bg-[#231D14] p-3.5 space-y-1 text-xs text-[#4A381D] dark:text-[#F0DFC4]"
              >
                <p className="font-semibold flex items-center gap-1.5">
                  <FlaskConical className="w-4 h-4 shrink-0" />
                  <span>
                    {isHi
                      ? 'डेमो OTP मोड · परीक्षण के लिए (कोई ईमेल नहीं भेजा जाता)'
                      : 'DEMO OTP MODE · For Testing (No Email Sent)'}
                  </span>
                </p>
                <p className="leading-relaxed opacity-90">
                  {isHi
                    ? 'आपका अस्थायी 6-अंकीय OTP सीधे यहीं दिखाया जाएगा। OTP 5 मिनट में समाप्त होता है और अधिकतम 5 प्रयास अनुमत हैं।'
                    : 'Your temporary 6-digit OTP is displayed on-screen instead of emailing it. Each code expires in 5 minutes with a 5-attempt limit.'}
                </p>
              </div>

              {!demoChallenge ? (
                <form onSubmit={(e) => void handleRequestDemoOtp(e)} className="space-y-3.5">
                  <div>
                    <label
                      htmlFor="demo-otp-email"
                      className="block text-xs font-medium text-[#526057] dark:text-[#B9C5BD] mb-1"
                    >
                      {t('auth.emailLabel')}
                    </label>
                    <input
                      id="demo-otp-email"
                      data-testid="demo-otp-email-input"
                      type="email"
                      required
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="gardener@example.com"
                      className="w-full rounded-xl border border-[#E4DDD0] dark:border-[#2A3830] bg-[#FAF8F3] dark:bg-[#111714] px-3.5 py-2.5 text-sm text-[#1D2923] dark:text-[#F3EFE6] focus:outline-none focus:ring-2 focus:ring-[#1F4E3D] min-h-[48px]"
                    />
                  </div>

                  <div>
                    <label
                      htmlFor="demo-otp-name"
                      className="block text-xs font-medium text-[#526057] dark:text-[#B9C5BD] mb-1"
                    >
                      {isHi ? 'पूरा नाम (नए खाते के लिए वैकल्पिक)' : 'Full name (optional for returning users)'}
                    </label>
                    <input
                      id="demo-otp-name"
                      data-testid="demo-otp-name-input"
                      type="text"
                      value={displayName}
                      onChange={(e) => setDisplayName(e.target.value)}
                      placeholder={isHi ? 'उदा. आरव' : 'e.g. Asha'}
                      className="w-full rounded-xl border border-[#E4DDD0] dark:border-[#2A3830] bg-[#FAF8F3] dark:bg-[#111714] px-3.5 py-2.5 text-sm text-[#1D2923] dark:text-[#F3EFE6] focus:outline-none focus:ring-2 focus:ring-[#1F4E3D] min-h-[48px]"
                    />
                  </div>

                  {error && (
                    <div role="alert" className="rounded-xl bg-[#FDF2EE] dark:bg-[#3A211A] p-3 text-xs text-[#C26A4A]">
                      {error}
                    </div>
                  )}

                  <button
                    type="submit"
                    data-testid="demo-otp-request-btn"
                    disabled={busy}
                    className="w-full flex items-center justify-center gap-2 rounded-xl bg-[#1F4E3D] px-4 py-3 text-sm font-semibold text-[#FAF8F3] hover:bg-[#173B2E] transition-colors min-h-[48px] disabled:opacity-60"
                  >
                    <KeyRound className="w-4 h-4" />
                    <span>{isHi ? 'डेमो OTP जनरेट करें' : 'Generate Demo OTP'}</span>
                  </button>
                </form>
              ) : (
                <form onSubmit={(e) => void handleVerifyDemoOtp(e)} className="space-y-3.5">
                  <div className="rounded-2xl border border-[#1F4E3D]/30 dark:border-[#9BB39E]/30 bg-[#EBF0EA] dark:bg-[#192820] p-4 space-y-2">
                    <div className="flex items-center justify-between gap-2 text-[11px] font-semibold text-[#1F4E3D] dark:text-[#9BB39E]">
                      <span>
                        {isHi ? 'डेमो OTP (ईमेल नहीं भेजा गया)' : 'DEMO OTP (No Email Sent)'}
                      </span>
                      <span className="inline-flex items-center gap-1 font-mono-tabular">
                        <Clock className="w-3.5 h-3.5" />
                        {demoSecondsLeft > 0
                          ? formatCountdown(demoSecondsLeft)
                          : isHi
                          ? 'समाप्त'
                          : 'Expired'}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-3">
                      <span
                        data-testid="demo-otp-code"
                        className="font-mono-tabular text-2xl font-bold tracking-[0.25em] text-[#123524] dark:text-[#F3EFE6] select-all"
                      >
                        {demoChallenge.demoOtp}
                      </span>
                      <span
                        data-testid="demo-otp-attempts"
                        className="text-[11px] font-medium text-[#526057] dark:text-[#B9C5BD]"
                      >
                        {isHi
                          ? `${demoAttemptsRemaining} प्रयास शेष`
                          : `${demoAttemptsRemaining} attempts left`}
                      </span>
                    </div>
                    <p className="text-[11px] text-[#526057] dark:text-[#B9C5BD]">
                      {isHi
                        ? `${demoChallenge.email} के लिए जारी किया गया`
                        : `Generated for ${demoChallenge.email}`}
                    </p>
                  </div>

                  <div>
                    <label
                      htmlFor="demo-otp-verify-input"
                      className="block text-xs font-medium text-[#526057] dark:text-[#B9C5BD] mb-1"
                    >
                      {isHi ? '6-अंकीय डेमो OTP दर्ज करें' : 'Enter 6-digit Demo OTP'}
                    </label>
                    <input
                      id="demo-otp-verify-input"
                      data-testid="demo-otp-input"
                      type="text"
                      inputMode="numeric"
                      autoComplete="one-time-code"
                      maxLength={6}
                      required
                      value={demoOtpInput}
                      onChange={(e) => setDemoOtpInput(e.target.value.replace(/\D+/g, '').slice(0, 6))}
                      placeholder="123456"
                      className="w-full rounded-xl border border-[#E4DDD0] dark:border-[#2A3830] bg-[#FAF8F3] dark:bg-[#111714] px-3.5 py-2.5 text-base font-mono-tabular tracking-[0.25em] text-[#1D2923] dark:text-[#F3EFE6] focus:outline-none focus:ring-2 focus:ring-[#1F4E3D] min-h-[48px]"
                    />
                  </div>

                  {error && (
                    <div role="alert" className="rounded-xl bg-[#FDF2EE] dark:bg-[#3A211A] p-3 text-xs text-[#C26A4A]">
                      {error}
                    </div>
                  )}
                  {info && !error && (
                    <div className="rounded-xl bg-[#EBF0EA] dark:bg-[#223028] p-3 text-xs text-[#1F4E3D] dark:text-[#D9E5DC]">
                      {info}
                    </div>
                  )}

                  <button
                    type="submit"
                    data-testid="demo-otp-verify-btn"
                    disabled={busy || demoSecondsLeft <= 0 || demoAttemptsRemaining <= 0}
                    className="w-full flex items-center justify-center gap-2 rounded-xl bg-[#1F4E3D] px-4 py-3 text-sm font-semibold text-[#FAF8F3] hover:bg-[#173B2E] transition-colors min-h-[48px] disabled:opacity-60"
                  >
                    <ShieldCheck className="w-4 h-4" />
                    <span>{isHi ? 'डेमो OTP सत्यापित करें' : 'Verify Demo OTP'}</span>
                  </button>

                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <button
                      type="button"
                      data-testid="demo-otp-regenerate-btn"
                      disabled={busy}
                      onClick={() => void handleRequestDemoOtp()}
                      className="inline-flex items-center gap-1.5 font-medium text-[#1F4E3D] dark:text-[#9BB39E] hover:underline min-h-[40px]"
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                      <span>{isHi ? 'नया डेमो OTP बनाएँ' : 'New Demo OTP'}</span>
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => {
                        setDemoChallenge(null);
                        setDemoOtpInput('');
                        setError(null);
                        setInfo(null);
                      }}
                      className="text-[#526057] dark:text-[#B9C5BD] hover:underline min-h-[40px]"
                    >
                      {isHi ? 'ईमेल बदलें' : 'Change Email'}
                    </button>
                  </div>
                </form>
              )}
            </div>
          )}

          {/* -----------------------------------------------------------------
              METHOD 2: REAL SUPABASE EMAIL OTP
             ----------------------------------------------------------------- */}
          {authMethod === 'email_otp' && (
            <div className="space-y-4">
              {!supabaseEnabled && (
                <div className="rounded-2xl border border-[#C26A4A]/40 bg-[#FDF2EE] dark:bg-[#3A211A] p-4 space-y-2 text-xs text-[#C26A4A]">
                  <p className="font-semibold flex items-center gap-1.5">
                    <AlertTriangle className="w-4 h-4 shrink-0" />
                    <span>
                      {isHi
                        ? 'असली ईमेल OTP अभी कॉन्फ़िगर नहीं है'
                        : 'Real Email OTP Not Configured'}
                    </span>
                  </p>
                  <p>
                    Set <span className="font-mono-tabular">VITE_SUPABASE_URL</span> and{' '}
                    <span className="font-mono-tabular">VITE_SUPABASE_ANON_KEY</span> to send real inbox OTP emails.
                    {runtimeConfig.demoOtpEnabled
                      ? ' You can use Demo OTP right now without email setup.'
                      : ''}
                  </p>
                  {runtimeConfig.demoOtpEnabled && (
                    <button
                      type="button"
                      onClick={() => switchMethod('demo_otp')}
                      className="inline-flex items-center gap-1.5 font-semibold underline min-h-[36px]"
                    >
                      <span>{isHi ? 'डेमो OTP पर जाएँ' : 'Switch to Demo OTP'}</span>
                    </button>
                  )}
                </div>
              )}

              {!emailOtpSentTo ? (
                <form onSubmit={(e) => void handleSendRealEmailOtp(e)} className="space-y-3.5">
                  <div>
                    <label
                      htmlFor="email-otp-address"
                      className="block text-xs font-medium text-[#526057] dark:text-[#B9C5BD] mb-1"
                    >
                      {t('auth.emailLabel')}
                    </label>
                    <input
                      id="email-otp-address"
                      data-testid="email-otp-input"
                      type="email"
                      required
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      className="w-full rounded-xl border border-[#E4DDD0] dark:border-[#2A3830] bg-[#FAF8F3] dark:bg-[#111714] px-3.5 py-2.5 text-sm text-[#1D2923] dark:text-[#F3EFE6] focus:outline-none focus:ring-2 focus:ring-[#1F4E3D] min-h-[48px]"
                    />
                  </div>

                  <div>
                    <label
                      htmlFor="email-otp-name"
                      className="block text-xs font-medium text-[#526057] dark:text-[#B9C5BD] mb-1"
                    >
                      {isHi ? 'पूरा नाम (वैकल्पिक)' : 'Full name (optional for new accounts)'}
                    </label>
                    <input
                      id="email-otp-name"
                      type="text"
                      value={displayName}
                      onChange={(e) => setDisplayName(e.target.value)}
                      className="w-full rounded-xl border border-[#E4DDD0] dark:border-[#2A3830] bg-[#FAF8F3] dark:bg-[#111714] px-3.5 py-2.5 text-sm text-[#1D2923] dark:text-[#F3EFE6] focus:outline-none focus:ring-2 focus:ring-[#1F4E3D] min-h-[48px]"
                    />
                  </div>

                  {error && (
                    <div role="alert" className="rounded-xl bg-[#FDF2EE] dark:bg-[#3A211A] p-3 text-xs text-[#C26A4A]">
                      {error}
                    </div>
                  )}

                  <button
                    type="submit"
                    data-testid="email-otp-send-btn"
                    disabled={busy || !supabaseEnabled}
                    className="w-full flex items-center justify-center gap-2 rounded-xl bg-[#1F4E3D] px-4 py-3 text-sm font-semibold text-[#FAF8F3] hover:bg-[#173B2E] transition-colors min-h-[48px] disabled:opacity-60"
                  >
                    <Mail className="w-4 h-4" />
                    <span>{isHi ? 'ईमेल पर OTP भेजें' : 'Send Email OTP'}</span>
                  </button>
                </form>
              ) : (
                <form onSubmit={(e) => void handleVerifyRealEmailOtp(e)} className="space-y-3.5">
                  {info && (
                    <div className="rounded-xl bg-[#EBF0EA] dark:bg-[#223028] p-3 text-xs text-[#1F4E3D] dark:text-[#D9E5DC]">
                      {info}
                    </div>
                  )}

                  <div>
                    <label
                      htmlFor="email-otp-code"
                      className="block text-xs font-medium text-[#526057] dark:text-[#B9C5BD] mb-1"
                    >
                      {isHi ? 'ईमेल में प्राप्त OTP कोड' : 'Verification OTP code'}
                    </label>
                    <input
                      id="email-otp-code"
                      data-testid="email-otp-code-input"
                      type="text"
                      inputMode="numeric"
                      autoComplete="one-time-code"
                      maxLength={8}
                      required
                      value={emailOtpInput}
                      onChange={(e) => setEmailOtpInput(e.target.value.replace(/\D+/g, '').slice(0, 8))}
                      placeholder="123456"
                      className="w-full rounded-xl border border-[#E4DDD0] dark:border-[#2A3830] bg-[#FAF8F3] dark:bg-[#111714] px-3.5 py-2.5 text-base font-mono-tabular tracking-[0.2em] text-[#1D2923] dark:text-[#F3EFE6] focus:outline-none focus:ring-2 focus:ring-[#1F4E3D] min-h-[48px]"
                    />
                  </div>

                  {error && (
                    <div role="alert" className="rounded-xl bg-[#FDF2EE] dark:bg-[#3A211A] p-3 text-xs text-[#C26A4A]">
                      {error}
                    </div>
                  )}

                  <button
                    type="submit"
                    data-testid="email-otp-verify-btn"
                    disabled={busy || !supabaseEnabled}
                    className="w-full flex items-center justify-center gap-2 rounded-xl bg-[#1F4E3D] px-4 py-3 text-sm font-semibold text-[#FAF8F3] hover:bg-[#173B2E] transition-colors min-h-[48px] disabled:opacity-60"
                  >
                    <ShieldCheck className="w-4 h-4" />
                    <span>{isHi ? 'OTP सत्यापित करें' : 'Verify Email OTP'}</span>
                  </button>

                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleSendRealEmailOtp()}
                      className="font-medium text-[#1F4E3D] dark:text-[#9BB39E] hover:underline min-h-[40px]"
                    >
                      {isHi ? 'OTP पुनः भेजें' : 'Resend OTP'}
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => {
                        setEmailOtpSentTo(null);
                        setEmailOtpInput('');
                        setError(null);
                        setInfo(null);
                      }}
                      className="text-[#526057] dark:text-[#B9C5BD] hover:underline min-h-[40px]"
                    >
                      {isHi ? 'ईमेल बदलें' : 'Change Email'}
                    </button>
                  </div>
                </form>
              )}
            </div>
          )}

          {/* -----------------------------------------------------------------
              METHOD 3: PASSWORD & GOOGLE SIGN-IN / PUBLIC SIGN-UP
             ----------------------------------------------------------------- */}
          {authMethod === 'password' && (
            <div className="space-y-4">
              {!supabaseEnabled && (
                <div className="rounded-2xl border border-[#C26A4A]/40 bg-[#FDF2EE] dark:bg-[#3A211A] p-4 space-y-1.5 text-xs text-[#C26A4A]">
                  <p className="font-semibold flex items-center gap-1.5">
                    <AlertTriangle className="w-4 h-4 shrink-0" />
                    <span>Supabase Environment Not Configured</span>
                  </p>
                  <p>
                    Set <span className="font-mono-tabular">VITE_SUPABASE_URL</span> and{' '}
                    <span className="font-mono-tabular">VITE_SUPABASE_ANON_KEY</span> for password or Google sign-in.
                  </p>
                </div>
              )}

              <div className="flex rounded-xl bg-[#F3EFE6] dark:bg-[#111714] p-1">
                <button
                  type="button"
                  onClick={() => {
                    setPasswordMode('signin');
                    setError(null);
                  }}
                  className={`flex-1 rounded-lg py-2 text-xs font-semibold transition-colors min-h-[42px] ${
                    passwordMode === 'signin'
                      ? 'bg-white dark:bg-[#1A231E] text-[#1D2923] dark:text-[#F3EFE6] shadow-xs'
                      : 'text-[#526057] dark:text-[#B9C5BD]'
                  }`}
                >
                  {t('auth.signInEmail')}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setPasswordMode('signup');
                    setError(null);
                  }}
                  className={`flex-1 rounded-lg py-2 text-xs font-semibold transition-colors min-h-[42px] ${
                    passwordMode === 'signup'
                      ? 'bg-white dark:bg-[#1A231E] text-[#1D2923] dark:text-[#F3EFE6] shadow-xs'
                      : 'text-[#526057] dark:text-[#B9C5BD]'
                  }`}
                >
                  {t('auth.createAccount')}
                </button>
              </div>

              {passwordMode === 'signin' && (
                <>
                  <button
                    type="button"
                    disabled={busy || !supabaseEnabled}
                    onClick={() => void handleGoogle()}
                    className="w-full flex items-center justify-center gap-3 rounded-xl bg-[#1F4E3D] px-4 py-3 text-sm font-semibold text-[#FAF8F3] hover:bg-[#173B2E] transition-colors min-h-[48px] disabled:opacity-60"
                  >
                    <span>{t('auth.continueGoogle')}</span>
                  </button>

                  <div className="relative flex items-center py-0.5">
                    <div className="flex-grow border-t border-[#E4DDD0] dark:border-[#2A3830]" />
                    <span className="mx-3 text-xs text-[#6B7A71] dark:text-[#9BB39E]">or</span>
                    <div className="flex-grow border-t border-[#E4DDD0] dark:border-[#2A3830]" />
                  </div>
                </>
              )}

              <form onSubmit={(e) => void handleEmailPasswordAuth(e)} className="space-y-3.5">
                {passwordMode === 'signup' && (
                  <div>
                    <label className="block text-xs font-medium text-[#526057] dark:text-[#B9C5BD] mb-1">
                      {t('auth.nameLabel')}
                    </label>
                    <input
                      type="text"
                      required
                      value={displayName}
                      onChange={(e) => setDisplayName(e.target.value)}
                      className="w-full rounded-xl border border-[#E4DDD0] dark:border-[#2A3830] bg-[#FAF8F3] dark:bg-[#111714] px-3.5 py-2.5 text-sm text-[#1D2923] dark:text-[#F3EFE6] focus:outline-none focus:ring-2 focus:ring-[#1F4E3D] min-h-[48px]"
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
                    className="w-full rounded-xl border border-[#E4DDD0] dark:border-[#2A3830] bg-[#FAF8F3] dark:bg-[#111714] px-3.5 py-2.5 text-sm text-[#1D2923] dark:text-[#F3EFE6] focus:outline-none focus:ring-2 focus:ring-[#1F4E3D] min-h-[48px]"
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
                    className="w-full rounded-xl border border-[#E4DDD0] dark:border-[#2A3830] bg-[#FAF8F3] dark:bg-[#111714] px-3.5 py-2.5 text-sm text-[#1D2923] dark:text-[#F3EFE6] focus:outline-none focus:ring-2 focus:ring-[#1F4E3D] min-h-[48px]"
                  />
                  {passwordMode === 'signup' && (
                    <p className="mt-1 text-[11px] text-[#6B7A71] dark:text-[#9BB39E]">
                      {t('auth.passwordMinHint')}
                    </p>
                  )}
                </div>

                {error && (
                  <div role="alert" className="rounded-xl bg-[#FDF2EE] dark:bg-[#3A211A] p-3 text-xs text-[#C26A4A]">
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
                  disabled={busy || !supabaseEnabled}
                  className="w-full flex items-center justify-center gap-2 rounded-xl border border-[#1F4E3D] dark:border-[#9BB39E] px-4 py-2.5 text-sm font-semibold text-[#1F4E3D] dark:text-[#D9E5DC] hover:bg-[#EBF0EA] dark:hover:bg-[#223028] transition-colors min-h-[48px] disabled:opacity-60"
                >
                  <Lock className="w-4 h-4" />
                  <span>{passwordMode === 'signin' ? t('auth.signInEmail') : t('auth.createAccount')}</span>
                </button>
              </form>
            </div>
          )}

          {/* Privacy Notice & Password Reset Footer */}
          <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-[#E4DDD0]/70 dark:border-[#2A3830]">
            <button
              type="button"
              data-testid="auth-privacy-notice-btn"
              onClick={() => setShowPrivacyNotice(true)}
              className="inline-flex items-center gap-1.5 text-xs font-medium text-[#1F4E3D] dark:text-[#9BB39E] hover:underline min-h-[40px]"
            >
              <FileText className="w-3.5 h-3.5 shrink-0" />
              <span>{isHi ? 'गोपनीयता सूचना' : 'Privacy Notice'}</span>
            </button>

            {authMethod === 'password' && passwordMode === 'signin' && (
              <button
                type="button"
                disabled={!supabaseEnabled}
                onClick={() => void handleReset()}
                className="text-xs text-[#526057] dark:text-[#B9C5BD] hover:underline min-h-[40px]"
              >
                {t('auth.forgotPassword')}
              </button>
            )}
          </div>
        </section>
      </main>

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
