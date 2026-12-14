import { useEffect, useState } from 'react';
import { isLocalTimeQuietHours } from './offlineSync';
import type { UserSchedule } from '../types';

export type SoundCueId =
  | 'tap'
  | 'water'
  | 'taskDone'
  | 'coin'
  | 'stamp'
  | 'cardFlip'
  | 'toast'
  | 'undo'
  | 'scanShutter'
  | 'scanSuccess'
  | 'error'
  | 'notification'
  | 'levelUp'
  | 'victory';

export type SoundPackId = 'botanical' | 'marimba' | 'windchime';

export interface SoundPreferences {
  muted: boolean;
  volume: number; // 0..1 (default low: 0.25)
  pack?: SoundPackId;
}

export const SOUND_CUE_IDS: readonly SoundCueId[] = [
  'tap',
  'water',
  'taskDone',
  'coin',
  'stamp',
  'cardFlip',
  'toast',
  'undo',
  'scanShutter',
  'scanSuccess',
  'error',
  'notification',
  'levelUp',
  'victory',
] as const;

const STORAGE_KEY = 'plantify_sound_prefs_v1';
const DEFAULT_VOLUME = 0.25;
export const MAX_CONCURRENT_SOUNDS = 3;
export const SEQUENCE_GAP_MS = 120;

const VIBRATION_PATTERNS: Record<SoundCueId, number | number[]> = {
  tap: 10,
  water: [16, 40, 14, 35, 14],
  taskDone: [18, 45, 22],
  coin: [12, 30, 12],
  stamp: [28, 30, 12],
  cardFlip: 14,
  toast: 12,
  undo: [14, 24, 10],
  scanShutter: 18,
  scanSuccess: [14, 30, 14, 30, 24],
  error: [24, 50, 24],
  notification: [18, 55, 18],
  levelUp: [15, 28, 15, 28, 28],
  victory: [20, 40, 20, 40, 24, 50, 45],
};

const CUE_DURATION_MS: Record<SoundCueId, number> = {
  tap: 60,
  water: 380,
  taskDone: 310,
  coin: 250,
  stamp: 200,
  cardFlip: 210,
  toast: 170,
  undo: 190,
  scanShutter: 110,
  scanSuccess: 470,
  error: 320,
  notification: 540,
  levelUp: 680,
  victory: 1250,
};

interface ActiveVoiceEntry {
  cue: SoundCueId;
  endMs: number;
  master?: GainNode;
}

let sharedAudioCtx: AudioContext | null = null;
let noiseBufferCache: AudioBuffer | null = null;
let gestureListenerAttached = false;
let userGestureUnlocked = false;
let currentSchedule: UserSchedule | null = null;
let activeSoundPack: SoundPackId = 'botanical';
const activeVoices: ActiveVoiceEntry[] = [];
const pendingSequenceTimers = new Set<ReturnType<typeof setTimeout>>();
const listeners = new Set<() => void>();

export function setSoundPack(pack: SoundPackId): void {
  activeSoundPack = pack;
}

export function getSoundPack(): SoundPackId {
  return activeSoundPack;
}

export function hasUserUnlockedSound(): boolean {
  return userGestureUnlocked;
}

function clampVolume(value: number): number {
  if (!Number.isFinite(value)) return DEFAULT_VOLUME;
  return Math.max(0, Math.min(1, Math.round(value * 100) / 100));
}

function readStoredPrefs(): SoundPreferences {
  if (typeof window === 'undefined') {
    return { muted: false, volume: DEFAULT_VOLUME };
  }
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return { muted: false, volume: DEFAULT_VOLUME };
    const parsed = JSON.parse(raw) as Partial<SoundPreferences>;
    return {
      muted: Boolean(parsed.muted),
      volume: typeof parsed.volume === 'number' ? clampVolume(parsed.volume) : DEFAULT_VOLUME,
    };
  } catch {
    return { muted: false, volume: DEFAULT_VOLUME };
  }
}

let cachedPrefs: SoundPreferences = readStoredPrefs();

function writeStoredPrefs(next: SoundPreferences): void {
  cachedPrefs = next;
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    } catch {
      // Ignore storage quota errors
    }
  }
  listeners.forEach((fn) => fn());
}

export function getSoundPreferences(): SoundPreferences {
  return cachedPrefs;
}

export function setSoundMuted(muted: boolean): void {
  if (cachedPrefs.muted === muted) return;
  writeStoredPrefs({ ...cachedPrefs, muted });
}

