import { getLanguageMeta } from '../i18n';
import { apiFetchJson } from './apiClient';
import { getSupabaseAuthHeaders } from './supabase';
import type { SupportedLanguage } from '../types';

export type VoiceIntentType = 'show_plants' | 'show_planner' | 'identify_plant' | 'ask_assistant';

export interface ParsedVoiceCommand {
  intent: VoiceIntentType;
  rawText: string;
}

export interface SimpleExplanationSource {
  title: string;
  url: string;
  publisher?: string;
}

export interface SimpleExplanationResult {
  explanation: string;
  sources: SimpleExplanationSource[];
  cached?: boolean;
  model?: string;
}

export type SpeechPlaybackState = 'idle' | 'playing' | 'paused';

export interface SpeechCallbacks {
  onStart?: () => void;
  onPause?: () => void;
  onResume?: () => void;
  onEnd?: () => void;
  onError?: (reason: string) => void;
}

interface BrowserSpeechRecognitionEvent {
  resultIndex?: number;
  results: ArrayLike<{
    isFinal?: boolean;
    0?: { transcript: string };
    [index: number]: { transcript: string } | undefined;
  }>;
}

interface BrowserSpeechRecognition {
  lang: string;
  continuous?: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  onresult: ((event: BrowserSpeechRecognitionEvent) => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort?: () => void;
}

type SpeechCtor = new () => BrowserSpeechRecognition;

export function getSpeechRecognitionSupport(lang: SupportedLanguage): {
  supported: boolean;
  speechLocale: string;
  reason?: string;
} {
  const meta = getLanguageMeta(lang);
  if (typeof window === 'undefined') {
    return {
      supported: false,
      speechLocale: meta.speechLocale,
      reason:
        lang === 'hi'
          ? 'माइक्रोफ़ोन इनपुट केवल ब्राउज़र में काम करता है।'
          : 'Microphone input requires a browser environment.',
    };
  }
  const win = window as unknown as {
    SpeechRecognition?: SpeechCtor;
    webkitSpeechRecognition?: SpeechCtor;
  };
  const Ctor = win.SpeechRecognition || win.webkitSpeechRecognition;
  if (!Ctor) {
    return {
      supported: false,
      speechLocale: meta.speechLocale,
      reason:
        lang === 'hi'
          ? 'इस ब्राउज़र में वॉइस इनपुट उपलब्ध नहीं है। आप नीचे अपना सवाल टाइप कर सकते हैं।'
          : 'Voice input is not supported in this browser (try Chrome or Edge), or type your question below.',
    };
  }
  return { supported: true, speechLocale: meta.speechLocale };
}

export function isSpeechSynthesisSupported(): boolean {
  return (
    typeof window !== 'undefined' &&
    'speechSynthesis' in window &&
    typeof window.speechSynthesis?.speak === 'function' &&
    typeof SpeechSynthesisUtterance !== 'undefined'
  );
}

export function getSpeechUnavailableMessage(lang: SupportedLanguage, reason?: string): string {
  if (lang === 'hi') {
    return reason && /blocked|permission|not-allowed/i.test(reason)
      ? 'इस ब्राउज़र में ऑडियो प्लेबैक अवरुद्ध है — आप नीचे सरल व्याख्या पढ़ सकते हैं।'
      : 'इस ब्राउज़र में वॉइस प्लेबैक उपलब्ध नहीं है — आप नीचे सरल व्याख्या आराम से पढ़ सकते हैं।';
  }
  return reason && /blocked|permission|not-allowed/i.test(reason)
    ? 'Audio playback is blocked by your browser — you can read the simple explanation below.'
    : "Voice playback isn't available in this browser — you can read the simple explanation below.";
}

// ---------------------------------------------------------------------------
// Reliable Browser SpeechSynthesis Manager
// - Handles async voiceschanged loading
// - Matches English (en-IN / en-US / en) or Hindi (hi-IN / hi) voices
// - Calls speechSynthesis.cancel() cleanly before starting
// - Splits long passages into sentence chunks + Chrome keep-alive workaround
// - Exposes Play / Pause / Resume / Stop states cleanly
// ---------------------------------------------------------------------------
let cachedVoices: SpeechSynthesisVoice[] = [];
let voicesListenerAttached = false;
let activeSessionId = 0;
let activeState: SpeechPlaybackState = 'idle';
let activeCallbacks: SpeechCallbacks | null = null;
let chromeKeepAliveTimer: number | null = null;
let startDelayTimer: number | null = null;
let manualPaused = false;
// Keep references to active utterances so Chrome GC never drops onend callbacks
let activeUtteranceRef: SpeechSynthesisUtterance | null = null;

function clearTimers(): void {
  if (chromeKeepAliveTimer !== null && typeof window !== 'undefined') {
    window.clearInterval(chromeKeepAliveTimer);
    chromeKeepAliveTimer = null;
  }
  if (startDelayTimer !== null && typeof window !== 'undefined') {
    window.clearTimeout(startDelayTimer);
    startDelayTimer = null;
  }
}

function refreshCachedVoices(): SpeechSynthesisVoice[] {
  if (!isSpeechSynthesisSupported()) return [];
  try {
    const list = window.speechSynthesis.getVoices();
    if (Array.isArray(list) && list.length > 0) {
      cachedVoices = list;
    }
  } catch {
    // Ignore browser voice enumeration errors
  }
  return cachedVoices;
}

export function initSpeechVoices(): void {
  if (!isSpeechSynthesisSupported()) return;
  refreshCachedVoices();
  if (!voicesListenerAttached) {
    voicesListenerAttached = true;
    const synth = window.speechSynthesis;
    const handleVoicesChanged = () => {
      refreshCachedVoices();
    };
    if (typeof synth.addEventListener === 'function') {
      synth.addEventListener('voiceschanged', handleVoicesChanged);
    } else {
      synth.onvoiceschanged = handleVoicesChanged;
    }
  }
}

export async function waitForSpeechVoices(timeoutMs = 350): Promise<SpeechSynthesisVoice[]> {
  if (!isSpeechSynthesisSupported()) return [];
  initSpeechVoices();
  const immediate = refreshCachedVoices();
  if (immediate.length > 0) return immediate;

  return new Promise((resolve) => {
    const synth = window.speechSynthesis;
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      if (typeof synth.removeEventListener === 'function') {
        synth.removeEventListener('voiceschanged', onChanged);
      }
      resolve(refreshCachedVoices());
    };
    const onChanged = () => finish();
    const timer = window.setTimeout(finish, timeoutMs);
    if (typeof synth.addEventListener === 'function') {
      synth.addEventListener('voiceschanged', onChanged);
    }
  });
}

