import React, { useEffect, useState } from 'react';
import { ExternalLink, Loader2, Pause, Play, RefreshCw, Square, Volume2, VolumeX, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { FRIENDLY_AI_BUSY_TEXT, sanitizeClientErrorMessage } from '../lib/apiClient';
import {
  fetchSimplePlantExplanation,
  getSpeechUnavailableMessage,
  initSpeechVoices,
  isSpeechSynthesisSupported,
  pauseSpeaking,
  resumeSpeaking,
  speakText,
  stopSpeaking,
  type SimpleExplanationResult,
  type SpeechPlaybackState,
} from '../lib/voiceIntent';
import type { SupportedLanguage } from '../types';
import { MobileBottomSheet } from './MobileBottomSheet';

interface ExplainSimplyButtonProps {
  topic: string;
  context?: string;
  fallbackCareText?: string;
  language: SupportedLanguage;
  compact?: boolean;
  label?: string;
  className?: string;
}

export const ExplainSimplyButton: React.FC<ExplainSimplyButtonProps> = ({
  topic,
  context,
  fallbackCareText,
  language,
  compact = false,
  label,
  className = '',
}) => {
  const { t } = useTranslation();
  const [loading, setLoading] = useState(false);
  const [retryingNotice, setRetryingNotice] = useState(false);
  const [playbackState, setPlaybackState] = useState<SpeechPlaybackState>('idle');
  const [audioNotice, setAudioNotice] = useState<string | null>(null);
  const [result, setResult] = useState<SimpleExplanationResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [isMobileViewport, setIsMobileViewport] = useState(() =>
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia('(max-width: 639px)').matches
      : false,
  );

  const storedCareText = (fallbackCareText || context || '').trim();
  const speechAvailable = isSpeechSynthesisSupported();

  useEffect(() => {
    initSpeechVoices();
  }, []);

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia('(max-width: 639px)');
    const sync = () => setIsMobileViewport(mq.matches);
    sync();
    mq.addEventListener('change', sync);
    return () => mq.removeEventListener('change', sync);
  }, []);

  useEffect(() => {
    setResult(null);
    setOpen(false);
    setError(null);
    setAudioNotice(null);
    setRetryingNotice(false);
    setPlaybackState('idle');
  }, [topic, language]);

  useEffect(() => {
    return () => {
      if (playbackState !== 'idle') {
        stopSpeaking();
      }
    };
  }, [playbackState]);

  const startSpeakingText = (textToSpeak: string) => {
    setAudioNotice(null);
    if (!speechAvailable) {
      setPlaybackState('idle');
      setAudioNotice(getSpeechUnavailableMessage(language));
      return;
    }

    const started = speakText(textToSpeak, language, {
      onStart: () => {
        setPlaybackState('playing');
        setAudioNotice(null);
      },
      onPause: () => setPlaybackState('paused'),
      onResume: () => setPlaybackState('playing'),
      onEnd: () => setPlaybackState('idle'),
      onError: (reason) => {
        setPlaybackState('idle');
        setAudioNotice(reason || getSpeechUnavailableMessage(language));
      },
    });
    if (!started) {
      setPlaybackState('idle');
      setAudioNotice(getSpeechUnavailableMessage(language));
    }
  };

  const fetchExplanation = async () => {
    setLoading(true);
    setError(null);
    setAudioNotice(null);
    setRetryingNotice(false);
    setOpen(true);

    const slowTimer = window.setTimeout(() => {
      setRetryingNotice(true);
    }, 3500);

    try {
      const res = await fetchSimplePlantExplanation({
        topic,
        context,
        language,
      });
      setResult(res);
      startSpeakingText(res.explanation);
    } catch (err) {
      const calmMsg = sanitizeClientErrorMessage(
        err instanceof Error ? err.message : FRIENDLY_AI_BUSY_TEXT,
        FRIENDLY_AI_BUSY_TEXT,
      );
      setError(calmMsg);
    } finally {
      window.clearTimeout(slowTimer);
      setRetryingNotice(false);
      setLoading(false);
    }
  };

  const handlePrimaryClick = async () => {
    if (playbackState === 'playing') {
      stopSpeaking();
      setPlaybackState('idle');
      return;
    }
    if (playbackState === 'paused') {
      resumeSpeaking();
      setPlaybackState('playing');
      return;
    }

    if (result) {
      setOpen(true);
      startSpeakingText(result.explanation);
      return;
    }

    await fetchExplanation();
  };

  const handlePauseResume = () => {
    if (playbackState === 'playing') {
      pauseSpeaking();
      setPlaybackState('paused');
    } else if (playbackState === 'paused') {
      resumeSpeaking();
      setPlaybackState('playing');
    } else if (result) {
      startSpeakingText(result.explanation);
    }
  };

  const handleStop = () => {
    stopSpeaking();
    setPlaybackState('idle');
  };

  const handleSpeakStoredCare = () => {
    if (!storedCareText) return;
    startSpeakingText(storedCareText);
  };

  const buttonText =
    playbackState === 'playing'
      ? t('voice.stopSpeaking')
      : playbackState === 'paused'
      ? language === 'hi'
        ? 'जारी रखें'
        : 'Resume'
      : loading
      ? retryingNotice
        ? language === 'hi'
          ? 'AI व्यस्त है, पुनः प्रयास...'
          : 'AI busy, retrying...'
        : t('voice.explaining')
      : label || (compact ? t('voice.listenShort') : t('voice.explainSimply'));

  const explanationBody = (
    <div className="text-xs space-y-3">
      {loading ? (
        <div className="flex items-center gap-2 text-[#526057] dark:text-[#B9C5BD]">
          <Loader2 className="w-4 h-4 animate-spin text-[#1F4E3D] dark:text-[#9BB39E] shrink-0" />
          <span>
            {retryingNotice
              ? language === 'hi'
                ? 'Google का AI अभी व्यस्त है। पुनः प्रयास किया जा रहा है...'
                : "Google's AI is busy right now. Retrying..."
              : language === 'hi'
              ? 'सरल व्याख्या तैयार हो रही है...'
              : 'Preparing simple explanation in background...'}
          </span>
        </div>
      ) : error ? (
        <div className="space-y-2.5">
          <p className="text-[#8F530B] dark:text-[#F3C677] font-medium">{error}</p>

          {storedCareText && (
            <div className="rounded-xl border border-[#E4DDD0] dark:border-[#2A3830] bg-white dark:bg-[#1A231E] p-3 space-y-1.5">
              <p className="text-[10px] font-semibold uppercase tracking-wide text-[#526057] dark:text-[#9BB39E]">
                {language === 'hi' ? 'सहेजी गई देखभाल जानकारी' : 'Stored Care Notes'}
              </p>
              <p className="text-xs text-[#1D2923] dark:text-[#F3EFE6] leading-relaxed">
                {storedCareText}
              </p>
            </div>
          )}

          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => void fetchExplanation()}
              className="inline-flex items-center gap-1.5 rounded-xl border border-[#1F4E3D]/40 bg-white dark:bg-[#1A231E] px-3 py-2 text-xs font-semibold text-[#1F4E3D] dark:text-[#D9E5DC] min-h-[44px] sm:min-h-[36px]"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>
                {language === 'hi' ? 'ऑडियो बाद में फिर प्रयास करें' : 'Try audio again later'}
              </span>
            </button>
            {storedCareText && (
              <button
                type="button"
                onClick={handleSpeakStoredCare}
                className="inline-flex items-center gap-1.5 rounded-xl border border-[#E4DDD0] dark:border-[#2A3830] px-3 py-2 text-xs font-medium text-[#526057] dark:text-[#B9C5BD] min-h-[44px] sm:min-h-[36px]"
              >
                <Volume2 className="w-3.5 h-3.5" />
                <span>{language === 'hi' ? 'सहेजा टेक्स्ट सुनें' : 'Read stored care'}</span>
              </button>
            )}
          </div>
        </div>
      ) : (
        result && (
          <>
            {/* Play / Pause / Stop Audio Controls */}
            <div className="flex flex-wrap items-center gap-2">
              {playbackState === 'playing' ? (
                <button
                  type="button"
                  onClick={handlePauseResume}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-[#1F4E3D]/30 bg-white dark:bg-[#1A231E] px-3.5 py-2 text-xs font-semibold text-[#1F4E3D] dark:text-[#D9E5DC] min-h-[44px] sm:min-h-[36px]"
                >
                  <Pause className="w-3.5 h-3.5" />
                  <span>{language === 'hi' ? 'रोकें (Pause)' : 'Pause'}</span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={handlePauseResume}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-[#1F4E3D]/30 bg-white dark:bg-[#1A231E] px-3.5 py-2 text-xs font-semibold text-[#1F4E3D] dark:text-[#D9E5DC] min-h-[44px] sm:min-h-[36px]"
                >
                  <Play className="w-3.5 h-3.5" />
                  <span>
                    {playbackState === 'paused'
                      ? language === 'hi'
                        ? 'जारी रखें'
                        : 'Resume'
                      : language === 'hi'
                      ? 'सुनें'
                      : 'Play'}
                  </span>
                </button>
              )}

              {playbackState !== 'idle' && (
                <button
                  type="button"
                  onClick={handleStop}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-[#C26A4A]/40 bg-[#FDF2EE] dark:bg-[#3A211A] px-3.5 py-2 text-xs font-semibold text-[#C26A4A] min-h-[44px] sm:min-h-[36px]"
                >
                  <Square className="w-3 h-3 fill-current" />
                  <span>{language === 'hi' ? 'बंद करें' : 'Stop'}</span>
                </button>
              )}
            </div>

            {audioNotice && (
              <div className="rounded-xl border border-[#D97706]/30 bg-[#FEF8ED] dark:bg-[#2C2415] px-3 py-2 text-xs text-[#92400E] dark:text-[#FCD34D] flex items-start gap-2">
                <VolumeX className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{audioNotice}</span>
              </div>
            )}

            <p className="text-sm sm:text-xs text-[#1D2923] dark:text-[#F3EFE6] leading-relaxed">
              {result.explanation}
            </p>

            {result.sources && result.sources.length > 0 && (
              <div className="flex flex-wrap gap-1.5 pt-2 border-t border-[#E4DDD0] dark:border-[#2A3830]">
                {result.sources.slice(0, 3).map((src, idx) => (
                  <a
                    key={`${src.url}-${idx}`}
                    href={src.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 rounded-lg border border-[#E4DDD0] dark:border-[#2A3830] bg-white dark:bg-[#1A231E] px-2.5 py-1.5 text-[11px] font-medium text-[#1F4E3D] dark:text-[#9BB39E] hover:underline min-h-[36px]"
                  >
                    <span>{src.publisher || src.title}</span>
                    <ExternalLink className="w-3 h-3" />
                  </a>
                ))}
              </div>
            )}
          </>
        )
      )}
    </div>
  );

  return (
    <div className={`inline-flex flex-col gap-2 ${className}`}>
      <button
        type="button"
        disabled={loading}
        onClick={(e) => {
          e.stopPropagation();
          void handlePrimaryClick();
        }}
        title={t('voice.explainSimply')}
        className={`w-full sm:w-auto inline-flex items-center justify-center gap-1.5 rounded-xl border font-semibold transition-colors whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#123524] ${
          compact
            ? 'px-3 py-2 text-xs min-h-[44px] sm:min-h-[38px] sm:px-2.5 sm:py-1.5 sm:text-[11px]'
            : 'px-4 py-2 text-xs min-h-[44px]'
        } ${
          playbackState === 'playing'
            ? 'border-[#C26A4A]/50 bg-[#FDF2EE] dark:bg-[#3A211A] text-[#C26A4A]'
            : 'border-[#1F4E3D]/30 dark:border-[#9BB39E]/30 bg-[#EBF0EA]/80 dark:bg-[#223028] text-[#1F4E3D] dark:text-[#D9E5DC] hover:bg-[#dce6db] dark:hover:bg-[#2b3c32]'
        } disabled:opacity-60`}
      >
        {loading ? (
          <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
        ) : playbackState === 'playing' ? (
          <Square className="w-3 h-3 fill-current shrink-0" />
        ) : playbackState === 'paused' ? (
          <Play className="w-3.5 h-3.5 shrink-0" />
        ) : (
          <Volume2 className="w-3.5 h-3.5 shrink-0" />
        )}
        <span>{buttonText}</span>
      </button>

      {compact && isMobileViewport ? (
        <MobileBottomSheet
          open={open && (loading || Boolean(result) || Boolean(error))}
          onClose={() => {
            handleStop();
            setOpen(false);
          }}
          title={t('voice.simpleTitle')}
        >
          {explanationBody}
        </MobileBottomSheet>
      ) : (
        open &&
        (loading || result || error) && (
          <div
            onClick={(e) => e.stopPropagation()}
            className="rounded-2xl border border-[#1F4E3D]/30 dark:border-[#9BB39E]/30 bg-[#FAF8F3] dark:bg-[#111714] p-3.5 text-xs space-y-2.5 shadow-sm max-w-md"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="font-semibold text-[#1F4E3D] dark:text-[#9BB39E] flex items-center gap-1.5">
                <Volume2 className="w-3.5 h-3.5 shrink-0" />
                <span>{t('voice.simpleTitle')}</span>
              </span>
              <button
                type="button"
                onClick={() => {
                  handleStop();
                  setOpen(false);
                }}
                aria-label={t('common.close')}
                className="p-1.5 text-[#526057] hover:text-[#1D2923] dark:hover:text-[#F3EFE6] min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
            {explanationBody}
          </div>
        )
      )}
    </div>
  );
};
