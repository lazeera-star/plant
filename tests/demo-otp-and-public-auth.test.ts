import http from 'node:http';
import type { AddressInfo } from 'node:net';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../server';
import {
  DEMO_OTP_TTL_MS,
  requestDemoOtpChallenge,
  resetDemoOtpStateForTests,
  verifyDemoOtpChallenge,
} from '../server/demoOtp';
import { clearAuthTokenCacheForTests } from '../server/auth';
import { AuthGate } from '../src/components/AuthGate';
import '../src/i18n';
import {
  DEMO_LOGIN_PRESETS,
  clearDemoUserStorage,
  getActiveDemoAuthToken,
  getActiveDemoUser,
  insertDemoPlantRow,
  isDemoAuthUser,
  readDemoPlantRows,
  readSavedDemoProfiles,
  requestDemoOtp,
  resetDemoAuthForTests,
  restoreDemoSessionIfSaved,
  saveDemoProfileOwnerName,
  signInDemoInstant,
  signOutDemoSession,
  syncDemoProfileRow,
  verifyDemoOtp,
} from '../src/lib/demoAuth';

async function sendLocalJson(
  server: http.Server,
  method: 'GET' | 'POST',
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
          resolve({
            status: res.statusCode ?? 0,
            json: text ? JSON.parse(text) : null,
          });
        });
      },
    );
    req.on('error', reject);
    if (payload) req.write(payload);
    req.end();
  });
}

