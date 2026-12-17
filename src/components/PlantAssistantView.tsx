import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ExternalLink,
  Globe,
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
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { FRIENDLY_AI_BUSY_TEXT, sanitizeClientErrorMessage } from '../lib/apiClient';
import {
  askPlantHelperChat,
  indexPlantGardenRag,
  type ChatSourceLink,
  type GardenContextBadge,
} from '../services/plantApiService';
import {
  getSpeechRecognitionSupport,
  getSpeechUnavailableMessage,
  initSpeechVoices,
  isSpeechSynthesisSupported,
  parseVoiceCommandIntent,
  pauseSpeaking,
  resumeSpeaking,
  speakText,
  startVoiceCapture,
  stopSpeaking,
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

interface PlantAssistantViewProps {
  language: SupportedLanguage;
  plants: Plant[];
  careProfiles: Record<string, PlantCareProfile>;
  tasks: CareTask[];
  healthHistory?: PlantHealthEntry[];
  plantScans?: PlantScanRecord[];
  onNavigateVoiceIntent: (target: 'plants' | 'planner' | 'identify') => void;
}

interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  sources?: ChatSourceLink[];
  gardenContext?: GardenContextBadge[];
}

let lastIndexedGardenFingerprint = '';

export const PlantAssistantView: React.FC<PlantAssistantViewProps> = ({
  language,
  plants,
  careProfiles,
  tasks,
  healthHistory = [],
  plantScans = [],
  onNavigateVoiceIntent,
}) => {
  const { t } = useTranslation();
  const [input, setInput] = useState('');
  const [interimTranscript, setInterimTranscript] = useState('');
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [loading, setLoading] = useState(false);
  const [retryingNotice, setRetryingNotice] = useState(false);
  const [lastQuestion, setLastQuestion] = useState<string>('');
  const [error, setError] = useState<string | null>(null);
  const [voiceNote, setVoiceNote] = useState<string | null>(null);
  const [listening, setListening] = useState(false);
  const [autoSpeak, setAutoSpeak] = useState(true);
  const [activeAudioMsgId, setActiveAudioMsgId] = useState<string | null>(null);
  const [playbackState, setPlaybackState] = useState<SpeechPlaybackState>('idle');
  const [audioNotice, setAudioNotice] = useState<string | null>(null);

  const stopCaptureRef = useRef<(() => void) | null>(null);
  const messagesEndRef = useRef<HTMLDivElement | null>(null);

  const samplePrompts = t('assistant.samplePrompts', { returnObjects: true }) as string[];
  const voiceSupport = getSpeechRecognitionSupport(language);
  const speechAvailable = isSpeechSynthesisSupported();

  const ragPayload = useMemo(() => {
    const plantsPayload = plants.map((p) => {
      const prof = careProfiles[p.id];
      return {
        id: p.id,
        commonName: p.localizedCommonName || p.commonName,
        scientificName: p.scientificName,
        location: p.confirmedLocation,
        indoorOutdoor: p.indoorOutdoor,
        lastWateredDate: p.lastWateredDate,
        wateringIntervalDays: prof?.wateringIntervalDays,
        sunlight: prof?.sunlight,
        soilType: prof?.soilType,
        wateringGuidance: prof?.wateringAmount,
        notes: p.notes,
        toxicityWarnings: prof?.toxicityWarnings,
      };
    });

    const tasksPayload = tasks.slice(0, 35).map((x) => ({
      plantId: x.plantId,
      plantName: x.plantName,
      taskType: x.taskType,
      scheduledDate: x.scheduledDate,
      recommendedTime: x.recommendedTime,
      status: x.status,
      instructions: x.instructions,
    }));

    const healthPayload = healthHistory.slice(0, 20).map((h) => ({
      id: h.id,
      plantId: h.plantId,
      eventDate: h.eventDate,
      issueType: h.issueType,
      severity: h.severity,
      description: h.description,
      resolved: h.resolved,
    }));

    const scansPayload = plantScans.slice(0, 15).map((s) => ({
      id: s.id,
      plantId: s.plantId,
      mode: s.mode,
      commonName: s.commonName,
      scientificName: s.scientificName,
      likelyIssue: s.likelyIssue,
      severity: s.severity,
      suggestedLocation: s.suggestedLocation,
      explanation: s.explanation,
    }));

    return {
      plantsPayload,
      tasksPayload,
      healthPayload,
      scansPayload,
    };
  }, [plants, careProfiles, tasks, healthHistory, plantScans]);

  useEffect(() => {
    initSpeechVoices();
    return () => {
      stopCaptureRef.current?.();
      stopSpeaking();
    };
  }, []);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }, [messages.length, loading]);

  // Background-index user's saved plants, care schedules, health logs, and scans for pgvector RAG
  useEffect(() => {
    if (ragPayload.plantsPayload.length === 0 && ragPayload.scansPayload.length === 0) return;
    const fingerprint = JSON.stringify({
      p: ragPayload.plantsPayload.map((p) => `${p.id}:${p.commonName}:${p.location}:${p.wateringIntervalDays}:${p.notes || ''}`),
      h: ragPayload.healthPayload.length,
      s: ragPayload.scansPayload.length,
    });
    if (fingerprint === lastIndexedGardenFingerprint) return;
    lastIndexedGardenFingerprint = fingerprint;

    let cancelled = false;
    void (async () => {
      try {
        if (cancelled) return;
        await indexPlantGardenRag({
          plants: ragPayload.plantsPayload,
          tasks: ragPayload.tasksPayload,
          healthHistory: ragPayload.healthPayload,
          plantScans: ragPayload.scansPayload,
        });
      } catch {
        // Non-blocking: /api/ai/chat will still index or fall back smoothly
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [ragPayload]);

  const startSpeakingMessage = (msgId: string, text: string) => {
    setAudioNotice(null);
    if (!speechAvailable) {
      setActiveAudioMsgId(null);
      setPlaybackState('idle');
      setAudioNotice(getSpeechUnavailableMessage(language));
      return;
    }

    const started = speakText(text, language, {
      onStart: () => {
        setActiveAudioMsgId(msgId);
        setPlaybackState('playing');
        setAudioNotice(null);
      },
      onPause: () => {
        setActiveAudioMsgId(msgId);
        setPlaybackState('paused');
      },
      onResume: () => {
        setActiveAudioMsgId(msgId);
        setPlaybackState('playing');
      },
      onEnd: () => {
        setActiveAudioMsgId(null);
        setPlaybackState('idle');
      },
      onError: (reason) => {
        setActiveAudioMsgId(null);
        setPlaybackState('idle');
        setAudioNotice(reason || getSpeechUnavailableMessage(language));
      },
    });
    if (!started) {
      setActiveAudioMsgId(null);
      setPlaybackState('idle');
      setAudioNotice(getSpeechUnavailableMessage(language));
    }
  };

  const handlePlayPauseMessage = (msg: ChatMessage) => {
    if (activeAudioMsgId === msg.id && playbackState === 'playing') {
      pauseSpeaking();
      setPlaybackState('paused');
      return;
    }
    if (activeAudioMsgId === msg.id && playbackState === 'paused') {
      resumeSpeaking();
      setPlaybackState('playing');
      return;
    }
    startSpeakingMessage(msg.id, msg.text);
  };

  const handleStopAudio = () => {
    stopSpeaking();
    setActiveAudioMsgId(null);
    setPlaybackState('idle');
  };

  const sendQuestion = async (questionText: string, fromVoice = false) => {
    const trimmed = questionText.trim();
    if (!trimmed) return;

    const intent = parseVoiceCommandIntent(trimmed);
    if (intent.intent === 'show_plants') {
      onNavigateVoiceIntent('plants');
      return;
    }
    if (intent.intent === 'show_planner') {
      onNavigateVoiceIntent('planner');
      return;
    }
    if (intent.intent === 'identify_plant') {
      onNavigateVoiceIntent('identify');
      return;
    }

    const userMsg: ChatMessage = { id: `u_${Date.now()}`, role: 'user', text: trimmed };
    setLastQuestion(trimmed);
    setMessages((prev) => [...prev, userMsg]);
    setInput('');
    setInterimTranscript('');
    setLoading(true);
    setRetryingNotice(false);
    setError(null);
    setAudioNotice(null);
    handleStopAudio();

    try {
      const data = await askPlantHelperChat({
        question: trimmed,
        language,
        plantsContext: ragPayload.plantsPayload,
        tasksContext: ragPayload.tasksPayload,
        healthHistory: ragPayload.healthPayload,
        plantScans: ragPayload.scansPayload,
        history: messages.slice(-6).map((m) => ({ role: m.role, text: m.text })),
        onSlowNotice: () => setRetryingNotice(true),
      });
      const replyId = `a_${Date.now()}`;
      const replyText = data.reply || '';
      setMessages((prev) => [
        ...prev,
        {
          id: replyId,
          role: 'assistant',
          text: replyText,
          sources: data.sources,
          gardenContext: data.gardenContext,
        },
      ]);
      if ((autoSpeak || fromVoice) && replyText) {
        startSpeakingMessage(replyId, replyText);
      }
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

  const handleVoiceClick = () => {
    setVoiceNote(null);

    if (listening) {
      stopCaptureRef.current?.();
      stopCaptureRef.current = null;
      setListening(false);
      setInterimTranscript('');
      return;
    }

    if (!voiceSupport.supported) {
      setVoiceNote(voiceSupport.reason || t('assistant.voiceUnsupported'));
      return;
    }

    setListening(true);
    setInterimTranscript('');
    const stopFn = startVoiceCapture(
      language,
      (transcript) => {
        setListening(false);
        setInterimTranscript('');
        setInput(transcript);
        void sendQuestion(transcript, true);
      },
      (msg) => {
        setListening(false);
        setInterimTranscript('');
        setVoiceNote(msg);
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

  const formatChunkBadgeLabel = (badge: GardenContextBadge): string => {
    const typeLabel =
      badge.chunkType === 'scan_diagnosis'
        ? language === 'hi'
          ? 'स्कैन जांच'
          : 'Scan'
        : badge.chunkType === 'care_schedule'
        ? language === 'hi'
          ? 'शेड्यूल'
          : 'Schedule'
        : badge.chunkType === 'watering_notes'
        ? language === 'hi'
          ? 'नोट्स'
          : 'Notes'
        : language === 'hi'
        ? 'आपका पौधा'
        : 'Your Garden';
    const roomPart = badge.room ? ` · ${badge.room}` : '';
    return `${typeLabel}: ${badge.commonName}${roomPart}`;
  };

  return (
    <div className="max-w-4xl mx-auto space-y-4 sm:space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl sm:text-3xl font-semibold text-[#1D2923] dark:text-[#F3EFE6]">
            {language === 'hi' ? 'पौधा सहायक (Plant Helper)' : 'Plant Helper'}
          </h1>
          <p className="text-sm text-[#526057] dark:text-[#B9C5BD] mt-1">
            {language === 'hi'
              ? 'आपके सहेजे गए पौधों, देखभाल इतिहास और लाइव वेब सर्च के साथ सरल हिंदी या अंग्रेज़ी में जवाब पाएं।'
              : 'Ask about your saved plants, watering routine, or leaf symptoms — powered by your garden memory and live web search.'}
          </p>
        </div>

        <button
          type="button"
          onClick={() => {
            if (autoSpeak) handleStopAudio();
            setAutoSpeak((v) => !v);
          }}
          className={`inline-flex items-center gap-1.5 rounded-xl border px-3.5 py-2 text-xs font-semibold min-h-[44px] ${
            autoSpeak
              ? 'border-[#1F4E3D] bg-[#EBF0EA] dark:bg-[#223028] text-[#1F4E3D] dark:text-[#D9E5DC]'
              : 'border-[#E4DDD0] dark:border-[#2A3830] bg-white dark:bg-[#1A231E] text-[#526057] dark:text-[#B9C5BD]'
          }`}
        >
          {autoSpeak ? <Volume2 className="w-3.5 h-3.5" /> : <VolumeX className="w-3.5 h-3.5" />}
          <span>
            {autoSpeak
              ? language === 'hi'
                ? 'बोलकर सुनाएं: चालू'
                : 'Read replies aloud: On'
              : language === 'hi'
              ? 'बोलकर सुनाएं: बंद'
              : 'Read replies aloud: Off'}
          </span>
        </button>
      </div>

      {/* Quick Starter Prompts */}
      <div
        role="list"
        aria-label={language === 'hi' ? 'सुझाए गए प्रश्न' : 'Suggested questions'}
        className="rounded-2xl border border-[#E4DDD0] dark:border-[#2A3830] bg-white dark:bg-[#1A231E] divide-y divide-[#E4DDD0]/70 dark:divide-[#2A3830] overflow-hidden"
      >
        {Array.isArray(samplePrompts) &&
          samplePrompts.map((q, i) => (
            <button
              key={i}
              type="button"
              role="listitem"
              disabled={loading}
              onClick={() => void sendQuestion(q)}
              className="w-full text-left px-3.5 py-2.5 text-xs font-medium text-[#1D2923] dark:text-[#F3EFE6] hover:bg-[#FAF8F3] dark:hover:bg-[#1E2A23] transition-colors disabled:opacity-50 min-h-[44px] flex items-center justify-between gap-2"
            >
              <span className="leading-snug">{q}</span>
              <Send className="w-3.5 h-3.5 shrink-0 text-[#526057] dark:text-[#9BB39E]" aria-hidden="true" />
            </button>
          ))}
      </div>

      <section className="rounded-3xl border border-[#E4DDD0] dark:border-[#2A3830] bg-white dark:bg-[#1A231E] p-4 sm:p-5 space-y-4 min-h-[260px] sm:min-h-[360px] flex flex-col justify-between">
        <div className="space-y-3.5 sm:space-y-4 overflow-y-auto max-h-[52dvh] sm:max-h-[500px] pr-1">
          {messages.length === 0 && (
            <div className="py-8 sm:py-10 text-center space-y-2">
              <p className="text-sm font-medium text-[#1D2923] dark:text-[#F3EFE6]">
                {language === 'hi'
                  ? 'अपने किसी भी पौधे के बारे में पूछें या बोलकर सवाल करें'
                  : 'Ask anything about your garden or tap the microphone to speak'}
              </p>
              <p className="text-xs text-[#526057] dark:text-[#B9C5BD] max-w-md mx-auto">
                {language === 'hi'
                  ? `आपके ${plants.length} सहेजे गए पौधे और लाइव वेब जानकारी हर जवाब में शामिल होती है।`
                  : `Answers combine your ${plants.length} saved ${plants.length === 1 ? 'plant' : 'plants'} with live web botanical research.`}
              </p>
            </div>
          )}

          {messages.map((m) => {
            const isThisActive = activeAudioMsgId === m.id;
            const isThisPlaying = isThisActive && playbackState === 'playing';
            const isThisPaused = isThisActive && playbackState === 'paused';

            return (
              <div
                key={m.id}
                className={`rounded-2xl p-3.5 sm:p-4 text-sm leading-relaxed space-y-2.5 break-words ${
                  m.role === 'user'
                    ? 'bg-[#EBF0EA] dark:bg-[#223028] text-[#1D2923] dark:text-[#F3EFE6] ml-auto max-w-[90%] sm:max-w-[85%]'
                    : 'bg-[#FAF8F3] dark:bg-[#111714] border border-[#E4DDD0] dark:border-[#2A3830] text-[#1D2923] dark:text-[#F3EFE6] mr-auto max-w-[96%] sm:max-w-[94%]'
                }`}
              >
                <p className="whitespace-pre-wrap">{m.text}</p>

                {/* Play / Pause / Stop Audio Controls */}
                {m.role === 'assistant' && m.text && (
                  <div className="flex flex-wrap items-center gap-2 pt-0.5">
                    <button
                      type="button"
                      onClick={() => handlePlayPauseMessage(m)}
                      className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-semibold min-h-[44px] lg:min-h-[34px] transition-colors ${
                        isThisPlaying
                          ? 'border-[#1F4E3D] bg-[#EBF0EA] dark:bg-[#223028] text-[#1F4E3D] dark:text-[#D9E5DC]'
                          : 'border-[#E4DDD0] dark:border-[#2A3830] bg-white dark:bg-[#1A231E] text-[#1F4E3D] dark:text-[#9BB39E] hover:border-[#1F4E3D]'
                      }`}
                    >
                      {isThisPlaying ? (
                        <Pause className="w-3.5 h-3.5" />
                      ) : (
                        <Play className="w-3.5 h-3.5" />
                      )}
                      <span>
                        {isThisPlaying
                          ? language === 'hi'
                            ? 'रोकें'
                            : 'Pause'
                          : isThisPaused
                          ? language === 'hi'
                            ? 'जारी रखें'
                            : 'Resume'
                          : t('voice.listenAgain')}
                      </span>
                    </button>

                    {(isThisPlaying || isThisPaused) && (
                      <button
                        type="button"
                        onClick={handleStopAudio}
                        className="inline-flex items-center gap-1 rounded-xl border border-[#C26A4A]/40 bg-[#FDF2EE] dark:bg-[#3A211A] px-3 py-1.5 text-xs font-semibold text-[#C26A4A] min-h-[44px] lg:min-h-[34px]"
                      >
                        <Square className="w-3 h-3 fill-current" />
                        <span>{t('voice.stopSpeaking')}</span>
                      </button>
                    )}
                  </div>
                )}

                {/* Garden Context Badges (from pgvector RAG matches) */}
                {m.role === 'assistant' && m.gardenContext && m.gardenContext.length > 0 && (
                  <div className="pt-2 border-t border-[#E4DDD0]/80 dark:border-[#2A3830]/80 space-y-1.5">
                    <p className="text-[11px] font-semibold text-[#526057] dark:text-[#9BB39E] flex items-center gap-1">
                      <Sprout className="w-3.5 h-3.5 text-[#1F4E3D] dark:text-[#9BB39E]" />
                      <span>
                        {language === 'hi' ? 'आपके बगीचे से मिली जानकारी' : 'Used from your garden'}
                      </span>
                    </p>
                    <div className="flex flex-wrap gap-1.5">
                      {m.gardenContext.map((badge, idx) => (
                        <span
                          key={`${badge.plantId}-${badge.chunkType}-${idx}`}
                          title={badge.snippet}
                          className="inline-flex items-center gap-1 rounded-lg border border-[#1F4E3D]/25 bg-[#EBF0EA]/80 dark:bg-[#223028] px-2.5 py-1 text-[11px] font-medium text-[#1F4E3D] dark:text-[#D9E5DC]"
                        >
                          <Sprout className="w-3 h-3 shrink-0" />
                          <span>{formatChunkBadgeLabel(badge)}</span>
                        </span>
                      ))}
                    </div>
                  </div>
                )}

                {/* Live Web Search Clickable Citations */}
                {m.role === 'assistant' && m.sources && m.sources.length > 0 && (
                  <div className="pt-2 border-t border-[#E4DDD0]/80 dark:border-[#2A3830]/80 space-y-1.5">
                    <p className="text-[11px] font-semibold text-[#526057] dark:text-[#9BB39E] flex items-center gap-1">
                      <Globe className="w-3.5 h-3.5" />
                      <span>{language === 'hi' ? 'वेब स्रोत' : 'Web sources'}</span>
                    </p>
                    <div className="flex flex-wrap gap-2">
                      {m.sources.map((s, idx) => (
                        <a
                          key={`${s.url}-${idx}`}
                          href={s.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 rounded-lg border border-[#E4DDD0] dark:border-[#2A3830] bg-white dark:bg-[#1A231E] px-2.5 py-1.5 text-xs font-medium text-[#1F4E3D] dark:text-[#9BB39E] hover:underline min-h-[44px] lg:min-h-[36px]"
                        >
                          <span>{s.publisher || s.title}</span>
                          <ExternalLink className="w-3 h-3 shrink-0" />
                        </a>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            );
          })}

          {loading && (
            <div className="flex items-center gap-2 text-xs text-[#526057] dark:text-[#9BB39E] px-1">
              <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
              <span>
                {retryingNotice
                  ? language === 'hi'
                    ? 'Google AI अभी व्यस्त है। पुनः प्रयास किया जा रहा है...'
                    : FRIENDLY_AI_BUSY_TEXT
                  : language === 'hi'
                  ? 'आपके पौधों और वेब से उत्तर खोजा जा रहा है...'
                  : 'Checking your garden records and live web sources...'}
              </span>
            </div>
          )}
          <div ref={messagesEndRef} />
        </div>

        {audioNotice && (
          <div className="rounded-xl border border-[#D97706]/30 bg-[#FEF8ED] dark:bg-[#2C2415] p-3 text-xs text-[#92400E] dark:text-[#FCD34D] flex items-start gap-2">
            <VolumeX className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{audioNotice}</span>
          </div>
        )}

        {error && (
          <div className="rounded-xl border border-[#D97706]/35 bg-[#FEF8ED] dark:bg-[#2C2415] p-3 text-xs text-[#92400E] dark:text-[#FCD34D] flex flex-wrap items-center justify-between gap-2">
            <span>{error}</span>
            {lastQuestion && !loading && (
              <button
                type="button"
                onClick={() => void sendQuestion(lastQuestion)}
                className="rounded-lg border border-[#D97706]/40 bg-white dark:bg-[#1A231E] px-3 py-1.5 text-xs font-semibold min-h-[44px]"
              >
                {language === 'hi' ? 'फिर से प्रयास करें' : 'Try again'}
              </button>
            )}
          </div>
        )}

        {voiceNote && (
          <div className="rounded-xl border border-[#E4DDD0] dark:border-[#2A3830] bg-[#FAF8F3] dark:bg-[#223028] p-3 text-xs text-[#526057] dark:text-[#D9E5DC]">
            {voiceNote}
          </div>
        )}

        {/* Chat Input + Prominent Tap to Speak Microphone Button */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void sendQuestion(input);
          }}
          className="flex flex-col sm:flex-row sm:flex-wrap gap-2.5 sm:gap-2 pt-3.5 sm:pt-3 border-t border-[#E4DDD0] dark:border-[#2A3830]"
        >
          <div className="flex items-center gap-2 w-full sm:w-auto">
            <button
              type="button"
              onClick={handleVoiceClick}
              title={`${language === 'hi' ? 'बोलने के लिए टैप करें' : 'Tap to Speak'} (${voiceSupport.speechLocale})`}
              aria-label={listening ? t('voice.listening') : t('voice.tapToSpeak')}
              className={`flex-1 sm:flex-initial inline-flex items-center justify-center gap-1.5 rounded-xl px-3.5 py-2.5 text-xs font-semibold min-h-[46px] transition-colors ${
                listening
                  ? 'bg-[#C26A4A] text-white animate-pulse'
                  : 'border border-[#1F4E3D]/30 bg-[#EBF0EA] dark:bg-[#223028] text-[#1F4E3D] dark:text-[#D9E5DC] hover:bg-[#dce6db]'
              }`}
            >
              {listening ? <MicOff className="w-4 h-4 shrink-0" /> : <Mic className="w-4 h-4 shrink-0" />}
              <span>
                {listening
                  ? language === 'hi'
                    ? 'सुन रहा हूँ...'
                    : 'Listening...'
                  : language === 'hi'
                  ? 'बोलने के लिए टैप करें'
                  : 'Tap to Speak'}
              </span>
            </button>
          </div>

          <div className="flex items-center gap-2 flex-1 min-w-0">
            <input
              type="text"
              value={interimTranscript || input}
              onChange={(e) => setInput(e.target.value)}
              placeholder={t('assistant.placeholder')}
              className="flex-1 min-w-0 rounded-xl border border-[#E4DDD0] dark:border-[#2A3830] bg-[#FAF8F3] dark:bg-[#111714] px-3.5 py-2.5 text-sm text-[#1D2923] dark:text-[#F3EFE6] min-h-[46px]"
            />

            <button
              type="submit"
              disabled={loading || !input.trim()}
              className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-[#1F4E3D] hover:bg-[#173B2E] px-4 py-2.5 text-xs font-semibold text-[#FAF8F3] min-h-[46px] shrink-0 disabled:opacity-50"
            >
              {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
              <span>{t('assistant.send')}</span>
            </button>
          </div>
        </form>
      </section>
    </div>
  );
};
