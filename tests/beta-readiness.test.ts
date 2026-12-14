import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../server';
import {
  DEFAULT_GLOBAL_DAILY_GEMINI_LIMIT,
  DEFAULT_USER_DAILY_GEMINI_LIMIT,
} from '../server/geminiQuota';
import { normalizeInviteCode } from '../server/invites';

async function sendLocalJson(
  server: http.Server,
  method: 'GET' | 'POST',
  routePath: string,
  body?: unknown,
  headers: Record<string, string> = {},
): Promise<{ status: number; contentType: string; json: any }> {
  const addr = server.address() as AddressInfo;
  const payload = body !== undefined ? JSON.stringify(body) : undefined;

  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        hostname: '127.0.0.1',
        port: addr.port,
        path: routePath,
        method,
        headers: {
          Accept: 'application/json',
          ...(payload ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) } : {}),
          ...headers,
        },
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk) => chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)));
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          let parsed: any = null;
          try {
            parsed = text ? JSON.parse(text) : null;
          } catch {
            parsed = text;
          }
          resolve({
            status: res.statusCode ?? 0,
            contentType: String(res.headers['content-type'] ?? ''),
            json: parsed,
          });
        });
      },
    );
    req.on('error', reject);
    if (payload) req.write(payload);
    req.end();
  });
}

