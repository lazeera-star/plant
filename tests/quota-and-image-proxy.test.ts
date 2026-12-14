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

import { createApp } from '../server.ts';
import { clearAuthTokenCacheForTests } from '../server/auth.ts';
import { clearServerExplainCache } from '../server/gemini.ts';
import {
  configureGeminiQuotaForTests,
  resetGeminiQuotaForTests,
} from '../server/geminiQuota.ts';
import { fetchSafeAllowlistedImage, ImageProxyError } from '../server/imageProxy.ts';
import { resetRateLimitersForTests } from '../server/security.ts';

describe('Daily Gemini Quota & Hardened Image Proxy', () => {
  const origEnv = { ...process.env };
  const realFetch = globalThis.fetch;

  beforeEach(() => {
    process.env.NODE_ENV = 'test';
    process.env.SUPABASE_URL = 'https://quota-test.supabase.co';
    process.env.SUPABASE_ANON_KEY = 'test-anon-key';
    process.env.GEMINI_API_KEY = 'test-gemini-key';
    geminiMock.generateContent.mockReset();
    clearAuthTokenCacheForTests();
    clearServerExplainCache();
    resetGeminiQuotaForTests();
    resetRateLimitersForTests();
  });

  afterEach(() => {
    process.env = { ...origEnv };
    vi.restoreAllMocks();
    clearAuthTokenCacheForTests();
    clearServerExplainCache();
    resetGeminiQuotaForTests();
    resetRateLimitersForTests();
  });

  it('blocks Gemini calls with HTTP 429 after the per-user daily quota limit is reached', async () => {
    let atomicDbCount = 0;
    const DAILY_LIMIT = 2;

    configureGeminiQuotaForTests({
      userDailyLimit: DAILY_LIMIT,
      globalDailyLimit: 50,
      fetcher: async (input, init) => {
        const url = String(input);
        if (url.endsWith('/rest/v1/rpc/consume_gemini_daily_quota')) {
          const body = JSON.parse(String(init?.body || '{}')) as { p_daily_limit?: number };
          const limit = body.p_daily_limit ?? DAILY_LIMIT;
          if (atomicDbCount < limit) {
            atomicDbCount += 1;
            return new Response(
              JSON.stringify([
                {
                  allowed: true,
                  current_count: atomicDbCount,
                  daily_limit: limit,
                  reset_at: new Date(Date.now() + 3600_000).toISOString(),
                },
              ]),
              { status: 200, headers: { 'Content-Type': 'application/json' } },
            );
          }
          return new Response(
            JSON.stringify([
              {
                allowed: false,
                current_count: atomicDbCount,
                daily_limit: limit,
                reset_at: new Date(Date.now() + 3600_000).toISOString(),
              },
            ]),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        return realFetch(input, init);
      },
    });

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      if (url === 'https://quota-test.supabase.co/auth/v1/user') {
        return new Response(
          JSON.stringify({ id: 'uid-quota-1', email: 'quota@example.com' }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return realFetch(input, init);
    });

    geminiMock.generateContent.mockResolvedValue({
      text: 'Water when the top inch of soil feels dry.',
    });

    const app = createApp();
    expect(app.get('trust proxy')).toBe(1);

    const server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const port = (server.address() as { port: number }).port;

    try {
      const makeCall = (topic: string) =>
        realFetch(`http://127.0.0.1:${port}/api/ai/explain`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: 'Bearer quota-user-token',
          },
          body: JSON.stringify({ topic, language: 'en' }),
        });

      const r1 = await makeCall('Why do monstera leaves yellow');
      expect(r1.status).toBe(200);

      const r2 = await makeCall('How much sun does tulsi need');
      expect(r2.status).toBe(200);

      // 3rd call exceeds daily limit of 2 and must be blocked with friendly 429 before hitting Gemini
      const callsBeforeBlock = geminiMock.generateContent.mock.calls.length;
      const r3 = await makeCall('How to prune jade plant');
      expect(r3.status).toBe(429);
      expect(Number(r3.headers.get('retry-after'))).toBeGreaterThan(0);

      const body = (await r3.json()) as {
        ok: boolean;
        error?: { code?: string; message?: string };
      };
      expect(body.ok).toBe(false);
      expect(body.error?.code).toBe('DAILY_QUOTA_EXCEEDED');
      expect(body.error?.message?.toLowerCase()).toContain('daily ai limit');
      expect(geminiMock.generateContent.mock.calls.length).toBe(callsBeforeBlock);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it('rejects non-allowlisted hosts, private IPs, and cross-host redirects on /api/plants/image', async () => {
    const outboundSpy = vi.fn();

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      if (url === 'https://quota-test.supabase.co/auth/v1/user') {
        return new Response(
          JSON.stringify({ id: 'uid-img-1', email: 'img@example.com' }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      outboundSpy(url);
      return realFetch(input, init);
    });

    const app = createApp();
    const server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const port = (server.address() as { port: number }).port;

    try {
      // Unauthenticated call must get 401
      const noAuth = await realFetch(
        `http://127.0.0.1:${port}/api/plants/image?url=${encodeURIComponent('https://upload.wikimedia.org/wikipedia/commons/a/a1/Test.jpg')}`,
      );
      expect(noAuth.status).toBe(401);

      // Non-allowlisted host & private/local IP URLs must be rejected with 403 and zero outbound fetches
      const blockedUrls = [
        'https://evil.example.com/plant.jpg',
        'https://127.0.0.1/secret.jpg',
        'http://169.254.169.254/latest/meta-data/',
        'https://localhost/internal.png',
      ];

      for (const badUrl of blockedUrls) {
        const resp = await realFetch(
          `http://127.0.0.1:${port}/api/plants/image?url=${encodeURIComponent(badUrl)}`,
          { headers: { Authorization: 'Bearer img-user-token' } },
        );
        expect(resp.status).toBe(403);
        const json = (await resp.json()) as { ok: boolean; error?: { code?: string } };
        expect(json.ok).toBe(false);
        expect(json.error?.code).toBeTruthy();
      }
      expect(outboundSpy).not.toHaveBeenCalled();

      // Cross-host redirect from allowlisted host to another host must also be blocked
      await expect(
        fetchSafeAllowlistedImage(
          'https://upload.wikimedia.org/wikipedia/commons/a/a1/Redirect.jpg',
          {
            dnsLookup: async () => [{ address: '208.80.154.240', family: 4 }],
            fetcher: async () =>
              new Response(null, {
                status: 302,
                headers: { Location: 'https://evil.example.com/steal.jpg' },
              }),
          },
        ),
      ).rejects.toSatisfy(
        (err: unknown) => err instanceof ImageProxyError && err.statusCode === 403,
      );
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});
