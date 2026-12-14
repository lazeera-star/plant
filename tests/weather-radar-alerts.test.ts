import { describe, expect, it } from 'vitest';
import {
  evaluateRadarStormAndHumidityAlerts,
  isRainWmoCode,
  isThunderstormWmoCode,
} from '../src/lib/weatherRadarAlerts';
import type { Plant, WeatherCacheEntry } from '../src/types';

function makePlant(overrides: Partial<Plant> = {}): Plant {
  return {
    id: overrides.id ?? 'plant-1',
    commonName: overrides.commonName ?? 'Snake Plant',
    scientificName: overrides.scientificName ?? 'Dracaena trifasciata',
    plantCategory: overrides.plantCategory ?? 'Succulent',
    confirmedLocation: overrides.confirmedLocation ?? 'Living Room',
    indoorOutdoor: overrides.indoorOutdoor ?? 'indoor',
    wateringFrequencyDays: 7,
    nextWateringDate: '2026-04-10',
    ...overrides,
  } as Plant;
}

function makeWeather(overrides: Partial<WeatherCacheEntry> = {}): WeatherCacheEntry {
  return {
    ownerId: 'user-1',
    locationLabel: 'Bengaluru, IN',
    latitude: 12.97,
    longitude: 77.59,
    timezone: 'Asia/Kolkata',
    fetchedAt: '2026-04-08T08:00:00.000Z',
    expiresAt: '2026-04-08T11:00:00.000Z',
    currentTempC: 27,
    currentHumidity: 54,
    currentUvIndex: 6,
    currentCondition: 'Mostly clear',
    currentPrecipitationChance: 10,
    currentWeatherCode: 1,
    currentWindKmh: 9,
    currentWindGustsKmh: 14,
    currentPrecipitationMm: 0,
    currentCloudCover: 25,
    daily: [
      {
        date: '2026-04-08',
        tempMaxC: 30,
        tempMinC: 20,
        precipitationMm: 0,
        precipitationChance: 10,
        humidityAvg: 54,
        uvIndexMax: 7,
        weatherCode: 1,
        conditionLabel: 'Mostly clear',
      },
      {
        date: '2026-04-09',
        tempMaxC: 31,
        tempMinC: 21,
        precipitationMm: 1,
        precipitationChance: 20,
        humidityAvg: 56,
        uvIndexMax: 7,
        weatherCode: 2,
        conditionLabel: 'Partly cloudy',
      },
    ],
    ...overrides,
  };
}