export function toggleSoundMuted(): boolean {
  const nextMuted = !cachedPrefs.muted;
  writeStoredPrefs({ ...cachedPrefs, muted: nextMuted });
  return nextMuted;
}

export function setSoundVolume(volume: number): void {
  const clamped = clampVolume(volume);
  if (cachedPrefs.volume === clamped) return;
  writeStoredPrefs({ ...cachedPrefs, volume: clamped });
}

export function subscribeSoundPreferences(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useSoundPreferences(): {
  muted: boolean;
  volume: number;
  isQuietHoursNow: boolean;
  setMuted: (muted: boolean) => void;
  toggleMuted: () => boolean;
  setVolume: (volume: number) => void;
} {
  const [prefs, setPrefs] = useState<SoundPreferences>(() => getSoundPreferences());

  useEffect(() => {
    setPrefs(getSoundPreferences());
    const unsub = subscribeSoundPreferences(() => {
      setPrefs(getSoundPreferences());
    });
    const onStorage = (e: StorageEvent) => {
      if (e.key === STORAGE_KEY) {
        cachedPrefs = readStoredPrefs();
        setPrefs(cachedPrefs);
      }
    };
    window.addEventListener('storage', onStorage);
    return () => {
      unsub();
      window.removeEventListener('storage', onStorage);
    };
  }, []);

  return {
    muted: prefs.muted,
    volume: prefs.volume,
    isQuietHoursNow: isCurrentlyQuietHours(),
    setMuted: setSoundMuted,
    toggleMuted: toggleSoundMuted,
    setVolume: setSoundVolume,
  };
}

export function setSoundQuietHoursSchedule(schedule: UserSchedule | null | undefined): void {
  currentSchedule = schedule ?? null;
}

function getLocalHHMM(now = new Date(), timezone?: string): string {
  try {
    const parts = new Intl.DateTimeFormat('en-GB', {
      timeZone: timezone || undefined,
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).formatToParts(now);
    const hourRaw = parts.find((p) => p.type === 'hour')?.value || '00';
    const hour = hourRaw === '24' ? '00' : hourRaw;
    const minute = parts.find((p) => p.type === 'minute')?.value || '00';
    return `${hour}:${minute}`;
  } catch {
    const hh = String(now.getHours()).padStart(2, '0');
    const mm = String(now.getMinutes()).padStart(2, '0');
    return `${hh}:${mm}`;
  }
}

export function isCurrentlyQuietHours(now = new Date()): boolean {
  if (!currentSchedule?.quietHoursEnabled) return false;
  const hhmm = getLocalHHMM(now, currentSchedule.timezone);
  return isLocalTimeQuietHours(hhmm, currentSchedule);
}

function getAudioContextCtor(): (typeof AudioContext) | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as {
    AudioContext?: typeof AudioContext;
    webkitAudioContext?: typeof AudioContext;
  };
  return w.AudioContext || w.webkitAudioContext || null;
}

function getOrCreateAudioContext(): AudioContext | null {
  if (sharedAudioCtx) return sharedAudioCtx;
  const Ctor = getAudioContextCtor();
  if (!Ctor) return null;
  try {
    sharedAudioCtx = new Ctor();
    return sharedAudioCtx;
  } catch {
    return null;
  }
}

export function resumeSoundEngine(): void {
  const ctx = getOrCreateAudioContext();
  if (!ctx) return;
  if (ctx.state === 'suspended') {
    void ctx.resume().catch(() => undefined);
  }
}

const GLOBAL_TAP_SELECTOR =
  'button, [role="button"], [role="tab"], [role="switch"], [role="menuitem"], a[href], summary, [data-sound]';

export function shouldPlayGlobalTapForElement(target: EventTarget | null): boolean {
  if (!target || typeof (target as Element).closest !== 'function') return false;
  const el = (target as Element).closest(GLOBAL_TAP_SELECTOR);
  if (!el) return false;
  if (el.closest('[data-sound="none"]')) return false;
  if (el.hasAttribute('disabled') || el.getAttribute('aria-disabled') === 'true') {
    return false;
  }
  return true;
}

export function initSoundGestureListener(): void {
  if (typeof window === 'undefined' || gestureListenerAttached) return;
  gestureListenerAttached = true;

  const markUnlocked = () => {
    userGestureUnlocked = true;
    resumeSoundEngine();
  };

  const onGlobalPointerDown = (event: PointerEvent) => {
    if (event.button !== undefined && event.button !== 0 && event.pointerType === 'mouse') {
      return;
    }
    markUnlocked();
    if (shouldPlayGlobalTapForElement(event.target)) {
      play('tap');
    }
  };

  window.addEventListener('pointerdown', onGlobalPointerDown, { capture: true, passive: true });
  window.addEventListener('keydown', markUnlocked, { passive: true });
  window.addEventListener('touchstart', markUnlocked, { passive: true });
}

function getNoiseBuffer(ctx: AudioContext): AudioBuffer {
  if (noiseBufferCache && noiseBufferCache.sampleRate === ctx.sampleRate) {
    return noiseBufferCache;
  }
  const length = Math.floor(ctx.sampleRate * 0.5);
  const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < length; i++) {
    data[i] = Math.random() * 2 - 1;
  }
  noiseBufferCache = buffer;
  return buffer;
}

