import React, { useEffect, useRef, useState } from 'react';
import {
  ExternalLink,
  Loader2,
  Mic,
  MicOff,
  Pause,
  Play,
  Send,
  Sprout,
  Square,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { apiFetchJson, FRIENDLY_AI_BUSY_TEXT, sanitizeClientErrorMessage } from '../lib/apiClient';
import { getSupabaseAuthHeaders } from '../lib/supabase';
import {
  fetchSimplePlantExplanation,
  getSpeechRecognitionSupport,
  getSpeechUnavailableMessage,
  initSpeechVoices,
  isSpeechSynthesisSupported,
  pauseSpeaking,
  resumeSpeaking,
  speakText,
  startVoiceCapture,
  stopSpeaking,
  type SimpleExplanationSource,
  type SpeechPlaybackState,
} from '../lib/voiceIntent';
import type {
  CareTask,
  Plant,
  PlantCareProfile,
  PlantHealthEntry,
  PlantScanRecord,
  SupportedLanguage,
} from '../types';

interface GardenContextBadge {
  plantId: string;
  commonName: string;
  room?: string;
  chunkType?: string;
}

interface VoiceAssistantModalProps {
  open: boolean;
  onClose: () => void;
  language: SupportedLanguage;
  plants: Plant[];
  careProfiles: Record<string, PlantCareProfile>;
  tasks: CareTask[];
  healthHistory?: PlantHealthEntry[];
  plantScans?: PlantScanRecord[];
}

export const VoiceAssistantModal: React.FC<VoiceAssistantModalProps> = ({
  open,
  onClose,
  language,
  plants,
  careProfiles,
  tasks,
  healthHistory = [],
  plantScans = [],
}) => {
  const { t } = useTranslation();
  const [question, setQuestion] = useState('');
  const [listening, setListening] = useState(false);
  const [interimTranscript, setInterimTranscript] = useState('');
  const [loading, setLoading] = useState(false);
  const [retryingNotice, setRetryingNotice] = useState(false);
  const [playbackState, setPlaybackState] = useState<SpeechPlaybackState>('idle');
  const [audioNotice, setAudioNotice] = useState<string | null>(null);
  const [answer, setAnswer] = useState<string | null>(null);
  const [sources, setSources] = useState<SimpleExplanationSource[]>([]);
  const [gardenContext, setGardenContext] = useState<GardenContextBadge[]>([]);
  const [error, setError] = useState<string | null>(null);
  const stopCaptureRef = useRef<(() => void) | null>(null);

  const recognitionSupport = getSpeechRecognitionSupport(language);
  const speechAvailable = isSpeechSynthesisSupported();

  useEffect(() => {
    initSpeechVoices();
  }, []);

  useEffect(() => {
    if (!open) {
      stopCaptureRef.current?.();
      stopCaptureRef.current = null;
      stopSpeaking();
      setListening(false);
      setInterimTranscript('');
      setPlaybackState('idle');
    }
  }, [open]);

  if (!open) return null;

  const starterQuestions =
    language === 'hi'
      ? [
          'रूट रॉट (जड़ सड़न) क्या होता है?',
          'पौधे की छंटाई (प्रूनिंग) कैसे करें?',
          'पत्तियाँ पीली क्यों पड़ रही हैं?',
          'आज किन पौधों को पानी देना है?',
        ]
      : [
          'What does root rot mean?',
          'How do I prune this?',
          'Why are leaves turning yellow?',
          'What plants need watering today?',
        ];

  const playAnswerAudio = (text: string) => {
    setAudioNotice(null);
    if (!speechAvailable) {
      setPlaybackState('idle');
      setAudioNotice(getSpeechUnavailableMessage(language));
      return;
    }

    const started = speakText(text, language, {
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

  const askAndSpeak = async (rawQ: string) => {
    const clean = rawQ.trim();
    if (!clean) return;
    setQuestion(clean);
    setInterimTranscript('');
    setLoading(true);
    setRetryingNotice(false);
    setError(null);
    setAudioNotice(null);
    stopSpeaking();
    setPlaybackState('idle');

    try {
      const lower = clean.toLowerCase();
      const mentionsCollection =
        lower.includes('my plant') ||
        lower.includes('today') ||
        lower.includes('watering today') ||
        lower.includes('schedule') ||
        lower.includes('मेरे पौधे') ||
        lower.includes('आज') ||
        plants.some((p) => lower.includes(p.commonName.toLowerCase()));

      let replyText = '';
      let replySources: SimpleExplanationSource[] = [];
      let replyBadges: GardenContextBadge[] = [];

      if (mentionsCollection) {
        const headers = await getSupabaseAuthHeaders();
        const data = await apiFetchJson<{
          reply?: string;
          sources?: SimpleExplanationSource[];
          gardenContext?: GardenContextBadge[];
        }>('/api/ai/chat', {
          method: 'POST',
          headers,
          timeoutMs: 25_000,
          slowThresholdMs: 3_200,
          onSlowNotice: () => setRetryingNotice(true),
          body: JSON.stringify({
            question: clean,
            language,
            plantsContext: plants.map((p) => ({
              id: p.id,
              commonName: p.commonName,
              scientificName: p.scientificName,
              location: p.confirmedLocation,
              indoorOutdoor: p.indoorOutdoor,
              lastWateredDate: p.lastWateredDate,
              wateringIntervalDays: careProfiles[p.id]?.wateringIntervalDays,
              sunlight: careProfiles[p.id]?.sunlight,
              soilType: careProfiles[p.id]?.soilType,
              notes: p.notes,
            })),
            tasksContext: tasks.slice(0, 30).map((x) => ({
              plantId: x.plantId,
              plantName: x.plantName,
              taskType: x.taskType,
              scheduledDate: x.scheduledDate,
              recommendedTime: x.recommendedTime,
              status: x.status,
              instructions: x.instructions,
            })),
            healthHistory: healthHistory.slice(0, 15).map((h) => ({
              id: h.id,
              plantId: h.plantId,
              eventDate: h.eventDate,
              issueType: h.issueType,
              severity: h.severity,
              description: h.description,
              resolved: h.resolved,
            })),
            plantScans: plantScans.slice(0, 12).map((s) => ({
              id: s.id,
              plantId: s.plantId,
              mode: s.mode,
              commonName: s.commonName,
              scientificName: s.scientificName,
              likelyIssue: s.likelyIssue,
              severity: s.severity,
              suggestedLocation: s.suggestedLocation,
              explanation: s.explanation,
            })),
          }),
        });
        if (!data.reply) {
          throw new Error(t('common.errorNetwork'));
        }
        replyText = data.reply;
        replySources = Array.isArray(data.sources) ? data.sources : [];
        replyBadges = Array.isArray(data.gardenContext) ? data.gardenContext : [];
      } else {
        const plantSummary =
          plants.length > 0
            ? `User has plants: ${plants
                .slice(0, 6)
                .map((p) => p.commonName)
                .join(', ')}.`
            : undefined;
        const res = await fetchSimplePlantExplanation({
          topic: clean,
          context: plantSummary,
          language,
          onSlowNotice: () => setRetryingNotice(true),
        });
        replyText = res.explanation;
        replySources = res.sources;
      }

      setAnswer(replyText);
      setSources(replySources);
      setGardenContext(replyBadges);
      playAnswerAudio(replyText);
    } catch (err) {
      setError(
        sanitizeClientErrorMessage(
          err instanceof Error ? err.message : t('common.errorNetwork'),
        ),
      );
    } finally {
      setLoading(false);
      setRetryingNotice(false);
    }
  };

  const handleToggleMic = () => {
    setError(null);
    if (listening) {
      stopCaptureRef.current?.();
      stopCaptureRef.current = null;
      setListening(false);
      setInterimTranscript('');
      return;
    }

    if (!recognitionSupport.supported) {
      setError(recognitionSupport.reason || t('assistant.voiceUnsupported'));
      return;
    }

    setListening(true);
    setInterimTranscript('');
    const stopFn = startVoiceCapture(
      language,
      (transcript) => {
        setListening(false);
        setInterimTranscript('');
        void askAndSpeak(transcript);
      },
      (msg) => {
        setListening(false);
        setInterimTranscript('');
        setError(msg);
      },
      () => {
        setListening(false);
      },
      (interim) => {
        setInterimTranscript(interim);
      },
    );
    stopCaptureRef.current = stopFn;
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={t('voice.assistantTitle')}
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/55 backdrop-blur-sm sm:p-4"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-xl rounded-t-3xl sm:rounded-3xl border border-[#E4DDD0] dark:border-[#2A3830] bg-white dark:bg-[#1A231E] p-4 sm:p-6 pb-safe space-y-4 sm:space-y-5 shadow-xl max-h-[90dvh] overflow-y-auto"
      >
        <div className="sm:hidden flex justify-center -mt-1 pb-1">
          <span aria-hidden="true" className="w-10 h-1.5 rounded-full bg-[#D3CDBB] dark:bg-[#2F3F36]" />
        </div>

        <div className="flex items-start justify-between gap-3 border-b border-[#E4DDD0] dark:border-[#2A3830] pb-3.5 sm:pb-4">
          <div className="space-y-1 min-w-0">
            <h2 className="font-display text-lg sm:text-xl font-semibold text-[#1D2923] dark:text-[#F3EFE6] flex items-center gap-2">
              <Volume2 className="w-5 h-5 text-[#1F4E3D] dark:text-[#9BB39E] shrink-0" />
              <span className="truncate">{t('voice.assistantTitle')}</span>
            </h2>
            <p className="text-xs text-[#526057] dark:text-[#B9C5BD]">
              {t('voice.assistantSubtitle')}
            </p>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label={t('common.close')}
            className="rounded-xl p-2 text-[#526057] hover:bg-[#FAF8F3] dark:hover:bg-[#111714] min-h-[44px] min-w-[44px] flex items-center justify-center shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Starter Beginner Questions */}
        <div
          role="list"
          aria-label={t('voice.assistantTitle')}
          className="rounded-2xl border border-[#E4DDD0] dark:border-[#2A3830] bg-[#FAF8F3] dark:bg-[#111714] divide-y divide-[#E4DDD0]/70 dark:divide-[#2A3830] overflow-hidden"
        >
          {starterQuestions.map((prompt) => (
            <button
              key={prompt}
              type="button"
              role="listitem"
              disabled={loading}
              onClick={() => void askAndSpeak(prompt)}
              className="w-full text-left px-3.5 py-2.5 text-xs font-medium text-[#1D2923] dark:text-[#F3EFE6] hover:bg-white dark:hover:bg-[#1A231E] transition-colors disabled:opacity-50 min-h-[44px] flex items-center justify-between gap-2"
            >
              <span className="leading-snug">{prompt}</span>
              <Send className="w-3.5 h-3.5 shrink-0 text-[#526057] dark:text-[#9BB39E]" aria-hidden="true" />
            </button>
          ))}
        </div>

        {/* Interactive Voice Mic + Text Form */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void askAndSpeak(question);
          }}
          className="space-y-2.5"
        >
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={handleToggleMic}
              className={`flex-1 sm:flex-initial inline-flex items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-xs font-semibold min-h-[46px] transition-colors ${
                listening
                  ? 'bg-[#C26A4A] text-white animate-pulse'
                  : 'bg-[#EBF0EA] dark:bg-[#223028] text-[#1F4E3D] dark:text-[#D9E5DC] hover:bg-[#dce6db]'
              }`}
            >
              {listening ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
              <span>{listening ? t('voice.listening') : t('voice.tapToSpeak')}</span>
            </button>

            <input
              type="text"
              value={interimTranscript || question}
              onChange={(e) => setQuestion(e.target.value)}
              placeholder={t('voice.inputPlaceholder')}
              className="order-first sm:order-none w-full sm:w-auto sm:flex-1 min-w-0 rounded-xl border border-[#E4DDD0] dark:border-[#2A3830] bg-[#FAF8F3] dark:bg-[#111714] px-3.5 py-2.5 text-sm text-[#1D2923] dark:text-[#F3EFE6] min-h-[46px]"
            />

            <button
              type="submit"
              disabled={loading || !question.trim()}
              className="flex-1 sm:flex-initial inline-flex items-center justify-center gap-1.5 rounded-xl bg-[#1F4E3D] px-4 py-2.5 text-xs font-semibold text-[#FAF8F3] hover:bg-[#173B2E] min-h-[46px] disabled:opacity-50"
            >
              {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
              <span>{t('voice.askBtn')}</span>
            </button>
          </div>
        </form>

        {error && (
          <div className="rounded-xl border border-[#D97706]/35 bg-[#FEF8ED] dark:bg-[#2C2415] p-3 text-xs text-[#92400E] dark:text-[#FCD34D] flex flex-wrap items-center justify-between gap-2">
            <span>{error}</span>
            {question.trim() && !loading && (
              <button
                type="button"
                onClick={() => void askAndSpeak(question)}
                className="rounded-lg border border-[#D97706]/40 bg-white dark:bg-[#1A231E] px-3 py-1.5 text-xs font-semibold min-h-[44px]"
              >
                {language === 'hi' ? 'फिर से प्रयास करें' : 'Try again'}
              </button>
            )}
          </div>
        )}

        {loading && (
          <div className="rounded-2xl border border-[#E4DDD0] dark:border-[#2A3830] bg-[#FAF8F3] dark:bg-[#111714] p-4 flex items-center gap-2.5 text-xs text-[#526057] dark:text-[#9BB39E]">
            <Loader2 className="w-4 h-4 animate-spin" />
            <span>
              {retryingNotice
                ? language === 'hi'
                  ? 'Google AI अभी व्यस्त है। पुनः प्रयास किया जा रहा है...'
                  : FRIENDLY_AI_BUSY_TEXT
                : t('voice.searchingSimple')}
            </span>
          </div>
        )}

        {!loading && answer && (
          <div className="rounded-2xl border border-[#1F4E3D]/30 bg-[#FAF8F3] dark:bg-[#111714] p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-semibold text-[#1F4E3D] dark:text-[#9BB39E]">
                {t('voice.simpleTitle')}
              </span>

              {/* Play / Pause / Stop Controls */}
              <div className="flex items-center gap-1.5">
                {playbackState === 'playing' ? (
                  <button
                    type="button"
                    onClick={() => {
                      pauseSpeaking();
                      setPlaybackState('paused');
                    }}
                    className="inline-flex items-center gap-1 rounded-xl bg-[#EBF0EA] dark:bg-[#223028] px-3.5 py-2 text-xs font-semibold text-[#1F4E3D] dark:text-[#D9E5DC] min-h-[44px] lg:min-h-[36px]"
                  >
                    <Pause className="w-3.5 h-3.5" />
                    <span>{language === 'hi' ? 'रोकें' : 'Pause'}</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => {
                      if (playbackState === 'paused') {
                        resumeSpeaking();
                        setPlaybackState('playing');
                      } else {
                        playAnswerAudio(answer);
                      }
                    }}
                    className="inline-flex items-center gap-1 rounded-xl bg-[#EBF0EA] dark:bg-[#223028] px-3.5 py-2 text-xs font-semibold text-[#1F4E3D] dark:text-[#D9E5DC] min-h-[44px] lg:min-h-[36px]"
                  >
                    <Play className="w-3.5 h-3.5" />
                    <span>
                      {playbackState === 'paused'
                        ? language === 'hi'
                          ? 'जारी रखें'
                          : 'Resume'
                        : t('voice.listenAgain')}
                    </span>
                  </button>
                )}

                {playbackState !== 'idle' && (
                  <button
                    type="button"
                    onClick={() => {
                      stopSpeaking();
                      setPlaybackState('idle');
                    }}
                    className="inline-flex items-center gap-1 rounded-xl bg-[#FDF2EE] dark:bg-[#3A211A] px-3.5 py-2 text-xs font-semibold text-[#C26A4A] min-h-[44px] lg:min-h-[36px]"
                  >
                    <Square className="w-3 h-3 fill-current" />
                    <span>{t('voice.stopSpeaking')}</span>
                  </button>
                )}
              </div>
            </div>

            {audioNotice && (
              <div className="rounded-xl border border-[#D97706]/30 bg-[#FEF8ED] dark:bg-[#2C2415] px-3 py-2 text-xs text-[#92400E] dark:text-[#FCD34D] flex items-start gap-2">
                <VolumeX className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{audioNotice}</span>
              </div>
            )}

            <p className="text-sm text-[#1D2923] dark:text-[#F3EFE6] leading-relaxed">{answer}</p>

            {gardenContext.length > 0 && (
              <div className="flex flex-wrap gap-1.5 pt-1">
                {gardenContext.map((b, idx) => (
                  <span
                    key={`${b.plantId}-${idx}`}
                    className="inline-flex items-center gap-1 rounded-lg border border-[#1F4E3D]/25 bg-[#EBF0EA]/80 dark:bg-[#223028] px-2 py-0.5 text-[11px] font-medium text-[#1F4E3D] dark:text-[#D9E5DC]"
                  >
                    <Sprout className="w-3 h-3 shrink-0" />
                    <span>
                      {b.commonName}
                      {b.room ? ` · ${b.room}` : ''}
                    </span>
                  </span>
                ))}
              </div>
            )}

            {sources.length > 0 && (
              <div className="pt-2 border-t border-[#E4DDD0] dark:border-[#2A3830] flex flex-wrap gap-2">
                {sources.map((src, idx) => (
                  <a
                    key={`${src.url}-${idx}`}
                    href={src.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 rounded-lg border border-[#E4DDD0] dark:border-[#2A3830] bg-white dark:bg-[#1A231E] px-2.5 py-1 text-[11px] font-medium text-[#1F4E3D] dark:text-[#9BB39E] hover:underline"
                  >
                    <span>{src.publisher || src.title}</span>
                    <ExternalLink className="w-3 h-3" />
                  </a>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