describe('Live Weather Radar storm & humidity alerts', () => {
  it('returns an offline standby state when weather is not yet connected', () => {
    const plants = [
      makePlant({ id: '1', indoorOutdoor: 'outdoor', confirmedLocation: 'Balcony' }),
      makePlant({ id: '2', commonName: 'Calathea Orbifolia', plantCategory: 'Tropical' }),
    ];

    const result = evaluateRadarStormAndHumidityAlerts(null, plants, 'en');
    expect(result.connected).toBe(false);
    expect(result.stormAlert.badge).toBe('Radar Offline');
    expect(result.stormAlert.affectedCount).toBe(1);
    expect(result.humidityAlert.badge).toBe('Humidity Standby');
    expect(result.humidityAlert.affectedCount).toBe(1);
    expect(result.timeline).toHaveLength(0);
  });

  it('triggers a severe Storm Warning for thunderstorms and high wind gusts and counts outdoor/balcony plants', () => {
    const plants = [
      makePlant({ id: 'p1', indoorOutdoor: 'outdoor', confirmedLocation: 'Terrace' }),
      makePlant({ id: 'p2', indoorOutdoor: 'indoor', confirmedLocation: 'East Balcony' }),
      makePlant({ id: 'p3', indoorOutdoor: 'indoor', confirmedLocation: 'Bedroom Desk' }),
    ];

    const weather = makeWeather({
      currentWeatherCode: 95,
      currentPrecipitationChance: 88,
      currentPrecipitationMm: 14.2,
      currentWindKmh: 34,
      currentWindGustsKmh: 58,
      hourlyRadar: [
        {
          time: '2026-04-08T09:00',
          precipitationChance: 88,
          precipitationMm: 14.2,
          humidity: 76,
          weatherCode: 95,
          windKmh: 34,
        },
        {
          time: '2026-04-08T10:00',
          precipitationChance: 72,
          precipitationMm: 8.5,
          humidity: 78,
          weatherCode: 80,
          windKmh: 26,
        },
      ],
    });

    const result = evaluateRadarStormAndHumidityAlerts(weather, plants, 'en');
    expect(isThunderstormWmoCode(95)).toBe(true);
    expect(isRainWmoCode(80)).toBe(true);
    expect(result.connected).toBe(true);
    expect(result.stormAlert.severity).toBe('warning');
    expect(result.stormAlert.badge).toBe('Storm Warning');
    expect(result.stormAlert.affectedCount).toBe(2);
    expect(result.stormAlert.actionTip).toContain('2 outdoor/balcony plants');
    expect(result.stormIntensity).toBeGreaterThanOrEqual(78);
    expect(result.timeline).toHaveLength(2);
    expect(result.timeline[0].label).toBe('Now');
    expect(result.timeline[0].isStormCode).toBe(true);
  });

  it('triggers a Rain Watch advisory for moderate incoming showers without thunderstorm severity', () => {
    const weather = makeWeather({
      currentWeatherCode: 61,
      currentPrecipitationChance: 60,
      currentPrecipitationMm: 4.5,
      currentWindGustsKmh: 20,
    });

    const result = evaluateRadarStormAndHumidityAlerts(weather, [makePlant()], 'en');
    expect(result.stormAlert.severity).toBe('advisory');
    expect(result.stormAlert.badge).toBe('Rain Watch');
    expect(result.stormIntensity).toBeGreaterThanOrEqual(42);
    expect(result.stormIntensity).toBeLessThanOrEqual(74);
  });

  it('triggers Dry Air Alert (advisory at <=30% RH, warning at <=22% RH) and highlights tropical plants', () => {
    const plants = [
      makePlant({ id: 't1', commonName: 'Boston Fern', plantCategory: 'Fern' }),
      makePlant({ id: 't2', commonName: 'Snake Plant', plantCategory: 'Succulent' }),
    ];

    const advisoryResult = evaluateRadarStormAndHumidityAlerts(
      makeWeather({ currentHumidity: 27 }),
      plants,
      'en',
    );
    expect(advisoryResult.humidityAlert.severity).toBe('advisory');
    expect(advisoryResult.humidityAlert.badge).toBe('Dry Air Alert');
    expect(advisoryResult.humidityAlert.affectedCount).toBe(1);

    const warningResult = evaluateRadarStormAndHumidityAlerts(
      makeWeather({ currentHumidity: 19 }),
      plants,
      'en',
    );
    expect(warningResult.humidityAlert.severity).toBe('warning');
    expect(warningResult.humidityAlert.metricLabel).toBe('19% RH');
  });

  it('triggers High Humidity Alert (advisory at >=80% RH, warning at >=88% RH) for fungal risk', () => {
    const plants = [makePlant({ id: '1' }), makePlant({ id: '2' })];

    const advisoryResult = evaluateRadarStormAndHumidityAlerts(
      makeWeather({ currentHumidity: 83 }),
      plants,
      'en',
    );
    expect(advisoryResult.humidityAlert.severity).toBe('advisory');
    expect(advisoryResult.humidityAlert.badge).toBe('High Humidity Alert');
    expect(advisoryResult.humidityAlert.affectedCount).toBe(2);

    const warningResult = evaluateRadarStormAndHumidityAlerts(
      makeWeather({ currentHumidity: 91 }),
      plants,
      'en',
    );
    expect(warningResult.humidityAlert.severity).toBe('warning');
    expect(warningResult.humidityAlert.actionTip.toLowerCase()).toContain('skip misting');
  });

  it('falls back to daily forecast timeline when hourlyRadar is absent on cached payloads and supports Hindi copy', () => {
    const weather = makeWeather({
      hourlyRadar: undefined,
      currentHumidity: 55,
      currentPrecipitationChance: 10,
      currentWeatherCode: 0,
    });

    const resultEn = evaluateRadarStormAndHumidityAlerts(weather, [makePlant()], 'en');
    expect(resultEn.stormAlert.severity).toBe('calm');
    expect(resultEn.humidityAlert.severity).toBe('calm');
    expect(resultEn.timeline).toHaveLength(2);
    expect(resultEn.timeline[0].label).toBe('Today');

    const resultHi = evaluateRadarStormAndHumidityAlerts(weather, [makePlant()], 'hi');
    expect(resultHi.stormAlert.badge).toBe('आसमान साफ़');
    expect(resultHi.humidityAlert.badge).toBe('संतुलित नमी');
    expect(resultHi.timeline[0].label).toBe('आज');
  });
});
