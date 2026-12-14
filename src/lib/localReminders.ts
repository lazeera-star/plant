import { apiFetchJson } from './apiClient.ts';
import { getOfflineDb, type ScheduledLocalReminder } from './offlineDb.ts';
import { filterNextDaysTasks, isLocalTimeQuietHours } from './offlineSync.ts';
import {
  buildNotificationDeepLink,
  detectMobileNotificationPlatform,
  formatCareReminderCopy,
  readNotificationEnvironmentSnapshot,
  urlBase64ToUint8Array,
} from './mobileNotificationPlatform.ts';
import { getSupabaseAuthHeaders, isSupabaseConfigured } from './supabase.ts';
import { formatTime12h } from './timeFormat.ts';
import type { CareTask, SupportedLanguage, UserSchedule } from '../types.ts';

function getCurrentLocalDateAndTime(now: Date, timezone?: string): { date: string; time: string } {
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

export interface LocalReminderOptions {
  vacationMode?: boolean;
  caretakerConfigured?: boolean;
  language?: SupportedLanguage;
}

const HOLIDAY_CARETAKER_SENT_KEY_PREFIX = 'plantify_holiday_caretaker_notified_';
let lastSyncedScheduleSignature = '';

function wasHolidayCaretakerAlertSentToday(ownerId: string, date: string): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.localStorage.getItem(`${HOLIDAY_CARETAKER_SENT_KEY_PREFIX}${ownerId}`) === date;
  } catch {
    return false;
  }
}

function markHolidayCaretakerAlertSentToday(ownerId: string, date: string): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(`${HOLIDAY_CARETAKER_SENT_KEY_PREFIX}${ownerId}`, date);
  } catch {
    // ignore storage limits
  }
}

export function findDueLocalReminders(
  reminders: ScheduledLocalReminder[],
  schedule?: UserSchedule | null,
  now = new Date(),
  options?: LocalReminderOptions,
): ScheduledLocalReminder[] {
  if (options?.vacationMode) {
    return [];
  }
  const { date, time } = getCurrentLocalDateAndTime(now, schedule?.timezone);
  if (isLocalTimeQuietHours(time, schedule)) {
    return [];
  }

  return reminders.filter((r) => {
    if (r.firedAtMs) return false;
    if (r.scheduledDate !== date) return false;
    return r.recommendedTime <= time;
  });
}

async function showNotificationThroughSwOrWindow(
  title: string,
  options: NotificationOptions & {
    actions?: Array<{ action: string; title: string }>;
  },
): Promise<'service_worker' | 'window_notification' | null> {
  if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
    const reg = await navigator.serviceWorker.ready.catch(() => null);
    if (reg && typeof reg.showNotification === 'function') {
      await reg.showNotification(title, {
        icon: '/pwa-192x192.png',
        badge: '/pwa-192x192.png',
        ...options,
      });
      return 'service_worker';
    }
  }

  if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
    try {
      new Notification(title, {
        body: options.body,
        tag: options.tag,
        icon: '/pwa-192x192.png',
        data: options.data,
      });
      return 'window_notification';
    } catch {
      // Android Chrome throws Illegal constructor for direct new Notification()
      return null;
    }
  }

  return null;
}

