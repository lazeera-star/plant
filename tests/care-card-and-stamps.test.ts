import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { I18nextProvider } from 'react-i18next';
import { describe, expect, it } from 'vitest';
import { PlantsCollectionView } from '../src/components/PlantsCollectionView.tsx';
import { PlantProfileView } from '../src/components/PlantProfileView.tsx';
import i18n from '../src/i18n/index.ts';
import {
  applyWaterStamp,
  CARE_CARD_BONUS_COINS,
  CARE_CARD_SIZE,
  getWateringCountdown,
  INITIAL_CARE_CARD_STATE,
  matchesRoomFilter,
  revertWaterStamp,
  roomFilterToDefaultLocation,
  WATER_REWARD_COINS,
} from '../src/lib/careGamification.ts';
import type { Plant, PlantCareProfile } from '../src/types.ts';

describe('Care Card 12-Stamp Gamification & Undo State', () => {
  it('awards +10 coins per water stamp and +25 bonus coins on completing stamp 12', () => {
    let state = { ...INITIAL_CARE_CARD_STATE };
    for (let i = 1; i < CARE_CARD_SIZE; i++) {
      const { nextState, receipt } = applyWaterStamp(state);
      expect(nextState.stamps).toBe(i);
      expect(receipt.coinsAwarded).toBe(WATER_REWARD_COINS);
      expect(receipt.completedCardNow).toBe(false);
      state = nextState;
    }

    expect(state.stamps).toBe(11);
    expect(state.coins).toBe(110);

    const { nextState: completedState, receipt: bonusReceipt } = applyWaterStamp(state);
    expect(bonusReceipt.completedCardNow).toBe(true);
    expect(bonusReceipt.coinsAwarded).toBe(WATER_REWARD_COINS + CARE_CARD_BONUS_COINS);
    expect(completedState.stamps).toBe(0);
    expect(completedState.completedCards).toBe(1);
    expect(completedState.coins).toBe(145);

    const reverted = revertWaterStamp(completedState, bonusReceipt);
    expect(reverted).toEqual(state);
  });
});

describe('Room Filter Matching & Drag-Drop Default Mapping', () => {
  it('matches rooms accurately and maps room IDs to clean location labels', () => {
    expect(matchesRoomFilter('Living Room Window', 'all')).toBe(true);
    expect(matchesRoomFilter('Living Room Window', 'living_room')).toBe(true);
    expect(matchesRoomFilter('Balcony (Outdoors)', 'balcony')).toBe(true);
    expect(matchesRoomFilter('Bathroom (Bright)', 'bathroom')).toBe(true);
    expect(matchesRoomFilter('Bedroom', 'bedroom')).toBe(true);
    expect(matchesRoomFilter('Hallway / Low-Light Corner', 'hallway')).toBe(true);
    expect(matchesRoomFilter('Kitchen Sill', 'kitchen')).toBe(true);
    expect(matchesRoomFilter('Kitchen Sill', 'bedroom')).toBe(false);

    expect(roomFilterToDefaultLocation('balcony')).toBe('Balcony');
    expect(roomFilterToDefaultLocation('kitchen')).toBe('Kitchen Sill');
  });
});

describe('Watering Countdown Calculation (EN & HI)', () => {
  it('computes overdue, due today, tomorrow, and calm countdown statuses', () => {
    expect(getWateringCountdown('2026-12-10', '2026-12-13', 'en')).toEqual({
      daysUntilDue: -3,
      status: 'overdue',
      badgeLabel: 'Overdue 3d',
    });
    expect(getWateringCountdown('2026-12-13', '2026-12-13', 'en')).toEqual({
      daysUntilDue: 0,
      status: 'due_today',
      badgeLabel: 'Water today',
    });
    expect(getWateringCountdown('2026-12-14', '2026-12-13', 'en')).toEqual({
      daysUntilDue: 1,
      status: 'upcoming',
      badgeLabel: 'Tomorrow',
    });
    expect(getWateringCountdown('2026-12-18', '2026-12-13', 'hi')).toEqual({
      daysUntilDue: 5,
      status: 'calm',
      badgeLabel: '5 दिन में',
    });
  });
});

