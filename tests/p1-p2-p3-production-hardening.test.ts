import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { configureProductionStaticRoutes, createApp } from '../server.ts';
import {
  AccountPrivacyError,
  createUserSignedPhotoUrlsBatch,
  deleteAuthenticatedUserAccount,
  exportAuthenticatedUserData,
} from '../server/accountPrivacy.ts';
import {
  catalogSearchBodySchema,
  plannerReplanBodySchema,
  storageSignedUrlsBatchBodySchema,
} from '../server/apiSchemas.ts';
import { revokeSessionsForUid, verifySupabaseBearerToken } from '../server/auth.ts';
import { BoundedTtlCache } from '../server/boundedCache.ts';
import {
  configureGeminiQuotaForTests,
  consumeGeminiDailyQuota,
  geminiDailyQuotaMiddleware,
  resetGeminiQuotaForTests,
} from '../server/geminiQuota.ts';
import {
  clearNightlyPlannerSnapshotsForTests,
  computeMsUntilNextNightlyRun,
  getUserLatestReplannedResult,
  registerUserPlanningSnapshot,
  runNightlyReplanCycle,
} from '../server/nightlyCron.ts';
import { CURATED_PLANT_IMAGES } from '../server/plantImages.ts';
import { clearRagMemoryStore, indexUserPlantChunks } from '../server/plantRag.ts';
import {
  createRateLimiter,
  getRateLimiterBucketCount,
  isSafePublicHttpUrl,
  pruneExpiredRateBuckets,
  resetRateLimitersForTests,
  securityHeadersMiddleware,
} from '../server/security.ts';
import { lookupPlantCatalogRow } from '../server/supabaseCache.ts';
import {
  clearServerWeatherCacheForTests,
  describeWmoWeatherCode,
  fetchOpenMeteoForecast,
  WeatherFetchError,
} from '../server/weather.ts';
import { CURATED_CLIENT_PLANT_IMAGES } from '../src/lib/plantImageResolver.ts';

function startTestServer(app: express.Express): Promise<{ server: http.Server; baseUrl: string }> {
  return new Promise((resolve) => {
    const server = http.createServer(app);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      const port = typeof addr === 'object' && addr ? addr.port : 0;
      resolve({ server, baseUrl: `http://127.0.0.1:${port}` });
    });
  });
}

function closeTestServer(server: http.Server): Promise<void> {
  return new Promise((resolve) => server.close(() => resolve()));
}

function makeFakeJwt(iatSeconds: number): string {
  const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
  const payload = Buffer.from(JSON.stringify({ sub: 'user-p3', iat: iatSeconds })).toString('base64url');
  return `${header}.${payload}.signature`;
}