function pruneExpiredVoices(nowMs: number): void {
  let writeIdx = 0;
  for (let i = 0; i < activeVoices.length; i++) {
    if (activeVoices[i].endMs > nowMs) {
      activeVoices[writeIdx++] = activeVoices[i];
    }
  }
  activeVoices.length = writeIdx;
}

export function cancelPendingSounds(overrideActiveSmallVoices = false): void {
  for (const timer of pendingSequenceTimers) {
    clearTimeout(timer);
  }
  pendingSequenceTimers.clear();

  if (overrideActiveSmallVoices && activeVoices.length > 0) {
    const nowTime = sharedAudioCtx?.currentTime ?? 0;
    for (let i = activeVoices.length - 1; i >= 0; i--) {
      const voice = activeVoices[i];
      if (voice.cue !== 'victory') {
        if (voice.master && sharedAudioCtx) {
          try {
            voice.master.gain.cancelScheduledValues(nowTime);
            voice.master.gain.setValueAtTime(
              Math.max(0.0001, voice.master.gain.value || 0.0001),
              nowTime,
            );
            voice.master.gain.exponentialRampToValueAtTime(0.0001, nowTime + 0.025);
          } catch {
            // Ignore gain ramp errors on torn-down AudioContexts
          }
        }
        activeVoices.splice(i, 1);
      }
    }
  }
}

export function getActiveSoundCount(nowMs = Date.now()): number {
  pruneExpiredVoices(nowMs);
  return activeVoices.length;
}

export function getActiveSoundCues(nowMs = Date.now()): SoundCueId[] {
  pruneExpiredVoices(nowMs);
  return activeVoices.map((v) => v.cue);
}

export function getPendingSequenceCount(): number {
  return pendingSequenceTimers.size;
}

export function unlockSoundEngineForTests(unlocked = true): void {
  userGestureUnlocked = unlocked;
}

export function resetSoundEngineForTests(): void {
  cancelPendingSounds(true);
  activeVoices.length = 0;
  currentSchedule = null;
  userGestureUnlocked = false;
  cachedPrefs = readStoredPrefs();
}

function scheduleTone(
  ctx: AudioContext,
  master: GainNode,
  opts: {
    type: OscillatorType;
    startFreq: number;
    endFreq?: number;
    startOffset: number;
    duration: number;
    peakGain: number;
    attack?: number;
  },
): void {
  const t0 = ctx.currentTime + opts.startOffset;
  const attack = Math.min(opts.attack ?? 0.012, opts.duration * 0.4);
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();

  const packFreqMul =
    activeSoundPack === 'windchime' ? 1.18 : activeSoundPack === 'marimba' ? 0.92 : 1;
  osc.type =
    activeSoundPack === 'marimba' && opts.type === 'sine'
      ? 'triangle'
      : opts.type;
  osc.frequency.setValueAtTime(opts.startFreq * packFreqMul, t0);
  if (opts.endFreq && opts.endFreq !== opts.startFreq) {
    osc.frequency.exponentialRampToValueAtTime(
      Math.max(20, opts.endFreq * packFreqMul),
      t0 + opts.duration,
    );
  }

  gain.gain.setValueAtTime(0.0001, t0);
  gain.gain.linearRampToValueAtTime(opts.peakGain, t0 + attack);
  gain.gain.exponentialRampToValueAtTime(0.0001, t0 + opts.duration);

  osc.connect(gain);
  gain.connect(master);
  osc.start(t0);
  osc.stop(t0 + opts.duration + 0.02);
}

