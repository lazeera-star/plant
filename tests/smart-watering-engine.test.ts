import { describe, expect, it } from 'vitest';
import {
  computeSnoozePresets,
  evaluateSmartWateringAdjustment,
  getLocalizedAdjustmentReason,
  inferRoomExposure,
  inferSmartPlantCategory,
  pickSmartFreeTimeSlotForTask,
} from '../src/lib/smartWateringEngine.ts';
import { formatTime12h } from '../src/lib/timeFormat.ts';
import type { DailyWeatherForecast, Plant, UserSchedule } from '../src/types.ts';

function makeSchedule(overrides: Partial<UserSchedule> = {}): UserSchedule {
  return {
    ownerId: 'uid_smart',
    timezone: 'UTC',
    reminderMethod: 'in_app',
    quietHoursEnabled: true,
    quietHoursStart: '22:00',
    quietHoursEnd: '07:00',
    unavailableDays: [],
    weekday: {
      wakeUpTime: '06:30',
      sleepTime: '22:30',
      workStartTime: '09:00',
      workEndTime: '17:00',
      lunchStartTime: '13:00',
      lunchEndTime: '14:00',
      preferredCareStart: '07:30',
      preferredCareEnd: '08:30',
      freePeriods: [
        { id: 'm1', slotType: 'free', startTime: '07:15', endTime: '08:45', label: 'Morning coffee' },
        { id: 'e1', slotType: 'free', startTime: '18:00', endTime: '20:30', label: 'Evening unwind' },
      ],
      busyPeriods: [],
    },
    weekend: {
      wakeUpTime: '07:30',
      sleepTime: '23:00',
      workStartTime: '',
      workEndTime: '',
      lunchStartTime: '13:00',
      lunchEndTime: '14:00',
      preferredCareStart: '08:30',
      preferredCareEnd: '10:00',
      freePeriods: [
        { id: 'wm1', slotType: 'free', startTime: '08:00', endTime: '11:00', label: 'Weekend morning' },
        { id: 'we1', slotType: 'free', startTime: '17:30', endTime: '19:30', label: 'Weekend evening' },
      ],
      busyPeriods: [],
    },
    ...overrides,
  };
}

function makePlant(
  id: string,
  commonName: string,
  confirmedLocation: string,
  indoorOutdoor: Plant['indoorOutdoor'],
  plantCategory?: string,
): Plant {
  return {
    id,
    ownerId: 'uid_smart',
    commonName,
    scientificName: commonName,
    confirmedLocation,
    indoorOutdoor,
    growthStage: 'mature',
    plantCategory,
  };
}

const FORECAST_SAMPLE: DailyWeatherForecast[] = [
  {
    date: '2026-12-01',
    tempMaxC: 24,
    tempMinC: 18,
    humidityAvg: 78,
    precipitationMm: 6.5,
    precipitationChance: 72,
    uvIndexMax: 3,
    weatherCode: 63,
    conditionLabel: 'Moderate rain',
  },
  {
    date: '2026-12-02',
    tempMaxC: 25,
    tempMinC: 17,
    humidityAvg: 52,
    precipitationMm: 0,
    precipitationChance: 10,
    uvIndexMax: 6,
    weatherCode: 0,
    conditionLabel: 'Clear sky',
  },
  {
    date: '2026-12-03',
    tempMaxC: 31,
    tempMinC: 22,
    humidityAvg: 33,
    precipitationMm: 0,
    precipitationChance: 5,
    uvIndexMax: 8,
    weatherCode: 1,
    conditionLabel: 'Hot & dry',
  },
  {
    date: '2026-12-04',
    tempMaxC: 17,
    tempMinC: 12,
    humidityAvg: 74,
    precipitationMm: 1,
    precipitationChance: 25,
    uvIndexMax: 2,
    weatherCode: 3,
    conditionLabel: 'Cool & damp',
  },
];