export async function dispatchDueOfflineReminders(
  ownerId: string,
  schedule?: UserSchedule | null,
  now = new Date(),
  options?: LocalReminderOptions,
): Promise<number> {
  if (typeof window === 'undefined' || typeof Notification === 'undefined') return 0;
  if (Notification.permission !== 'granted') return 0;

  const { date, time } = getCurrentLocalDateAndTime(now, schedule?.timezone);
  if (isLocalTimeQuietHours(time, schedule)) return 0;

  const db = getOfflineDb();
  const reminders = await db.scheduledReminders.where('ownerId').equals(ownerId).toArray();
  const tz = schedule?.timezone || Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  const lang = options?.language || 'en';

  // In Holiday Mode, suppress individual plant spam and send at most one caretaker handoff reminder per day.
  if (options?.vacationMode) {
    if (wasHolidayCaretakerAlertSentToday(ownerId, date)) return 0;
    const dueTodayUnfired = reminders.filter(
      (r) => !r.firedAtMs && r.scheduledDate === date && r.recommendedTime <= time,
    );
    if (dueTodayUnfired.length === 0) return 0;

    const first = dueTodayUnfired[0];
    const copy = formatCareReminderCopy({
      taskType: first.taskType,
      plantName: first.plantName,
      language: lang,
      reminderKind: 'holiday_caretaker',
      caretakerConfigured: Boolean(options.caretakerConfigured),
    });
    const delivered = await showNotificationThroughSwOrWindow(copy.title, {
      body: copy.body,
      tag: `holiday-caretaker-${date}`,
      data: {
        ownerId,
        view: 'planner',
        url: buildNotificationDeepLink({ view: 'planner' }),
        reminderKind: 'holiday_caretaker',
        timezone: tz,
      },
    }).catch(() => null);
    if (delivered) {
      markHolidayCaretakerAlertSentToday(ownerId, date);
      return 1;
    }
    return 0;
  }

  const due = findDueLocalReminders(reminders, schedule, now, options);
  if (due.length === 0) return 0;

  let fired = 0;

  for (const item of due.slice(0, 4)) {
    const timeLabel12h = formatTime12h(item.recommendedTime, lang);
    const copy = formatCareReminderCopy({
      taskType: item.taskType,
      plantName: item.plantName,
      timeLabel: timeLabel12h,
      instructions: item.instructions,
      language: lang,
      reminderKind: 'care',
    });

    const deepLink = buildNotificationDeepLink({
      plantId: item.plantId,
      taskId: item.taskId,
      view: 'planner',
    });

    const notifOptions: NotificationOptions & {
      actions?: Array<{ action: string; title: string }>;
    } = {
      body: copy.body,
      tag: `local-${item.taskId}-${item.scheduledDate}`,
      icon: '/pwa-192x192.png',
      badge: '/pwa-192x192.png',
      data: {
        ownerId,
        taskId: item.taskId,
        plantId: item.plantId,
        view: 'planner',
        url: deepLink,
        notificationType: item.taskType,
        timezone: tz,
        source: 'offline_local_fallback',
      },
      actions: [
        { action: 'done', title: lang === 'hi' ? 'पूर्ण' : 'Done' },
        { action: 'snooze_1h', title: lang === 'hi' ? '1 घंटे टालें' : 'Snooze 1h' },
      ],
    };

    try {
      const channel = await showNotificationThroughSwOrWindow(copy.title, notifOptions);
      if (channel) {
        await db.scheduledReminders.update(item.id, { firedAtMs: now.getTime() });
        fired++;
      }
    } catch {
      // ignore if browser suppresses local notification
    }
  }

  return fired;
}

export type BrowserNotificationPermission = NotificationPermission | 'unsupported';

export function getBrowserNotificationPermission(): BrowserNotificationPermission {
  if (typeof window === 'undefined' || typeof Notification === 'undefined') {
    return 'unsupported';
  }
  return Notification.permission;
}

export async function requestBrowserNotificationPermission(): Promise<BrowserNotificationPermission> {
  if (typeof window === 'undefined' || typeof Notification === 'undefined') {
    return 'unsupported';
  }
  if (Notification.permission === 'denied') {
    // Respect denied state without repeatedly prompting the user.
    return 'denied';
  }
  try {
    return await Notification.requestPermission();
  } catch {
    return Notification.permission;
  }
}

export async function showLocalTaskNotification(params: {
  title: string;
  body: string;
  tag?: string;
  plantId?: string;
  taskId?: string;
  view?: 'dashboard' | 'plants' | 'identify' | 'planner' | 'calendar' | 'assistant' | 'settings';
}): Promise<boolean> {
  if (typeof window === 'undefined' || typeof Notification === 'undefined') {
    return false;
  }
  if (Notification.permission !== 'granted') return false;

  const url = buildNotificationDeepLink({
    plantId: params.plantId,
    taskId: params.taskId,
    view: params.view,
  });

  try {
    const channel = await showNotificationThroughSwOrWindow(params.title, {
      body: params.body,
      tag: params.tag,
      icon: '/pwa-192x192.png',
      badge: '/pwa-192x192.png',
      data: {
        plantId: params.plantId,
        taskId: params.taskId,
        view: params.view,
        url,
      },
    });
    return channel !== null;
  } catch {
    return false;
  }
}

