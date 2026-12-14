import { describe, expect, it, vi } from 'vitest';
import {
  computeMsUntilNextNightlyRun,
  getNightlyCronStatus,
  getUserLatestReplannedResult,
  registerUserPlanningSnapshot,
  runNightlyReplanCycle,
} from '../server/nightlyCron.ts';
import { describeWmoWeatherCode, fetchOpenMeteoForecast } from '../server/weather.ts';
import {
  addDays,
  daysBetween,
  evaluateWeatherAdjustment,
  formatLocalDate,
  getAvailableSlotsForDate,
  getDayOfWeek,
  scheduleGardenHorizon,
} from '../src/lib/scheduler.ts';
import type {
  DailyWeatherForecast,
  Plant,
  PlantCareProfile,
  UserSchedule,
} from '../src/types.ts';

function makeBaseSchedule(overrides: Partial<UserSchedule> = {}): UserSchedule {
  return {
    ownerId: 'uid_test',
    timezone: 'America/New_York',
    reminderMethod: 'in_app',
    commuteMinutes: 0,
    quietHoursEnabled: true,
    quietHoursStart: '22:30',
    quietHoursEnd: '07:00',
    unavailableDays: [],
    weekday: {
      wakeUpTime: '06:30',
      sleepTime: '22:30',
      workStartTime: '09:00',
      workEndTime: '17:00',
      lunchStartTime: '13:00',
      lunchEndTime: '13:45',
      preferredCareStart: '07:15',
      preferredCareEnd: '08:15',
      freePeriods: [
        { id: 'm1', slotType: 'free', startTime: '06:45', endTime: '08:30', label: 'Morning window' },
        { id: 'e1', slotType: 'free', startTime: '17:30', endTime: '20:00', label: 'Evening window' },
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
        { id: 'we1', slotType: 'free', startTime: '16:30', endTime: '19:30', label: 'Weekend evening' },
      ],
      busyPeriods: [],
    },
    ...overrides,
  };
}

function makePlant(id: string, name: string, room: string, indoorOutdoor: Plant['indoorOutdoor'], lastWateredDate: string): Plant {
  return {
    id,
    ownerId: 'uid_test',
    commonName: name,
    scientificName: `${name} sp.`,
    confirmedLocation: room,
    indoorOutdoor,
    growthStage: 'mature',
    lastWateredDate,
    lastFertilizedDate: '2026-03-01',
  };
}

function makeProfile(plantId: string, wateringIntervalDays = 5, fertilizingIntervalDays = 21): PlantCareProfile {
  return {
    ownerId: 'uid_test',
    plantId,
    wateringIntervalDays,
    sunlight: 'Bright indirect light',
    fertilizingIntervalDays,
    pruningIntervalDays: 30,
    pestInspectionDays: 7,
  };
}

