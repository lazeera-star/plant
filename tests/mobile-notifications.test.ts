import 'fake-indexeddb/auto';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../server.ts';
import {
  clearPushRegistryForTests,
  getPublicVapidStatus,
  getRegisteredPushUserCount,
  isValidPushEndpointUrl,
  runNotificationDispatchCycle,
  sendTestPushToUser,
  sendWebPushToSubscription,
} from '../server/webPush.ts';
import {
  dispatchDueOfflineReminders,
  requestBrowserNotificationPermission,
} from '../src/lib/localReminders.ts';
import {
  buildNotificationDeepLink,
  detectMobileNotificationPlatform,
  formatCareReminderCopy,
  parseNotificationDeepLink,
  resolveMobileNotificationUiState,
} from '../src/lib/mobileNotificationPlatform.ts';
import { getOfflineDb, mirrorOwnerCollectionsToDexie, prefetchNext7DaysToDexie } from '../src/lib/offlineDb.ts';
import type { CareTask, UserSchedule } from '../src/types.ts';

function generateEphemeralVapidPair(): { publicKey: string; privateKey: string } {
  const ecdh = crypto.createECDH('prime256v1');
  ecdh.generateKeys();
  return {
    publicKey: ecdh.getPublicKey().toString('base64url'),
    privateKey: ecdh.getPrivateKey().toString('base64url'),
  };
}

function generateClientSubscriptionKeys() {
  const ecdh = crypto.createECDH('prime256v1');
  ecdh.generateKeys();
  const auth = crypto.randomBytes(16);
  return {
    ecdh,
    p256dh: ecdh.getPublicKey().toString('base64url'),
    auth: auth.toString('base64url'),
    authBuf: auth,
  };
}

function decryptAes128GcmPayload(params: {
  encryptedBody: Buffer;
  clientEcdh: crypto.ECDH;
  clientAuthBuf: Buffer;
}): string {
  const buf = params.encryptedBody;
  const salt = buf.subarray(0, 16);
  const keyIdLen = buf[20];
  const asPublic = buf.subarray(21, 21 + keyIdLen);
  const ciphertextAndTag = buf.subarray(21 + keyIdLen);

  const clientPublic = params.clientEcdh.getPublicKey();
  const sharedSecret = params.clientEcdh.computeSecret(asPublic);

  const keyInfo = Buffer.concat([Buffer.from('WebPush: info\0', 'utf8'), clientPublic, asPublic]);
  const ikm = Buffer.from(crypto.hkdfSync('sha256', sharedSecret, params.clientAuthBuf, keyInfo, 32));
  const cek = Buffer.from(
    crypto.hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: aes128gcm\0', 'utf8'), 16),
  );
  const nonce = Buffer.from(
    crypto.hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: nonce\0', 'utf8'), 12),
  );

  const tag = ciphertextAndTag.subarray(ciphertextAndTag.length - 16);
  const ciphertext = ciphertextAndTag.subarray(0, ciphertextAndTag.length - 16);

  const decipher = crypto.createDecipheriv('aes-128-gcm', cek, nonce);
  decipher.setAuthTag(tag);
  const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  // Remove trailing RFC 8291 delimiter (0x02) and optional zero padding
  let end = decrypted.length;
  while (end > 0 && decrypted[end - 1] === 0x00) end--;
  if (end > 0 && decrypted[end - 1] === 0x02) end--;
  return decrypted.subarray(0, end).toString('utf8');
}

function verifyEs256VapidAuthorization(params: {
  authorizationHeader: string;
  expectedAud: string;
  expectedSub: string;
  vapidPublicKeyB64Url: string;
}): boolean {
  const match = /^vapid t=([^,]+),\s*k=(.+)$/i.exec(params.authorizationHeader.trim());
  if (!match) return false;
  const [, jwt, keyPart] = match;
  if (keyPart.trim() !== params.vapidPublicKeyB64Url) return false;

  const segments = jwt.split('.');
  if (segments.length !== 3) return false;
  const [hdrB64, claimsB64, sigB64] = segments;

  const claims = JSON.parse(Buffer.from(claimsB64, 'base64url').toString('utf8')) as {
    aud?: string;
    sub?: string;
    exp?: number;
  };
  if (claims.aud !== params.expectedAud || claims.sub !== params.expectedSub) {
    return false;
  }

  const pubBuf = Buffer.from(params.vapidPublicKeyB64Url, 'base64url');
  const keyObj = crypto.createPublicKey({
    key: {
      kty: 'EC',
      crv: 'P-256',
      x: pubBuf.subarray(1, 33).toString('base64url'),
      y: pubBuf.subarray(33, 65).toString('base64url'),
    },
    format: 'jwk',
  });

  return crypto.verify(
    'sha256',
    Buffer.from(`${hdrB64}.${claimsB64}`, 'utf8'),
    { key: keyObj, dsaEncoding: 'ieee-p1363' },
    Buffer.from(sigB64, 'base64url'),
  );
}

