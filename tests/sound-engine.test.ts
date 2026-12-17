import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  MAX_CONCURRENT_SOUNDS,
  SEQUENCE_GAP_MS,
  SOUND_CUE_IDS,
  getActiveSoundCount,
  getActiveSoundCues,
  getPendingSequenceCount,
  getSoundPreferences,
  play,
  playSequence,
  resetSoundEngineForTests,
  setSoundMuted,
  setSoundQuietHoursSchedule,
  setSoundVolume,
  shouldPlayGlobalTapForElement,
  type SoundCueId,
} from '../src/lib/sound';
import type { UserSchedule } from '../src/types';

function readProjectFile(relPath: string): string {
  return fs.readFileSync(path.resolve(process.cwd(), relPath), 'utf8');
}

describe('Web Audio Sound Engine & Real Action Wiring', () => {
  beforeEach(() => {
    resetSoundEngineForTests();
    setSoundMuted(false);
    setSoundVolume(0.25);
  });

  afterEach(() => {
    resetSoundEngineForTests();
    setSoundMuted(false);
    setSoundVolume(0.25);
  });

  it('exposes all 14 synthesized botanical sound cues', () => {
    const expectedIds: SoundCueId[] = [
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
    ];
    expect(SOUND_CUE_IDS).toHaveLength(14);
    for (const id of expectedIds) {
      expect(SOUND_CUE_IDS).toContain(id);
    }
  });

  it('respects mute toggle, low default volume, and enforces max 3 concurrent sounds', () => {
    expect(getSoundPreferences().volume).toBeCloseTo(0.25, 2);
    expect(MAX_CONCURRENT_SOUNDS).toBe(3);
    expect(SEQUENCE_GAP_MS).toBe(120);

    const fixedNow = new Date('2026-12-14T10:00:00.000Z');
    expect(play('water', { now: fixedNow })).toBe(true);
    expect(play('stamp', { now: fixedNow })).toBe(true);
    expect(play('coin', { now: fixedNow })).toBe(true);
    expect(getActiveSoundCount(fixedNow.getTime())).toBe(3);
    // 4th simultaneous sound must be blocked by polyphony cap
    expect(play('tap', { now: fixedNow })).toBe(false);

    // Muted state blocks all cues
    setSoundMuted(true);
    const later = new Date(fixedNow.getTime() + 5_000);
    expect(play('water', { now: later })).toBe(false);
  });

  it('strictly auto-mutes during quiet hours with no preview bypass', () => {
    const quietSchedule: UserSchedule = {
      ownerId: 'u-sound-1',
      timezone: 'UTC',
      reminderMethod: 'in_app',
      unavailableDays: [],
      quietHoursEnabled: true,
      quietHoursStart: '22:00',
      quietHoursEnd: '07:00',
      weekday: {
        wakeUpTime: '07:00',
        sleepTime: '22:00',
        workStartTime: '09:00',
        workEndTime: '17:00',
        lunchStartTime: '13:00',
        lunchEndTime: '14:00',
        preferredCareStart: '07:30',
        preferredCareEnd: '08:30',
        freePeriods: [],
        busyPeriods: [],
      },
      weekend: {
        wakeUpTime: '08:00',
        sleepTime: '23:00',
        workStartTime: '',
        workEndTime: '',
        lunchStartTime: '13:00',
        lunchEndTime: '14:00',
        preferredCareStart: '08:30',
        preferredCareEnd: '10:00',
        freePeriods: [],
        busyPeriods: [],
      },
    };
    setSoundQuietHoursSchedule(quietSchedule);

    const midnightUtc = new Date('2026-12-14T23:30:00.000Z');
    const morningUtc = new Date('2026-12-14T09:00:00.000Z');

    expect(play('notification', { now: midnightUtc })).toBe(false);
    expect(play('water', { now: midnightUtc })).toBe(false);
    expect(play('victory', { now: morningUtc })).toBe(true);
  });

  it('staggers up to 3 cues in playSequence (~120ms apart), lets victory override small sounds, and cancels queued sounds on undo', () => {
    const fixedNow = new Date('2026-12-14T10:00:00.000Z');

    const queued = playSequence(['water', 'coin', 'stamp', 'tap'], { now: fixedNow });
    expect(queued).toEqual(['water', 'coin', 'stamp']);
    expect(getActiveSoundCues(fixedNow.getTime())).toEqual(['water']);
    expect(getPendingSequenceCount()).toBe(2);

    // Victory overrides active small sounds and cancels pending sequence timers
    expect(play('victory', { now: fixedNow })).toBe(true);
    expect(getPendingSequenceCount()).toBe(0);
    expect(getActiveSoundCues(fixedNow.getTime())).toEqual(['victory']);

    // playSequence containing victory collapses directly to ['victory']
    resetSoundEngineForTests();
    const overrideSeq = playSequence(['water', 'victory', 'coin'], { now: fixedNow });
    expect(overrideSeq).toEqual(['victory']);
    expect(getPendingSequenceCount()).toBe(0);
    expect(getActiveSoundCues(fixedNow.getTime())).toEqual(['victory']);

    // Undo clears any queued small sounds so only undo plays
    resetSoundEngineForTests();
    playSequence(['taskDone', 'coin', 'stamp'], { now: fixedNow });
    expect(getPendingSequenceCount()).toBe(2);
    expect(play('undo', { now: fixedNow })).toBe(true);
    expect(getPendingSequenceCount()).toBe(0);
  });

  it('respects data-sound="none" and disabled attributes in global pointerdown tap filter', () => {
    const makeMockElement = (opts: {
      interactive?: boolean;
      optOut?: boolean;
      disabled?: boolean;
      ariaDisabled?: boolean;
    }): EventTarget => {
      const el = {
        closest(selector: string) {
          if (selector === '[data-sound="none"]') {
            return opts.optOut ? el : null;
          }
          return opts.interactive ? el : null;
        },
        hasAttribute(name: string) {
          return name === 'disabled' && Boolean(opts.disabled);
        },
        getAttribute(name: string) {
          if (name === 'aria-disabled') return opts.ariaDisabled ? 'true' : null;
          return null;
        },
      };
      return el as unknown as EventTarget;
    };

    expect(shouldPlayGlobalTapForElement(makeMockElement({ interactive: true }))).toBe(true);
    expect(shouldPlayGlobalTapForElement(makeMockElement({ interactive: false }))).toBe(false);
    expect(shouldPlayGlobalTapForElement(makeMockElement({ interactive: true, optOut: true }))).toBe(false);
    expect(shouldPlayGlobalTapForElement(makeMockElement({ interactive: true, disabled: true }))).toBe(false);
    expect(shouldPlayGlobalTapForElement(makeMockElement({ interactive: true, ariaDisabled: true }))).toBe(false);
  });

  it('removes the Settings preview list and wires sounds strictly to real action handlers', () => {
    const settingsSource = readProjectFile('src/components/SettingsSecurityView.tsx');
    expect(settingsSource).not.toContain('settings-sound-preview-list');
    expect(settingsSource).not.toContain('Preview sounds');
    expect(settingsSource).toContain('data-testid="settings-sound-mute-toggle"');
    expect(settingsSource).toContain('id="settings-sound-volume"');

    const appSource = readProjectFile('src/App.tsx');
    expect(appSource).toContain('data-testid="mobile-bottom-nav"');
    expect(appSource).toContain('grid-cols-4');
    expect(appSource).not.toContain('data-testid="header-sound-mute-toggle"');
    expect(appSource).toContain('initSoundGestureListener()');
    expect(appSource).toContain('setSoundQuietHoursSchedule(data.schedule)');
    expect(appSource).toContain("play('victory')");
    expect(appSource).toContain("play('undo')");
    expect(appSource).toContain("playSequence(['water', 'coin', 'stamp'])");
    expect(appSource).toContain("playSequence(['taskDone', 'coin', 'stamp'])");
    expect(appSource).toContain("play('notification')");
    expect(appSource).toContain("play('toast')");
    expect(appSource).toContain("play('error')");
    expect(appSource).toContain("play('levelUp')");

    const toastSource = readProjectFile('src/components/WaterUndoToast.tsx');
    expect(toastSource).toContain('data-sound="none"');

    const stampCardSource = readProjectFile('src/components/PostageStampPlantCard.tsx');
    expect(stampCardSource).toContain("play('cardFlip')");

    const identifySource = readProjectFile('src/components/IdentifyPlantView.tsx');
    expect(identifySource).toContain("play('scanShutter')");
    expect(identifySource).toContain("play('scanSuccess')");
    expect(identifySource).toContain("play('error')");

    const dashSource = readProjectFile('src/components/DashboardView.tsx');
    expect(dashSource).not.toContain('LiveWeatherRadarWidget');
    expect(dashSource).toContain('data-testid="plants-tab-segmented"');
  });
});
