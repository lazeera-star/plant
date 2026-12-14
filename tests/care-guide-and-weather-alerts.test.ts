import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const geminiMock = vi.hoisted(() => ({
  generateContent: vi.fn(),
}));

vi.mock('@google/genai', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@google/genai')>();
  return {
    ...actual,
    GoogleGenAI: class MockGoogleGenAI {
      models = {
        generateContent: geminiMock.generateContent,
      };
    },
  };
});

import { createApp } from '../server.ts';
import {
  buildSafeFallbackCareGuide,
  generatePlantCareGuideWithGemini,
} from '../server/careGuide.ts';
import {
  configureGeminiRuntimeForTests,
  resetGeminiCircuitBreaker,
} from '../server/geminiConfig.ts';
import { clearCareGuideMemoryCache } from '../server/supabaseCache.ts';
import { evaluateHeaderWeatherAlerts } from '../src/lib/smartWateringEngine.ts';
import type { WeatherCacheEntry } from '../src/types.ts';

function makeWeather(overrides: Partial<WeatherCacheEntry> = {}): WeatherCacheEntry {
  return {
    ownerId: 'uid_test',
    locationLabel: 'Pune',
    latitude: 18.52,
    longitude: 73.85,
    timezone: 'Asia/Kolkata',
    currentTempC: 26,
    currentHumidity: 55,
    currentPrecipitationChance: 15,
    currentUvIndex: 5,
    currentCondition: 'Partly cloudy',
    currentWeatherCode: 2,
    fetchedAt: new Date().toISOString(),
    expiresAt: new Date(Date.now() + 3600_000).toISOString(),
    daily: [
      {
        date: '2026-12-13',
        tempMaxC: 27,
        tempMinC: 19,
        humidityAvg: 55,
        precipitationMm: 0,
        precipitationChance: 10,
        uvIndexMax: 5,
        weatherCode: 1,
        conditionLabel: 'Mostly clear',
      },
      {
        date: '2026-12-14',
        tempMaxC: 28,
        tempMinC: 19,
        humidityAvg: 52,
        precipitationMm: 0,
        precipitationChance: 15,
        uvIndexMax: 5,
        weatherCode: 1,
        conditionLabel: 'Mostly clear',
      },
    ],
    ...overrides,
  };
}

describe('Dashboard Header Weather Alert Badge Logic', () => {
  it('stays inactive when weather is missing or mild', () => {
    expect(evaluateHeaderWeatherAlerts(null, 'en').active).toBe(false);
    expect(evaluateHeaderWeatherAlerts(undefined, 'hi').active).toBe(false);

    const mild = evaluateHeaderWeatherAlerts(makeWeather(), 'en');
    expect(mild.active).toBe(false);
    expect(mild.kind).toBe('none');
  });

  it('triggers heavy rain alert on high rain probability, heavy rainfall mm, or storm codes in EN & HI', () => {
    const rainEn = evaluateHeaderWeatherAlerts(
      makeWeather({
        currentPrecipitationChance: 82,
        daily: [
          {
            date: '2026-12-13',
            tempMaxC: 25,
            tempMinC: 20,
            humidityAvg: 88,
            precipitationMm: 18.4,
            precipitationChance: 85,
            uvIndexMax: 2,
            weatherCode: 65,
            conditionLabel: 'Heavy rain',
          },
        ],
      }),
      'en',
    );
    expect(rainEn.active).toBe(true);
    expect(rainEn.kind).toBe('heavy_rain');
    expect(rainEn.hasHeavyRain).toBe(true);
    expect(rainEn.hasExtremeHeat).toBe(false);
    expect(rainEn.badgeLabel).toContain('Heavy Rain');
    expect(rainEn.tip.toLowerCase()).toContain('balcony');

    const rainHi = evaluateHeaderWeatherAlerts(
      makeWeather({
        daily: [
          {
            date: '2026-12-13',
            tempMaxC: 24,
            tempMinC: 20,
            humidityAvg: 85,
            precipitationMm: 14,
            precipitationChance: 55,
            uvIndexMax: 2,
            weatherCode: 63,
            conditionLabel: 'Rain',
          },
        ],
      }),
      'hi',
    );
    expect(rainHi.active).toBe(true);
    expect(rainHi.kind).toBe('heavy_rain');
    expect(rainHi.badgeLabel).toContain('बारिश');
  });

  it('triggers extreme heat alert when current temp >= 35C or forecast max >= 36C', () => {
    const heat = evaluateHeaderWeatherAlerts(
      makeWeather({
        currentTempC: 36,
        daily: [
          {
            date: '2026-12-13',
            tempMaxC: 39,
            tempMinC: 26,
            humidityAvg: 28,
            precipitationMm: 0,
            precipitationChance: 0,
            uvIndexMax: 9,
            weatherCode: 0,
            conditionLabel: 'Hot & sunny',
          },
        ],
      }),
      'en',
    );
    expect(heat.active).toBe(true);
    expect(heat.kind).toBe('extreme_heat');
    expect(heat.hasExtremeHeat).toBe(true);
    expect(heat.badgeLabel).toContain('39°C');
    expect(heat.tip.toLowerCase()).toContain('soil');
  });

  it('combines alerts into kind "both" when both heavy rain and extreme heat are forecasted', () => {
    const both = evaluateHeaderWeatherAlerts(
      makeWeather({
        currentTempC: 37,
        daily: [
          {
            date: '2026-12-13',
            tempMaxC: 38,
            tempMinC: 26,
            humidityAvg: 75,
            precipitationMm: 22,
            precipitationChance: 80,
            uvIndexMax: 7,
            weatherCode: 95,
            conditionLabel: 'Thunderstorm',
          },
        ],
      }),
      'en',
    );
    expect(both.active).toBe(true);
    expect(both.kind).toBe('both');
    expect(both.badgeLabel).toBe('Rain & Heat Alert');
  });
});

