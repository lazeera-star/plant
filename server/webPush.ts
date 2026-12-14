import crypto from 'node:crypto';
import { BoundedTtlCache } from './boundedCache.ts';
import { isSafePublicHttpUrl, sanitizeText } from './security.ts';
import { isTimeWithinQuietHours } from '../src/lib/scheduler.ts';
import {
  buildNotificationDeepLink,
  formatCareReminderCopy,
} from '../src/lib/mobileNotificationPlatform.ts';
import type { SupportedLanguage, TaskType } from '../src/types.ts';

export interface StoredPushSubscription {
  endpoint: string;
  p256dh: string;
  auth: string;
  platform: 'android' | 'ios' | 'desktop';
  isStandalone: boolean;
  updatedAt: string;
}

export interface SyncedReminderItem {
  taskId: string;
  plantId: string;
  plantName: string;
  taskType: TaskType;
  scheduledDate: string; // YYYY-MM-DD
  recommendedTime: string; // HH:MM
  instructions: string;
  reminderKind?: 'care' | 'holiday_caretaker';
}

export interface UserPushDispatchRecord {
  userId: string;
  subscriptions: StoredPushSubscription[];
  reminders: SyncedReminderItem[];
  timezone: string;
  language: SupportedLanguage;
  quietHoursEnabled: boolean;
  quietHoursStart: string;
  quietHoursEnd: string;
  vacationMode: boolean;
  caretakerConfigured: boolean;
  updatedAt: string;
}

export interface WebPushPayload {
  title: string;
  body: string;
  tag: string;
  url: string;
  plantId?: string;
  taskId?: string;
  view?: 'dashboard' | 'plants' | 'identify' | 'planner' | 'calendar' | 'assistant' | 'settings';
  reminderKind?: 'care' | 'holiday_caretaker' | 'test';
  quietHoursEnabled?: boolean;
  quietHoursStart?: string;
  quietHoursEnd?: string;
  timezone?: string;
  vacationMode?: boolean;
  isTestAlert?: boolean;
  actions?: Array<{ action: string; title: string }>;
}

export interface VapidConfig {
  publicKey: string;
  privateKey: string;
  subject: string;
}

const PUSH_RECORD_TTL_MS = 14 * 24 * 60 * 60 * 1000;
const DELIVERED_KEY_TTL_MS = 36 * 60 * 60 * 1000;

const userPushRegistry = new BoundedTtlCache<string, UserPushDispatchRecord>({
  maxEntries: 2000,
  defaultTtlMs: PUSH_RECORD_TTL_MS,
});

const deliveredReminderKeys = new BoundedTtlCache<string, number>({
  maxEntries: 10_000,
  defaultTtlMs: DELIVERED_KEY_TTL_MS,
});

let pushIntervalTimer: ReturnType<typeof setInterval> | null = null;

export function clearPushRegistryForTests(): void {
  userPushRegistry.clear();
  deliveredReminderKeys.clear();
}

export function getRegisteredPushUserCount(): number {
  return userPushRegistry.size;
}

export function getVapidConfig(): VapidConfig | null {
  const publicKey = (process.env.VAPID_PUBLIC_KEY || '').trim();
  const privateKey = (process.env.VAPID_PRIVATE_KEY || '').trim();
  if (!publicKey || !privateKey) {
    return null;
  }
  try {
    const pubBuf = decodeBase64Url(publicKey);
    const privBuf = decodeBase64Url(privateKey);
    if (pubBuf.length !== 65 || pubBuf[0] !== 0x04 || privBuf.length !== 32) {
      return null;
    }
    const subjectRaw = (process.env.VAPID_SUBJECT || 'mailto:notifications@plantify.app').trim();
    const subject =
      subjectRaw.startsWith('mailto:') || subjectRaw.startsWith('https://')
        ? subjectRaw
        : 'mailto:notifications@plantify.app';
    return { publicKey, privateKey, subject };
  } catch {
    return null;
  }
}