export function selectBestSpeechVoice(
  voices: SpeechSynthesisVoice[],
  lang: SupportedLanguage,
): SpeechSynthesisVoice | null {
  if (!voices || voices.length === 0) return null;
  const meta = getLanguageMeta(lang);
  const exactLocale = meta.speechLocale.toLowerCase();
  const prefix = lang === 'hi' ? 'hi' : 'en';

  const normalized = voices.map((v) => ({
    voice: v,
    lang: (v.lang || '').toLowerCase().replace('_', '-'),
    name: (v.name || '').toLowerCase(),
  }));

  // 1. Exact locale match (e.g., hi-in or en-in / en-us) preferring natural/Google/Microsoft voices
  const exactMatches = normalized.filter((v) => v.lang === exactLocale);
  if (exactMatches.length > 0) {
    const preferred =
      exactMatches.find((v) => /(google|natural|neural|microsoft|samantha|lekha|swara)/i.test(v.name)) ||
      exactMatches[0];
    return preferred.voice;
  }

  // 2. For Hindi, also match any hi-* voice or voice named Hindi/हिन्दी
  if (lang === 'hi') {
    const hiMatch =
      normalized.find((v) => v.lang.startsWith('hi')) ||
      normalized.find((v) => v.name.includes('hindi') || v.name.includes('हिन्दी'));
    return hiMatch ? hiMatch.voice : null;
  }

  // 3. For English, prefer en-in, en-us, en-gb, then any en-*
  const enMatches = normalized.filter((v) => v.lang.startsWith(prefix));
  if (enMatches.length > 0) {
    const preferred =
      enMatches.find((v) => v.lang === 'en-in' || v.lang === 'en-us' || v.lang === 'en-gb') ||
      enMatches[0];
    return preferred.voice;
  }

  return null;
}

/**
 * Splits text into natural spoken chunks (~180 chars max) to prevent Chrome's
 * 15-second long-utterance cutoff while preserving smooth pacing.
 */