describe('Public Auth & Demo OTP Flow', () => {
  const originalEnv = { ...process.env };
  const originalFetch = globalThis.fetch;
  let server: http.Server | null = null;

  beforeEach(async () => {
    delete process.env.DISABLE_DEMO_OTP;
    delete process.env.DEMO_AUTH_ENABLED;
    process.env.APP_URL = 'http://127.0.0.1:3000';
    resetDemoOtpStateForTests();
    clearAuthTokenCacheForTests();
    resetDemoAuthForTests();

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
    resetDemoOtpStateForTests();
    clearAuthTokenCacheForTests();
    resetDemoAuthForTests();
    vi.restoreAllMocks();
  });

  it('AuthGate renders without any Beta Invite Code input and labels Demo OTP clearly', () => {
    const html = renderToStaticMarkup(
      React.createElement(AuthGate, {
        user: null,
        language: 'en',
        onChangeLanguage: () => {},
        theme: 'light',
        onChangeTheme: () => {},
      }),
    );

    expect(html).not.toContain('beta-invite-code-input');
    expect(html).not.toContain('oauth-beta-invite-input');
    expect(html).not.toContain('Closed Beta');
    expect(html).toContain('demo-mode-banner');
    expect(html).toContain('No Email Sent');
    expect(html).toContain('demo-preset-list');
    expect(html).toContain('jasmine.demo@plantify.local');
    expect(html).toContain('aarav.balcony@plantify.local');
    expect(html).toContain('meera.indoor@plantify.local');
    expect(html).toContain('rohan.edibles@plantify.local');
    expect(html).toContain('demo-mode-signup-tab');
    expect(html).toContain('demo-instant-login-input');
    expect(html).toContain('demo-otp-email-input');
    expect(html).toContain('demo-otp-request-btn');
    expect(html).toContain('auth-tab-email-otp');
    expect(html).toContain('auth-tab-password');
    expect(html).not.toContain('type="tel"');
  });

  it('supports full Demo OTP signup, OTP verification, protected API call, logout, and existing-user login', async () => {
    // 1. Request Demo OTP for a brand-new user
    const reqRes = await sendLocalJson(server!, 'POST', '/api/auth/demo-otp/request', {
      email: 'asha.gardener@example.com',
      displayName: 'Asha',
    });

    expect(reqRes.status).toBe(200);
    expect(reqRes.json.ok).toBe(true);
    expect(reqRes.json.data.demoMode).toBe(true);
    expect(reqRes.json.data.emailSent).toBe(false);
    expect(reqRes.json.data.demoOtp).toMatch(/^\d{6}$/);
    expect(reqRes.json.data.expiresInSeconds).toBe(300);
    expect(reqRes.json.data.maxAttempts).toBe(5);

    const { challengeId, demoOtp, email } = reqRes.json.data;

    // 2. Wrong OTP is rejected and decrements remaining attempts
    const wrongOtp = demoOtp === '000000' ? '111111' : '000000';
    const badRes = await sendLocalJson(server!, 'POST', '/api/auth/demo-otp/verify', {
      challengeId,
      email,
      otp: wrongOtp,
    });
    expect(badRes.status).toBe(401);
    expect(badRes.json.ok).toBe(false);
    expect(badRes.json.error.code).toBe('DEMO_OTP_INCORRECT');
    expect(badRes.json.error.remainingAttempts).toBe(4);

    // 3. Valid OTP issues session token and authenticates first-time user
    const verifyRes = await sendLocalJson(server!, 'POST', '/api/auth/demo-otp/verify', {
      challengeId,
      email,
      otp: demoOtp,
    });
    expect(verifyRes.status).toBe(200);
    expect(verifyRes.json.ok).toBe(true);
    expect(verifyRes.json.data.isExistingUser).toBe(false);
    expect(verifyRes.json.data.demoMode).toBe(true);
    expect(verifyRes.json.data.user.email).toBe('asha.gardener@example.com');
    expect(verifyRes.json.data.user.id).toMatch(/^demo_[a-f0-9]{20}$/);

    const token1: string = verifyRes.json.data.token;
    const uid1: string = verifyRes.json.data.user.id;

    // 4. OTP is single-use: replaying the same OTP fails
    const replayRes = await sendLocalJson(server!, 'POST', '/api/auth/demo-otp/verify', {
      challengeId,
      email,
      otp: demoOtp,
    });
    expect(replayRes.status).toBe(410);

    // 5. Protected route accepts verified Demo Bearer token
    const statusRes = await sendLocalJson(server!, 'GET', '/api/auth/beta-status', undefined, {
      Authorization: `Bearer ${token1}`,
    });
    expect(statusRes.status).toBe(200);
    expect(statusRes.json.data.authorized).toBe(true);

    // Tampered token is rejected
    const tamperedRes = await sendLocalJson(server!, 'GET', '/api/auth/beta-status', undefined, {
      Authorization: `Bearer ${token1}tampered`,
    });
    expect(tamperedRes.status).toBe(401);

    // 6. Logout revokes active Demo Bearer token immediately
    const logoutRes = await sendLocalJson(server!, 'POST', '/api/auth/demo-otp/logout', {}, {
      Authorization: `Bearer ${token1}`,
    });
    expect(logoutRes.status).toBe(200);
    expect(logoutRes.json.data.signedOut).toBe(true);

    const postLogoutRes = await sendLocalJson(server!, 'GET', '/api/auth/beta-status', undefined, {
      Authorization: `Bearer ${token1}`,
    });
    expect(postLogoutRes.status).toBe(401);
    expect(postLogoutRes.json.error.code).toBe('SESSION_REVOKED');

    // 7. Existing-user login (case-insensitive email) restores the exact same uid and marks isExistingUser=true
    const reqRes2 = await sendLocalJson(server!, 'POST', '/api/auth/demo-otp/request', {
      email: 'ASHA.GARDENER@example.com',
    });
    expect(reqRes2.status).toBe(200);

    const verifyRes2 = await sendLocalJson(server!, 'POST', '/api/auth/demo-otp/verify', {
      challengeId: reqRes2.json.data.challengeId,
      email: reqRes2.json.data.email,
      otp: reqRes2.json.data.demoOtp,
    });
    expect(verifyRes2.status).toBe(200);
    expect(verifyRes2.json.data.isExistingUser).toBe(true);
    expect(verifyRes2.json.data.user.id).toBe(uid1);
  });

  it('enforces 5-attempt lockout and 5-minute expiry on Demo OTP challenges', async () => {
    // Expiry check
    const issued = requestDemoOtpChallenge({ email: 'expire@example.com', nowMs: 1_000_000 });
    expect(() =>
      verifyDemoOtpChallenge({
        challengeId: issued.challengeId,
        email: issued.email,
        otp: issued.demoOtp,
        nowMs: 1_000_000 + DEMO_OTP_TTL_MS + 1,
      }),
    ).toThrow(/expired/i);

    // 5-attempt lockout check via HTTP
    const reqRes = await sendLocalJson(server!, 'POST', '/api/auth/demo-otp/request', {
      email: 'lockout@example.com',
    });
    const { challengeId, email, demoOtp } = reqRes.json.data;
    const wrongOtp = demoOtp === '999999' ? '888888' : '999999';

    for (let attempt = 1; attempt <= 4; attempt++) {
      const res = await sendLocalJson(server!, 'POST', '/api/auth/demo-otp/verify', {
        challengeId,
        email,
        otp: wrongOtp,
      });
      expect(res.status).toBe(401);
      expect(res.json.error.remainingAttempts).toBe(5 - attempt);
    }

    const fifthRes = await sendLocalJson(server!, 'POST', '/api/auth/demo-otp/verify', {
      challengeId,
      email,
      otp: wrongOtp,
    });
    expect(fifthRes.status).toBe(429);
    expect(fifthRes.json.error.code).toBe('DEMO_OTP_MAX_ATTEMPTS');

    // Even entering the real OTP afterwards fails once locked/consumed
    const afterLockRes = await sendLocalJson(server!, 'POST', '/api/auth/demo-otp/verify', {
      challengeId,
      email,
      otp: demoOtp,
    });
    expect(afterLockRes.status).toBe(410);
  });

  it('client demoAuth keeps token strictly in JS memory and preserves plant records across logout & re-login', async () => {
    const storageMap = new Map<string, string>();
    const mockWindow = {
      localStorage: {
        getItem: (k: string) => storageMap.get(k) ?? null,
        setItem: (k: string, v: string) => {
          storageMap.set(k, String(v));
        },
        removeItem: (k: string) => {
          storageMap.delete(k);
        },
      },
    };
    vi.stubGlobal('window', mockWindow);

    const addr = server!.address() as AddressInfo;
    const baseUrl = `http://127.0.0.1:${addr.port}`;
    globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' && input.startsWith('/') ? `${baseUrl}${input}` : input;
      return originalFetch(url, init);
    }) as typeof fetch;

    // 1. Request & Verify Demo OTP via client module
    const challenge = await requestDemoOtp({ email: 'maya.plants@example.com', displayName: 'Maya' });
    expect(challenge.emailSent).toBe(false);

    const session1 = await verifyDemoOtp({
      challengeId: challenge.challengeId,
      email: challenge.email,
      otp: challenge.demoOtp,
    });
    expect(isDemoAuthUser(session1.user)).toBe(true);
    expect(getActiveDemoAuthToken()).toBe(session1.token);

    // Bearer token must NEVER appear in localStorage
    const allStoredValues = Array.from(storageMap.values()).join(' ');
    expect(allStoredValues).not.toContain('plantify_demo_v1.');

    // Save profile + plant for Demo user
    syncDemoProfileRow(session1.user);
    saveDemoProfileOwnerName(session1.user.id, 'Maya');
    insertDemoPlantRow(session1.user.id, {
      user_id: session1.user.id,
      name: 'Holy Basil (Ocimum tenuiflorum)',
      task_type: 'watering',
      frequency_days: 2,
      next_due_date: '2026-12-15',
      completed_today: false,
    });
    expect(readDemoPlantRows(session1.user.id)).toHaveLength(1);

    // 2. Logout clears active memory session
    await signOutDemoSession();
    expect(getActiveDemoAuthToken()).toBeNull();
    expect(getActiveDemoUser()).toBeNull();

    // 3. Re-login as existing user restores profile + plants
    const challenge2 = await requestDemoOtp({ email: 'maya.plants@example.com' });
    const session2 = await verifyDemoOtp({
      challengeId: challenge2.challengeId,
      email: challenge2.email,
      otp: challenge2.demoOtp,
    });
    expect(session2.user.id).toBe(session1.user.id);
    expect(session2.isExistingUser).toBe(true);
    expect(readDemoPlantRows(session2.user.id)).toHaveLength(1);

    clearDemoUserStorage(session2.user.id);
    vi.unstubAllGlobals();
  });

  it('can disable Demo OTP at runtime via DISABLE_DEMO_OTP=true for real-auth-only production', async () => {
    // Issue a demo token first
    const req1 = await sendLocalJson(server!, 'POST', '/api/auth/demo-otp/request', {
      email: 'prodswitch@example.com',
    });
    const ver1 = await sendLocalJson(server!, 'POST', '/api/auth/demo-otp/verify', {
      challengeId: req1.json.data.challengeId,
      email: req1.json.data.email,
      otp: req1.json.data.demoOtp,
    });
    const demoToken = ver1.json.data.token;

    // Disable demo mode dynamically
    process.env.DISABLE_DEMO_OTP = 'true';

    const cfgRes = await sendLocalJson(server!, 'GET', '/api/auth/config');
    expect(cfgRes.status).toBe(200);
    expect(cfgRes.json.data.demoOtpEnabled).toBe(false);

    const disabledReqRes = await sendLocalJson(server!, 'POST', '/api/auth/demo-otp/request', {
      email: 'prodswitch@example.com',
    });
    expect(disabledReqRes.status).toBe(403);
    expect(disabledReqRes.json.error.code).toBe('DEMO_MODE_DISABLED');

    const rejectedTokenRes = await sendLocalJson(server!, 'GET', '/api/auth/beta-status', undefined, {
      Authorization: `Bearer ${demoToken}`,
    });
    expect(rejectedTokenRes.status).toBe(401);

    const disabledInstantRes = await sendLocalJson(server!, 'POST', '/api/auth/demo/session', {
      mode: 'login',
      identifier: 'jasmine.demo@plantify.local',
      displayName: 'Jasmine',
    });
    expect(disabledInstantRes.status).toBe(403);
    expect(disabledInstantRes.json.error.code).toBe('DEMO_MODE_DISABLED');
  });

  it('supports one-click instant Demo Login presets, phone-free Demo Sign-Up, account switching, and reload restore without storing tokens', async () => {
    expect(DEMO_LOGIN_PRESETS.map((p) => p.email)).toEqual([
      'jasmine.demo@plantify.local',
      'aarav.balcony@plantify.local',
      'meera.indoor@plantify.local',
      'rohan.edibles@plantify.local',
    ]);

    // 1. Signup validation rejects missing displayName
    const missingNameRes = await sendLocalJson(server!, 'POST', '/api/auth/demo/session', {
      mode: 'signup',
      identifier: 'noname_handle',
    });
    expect(missingNameRes.status).toBe(400);
    expect(missingNameRes.json.error.code).toBe('DEMO_NAME_REQUIRED');

    // 2. Display-name-only signup (no email, no phone, no OTP) works cleanly
    const nameOnlyRes = await sendLocalJson(server!, 'POST', '/api/auth/demo/session', {
      mode: 'signup',
      displayName: 'Priya Sharma',
    });
    expect(nameOnlyRes.status).toBe(200);
    expect(nameOnlyRes.json.data.user.email).toBe('priya.sharma.demo@plantify.local');
    expect(nameOnlyRes.json.data.user.displayName).toBe('Priya Sharma');

    // 3. Username/handle signup normalizes cleanly to @plantify.local
    const handleSignupRes = await sendLocalJson(server!, 'POST', '/api/auth/demo/session', {
      mode: 'signup',
      displayName: 'Kabir',
      identifier: '@kabir_balcony',
    });
    expect(handleSignupRes.status).toBe(200);
    expect(handleSignupRes.json.data.user.email).toBe('kabir_balcony@plantify.local');

    // Protected route accepts the instant demo Bearer token
    const protectedRes = await sendLocalJson(server!, 'GET', '/api/auth/beta-status', undefined, {
      Authorization: `Bearer ${handleSignupRes.json.data.token}`,
    });
    expect(protectedRes.status).toBe(200);
    expect(protectedRes.json.data.authorized).toBe(true);

    // 4. Client instant preset login -> custom signup -> switch -> reload restore -> sign out
    const storageMap = new Map<string, string>();
    vi.stubGlobal('window', {
      localStorage: {
        getItem: (k: string) => storageMap.get(k) ?? null,
        setItem: (k: string, v: string) => {
          storageMap.set(k, String(v));
        },
        removeItem: (k: string) => {
          storageMap.delete(k);
        },
      },
    });

    const addr = server!.address() as AddressInfo;
    const baseUrl = `http://127.0.0.1:${addr.port}`;
    globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' && input.startsWith('/') ? `${baseUrl}${input}` : input;
      return originalFetch(url, init);
    }) as typeof fetch;

    const jasmineSession = await signInDemoInstant({
      mode: 'login',
      identifier: 'jasmine.demo@plantify.local',
      displayName: 'Jasmine',
    });
    expect(jasmineSession.user.email).toBe('jasmine.demo@plantify.local');
    expect(getActiveDemoAuthToken()).toBe(jasmineSession.token);

    insertDemoPlantRow(jasmineSession.user.id, {
      user_id: jasmineSession.user.id,
      name: 'Jasmine Vine',
      task_type: 'watering',
      frequency_days: 2,
      next_due_date: '2026-12-18',
      completed_today: false,
    });

    // Switch to custom signed-up demo user (no phone number or OTP)
    const customSession = await signInDemoInstant({
      mode: 'signup',
      displayName: 'Ananya',
      identifier: 'ananya_herbs',
    });
    expect(customSession.user.email).toBe('ananya_herbs@plantify.local');
    expect(customSession.user.id).not.toBe(jasmineSession.user.id);
    expect(readDemoPlantRows(customSession.user.id)).toHaveLength(0);
    expect(readSavedDemoProfiles().some((p) => p.email === 'ananya_herbs@plantify.local')).toBe(true);

    // Bearer token must NEVER appear in localStorage
    const allStoredValues = Array.from(storageMap.values()).join(' ');
    expect(allStoredValues).not.toContain('plantify_demo_v1.');

    // Simulate page reload (in-memory state reset, non-secret profile hint preserved)
    resetDemoAuthForTests();
    expect(getActiveDemoAuthToken()).toBeNull();
    const restoredUser = await restoreDemoSessionIfSaved();
    expect(restoredUser?.email).toBe('ananya_herbs@plantify.local');
    expect(getActiveDemoAuthToken()).toBeTruthy();

    // Sign out clears both memory token and saved active profile hint
    await signOutDemoSession();
    expect(getActiveDemoUser()).toBeNull();
    expect(await restoreDemoSessionIfSaved()).toBeNull();

    vi.unstubAllGlobals();
  });
});