function scheduleNoise(
  ctx: AudioContext,
  master: GainNode,
  opts: {
    filterType: BiquadFilterType;
    startFreq: number;
    endFreq?: number;
    q?: number;
    startOffset: number;
    duration: number;
    peakGain: number;
    attack?: number;
  },
): void {
  const t0 = ctx.currentTime + opts.startOffset;
  const attack = Math.min(opts.attack ?? 0.01, opts.duration * 0.35);
  const source = ctx.createBufferSource();
  source.buffer = getNoiseBuffer(ctx);

  const filter = ctx.createBiquadFilter();
  filter.type = opts.filterType;
  filter.frequency.setValueAtTime(opts.startFreq, t0);
  if (opts.endFreq && opts.endFreq !== opts.startFreq) {
    filter.frequency.exponentialRampToValueAtTime(Math.max(40, opts.endFreq), t0 + opts.duration);
  }
  filter.Q.setValueAtTime(opts.q ?? 1.2, t0);

  const gain = ctx.createGain();
  gain.gain.setValueAtTime(0.0001, t0);
  gain.gain.linearRampToValueAtTime(opts.peakGain, t0 + attack);
  gain.gain.exponentialRampToValueAtTime(0.0001, t0 + opts.duration);

  source.connect(filter);
  filter.connect(gain);
  gain.connect(master);

  source.start(t0);
  source.stop(t0 + opts.duration + 0.02);
}

