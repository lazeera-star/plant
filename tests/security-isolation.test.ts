import http from 'node:http';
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

import { z } from 'zod';
import { createApp } from '../server.ts';
import { clearServerExplainCache, explainSimplyWithGemini } from '../server/gemini.ts';
import {
  callGemini,
  configureGeminiRuntimeForTests,
  GEMINI_CIRCUIT_BREAKER_PAUSE_MS,
  GEMINI_MODEL,
  GEMINI_MODELS,
  getGeminiCircuitBreakerState,
  resetGeminiCircuitBreaker,
} from '../server/geminiConfig.ts';
import {
  classifyGeminiError,
  extractCheckedResponseText,
  FRIENDLY_BUSY_MESSAGE,
  GeminiServiceError,
} from '../server/geminiErrors.ts';
import {
  confidenceSchema,
  parseModelJson,
  parseModelJsonSync,
} from '../server/parseModelJson.ts';
import {
  CatalogSearchError,
  researchPlantPlainTextWithSearch,
  SearchProviderService,
} from '../server/searchProvider.ts';
import { PLANTS_CATALOG_SEED } from '../src/data/plantsCatalogSeed.ts';
import {
  ApiClientError,
  clearApiDebugLogs,
  getApiDebugLogs,
  parseApiResponse,
} from '../src/lib/apiClient.ts';
import { evaluateLocationLightFit, inferLightNeedFromText } from '../src/lib/homeLocations.ts';
import { getAvailableSlotsForDate } from '../src/lib/scheduler.ts';
import type { UserSchedule } from '../src/types.ts';

describe('Scheduler Per-Day Custom Windows & Commute Buffers', () => {
  it('applies commute buffer around work hours and honors weeklyCustom overrides', () => {
    const sched: UserSchedule = {
      ownerId: 'uid_alice',
      timezone: 'Asia/Kolkata',
      reminderMethod: 'in_app',
      commuteMinutes: 30,
      unavailableDays: [],
      weekday: {
        wakeUpTime: '06:00',
        sleepTime: '22:30',
        workStartTime: '09:00',
        workEndTime: '17:00',
        lunchStartTime: '13:00',
        lunchEndTime: '14:00',
        preferredCareStart: '06:30',
        preferredCareEnd: '07:30',
        freePeriods: [
          { id: 'morn', slotType: 'free', startTime: '06:30', endTime: '08:50', label: 'Morning window' },
          { id: 'eve', slotType: 'free', startTime: '17:40', endTime: '19:00', label: 'Evening window' },
        ],
        busyPeriods: [],
      },
      weekend: {
        wakeUpTime: '08:00',
        sleepTime: '23:00',
        workStartTime: '',
        workEndTime: '',
        lunchStartTime: '13:00',
        lunchEndTime: '14:00',
        preferredCareStart: '09:00',
        preferredCareEnd: '10:30',
        freePeriods: [{ id: 'we', slotType: 'free', startTime: '08:30', endTime: '11:00', label: 'Weekend' }],
        busyPeriods: [],
      },
      weeklyCustom: {
        '3': {
          wakeUpTime: '07:00',
          sleepTime: '22:00',
          workStartTime: '12:00',
          workEndTime: '18:00',
          lunchStartTime: '14:00',
          lunchEndTime: '14:30',
          preferredCareStart: '08:00',
          preferredCareEnd: '09:30',
          freePeriods: [{ id: 'wed', slotType: 'free', startTime: '08:00', endTime: '10:30', label: 'Wed flexible' }],
          busyPeriods: [],
        },
      },
    };

    const tueSlots = getAvailableSlotsForDate(sched, '2026-11-24');
    expect(tueSlots.some((s) => s.label === 'Morning window')).toBe(false);
    expect(tueSlots.some((s) => s.label === 'Evening window')).toBe(true);
    expect(tueSlots[0].endTime <= '08:30').toBe(true);

    const wedSlots = getAvailableSlotsForDate(sched, '2026-11-25');
    expect(wedSlots.some((s) => s.label === 'Wed flexible')).toBe(true);
  });
});