describe('AI Plant Care Guide Route & Grounded Structured Auto-Fill', () => {
  beforeEach(() => {
    process.env.GEMINI_API_KEY = 'test-gemini-key-1234567890';
    geminiMock.generateContent.mockReset();
    clearCareGuideMemoryCache();
    resetGeminiCircuitBreaker();
    configureGeminiRuntimeForTests({ sleep: async () => {}, random: () => 0.5 });
  });

  afterEach(() => {
    configureGeminiRuntimeForTests();
  });

  it('requires authentication on POST /api/ai/care-guide and enforces Supabase RLS in schema', async () => {
    const schemaSql = fs.readFileSync(
      path.resolve(process.cwd(), 'docs/SUPABASE_SCHEMA.sql'),
      'utf8',
    );
    expect(schemaSql).toContain('create table if not exists public.plant_care_guides_cache');
    expect(schemaSql).toContain('alter table public.plant_care_guides_cache enable row level security;');
    expect(schemaSql).toContain('using (auth.uid() = user_id)');

    process.env.NODE_ENV = 'test';
    const app = createApp();
    const server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address() as { port: number };
    try {
      const resp = await fetch(`http://127.0.0.1:${addr.port}/api/ai/care-guide`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ commonName: 'Tulsi', language: 'en' }),
      });
      expect(resp.status).toBe(401);
      const body = (await resp.json()) as { ok: boolean; error?: { code: string } };
      expect(body.ok).toBe(false);
      expect(body.error?.code).toBe('UNAUTHORIZED');
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it('runs split googleSearch -> structured JSON, caches results, and supports forceRefresh', async () => {
    geminiMock.generateContent
      .mockResolvedValueOnce({
        text: 'Holy Basil (Ocimum tenuiflorum) prefers 4-6 hours of sun, watering every 2 days, well-draining loamy soil, mild compost monthly, pause fertilizing in winter, pinch flower spikes.',
        candidates: [
          {
            groundingMetadata: {
              groundingChunks: [
                { web: { title: 'Tulsi Home Care Guide', uri: 'https://extension.example.edu/tulsi' } },
              ],
            },
          },
        ],
      })
      .mockResolvedValueOnce({
        text: JSON.stringify({
          commonName: 'Holy Basil (Tulsi)',
          localizedCommonName: 'Tulsi',
          scientificName: 'Ocimum tenuiflorum',
          family: 'Lamiaceae',
          origin: 'Indian subcontinent',
          botanicalTheoryNote:
            'In everyday terms, Tulsi belongs to the mint family, so pinching stem tops helps it grow bushy leaves.',
          plantCategory: 'herbs',
          indoorOutdoor: 'outdoor',
          lightNeeds: 'bright_direct',
          wateringFrequencyDays: 2,
          wateringAmount: 'Water deeply until a little drains out; keep soil lightly moist, never soggy.',
          wateringSummary: 'Water every 2 days in warm sun once the top centimeter feels dry.',
          wateringWeatherAdjustmentHints:
            'Skip watering on rainy monsoon days and check soil daily during peak summer heat.',
          sunlightSummary: '4–6 hours of bright morning sun',
          sunlightPlacementAdvice: 'Best on an open sunny balcony, windowsill, or terrace.',
          soilMix: '50% garden soil, 30% vermicompost, 20% cocopeat or perlite.',
          fertilizingIntervalDays: 30,
          fertilizerType: 'Vermicompost or mild liquid seaweed',
          fertilizerScheduleNote: 'Feed lightly once a month during spring and summer.',
          fertilizerWhenToPause: 'Pause feeding during cool winter nights or after repotting.',
          pruningIntervalDays: 21,
          pruningGuidance: 'Pinch off flower buds and dry tips every 2–3 weeks to keep leaves lush.',
          humidity: '45%-65%',
          temperatureRange: '18°C-35°C',
          pestInspectionDays: 14,
          petSafe: true,
          toxicityWarnings: [],
          beginnerTips: [
            'Morning sunlight keeps stems sturdy and aromatic.',
            'Empty water saucers after rain so roots do not rot.',
            'Pinch seed heads early for fuller branching.',
          ],
        }),
      });

    const first = await generatePlantCareGuideWithGemini({
      commonName: 'Tulsi',
      language: 'en',
      userId: 'uid_test_1',
    });

    // Verify Step 1 used googleSearch without responseSchema, and Step 2 used responseSchema without tools
    expect(geminiMock.generateContent).toHaveBeenCalledTimes(2);
    const firstCallConfig = geminiMock.generateContent.mock.calls[0]?.[0]?.config;
    const secondCallConfig = geminiMock.generateContent.mock.calls[1]?.[0]?.config;
    expect(firstCallConfig?.tools).toBeTruthy();
    expect(firstCallConfig?.responseSchema).toBeUndefined();
    expect(secondCallConfig?.responseSchema).toBeTruthy();
    expect(secondCallConfig?.tools).toBeUndefined();

    expect(first.commonName).toBe('Holy Basil (Tulsi)');
    expect(first.scientificName).toBe('Ocimum tenuiflorum');
    expect(first.watering.frequencyDays).toBe(2);
    expect(first.fertilization.whenToPause).toContain('winter');
    expect(first.pruning.intervalDays).toBe(21);
    expect(first.beginnerTips).toHaveLength(3);
    expect(first.sources[0]?.url).toBe('https://extension.example.edu/tulsi');
    expect(first.cached).toBe(false);

    // Second call hits cache without extra Gemini calls
    const cachedHit = await generatePlantCareGuideWithGemini({
      commonName: 'Tulsi',
      scientificName: 'Ocimum tenuiflorum',
      language: 'en',
      userId: 'uid_test_1',
    });
    expect(cachedHit.cached).toBe(true);
    expect(geminiMock.generateContent).toHaveBeenCalledTimes(2);

    // forceRefresh bypasses cache and re-fetches
    geminiMock.generateContent
      .mockResolvedValueOnce({ text: 'Fresh Tulsi research notes', candidates: [] })
      .mockResolvedValueOnce({
        text: JSON.stringify({
          commonName: 'Tulsi',
          localizedCommonName: 'Tulsi',
          scientificName: 'Ocimum tenuiflorum',
          botanicalTheoryNote: 'Refreshed mint-family botanical note.',
          plantCategory: 'herbs',
          indoorOutdoor: 'outdoor',
          lightNeeds: 'bright_direct',
          wateringFrequencyDays: 3,
          wateringAmount: 'Deep morning watering.',
          wateringSummary: 'Every 3 days in mild weather.',
          wateringWeatherAdjustmentHints: 'Hold during rain.',
          sunlightSummary: '5 hours sun',
          sunlightPlacementAdvice: 'Sunny balcony.',
          soilMix: 'Loamy aerated mix.',
          fertilizingIntervalDays: 30,
          fertilizerType: 'Vermicompost',
          fertilizerScheduleNote: 'Monthly during active growth.',
          fertilizerWhenToPause: 'Pause in winter dormancy.',
          pruningIntervalDays: 21,
          pruningGuidance: 'Pinch flower spikes regularly.',
          petSafe: true,
          beginnerTips: ['Check top soil first.', 'Rotate pot weekly.'],
        }),
      });

    const refreshed = await generatePlantCareGuideWithGemini({
      commonName: 'Tulsi',
      language: 'en',
      forceRefresh: true,
      userId: 'uid_test_1',
    });
    expect(refreshed.cached).toBe(false);
    expect(refreshed.watering.frequencyDays).toBe(3);
    expect(geminiMock.generateContent).toHaveBeenCalledTimes(4);
  });

  it('returns calm category-aware fallback care rules without raw errors when Gemini fails', async () => {
    geminiMock.generateContent.mockRejectedValue(
      new Error('429 RESOURCE_EXHAUSTED quota exceeded {"raw":"secret"}'),
    );

    const fallbackGuide = await generatePlantCareGuideWithGemini({
      commonName: 'Aloe Vera',
      language: 'hi',
      userId: 'uid_test_2',
    });

    expect(fallbackGuide.plantCategory).toBe('succulents_cacti');
    expect(fallbackGuide.dataSourceTier).toBe('estimated_defaults');
    expect(fallbackGuide.watering.frequencyDays).toBe(12);
    expect(fallbackGuide.beginnerTips.length).toBeGreaterThanOrEqual(2);
    expect(fallbackGuide.fertilization.whenToPause).toBeTruthy();

    const enFruitFallback = buildSafeFallbackCareGuide({
      commonName: 'Lemon Tree',
      language: 'en',
    });
    expect(enFruitFallback.plantCategory).toBe('fruits');
    expect(enFruitFallback.indoorOutdoor).toBe('outdoor');
  });
});