describe('Collection View Prominent Care Badge (Watering & Sunlight Status)', () => {
  it('renders watering urgency and sunlight status care badges on collection plant cards', () => {
    const plants: Plant[] = [
      {
        id: 'pl-water-due',
        ownerId: 'u1',
        commonName: 'Tulsi',
        scientificName: 'Ocimum tenuiflorum',
        confirmedLocation: 'Balcony',
        indoorOutdoor: 'outdoor',
        growthStage: 'mature',
      },
      {
        id: 'pl-sun-alert',
        ownerId: 'u1',
        commonName: 'Rose',
        scientificName: 'Rosa chinensis',
        confirmedLocation: 'Hallway / Low-Light Corner',
        indoorOutdoor: 'outdoor',
        growthStage: 'mature',
      },
      {
        id: 'pl-sun-optimal',
        ownerId: 'u1',
        commonName: 'Snake Plant',
        scientificName: 'Dracaena trifasciata',
        confirmedLocation: 'Living Room Window',
        indoorOutdoor: 'indoor',
        growthStage: 'mature',
      },
    ];

    const careProfiles: Record<string, PlantCareProfile> = {
      'pl-water-due': {
        ownerId: 'u1',
        plantId: 'pl-water-due',
        wateringIntervalDays: 2,
        sunlight: 'Full direct sun',
        fertilizingIntervalDays: 30,
        pruningIntervalDays: 60,
        pestInspectionDays: 14,
      },
      'pl-sun-alert': {
        ownerId: 'u1',
        plantId: 'pl-sun-alert',
        wateringIntervalDays: 5,
        sunlight: 'Full direct sun',
        fertilizingIntervalDays: 30,
        pruningIntervalDays: 60,
        pestInspectionDays: 14,
      },
      'pl-sun-optimal': {
        ownerId: 'u1',
        plantId: 'pl-sun-optimal',
        wateringIntervalDays: 14,
        sunlight: 'Bright indirect light',
        fertilizingIntervalDays: 60,
        pruningIntervalDays: 90,
        pestInspectionDays: 30,
      },
    };

    const html = renderToStaticMarkup(
      React.createElement(
        I18nextProvider,
        { i18n },
        React.createElement(PlantsCollectionView, {
          language: 'en',
          plants,
          plantRows: [
            {
              id: 'pl-water-due',
              user_id: 'u1',
              name: 'Tulsi',
              task_type: 'watering',
              frequency_days: 2,
              next_due_date: '2026-12-11',
              completed_today: false,
            },
            {
              id: 'pl-sun-alert',
              user_id: 'u1',
              name: 'Rose',
              task_type: 'watering',
              frequency_days: 5,
              next_due_date: '2026-12-17',
              completed_today: false,
            },
            {
              id: 'pl-sun-optimal',
              user_id: 'u1',
              name: 'Snake Plant',
              task_type: 'watering',
              frequency_days: 14,
              next_due_date: '2026-12-25',
              completed_today: false,
            },
          ],
          careProfiles,
          todayStr: '2026-12-13',
          catalogOpen: false,
          onOpenCatalog: () => {},
          onCloseCatalog: () => {},
          catalogItems: [],
          liveSearchBusy: false,
          liveSearchError: null,
          onClearSearchError: () => {},
          onSearchCatalog: async () => {
            throw new Error('unused');
          },
          onAddMultiplePlants: async () => [],
          onSelectPlant: () => {},
          onNavigateIdentify: () => {},
          onAddRealPlant: async () => {},
          onMarkPlantDone: async () => {},
        }),
      ),
    );

    expect(html).toContain('data-testid="plant-care-badge"');
    expect(html).toContain('Water Overdue');
    expect(html).toContain('Sunlight Alert');
    expect(html).toContain('Optimal Sun');
  });

  it('shows Unassessed / Needs check instead of Thriving when a plant is newly added without condition logs', () => {
    const freshPlant: Plant = {
      id: 'pl-fresh-1',
      ownerId: 'u1',
      commonName: 'Peace Lily',
      scientificName: 'Spathiphyllum wallisii',
      confirmedLocation: 'Living Room Window',
      indoorOutdoor: 'indoor',
      growthStage: 'mature',
    };
    const freshProfile: PlantCareProfile = {
      ownerId: 'u1',
      plantId: 'pl-fresh-1',
      wateringIntervalDays: 5,
      sunlight: 'Bright indirect light',
      fertilizingIntervalDays: 30,
      pruningIntervalDays: 60,
      pestInspectionDays: 14,
    };

    const collectionHtml = renderToStaticMarkup(
      React.createElement(
        I18nextProvider,
        { i18n },
        React.createElement(PlantsCollectionView, {
          language: 'en',
          plants: [freshPlant],
          plantRows: [
            {
              id: 'pl-fresh-1',
              user_id: 'u1',
              name: 'Peace Lily',
              task_type: 'watering',
              frequency_days: 5,
              next_due_date: '2026-12-18',
              completed_today: false,
            },
          ],
          careProfiles: { 'pl-fresh-1': freshProfile },
          careLogs: [],
          healthHistory: [],
          plantScans: [],
          todayStr: '2026-12-13',
          catalogOpen: false,
          onOpenCatalog: () => {},
          onCloseCatalog: () => {},
          catalogItems: [],
          liveSearchBusy: false,
          liveSearchError: null,
          onClearSearchError: () => {},
          onSearchCatalog: async () => {
            throw new Error('unused');
          },
          onAddMultiplePlants: async () => [],
          onSelectPlant: () => {},
          onNavigateIdentify: () => {},
          onAddRealPlant: async () => {},
          onMarkPlantDone: async () => {},
        }),
      ),
    );

    expect(collectionHtml).toContain('data-health-tier="unassessed"');
    expect(collectionHtml).toContain('Unassessed');
    expect(collectionHtml).toContain('Needs check');
    expect(collectionHtml).not.toContain('thriving on schedule');
    expect(collectionHtml).not.toContain('>Thriving<');

    const profileHtml = renderToStaticMarkup(
      React.createElement(
        I18nextProvider,
        { i18n },
        React.createElement(PlantProfileView, {
          plant: freshPlant,
          profile: freshProfile,
          tasks: [],
          healthEntries: [],
          careLogs: [],
          plantScans: [],
          todayStr: '2026-12-13',
          language: 'en',
          onBack: () => {},
          onUpdateProfile: async () => {},
          onRefreshResearch: async () => {},
          onDeletePlant: async () => {},
          onAddHealthEntry: async () => {},
          onToggleHealthResolved: async () => {},
          onDeleteHealthEntry: async () => {},
          onCompleteTask: async () => {},
        }),
      ),
    );

    expect(profileHtml).toContain('data-testid="plant-profile-condition-status"');
    expect(profileHtml).toContain('data-health-tier="unassessed"');
    expect(profileHtml).toContain('Needs check');
    expect(profileHtml).not.toContain('Thriving');
  });
});
