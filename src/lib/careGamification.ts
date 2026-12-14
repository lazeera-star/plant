import type { SupportedLanguage } from '../types.ts';

export const CARE_CARD_SIZE = 12;
export const WATER_REWARD_COINS = 10;
export const CARE_CARD_BONUS_COINS = 25;

export interface CareCardState {
  stamps: number; // 0..11 in current card
  completedCards: number;
  coins: number;
  lastStampedAt: string | null;
}

export interface StampAwardReceipt {
  previousState: CareCardState;
  coinsAwarded: number;
  completedCardNow: boolean;
}

export const INITIAL_CARE_CARD_STATE: CareCardState = {
  stamps: 0,
  completedCards: 0,
  coins: 0,
  lastStampedAt: null,
};

export function applyWaterStamp(state: CareCardState): {
  nextState: CareCardState;
  receipt: StampAwardReceipt;
} {
  const safeStamps = Math.max(0, Math.min(CARE_CARD_SIZE - 1, Math.floor(state.stamps || 0)));
  const rawNext = safeStamps + 1;
  const completedCardNow = rawNext >= CARE_CARD_SIZE;
  const coinsAwarded = WATER_REWARD_COINS + (completedCardNow ? CARE_CARD_BONUS_COINS : 0);

  const nextState: CareCardState = {
    stamps: completedCardNow ? 0 : rawNext,
    completedCards: (state.completedCards || 0) + (completedCardNow ? 1 : 0),
    coins: Math.max(0, (state.coins || 0) + coinsAwarded),
    lastStampedAt: new Date().toISOString(),
  };

  return {
    nextState,
    receipt: {
      previousState: { ...state },
      coinsAwarded,
      completedCardNow,
    },
  };
}

export function revertWaterStamp(
  _currentState: CareCardState,
  receipt?: StampAwardReceipt | null,
): CareCardState {
  if (!receipt) return _currentState;
  return { ...receipt.previousState };
}

export type RoomFilterId =
  | 'all'
  | 'balcony'
  | 'bathroom'
  | 'bedroom'
  | 'hallway'
  | 'kitchen'
  | 'living_room';

export interface RoomFilterOption {
  id: RoomFilterId;
  labelEn: string;
  labelHi: string;
  defaultLocation: string;
}

export const ROOM_FILTER_OPTIONS: RoomFilterOption[] = [
  { id: 'all', labelEn: 'All rooms', labelHi: 'सभी कमरे', defaultLocation: 'Living Room Window' },
  { id: 'balcony', labelEn: 'Balcony', labelHi: 'बालकनी', defaultLocation: 'Balcony' },
  { id: 'bathroom', labelEn: 'Bathroom', labelHi: 'बाथरूम', defaultLocation: 'Bathroom (Bright)' },
  { id: 'bedroom', labelEn: 'Bedroom', labelHi: 'बेडरूम', defaultLocation: 'Bedroom' },
  { id: 'hallway', labelEn: 'Hallway', labelHi: 'हॉलवे', defaultLocation: 'Hallway / Low-Light Corner' },
  { id: 'kitchen', labelEn: 'Kitchen', labelHi: 'रसोई', defaultLocation: 'Kitchen Sill' },
  { id: 'living_room', labelEn: 'Living room', labelHi: 'लिविंग रूम', defaultLocation: 'Living Room Window' },
];

export function matchesRoomFilter(confirmedLocation: string | undefined, roomId: RoomFilterId): boolean {
  if (roomId === 'all') return true;
  const loc = (confirmedLocation || '').toLowerCase();
  switch (roomId) {
    case 'balcony':
      return loc.includes('balcony') || loc.includes('terrace') || loc.includes('patio') || loc.includes('garden');
    case 'bathroom':
      return loc.includes('bath') || loc.includes('shower');
    case 'bedroom':
      return loc.includes('bed');
    case 'hallway':
      return loc.includes('hall') || loc.includes('corridor') || loc.includes('corner') || loc.includes('entry');
    case 'kitchen':
      return loc.includes('kitchen') || loc.includes('sink') || loc.includes('sill');
    case 'living_room':
      return loc.includes('living') || loc.includes('lounge') || loc.includes('window') || loc.includes('sofa') || loc.includes('home spot');
    default:
      return true;
  }
}