function synthesizeCue(ctx: AudioContext, cue: SoundCueId, volume: number): GainNode {
  const master = ctx.createGain();
  master.gain.setValueAtTime(Math.max(0.0001, volume), ctx.currentTime);
  master.connect(ctx.destination);

  switch (cue) {
    case 'tap': {
      scheduleTone(ctx, master, {
        type: 'triangle',
        startFreq: 520,
        endFreq: 260,
        startOffset: 0,
        duration: 0.045,
        peakGain: 0.35,
        attack: 0.004,
      });
      break;
    }

    case 'water': {
      // Soft water splash noise + 2 descending droplet pings
      scheduleNoise(ctx, master, {
        filterType: 'bandpass',
        startFreq: 1450,
        endFreq: 680,
        q: 1.4,
        startOffset: 0,
        duration: 0.24,
        peakGain: 0.35,
        attack: 0.02,
      });
      scheduleTone(ctx, master, {
        type: 'sine',
        startFreq: 960,
        endFreq: 540,
        startOffset: 0.09,
        duration: 0.13,
        peakGain: 0.45,
        attack: 0.006,
      });
      scheduleTone(ctx, master, {
        type: 'sine',
        startFreq: 760,
        endFreq: 430,
        startOffset: 0.21,
        duration: 0.15,
        peakGain: 0.42,
        attack: 0.006,
      });
      break;
    }

    case 'taskDone': {
      // Two-note rising chime (E5 -> A5)
      scheduleTone(ctx, master, {
        type: 'sine',
        startFreq: 659.25,
        startOffset: 0,
        duration: 0.15,
        peakGain: 0.45,
      });
      scheduleTone(ctx, master, {
        type: 'sine',
        startFreq: 880,
        startOffset: 0.11,
        duration: 0.22,
        peakGain: 0.48,
      });
      break;
    }

    case 'coin': {
      // Two quick high pings (B5 -> E6)
      scheduleTone(ctx, master, {
        type: 'sine',
        startFreq: 987.77,
        startOffset: 0,
        duration: 0.09,
        peakGain: 0.42,
        attack: 0.005,
      });
      scheduleTone(ctx, master, {
        type: 'sine',
        startFreq: 1318.51,
        startOffset: 0.075,
        duration: 0.18,
        peakGain: 0.45,
        attack: 0.005,
      });
      break;
    }

    case 'stamp': {
      // Low ink thump + paper rustle
      scheduleTone(ctx, master, {
        type: 'sine',
        startFreq: 130,
        endFreq: 48,
        startOffset: 0,
        duration: 0.13,
        peakGain: 0.72,
        attack: 0.004,
      });
      scheduleNoise(ctx, master, {
        filterType: 'bandpass',
        startFreq: 2100,
        endFreq: 1100,
        q: 1.8,
        startOffset: 0.03,
        duration: 0.15,
        peakGain: 0.28,
        attack: 0.015,
      });
      break;
    }

    case 'cardFlip': {
      // Short papery whoosh
      scheduleNoise(ctx, master, {
        filterType: 'bandpass',
        startFreq: 550,
        endFreq: 1950,
        q: 1.6,
        startOffset: 0,
        duration: 0.095,
        peakGain: 0.3,
        attack: 0.015,
      });
      scheduleNoise(ctx, master, {
        filterType: 'bandpass',
        startFreq: 1750,
        endFreq: 640,
        q: 1.5,
        startOffset: 0.075,
        duration: 0.11,
        peakGain: 0.24,
        attack: 0.01,
      });
      break;
    }

    case 'toast': {
      // Soft rising blip
      scheduleTone(ctx, master, {
        type: 'sine',
        startFreq: 523.25,
        endFreq: 659.25,
        startOffset: 0,
        duration: 0.14,
        peakGain: 0.34,
      });
      break;
    }

    case 'undo': {
      // Soft descending blip
      scheduleTone(ctx, master, {
        type: 'sine',
        startFreq: 622.25,
        endFreq: 440,
        startOffset: 0,
        duration: 0.16,
        peakGain: 0.35,
      });
      break;
    }

    case 'scanShutter': {
      // Crisp two-stage camera shutter click
      scheduleNoise(ctx, master, {
        filterType: 'highpass',
        startFreq: 1900,
        startOffset: 0,
        duration: 0.035,
        peakGain: 0.48,
        attack: 0.002,
      });
      scheduleTone(ctx, master, {
        type: 'triangle',
        startFreq: 320,
        endFreq: 140,
        startOffset: 0.035,
        duration: 0.055,
        peakGain: 0.35,
        attack: 0.003,
      });
      break;
    }

    case 'scanSuccess': {
      // Botanical sparkle arpeggio
      const notes = [523.25, 659.25, 783.99, 1046.5];
      notes.forEach((freq, idx) => {
        scheduleTone(ctx, master, {
          type: 'sine',
          startFreq: freq,
          startOffset: idx * 0.07,
          duration: 0.24,
          peakGain: 0.36,
          attack: 0.008,
        });
      });
      break;
    }

    case 'error': {
      // Low gentle two-tone, never harsh
      scheduleTone(ctx, master, {
        type: 'triangle',
        startFreq: 246.94,
        startOffset: 0,
        duration: 0.13,
        peakGain: 0.36,
        attack: 0.01,
      });
      scheduleTone(ctx, master, {
        type: 'triangle',
        startFreq: 196,
        startOffset: 0.13,
        duration: 0.18,
        peakGain: 0.34,
        attack: 0.01,
      });
      break;
    }

    case 'notification': {
      // Soft bell (fundamental + gentle harmonic overtone)
      scheduleTone(ctx, master, {
        type: 'sine',
        startFreq: 783.99,
        startOffset: 0,
        duration: 0.45,
        peakGain: 0.42,
        attack: 0.008,
      });
      scheduleTone(ctx, master, {
        type: 'sine',
        startFreq: 1567.98,
        startOffset: 0.01,
        duration: 0.28,
        peakGain: 0.16,
        attack: 0.008,
      });
      break;
    }

    case 'levelUp': {
      // Rising 5-note celebration (C5 D5 E5 G5 C6)
      const notes = [523.25, 587.33, 659.25, 783.99, 1046.5];
      notes.forEach((freq, idx) => {
        scheduleTone(ctx, master, {
          type: idx === notes.length - 1 ? 'triangle' : 'sine',
          startFreq: freq,
          startOffset: idx * 0.095,
          duration: idx === notes.length - 1 ? 0.3 : 0.16,
          peakGain: 0.42,
          attack: 0.008,
        });
      });
      break;
    }

    case 'victory': {
      // Major arpeggio fanfare (~1.2s) when all of today's tasks are done
      const arpeggio: Array<{ freq: number; offset: number; dur: number; gain: number }> = [
        { freq: 523.25, offset: 0.0, dur: 0.22, gain: 0.38 }, // C5
        { freq: 659.25, offset: 0.11, dur: 0.22, gain: 0.4 }, // E5
        { freq: 783.99, offset: 0.22, dur: 0.24, gain: 0.42 }, // G5
        { freq: 1046.5, offset: 0.34, dur: 0.32, gain: 0.44 }, // C6
        { freq: 783.99, offset: 0.52, dur: 0.2, gain: 0.35 }, // G5
        // Final warm major triad sustain (~0.65s..1.2s)
        { freq: 523.25, offset: 0.64, dur: 0.56, gain: 0.28 }, // C5
        { freq: 659.25, offset: 0.66, dur: 0.54, gain: 0.28 }, // E5
        { freq: 783.99, offset: 0.68, dur: 0.52, gain: 0.3 }, // G5
        { freq: 1046.5, offset: 0.7, dur: 0.5, gain: 0.36 }, // C6
      ];
      for (const n of arpeggio) {
        scheduleTone(ctx, master, {
          type: 'sine',
          startFreq: n.freq,
          startOffset: n.offset,
          duration: n.dur,
          peakGain: n.gain,
          attack: 0.015,
        });
      }
      break;
    }
  }
  return master;
}

