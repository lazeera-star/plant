import http from 'node:http';
import { describe, expect, it } from 'vitest';
import { createApp } from '../server.ts';

async function withServer<T>(fn: (baseUrl: string) => Promise<T>): Promise<T> {
  process.env.NODE_ENV = 'test';
  const app = createApp();
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address() as { port: number };
  try {
    return await fn(`http://127.0.0.1:${addr.port}`);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

describe('API JSON Routing Safeguards', () => {
  it('returns JSON 404 { ok: false, error: { code: "not_found" } } for unknown /api paths', async () => {
    await withServer(async (baseUrl) => {
      for (const target of ['/api/does-not-exist', '/api']) {
        const resp = await fetch(`${baseUrl}${target}`, {
          method: 'GET',
          headers: { Accept: 'application/json' },
        });
        expect(resp.status).toBe(404);
        expect((resp.headers.get('content-type') || '').toLowerCase()).toContain('application/json');
        const body = (await resp.json()) as { ok?: boolean; error?: { code?: string } };
        expect(body.ok).toBe(false);
        expect(body.error?.code).toBe('not_found');
      }
    });
  });

  it('returns JSON 401 (never HTML) for POST /api/ai/care-guide when logged out', async () => {
    await withServer(async (baseUrl) => {
      const resp = await fetch(`${baseUrl}/api/ai/care-guide`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify({ commonName: 'Aloe Vera', language: 'en' }),
      });
      expect(resp.status).toBe(401);
      const contentType = (resp.headers.get('content-type') || '').toLowerCase();
      expect(contentType).toContain('application/json');
      expect(contentType).not.toContain('text/html');
      const body = (await resp.json()) as { ok?: boolean; error?: { code?: string } };
      expect(body.ok).toBe(false);
      expect(body.error?.code).toBe('UNAUTHORIZED');
    });
  });
});