describe('Smart Watering Schedule Engine', () => {
  it('infers room exposure and plant category accurately', () => {
    expect(inferRoomExposure('Sunny Balcony', 'outdoor').isOutdoor).toBe(true);
    expect(inferRoomExposure('Master Bathroom', 'indoor').naturallyHumid).toBe(true);
    expect(inferRoomExposure('Dim Hallway', 'indoor').lowLightSlowerDrying).toBe(true);
    expect(inferRoomExposure('Kitchen Counter', 'indoor').id).toBe('kitchen');
    expect(inferRoomExposure('Bedroom Sill', 'indoor').id).toBe('bedroom');
    expect(inferRoomExposure('Living room', 'indoor').id).toBe('living_room');

    expect(inferSmartPlantCategory(makePlant('1', 'Cherry Tomato', 'Balcony', 'outdoor'))).toBe('vegetables');
    expect(inferSmartPlantCategory(makePlant('2', 'Alphonso Mango', 'Balcony', 'outdoor'))).toBe('fruits');
    expect(inferSmartPlantCategory(makePlant('3', 'Jade Succulent', 'Living room', 'indoor'))).toBe('succulents_cacti');
  });

  it('delays balcony outdoor watering on rain forecast to the next dry day while explaining why in EN and HI', () => {
    const balconyBasil = makePlant('p_balcony', 'Sweet Basil', 'Balcony', 'outdoor', 'herbs');
    const adj = evaluateSmartWateringAdjustment({
      plant: balconyBasil,
      targetDate: '2026-12-01',
      todayStr: '2026-12-01',
      weatherDaily: FORECAST_SAMPLE,
    });

    expect(adj.action).toBe('delayed');
    expect(adj.adjustedDate).toBe('2026-12-02');
    expect(getLocalizedAdjustmentReason(adj, 'en')).toContain('72% rain');
    expect(getLocalizedAdjustmentReason(adj, 'hi')).toContain('72%');

    // Indoor living room plant on same rainy day (humidity 78%) extends 1 day indoors
    const livingPothos = makePlant('p_living', 'Pothos', 'Living room', 'indoor');
    const indoorAdj = evaluateSmartWateringAdjustment({
      plant: livingPothos,
      targetDate: '2026-12-01',
      todayStr: '2026-12-01',
      weatherDaily: FORECAST_SAMPLE,
    });
    expect(indoorAdj.action).toBe('extended');
    expect(indoorAdj.adjustedDate).toBe('2026-12-02');
  });

  it('advances watering earlier for thirsty balcony vegetables/fruits during warm dry spells', () => {
    const balconyTomato = makePlant('p_tom', 'Cherry Tomato', 'Balcony', 'outdoor', 'vegetables');
    const adj = evaluateSmartWateringAdjustment({
      plant: balconyTomato,
      targetDate: '2026-12-03',
      todayStr: '2026-12-01',
      weatherDaily: FORECAST_SAMPLE,
    });

    expect(adj.action).toBe('advanced');
    expect(adj.adjustedDate).toBe('2026-12-02');
    expect(adj.reason).toContain('31°C');
    expect(adj.reasonHi).toContain('31°C');
  });

  it('extends watering for Bathroom humidity and cool/damp Succulents & Cacti', () => {
    const fern = makePlant('p_fern', 'Boston Fern', 'Bathroom', 'indoor');
    const bathAdj = evaluateSmartWateringAdjustment({
      plant: fern,
      targetDate: '2026-12-04',
      todayStr: '2026-12-01',
      weatherDaily: FORECAST_SAMPLE,
    });
    expect(bathAdj.action).toBe('extended');
    expect(bathAdj.adjustedDate).toBe('2026-12-05');
    expect(bathAdj.reason).toContain('steam & high humidity');

    const cactus = makePlant('p_cactus', 'Bunny Ear Cactus', 'Bedroom', 'indoor', 'succulents_cacti');
    const cactusAdj = evaluateSmartWateringAdjustment({
      plant: cactus,
      targetDate: '2026-12-04',
      todayStr: '2026-12-01',
      weatherDaily: FORECAST_SAMPLE,
    });
    expect(cactusAdj.action).toBe('extended');
    expect(cactusAdj.adjustedDate).toBe('2026-12-05');
    expect(cactusAdj.reason).toContain('succulent soil moist longer');
  });

  it('schedules tasks inside user free-time windows and formats snooze presets in 12h AM/PM', () => {
    const sched = makeSchedule();
    const slot = pickSmartFreeTimeSlotForTask({
      schedule: sched,
      dateStr: '2026-12-01', // Tuesday
      taskType: 'watering',
    });

    // Must fall in preferred morning care window (07:30-08:30), outside quiet hours & work hours
    expect(slot.foundSlot).toBe(true);
    expect(slot.recommendedTime >= '07:15' && slot.recommendedTime <= '08:45').toBe(true);
    expect(formatTime12h(slot.recommendedTime)).toMatch(/AM$/);

    // Snooze presets at 10:15 AM UTC
    const now = new Date('2026-12-01T10:15:00Z');
    const presets = computeSnoozePresets({ schedule: sched, now, language: 'en' });
    expect(presets).toHaveLength(3);
    expect(presets[0].id).toBe('1h');
    expect(presets[0].labelEn).toContain('11:15 AM');
    expect(presets[1].id).toBe('tonight');
    expect(presets[1].labelEn).toBe('Tonight at 6:30 PM');
    expect(presets[2].id).toBe('tomorrow_morning');
    expect(presets[2].labelEn).toContain('AM');
  });
});