async function sendLocalApi(
  server: http.Server,
  method: 'GET' | 'POST' | 'DELETE',
  routePath: string,
  body?: unknown,
  headers: Record<string, string> = {},
): Promise<{ status: number; json: any }> {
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
        res.on('data', (c) => chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c)));
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          let json: any = null;
          try {
            json = text ? JSON.parse(text) : null;
          } catch {
            json = text;
          }
          resolve({ status: res.statusCode ?? 0, json });
        });
      },
    );
    req.on('error', reject);
    if (payload) req.write(payload);
    req.end();
  });
}

function makeSchedule(ownerId: string, overrides?: Partial<UserSchedule>): UserSchedule {
  return {
    ownerId,
    timezone: 'UTC',
    reminderMethod: 'in_app',
    quietHoursEnabled: true,
    quietHoursStart: '22:30',
    quietHoursEnd: '07:00',
    unavailableDays: [],
    weekday: {
      wakeUpTime: '07:00',
      sleepTime: '22:30',
      workStartTime: '09:00',
      workEndTime: '17:00',
      lunchStartTime: '13:00',
      lunchEndTime: '14:00',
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
    ...overrides,
  };
}

describe('Mobile-First Notification Platform, Web Push & Offline Recovery', () => {
  const originalEnv = { ...process.env };
  const originalFetch = globalThis.fetch;
  let server: http.Server | null = null;

  beforeEach(() => {
    clearPushRegistryForTests();
  });

  afterEach(async () => {
    if (server) {
      await new Promise<void>((resolve) => server!.close(() => resolve()));
      server = null;
    }
    clearPushRegistryForTests();
    process.env = { ...originalEnv };
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  it('detects Android Chrome, iPhone Safari tab, iPadOS desktop-mode, and installed iOS Home Screen PWA accurately', () => {
    const androidUa =
      'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36';
    const iphoneUa =
      'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1';
    const ipadDesktopUa =
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Safari/605.1.15';

    const androidInfo = detectMobileNotificationPlatform({
      userAgent: androidUa,
      maxTouchPoints: 5,
      isStandalone: false,
      hasNotificationApi: true,
      hasServiceWorker: true,
      hasPushManager: true,
    });
    expect(androidInfo.platform).toBe('android');
    expect(androidInfo.isAndroid).toBe(true);
    expect(androidInfo.isAndroidChrome).toBe(true);

    // iOS Safari browser tab (even without window.Notification) requires Home Screen install
    const iosTabState = resolveMobileNotificationUiState({
      snapshot: {
        userAgent: iphoneUa,
        maxTouchPoints: 5,
        isStandalone: false,
        hasNotificationApi: false,
        notificationPermission: 'unsupported',
        hasServiceWorker: true,
        hasPushManager: false,
      },
    });
    expect(iosTabState.status).toBe('install_required_ios');
    expect(iosTabState.requiresHomeScreenInstall).toBe(true);
    expect(iosTabState.canPromptPermission).toBe(false);
    expect(iosTabState.inAppFallbackActive).toBe(true);

    // iPadOS Safari reporting Macintosh desktop UA with touch points
    const ipadTabState = resolveMobileNotificationUiState({
      snapshot: {
        userAgent: ipadDesktopUa,
        maxTouchPoints: 5,
        isStandalone: false,
        hasNotificationApi: false,
        notificationPermission: 'unsupported',
        hasServiceWorker: true,
        hasPushManager: false,
      },
    });
    expect(ipadTabState.platformInfo.isIOS).toBe(true);
    expect(ipadTabState.status).toBe('install_required_ios');

    // Installed iOS Home Screen PWA progresses smoothly through pre-permission -> enabled
    const iosInstalledNotEnabled = resolveMobileNotificationUiState({
      snapshot: {
        userAgent: iphoneUa,
        maxTouchPoints: 5,
        isStandalone: true,
        hasNotificationApi: true,
        notificationPermission: 'default',
        hasServiceWorker: true,
        hasPushManager: true,
      },
      explainingPermission: false,
    });
    expect(iosInstalledNotEnabled.status).toBe('not_enabled');
    expect(iosInstalledNotEnabled.canPromptPermission).toBe(true);

    const iosInstalledExplaining = resolveMobileNotificationUiState({
      snapshot: {
        userAgent: iphoneUa,
        maxTouchPoints: 5,
        isStandalone: true,
        hasNotificationApi: true,
        notificationPermission: 'default',
        hasServiceWorker: true,
        hasPushManager: true,
      },
      explainingPermission: true,
    });
    expect(iosInstalledExplaining.status).toBe('permission_required');

    const androidGranted = resolveMobileNotificationUiState({
      snapshot: {
        userAgent: androidUa,
        maxTouchPoints: 5,
        isStandalone: true,
        hasNotificationApi: true,
        notificationPermission: 'granted',
        hasServiceWorker: true,
        hasPushManager: true,
      },
      pushSubscribed: true,
    });
    expect(androidGranted.status).toBe('enabled');
    expect(androidGranted.backgroundPushSubscribed).toBe(true);

    const deniedState = resolveMobileNotificationUiState({
      snapshot: {
        userAgent: androidUa,
        maxTouchPoints: 5,
        isStandalone: false,
        hasNotificationApi: true,
        notificationPermission: 'denied',
        hasServiceWorker: true,
        hasPushManager: true,
      },
    });
    expect(deniedState.status).toBe('blocked');
    expect(deniedState.canPromptPermission).toBe(false);
    expect(deniedState.inAppFallbackActive).toBe(true);
  });

  it('never calls Notification.requestPermission() repeatedly once permission is denied', async () => {
    const requestPermissionSpy = vi.fn().mockResolvedValue('denied');
    const origWindow = globalThis.window;
    const origNotification = globalThis.Notification;

    Object.defineProperty(globalThis, 'window', {
      value: origWindow ?? {},
      configurable: true,
    });
    Object.defineProperty(globalThis, 'Notification', {
      value: {
        permission: 'denied',
        requestPermission: requestPermissionSpy,
      },
      configurable: true,
    });

    try {
      const result = await requestBrowserNotificationPermission();
      expect(result).toBe('denied');
      expect(requestPermissionSpy).not.toHaveBeenCalled();
    } finally {
      Object.defineProperty(globalThis, 'Notification', {
        value: origNotification,
        configurable: true,
      });
    }
  });

  it('builds and parses notification deep links safely', () => {
    const link = buildNotificationDeepLink({
      plantId: 'plant_monstera_1',
      taskId: 'task_water_9',
      view: 'planner',
    });
    expect(link).toBe('/?plantId=plant_monstera_1&taskId=task_water_9&view=planner');
    expect(parseNotificationDeepLink(link.slice(1))).toEqual({
      plantId: 'plant_monstera_1',
      taskId: 'task_water_9',
      view: 'planner',
    });

    // Rejects unknown views cleanly
    expect(parseNotificationDeepLink('?plantId=p1&view=admin_shell')).toEqual({
      plantId: 'p1',
      taskId: undefined,
      view: undefined,
    });

    const hiHoliday = formatCareReminderCopy({
      taskType: 'watering',
      plantName: 'Tulsi',
      language: 'hi',
      reminderKind: 'holiday_caretaker',
      caretakerConfigured: true,
    });
    expect(hiHoliday.title).toContain('अवकाश मोड');
    expect(hiHoliday.body).toContain('Tulsi');
  });

  it('validates push endpoint URLs against SSRF vectors and protects VAPID private key', () => {
    expect(isValidPushEndpointUrl('https://fcm.googleapis.com/fcm/send/abc123')).toBe(true);
    expect(isValidPushEndpointUrl('https://web.push.apple.com/QABCD')).toBe(true);
    expect(isValidPushEndpointUrl('http://fcm.googleapis.com/fcm/send/abc')).toBe(false);
    expect(isValidPushEndpointUrl('https://localhost/push')).toBe(false);
    expect(isValidPushEndpointUrl('https://127.0.0.1/push')).toBe(false);
    expect(isValidPushEndpointUrl('https://169.254.169.254/latest/meta-data')).toBe(false);
    expect(isValidPushEndpointUrl('https://10.0.0.5/push')).toBe(false);
    expect(isValidPushEndpointUrl('https://updates.push.services.mozilla.com:8443/wpush/v2/abc')).toBe(false);

    const vapid = generateEphemeralVapidPair();
    process.env.VAPID_PUBLIC_KEY = vapid.publicKey;
    process.env.VAPID_PRIVATE_KEY = vapid.privateKey;
    process.env.VAPID_SUBJECT = 'mailto:alerts@plantify.app';

    const status = getPublicVapidStatus();
    expect(status.webPushConfigured).toBe(true);
    expect(status.vapidPublicKey).toBe(vapid.publicKey);
    expect(JSON.stringify(status)).not.toContain(vapid.privateKey);
  });

  it('encrypts RFC 8291 aes128gcm Web Push payloads, signs ES256 VAPID JWTs, enforces quiet hours, holiday mode, and deduplication', async () => {
    const vapid = generateEphemeralVapidPair();
    const client = generateClientSubscriptionKeys();
    process.env.VAPID_PUBLIC_KEY = vapid.publicKey;
    process.env.VAPID_PRIVATE_KEY = vapid.privateKey;
    process.env.VAPID_SUBJECT = 'mailto:alerts@plantify.app';

    const capturedRequests: Array<{
      url: string;
      authorization: string;
      body: Buffer;
    }> = [];

    const mockFetcher: typeof fetch = async (input, init) => {
      const headers = (init?.headers || {}) as Record<string, string>;
      capturedRequests.push({
        url: String(input),
        authorization: headers.Authorization || headers.authorization || '',
        body: Buffer.from(init?.body as Uint8Array),
      });
      return new Response(null, { status: 201 });
    };

    // 1. Direct RFC 8291 + VAPID verification
    const directRes = await sendWebPushToSubscription({
      subscription: {
        endpoint: 'https://fcm.googleapis.com/fcm/send/device-pixel-8',
        p256dh: client.p256dh,
        auth: client.auth,
      },
      payload: {
        title: 'Plantify · Watering: Monstera',
        body: 'Give 250ml of room-temperature water.',
        tag: 'care-task-1',
        url: '/?plantId=p1&taskId=t1&view=planner',
        plantId: 'p1',
        taskId: 't1',
        view: 'planner',
      },
      fetcher: mockFetcher,
    });
    expect(directRes.ok).toBe(true);
    expect(capturedRequests).toHaveLength(1);
    expect(
      verifyEs256VapidAuthorization({
        authorizationHeader: capturedRequests[0].authorization,
        expectedAud: 'https://fcm.googleapis.com',
        expectedSub: 'mailto:alerts@plantify.app',
        vapidPublicKeyB64Url: vapid.publicKey,
      }),
    ).toBe(true);

    const decryptedJson = decryptAes128GcmPayload({
      encryptedBody: capturedRequests[0].body,
      clientEcdh: client.ecdh,
      clientAuthBuf: client.authBuf,
    });
    expect(JSON.parse(decryptedJson)).toMatchObject({
      title: 'Plantify · Watering: Monstera',
      url: '/?plantId=p1&taskId=t1&view=planner',
    });

    // 2. Dispatch cycle: subscribe & sync schedule via Express routes using verified Supabase mock
    process.env.SUPABASE_URL = 'https://example-beta.supabase.co';
    process.env.SUPABASE_ANON_KEY = 'anon-key-beta';

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes('/auth/v1/user')) {
        return new Response(JSON.stringify({ id: 'user_mobile_1', email: 'mobile@plantify.app' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.includes('/rest/v1/push_subscriptions')) {
        return new Response(null, { status: 201 });
      }
      return mockFetcher(input, init);
    }) as typeof fetch;

    const app = createApp();
    server = await new Promise<http.Server>((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });

    // Unauthenticated access blocked with 401
    const unauthCfg = await sendLocalApi(server, 'GET', '/api/notifications/push-config');
    expect(unauthCfg.status).toBe(401);

    const authHeader = { Authorization: 'Bearer valid-mobile-jwt' };

    // Push config returns public key only (no private key)
    const cfgRes = await sendLocalApi(server, 'GET', '/api/notifications/push-config', undefined, authHeader);
    expect(cfgRes.status).toBe(200);
    expect(cfgRes.json.data).toEqual({
      webPushConfigured: true,
      vapidPublicKey: vapid.publicKey,
    });

    // Reject SSRF push endpoint
    const badSub = await sendLocalApi(
      server,
      'POST',
      '/api/notifications/subscribe',
      {
        subscription: {
          endpoint: 'https://127.0.0.1/push',
          keys: { p256dh: client.p256dh, auth: client.auth },
        },
      },
      authHeader,
    );
    expect(badSub.status).toBe(400);

    // Valid subscription
    const goodSub = await sendLocalApi(
      server,
      'POST',
      '/api/notifications/subscribe',
      {
        subscription: {
          endpoint: 'https://web.push.apple.com/QTestDevice123',
          keys: { p256dh: client.p256dh, auth: client.auth },
        },
        platform: 'ios',
        isStandalone: true,
        timezone: 'UTC',
        language: 'en',
        quietHoursEnabled: true,
        quietHoursStart: '22:30',
        quietHoursEnd: '07:00',
      },
      authHeader,
    );
    expect(goodSub.status).toBe(200);
    expect(getRegisteredPushUserCount()).toBe(1);

    // Sync schedule
    const syncRes = await sendLocalApi(
      server,
      'POST',
      '/api/notifications/sync-schedule',
      {
        reminders: [
          {
            taskId: 'task_morning_1',
            plantId: 'plant_tulsi',
            plantName: 'Tulsi',
            taskType: 'watering',
            scheduledDate: '2026-12-14',
            recommendedTime: '08:00',
            instructions: 'Water evenly around base.',
          },
        ],
        timezone: 'UTC',
        language: 'en',
        quietHoursEnabled: true,
        quietHoursStart: '22:30',
        quietHoursEnd: '07:00',
        vacationMode: false,
      },
      authHeader,
    );
    expect(syncRes.status).toBe(200);

    // Quiet hours suppression at 23:15 UTC -> 0 pushes
    capturedRequests.length = 0;
    const quietRes = await runNotificationDispatchCycle(new Date('2026-12-14T23:15:00Z'), mockFetcher);
    expect(quietRes.pushesSent).toBe(0);

    // Morning dispatch at 08:15 UTC -> 1 push sent
    const morningRes = await runNotificationDispatchCycle(new Date('2026-12-14T08:15:00Z'), mockFetcher);
    expect(morningRes.pushesSent).toBe(1);
    expect(capturedRequests).toHaveLength(1);
    const sentPayload = JSON.parse(
      decryptAes128GcmPayload({
        encryptedBody: capturedRequests[0].body,
        clientEcdh: client.ecdh,
        clientAuthBuf: client.authBuf,
      }),
    );
    expect(sentPayload.title).toContain('Tulsi');

    // Second run at 08:20 UTC -> 0 duplicates
    const dupRes = await runNotificationDispatchCycle(new Date('2026-12-14T08:20:00Z'), mockFetcher);
    expect(dupRes.pushesSent).toBe(0);

    // Holiday Mode sends at most one caretaker handoff push per day
    await sendLocalApi(
      server,
      'POST',
      '/api/notifications/sync-schedule',
      {
        reminders: [
          {
            taskId: 'task_holiday_1',
            plantId: 'plant_fern',
            plantName: 'Boston Fern',
            taskType: 'watering',
            scheduledDate: '2026-12-15',
            recommendedTime: '09:00',
            instructions: 'Mist fronds lightly.',
          },
        ],
        timezone: 'UTC',
        language: 'en',
        quietHoursEnabled: true,
        quietHoursStart: '22:30',
        quietHoursEnd: '07:00',
        vacationMode: true,
        caretakerConfigured: true,
      },
      authHeader,
    );

    capturedRequests.length = 0;
    const holidayRun1 = await runNotificationDispatchCycle(new Date('2026-12-15T09:30:00Z'), mockFetcher);
    expect(holidayRun1.pushesSent).toBe(1);
    const holidayPayload = JSON.parse(
      decryptAes128GcmPayload({
        encryptedBody: capturedRequests[0].body,
        clientEcdh: client.ecdh,
        clientAuthBuf: client.authBuf,
      }),
    );
    expect(holidayPayload.reminderKind).toBe('holiday_caretaker');
    expect(holidayPayload.title).toContain('Holiday Mode');

    const holidayRun2 = await runNotificationDispatchCycle(new Date('2026-12-15T10:00:00Z'), mockFetcher);
    expect(holidayRun2.pushesSent).toBe(0);

    // Test push endpoint triggers a real push
    capturedRequests.length = 0;
    const testPushRes = await sendTestPushToUser({
      userId: 'user_mobile_1',
      language: 'en',
      fetcher: mockFetcher,
    });
    expect(testPushRes.delivered).toBe(1);
  });

  it('delivers offline Dexie reminders via ServiceWorkerRegistration.showNotification without Android new Notification error or duplicates', async () => {
    const uid = 'uid_android_user';
    const sched = makeSchedule(uid);
    const tasks: CareTask[] = [
      {
        id: 't_android_1',
        ownerId: uid,
        plantId: 'p_1',
        plantName: 'Snake Plant',
        taskType: 'watering',
        scheduledDate: '2026-12-14',
        recommendedTime: '09:00',
        safeWindowStart: '2026-12-14',
        safeWindowEnd: '2026-12-15',
        estimatedMinutes: 3,
        instructions: 'Soil should be dry.',
        priority: 'medium',
        status: 'pending',
        needsExternalHelp: false,
      },
    ];

    const db = getOfflineDb();
    await db.scheduledReminders.clear();
    await mirrorOwnerCollectionsToDexie(
      uid,
      { careTasks: tasks, todayDateStr: '2026-12-14' },
      db,
    );
    await prefetchNext7DaysToDexie(uid, tasks, sched, new Date('2026-12-14T10:00:00Z'), db);

    const swShowNotification = vi.fn().mockResolvedValue(undefined);
    const origWindow = globalThis.window;
    const origNotification = globalThis.Notification;
    const origNavigator = globalThis.navigator;

    Object.defineProperty(globalThis, 'window', { value: origWindow ?? {}, configurable: true });
    Object.defineProperty(globalThis, 'Notification', {
      value: { permission: 'granted' },
      configurable: true,
    });
    Object.defineProperty(globalThis, 'navigator', {
      value: {
        ...origNavigator,
        serviceWorker: {
          ready: Promise.resolve({ showNotification: swShowNotification }),
        },
      },
      configurable: true,
    });

    try {
      // Outside quiet hours -> delivered once via SW showNotification
      const count1 = await dispatchDueOfflineReminders(uid, sched, new Date('2026-12-14T10:00:00Z'), {
        language: 'en',
      });
      expect(count1).toBe(1);
      expect(swShowNotification).toHaveBeenCalledTimes(1);
      expect(swShowNotification.mock.calls[0][0]).toContain('Snake Plant');
      expect(swShowNotification.mock.calls[0][1].data.url).toBe('/?plantId=p_1&taskId=t_android_1&view=planner');

      // Second check does NOT duplicate fired reminder
      const count2 = await dispatchDueOfflineReminders(uid, sched, new Date('2026-12-14T10:05:00Z'), {
        language: 'en',
      });
      expect(count2).toBe(0);
    } finally {
      Object.defineProperty(globalThis, 'Notification', {
        value: origNotification,
        configurable: true,
      });
      Object.defineProperty(globalThis, 'navigator', {
        value: origNavigator,
        configurable: true,
      });
    }
  });

  it('docs/NOTIFICATIONS.sql exists with additive idempotent SQL and strict owner-only RLS', () => {
    const sqlPath = path.resolve(process.cwd(), 'docs/NOTIFICATIONS.sql');
    expect(fs.existsSync(sqlPath)).toBe(true);
    const sql = fs.readFileSync(sqlPath, 'utf8');
    expect(sql).toMatch(/create table if not exists public\.push_subscriptions/i);
    expect(sql).toMatch(/create table if not exists public\.scheduled_push_reminders/i);
    expect(sql).toMatch(/enable row level security/i);
    expect(sql).toMatch(/to authenticated/i);
    expect(sql).toMatch(/auth\.uid\(\)\s*=\s*user_id/i);
    expect(sql).toMatch(/revoke all on table public\.push_subscriptions from public, anon/i);
  });
});