export function isWebPushConfigured(): boolean {
  return getVapidConfig() !== null;
}

export function getPublicVapidStatus(): {
  webPushConfigured: boolean;
  vapidPublicKey: string | null;
} {
  const cfg = getVapidConfig();
  return {
    webPushConfigured: cfg !== null,
    vapidPublicKey: cfg ? cfg.publicKey : null,
  };
}

/**
 * Strictly validates a browser PushSubscription endpoint to prevent SSRF:
 * - HTTPS only on default port 443
 * - Public domain / IP only (blocks localhost, private RFC1918, loopback, link-local, metadata)
 */
export function isValidPushEndpointUrl(rawUrl: string): boolean {
  if (typeof rawUrl !== 'string') return false;
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.length > 2048) return false;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:') return false;
    if (parsed.port && parsed.port !== '443') return false;
    return isSafePublicHttpUrl(trimmed);
  } catch {
    return false;
  }
}

function encodeBase64Url(buf: Buffer | Uint8Array): string {
  return Buffer.from(buf).toString('base64url');
}

function decodeBase64Url(str: string): Buffer {
  return Buffer.from(str, 'base64url');
}

export function buildVapidAuthorizationHeader(params: {
  endpoint: string;
  vapid: VapidConfig;
  nowSec?: number;
  expirationSeconds?: number;
}): { authorization: string; jwt: string } {
  const endpointUrl = new URL(params.endpoint);
  const audience = endpointUrl.origin;
  const iat = Math.floor(params.nowSec ?? Date.now() / 1000);
  const exp = iat + Math.max(60, Math.min(24 * 3600, params.expirationSeconds ?? 12 * 3600));

  const headerB64 = encodeBase64Url(Buffer.from(JSON.stringify({ typ: 'JWT', alg: 'ES256' })));
  const claimsB64 = encodeBase64Url(
    Buffer.from(
      JSON.stringify({
        aud: audience,
        exp,
        sub: params.vapid.subject,
      }),
    ),
  );
  const signingInput = Buffer.from(`${headerB64}.${claimsB64}`, 'utf8');

  const pubBuf = decodeBase64Url(params.vapid.publicKey);
  const x = encodeBase64Url(pubBuf.subarray(1, 33));
  const y = encodeBase64Url(pubBuf.subarray(33, 65));

  const privateKeyObj = crypto.createPrivateKey({
    key: {
      kty: 'EC',
      crv: 'P-256',
      d: params.vapid.privateKey,
      x,
      y,
    },
    format: 'jwk',
  });

  const sig = crypto.sign('sha256', signingInput, {
    key: privateKeyObj,
    dsaEncoding: 'ieee-p1363',
  });

  const jwt = `${headerB64}.${claimsB64}.${encodeBase64Url(sig)}`;
  return {
    jwt,
    authorization: `vapid t=${jwt}, k=${params.vapid.publicKey}`,
  };
}

/**
 * Encrypts a UTF-8 Web Push payload using RFC 8291 (`aes128gcm`) with zero third-party deps.
 */