export async function notifyServiceWorkerScheduleRefresh(
  ownerId: string,
  schedule?: UserSchedule | null,
  options?: LocalReminderOptions,
): Promise<boolean> {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return false;
  const permissionGranted = getBrowserNotificationPermission() === 'granted';
  try {
    const reg = await navigator.serviceWorker.ready;
    if (!reg.active) return false;
    reg.active.postMessage({
      type: 'SYNC_OFFLINE_REMINDERS',
      ownerId,
      language: options?.language || 'en',
      permissionGranted,
      quietHoursEnabled: Boolean(schedule?.quietHoursEnabled),
      quietHoursStart: schedule?.quietHoursStart || '22:30',
      quietHoursEnd: schedule?.quietHoursEnd || '07:00',
      timezone: schedule?.timezone || Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC',
      vacationMode: Boolean(options?.vacationMode),
      caretakerConfigured: Boolean(options?.caretakerConfigured),
    });
    return true;
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------------------
// Mobile Web Push Subscription & Server Sync Helpers
// ---------------------------------------------------------------------------

export async function fetchWebPushServerConfig(): Promise<{
  webPushConfigured: boolean;
  vapidPublicKey: string | null;
}> {
  if (!isSupabaseConfigured || (typeof navigator !== 'undefined' && !navigator.onLine)) {
    return { webPushConfigured: false, vapidPublicKey: null };
  }
  try {
    const headers = await getSupabaseAuthHeaders();
    return await apiFetchJson<{ webPushConfigured: boolean; vapidPublicKey: string | null }>(
      '/api/notifications/push-config',
      { headers, timeoutMs: 8000 },
    );
  } catch {
    return { webPushConfigured: false, vapidPublicKey: null };
  }
}

export async function getExistingWebPushSubscription(): Promise<PushSubscription | null> {
  if (
    typeof window === 'undefined' ||
    typeof navigator === 'undefined' ||
    !('serviceWorker' in navigator) ||
    !('PushManager' in window)
  ) {
    return null;
  }
  try {
    const reg = await navigator.serviceWorker.ready;
    if (!reg.pushManager) return null;
    return await reg.pushManager.getSubscription();
  } catch {
    return null;
  }
}

export async function subscribeDeviceToWebPush(params: {
  schedule?: UserSchedule | null;
  language?: SupportedLanguage;
  vacationMode?: boolean;
  caretakerConfigured?: boolean;
}): Promise<{
  subscribed: boolean;
  vapidConfigured: boolean;
  reason: 'subscribed' | 'local_sw_only' | 'permission_not_granted' | 'unsupported';
}> {
  if (getBrowserNotificationPermission() !== 'granted') {
    return { subscribed: false, vapidConfigured: false, reason: 'permission_not_granted' };
  }

  const snap = readNotificationEnvironmentSnapshot();
  const platformInfo = detectMobileNotificationPlatform(snap);
  if (!platformInfo.hasServiceWorker || !platformInfo.hasPushManager) {
    return { subscribed: false, vapidConfigured: false, reason: 'local_sw_only' };
  }

  const config = await fetchWebPushServerConfig();
  if (!config.webPushConfigured || !config.vapidPublicKey) {
    return { subscribed: false, vapidConfigured: false, reason: 'local_sw_only' };
  }

  try {
    const reg = await navigator.serviceWorker.ready;
    let sub = await reg.pushManager.getSubscription();
    if (!sub) {
      sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(config.vapidPublicKey),
      });
    }
    const serialized = sub.toJSON();
    if (!serialized.endpoint || !serialized.keys?.p256dh || !serialized.keys?.auth) {
      return { subscribed: false, vapidConfigured: true, reason: 'local_sw_only' };
    }

    const headers = await getSupabaseAuthHeaders();
    await apiFetchJson('/api/notifications/subscribe', {
      method: 'POST',
      headers,
      body: JSON.stringify({
        subscription: {
          endpoint: serialized.endpoint,
          expirationTime: serialized.expirationTime ?? null,
          keys: {
            p256dh: serialized.keys.p256dh,
            auth: serialized.keys.auth,
          },
        },
        platform: platformInfo.platform,
        isStandalone: platformInfo.isStandalone,
        timezone: params.schedule?.timezone || Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC',
        language: params.language || 'en',
        quietHoursEnabled: params.schedule?.quietHoursEnabled ?? true,
        quietHoursStart: params.schedule?.quietHoursStart || '22:30',
        quietHoursEnd: params.schedule?.quietHoursEnd || '07:00',
        vacationMode: Boolean(params.vacationMode),
        caretakerConfigured: Boolean(params.caretakerConfigured),
      }),
      timeoutMs: 10_000,
    });

    return { subscribed: true, vapidConfigured: true, reason: 'subscribed' };
  } catch {
    return { subscribed: false, vapidConfigured: config.webPushConfigured, reason: 'local_sw_only' };
  }
}