describe('Express Protected Security, JSON 404 & Client Content-Type Guards', () => {
  it('rejects unauthenticated requests with JSON 401 and unknown /api/* routes with JSON 404 (never HTML)', async () => {
    process.env.NODE_ENV = 'test';
    const app = createApp();
    const server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address();
    expect(addr && typeof addr === 'object').toBe(true);
    const baseUrl = `http://127.0.0.1:${(addr as { port: number }).port}`;

    try {
      const protectedEndpoints: Array<{ method: string; path: string; body?: unknown }> = [
        { method: 'GET', path: '/api/plants/image?commonName=Monstera' },
        { method: 'GET', path: '/api/location/reverse?lat=12.97&lon=77.59' },
        { method: 'POST', path: '/api/security/revoke-sessions', body: {} },
        { method: 'POST', path: '/api/catalog/search', body: { query: 'Monstera' } },
        { method: 'GET', path: '/api/weather?city=Bengaluru' },
        { method: 'POST', path: '/api/planner/replan', body: { schedule: {} } },
        { method: 'GET', path: '/api/planner/cron-status' },
        { method: 'POST', path: '/api/ai/identify', body: { images: [{ base64: 'aGVsbG8=', mimeType: 'image/jpeg' }] } },
        { method: 'POST', path: '/api/ai/diagnose', body: { images: [{ base64: 'aGVsbG8=', mimeType: 'image/jpeg' }] } },
        { method: 'POST', path: '/api/ai/research', body: { plantQuery: 'Monstera' } },
        { method: 'POST', path: '/api/ai/explain', body: { topic: 'Root rot' } },
        { method: 'POST', path: '/api/ai/assistant', body: { question: 'Watering?' } },
      ];

      for (const ep of protectedEndpoints) {
        const resp = await fetch(`${baseUrl}${ep.path}`, {
          method: ep.method,
          headers: { 'Content-Type': 'application/json' },
          body: ep.body ? JSON.stringify(ep.body) : undefined,
        });
        expect(resp.status).toBe(401);
        expect(resp.headers.get('content-type') || '').toContain('application/json');
        const payload = (await resp.json()) as { ok?: boolean; error?: { code?: string; message?: string } };
        expect(payload.ok).toBe(false);
        expect(payload.error?.code).toBe('UNAUTHORIZED');
      }

      // Unknown /api/* must ALWAYS return JSON 404, never SPA index.html
      for (const method of ['GET', 'POST'] as const) {
        const notFoundResp = await fetch(`${baseUrl}/api/nonexistent/route`, {
          method,
          headers: { 'Content-Type': 'application/json' },
          body: method === 'POST' ? JSON.stringify({ test: true }) : undefined,
        });
        expect(notFoundResp.status).toBe(404);
        expect(notFoundResp.headers.get('content-type') || '').toContain('application/json');
        const body = (await notFoundResp.json()) as { ok?: boolean; error?: { code?: string; message?: string } };
        expect(body.ok).toBe(false);
        expect(body.error?.code).toBe('not_found');
      }
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it('rejects HTML responses from /api before JSON.parse and records debug preview', async () => {
    clearApiDebugLogs();
    const htmlResp = new Response('<!doctype html><html><body>SPA Shell</body></html>', {
      status: 200,
      headers: { 'Content-Type': 'text/html; charset=utf-8' },
    });

    await expect(
      parseApiResponse(htmlResp, {
        method: 'POST',
        url: '/api/ai/identify',
        startedAtMs: Date.now() - 12,
      }),
    ).rejects.toSatisfy((err: unknown) => {
      return (
        err instanceof ApiClientError &&
        err.code === 'NON_JSON_RESPONSE' &&
        err.status === 200 &&
        err.contentType.includes('text/html') &&
        err.message === 'Something went wrong, try again'
      );
    });

    const logs = getApiDebugLogs();
    expect(logs.length).toBeGreaterThanOrEqual(1);
    expect(logs[0].status).toBe(200);
    expect(logs[0].contentType).toContain('text/html');
    expect(logs[0].rawBodyPreview).toContain('<!doctype html>');
  });
});

describe('parseModelJson & Gemini Error Classification', () => {
  const sampleSchema = z.object({
    commonName: z.string().trim().min(1),
    confidence: confidenceSchema,
    waterDays: z.coerce.number().int().min(1).default(7),
  });

  it('parses fenced JSON, prose + JSON, coerces confidence 92 -> 0.92, and retries once on broken JSON', async () => {
    // 1. Fenced JSON
    const fenced = '```json\n{"commonName":"Money Plant","confidence":0.88,"waterDays":"5"}\n```';
    const parsedFenced = parseModelJsonSync(fenced, sampleSchema);
    expect(parsedFenced).toEqual({ commonName: 'Money Plant', confidence: 0.88, waterDays: 5 });

    // 2. Prose + JSON with confidence: 92 -> 0.92
    const proseWrapped =
      'Sure! Here is the plant summary:\n{"commonName":"Snake Plant","confidence":92,"waterDays":14}\nHope this helps! {extra ignored}';
    const parsedProse = parseModelJsonSync(proseWrapped, sampleSchema);
    expect(parsedProse).toEqual({ commonName: 'Snake Plant', confidence: 0.92, waterDays: 14 });

    // 3. Malformed JSON triggers single repair retry
    let repairCalls = 0;
    const repaired = await parseModelJson({
      rawText: 'Not valid json at all',
      schema: sampleSchema,
      repairFn: async () => {
        repairCalls += 1;
        return '{"commonName":"Peace Lily","confidence":85}';
      },
    });
    expect(repairCalls).toBe(1);
    expect(repaired).toEqual({ commonName: 'Peace Lily', confidence: 0.85, waterDays: 7 });
  });

  it('classifies missing/invalid key, 429 quota, 400/404 model error, safety block, empty response, and parse failure', () => {
    expect(
      classifyGeminiError(Object.assign(new Error('API_KEY_INVALID'), { status: 403 })).code,
    ).toBe('GEMINI_KEY_MISSING_OR_INVALID');
    expect(
      classifyGeminiError(Object.assign(new Error('RESOURCE_EXHAUSTED quota'), { status: 429 })).code,
    ).toBe('RATE_LIMITED');
    expect(
      classifyGeminiError(Object.assign(new Error('models/bad is not found'), { status: 404 })).code,
    ).toBe('MODEL_OR_REQUEST_INVALID');
    expect(() =>
      extractCheckedResponseText({ promptFeedback: { blockReason: 'SAFETY' } }, 'Test'),
    ).toThrow(/safety/i);
    expect(() => extractCheckedResponseText({ text: '   ' }, 'Test')).toThrow(/empty/i);
    expect(() => parseModelJsonSync('no braces here', sampleSchema)).toThrow(/valid JSON/i);
  });
});

describe('Plant Catalog Seed, Home Light Compatibility & Split Gemini Search Fallback Chain', () => {
  it('seeds at least 150 unique houseplants & garden plants with complete care attributes', () => {
    expect(PLANTS_CATALOG_SEED.length).toBeGreaterThanOrEqual(150);
    const ids = new Set(PLANTS_CATALOG_SEED.map((p) => p.id));
    expect(ids.size).toBe(PLANTS_CATALOG_SEED.length);

    for (const plant of PLANTS_CATALOG_SEED) {
      expect(plant.commonName.length).toBeGreaterThan(1);
      expect(plant.scientificName.length).toBeGreaterThan(2);
      expect(plant.waterFrequencyDays).toBeGreaterThanOrEqual(1);
      expect(plant.fertilizingIntervalDays).toBeGreaterThanOrEqual(1);
      expect(plant.pruningIntervalDays).toBeGreaterThanOrEqual(1);
      expect(plant.imageUrl.length).toBeGreaterThan(4);
      expect(['bright_direct', 'bright_indirect', 'medium', 'low']).toContain(plant.lightNeeds);
      expect(['easy', 'moderate', 'expert']).toContain(plant.difficulty);
    }
  });

  it('evaluates home room light-level compatibility accurately', () => {
    expect(inferLightNeedFromText('Full direct sunlight 6 hours')).toBe('bright_direct');
    expect(inferLightNeedFromText('Low to medium shade')).toBe('low');

    const optimalBalcony = evaluateLocationLightFit('Balcony', 'bright_direct', 'Hibiscus');
    expect(optimalBalcony.fitStatus).toBe('optimal');

    const mismatchBedroom = evaluateLocationLightFit('Bedroom', 'bright_direct', 'Hibiscus');
    expect(mismatchBedroom.fitStatus).toBe('mismatch');
    expect(mismatchBedroom.hintText.toLowerCase()).toContain('too dim');

    const tolerantLiving = evaluateLocationLightFit('Living Room Window', 'low', 'ZZ Plant');
    expect(tolerantLiving.fitStatus).toBe('optimal');
  });

  it('runs split 3b (googleSearch plain text) -> 3c (JSON schema), caches per language, and falls through cleanly to safe defaults on empty search or failure', async () => {
    const svc = new SearchProviderService();
    const origEnv = { ...process.env };

    try {
      // 1. Empty / short query never throws — falls through to safe defaults ("Estimated, please review")
      const emptyFallback = await svc.searchPlantWithFallback({ rawQuery: '' });
      expect(emptyFallback.dataSourceTier).toBe('estimated_defaults');
      expect(emptyFallback.sourceBadge).toBe('Estimated, please review');
      expect(emptyFallback.item.waterFrequencyDays).toBe(7);
      expect(emptyFallback.item.lightNeeds).toBe('medium');

      // 2. Missing GEMINI_API_KEY falls through cleanly to safe defaults with classified upstreamError
      delete process.env.GEMINI_API_KEY;
      expect(svc.getConfiguredMode()).toBe('unconfigured');
      const noKeyFallback = await svc.searchPlantWithFallback({ rawQuery: 'Hoya Kerrii' });
      expect(noKeyFallback.dataSourceTier).toBe('estimated_defaults');
      expect(noKeyFallback.sourceBadge).toBe('Estimated, please review');
      expect(noKeyFallback.upstreamError?.code).toBe('GEMINI_KEY_MISSING_OR_INVALID');

      process.env.GEMINI_API_KEY = 'test-gemini-key';
      expect(svc.getConfiguredMode()).toBe('gemini_search');

      // 3. Direct 3b call surfaces 429 RATE_LIMITED accurately (after retrying transient 429s)
      configureGeminiRuntimeForTests({ sleep: async () => {}, random: () => 0.5 });
      resetGeminiCircuitBreaker();
      clearServerExplainCache();
      geminiMock.generateContent.mockRejectedValue(
        Object.assign(new Error('429 RESOURCE_EXHAUSTED quota exceeded'), { status: 429 }),
      );
      await expect(
        researchPlantPlainTextWithSearch({ plantQuery: 'Hoya Kerrii', language: 'en' }),
      ).rejects.toMatchObject({
        statusCode: 429,
        code: 'RATE_LIMITED',
      });
      geminiMock.generateContent.mockReset();

      // 4. Split 3b (googleSearch ONLY, no JSON mode) -> 3c (JSON schema, NO tools) + SSRF URL filter
      geminiMock.generateContent
        .mockResolvedValueOnce({
          text: 'Sweetheart Hoya (Hoya kerrii) needs bright indirect light and watering every 12 days in chunky well-draining mix.',
          candidates: [
            {
              groundingMetadata: {
                groundingChunks: [
                  {
                    web: {
                      title: 'Hoya Kerrii Care Guide - Extension',
                      uri: 'https://extension.example.edu/hoya-kerrii',
                    },
                  },
                  {
                    web: {
                      title: 'Blocked localhost SSRF link',
                      uri: 'http://127.0.0.1/secret',
                    },
                  },
                ],
              },
            },
          ],
        })
        .mockResolvedValueOnce({
          text: JSON.stringify({
            found: true,
            commonName: 'Sweetheart Hoya',
            scientificName: 'Hoya kerrii',
            family: 'Apocynaceae',
            category: 'Succulent & Cactus',
            lightNeeds: 'bright_indirect',
            lightDescription: 'Bright indirect sunlight with gentle morning rays',
            waterFrequencyDays: 12,
            wateringGuidance: 'Allow soil to dry 75% between waterings.',
            humidity: '40%–60%',
            temperatureRange: '18°C–29°C',
            fertilizingIntervalDays: 30,
            pruningIntervalDays: 90,
            pestInspectionDays: 14,
            petSafe: true,
            toxicityToPets: 'Non-toxic to cats and dogs.',
            difficulty: 'easy',
            indoorOutdoor: 'indoor',
            soilType: 'Chunky orchid bark and cactus perlite mix',
            careSummary: 'Thick heart-shaped leaves store water; loves bright windows and airy potting mix.',
          }),
        });

      const res = await svc.searchPlantCatalog('Hoya kerrii', 'en');
      expect(res.dataSourceTier).toBe('grounded_research');
      expect(res.cached).toBe(false);
      expect(res.item.commonName).toBe('Sweetheart Hoya');
      expect(res.item.scientificName).toBe('Hoya kerrii');
      expect(res.item.waterFrequencyDays).toBe(12);
      expect(res.sources).toHaveLength(1);
      expect(res.sources[0].url).toBe('https://extension.example.edu/hoya-kerrii');

      const step3bCall = geminiMock.generateContent.mock.calls.at(-2)?.[0] as {
        model?: string;
        config?: { tools?: unknown[]; responseMimeType?: string };
      };
      const step3cCall = geminiMock.generateContent.mock.calls.at(-1)?.[0] as {
        model?: string;
        config?: { tools?: unknown[]; responseMimeType?: string };
      };
      expect(step3bCall?.model).toBe(GEMINI_MODEL);
      expect(step3bCall?.config?.tools).toEqual([{ googleSearch: {} }]);
      expect(step3bCall?.config?.responseMimeType).toBeUndefined();
      expect(step3cCall?.model).toBe(GEMINI_MODEL);
      expect(step3cCall?.config?.tools).toBeUndefined();
      expect(step3cCall?.config?.responseMimeType).toBe('application/json');

      // Repeated search with different casing returns instantaneously from cache
      const callCountBefore = geminiMock.generateContent.mock.calls.length;
      const cachedHit = await svc.searchPlantCatalog('hoya kerrii', 'en');
      expect(cachedHit.cached).toBe(true);
      expect(cachedHit.item.commonName).toBe('Sweetheart Hoya');
      expect(geminiMock.generateContent.mock.calls.length).toBe(callCountBefore);

      // 5. Grounded search fails -> falls back to Gemini General Knowledge ("General knowledge, not verified online")
      geminiMock.generateContent
        .mockRejectedValueOnce(new Error('temporary search outage'))
        .mockResolvedValueOnce({
          text: JSON.stringify({
            found: true,
            commonName: 'Curry Leaf',
            scientificName: 'Murraya koenigii',
            lightNeeds: 'bright_direct',
            lightDescription: 'Full morning sunlight',
            waterFrequencyDays: 4,
            wateringGuidance: 'Keep soil lightly moist in summer.',
            fertilizingIntervalDays: 30,
            pruningIntervalDays: 60,
            petSafe: true,
            toxicityToPets: 'Non-toxic',
            soilType: 'Loamy well-draining soil',
            careSummary: 'Aromatic tropical herb suited to sunny balconies.',
          }),
        });

      const generalFallback = await svc.searchPlantCatalog('Curry Leaf', 'en');
      expect(generalFallback.dataSourceTier).toBe('general_knowledge');
      expect(generalFallback.sourceBadge).toBe('General knowledge, not verified online');
      expect(generalFallback.item.commonName).toBe('Curry Leaf');

      // 6. Both grounded search and general knowledge fail -> falls through to safe defaults ("Estimated, please review")
      geminiMock.generateContent.mockRejectedValue(
        Object.assign(new Error('upstream provider error'), { status: 500 }),
      );

      const safeFallback = await svc.searchPlantCatalog('Rare Unknown Fern', 'en');
      expect(safeFallback.dataSourceTier).toBe('estimated_defaults');
      expect(safeFallback.sourceBadge).toBe('Estimated, please review');
      expect(safeFallback.item.waterFrequencyDays).toBe(7);
      expect(safeFallback.item.lightNeeds).toBe('medium');
      geminiMock.generateContent.mockReset();

      // 7. Bilingual Voice Explainer strips markdown for speechSynthesis, caches repeats, & retains safe URLs only
      geminiMock.generateContent.mockResolvedValueOnce({
        text: '**जड़ सड़न** का मतलब है ज़्यादा पानी से जड़ें गलना।\n- गमले की मिट्टी सूखने दें।',
        candidates: [
          {
            groundingMetadata: {
              groundingChunks: [
                {
                  web: {
                    title: 'Root Rot Guide',
                    uri: 'https://extension.example.edu/root-rot',
                  },
                },
                {
                  web: {
                    title: 'Unsafe SSRF URL',
                    uri: 'http://127.0.0.1/internal',
                  },
                },
              ],
            },
          },
        ],
      });

      const explainRes = await explainSimplyWithGemini({
        topic: 'Root rot',
        language: 'hi',
      });
      expect(explainRes.explanation).not.toContain('**');
      expect(explainRes.explanation).toContain('जड़ सड़न');
      expect(explainRes.sources).toHaveLength(1);
      expect(explainRes.sources[0].url).toBe('https://extension.example.edu/root-rot');
      expect(explainRes.cached).toBe(false);

      // Second identical topic + language hits server explanation cache without calling Gemini again
      const callsBeforeCachedExplain = geminiMock.generateContent.mock.calls.length;
      const explainCached = await explainSimplyWithGemini({
        topic: '  root   rot ',
        language: 'hi',
      });
      expect(explainCached.cached).toBe(true);
      expect(explainCached.explanation).toBe(explainRes.explanation);
      expect(geminiMock.generateContent.mock.calls.length).toBe(callsBeforeCachedExplain);
    } finally {
      process.env = origEnv;
      geminiMock.generateContent.mockReset();
      resetGeminiCircuitBreaker();
      clearServerExplainCache();
      configureGeminiRuntimeForTests();
    }
    expect(CatalogSearchError).toBeDefined();
  });
});

describe('Shared callGemini() 503 Resilience, Model Fallback & Circuit Breaker', () => {
  const origEnv = { ...process.env };
  let fakeNow = 1_700_000_000_000;
  let sleepDelays: number[] = [];

  beforeEach(() => {
    process.env.GEMINI_API_KEY = 'test-gemini-resilience-key';
    fakeNow = 1_700_000_000_000;
    sleepDelays = [];
    geminiMock.generateContent.mockReset();
    resetGeminiCircuitBreaker();
    clearServerExplainCache();
    configureGeminiRuntimeForTests({
      sleep: async (ms: number) => {
        sleepDelays.push(ms);
        fakeNow += ms;
      },
      random: () => 0.5, // deterministic 1.0x jitter
      now: () => fakeNow,
    });
  });

  afterEach(() => {
    process.env = { ...origEnv };
    geminiMock.generateContent.mockReset();
    resetGeminiCircuitBreaker();
    clearServerExplainCache();
    configureGeminiRuntimeForTests();
  });

  function makeRaw503Error(retryAfter?: string): Error & {
    status: number;
    headers?: Record<string, string>;
  } {
    const rawJson = JSON.stringify({
      error: {
        code: 503,
        message: 'This model is currently experiencing high demand. Spikes in demand are usually temporary.',
        status: 'UNAVAILABLE',
      },
    });
    return Object.assign(new Error(rawJson), {
      status: 503,
      ...(retryAfter ? { headers: { 'retry-after': retryAfter } } : {}),
    });
  }

  it('retries a mocked 503 with exponential backoff and succeeds on the second try', async () => {
    geminiMock.generateContent
      .mockRejectedValueOnce(makeRaw503Error())
      .mockResolvedValueOnce({ text: 'Monstera deliciosa' });

    const res = await callGemini({
      step: 'test_503_second_try',
      mode: 'multimodal',
      contents: 'Identify plant',
    });

    expect(res.attempts).toBe(2);
    expect(res.model).toBe(GEMINI_MODELS.primary);
    expect(res.usedFallbackModel).toBe(false);
    expect(geminiMock.generateContent).toHaveBeenCalledTimes(2);
    expect(sleepDelays).toEqual([1000]);
    expect(getGeminiCircuitBreakerState().consecutive503s).toBe(0);
    expect(getGeminiCircuitBreakerState().isOpen).toBe(false);
  });

  it('honors Retry-After header when retrying 503', async () => {
    geminiMock.generateContent
      .mockRejectedValueOnce(makeRaw503Error('3'))
      .mockResolvedValueOnce({ text: 'Recovered' });

    const res = await callGemini({
      step: 'test_retry_after',
      mode: 'text',
      contents: 'Explain watering',
    });

    expect(res.attempts).toBe(2);
    expect(sleepDelays).toEqual([3000]);
  });

  it('switches to the fallback Flash-Lite model after two 503s on the primary model', async () => {
    geminiMock.generateContent
      .mockRejectedValueOnce(makeRaw503Error())
      .mockRejectedValueOnce(makeRaw503Error())
      .mockResolvedValueOnce({ text: 'Care guide from fallback model' });

    const res = await callGemini({
      step: 'test_model_fallback',
      mode: 'text',
      contents: 'Care summary for Tulsi',
    });

    expect(res.attempts).toBe(3);
    expect(res.model).toBe(GEMINI_MODELS.flashLite);
    expect(res.usedFallbackModel).toBe(true);
    expect(geminiMock.generateContent).toHaveBeenCalledTimes(3);

    const calledModels = geminiMock.generateContent.mock.calls.map(
      (call) => (call[0] as { model?: string }).model,
    );
    expect(calledModels).toEqual([
      GEMINI_MODELS.primary,
      GEMINI_MODELS.primary,
      GEMINI_MODELS.flashLite,
    ]);
    expect(sleepDelays).toEqual([1000, 2000]);
    expect(getGeminiCircuitBreakerState().consecutive503s).toBe(0);
  });

  it('returns a friendly message with ZERO raw JSON on final 503 failure and trips the 30s circuit breaker', async () => {
    geminiMock.generateContent
      .mockRejectedValueOnce(makeRaw503Error())
      .mockRejectedValueOnce(makeRaw503Error())
      .mockRejectedValueOnce(makeRaw503Error());

    let caughtErr: unknown;
    try {
      await callGemini({
        step: 'test_final_503_failure',
        mode: 'text',
        contents: 'Explain root rot',
      });
    } catch (err) {
      caughtErr = err;
    }

    expect(caughtErr).toBeInstanceOf(GeminiServiceError);
    const geminiErr = caughtErr as GeminiServiceError;
    expect(geminiErr.statusCode).toBe(503);
    expect(geminiErr.code).toBe('SERVICE_BUSY');
    expect(geminiErr.message).toBe(FRIENDLY_BUSY_MESSAGE);
    expect(geminiErr.message).not.toContain('{');
    expect(geminiErr.message).not.toContain('UNAVAILABLE');
    expect(geminiErr.message).not.toContain('high demand');

    // Circuit breaker must now be OPEN for 30 seconds
    const cb = getGeminiCircuitBreakerState();
    expect(cb.isOpen).toBe(true);
    expect(cb.consecutive503s).toBe(3);
    expect(cb.remainingMs).toBe(GEMINI_CIRCUIT_BREAKER_PAUSE_MS);

    // An immediate subsequent call fails fast WITHOUT touching Gemini SDK
    const callsBeforeOpenAttempt = geminiMock.generateContent.mock.calls.length;
    await expect(
      callGemini({
        step: 'test_during_circuit_open',
        mode: 'multimodal',
        contents: 'Another scan',
      }),
    ).rejects.toMatchObject({
      statusCode: 503,
      code: 'SERVICE_BUSY',
      message: FRIENDLY_BUSY_MESSAGE,
    });
    expect(geminiMock.generateContent.mock.calls.length).toBe(callsBeforeOpenAttempt);

    // After 30 seconds pass, circuit closes and calls resume normally
    fakeNow += GEMINI_CIRCUIT_BREAKER_PAUSE_MS + 100;
    geminiMock.generateContent.mockResolvedValueOnce({ text: 'Back online' });
    const recovered = await callGemini({
      step: 'test_after_circuit_cooldown',
      mode: 'text',
      contents: 'Hello again',
    });
    expect(recovered.model).toBe(GEMINI_MODELS.primary);
    expect(getGeminiCircuitBreakerState().isOpen).toBe(false);
  });

  it('never retries a 400 error and strips raw JSON from its user-facing message', async () => {
    const raw400 = Object.assign(
      new Error('{"error":{"code":400,"message":"Invalid image mimeType","status":"INVALID_ARGUMENT"}}'),
      { status: 400 },
    );
    geminiMock.generateContent.mockRejectedValueOnce(raw400);

    let caughtErr: unknown;
    try {
      await callGemini({
        step: 'test_400_no_retry',
        mode: 'multimodal',
        contents: 'Bad payload',
      });
    } catch (err) {
      caughtErr = err;
    }

    expect(geminiMock.generateContent).toHaveBeenCalledTimes(1);
    expect(sleepDelays).toEqual([]);
    expect(caughtErr).toBeInstanceOf(GeminiServiceError);
    const geminiErr = caughtErr as GeminiServiceError;
    expect(geminiErr.statusCode).toBe(400);
    expect(geminiErr.code).toBe('MODEL_OR_REQUEST_INVALID');
    expect(geminiErr.retryable).toBe(false);
    expect(geminiErr.message).not.toContain('{');
    expect(geminiErr.message).not.toContain('INVALID_ARGUMENT');
  });

  it('automatically steps to the next fallback model when primary returns 404 NOT_FOUND', async () => {
    const raw404 = Object.assign(
      new Error('{"error":{"code":404,"message":"models/primary is not found","status":"NOT_FOUND"}}'),
      { status: 404 },
    );
    geminiMock.generateContent
      .mockRejectedValueOnce(raw404)
      .mockResolvedValueOnce({ text: 'Recovered from fallback model' });

    const res = await callGemini({
      step: 'test_404_model_fallback',
      mode: 'text',
      contents: 'Explain watering',
    });

    expect(res.model).toBe(GEMINI_MODELS.flashLite);
    expect(res.usedFallbackModel).toBe(true);
    expect(sleepDelays).toEqual([]);
    const calledModels = geminiMock.generateContent.mock.calls.map(
      (call) => (call[0] as { model?: string }).model,
    );
    expect(calledModels).toEqual([GEMINI_MODELS.primary, GEMINI_MODELS.flashLite]);
  });

  it('immediately falls back to next model on 429 RESOURCE_EXHAUSTED quota errors and remembers cooldown', async () => {
    const raw429 = Object.assign(
      new Error('{"error":{"code":429,"message":"You exceeded your current quota","status":"RESOURCE_EXHAUSTED"}}'),
      { status: 429 },
    );
    geminiMock.generateContent
      .mockRejectedValueOnce(raw429)
      .mockResolvedValueOnce({ text: 'Answered by fallback model' })
      .mockResolvedValueOnce({ text: 'Subsequent call starts on healthy model' });

    const res = await callGemini({
      step: 'test_429_model_fallback',
      mode: 'text',
      contents: 'Explain watering',
    });

    expect(res.model).toBe(GEMINI_MODELS.flashLite);
    expect(res.usedFallbackModel).toBe(true);
    expect(sleepDelays).toEqual([]);

    const res2 = await callGemini({
      step: 'test_429_cooldown_ordering',
      mode: 'text',
      contents: 'Explain sunlight',
    });
    expect(res2.model).toBe(GEMINI_MODELS.flashLite);
    const calledModels = geminiMock.generateContent.mock.calls.map(
      (call) => (call[0] as { model?: string }).model,
    );
    expect(calledModels).toEqual([
      GEMINI_MODELS.primary,
      GEMINI_MODELS.flashLite,
      GEMINI_MODELS.flashLite,
    ]);
  });

  it('passes an abortSignal and fails over to flashLite when primary times out', async () => {
    geminiMock.generateContent
      .mockRejectedValueOnce(new Error('Gemini 3a_vision_identify timed out after 12000ms'))
      .mockResolvedValueOnce({ text: '{"isPlantDetected":true,"commonName":"Tulsi"}' });

    const res = await callGemini({
      step: '3a_vision_identify',
      mode: 'multimodal',
      perAttemptTimeoutMs: 12_000,
      deadlineMs: 20_000,
      contents: 'Identify plant',
    });

    expect(res.model).toBe(GEMINI_MODELS.flashLite);
    expect(res.usedFallbackModel).toBe(true);
    const firstConfig = (geminiMock.generateContent.mock.calls[0]?.[0] as {
      config?: { abortSignal?: AbortSignal };
    })?.config;
    expect(firstConfig?.abortSignal).toBeDefined();
    expect(firstConfig?.abortSignal).toBeInstanceOf(AbortSignal);
  });
});