function triggerHaptic(cue: SoundCueId): void {
  if (typeof navigator === 'undefined' || typeof navigator.vibrate !== 'function') return;
  if (typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
    return;
  }
  try {
    navigator.vibrate(VIBRATION_PATTERNS[cue]);
  } catch {
    // Ignore vibration errors on unsupported browsers
  }
}

export interface PlaySoundOptions {
  /** Optional clock override for deterministic tests. */
  now?: Date;
}

export interface PlaySequenceOptions {
  /** Gap between sequential cues in ms (defaults to 120ms). */
  stepMs?: number;
  /** Optional clock override for deterministic tests. */
  now?: Date;
}

/**
 * Primary sound helper — synthesizes and plays a botanical UI sound cue via Web Audio API.
 * Strictly respects mute, volume, quiet hours, hidden tabs, user-gesture unlock, and polyphony cap.
 * Victory overrides active/queued small sounds; Undo and Error cancel any queued small sounds.
 */
export function play(name: SoundCueId, options: PlaySoundOptions = {}): boolean {
  const prefs = cachedPrefs;
  if (prefs.muted || prefs.volume <= 0.001) return false;
  if (typeof document !== 'undefined' && document.hidden) return false;

  // Never play on page load in a real browser before the first user interaction.
  if (
    typeof window !== 'undefined' &&
    typeof document !== 'undefined' &&
    !userGestureUnlocked &&
    !options.now
  ) {
    return false;
  }

  if (isCurrentlyQuietHours(options.now)) return false;

  if (name === 'victory') {
    cancelPendingSounds(true);
  } else if (name === 'undo' || name === 'error') {
    cancelPendingSounds(false);
  }

  const nowMs = options.now ? options.now.getTime() : Date.now();
  pruneExpiredVoices(nowMs);
  if (activeVoices.length >= MAX_CONCURRENT_SOUNDS) {
    return false;
  }

  const endMs = nowMs + CUE_DURATION_MS[name];
  let master: GainNode | undefined;

  triggerHaptic(name);

  const ctx = getOrCreateAudioContext();
  if (ctx) {
    try {
      if (ctx.state === 'suspended') {
        void ctx.resume().catch(() => undefined);
      }
      master = synthesizeCue(ctx, name, prefs.volume);
    } catch {
      // Never break UI interactions due to Web Audio errors
    }
  }

  activeVoices.push({ cue: name, endMs, master });
  activeVoices.sort((a, b) => a.endMs - b.endMs);
  return true;
}

/**
 * Plays up to 3 cues in a tight staggered sequence (~120ms apart).
 * If 'victory' is included, it overrides all small sounds and plays alone.
 */
export function playSequence(
  names: SoundCueId[],
  options: PlaySequenceOptions = {},
): SoundCueId[] {
  if (names.length === 0) return [];

  if (names.includes('victory')) {
    play('victory', options.now ? { now: options.now } : {});
    return ['victory'];
  }

  const capped = names.slice(0, MAX_CONCURRENT_SOUNDS);
  const stepMs = Math.max(0, options.stepMs ?? SEQUENCE_GAP_MS);

  cancelPendingSounds(false);

  capped.forEach((cue, index) => {
    if (index === 0) {
      play(cue, options.now ? { now: options.now } : {});
      return;
    }
    const scheduledNow = options.now
      ? new Date(options.now.getTime() + index * stepMs)
      : undefined;
    const timer = setTimeout(() => {
      pendingSequenceTimers.delete(timer);
      play(cue, scheduledNow ? { now: scheduledNow } : {});
    }, index * stepMs);
    pendingSequenceTimers.add(timer);
  });

  return capped;
}

/** Backwards-compatible alias for play(). */
export const playSound = play;

