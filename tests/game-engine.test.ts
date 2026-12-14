import { describe, expect, it } from 'vitest';
import {
  awardGameAction,
  computeCoinsBalance,
  computeTotalXpFromState,
  INITIAL_GAME_PROGRESS_STATE,
  revertGameAction,
  XP_BY_ACTION,
} from '../src/lib/gameEngine.ts';

describe('Positive-Only Gamification Integrity', () => {
  it('Undo reverses XP, coins, and daily goal stamp granted by a completion', () => {
    const today = '2026-05-10';
    const now = new Date(2026, 4, 10, 9, 0, 0);

    const { nextState, receipt } = awardGameAction(INITIAL_GAME_PROGRESS_STATE, {
      actionType: 'watering',
      plantId: 'plant-monstera',
      scheduledDate: today,
      scheduledTimeHHMM: '08:00',
      todayYYYYMMDD: today,
      now,
      completesDailyGoal: true,
    });

    expect(receipt.eligible).toBe(true);
    expect(receipt.xpAwarded).toBe(XP_BY_ACTION.watering);
    expect(computeTotalXpFromState(nextState)).toBe(XP_BY_ACTION.watering);
    expect(computeCoinsBalance(nextState)).toBe(receipt.coinsAwarded);
    expect(nextState.goalMetDates).toContain(today);

    const reverted = revertGameAction(nextState, receipt);
    expect(computeTotalXpFromState(reverted)).toBe(0);
    expect(computeCoinsBalance(reverted)).toBe(0);
    expect(reverted.goalMetDates).not.toContain(today);
    expect(reverted.events).toHaveLength(0);
  });

  it('future-dated tasks give no XP or coins', () => {
    const today = '2026-05-10';
    const tomorrow = '2026-05-11';
    const now = new Date(2026, 4, 10, 10, 0, 0);

    const { nextState, receipt } = awardGameAction(INITIAL_GAME_PROGRESS_STATE, {
      actionType: 'fertilizing',
      plantId: 'plant-tulsi',
      scheduledDate: tomorrow,
      scheduledTimeHHMM: '08:00',
      todayYYYYMMDD: today,
      now,
      completesDailyGoal: true,
    });

    expect(receipt.eligible).toBe(false);
    expect(receipt.reason).toBe('too_early');
    expect(receipt.xpAwarded).toBe(0);
    expect(receipt.coinsAwarded).toBe(0);
    expect(computeTotalXpFromState(nextState)).toBe(0);
    expect(computeCoinsBalance(nextState)).toBe(0);
    expect(nextState.goalMetDates).toHaveLength(0);
    expect(nextState).toBe(INITIAL_GAME_PROGRESS_STATE);
  });
});
