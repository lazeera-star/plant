import 'fake-indexeddb/auto';
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../server';
import {
  clearAuthTokenCacheForTests,
  verifySupabaseBearerToken,
} from '../server/auth';
import {
  findDueLocalReminders,
  notifyServiceWorkerScheduleRefresh,
} from '../src/lib/localReminders';
import {
  PlantifyOfflineDatabase,
  applyLocalTaskActionToDexie,
  mirrorOwnerCollectionsToDexie,
  prefetchNext7DaysToDexie,
} from '../src/lib/offlineDb';
import type { CareTask, UserSchedule } from '../src/types';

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
          ...(payload
            ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) }
            : {}),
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

describe('Phase 1 P0 production fixes', () => {
  const originalEnv = { ...process.env };
  const originalFetch = globalThis.fetch;
  let server: http.Server | null = null;

  beforeEach(async () => {
    clearAuthTokenCacheForTests();
    process.env.SUPABASE_URL = 'https://p0-test.supabase.co';
    process.env.SUPABASE_ANON_KEY = 'anon-key-p0-test';
    process.env.APP_URL = 'https://plantify-p0.example.com';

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
    clearAuthTokenCacheForTests();
    process.env = { ...originalEnv };
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  // -------------------------------------------------------------------------
  // P0 #1: Internal file exposure removed
  // -------------------------------------------------------------------------
  it('P0 #1: removes public/assets/aistudio internal snapshot files', () => {
    const exposedDir = path.resolve(process.cwd(), 'public/assets/aistudio');
    expect(fs.existsSync(exposedDir)).toBe(false);
  });

  // -------------------------------------------------------------------------
  // P0 #2: Node.js 22 compatibility pinned for Render
  // -------------------------------------------------------------------------
  it('P0 #2: pins Node.js 22 in package.json engines and .node-version with tsx server.ts start script', () => {
    const pkg = JSON.parse(fs.readFileSync(path.resolve(process.cwd(), 'package.json'), 'utf8'));
    expect(pkg.scripts?.start).toBe('tsx server.ts');
    expect(typeof pkg.dependencies?.tsx).toBe('string');
    expect(String(pkg.engines?.node || '')).toMatch(/22/);

    const nodeVersionPath = path.resolve(process.cwd(), '.node-version');
    expect(fs.existsSync(nodeVersionPath)).toBe(true);
    expect(fs.readFileSync(nodeVersionPath, 'utf8').trim()).toMatch(/^22\./);
  });

  // -------------------------------------------------------------------------
  // P0 #3: Google OAuth open public access (no invite blocking)
  // -------------------------------------------------------------------------
  it('P0 #3: allows new Google OAuth users on protected routes and beta-status without invite code', async () => {
    const fetchMock = vi.fn().mockImplementation(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/auth/v1/user')) {
        return new Response(
          JSON.stringify({
            id: 'google-new-user-1',
            email: 'new-gardener@gmail.com',
            email_confirmed_at: '2026-12-01T00:00:00Z',
            app_metadata: { provider: 'google', providers: ['google'] },
            identities: [{ provider: 'google' }],
            user_metadata: { full_name: 'New Gardener' },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.includes('/rest/v1/profiles') || url.includes('/rest/v1/plants')) {
        return new Response(JSON.stringify([]), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.includes('nominatim.openstreetmap.org')) {
        return new Response(
          JSON.stringify({ address: { city: 'Mumbai', state: 'Maharashtra', country: 'India' } }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response(JSON.stringify({}), { status: 404 });
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const statusRes = await sendLocalJson(server!, 'GET', '/api/auth/beta-status', undefined, {
      Authorization: 'Bearer google-new-token',
    });
    expect(statusRes.status).toBe(200);
    expect(statusRes.json.ok).toBe(true);
    expect(statusRes.json.data.authorized).toBe(true);
    expect(statusRes.json.data.isOAuthUser).toBe(true);

    // Direct call to protected API route succeeds without invite blocking
    const allowedRes = await sendLocalJson(
      server!,
      'GET',
      '/api/location/reverse?lat=19.0760&lon=72.8777',
      undefined,
      { Authorization: 'Bearer google-new-token' },
    );
    expect(allowedRes.status).toBe(200);
    expect(allowedRes.json.ok).toBe(true);
    expect(allowedRes.json.data.city).toBe('Mumbai');
  });

  it('P0 #3: preserves direct sign-in for existing authorized Google OAuth users', async () => {
    const fetchMock = vi.fn().mockImplementation(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/auth/v1/user')) {
        return new Response(
          JSON.stringify({
            id: 'google-existing-user-1',
            email: 'friend@gmail.com',
            email_confirmed_at: '2026-10-01T00:00:00Z',
            app_metadata: { provider: 'google', providers: ['google'] },
            identities: [{ provider: 'google' }],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.includes('/rest/v1/profiles')) {
        return new Response(JSON.stringify([{ id: 'google-existing-user-1' }]), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.includes('nominatim.openstreetmap.org')) {
        return new Response(
          JSON.stringify({ address: { city: 'Bengaluru', state: 'Karnataka', country: 'India' } }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response(JSON.stringify([]), { status: 200 });
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const statusRes = await sendLocalJson(server!, 'GET', '/api/auth/beta-status', undefined, {
      Authorization: 'Bearer google-existing-token',
    });
    expect(statusRes.status).toBe(200);
    expect(statusRes.json.data.authorized).toBe(true);
    expect(statusRes.json.data.reason).toBe('public_access');

    // Protected route works seamlessly
    const locRes = await sendLocalJson(
      server!,
      'GET',
      '/api/location/reverse?lat=12.9716&lon=77.5946',
      undefined,
      { Authorization: 'Bearer google-existing-token' },
    );
    expect(locRes.status).toBe(200);
    expect(locRes.json.ok).toBe(true);
    expect(locRes.json.data.city).toBe('Bengaluru');
  });

  it('P0 #3: activates a new Google OAuth user via valid invite code and safely blocks beta-cancel for existing users', async () => {
    let profileCreated = false;
    let deletedCalled = false;

    const fetchMock = vi.fn().mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes('/auth/v1/user')) {
        return new Response(
          JSON.stringify({
            id: 'google-invited-user-1',
            email: 'invited-friend@gmail.com',
            email_confirmed_at: '2026-12-10T00:00:00Z',
            app_metadata: { provider: 'google', providers: ['google'] },
            user_metadata: { full_name: 'Maya' },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.includes('/rest/v1/rpc/redeem_beta_invite_code')) {
        const body = JSON.parse(String(init?.body || '{}'));
        const ok = body.p_code === 'BETA-GOOD-1234';
        return new Response(JSON.stringify(ok), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.includes('/rest/v1/profiles') && init?.method === 'POST') {
        profileCreated = true;
        return new Response('', { status: 201 });
      }
      if (url.includes('/rest/v1/profiles') && init?.method === 'GET') {
        return new Response(JSON.stringify(profileCreated ? [{ id: 'google-invited-user-1' }] : []), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.includes('/rest/v1/rpc/delete_my_account')) {
        deletedCalled = true;
        return new Response('', { status: 204 });
      }
      return new Response(JSON.stringify([]), { status: 200 });
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    // Invalid invite code rejected
    const badRes = await sendLocalJson(
      server!,
      'POST',
      '/api/auth/beta-authorize',
      { inviteCode: 'BETA-BAD-0000' },
      { Authorization: 'Bearer google-invited-token' },
    );
    expect(badRes.status).toBe(403);
    expect(badRes.json.error?.code).toBe('INVALID_INVITE_CODE');

    // Valid invite code activates account & creates profile
    const okRes = await sendLocalJson(
      server!,
      'POST',
      '/api/auth/beta-authorize',
      { inviteCode: 'beta-good-1234' },
      { Authorization: 'Bearer google-invited-token' },
    );
    expect(okRes.status).toBe(200);
    expect(okRes.json.ok).toBe(true);
    expect(okRes.json.data.authorized).toBe(true);
    expect(profileCreated).toBe(true);

    // Existing/authorized account cannot be accidentally cancelled/deleted via beta-cancel
    const cancelRes = await sendLocalJson(
      server!,
      'POST',
      '/api/auth/beta-cancel',
      {},
      { Authorization: 'Bearer google-invited-token' },
    );
    expect(cancelRes.status).toBe(409);
    expect(cancelRes.json.error?.code).toBe('ALREADY_AUTHORIZED');
    expect(deletedCalled).toBe(false);
  });

  // -------------------------------------------------------------------------
  // P0 #4: emailVerified accuracy & graceful timeouts on Supabase Auth & Nominatim
  // -------------------------------------------------------------------------
  it('P0 #4: sets emailVerified from actual Supabase provider confirmation fields (never forced true)', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            id: 'user-unverified',
            email: 'unverified@example.com',
            email_confirmed_at: null,
            confirmed_at: null,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            id: 'user-verified',
            email: 'verified@example.com',
            email_confirmed_at: '2026-12-01T10:00:00Z',
            confirmed_at: null,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      );
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const unverified = await verifySupabaseBearerToken('token-unverified');
    expect(unverified?.emailVerified).toBe(false);

    const verified = await verifySupabaseBearerToken('token-verified');
    expect(verified?.emailVerified).toBe(true);
  });

  it('P0 #4: handles Supabase Auth timeout gracefully with 503 AUTH_SERVICE_TIMEOUT', async () => {
    const abortErr = new Error('The operation was aborted');
    abortErr.name = 'AbortError';
    globalThis.fetch = vi.fn().mockRejectedValueOnce(abortErr) as unknown as typeof fetch;

    const res = await sendLocalJson(server!, 'GET', '/api/location/reverse?lat=12.97&lon=77.59', undefined, {
      Authorization: 'Bearer slow-auth-token',
    });
    expect(res.status).toBe(503);
    expect(res.json.ok).toBe(false);
    expect(res.json.error?.code).toBe('AUTH_SERVICE_TIMEOUT');
    expect(res.json.error?.retryable).toBe(true);
  });

  it('P0 #4: handles Nominatim reverse-geocode timeout gracefully with 504 LOCATION_TIMEOUT', async () => {
    const abortErr = new Error('The operation was aborted');
    abortErr.name = 'AbortError';
    globalThis.fetch = vi.fn().mockImplementation(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/auth/v1/user')) {
        return new Response(
          JSON.stringify({
            id: 'user-geo-1',
            email: 'geo@example.com',
            email_confirmed_at: '2026-12-01T00:00:00Z',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.includes('nominatim.openstreetmap.org')) {
        throw abortErr;
      }
      return new Response('{}', { status: 404 });
    }) as unknown as typeof fetch;

    const res = await sendLocalJson(server!, 'GET', '/api/location/reverse?lat=12.97&lon=77.59', undefined, {
      Authorization: 'Bearer geo-token',
    });
    expect(res.status).toBe(504);
    expect(res.json.ok).toBe(false);
    expect(res.json.error?.code).toBe('LOCATION_TIMEOUT');
    expect(res.json.error?.retryable).toBe(true);
  });

  // -------------------------------------------------------------------------
  // P0 #5: Offline reminders, Dexie scheduledReminders sync & Holiday mode
  // -------------------------------------------------------------------------
  it('P0 #5: updates Dexie scheduledReminders on Done/Snooze 1h and pauses reminders during Holiday Mode', async () => {
    const db = new PlantifyOfflineDatabase(`plantify_p0_rem_${Date.now()}`);
    await db.open();

    const uid = 'uid_holiday_test';
    const schedule: UserSchedule = {
      ownerId: uid,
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
        lunchEndTime: '13:45',
        preferredCareStart: '07:30',
        preferredCareEnd: '08:30',
        freePeriods: [],
        busyPeriods: [],
      },
      weekend: {
        wakeUpTime: '08:00',
        sleepTime: '23:00',
        workStartTime: '',
        workEndTime: '',
        lunchStartTime: '13:00',
        lunchEndTime: '14:00',
        preferredCareStart: '08:30',
        preferredCareEnd: '10:00',
        freePeriods: [],
        busyPeriods: [],
      },
    };

    const tasks: CareTask[] = [
      {
        id: 'task_water_1',
        ownerId: uid,
        plantId: 'plant_1',
        plantName: 'Peace Lily',
        taskType: 'watering',
        scheduledDate: '2026-12-14',
        recommendedTime: '08:00',
        safeWindowStart: '2026-12-14',
        safeWindowEnd: '2026-12-15',
        estimatedMinutes: 5,
        instructions: 'Water evenly until lightly moist.',
        priority: 'medium',
        status: 'pending',
        needsExternalHelp: false,
      },
      {
        id: 'task_mist_2',
        ownerId: uid,
        plantId: 'plant_2',
        plantName: 'Boston Fern',
        taskType: 'misting',
        scheduledDate: '2026-12-14',
        recommendedTime: '08:30',
        safeWindowStart: '2026-12-14',
        safeWindowEnd: '2026-12-15',
        estimatedMinutes: 3,
        instructions: 'Light mist around fronds.',
        priority: 'low',
        status: 'pending',
        needsExternalHelp: false,
      },
    ];

    const morningNow = new Date('2026-12-14T08:45:00Z');
    await mirrorOwnerCollectionsToDexie(uid, { careTasks: tasks, todayDateStr: '2026-12-14' }, db);
    const prefetched = await prefetchNext7DaysToDexie(uid, tasks, schedule, morningNow, db);
    expect(prefetched).toHaveLength(2);

    // Holiday / Vacation mode pauses local reminders without deleting them
    expect(findDueLocalReminders(prefetched, schedule, morningNow, { vacationMode: true })).toHaveLength(0);
    expect(findDueLocalReminders(prefetched, schedule, morningNow, { vacationMode: false })).toHaveLength(2);

    // Notification "Done" action removes the completed task's scheduled reminder
    await applyLocalTaskActionToDexie(
      { ownerId: uid, taskId: 'task_water_1', action: 'done', timezone: 'UTC', nowMs: morningNow.getTime() },
      db,
    );
    const afterDone = await db.scheduledReminders.where('ownerId').equals(uid).toArray();
    expect(afterDone.some((r) => r.taskId === 'task_water_1')).toBe(false);

    // Notification "Snooze 1h" action reschedules reminder to +1h (09:45) with firedAtMs cleared
    await applyLocalTaskActionToDexie(
      { ownerId: uid, taskId: 'task_mist_2', action: 'snooze_1h', timezone: 'UTC', nowMs: morningNow.getTime() },
      db,
    );
    const afterSnooze = await db.scheduledReminders.where('ownerId').equals(uid).toArray();
    const snoozedRem = afterSnooze.find((r) => r.taskId === 'task_mist_2');
    expect(snoozedRem?.recommendedTime).toBe('09:45');
    expect(snoozedRem?.firedAtMs).toBeUndefined();

    // Service Worker schedule refresh helper forwards vacationMode & timezone
    const postMessage = vi.fn();
    const originalNav = globalThis.navigator;
    Object.defineProperty(globalThis, 'navigator', {
      configurable: true,
      value: {
        serviceWorker: {
          ready: Promise.resolve({ active: { postMessage } }),
        },
      },
    });
    try {
      const sent = await notifyServiceWorkerScheduleRefresh(uid, schedule, { vacationMode: true });
      expect(sent).toBe(true);
      expect(postMessage).toHaveBeenCalledWith(
        expect.objectContaining({
          type: 'SYNC_OFFLINE_REMINDERS',
          ownerId: uid,
          timezone: 'UTC',
          vacationMode: true,
        }),
      );
    } finally {
      Object.defineProperty(globalThis, 'navigator', {
        configurable: true,
        value: originalNav,
      });
    }
  });
});