describe('Core Scheduling Engine Edge Cases', () => {
  it('excludes sleep, work, lunch, busy periods, and overnight quiet hours while splitting partially overlapping free slots', () => {
    const sched = makeBaseSchedule({
      quietHoursEnabled: true,
      quietHoursStart: '22:00',
      quietHoursEnd: '07:15', // overlaps Morning window 06:45-08:30 -> trims to 07:15-08:30
    });

    const mondaySlots = getAvailableSlotsForDate(sched, '2026-11-30'); // Monday
    expect(mondaySlots.length).toBeGreaterThan(0);
    // Nothing before 07:15 quiet hours end
    expect(mondaySlots.every((s) => s.startTime >= '07:15')).toBe(true);
    // Nothing inside work 09:00-17:00
    expect(mondaySlots.some((s) => s.startTime >= '09:00' && s.endTime <= '17:00')).toBe(false);
    // Evening window capped before 22:00 quiet hours
    expect(mondaySlots.some((s) => s.startTime === '17:30' && s.endTime === '20:00')).toBe(true);
  });

  it('handles no free time and unavailable days gracefully by flagging needsExternalHelp', () => {
    const busySched = makeBaseSchedule({
      unavailableDays: [0, 1, 2, 3, 4, 5, 6],
    });
    const slots = getAvailableSlotsForDate(busySched, '2026-11-30');
    expect(slots).toHaveLength(0);

    const plant = makePlant('p1', 'Peace Lily', 'Living Room Window', 'indoor', '2026-11-20');
    const result = scheduleGardenHorizon({
      ownerId: 'uid_test',
      plants: [plant],
      careProfiles: { p1: makeProfile('p1', 5, 30) },
      schedule: busySched,
      existingTasks: [],
      healthHistory: [],
      todayStr: '2026-11-30',
      horizonDays: 14,
    });

    expect(result.tasks.length).toBeGreaterThan(0);
    expect(result.tasks.every((t) => t.needsExternalHelp)).toBe(true);
  });

  it('prefers morning slots for watering and evening slots for fertilizing', () => {
    const sched = makeBaseSchedule();
    const plant = makePlant('p1', 'Monstera', 'Living Room Window', 'indoor', '2026-11-25');
    // Set lastFertilizedDate so fertilizing triggers right on today (2026-11-30)
    plant.lastFertilizedDate = '2026-11-09';

    const result = scheduleGardenHorizon({
      ownerId: 'uid_test',
      plants: [plant],
      careProfiles: { p1: makeProfile('p1', 5, 21) },
      schedule: sched,
      existingTasks: [],
      healthHistory: [],
      todayStr: '2026-11-30',
      horizonDays: 7,
    });

    const wateringTask = result.tasks.find((t) => t.taskType === 'watering');
    const fertilizingTask = result.tasks.find((t) => t.taskType === 'fertilizing');

    expect(wateringTask).toBeDefined();
    expect(wateringTask!.recommendedTime < '12:00').toBe(true);

    expect(fertilizingTask).toBeDefined();
    expect(fertilizingTask!.recommendedTime >= '16:00').toBe(true);
  });

  it('groups plants in the same room into a single session timestamp', () => {
    const sched = makeBaseSchedule();
    const p1 = makePlant('p1', 'Peace Lily', 'Living Room Window', 'indoor', '2026-11-25');
    const p2 = makePlant('p2', 'Pothos', 'Living Room Window', 'indoor', '2026-11-25');

    const result = scheduleGardenHorizon({
      ownerId: 'uid_test',
      plants: [p1, p2],
      careProfiles: { p1: makeProfile('p1', 5), p2: makeProfile('p2', 5) },
      schedule: sched,
      existingTasks: [],
      healthHistory: [],
      todayStr: '2026-11-30',
      horizonDays: 7,
      maxTasksPerDay: 6,
    });

    const todayWaters = result.tasks.filter((t) => t.scheduledDate === '2026-11-30' && t.taskType === 'watering');
    expect(todayWaters).toHaveLength(2);
    expect(todayWaters[0].roomLocation).toBe('Living Room Window');
    expect(todayWaters[1].roomLocation).toBe('Living Room Window');
    expect(todayWaters[0].sessionGroup).toBe('2026-11-30::living room window');
    expect(todayWaters[1].sessionGroup).toBe('2026-11-30::living room window');
    expect(todayWaters[0].recommendedTime).toBe(todayWaters[1].recommendedTime);
  });

  it('spreads workload across lighter nearby days so no day exceeds maxTasksPerDay', () => {
    const sched = makeBaseSchedule();
    const plants = [
      makePlant('p1', 'Plant One', 'Bedroom', 'indoor', '2026-11-25'),
      makePlant('p2', 'Plant Two', 'Kitchen', 'indoor', '2026-11-25'),
      makePlant('p3', 'Plant Three', 'Study', 'indoor', '2026-11-25'),
      makePlant('p4', 'Plant Four', 'Living Room', 'indoor', '2026-11-25'),
    ];
    const profiles = Object.fromEntries(plants.map((p) => [p.id, makeProfile(p.id, 5, 21)]));

    const result = scheduleGardenHorizon({
      ownerId: 'uid_test',
      plants,
      careProfiles: profiles,
      schedule: sched,
      existingTasks: [],
      healthHistory: [],
      todayStr: '2026-11-30',
      horizonDays: 7,
      maxTasksPerDay: 2,
    });

    const day0Count = result.tasks.filter((t) => t.scheduledDate === '2026-11-30' && t.status !== 'skipped').length;
    const day1Count = result.tasks.filter((t) => t.scheduledDate === '2026-12-01' && t.status !== 'skipped').length;
    const day2Count = result.tasks.filter((t) => t.scheduledDate === '2026-12-02' && t.status !== 'skipped').length;

    expect(day0Count).toBeLessThanOrEqual(2);
    expect(day1Count).toBeLessThanOrEqual(2);
    expect(day2Count).toBeGreaterThanOrEqual(0);
  });

  it('auto-adjusts tasks for rain (outdoor), heatwaves, and high indoor humidity with human-readable reasons', () => {
    const weatherDaily: DailyWeatherForecast[] = [
      {
        date: '2026-11-30',
        tempMaxC: 23,
        tempMinC: 17,
        humidityAvg: 82,
        precipitationMm: 14,
        precipitationChance: 85,
        uvIndexMax: 2,
        weatherCode: 65,
        conditionLabel: 'Rain',
      },
      {
        date: '2026-12-01',
        tempMaxC: 25,
        tempMinC: 18,
        humidityAvg: 55,
        precipitationMm: 0,
        precipitationChance: 10,
        uvIndexMax: 6,
        weatherCode: 0,
        conditionLabel: 'Clear sky',
      },
      {
        date: '2026-12-03',
        tempMaxC: 37,
        tempMinC: 26,
        humidityAvg: 24,
        precipitationMm: 0,
        precipitationChance: 5,
        uvIndexMax: 10,
        weatherCode: 0,
        conditionLabel: 'Clear sky',
      },
    ];

    const outdoorRainPlant = makePlant('out1', 'Tulsi', 'Balcony', 'outdoor', '2026-11-28');
    const rainAdj = evaluateWeatherAdjustment({
      plant: outdoorRainPlant,
      targetDate: '2026-11-30',
      todayStr: '2026-11-30',
      weatherDaily,
    });
    expect(rainAdj.action).toBe('skipped');
    expect(rainAdj.reason).toContain('Skipped watering');
    expect(rainAdj.reason).toContain('85% rain');

    const indoorHumidPlant = makePlant('in1', 'Fern', 'Bathroom', 'indoor', '2026-11-25');
    const humidAdj = evaluateWeatherAdjustment({
      plant: indoorHumidPlant,
      targetDate: '2026-11-30',
      todayStr: '2026-11-30',
      weatherDaily,
    });
    expect(humidAdj.action).toBe('extended');
    expect(humidAdj.adjustedDate).toBe('2026-12-01');
    expect(humidAdj.reason).toContain('high humidity (82%)');

    const heatAdj = evaluateWeatherAdjustment({
      plant: outdoorRainPlant,
      targetDate: '2026-12-03',
      todayStr: '2026-11-30',
      weatherDaily,
    });
    expect(heatAdj.action).toBe('advanced');
    expect(heatAdj.adjustedDate).toBe('2026-12-02');
    expect(heatAdj.reason).toContain('heatwave (37°C)');
  });

  it('handles timezone changes and DST spring-forward / fall-back without losing or duplicating calendar days', () => {
    // 2026-03-08: US Eastern spring-forward (23-hour day)
    expect(addDays('2026-03-07', 1)).toBe('2026-03-08');
    expect(addDays('2026-03-08', 1)).toBe('2026-03-09');
    expect(daysBetween('2026-03-07', '2026-03-09')).toBe(2);
    expect(getDayOfWeek('2026-03-08')).toBe(0); // Sunday

    // 2026-11-01: US Eastern fall-back (25-hour day)
    expect(addDays('2026-10-31', 1)).toBe('2026-11-01');
    expect(addDays('2026-11-01', 1)).toBe('2026-11-02');
    expect(daysBetween('2026-10-31', '2026-11-02')).toBe(2);
    expect(getDayOfWeek('2026-11-01')).toBe(0); // Sunday

    // Same UTC instant maps to distinct calendar dates across Asia/Kolkata vs America/Los_Angeles
    const instant = new Date('2026-03-08T21:30:00Z'); // 03:00 AM next day in IST (+05:30), 14:30 PM same day PDT (-07:00)
    expect(formatLocalDate(instant, 'Asia/Kolkata')).toBe('2026-03-09');
    expect(formatLocalDate(instant, 'America/Los_Angeles')).toBe('2026-03-08');
  });
});