export function toggleRoomFilterSelection(
  selectedRooms: RoomFilterId[],
  roomId: RoomFilterId,
): RoomFilterId[] {
  if (roomId === 'all') return [];
  const normalized = selectedRooms.filter((id) => id !== 'all');
  if (normalized.includes(roomId)) {
    return normalized.filter((id) => id !== roomId);
  }
  return [...normalized, roomId];
}

export function matchesRoomFilters(
  confirmedLocation: string | undefined,
  selectedRooms: RoomFilterId[],
): boolean {
  const specificRooms = selectedRooms.filter((id) => id !== 'all');
  if (specificRooms.length === 0) return true;
  return specificRooms.some((roomId) => matchesRoomFilter(confirmedLocation, roomId));
}

export function getRoomFilterCounts(
  plants: Array<{ confirmedLocation?: string }>,
): Record<RoomFilterId, number> {
  const counts: Record<RoomFilterId, number> = {
    all: plants.length,
    balcony: 0,
    bathroom: 0,
    bedroom: 0,
    hallway: 0,
    kitchen: 0,
    living_room: 0,
  };

  for (const plant of plants) {
    for (const option of ROOM_FILTER_OPTIONS) {
      if (option.id === 'all') continue;
      if (matchesRoomFilter(plant.confirmedLocation, option.id)) {
        counts[option.id] += 1;
      }
    }
  }

  return counts;
}

export function roomFilterToDefaultLocation(roomId: RoomFilterId): string {
  const match = ROOM_FILTER_OPTIONS.find((r) => r.id === roomId);
  return match?.defaultLocation || 'Living Room Window';
}

export interface WateringCountdownInfo {
  daysUntilDue: number;
  status: 'overdue' | 'due_today' | 'upcoming' | 'calm';
  badgeLabel: string;
}

function parseYyyyMmDdUtc(dateStr: string): number | null {
  const parts = /^(\d{4})-(\d{2})-(\d{2})$/.exec((dateStr || '').trim());
  if (!parts) return null;
  const y = Number(parts[1]);
  const m = Number(parts[2]);
  const d = Number(parts[3]);
  return Date.UTC(y, m - 1, d);
}

export function getWateringCountdown(
  nextDueDate: string | undefined,
  todayStr: string,
  language: SupportedLanguage = 'en',
): WateringCountdownInfo {
  const dueMs = nextDueDate ? parseYyyyMmDdUtc(nextDueDate) : null;
  const todayMs = parseYyyyMmDdUtc(todayStr);

  if (dueMs === null || todayMs === null) {
    return {
      daysUntilDue: 0,
      status: 'calm',
      badgeLabel: language === 'hi' ? 'देखभाल तैयार' : 'Care scheduled',
    };
  }

  const diffDays = Math.round((dueMs - todayMs) / (24 * 60 * 60 * 1000));
  const isHi = language === 'hi';

  if (diffDays < 0) {
    const overdueDays = Math.abs(diffDays);
    return {
      daysUntilDue: diffDays,
      status: 'overdue',
      badgeLabel: isHi ? `${overdueDays} दिन से बाकी` : `Overdue ${overdueDays}d`,
    };
  }
  if (diffDays === 0) {
    return {
      daysUntilDue: 0,
      status: 'due_today',
      badgeLabel: isHi ? 'आज पानी दें' : 'Water today',
    };
  }
  if (diffDays === 1) {
    return {
      daysUntilDue: 1,
      status: 'upcoming',
      badgeLabel: isHi ? 'कल पानी दें' : 'Tomorrow',
    };
  }
  return {
    daysUntilDue: diffDays,
    status: 'calm',
    badgeLabel: isHi ? `${diffDays} दिन में` : `In ${diffDays} days`,
  };
}