export function encryptWebPushPayload(params: {
  payloadJson: string;
  p256dh: string;
  auth: string;
}): Buffer {
  const uaPublic = decodeBase64Url(params.p256dh);
  const authSecret = decodeBase64Url(params.auth);
  if (uaPublic.length !== 65 || uaPublic[0] !== 0x04) {
    throw new Error('Invalid subscription p256dh public key.');
  }
  if (authSecret.length !== 16) {
    throw new Error('Invalid subscription auth secret.');
  }

  const asEcdh = crypto.createECDH('prime256v1');
  asEcdh.generateKeys();
  const asPublic = asEcdh.getPublicKey(); // 65-byte uncompressed
  const ecdhSecret = asEcdh.computeSecret(uaPublic);

  const keyInfo = Buffer.concat([
    Buffer.from('WebPush: info\0', 'utf8'),
    uaPublic,
    asPublic,
  ]);
  const ikm = Buffer.from(crypto.hkdfSync('sha256', ecdhSecret, authSecret, keyInfo, 32));

  const salt = crypto.randomBytes(16);
  const cek = Buffer.from(
    crypto.hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: aes128gcm\0', 'utf8'), 16),
  );
  const nonce = Buffer.from(
    crypto.hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: nonce\0', 'utf8'), 12),
  );

  // RFC 8291 record delimiter (0x02 for final record)
  const plaintext = Buffer.concat([Buffer.from(params.payloadJson, 'utf8'), Buffer.from([0x02])]);
  const cipher = crypto.createCipheriv('aes-128-gcm', cek, nonce);
  const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final(), cipher.getAuthTag()]);

  const recordSizeBuf = Buffer.alloc(4);
  recordSizeBuf.writeUInt32BE(4096, 0);
  const keyIdLenBuf = Buffer.from([asPublic.length]);

  return Buffer.concat([salt, recordSizeBuf, keyIdLenBuf, asPublic, ciphertext]);
}