describe('Closed beta readiness: invites, quotas, privacy, and health', () => {
  const originalEnv = { ...process.env };
  const originalFetch = globalThis.fetch;
  let server: http.Server | null = null;

  beforeEach(async () => {
    process.env.SUPABASE_URL = 'https://example-beta.supabase.co';
    process.env.SUPABASE_ANON_KEY = 'anon-key-beta-test';
    process.env.APP_URL = 'https://plantify-beta.example.com';

    const app = createApp();
    server = await new Promise<http.Server>((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
  });

  afterEach(async () => {
    if (server) {
      await new Promise<void>((resolve) => server!.close(() => resolve()));
      server = null;
    }
    process.env = { ...originalEnv };
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  it('uses tight closed-beta default Gemini daily quotas (30/user, 300/global)', () => {
    expect(DEFAULT_USER_DAILY_GEMINI_LIMIT).toBe(30);
    expect(DEFAULT_GLOBAL_DAILY_GEMINI_LIMIT).toBe(300);
  });

  it('normalizes invite codes consistently', () => {
    expect(normalizeInviteCode('  plant-fern-7429  ')).toBe('PLANT-FERN-7429');
  });

  it('docs/BETA.sql defines invites (no client policies, 10 SQL-random codes), gemini_usage, app_settings, plant_catalog, and verification queries', () => {
    const sqlPath = path.resolve(process.cwd(), 'docs/BETA.sql');
    expect(fs.existsSync(sqlPath)).toBe(true);
    const sql = fs.readFileSync(sqlPath, 'utf8');

    // Never drops tables/columns, truncates, or uses service_role
    expect(sql).not.toMatch(/drop\s+table/i);
    expect(sql).not.toMatch(/drop\s+column/i);
    expect(sql).not.toMatch(/^\s*truncate\s+/im);
    expect(sql).not.toMatch(/service_role/i);
    // Does not recreate existing profiles or plants tables
    expect(sql).not.toMatch(/create\s+table\s+(if\s+not\s+exists\s+)?public\.(profiles|plants)\b/i);

    // Invites: RLS on, NO client policies, fixed search_path, 10 SQL-generated random codes
    expect(sql).toMatch(/create table if not exists public\.invites/i);
    expect(sql).toMatch(/alter table public\.invites enable row level security/i);
    expect(sql).not.toMatch(/create policy[^;]*\bon public\.invites\b/i);
    expect(sql).toMatch(/create or replace function public\.check_beta_invite_code/i);
    expect(sql).toMatch(/create or replace function public\.redeem_beta_invite_code/i);
    expect(sql).toMatch(/gen_random_uuid\(\)/i);
    expect(sql).toMatch(/10\s*-\s*existing\.cnt/i);
    expect(sql).toMatch(/on conflict\s*\(code\)\s*do nothing/i);

    // gemini_usage + atomic SECURITY DEFINER increment with set search_path = ''
    expect(sql).toMatch(/create table if not exists public\.gemini_usage/i);
    expect(sql).toMatch(/unique\s*\(user_id,\s*day\)/i);
    expect(sql).toMatch(/create or replace function public\.increment_gemini_usage/i);
    expect(sql).toMatch(/consume_gemini_daily_quota\s*\(\s*p_daily_limit\s+integer\s+default\s+30\s*\)/i);
    expect(sql).toMatch(/set search_path = ''/i);

    // Read-only authenticated tables
    expect(sql).toMatch(/create table if not exists public\.app_settings/i);
    expect(sql).toMatch(/create table if not exists public\.plant_catalog/i);

    // Verification queries at the end
    expect(sql).toMatch(/relrowsecurity/i);
    expect(sql).toMatch(/from pg_policies/i);
    expect(sql).toMatch(/uses_auth_uid/i);
  });

  it('GET /api/health returns JSON 200 without requiring auth', async () => {
    const res = await sendLocalJson(server!, 'GET', '/api/health');
    expect(res.status).toBe(200);
    expect(res.contentType).toMatch(/application\/json/i);
    expect(res.json.ok).toBe(true);
  });

  it('POST /api/auth/signup rejects invalid or already-used invite codes with 403', async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(
      new Response(JSON.stringify(false), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const res = await sendLocalJson(server!, 'POST', '/api/auth/signup', {
      email: 'friend@example.com',
      password: 'super-safe-password',
      displayName: 'Asha',
      inviteCode: 'PLANT-FAKE-0000',
    });

    expect(res.status).toBe(403);
    expect(res.json.ok).toBe(false);
    expect(res.json.error?.code).toBe('INVALID_INVITE_CODE');
    // Must stop before calling Supabase /auth/v1/signup
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(String(fetchMock.mock.calls[0][0])).toContain('/rest/v1/rpc/check_beta_invite_code');
  });

  it('POST /api/auth/signup verifies invite code on server, signs up, and redeems code', async () => {
    const fetchMock = vi
      .fn()
      // 1) check_beta_invite_code -> true
      .mockResolvedValueOnce(
        new Response(JSON.stringify(true), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
      )
      // 2) /auth/v1/signup -> returns session
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            access_token: 'test-access-token',
            refresh_token: 'test-refresh-token',
            user: { id: 'user-beta-1', email: 'friend@example.com' },
          }),
          {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          },
        ),
      )
      // 3) redeem_beta_invite_code -> true
      .mockResolvedValueOnce(
        new Response(JSON.stringify(true), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
      );
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const res = await sendLocalJson(server!, 'POST', '/api/auth/signup', {
      email: 'friend@example.com',
      password: 'super-safe-password',
      displayName: 'Asha',
      inviteCode: 'plant-fern-7429',
    });

    expect(res.status).toBe(201);
    expect(res.json.ok).toBe(true);
    expect(res.json.data?.inviteRedeemed).toBe(true);
    expect(res.json.data?.needsEmailConfirmation).toBe(false);
    expect(res.json.data?.session?.access_token).toBe('test-access-token');
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(String(fetchMock.mock.calls[2][0])).toContain('/rest/v1/rpc/redeem_beta_invite_code');
  });

  it('POST /api/invites/redeem requires authentication (401 when logged out)', async () => {
    const res = await sendLocalJson(server!, 'POST', '/api/invites/redeem', {
      inviteCode: 'PLANT-FERN-7429',
    });

    expect(res.status).toBe(401);
    expect(res.json.ok).toBe(false);
  });

  it('returns JSON 404 for unknown /api routes', async () => {
    const res = await sendLocalJson(server!, 'GET', '/api/does-not-exist');
    expect(res.status).toBe(404);
    expect(res.contentType).toMatch(/application\/json/i);
    expect(res.json.ok).toBe(false);
    expect(res.json.error?.code).toBe('not_found');
    expect(typeof res.json.error?.message).toBe('string');
  });

  it('removes the debug panel test flag file', () => {
    const debugPanelPath = path.resolve(process.cwd(), 'src/components/ApiDebugPanel.tsx');
    expect(fs.existsSync(debugPanelPath)).toBe(false);
  });
});
