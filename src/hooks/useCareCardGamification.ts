import { useCallback, useEffect, useState } from 'react';
import {
  applyWaterStamp,
  INITIAL_CARE_CARD_STATE,
  revertWaterStamp,
  type CareCardState,
  type StampAwardReceipt,
} from '../lib/careGamification';

const CARE_CARD_KEY_PREFIX = 'plantify_care_card_v1_';

function readCareCardState(storageKey: string): CareCardState {
  if (typeof window === 'undefined') return INITIAL_CARE_CARD_STATE;
  try {
    const raw = window.localStorage.getItem(storageKey);
    if (!raw) return INITIAL_CARE_CARD_STATE;
    const parsed = JSON.parse(raw) as Partial<CareCardState>;
    return {
      stamps: Number.isFinite(parsed.stamps) ? Math.max(0, Math.min(11, Number(parsed.stamps))) : 0,
      completedCards: Number.isFinite(parsed.completedCards) ? Math.max(0, Number(parsed.completedCards)) : 0,
      coins: Number.isFinite(parsed.coins) ? Math.max(0, Number(parsed.coins)) : 0,
      lastStampedAt: typeof parsed.lastStampedAt === 'string' ? parsed.lastStampedAt : null,
    };
  } catch {
    return INITIAL_CARE_CARD_STATE;
  }
}

export function useCareCardGamification(userId?: string | null) {
  const storageKey = `${CARE_CARD_KEY_PREFIX}${userId || 'guest'}`;
  const [careCard, setCareCard] = useState<CareCardState>(() => readCareCardState(storageKey));

  useEffect(() => {
    setCareCard(readCareCardState(storageKey));
  }, [storageKey]);

  const persist = useCallback(
    (next: CareCardState) => {
      setCareCard(next);
      if (typeof window !== 'undefined') {
        try {
          window.localStorage.setItem(storageKey, JSON.stringify(next));
        } catch {
          // Ignore quota errors
        }
      }
    },
    [storageKey],
  );

  const awardWaterStamp = useCallback((): StampAwardReceipt => {
    let capturedReceipt: StampAwardReceipt = {
      previousState: careCard,
      coinsAwarded: 10,
      completedCardNow: false,
    };
    const { nextState, receipt } = applyWaterStamp(careCard);
    capturedReceipt = receipt;
    persist(nextState);
    return capturedReceipt;
  }, [careCard, persist]);

  const undoStampReceipt = useCallback(
    (receipt?: StampAwardReceipt | null) => {
      if (!receipt) return;
      const reverted = revertWaterStamp(careCard, receipt);
      persist(reverted);
    },
    [careCard, persist],
  );

  return {
    careCard,
    awardWaterStamp,
    undoStampReceipt,
  };
}