function getSupabaseServerCreds(): { url: string; anonKey: string } | null {
  const url = (process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || '')
    .trim()
    .replace(/\/+$/, '');
  const anonKey = (process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY || '').trim();
  if (!url || !anonKey || !/^https?:\/\//i.test(url)) return null;
  return { url, anonKey };
}

export async function saveUserPushSubscription(params: {
  userId: string;
  authHeader?: string;
  subscription: {
    endpoint: string;
    keys: { p256dh: string; auth: string };
  };
  platform?: 'android' | 'ios' | 'desktop';
  isStandalone?: boolean;
  timezone?: string;
  language?: SupportedLanguage;
  quietHoursEnabled?: boolean;
  quietHoursStart?: string;
  quietHoursEnd?: string;
  vacationMode?: boolean;
  caretakerConfigured?: boolean;
  userAgent?: string;
  fetcher?: typeof fetch;
}): Promise<{ storedInDatabase: boolean; subscriptionCount: number }> {
  const nowIso = new Date().toISOString();
  const nextSub: StoredPushSubscription = {
    endpoint: params.subscription.endpoint.trim(),
    p256dh: params.subscription.keys.p256dh.trim(),
    auth: params.subscription.keys.auth.trim(),
    platform: params.platform || 'desktop',
    isStandalone: Boolean(params.isStandalone),
    updatedAt: nowIso,
  };

  const existing = userPushRegistry.get(params.userId);
  const dedupedSubs = [
    ...(existing?.subscriptions || []).filter((s) => s.endpoint !== nextSub.endpoint),
    nextSub,
  ].slice(-6);

  userPushRegistry.set(
    params.userId,
    {
      userId: params.userId,
      subscriptions: dedupedSubs,
      reminders: existing?.reminders || [],
      timezone: sanitizeText(params.timezone || existing?.timezone || 'UTC', 80) || 'UTC',
      language: params.language || existing?.language || 'en',
      quietHoursEnabled: params.quietHoursEnabled ?? existing?.quietHoursEnabled ?? true,
      quietHoursStart: params.quietHoursStart || existing?.quietHoursStart || '22:30',
      quietHoursEnd: params.quietHoursEnd || existing?.quietHoursEnd || '07:00',
      vacationMode: params.vacationMode ?? existing?.vacationMode ?? false,
      caretakerConfigured: params.caretakerConfigured ?? existing?.caretakerConfigured ?? false,
      updatedAt: nowIso,
    },
    PUSH_RECORD_TTL_MS,
  );

  let storedInDatabase = false;
  const creds = getSupabaseServerCreds();
  if (creds && params.authHeader) {
    try {
      const doFetch = params.fetcher ?? fetch;
      const resp = await doFetch(
        `${creds.url}/rest/v1/push_subscriptions?on_conflict=user_id,endpoint`,
        {
          method: 'POST',
          headers: {
            apikey: creds.anonKey,
            Authorization: params.authHeader,
            'Content-Type': 'application/json',
            Prefer: 'resolution=merge-duplicates,return=minimal',
          },
          body: JSON.stringify({
            user_id: params.userId,
            endpoint: nextSub.endpoint,
            p256dh: nextSub.p256dh,
            auth: nextSub.auth,
            platform: nextSub.platform,
            is_standalone: nextSub.isStandalone,
            timezone: sanitizeText(params.timezone || 'UTC', 80) || 'UTC',
            quiet_hours_enabled: params.quietHoursEnabled ?? true,
            quiet_hours_start: params.quietHoursStart || '22:30',
            quiet_hours_end: params.quietHoursEnd || '07:00',
            vacation_mode: Boolean(params.vacationMode),
            caretaker_configured: Boolean(params.caretakerConfigured),
            user_agent: sanitizeText(params.userAgent || '', 200),
            updated_at: nowIso,
          }),
          signal: AbortSignal.timeout(4000),
        },
      );
      storedInDatabase = resp.ok;
    } catch {
      storedInDatabase = false;
    }
  }

  return {
    storedInDatabase,
    subscriptionCount: dedupedSubs.length,
  };
}

export async function removeUserPushSubscription(params: {
  userId: string;
  authHeader?: string;
  endpoint?: string;
  fetcher?: typeof fetch;
}): Promise<{ removedCount: number }> {
  const existing = userPushRegistry.get(params.userId);
  let removedCount = 0;

  if (existing) {
    if (params.endpoint) {
      const filtered = existing.subscriptions.filter((s) => s.endpoint !== params.endpoint);
      removedCount = existing.subscriptions.length - filtered.length;
      if (filtered.length === 0 && existing.reminders.length === 0) {
        userPushRegistry.delete(params.userId);
      } else {
        userPushRegistry.set(params.userId, { ...existing, subscriptions: filtered }, PUSH_RECORD_TTL_MS);
      }
    } else {
      removedCount = existing.subscriptions.length;
      userPushRegistry.delete(params.userId);
    }
  }

  const creds = getSupabaseServerCreds();
  if (creds && params.authHeader) {
    try {
      const doFetch = params.fetcher ?? fetch;
      const filter = params.endpoint
        ? `user_id=eq.${encodeURIComponent(params.userId)}&endpoint=eq.${encodeURIComponent(params.endpoint)}`
        : `user_id=eq.${encodeURIComponent(params.userId)}`;
      await doFetch(`${creds.url}/rest/v1/push_subscriptions?${filter}`, {
        method: 'DELETE',
        headers: {
          apikey: creds.anonKey,
          Authorization: params.authHeader,
        },
        signal: AbortSignal.timeout(4000),
      });
    } catch {
      // ignore if table not migrated yet
    }
  }

  return { removedCount };
}

export async function syncUserPushSchedule(params: {
  userId: string;
  authHeader?: string;
  reminders: SyncedReminderItem[];
  timezone?: string;
  language?: SupportedLanguage;
  quietHoursEnabled?: boolean;
  quietHoursStart?: string;
  quietHoursEnd?: string;
  vacationMode?: boolean;
  caretakerConfigured?: boolean;
  fetcher?: typeof fetch;
}): Promise<{ reminderCount: number; activeSubscriptions: number }> {
  const nowIso = new Date().toISOString();
  const existing = userPushRegistry.get(params.userId);
  const cleanReminders = params.reminders.slice(0, 60);

  const nextRecord: UserPushDispatchRecord = {
    userId: params.userId,
    subscriptions: existing?.subscriptions || [],
    reminders: cleanReminders,
    timezone: sanitizeText(params.timezone || existing?.timezone || 'UTC', 80) || 'UTC',
    language: params.language || existing?.language || 'en',
    quietHoursEnabled: params.quietHoursEnabled ?? existing?.quietHoursEnabled ?? true,
    quietHoursStart: params.quietHoursStart || existing?.quietHoursStart || '22:30',
    quietHoursEnd: params.quietHoursEnd || existing?.quietHoursEnd || '07:00',
    vacationMode: params.vacationMode ?? existing?.vacationMode ?? false,
    caretakerConfigured: params.caretakerConfigured ?? existing?.caretakerConfigured ?? false,
    updatedAt: nowIso,
  };

  userPushRegistry.set(params.userId, nextRecord, PUSH_RECORD_TTL_MS);

  const creds = getSupabaseServerCreds();
  if (creds && params.authHeader) {
    try {
      const doFetch = params.fetcher ?? fetch;
      await doFetch(
        `${creds.url}/rest/v1/push_subscriptions?user_id=eq.${encodeURIComponent(params.userId)}`,
        {
          method: 'PATCH',
          headers: {
            apikey: creds.anonKey,
            Authorization: params.authHeader,
            'Content-Type': 'application/json',
            Prefer: 'return=minimal',
          },
          body: JSON.stringify({
            timezone: nextRecord.timezone,
            quiet_hours_enabled: nextRecord.quietHoursEnabled,
            quiet_hours_start: nextRecord.quietHoursStart,
            quiet_hours_end: nextRecord.quietHoursEnd,
            vacation_mode: nextRecord.vacationMode,
            caretaker_configured: nextRecord.caretakerConfigured,
            updated_at: nowIso,
          }),
          signal: AbortSignal.timeout(4000),
        },
      );
    } catch {
      // ignore if table not migrated yet
    }
  }

  return {
    reminderCount: cleanReminders.length,
    activeSubscriptions: nextRecord.subscriptions.length,
  };
}

export async function sendWebPushToSubscription(params: {
  subscription: Pick<StoredPushSubscription, 'endpoint' | 'p256dh' | 'auth'>;
  payload: WebPushPayload;
  vapid?: VapidConfig | null;
  ttlSeconds?: number;
  urgency?: 'very-low' | 'low' | 'normal' | 'high';
  fetcher?: typeof fetch;
}): Promise<{ ok: boolean; status: number; gone?: boolean }> {
  const vapid = params.vapid ?? getVapidConfig();
  if (!vapid) {
    return { ok: false, status: 503 };
  }
  if (!isValidPushEndpointUrl(params.subscription.endpoint)) {
    return { ok: false, status: 400 };
  }

  const encryptedBody = encryptWebPushPayload({
    payloadJson: JSON.stringify(params.payload),
    p256dh: params.subscription.p256dh,
    auth: params.subscription.auth,
  });

  const { authorization } = buildVapidAuthorizationHeader({
    endpoint: params.subscription.endpoint,
    vapid,
  });

  const doFetch = params.fetcher ?? fetch;
  const resp = await doFetch(params.subscription.endpoint, {
    method: 'POST',
    headers: {
      Authorization: authorization,
      'Content-Encoding': 'aes128gcm',
      'Content-Type': 'application/octet-stream',
      TTL: String(params.ttlSeconds ?? 3600),
      Urgency: params.urgency ?? 'normal',
    },
    body: encryptedBody as unknown as BodyInit,
    redirect: 'error',
    signal: AbortSignal.timeout(8000),
  });

  if (resp.status === 404 || resp.status === 410) {
    return { ok: false, status: resp.status, gone: true };
  }

  return { ok: resp.ok, status: resp.status };
}

export async function sendTestPushToUser(params: {
  userId: string;
  language?: SupportedLanguage;
  fetcher?: typeof fetch;
}): Promise<{
  vapidConfigured: boolean;
  attempted: number;
  delivered: number;
  removedExpired: number;
}> {
  const vapid = getVapidConfig();
  const record = userPushRegistry.get(params.userId);
  if (!vapid || !record || record.subscriptions.length === 0) {
    return {
      vapidConfigured: vapid !== null,
      attempted: record?.subscriptions.length || 0,
      delivered: 0,
      removedExpired: 0,
    };
  }

  const isHi = (params.language || record.language) === 'hi';
  const payload: WebPushPayload = {
    title: isHi ? 'Plantify देखभाल रिमाइंडर' : 'Plantify Care Reminder',
    body: isHi
      ? 'परीक्षण सूचना सफल रही — शांत समय (Quiet Hours) हमेशा मान्य रहेगा।'
      : 'Test background alert — quiet hours are automatically respected.',
    tag: 'plantify-test-reminder',
    url: buildNotificationDeepLink({ view: 'settings' }),
    view: 'settings',
    reminderKind: 'test',
    isTestAlert: true,
    quietHoursEnabled: record.quietHoursEnabled,
    quietHoursStart: record.quietHoursStart,
    quietHoursEnd: record.quietHoursEnd,
    timezone: record.timezone,
    vacationMode: record.vacationMode,
  };

  let delivered = 0;
  const expiredEndpoints = new Set<string>();

  for (const sub of record.subscriptions) {
    try {
      const res = await sendWebPushToSubscription({
        subscription: sub,
        payload,
        vapid,
        urgency: 'high',
        fetcher: params.fetcher,
      });
      if (res.ok) delivered++;
      if (res.gone) expiredEndpoints.add(sub.endpoint);
    } catch {
      // continue to other registered devices
    }
  }

  if (expiredEndpoints.size > 0) {
    userPushRegistry.set(
      params.userId,
      {
        ...record,
        subscriptions: record.subscriptions.filter((s) => !expiredEndpoints.has(s.endpoint)),
      },
      PUSH_RECORD_TTL_MS,
    );
  }

  return {
    vapidConfigured: true,
    attempted: record.subscriptions.length,
    delivered,
    removedExpired: expiredEndpoints.size,
  };
}

function getLocalDateAndTime(now: Date, timezone?: string): { date: string; time: string } {
  const tz = timezone || 'UTC';
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: tz,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).formatToParts(now);
    const get = (type: string) => parts.find((p) => p.type === type)?.value || '00';
    const hour = get('hour') === '24' ? '00' : get('hour');
    return {
      date: `${get('year')}-${get('month')}-${get('day')}`,
      time: `${hour}:${get('minute')}`,
    };
  } catch {
    return {
      date: now.toISOString().slice(0, 10),
      time: now.toISOString().slice(11, 16),
    };
  }
}