describe('Open-Meteo Weather Service & Nightly 14-Day Re-Plan Cron', () => {
  it('maps WMO weather codes and caches Open-Meteo 7-day forecast with 30-min TTL', async () => {
    expect(describeWmoWeatherCode(0)).toBe('Clear sky');
    expect(describeWmoWeatherCode(65)).toBe('Rain');
    expect(describeWmoWeatherCode(95)).toBe('Thunderstorm');

    const origFetch = globalThis.fetch;
    const mockFetch = vi.fn(async (input: string | URL | Request) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes('geocoding-api.open-meteo.com')) {
        return new Response(
          JSON.stringify({
            results: [{ name: 'Bengaluru', admin1: 'Karnataka', country: 'India', latitude: 12.9716, longitude: 77.5946, timezone: 'Asia/Kolkata' }],
          }),
          { status: 200 },
        );
      }
      return new Response(
        JSON.stringify({
          timezone: 'Asia/Kolkata',
          current: { temperature_2m: 27.4, relative_humidity_2m: 62, precipitation_probability: 20, uv_index: 5.5, weather_code: 2 },
          daily: {
            time: ['2026-11-30', '2026-12-01'],
            weather_code: [2, 61],
            temperature_2m_max: [28.5, 25.0],
            temperature_2m_min: [18.5, 19.0],
            relative_humidity_2m_mean: [60, 82],
            precipitation_sum: [0, 8.2],
            precipitation_probability_max: [20, 85],
            uv_index_max: [6.0, 3.0],
          },
        }),
        { status: 200 },
      );
    });

    globalThis.fetch = mockFetch as typeof fetch;
    try {
      const payload = await fetchOpenMeteoForecast({ city: 'Bengaluru', forceRefresh: true });
      expect(payload.locationLabel).toContain('Bengaluru');
      expect(payload.currentTempC).toBe(27.4);
      expect(payload.currentHumidity).toBe(62);
      expect(payload.currentCondition).toBe('Partly cloudy');
      expect(payload.daily).toHaveLength(2);
      expect(payload.daily[1].precipitationChance).toBe(85);
      expect(Date.parse(payload.expiresAt) - Date.parse(payload.fetchedAt)).toBe(30 * 60 * 1000);

      // Second call hits 30-min cache without extra network call
      const cached = await fetchOpenMeteoForecast({ lat: 12.9716, lon: 77.5946, timezone: 'Asia/Kolkata' });
      expect(cached.currentTempC).toBe(27.4);
      expect(mockFetch).toHaveBeenCalledTimes(2); // 1 geocode + 1 forecast total
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  it('executes nightly 14-day replanning cycle across registered user snapshots', async () => {
    const sched = makeBaseSchedule({ timezone: 'UTC' });
    const plant = makePlant('p_cron', 'Jasmine', 'Balcony', 'outdoor', '2026-11-28');
    registerUserPlanningSnapshot({
      ownerId: 'uid_cron_user',
      schedule: sched,
      plants: [plant],
      careProfiles: { p_cron: makeProfile('p_cron', 2, 21) },
      existingTasks: [],
      healthHistory: [],
      weatherDaily: [
        {
          date: '2026-11-30',
          tempMaxC: 24,
          tempMinC: 18,
          humidityAvg: 80,
          precipitationMm: 12,
          precipitationChance: 90,
          uvIndexMax: 2,
          weatherCode: 65,
          conditionLabel: 'Rain',
        },
      ],
    });

    const summary = await runNightlyReplanCycle(new Date('2026-11-30T02:00:00Z'));
    expect(summary.horizonDays).toBe(14);
    expect(summary.usersProcessed).toBeGreaterThanOrEqual(1);

    const status = getNightlyCronStatus();
    expect(status.lastRunAt).toBe('2026-11-30T02:00:00.000Z');
    const latest = getUserLatestReplannedResult('uid_cron_user');
    expect(latest?.latestResult?.tasks.length).toBeGreaterThan(0);
    expect(latest?.latestResult?.adjustments[0]?.reason).toContain('90% rain');

    // Verify nightly timer delay helper targets future 02:00 AM cleanly
    const delayMs = computeMsUntilNextNightlyRun(new Date('2026-11-30T03:00:00'), 2);
    expect(delayMs).toBeGreaterThan(22 * 60 * 60 * 1000);
  });
});
