import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../server.ts';
import { clearAuthTokenCacheForTests } from '../server/auth.ts';
import { resetRateLimitersForTests } from '../server/security.ts';
import {
  clearSignedPhotoUrlCache,
  getSignedPlantPhotoUrl,
  StorageAccessDeniedError,
} from '../src/lib/plantPhotoStorage.ts';

const realFetch = globalThis.fetch;

const USER_A = '11111111-1111-4111-8111-111111111111';
const USER_B = '22222222-2222-4222-8222-222222222222';
const TOKEN_A = 'jwt-token-user-a-valid';
const TOKEN_B = 'jwt-token-user-b-valid';

async function startTestServer() {
  const app = createApp();
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address();
  const port = typeof addr === 'object' && addr ? addr.port : 0;
  return {
    port,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

describe('Private Storage Isolation, Data Export & Self-Service Account Deletion', () => {
  const originalSupabaseUrl = process.env.SUPABASE_URL;
  const originalSupabaseAnon = process.env.SUPABASE_ANON_KEY;
  const originalAppUrl = process.env.APP_URL;

  beforeEach(() => {
    process.env.SUPABASE_URL = 'https://privacy-test.supabase.co';
    process.env.SUPABASE_ANON_KEY = 'anon-public-key-only';
    process.env.APP_URL = 'https://plantify.example.com';
    clearAuthTokenCacheForTests();
    clearSignedPhotoUrlCache();
    resetRateLimitersForTests();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    process.env.SUPABASE_URL = originalSupabaseUrl;
    process.env.SUPABASE_ANON_KEY = originalSupabaseAnon;
    process.env.APP_URL = originalAppUrl;
  });

  it("blocks User A from reading User B's private photo path and signs User A's own path for 1 hour", async () => {
    let storageSignCalled = 0;

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.startsWith('http://127.0.0.1:')) {
        return realFetch(input, init);
      }

      const headers = new Headers(init?.headers);
      const auth = headers.get('Authorization') || '';
      const apiKey = headers.get('apikey') || '';

      // Must never use any service role key — only anon key + caller token
      expect(apiKey).toBe('anon-public-key-only');

      if (url.includes('/auth/v1/user')) {
        if (auth === `Bearer ${TOKEN_A}`) {
          return new Response(
            JSON.stringify({ id: USER_A, email: 'user-a@example.com' }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        if (auth === `Bearer ${TOKEN_B}`) {
          return new Response(
            JSON.stringify({ id: USER_B, email: 'user-b@example.com' }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        return new Response(JSON.stringify({ message: 'Invalid JWT' }), { status: 401 });
      }

      if (url.includes('/storage/v1/object/sign/plant-photos/')) {
        storageSignCalled += 1;
        const parsedBody = JSON.parse(String(init?.body || '{}')) as { expiresIn?: number };
        expect(parsedBody.expiresIn).toBe(3600);
        return new Response(
          JSON.stringify({
            signedURL: `/object/sign/plant-photos/${USER_A}/plants/tulsi-1.jpg?token=short-lived-sig`,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }

      return new Response('Not Found', { status: 404 });
    });

    const srv = await startTestServer();
    try {
      const userBPhotoPath = `${USER_B}/plants/monstera-secret.jpg`;
      const userAPhotoPath = `${USER_A}/plants/tulsi-1.jpg`;

      // 1. User A attempting to sign User B's photo path is blocked with 403
      const forbiddenRes = await realFetch(
        `http://127.0.0.1:${srv.port}/api/storage/signed-url?path=${encodeURIComponent(userBPhotoPath)}`,
        {
          headers: { Authorization: `Bearer ${TOKEN_A}` },
        },
      );
      expect(forbiddenRes.status).toBe(403);
      const forbiddenJson = (await forbiddenRes.json()) as {
        ok: boolean;
        error?: { code?: string };
      };
      expect(forbiddenJson.ok).toBe(false);
      expect(forbiddenJson.error?.code).toBe('FORBIDDEN_STORAGE_PATH');
      expect(storageSignCalled).toBe(0);

      // 2. Traversal attempt trying to escape User A's folder into User B's folder is rejected
      const traversalRes = await realFetch(
        `http://127.0.0.1:${srv.port}/api/storage/signed-url?path=${encodeURIComponent(
          `${USER_A}/../${USER_B}/plants/monstera-secret.jpg`,
        )}`,
        {
          headers: { Authorization: `Bearer ${TOKEN_A}` },
        },
      );
      expect(traversalRes.status).toBe(400);
      expect(storageSignCalled).toBe(0);

      // 3. Client helper also enforces per-user folder isolation
      await expect(
        getSignedPlantPhotoUrl(userBPhotoPath, { userId: USER_A }),
      ).rejects.toBeInstanceOf(StorageAccessDeniedError);

      // 4. User A can sign their own photo path with a 1-hour (3600s) signed URL
      const okRes = await realFetch(
        `http://127.0.0.1:${srv.port}/api/storage/signed-url?path=${encodeURIComponent(userAPhotoPath)}`,
        {
          headers: { Authorization: `Bearer ${TOKEN_A}` },
        },
      );
      expect(okRes.status).toBe(200);
      const okJson = (await okRes.json()) as {
        ok: boolean;
        data?: { path: string; signedUrl: string; expiresIn: number };
      };
      expect(okJson.ok).toBe(true);
      expect(okJson.data?.path).toBe(userAPhotoPath);
      expect(okJson.data?.expiresIn).toBe(3600);
      expect(okJson.data?.signedUrl).toContain('https://privacy-test.supabase.co/storage/v1/object/sign/plant-photos/');
      expect(storageSignCalled).toBe(1);
    } finally {
      await srv.close();
    }

    // 5. Verify SQL migration enforces private bucket + per-user folder RLS policies
    const sql = fs.readFileSync(path.resolve(process.cwd(), 'docs/SUPABASE_SCHEMA.sql'), 'utf8');
    expect(sql).toMatch(/insert into storage\.buckets[\s\S]*'plant-photos'[\s\S]*false/i);
    expect(sql).toMatch(/create policy "Users can read their own plant photos"[\s\S]*on storage\.objects[\s\S]*for select[\s\S]*\(storage\.foldername\(name\)\)\[1\] = auth\.uid\(\)::text/i);
    expect(sql).toMatch(/create policy "Users can upload their own plant photos"[\s\S]*on storage\.objects[\s\S]*for insert[\s\S]*\(storage\.foldername\(name\)\)\[1\] = auth\.uid\(\)::text/i);
    expect(sql).toMatch(/create policy "Users can delete their own plant photos"[\s\S]*on storage\.objects[\s\S]*for delete[\s\S]*\(storage\.foldername\(name\)\)\[1\] = auth\.uid\(\)::text/i);
  });

  it("exports only the logged-in user's rows and removes that user's storage files and rows on account deletion", async () => {
    // Simulated multi-user Supabase tables (with ON DELETE CASCADE from auth.users) + private storage
    const db = {
      users: new Set<string>([USER_A, USER_B]),
      profiles: [
        { id: USER_A, full_name: 'Asha', caretaker_name: 'Rohan', caretaker_phone: '+919999999999' },
        { id: USER_B, full_name: 'Vikram', caretaker_name: 'Meera', caretaker_phone: '+918888888888' },
      ],
      plants: [
        {
          id: 'plant-a1',
          user_id: USER_A,
          name: 'Holy Basil',
          image_url: `${USER_A}/plants/tulsi-1.jpg`,
          frequency_days: 3,
        },
        {
          id: 'plant-b1',
          user_id: USER_B,
          name: 'Snake Plant',
          image_url: `${USER_B}/plants/snake-1.jpg`,
          frequency_days: 14,
        },
      ],
      plant_knowledge_chunks: [
        { id: 'chunk-a1', user_id: USER_A, plant_id: 'plant-a1', content: 'Asha tulsi note' },
        { id: 'chunk-b1', user_id: USER_B, plant_id: 'plant-b1', content: 'Vikram snake note' },
      ],
      plant_care_guides_cache: [
        { id: 'guide-a1', user_id: USER_A, plant_key: 'tulsi', common_name: 'Tulsi' },
        { id: 'guide-b1', user_id: USER_B, plant_key: 'snake', common_name: 'Snake Plant' },
      ],
      gemini_daily_usage: [
        { user_id: USER_A, usage_date: '2026-12-13', request_count: 4 },
        { user_id: USER_B, usage_date: '2026-12-13', request_count: 2 },
      ],
      storageObjects: new Set<string>([
        `${USER_A}/plants/tulsi-1.jpg`,
        `${USER_A}/health/leaf-spot.jpg`,
        `${USER_B}/plants/snake-1.jpg`,
      ]),
    };

    const resolveUidFromAuth = (authHeader: string): string | null => {
      if (authHeader === `Bearer ${TOKEN_A}` && db.users.has(USER_A)) return USER_A;
      if (authHeader === `Bearer ${TOKEN_B}` && db.users.has(USER_B)) return USER_B;
      return null;
    };

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.startsWith('http://127.0.0.1:')) {
        return realFetch(input, init);
      }

      const headers = new Headers(init?.headers);
      const auth = headers.get('Authorization') || '';
      const apiKey = headers.get('apikey') || '';
      expect(apiKey).toBe('anon-public-key-only');

      const callerUid = resolveUidFromAuth(auth);
      if (!callerUid) {
        return new Response(JSON.stringify({ message: 'Unauthorized' }), { status: 401 });
      }

      if (url.includes('/auth/v1/user')) {
        return new Response(
          JSON.stringify({
            id: callerUid,
            email: callerUid === USER_A ? 'user-a@example.com' : 'user-b@example.com',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }

      // RLS-scoped table exports
      if (url.includes('/rest/v1/profiles')) {
        return new Response(
          JSON.stringify(db.profiles.filter((r) => r.id === callerUid)),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.includes('/rest/v1/plants')) {
        return new Response(
          JSON.stringify(db.plants.filter((r) => r.user_id === callerUid)),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.includes('/rest/v1/plant_knowledge_chunks')) {
        return new Response(
          JSON.stringify(db.plant_knowledge_chunks.filter((r) => r.user_id === callerUid)),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.includes('/rest/v1/plant_care_guides_cache')) {
        return new Response(
          JSON.stringify(db.plant_care_guides_cache.filter((r) => r.user_id === callerUid)),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.includes('/rest/v1/gemini_daily_usage')) {
        return new Response(
          JSON.stringify(db.gemini_daily_usage.filter((r) => r.user_id === callerUid)),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }

      // RLS-scoped Storage list
      if (url.includes('/storage/v1/object/list/plant-photos')) {
        const body = JSON.parse(String(init?.body || '{}')) as { prefix?: string };
        const prefix = (body.prefix || '').replace(/\/+$/, '');
        if (!prefix.startsWith(callerUid)) {
          return new Response(JSON.stringify({ message: 'RLS denied' }), { status: 403 });
        }
        const entries: Array<{ name: string; id: string | null; metadata: Record<string, unknown> | null }> = [];
        for (const full of db.storageObjects) {
          if (full.startsWith(`${prefix}/`)) {
            const remainder = full.slice(prefix.length + 1);
            if (!remainder.includes('/')) {
              entries.push({ name: remainder, id: `obj-${remainder}`, metadata: { size: 1234 } });
            }
          }
        }
        return new Response(JSON.stringify(entries), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }

      // RLS-scoped Storage delete
      if (url.includes('/storage/v1/object/plant-photos') && init?.method === 'DELETE') {
        const body = JSON.parse(String(init?.body || '{}')) as { prefixes?: string[] };
        for (const p of body.prefixes || []) {
          if (!p.startsWith(`${callerUid}/`)) {
            return new Response(JSON.stringify({ message: 'Forbidden delete' }), { status: 403 });
          }
          db.storageObjects.delete(p);
        }
        return new Response(JSON.stringify({ deleted: body.prefixes || [] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }

      // SECURITY DEFINER delete_my_account() RPC simulating ON DELETE CASCADE from auth.users
      if (url.includes('/rest/v1/rpc/delete_my_account') && init?.method === 'POST') {
        db.users.delete(callerUid);
        db.profiles = db.profiles.filter((r) => r.id !== callerUid);
        db.plants = db.plants.filter((r) => r.user_id !== callerUid);
        db.plant_knowledge_chunks = db.plant_knowledge_chunks.filter((r) => r.user_id !== callerUid);
        db.plant_care_guides_cache = db.plant_care_guides_cache.filter((r) => r.user_id !== callerUid);
        db.gemini_daily_usage = db.gemini_daily_usage.filter((r) => r.user_id !== callerUid);
        return new Response(null, { status: 204 });
      }

      return new Response('Not Found', { status: 404 });
    });

    const srv = await startTestServer();
    try {
      // 1. Export My Data returns ONLY User A's rows and private photo paths as a JSON download
      const exportRes = await realFetch(`http://127.0.0.1:${srv.port}/api/account/export`, {
        headers: { Authorization: `Bearer ${TOKEN_A}` },
      });
      expect(exportRes.status).toBe(200);
      expect(exportRes.headers.get('content-disposition')).toMatch(
        /^attachment; filename="plantify-data-export-\d{4}-\d{2}-\d{2}\.json"$/,
      );
      const exported = (await exportRes.json()) as {
        account: { id: string; email: string };
        plants: Array<{ user_id: string }>;
        photoPaths: string[];
      };
      expect(exported.account.id).toBe(USER_A);
      expect(exported.plants).toHaveLength(1);
      expect(exported.plants[0].user_id).toBe(USER_A);
      expect(exported.photoPaths).toEqual([
        `${USER_A}/health/leaf-spot.jpg`,
        `${USER_A}/plants/tulsi-1.jpg`,
      ]);

      // 2. Delete My Account rejects wrong confirmation string
      const badConfirmRes = await realFetch(`http://127.0.0.1:${srv.port}/api/account/delete`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${TOKEN_A}`,
          Origin: 'https://plantify.example.com',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ confirmation: 'delete' }),
      });
      expect(badConfirmRes.status).toBe(400);
      expect(db.plants.some((p) => p.user_id === USER_A)).toBe(true);

      // 3. Delete My Account with exact "DELETE" removes User A's storage files AND all DB rows
      const delRes = await realFetch(`http://127.0.0.1:${srv.port}/api/account/delete`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${TOKEN_A}`,
          Origin: 'https://plantify.example.com',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ confirmation: 'DELETE' }),
      });
      expect(delRes.status).toBe(200);
      const delJson = (await delRes.json()) as {
        ok: boolean;
        data?: { deletedUserId: string; deletedStorageFilesCount: number; accountDeleted: boolean };
      };
      expect(delJson.ok).toBe(true);
      expect(delJson.data).toEqual({
        deletedUserId: USER_A,
        deletedStorageFilesCount: 2,
        accountDeleted: true,
      });

      // User A's rows and storage files are completely gone
      expect(db.users.has(USER_A)).toBe(false);
      expect(db.profiles.filter((r) => r.id === USER_A)).toHaveLength(0);
      expect(db.plants.filter((r) => r.user_id === USER_A)).toHaveLength(0);
      expect(db.plant_knowledge_chunks.filter((r) => r.user_id === USER_A)).toHaveLength(0);
      expect(db.plant_care_guides_cache.filter((r) => r.user_id === USER_A)).toHaveLength(0);
      expect(db.gemini_daily_usage.filter((r) => r.user_id === USER_A)).toHaveLength(0);
      expect(Array.from(db.storageObjects).filter((p) => p.startsWith(`${USER_A}/`))).toHaveLength(0);

      // User B's rows and storage files remain completely untouched
      expect(db.users.has(USER_B)).toBe(true);
      expect(db.profiles.filter((r) => r.id === USER_B)).toHaveLength(1);
      expect(db.plants.filter((r) => r.user_id === USER_B)).toHaveLength(1);
      expect(db.storageObjects.has(`${USER_B}/plants/snake-1.jpg`)).toBe(true);
    } finally {
      await srv.close();
    }

    // 4. Verify SQL migration defines SECURITY DEFINER delete_my_account() + ON DELETE CASCADE
    const sql = fs.readFileSync(path.resolve(process.cwd(), 'docs/SUPABASE_SCHEMA.sql'), 'utf8');
    expect(sql).toMatch(
      /create or replace function public\.delete_my_account\(\)[\s\S]*security definer[\s\S]*set search_path = public, auth[\s\S]*delete from auth\.users where id = v_uid;/i,
    );
    expect(sql).toMatch(/revoke all on function public\.delete_my_account\(\) from public;/i);
    expect(sql).toMatch(/grant execute on function public\.delete_my_account\(\) to authenticated;/i);
    const cascadeMatches = sql.match(/references auth\.users\(id\) on delete cascade/gi) || [];
    expect(cascadeMatches.length).toBeGreaterThanOrEqual(5);
  });
});