/**
 * Evaluates all registered Web Push users and sends due care or holiday-caretaker
 * notifications once per task/day while honoring quiet hours and vacation mode.
 */
export async function runNotificationDispatchCycle(
  now = new Date(),
  fetcher?: typeof fetch,
): Promise<{
  vapidConfigured: boolean;
  usersChecked: number;
  pushesSent: number;
}> {
  const vapid = getVapidConfig();
  if (!vapid) {
    return { vapidConfigured: false, usersChecked: 0, pushesSent: 0 };
  }

  let usersChecked = 0;
  let pushesSent = 0;

  for (const [userId, record] of userPushRegistry.entries()) {
    if (record.subscriptions.length === 0 || record.reminders.length === 0) continue;
    usersChecked++;

    const { date, time } = getLocalDateAndTime(now, record.timezone);
    if (
      record.quietHoursEnabled &&
      isTimeWithinQuietHours(time, record.quietHoursStart || '22:30', record.quietHoursEnd || '07:00')
    ) {
      continue;
    }

    const dueToday = record.reminders.filter(
      (r) => r.scheduledDate === date && r.recommendedTime <= time,
    );
    if (dueToday.length === 0) continue;

    let candidates: SyncedReminderItem[] = [];
    if (record.vacationMode) {
      const holidayKey = `${userId}:holiday_caretaker:${date}`;
      if (!deliveredReminderKeys.get(holidayKey)) {
        const firstPlant = dueToday[0];
        candidates = [
          {
            ...firstPlant,
            taskId: `holiday-${date}`,
            reminderKind: 'holiday_caretaker',
          },
        ];
      }
    } else {
      candidates = dueToday
        .filter((item) => !deliveredReminderKeys.get(`${userId}:${item.taskId}:${date}`))
        .slice(0, 3);
    }

    if (candidates.length === 0) continue;

    const expiredEndpoints = new Set<string>();
    for (const item of candidates) {
      const isHoliday = item.reminderKind === 'holiday_caretaker';
      const copy = formatCareReminderCopy({
        taskType: item.taskType,
        plantName: item.plantName,
        timeLabel: item.recommendedTime,
        instructions: item.instructions,
        language: record.language,
        reminderKind: isHoliday ? 'holiday_caretaker' : 'care',
        caretakerConfigured: record.caretakerConfigured,
      });

      const payload: WebPushPayload = {
        title: copy.title,
        body: copy.body,
        tag: isHoliday
          ? `holiday-caretaker-${date}`
          : `care-${item.taskId}-${item.scheduledDate}`,
        url: isHoliday
          ? buildNotificationDeepLink({ view: 'planner' })
          : buildNotificationDeepLink({ plantId: item.plantId, taskId: item.taskId, view: 'planner' }),
        plantId: isHoliday ? undefined : item.plantId,
        taskId: isHoliday ? undefined : item.taskId,
        view: 'planner',
        reminderKind: isHoliday ? 'holiday_caretaker' : 'care',
        quietHoursEnabled: record.quietHoursEnabled,
        quietHoursStart: record.quietHoursStart,
        quietHoursEnd: record.quietHoursEnd,
        timezone: record.timezone,
        vacationMode: record.vacationMode,
        actions: isHoliday
          ? []
          : [
              { action: 'done', title: record.language === 'hi' ? 'पूर्ण' : 'Done' },
              { action: 'snooze_1h', title: record.language === 'hi' ? '1 घंटे टालें' : 'Snooze 1h' },
            ],
      };

      let sentAny = false;
      for (const sub of record.subscriptions) {
        try {
          const res = await sendWebPushToSubscription({
            subscription: sub,
            payload,
            vapid,
            fetcher,
          });
          if (res.ok) {
            pushesSent++;
            sentAny = true;
          }
          if (res.gone) {
            expiredEndpoints.add(sub.endpoint);
          }
        } catch {
          // isolate single device delivery error
        }
      }

      if (sentAny) {
        const dedupeKey = isHoliday
          ? `${userId}:holiday_caretaker:${date}`
          : `${userId}:${item.taskId}:${date}`;
        deliveredReminderKeys.set(dedupeKey, now.getTime(), DELIVERED_KEY_TTL_MS);
      }
    }

    if (expiredEndpoints.size > 0) {
      userPushRegistry.set(
        userId,
        {
          ...record,
          subscriptions: record.subscriptions.filter((s) => !expiredEndpoints.has(s.endpoint)),
        },
        PUSH_RECORD_TTL_MS,
      );
    }
  }

  return {
    vapidConfigured: true,
    usersChecked,
    pushesSent,
  };
}

export function startNotificationDispatchCron(intervalMs = 5 * 60_000): void {
  if (pushIntervalTimer) return;
  pushIntervalTimer = setInterval(() => {
    void runNotificationDispatchCycle(new Date());
  }, intervalMs);
  if (typeof pushIntervalTimer.unref === 'function') {
    pushIntervalTimer.unref();
  }
}

export function stopNotificationDispatchCron(): void {
  if (pushIntervalTimer) {
    clearInterval(pushIntervalTimer);
    pushIntervalTimer = null;
  }
}