export async function unsubscribeDeviceFromWebPush(): Promise<boolean> {
  try {
    const sub = await getExistingWebPushSubscription();
    const endpoint = sub?.endpoint;
    if (sub) {
      await sub.unsubscribe().catch(() => false);
    }
    if (isSupabaseConfigured && (typeof navigator === 'undefined' || navigator.onLine)) {
      const headers = await getSupabaseAuthHeaders();
      await apiFetchJson('/api/notifications/unsubscribe', {
        method: 'DELETE',
        headers,
        body: JSON.stringify(endpoint ? { endpoint } : {}),
        timeoutMs: 8000,
      }).catch(() => {});
    }
    lastSyncedScheduleSignature = '';
    return true;
  } catch {
    return false;
  }
}

export async function syncMobilePushScheduleToServer(params: {
  tasks: CareTask[];
  schedule?: UserSchedule | null;
  todayStr: string;
  language?: SupportedLanguage;
  vacationMode?: boolean;
  caretakerConfigured?: boolean;
}): Promise<boolean> {
  if (getBrowserNotificationPermission() !== 'granted') return false;
  if (!isSupabaseConfigured || (typeof navigator !== 'undefined' && !navigator.onLine)) return false;

  const existingSub = await getExistingWebPushSubscription();
  if (!existingSub) return false;

  const next7 = filterNextDaysTasks(
    params.tasks.filter((t) => t.status === 'pending' || t.status === 'snoozed' || t.status === 'overdue'),
    params.todayStr,
    7,
  ).slice(0, 60);

  const payload = {
    reminders: next7.map((t) => ({
      taskId: t.id,
      plantId: t.plantId,
      plantName: t.plantName,
      taskType: t.taskType,
      scheduledDate: t.scheduledDate,
      recommendedTime: t.recommendedTime || '09:00',
      instructions: (t.instructions || '').slice(0, 380),
      reminderKind: 'care' as const,
    })),
    timezone: params.schedule?.timezone || Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC',
    language: params.language || 'en',
    quietHoursEnabled: params.schedule?.quietHoursEnabled ?? true,
    quietHoursStart: params.schedule?.quietHoursStart || '22:30',
    quietHoursEnd: params.schedule?.quietHoursEnd || '07:00',
    vacationMode: Boolean(params.vacationMode),
    caretakerConfigured: Boolean(params.caretakerConfigured),
  };

  const signature = JSON.stringify(payload);
  if (signature === lastSyncedScheduleSignature) {
    return true;
  }

  try {
    const headers = await getSupabaseAuthHeaders();
    await apiFetchJson('/api/notifications/sync-schedule', {
      method: 'POST',
      headers,
      body: signature,
      timeoutMs: 10_000,
    });
    lastSyncedScheduleSignature = signature;
    return true;
  } catch {
    return false;
  }
}

export async function sendMobileTestNotification(params: {
  language?: SupportedLanguage;
}): Promise<{
  channel: 'web_push' | 'service_worker' | 'window_notification' | 'in_app_only';
  delivered: boolean;
}> {
  const isHi = params.language === 'hi';
  const perm = getBrowserNotificationPermission();
  if (perm !== 'granted') {
    return { channel: 'in_app_only', delivered: false };
  }

  // Try real server-side Web Push delivery first if subscribed & online
  if (isSupabaseConfigured && (typeof navigator === 'undefined' || navigator.onLine)) {
    const existingSub = await getExistingWebPushSubscription();
    if (existingSub) {
      try {
        const headers = await getSupabaseAuthHeaders();
        const pushRes = await apiFetchJson<{
          vapidConfigured: boolean;
          attempted: number;
          delivered: number;
        }>('/api/notifications/test', {
          method: 'POST',
          headers,
          body: JSON.stringify({ language: params.language || 'en' }),
          timeoutMs: 10_000,
        });
        if (pushRes.delivered > 0) {
          return { channel: 'web_push', delivered: true };
        }
      } catch {
        // Fall through to Service Worker local notification
      }
    }
  }

  // Fallback to real Service Worker notification (required on Android Chrome)
  const localChannel = await showNotificationThroughSwOrWindow(
    isHi ? 'Plantify देखभाल रिमाइंडर' : 'Plantify Care Reminder',
    {
      body: isHi
        ? 'यह एक परीक्षण सूचना है — शांत समय में सूचनाएँ अपने आप रुक जाती हैं।'
        : 'Test alert — reminders automatically pause during quiet hours.',
      tag: 'plantify-test-reminder',
      icon: '/pwa-192x192.png',
      badge: '/pwa-192x192.png',
      data: {
        view: 'settings',
        url: buildNotificationDeepLink({ view: 'settings' }),
        reminderKind: 'test',
      },
    },
  );

  return {
    channel: localChannel || 'in_app_only',
    delivered: localChannel !== null,
  };
}