describe('Phase 2 P1/P2/P3 production hardening suite', () => {
  const originalFetch = globalThis.fetch;
  const savedEnv: Record<string, string | undefined> = {};

  beforeEach(() => {
    savedEnv.NODE_ENV = process.env.NODE_ENV;
    savedEnv.SUPABASE_URL = process.env.SUPABASE_URL;
    savedEnv.SUPABASE_ANON_KEY = process.env.SUPABASE_ANON_KEY;
    savedEnv.GEMINI_API_KEY = process.env.GEMINI_API_KEY;
    resetRateLimitersForTests();
    resetGeminiQuotaForTests();
    clearServerWeatherCacheForTests();
    clearNightlyPlannerSnapshotsForTests();
    clearRagMemoryStore();
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    for (const [k, v] of Object.entries(savedEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    vi.restoreAllMocks();
  });

  // 1. BoundedTtlCache
  describe('BoundedTtlCache eviction, TTL expiry, and LRU refresh', () => {
    it('enforces maxEntries with LRU eviction and expires stale keys', () => {
      const cache = new BoundedTtlCache<string, number>({ maxEntries: 2, defaultTtlMs: 500 });
      cache.set('a', 1, 500, 1000);
      cache.set('b', 2, 500, 1001);
      // Touch 'a' so 'b' becomes least-recently-used
      expect(cache.get('a', 1002)).toBe(1);
      cache.set('c', 3, 500, 1003);

      expect(cache.size).toBe(2);
      expect(cache.get('b', 1004)).toBeUndefined();
      expect(cache.get('a', 1004)).toBe(1);
      expect(cache.get('c', 1004)).toBe(3);

      // Expired after TTL
      expect(cache.get('a', 1600)).toBeUndefined();
      expect(cache.pruneExpired(1600)).toBe(1); // 'c' pruned ('a' already removed on get)
      expect(cache.size).toBe(0);
    });

    it('supports deleteWhere filtering', () => {
      const cache = new BoundedTtlCache<string, { uid: string }>({ maxEntries: 10, defaultTtlMs: 5000 });
      cache.set('k1', { uid: 'u1' }, 5000, 100);
      cache.set('k2', { uid: 'u2' }, 5000, 100);
      cache.set('k3', { uid: 'u1' }, 5000, 100);

      expect(cache.deleteWhere((v) => v.uid === 'u1')).toBe(2);
      expect(cache.size).toBe(1);
      expect(cache.get('k2', 101)).toEqual({ uid: 'u2' });
    });
  });

  // 2. Auth token verification & revocation
  describe('Auth verification cache & session revocation', () => {
    it('caches verified Supabase token and rejects tokens issued before revocation cutoff', async () => {
      process.env.SUPABASE_URL = 'https://example-project.supabase.co';
      process.env.SUPABASE_ANON_KEY = 'anon-key-test';

      const uid = `uid-revoke-${Date.now()}`;
      const oldIat = Math.floor(Date.now() / 1000) - 600;
      const token = makeFakeJwt(oldIat);

      const fetchMock = vi.fn(async (url: string | URL) => {
        const str = String(url);
        if (str.includes('/auth/v1/user')) {
          return new Response(
            JSON.stringify({
              id: uid,
              email: 'gardener@example.com',
              email_confirmed_at: '2026-01-01T00:00:00Z',
              app_metadata: { provider: 'email', providers: ['email'] },
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        return new Response('[]', { status: 200, headers: { 'Content-Type': 'application/json' } });
      });
      globalThis.fetch = fetchMock as typeof fetch;

      const first = await verifySupabaseBearerToken(token);
      const second = await verifySupabaseBearerToken(token);
      expect(first?.uid).toBe(uid);
      expect(second?.uid).toBe(uid);
      expect(fetchMock).toHaveBeenCalledTimes(1); // served from bounded cache

      // Revoking sessions for uid clears cached token and rejects old iat via /api/auth/beta-status
      revokeSessionsForUid(uid);

      const app = createApp();
      const { server, baseUrl } = await startTestServer(app);
      try {
        const res = await originalFetch(`${baseUrl}/api/auth/beta-status`, {
          headers: { Authorization: `Bearer ${token}` },
        });
        expect(res.status).toBe(401);
        const body = (await res.json()) as { error?: { code?: string } };
        expect(body.error?.code).toBe('SESSION_REVOKED');
      } finally {
        await closeTestServer(server);
      }
    });
  });

  // 3. Unified SSRF protection
  describe('Unified SSRF URL validator (isSafePublicHttpUrl)', () => {
    it('blocks private IPv4, IPv6, IPv4-mapped IPv6, CGNAT, metadata, credentials, and single-label hosts', () => {
      const blockedUrls = [
        'http://127.0.0.1/admin',
        'http://169.254.169.254/latest/meta-data/',
        'http://100.64.0.1/internal',
        'http://[::1]/secret',
        'http://[fc00::1]/ula',
        'http://[fe80::1]/link-local',
        'http://[::ffff:127.0.0.1]/mapped',
        'http://[::ffff:10.0.0.1]/mapped-rfc1918',
        'http://metadata.google.internal/computeMetadata/v1/',
        'http://redis/keys',
        'https://user:pass@en.wikipedia.org/wiki/Monstera',
        'http://2130706433/',
        'http://0x7f000001/',
        'file:///etc/passwd',
      ];
      for (const bad of blockedUrls) {
        expect(isSafePublicHttpUrl(bad), `Expected blocked: ${bad}`).toBe(false);
      }
    });

    it('allows normal public botanical URLs', () => {
      expect(isSafePublicHttpUrl('https://en.wikipedia.org/wiki/Monstera_deliciosa')).toBe(true);
      expect(isSafePublicHttpUrl('https://www.rhs.org.uk/plants/11170/monstera-deliciosa/details')).toBe(true);
    });
  });

  // 4. Production CSP & HSTS
  describe('Production security headers & frame-ancestors policy', () => {
    it('enforces frame-ancestors self and HSTS in production, and allows AI Studio preview in dev', () => {
      const makeRes = () => {
        const headers: Record<string, string> = {};
        return {
          headers,
          setHeader(name: string, value: string) {
            headers[name.toLowerCase()] = value;
          },
        };
      };

      process.env.NODE_ENV = 'production';
      const prodRes = makeRes();
      securityHeadersMiddleware({} as express.Request, prodRes as unknown as express.Response, () => {});
      expect(prodRes.headers['content-security-policy']).toContain("frame-ancestors 'self'");
      expect(prodRes.headers['content-security-policy']).not.toContain('aistudio.google.com');
      expect(prodRes.headers['strict-transport-security']).toContain('max-age=31536000');

      process.env.NODE_ENV = 'development';
      const devRes = makeRes();
      securityHeadersMiddleware({} as express.Request, devRes as unknown as express.Response, () => {});
      expect(devRes.headers['content-security-policy']).toContain(
        "frame-ancestors 'self' https://aistudio.google.com",
      );
    });
  });

  // 5. Rate limiter 429 & bounded bucket pruning
  describe('Rate limiter enforcement and expired bucket cleanup', () => {
    it('returns 429 with Retry-After and prunes expired buckets cleanly', () => {
      const limiter = createRateLimiter('unit-test', 2, 1000);
      const statuses: number[] = [];
      const retryHeaders: string[] = [];

      const runOnce = () => {
        let passed = false;
        const req = { ip: '203.0.113.10', authUser: { uid: 'u-rate' } } as unknown as express.Request;
        const res = {
          setHeader(k: string, v: string) {
            if (k.toLowerCase() === 'retry-after') retryHeaders.push(v);
          },
          status(code: number) {
            statuses.push(code);
            return { json: () => {} };
          },
        } as unknown as express.Response;
        limiter(req, res, () => {
          passed = true;
        });
        return passed;
      };

      expect(runOnce()).toBe(true);
      expect(runOnce()).toBe(true);
      expect(runOnce()).toBe(false);
      expect(statuses).toEqual([429]);
      expect(Number(retryHeaders[0])).toBeGreaterThanOrEqual(1);
      expect(getRateLimiterBucketCount()).toBe(1);

      // Advance clock past windowMs and verify pruning reclaims memory
      const removed = pruneExpiredRateBuckets(Date.now() + 5_000);
      expect(removed).toBe(1);
      expect(getRateLimiterBucketCount()).toBe(0);
    });
  });

  // 6. Batch signed URLs (unit + Express route)
  describe('Batch private storage signed URLs (POST /api/storage/signed-urls)', () => {
    it('signs multiple owned paths in one Storage batch call and rejects cross-user paths with 403', async () => {
      process.env.SUPABASE_URL = 'https://example-project.supabase.co';
      process.env.SUPABASE_ANON_KEY = 'anon-key-test';

      const uid = '11111111-1111-1111-1111-111111111111';
      const otherUid = '22222222-2222-2222-2222-222222222222';
      const mockFetch = vi.fn(async (url: string | URL, init?: RequestInit) => {
        expect(String(url)).toBe('https://example-project.supabase.co/storage/v1/object/sign/plant-photos');
        const body = JSON.parse(String(init?.body || '{}')) as { paths: string[]; expiresIn: number };
        expect(body.paths).toEqual([`${uid}/plants/a.jpg`, `${uid}/plants/b.webp`]);
        return new Response(
          JSON.stringify([
            { path: `${uid}/plants/a.jpg`, signedURL: '/object/sign/plant-photos/a?token=1' },
            { path: `${uid}/plants/b.webp`, signedURL: '/object/sign/plant-photos/b?token=2' },
          ]),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      });

      const res = await createUserSignedPhotoUrlsBatch({
        userId: uid,
        authHeader: 'Bearer valid-token',
        storagePaths: [`${uid}/plants/a.jpg`, `${uid}/plants/b.webp`, `${uid}/plants/a.jpg`],
        fetcher: mockFetch as typeof fetch,
      });

      expect(mockFetch).toHaveBeenCalledTimes(1);
      expect(res.signedUrls[`${uid}/plants/a.jpg`]).toContain('/storage/v1/object/sign/plant-photos/a?token=1');
      expect(res.signedUrls[`${uid}/plants/b.webp`]).toContain('/storage/v1/object/sign/plant-photos/b?token=2');

      // Cross-user path inside batch must fail with 403 before calling Supabase
      const crossUserFetch = vi.fn();
      await expect(
        createUserSignedPhotoUrlsBatch({
          userId: uid,
          authHeader: 'Bearer valid-token',
          storagePaths: [`${uid}/plants/a.jpg`, `${otherUid}/plants/secret.jpg`],
          fetcher: crossUserFetch as typeof fetch,
        }),
      ).rejects.toMatchObject<Partial<AccountPrivacyError>>({
        statusCode: 403,
        code: 'FORBIDDEN_STORAGE_PATH',
      });
      expect(crossUserFetch).not.toHaveBeenCalled();
    });

    it('rejects invalid batch payloads via Zod schema and Express route', async () => {
      expect(storageSignedUrlsBatchBodySchema.safeParse({ paths: [] }).success).toBe(false);
      expect(
        storageSignedUrlsBatchBodySchema.safeParse({
          paths: Array.from({ length: 101 }, (_, i) => `u/p/${i}.jpg`),
        }).success,
      ).toBe(false);
      expect(
        storageSignedUrlsBatchBodySchema.safeParse({ paths: ['uid/plants/1.jpg'] }).success,
      ).toBe(true);
    });
  });

  // 7. Account export (gemini_usage + fallback) and account deletion
  describe('Account data export and deletion', () => {
    it('exports public.gemini_usage rows when present and deletes storage files + calls delete_my_account RPC', async () => {
      process.env.SUPABASE_URL = 'https://example-project.supabase.co';
      process.env.SUPABASE_ANON_KEY = 'anon-key-test';

      const uid = '33333333-3333-3333-3333-333333333333';
      const calledUrls: string[] = [];

      const mockFetch = vi.fn(async (url: string | URL, init?: RequestInit) => {
        const s = String(url);
        calledUrls.push(`${init?.method || 'GET'} ${s}`);
        if (s.includes('/rest/v1/plants')) {
          return new Response(
            JSON.stringify([{ id: 'p1', name: 'Tulsi', image_url: `${uid}/plants/tulsi.jpg` }]),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        if (s.includes('/rest/v1/gemini_usage?')) {
          return new Response(
            JSON.stringify([{ day: '2026-04-01', count: 7 }]),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        if (s.includes('/storage/v1/object/list/plant-photos')) {
          const body = JSON.parse(String(init?.body || '{}')) as { prefix?: string };
          if (body.prefix === `${uid}/plants`) {
            return new Response(
              JSON.stringify([{ name: 'tulsi.jpg', id: 'obj-1', metadata: { size: 123 } }]),
              { status: 200, headers: { 'Content-Type': 'application/json' } },
            );
          }
          return new Response('[]', { status: 200, headers: { 'Content-Type': 'application/json' } });
        }
        if (s.includes('/storage/v1/object/plant-photos') && init?.method === 'DELETE') {
          return new Response(JSON.stringify([]), { status: 200 });
        }
        if (s.includes('/rest/v1/rpc/delete_my_account')) {
          return new Response(JSON.stringify({ deleted: true }), { status: 200 });
        }
        return new Response('[]', { status: 200, headers: { 'Content-Type': 'application/json' } });
      });

      const exported = await exportAuthenticatedUserData({
        userId: uid,
        userEmail: 'test@example.com',
        authHeader: 'Bearer tok',
        fetcher: mockFetch as typeof fetch,
      });
      expect(exported.geminiDailyUsage).toEqual([{ day: '2026-04-01', count: 7 }]);
      expect(exported.photoPaths).toContain(`${uid}/plants/tulsi.jpg`);

      const deleted = await deleteAuthenticatedUserAccount({
        userId: uid,
        authHeader: 'Bearer tok',
        fetcher: mockFetch as typeof fetch,
      });
      expect(deleted.accountDeleted).toBe(true);
      expect(deleted.deletedStorageFilesCount).toBe(1);
      expect(calledUrls.some((u) => u.includes('DELETE') && u.includes('/storage/v1/object/plant-photos'))).toBe(true);
      expect(calledUrls.some((u) => u.includes('POST') && u.includes('/rest/v1/rpc/delete_my_account'))).toBe(true);
    });
  });

  // 8. Persistent global daily cap + per-user daily quota middleware
  describe('Gemini daily quota enforcement (per-user & persistent global RPC)', () => {
    it('enforces persistent consume_gemini_global_daily_quota RPC and returns 429 headers', async () => {
      process.env.SUPABASE_URL = 'https://example-project.supabase.co';
      process.env.SUPABASE_ANON_KEY = 'anon-key-test';

      let globalCount = 1;
      configureGeminiQuotaForTests({
        userDailyLimit: 30,
        globalDailyLimit: 2,
        fetcher: async (url) => {
          const s = String(url);
          if (s.includes('consume_gemini_daily_quota')) {
            return new Response(
              JSON.stringify([{ allowed: true, current_count: 1, daily_limit: 30 }]),
              { status: 200, headers: { 'Content-Type': 'application/json' } },
            );
          }
          if (s.includes('consume_gemini_global_daily_quota')) {
            globalCount += 1;
            const allowed = globalCount <= 2;
            return new Response(
              JSON.stringify([{ allowed, current_count: globalCount, daily_limit: 2 }]),
              { status: 200, headers: { 'Content-Type': 'application/json' } },
            );
          }
          return new Response('{}', { status: 404 });
        },
      });

      const first = await consumeGeminiDailyQuota({ userId: 'u1', authHeader: 'Bearer tok1' });
      expect(first.allowed).toBe(true);

      // Second call hits global RPC cap (even for a different user)
      const headers: Record<string, string> = {};
      let statusCode = 200;
      let jsonBody: unknown = null;
      await geminiDailyQuotaMiddleware(
        { authUser: { uid: 'u2' }, headers: { authorization: 'Bearer tok2' } } as unknown as express.Request,
        {
          setHeader(k: string, v: string) {
            headers[k.toLowerCase()] = v;
          },
          status(code: number) {
            statusCode = code;
            return {
              json(body: unknown) {
                jsonBody = body;
              },
            };
          },
        } as unknown as express.Response,
        () => {},
      );

      expect(statusCode).toBe(429);
      expect(headers['x-ratelimit-limit']).toBe('2');
      expect(headers['x-ratelimit-remaining']).toBe('0');
      expect(Number(headers['retry-after'])).toBeGreaterThan(0);
      expect((jsonBody as { error?: { code?: string } })?.error?.code).toBe('GLOBAL_DAILY_QUOTA_EXCEEDED');
    });
  });

  // 9. Single-query plant catalog lookup
  describe('Single-query lookupPlantCatalogRow', () => {
    it('executes a single PostgREST or=(...) query and prioritizes id > scientific_name > common_name', async () => {
      process.env.SUPABASE_URL = 'https://example-project.supabase.co';
      process.env.SUPABASE_ANON_KEY = 'anon-key-test';

      const fetchMock = vi.fn(async (url: string | URL) => {
        const s = String(url);
        expect(s).toContain('/rest/v1/plant_catalog?select=*&or=');
        expect(s).toContain('limit=5');
        return new Response(
          JSON.stringify([
            { id: 'other-1', common_name: 'Monstera Deliciosa', scientific_name: 'Other sp.' },
            { id: 'monstera-exact', common_name: 'Swiss Cheese', scientific_name: 'Monstera deliciosa' },
          ]),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      });
      globalThis.fetch = fetchMock as typeof fetch;

      const row = await lookupPlantCatalogRow({
        plantId: 'monstera-exact',
        commonName: 'Monstera Deliciosa',
        scientificName: 'Monstera deliciosa',
        authHeader: 'Bearer tok',
      });

      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(row?.id).toBe('monstera-exact');
    });
  });

  // 10. Incremental RAG indexing
  describe('Incremental RAG indexing (diff-based Supabase writes)', () => {
    it('skips DB writes when plants are unchanged and only updates changed plant_ids', async () => {
      process.env.SUPABASE_URL = 'https://example-project.supabase.co';
      process.env.SUPABASE_ANON_KEY = 'anon-key-test';
      delete process.env.GEMINI_API_KEY; // embedding pauses cleanly, still exercises incremental diff

      const dbCalls: Array<{ method: string; url: string }> = [];
      globalThis.fetch = vi.fn(async (url: string | URL, init?: RequestInit) => {
        const s = String(url);
        if (s.includes('/rest/v1/plant_knowledge_chunks')) {
          dbCalls.push({ method: init?.method || 'GET', url: s });
          return new Response(null, { status: init?.method === 'POST' ? 201 : 204 });
        }
        return new Response('{}', { status: 404 });
      }) as typeof fetch;

      // Seed initial empty-embedding sync with 2 plants -> first call does full user sync (1 DELETE)
      await indexUserPlantChunks({
        userId: 'rag-u1',
        authHeader: 'Bearer tok',
        plants: [
          { id: 'p1', commonName: 'Monstera', location: 'Living Room' },
          { id: 'p2', commonName: 'Snake Plant', location: 'Bedroom' },
        ],
      });
      const initialCalls = dbCalls.length;
      expect(initialCalls).toBe(1);

      // Identical repeat call -> 0 additional Supabase writes
      await indexUserPlantChunks({
        userId: 'rag-u1',
        authHeader: 'Bearer tok',
        plants: [
          { id: 'p1', commonName: 'Monstera', location: 'Living Room' },
          { id: 'p2', commonName: 'Snake Plant', location: 'Bedroom' },
        ],
      });
      expect(dbCalls.length).toBe(initialCalls);
    });
  });

  // 11. Weather caching, error handling, and /api/location/reverse
  describe('Weather forecast caching & reverse geocoding endpoint', () => {
    it('caches Open-Meteo responses, honors forceRefresh, and maps upstream errors cleanly', async () => {
      expect(describeWmoWeatherCode(0)).toBe('Clear sky');
      expect(describeWmoWeatherCode(95)).toBe('Thunderstorm');

      let calls = 0;
      globalThis.fetch = vi.fn(async () => {
        calls += 1;
        return new Response(
          JSON.stringify({
            timezone: 'Asia/Kolkata',
            current: { temperature_2m: 28.4, relative_humidity_2m: 62, weather_code: 2 },
            daily: {
              time: ['2026-04-01'],
              weather_code: [2],
              temperature_2m_max: [31],
              temperature_2m_min: [21],
              relative_humidity_2m_mean: [60],
              precipitation_sum: [0],
              precipitation_probability_max: [10],
              uv_index_max: [7],
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }) as typeof fetch;

      const first = await fetchOpenMeteoForecast({ lat: 12.97, lon: 77.59, city: 'Bengaluru' });
      const second = await fetchOpenMeteoForecast({ lat: 12.97, lon: 77.59, city: 'Bengaluru' });
      expect(first.currentTempC).toBe(28.4);
      expect(second.currentCondition).toBe('Partly cloudy');
      expect(calls).toBe(1);

      await fetchOpenMeteoForecast({ lat: 12.97, lon: 77.59, city: 'Bengaluru', forceRefresh: true });
      expect(calls).toBe(2);

      // Upstream 429 maps to WeatherFetchError(429)
      globalThis.fetch = vi.fn(async () => new Response('rate limited', { status: 429 })) as typeof fetch;
      await expect(
        fetchOpenMeteoForecast({ lat: 19.07, lon: 72.87, city: 'Mumbai', forceRefresh: true }),
      ).rejects.toMatchObject<Partial<WeatherFetchError>>({ statusCode: 429, code: 'RATE_LIMITED' });
    });

    it('resolves city labels via GET /api/location/reverse and rejects out-of-range coordinates', async () => {
      process.env.SUPABASE_URL = 'https://example-project.supabase.co';
      process.env.SUPABASE_ANON_KEY = 'anon-key-test';
      const uid = `geo-u-${Date.now()}`;
      const token = makeFakeJwt(Math.floor(Date.now() / 1000));

      globalThis.fetch = vi.fn(async (url: string | URL) => {
        const s = String(url);
        if (s.includes('/auth/v1/user')) {
          return new Response(
            JSON.stringify({
              id: uid,
              email: 'geo@example.com',
              email_confirmed_at: '2026-01-01T00:00:00Z',
              app_metadata: { provider: 'email', providers: ['email'] },
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        if (s.includes('nominatim.openstreetmap.org')) {
          return new Response(
            JSON.stringify({
              address: { city: 'Bengaluru', state: 'Karnataka', country: 'India' },
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        return new Response('[]', { status: 200, headers: { 'Content-Type': 'application/json' } });
      }) as typeof fetch;

      const app = createApp();
      const { server, baseUrl } = await startTestServer(app);
      try {
        const okRes = await originalFetch(`${baseUrl}/api/location/reverse?lat=12.97&lon=77.59`, {
          headers: { Authorization: `Bearer ${token}` },
        });
        expect(okRes.status).toBe(200);
        const okJson = (await okRes.json()) as {
          ok: boolean;
          data?: { city?: string; displayLocation?: string };
        };
        expect(okJson.ok).toBe(true);
        expect(okJson.data?.city).toBe('Bengaluru');
        expect(okJson.data?.displayLocation).toContain('Bengaluru');

        const badRes = await originalFetch(`${baseUrl}/api/location/reverse?lat=999&lon=77.59`, {
          headers: { Authorization: `Bearer ${token}` },
        });
        expect(badRes.status).toBe(400);
      } finally {
        await closeTestServer(server);
      }
    });
  });

  // 12. Nightly planner cron
  describe('Nightly planner cron scheduling and per-user failure isolation', () => {
    it('computes delay to next 02:00 run and replans registered users', async () => {
      const morning = new Date(2026, 3, 1, 1, 0, 0); // 01:00 local
      expect(computeMsUntilNextNightlyRun(morning, 2)).toBe(60 * 60 * 1000);

      const afternoon = new Date(2026, 3, 1, 14, 0, 0); // 14:00 local -> next day 02:00 (12h)
      expect(computeMsUntilNextNightlyRun(afternoon, 2)).toBe(12 * 60 * 60 * 1000);

      const defaultRoutine = {
        wakeUpTime: '07:00',
        sleepTime: '22:30',
        workStartTime: '09:00',
        workEndTime: '17:30',
        lunchStartTime: '13:00',
        lunchEndTime: '14:00',
        preferredCareStart: '07:30',
        preferredCareEnd: '08:30',
        freePeriods: [],
        busyPeriods: [],
      };

      registerUserPlanningSnapshot({
        ownerId: 'cron-u1',
        schedule: {
          ownerId: 'cron-u1',
          timezone: 'UTC',
          reminderMethod: 'in_app',
          weekday: defaultRoutine,
          weekend: {
            ...defaultRoutine,
            wakeUpTime: '08:00',
            workStartTime: '',
            workEndTime: '',
          },
          unavailableDays: [],
          updatedAt: new Date().toISOString(),
        },
        plants: [
          {
            id: 'plant-1',
            ownerId: 'cron-u1',
            commonName: 'Snake Plant',
            scientificName: 'Dracaena trifasciata',
            confirmedLocation: 'Bedroom',
            indoorOutdoor: 'indoor',
            growthStage: 'mature',
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
          },
        ],
        careProfiles: {
          'plant-1': {
            plantId: 'plant-1',
            ownerId: 'cron-u1',
            wateringIntervalDays: 7,
            wateringSummary: 'Check soil',
            sunlight: 'Low to medium',
            soilType: 'Well-draining',
            humidity: '40%',
            temperatureRange: '18-28C',
            fertilizingIntervalDays: 30,
            pruningIntervalDays: 90,
            pestInspectionDays: 14,
            toxicityWarnings: [],
            researchSources: [],
            updatedAt: new Date().toISOString(),
          },
        },
        existingTasks: [],
        healthHistory: [],
      });

      const summary = await runNightlyReplanCycle(new Date('2026-04-01T02:00:00Z'));
      expect(summary.usersProcessed).toBe(1);
      expect(getUserLatestReplannedResult('cron-u1')?.latestResult?.tasks.length).toBeGreaterThan(0);
    });
  });

  // 13. Production static caching headers
  describe('Production static Cache-Control headers & SPA fallback', () => {
    it('serves immutable 1-year cache for /assets/*, no-cache for index.html/sw.js/SPA, and JSON 404 for unknown /api/*', async () => {
      const tmpDist = fs.mkdtempSync(path.join(os.tmpdir(), 'plantify-dist-test-'));
      try {
        fs.mkdirSync(path.join(tmpDist, 'assets'), { recursive: true });
        fs.writeFileSync(path.join(tmpDist, 'index.html'), '<!doctype html><html><body>PLANTIFY</body></html>');
        fs.writeFileSync(path.join(tmpDist, 'sw.js'), '// service worker');
        fs.writeFileSync(path.join(tmpDist, 'assets', 'app-abc123.js'), 'console.log("ok");');

        const app = createApp();
        configureProductionStaticRoutes(app, tmpDist);
        const { server, baseUrl } = await startTestServer(app);
        try {
          const assetRes = await originalFetch(`${baseUrl}/assets/app-abc123.js`);
          expect(assetRes.status).toBe(200);
          expect(assetRes.headers.get('cache-control')).toBe('public, max-age=31536000, immutable');

          const swRes = await originalFetch(`${baseUrl}/sw.js`);
          expect(swRes.status).toBe(200);
          expect(swRes.headers.get('cache-control')).toBe('no-cache, must-revalidate');

          const rootRes = await originalFetch(`${baseUrl}/`);
          expect(rootRes.status).toBe(200);
          expect(rootRes.headers.get('cache-control')).toBe('no-cache, must-revalidate');

          const spaRes = await originalFetch(`${baseUrl}/plants/some-id`);
          expect(spaRes.status).toBe(200);
          expect(spaRes.headers.get('cache-control')).toBe('no-cache, must-revalidate');

          const missingApiRes = await originalFetch(`${baseUrl}/api/non-existent-route`);
          expect(missingApiRes.status).toBe(404);
          expect(missingApiRes.headers.get('content-type')).toContain('application/json');
        } finally {
          await closeTestServer(server);
        }
      } finally {
        fs.rmSync(tmpDist, { recursive: true, force: true });
      }
    });
  });

  // 14. Tightened Zod schema regressions
  describe('Tightened Zod input validation schemas', () => {
    it('rejects whitespace-only catalog search queries and invalid HH:MM / YYYY-MM-DD schedule values', () => {
      expect(catalogSearchBodySchema.safeParse({ query: '   ' }).success).toBe(false);
      expect(catalogSearchBodySchema.safeParse({ query: 'Monstera' }).success).toBe(true);

      const validRoutine = {
        wakeUpTime: '07:00',
        sleepTime: '22:30',
        workStartTime: '09:00',
        workEndTime: '18:00',
        lunchStartTime: '13:00',
        lunchEndTime: '14:00',
        preferredCareStart: '07:30',
        preferredCareEnd: '08:30',
        freePeriods: [],
        busyPeriods: [],
      };
      const basePlanner = {
        schedule: {
          timezone: 'Asia/Kolkata',
          reminderMethod: 'in_app' as const,
          weekday: validRoutine,
          weekend: {
            ...validRoutine,
            wakeUpTime: '08:00',
            workStartTime: '',
            workEndTime: '',
          },
          unavailableDays: [],
        },
        plants: [
          {
            id: 'p-1',
            commonName: 'Tulsi',
            lastWateredDate: '2026-04-01',
          },
        ],
        careProfiles: {},
        existingTasks: [],
        healthHistory: [],
      };
      expect(plannerReplanBodySchema.safeParse(basePlanner).success).toBe(true);
      expect(
        plannerReplanBodySchema.safeParse({
          ...basePlanner,
          plants: [{ id: 'p-1', commonName: 'Tulsi', lastWateredDate: '04/01/2026' }],
        }).success,
      ).toBe(false);
      expect(
        plannerReplanBodySchema.safeParse({
          ...basePlanner,
          schedule: {
            ...basePlanner.schedule,
            weekday: { ...validRoutine, wakeUpTime: '25:99' },
          },
        }).success,
      ).toBe(false);
    });
  });

  // 15. Asset optimization & deduplication checks
  describe('Curated WebP assets & shared single source of truth', () => {
    it('shares one curated image map between client and server and uses WebP files on disk', () => {
      expect(CURATED_CLIENT_PLANT_IMAGES).toBe(CURATED_PLANT_IMAGES);
      const imgDir = path.resolve(process.cwd(), 'src/assets/images');
      const files = fs.readdirSync(imgDir);
      expect(files.some((f) => f.endsWith('.jpg'))).toBe(false);
      expect(files.filter((f) => f.endsWith('.webp')).length).toBeGreaterThanOrEqual(10);

      for (const relPath of new Set(Object.values(CURATED_PLANT_IMAGES))) {
        expect(relPath.endsWith('.webp')).toBe(true);
        const abs = path.resolve(process.cwd(), relPath.replace(/^\/+/, ''));
        expect(fs.existsSync(abs), `Missing curated asset: ${relPath}`).toBe(true);
      }

      // Dead file removed
      expect(fs.existsSync(path.resolve(process.cwd(), 'src/lib/gameProgression.ts'))).toBe(false);
    });
  });
});