export function splitTextForSpeech(rawText: string, maxChunkLen = 180): string[] {
  const clean = rawText
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/\[([^\]]+)\]\((https?:\/\/[^)]+)\)/g, '$1')
    .replace(/https?:\/\/\S+/g, '')
    .replace(/[*#_`~]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!clean) return [];

  // Split on English and Devanagari (।) sentence terminators
  const rawSentences = clean
    .split(/(?<=[.!?।])\s+/)
    .map((s) => s.trim())
    .filter(Boolean);

  const chunks: string[] = [];
  let buffer = '';

  for (const sentence of rawSentences) {
    if (sentence.length > maxChunkLen) {
      if (buffer) {
        chunks.push(buffer);
        buffer = '';
      }
      // Split very long sentence gently on commas/semicolons/words
      const subParts = sentence.split(/(?<=[,;:])\s+/);
      for (const part of subParts) {
        if ((buffer + ' ' + part).trim().length <= maxChunkLen) {
          buffer = (buffer + ' ' + part).trim();
        } else {
          if (buffer) chunks.push(buffer);
          buffer = part.trim();
        }
      }
      continue;
    }

    if (!buffer) {
      buffer = sentence;
    } else if (buffer.length + 1 + sentence.length <= maxChunkLen) {
      buffer = `${buffer} ${sentence}`;
    } else {
      chunks.push(buffer);
      buffer = sentence;
    }
  }
  if (buffer) chunks.push(buffer);
  return chunks;
}

export function getSpeechPlaybackState(): SpeechPlaybackState {
  return activeState;
}

export function stopSpeaking(): void {
  activeSessionId += 1;
  clearTimers();
  manualPaused = false;
  activeState = 'idle';
  activeUtteranceRef = null;
  activeCallbacks = null;
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
  try {
    window.speechSynthesis.cancel();
  } catch {
    // Ignore browser speech cleanup failures
  }
}

export function pauseSpeaking(): boolean {
  if (!isSpeechSynthesisSupported() || activeState !== 'playing') return false;
  try {
    manualPaused = true;
    clearTimers();
    window.speechSynthesis.pause();
    activeState = 'paused';
    activeCallbacks?.onPause?.();
    return true;
  } catch {
    return false;
  }
}

export function resumeSpeaking(): boolean {
  if (!isSpeechSynthesisSupported() || activeState !== 'paused') return false;
  try {
    manualPaused = false;
    window.speechSynthesis.resume();
    activeState = 'playing';
    activeCallbacks?.onResume?.();
    startChromeKeepAlive(activeSessionId);
    return true;
  } catch {
    return false;
  }
}

function startChromeKeepAlive(sessionId: number): void {
  if (typeof window === 'undefined' || !isSpeechSynthesisSupported()) return;
  if (chromeKeepAliveTimer !== null) {
    window.clearInterval(chromeKeepAliveTimer);
  }
  // Chrome desktop bug workaround: long speech pauses silently around ~15s.
  // Periodically nudging pause()+resume() only when NOT manually paused keeps speech flowing.
  chromeKeepAliveTimer = window.setInterval(() => {
    if (sessionId !== activeSessionId || manualPaused) {
      clearTimers();
      return;
    }
    try {
      const synth = window.speechSynthesis;
      if (synth.speaking && !synth.paused) {
        synth.pause();
        synth.resume();
      } else if (!synth.speaking && activeState === 'playing') {
        clearTimers();
      }
    } catch {
      clearTimers();
    }
  }, 10_000);
}

export function speakText(
  text: string,
  lang: SupportedLanguage,
  callbacks?: SpeechCallbacks,
): boolean {
  const chunks = splitTextForSpeech(text);
  if (chunks.length === 0) {
    callbacks?.onError?.(getSpeechUnavailableMessage(lang));
    return false;
  }

  if (!isSpeechSynthesisSupported()) {
    callbacks?.onError?.(getSpeechUnavailableMessage(lang));
    return false;
  }

  try {
    const synth = window.speechSynthesis;
    stopSpeaking();

    const sessionId = activeSessionId + 1;
    activeSessionId = sessionId;
    activeCallbacks = callbacks || null;
    manualPaused = false;

    const meta = getLanguageMeta(lang);

    const beginPlayback = (voices: SpeechSynthesisVoice[]) => {
      if (sessionId !== activeSessionId) return;
      const preferredVoice = selectBestSpeechVoice(voices, lang);
      let chunkIdx = 0;
      let startedNotified = false;

      const speakNextChunk = () => {
        if (sessionId !== activeSessionId) return;
        if (chunkIdx >= chunks.length) {
          clearTimers();
          activeState = 'idle';
          activeUtteranceRef = null;
          callbacks?.onEnd?.();
          return;
        }

        const utterance = new SpeechSynthesisUtterance(chunks[chunkIdx]);
        activeUtteranceRef = utterance;
        utterance.lang = preferredVoice?.lang || meta.speechLocale;
        utterance.rate = lang === 'hi' ? 0.94 : 0.96;
        utterance.pitch = 1.0;
        if (preferredVoice) {
          utterance.voice = preferredVoice;
        }

        utterance.onstart = () => {
          if (sessionId !== activeSessionId) return;
          activeState = 'playing';
          if (!startedNotified) {
            startedNotified = true;
            callbacks?.onStart?.();
          }
          startChromeKeepAlive(sessionId);
        };

        utterance.onend = () => {
          if (sessionId !== activeSessionId) return;
          chunkIdx += 1;
          speakNextChunk();
        };

        utterance.onerror = (event: SpeechSynthesisErrorEvent) => {
          if (sessionId !== activeSessionId) return;
          const errCode = (event && 'error' in event ? String(event.error) : '').toLowerCase();
          // 'canceled' or 'interrupted' happens when user clicks Stop or plays another clip
          if (errCode === 'canceled' || errCode === 'interrupted') {
            clearTimers();
            activeState = 'idle';
            activeUtteranceRef = null;
            return;
          }
          clearTimers();
          activeState = 'idle';
          activeUtteranceRef = null;
          callbacks?.onError?.(getSpeechUnavailableMessage(lang, errCode));
        };

        try {
          synth.speak(utterance);
        } catch (speakErr) {
          clearTimers();
          activeState = 'idle';
          activeUtteranceRef = null;
          callbacks?.onError?.(
            getSpeechUnavailableMessage(
              lang,
              speakErr instanceof Error ? speakErr.message : 'blocked',
            ),
          );
        }
      };

      speakNextChunk();
    };

    // Always cancel prior queue cleanly before starting
    synth.cancel();

    const currentVoices = refreshCachedVoices();
    if (currentVoices.length > 0) {
      // Micro-delay after cancel() avoids Chrome dropping the first speak() call
      startDelayTimer = window.setTimeout(() => beginPlayback(currentVoices), 25);
    } else {
      void waitForSpeechVoices(350).then((loadedVoices) => {
        beginPlayback(loadedVoices);
      });
    }

    return true;
  } catch (err) {
    callbacks?.onError?.(
      getSpeechUnavailableMessage(lang, err instanceof Error ? err.message : 'blocked'),
    );
    return false;
  }
}

function formatRecognitionError(errorCode: string, lang: SupportedLanguage): string {
  const code = (errorCode || '').toLowerCase();
  if (code === 'not-allowed' || code === 'service-not-allowed') {
    return lang === 'hi'
      ? 'माइक्रोफ़ोन की अनुमति नहीं मिली। कृपया ब्राउज़र में माइक की अनुमति दें या नीचे टाइप करें।'
      : 'Microphone permission was blocked. Allow mic access in your browser or type your question below.';
  }
  if (code === 'no-speech') {
    return lang === 'hi'
      ? 'कोई आवाज़ सुनाई नहीं दी। कृपया फिर से "बोलने के लिए टैप करें" दबाकर स्पष्ट बोलें।'
      : 'No speech detected. Tap the microphone again and speak clearly, or type your question.';
  }
  if (code === 'audio-capture') {
    return lang === 'hi'
      ? 'कोई माइक्रोफ़ोन नहीं मिला। कृपया अपना सवाल नीचे टाइप करें।'
      : 'No microphone was found on this device. Please type your question below.';
  }
  if (code === 'network') {
    return lang === 'hi'
      ? 'वॉइस पहचान के लिए इंटरनेट कनेक्शन की समस्या है। कृपया नीचे टाइप करें।'
      : 'Voice recognition had a network hiccup. Please try again or type your question below.';
  }
  return lang === 'hi'
    ? 'वॉइस इनपुट अभी काम नहीं कर सका। कृपया फिर प्रयास करें या नीचे टाइप करें।'
    : 'Voice input could not listen right now. Please try again or type your question below.';
}

export function startVoiceCapture(
  lang: SupportedLanguage,
  onTranscript: (text: string) => void,
  onError: (msg: string) => void,
  onEnd?: () => void,
  onInterim?: (text: string) => void,
): (() => void) | null {
  const support = getSpeechRecognitionSupport(lang);
  if (!support.supported) {
    onError(support.reason || formatRecognitionError('unsupported', lang));
    return null;
  }
  const win = window as unknown as {
    SpeechRecognition?: SpeechCtor;
    webkitSpeechRecognition?: SpeechCtor;
  };
  const Ctor = (win.SpeechRecognition || win.webkitSpeechRecognition)!;
  try {
    const rec = new Ctor();
    rec.lang = support.speechLocale;
    rec.continuous = false;
    rec.interimResults = Boolean(onInterim);
    rec.maxAlternatives = 1;

    let deliveredFinal = false;

    rec.onresult = (event) => {
      let interimText = '';
      let finalText = '';
      for (let i = event.resultIndex ?? 0; i < event.results.length; i++) {
        const res = event.results[i];
        const piece = res?.[0]?.transcript || '';
        if (res?.isFinal || !onInterim) {
          finalText += piece;
        } else {
          interimText += piece;
        }
      }
      if (interimText && onInterim) {
        onInterim(interimText.trim());
      }
      if (finalText.trim() && !deliveredFinal) {
        deliveredFinal = true;
        onTranscript(finalText.trim());
      }
    };

    rec.onerror = (event) => {
      if (event.error === 'aborted') return;
      onError(formatRecognitionError(event.error, lang));
    };

    rec.onend = () => {
      onEnd?.();
    };

    rec.start();
    return () => {
      try {
        rec.stop();
      } catch {
        // Ignore already-stopped recognition errors
      }
    };
  } catch {
    onError(formatRecognitionError('not-allowed', lang));
    return null;
  }
}

export function parseVoiceCommandIntent(text: string): ParsedVoiceCommand {
  const normalized = text.toLowerCase().trim();
  if (normalized.includes('show my plants') || normalized.includes('मेरे पौधे')) {
    return { intent: 'show_plants', rawText: text };
  }
  if (normalized.includes('planner') || normalized.includes('देखभाल करनी')) {
    return { intent: 'show_planner', rawText: text };
  }
  if (normalized.includes('identify') || normalized.includes('पहचान')) {
    return { intent: 'identify_plant', rawText: text };
  }
  return { intent: 'ask_assistant', rawText: text };
}

const EXPLAIN_SESSION_KEY = 'plantify_explain_cache_v1';
const explainMemCache = new Map<string, SimpleExplanationResult>();

function makeExplainCacheKey(topic: string, context: string | undefined, language: SupportedLanguage): string {
  const snippet = (context || '').trim().toLowerCase().slice(0, 60);
  return `${language}:${topic.trim().toLowerCase()}:${snippet}`;
}

export async function fetchSimplePlantExplanation(params: {
  topic: string;
  context?: string;
  language: SupportedLanguage;
  onSlowNotice?: () => void;
}): Promise<SimpleExplanationResult> {
  const key = makeExplainCacheKey(params.topic, params.context, params.language);
  const mem = explainMemCache.get(key);
  if (mem) {
    return { ...mem, cached: true };
  }

  if (typeof window !== 'undefined' && window.sessionStorage) {
    try {
      const raw = window.sessionStorage.getItem(EXPLAIN_SESSION_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as Record<string, SimpleExplanationResult>;
        if (parsed[key]) {
          explainMemCache.set(key, parsed[key]);
          return { ...parsed[key], cached: true };
        }
      }
    } catch {
      // Ignore sessionStorage parse errors
    }
  }

  const headers = await getSupabaseAuthHeaders();
  const data = await apiFetchJson<{
    explanation?: string;
    sources?: SimpleExplanationSource[];
    model?: string;
  }>('/api/ai/explain', {
    method: 'POST',
    headers,
    timeoutMs: 25_000,
    slowThresholdMs: 3_200,
    onSlowNotice: params.onSlowNotice,
    body: JSON.stringify({
      topic: params.topic,
      context: params.context,
      language: params.language,
    }),
  });

  if (!data.explanation) {
    throw new Error('Could not generate a simple voice explanation right now.');
  }

  const result: SimpleExplanationResult = {
    explanation: data.explanation,
    sources: Array.isArray(data.sources) ? data.sources : [],
    cached: false,
    model: data.model,
  };
  explainMemCache.set(key, result);

  if (typeof window !== 'undefined' && window.sessionStorage) {
    try {
      const raw = window.sessionStorage.getItem(EXPLAIN_SESSION_KEY);
      const store = raw ? (JSON.parse(raw) as Record<string, SimpleExplanationResult>) : {};
      store[key] = result;
      const keys = Object.keys(store);
      if (keys.length > 40) {
        delete store[keys[0]];
      }
      window.sessionStorage.setItem(EXPLAIN_SESSION_KEY, JSON.stringify(store));
    } catch {
      // Ignore storage errors
    }
  }

  return result;
}
