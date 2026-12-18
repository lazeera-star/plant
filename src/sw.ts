import { CacheableResponsePlugin } from 'workbox-cacheable-response';
import { ExpirationPlugin } from 'workbox-expiration';
import { cleanupOutdatedCaches, matchPrecache, precacheAndRoute } from 'workbox-precaching';
import { registerRoute } from 'workbox-routing';
import { CacheFirst, NetworkFirst, NetworkOnly } from 'workbox-strategies';
import { applyLocalTaskActionToDexie, getOfflineDb } from './lib/offlineDb.ts';
import { findDueLocalReminders } from './lib/localReminders.ts';
import { isLocalTimeQuietHours } from './lib/offlineSync.ts';
import {
  buildNotificationDeepLink,
  formatCareReminderCopy,
} from './lib/mobileNotificationPlatform.ts';
import type { UserSchedule } from './types.ts';

interface SWNotificationAction {
  action: string;
  title: string;
}

interface SWNotificationData {
  ownerId?: string;
  taskId?: string;
  plantId?: string;
  view?: 'dashboard' | 'plants' | 'identify' | 'planner' | 'calendar' | 'assistant' | 'settings';
  notificationType?: string;
  reminderKind?: 'care' | 'holiday_caretaker' | 'test';
  timezone?: string;
  url?: string;
}

interface SWNotification extends Notification {
  readonly data: SWNotificationData;
}

interface SWWindowClient {
  url: string;
  focus: () => Promise<SWWindowClient>;
  navigate?: (url: string) => Promise<SWWindowClient | null>;
  postMessage: (msg: unknown) => void;
}

interface SWPushEvent {
  data?: {
    json?: () => unknown;
    text?: () => string;
  } | null;
  waitUntil: (p: Promise<unknown>) => void;
}

interface SWPushSubscriptionChangeEvent {
  oldSubscription?: PushSubscription;
  newSubscription?: PushSubscription;
  waitUntil: (p: Promise<unknown>) => void;
}

interface SWGlobal {
  __WB_MANIFEST: Array<string | { url: string; revision: string | null }>;
  location: Location;
  skipWaiting: () => Promise<void>;
  clients: {
    claim: () => Promise<void>;
    matchAll: (opts?: { type?: string; includeUncontrolled?: boolean }) => Promise<SWWindowClient[]>;
    openWindow: (url: string) => Promise<SWWindowClient | null>;
  };
  registration: ServiceWorkerRegistration & {
    sync?: { register: (tag: string) => Promise<void> };
    showNotification: (
      title: string,
      options?: NotificationOptions & { actions?: SWNotificationAction[] },
    ) => Promise<void>;
  };
  addEventListener: (type: string, listener: (event: any) => void) => void;
}

declare global {
  interface Window {
    __WB_MANIFEST: Array<string | { url: string; revision: string | null }>;
  }
}

const sw = globalThis as unknown as SWGlobal;

const ACTIVE_RUNTIME_CACHES = new Set([
  'plantify-pages-cache-v2',
  'plantify-fonts-cache',
  'plantify-wikimedia-images-cache',
]);

// Always prefer fresh HTML on navigation so updated builds never serve stale
// index.html referencing removed chunks; fall back to precached shell offline.
const navigationStrategy = new NetworkFirst({
  cacheName: 'plantify-pages-cache-v2',
  networkTimeoutSeconds: 4,
  plugins: [
    new CacheableResponsePlugin({ statuses: [200] }),
    new ExpirationPlugin({ maxEntries: 8, maxAgeSeconds: 60 * 60 * 24 * 7 }),
  ],
});

// Never cache any /api or /api/* responses (GET, POST, PUT, PATCH, DELETE)
const apiNetworkOnly = new NetworkOnly();
for (const method of ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'] as const) {
  registerRoute(
    ({ url }) => url.pathname === '/api' || url.pathname.startsWith('/api/'),
    apiNetworkOnly,
    method,
  );
}

registerRoute(
  ({ request, url }) =>
    request.mode === 'navigate' && url.pathname !== '/api' && !url.pathname.startsWith('/api/'),
  async (options) => {
    try {
      const response = await navigationStrategy.handle(options);
      if (response) return response;
    } catch {
      // Fall back to precached index.html below when offline
    }
    const precached = (await matchPrecache('/index.html')) || (await matchPrecache('index.html'));
    if (precached) return precached;
    return fetch(options.request);
  },
);

// Precache bundled app shell assets from VitePWA injectManifest
cleanupOutdatedCaches();
precacheAndRoute(self.__WB_MANIFEST);

// Runtime cache for Google Fonts and Wikimedia Commons botanical photos
registerRoute(
  ({ url }) => url.origin === 'https://fonts.googleapis.com' || url.origin === 'https://fonts.gstatic.com',
  new CacheFirst({
    cacheName: 'plantify-fonts-cache',
    plugins: [
      new CacheableResponsePlugin({ statuses: [0, 200] }),
      new ExpirationPlugin({ maxEntries: 16, maxAgeSeconds: 60 * 60 * 24 * 365 }),
    ],
  }),
);

registerRoute(
  ({ url }) => url.origin === 'https://upload.wikimedia.org' || url.origin === 'https://thumb.wikimedia.org',
  new CacheFirst({
    cacheName: 'plantify-wikimedia-images-cache',
    plugins: [
      new CacheableResponsePlugin({ statuses: [0, 200] }),
      new ExpirationPlugin({ maxEntries: 300, maxAgeSeconds: 60 * 60 * 24 * 30 }),
    ],
  }),
);

sw.addEventListener('install', () => {
  void sw.skipWaiting();
});

sw.addEventListener('activate', (event: { waitUntil: (p: Promise<unknown>) => void }) => {
  event.waitUntil(
    (async () => {
      if (typeof caches !== 'undefined') {
        const keys = await caches.keys();
        await Promise.all(
          keys
            .filter((key) => !key.startsWith('workbox-precache') && !ACTIVE_RUNTIME_CACHES.has(key))
            .map((key) => caches.delete(key)),
        );
      }
      await sw.clients.claim();
    })(),
  );
});

function broadcastToClients(message: Record<string, unknown>) {
  if (typeof BroadcastChannel !== 'undefined') {
    try {
      const ch = new BroadcastChannel('plantify-sw-sync');
      ch.postMessage(message);
      ch.close();
    } catch {
      // ignore BroadcastChannel failures
    }
  }
  return sw.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clientsList) => {
    for (const client of clientsList) {
      client.postMessage(message);
    }
  });
}

function getLocalHHMM(now: Date, timezone?: string): string {
  const tz = timezone || 'UTC';
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: tz,
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).formatToParts(now);
    const get = (t: string) => parts.find((p) => p.type === t)?.value || '00';
    const hour = get('hour') === '24' ? '00' : get('hour');
    return `${hour}:${get('minute')}`;
  } catch {
    return now.toISOString().slice(11, 16);
  }
}

function resolveSafeTargetUrl(data: SWNotificationData): string {
  if (typeof data.url === 'string' && data.url.startsWith('/') && !data.url.startsWith('//')) {
    return data.url;
  }
  return buildNotificationDeepLink({
    plantId: data.plantId,
    taskId: data.taskId,
    view: data.view,
  });
}

// ---------------------------------------------------------------------------
// 1. Background Web Push Event Handler (Android Chrome & iOS Home Screen PWA)
// ---------------------------------------------------------------------------
sw.addEventListener('push', (event: SWPushEvent) => {
  const task = (async () => {
    let payload: {
      title?: string;
      body?: string;
      tag?: string;
      url?: string;
      plantId?: string;
      taskId?: string;
      view?: SWNotificationData['view'];
      reminderKind?: 'care' | 'holiday_caretaker' | 'test';
      quietHoursEnabled?: boolean;
      quietHoursStart?: string;
      quietHoursEnd?: string;
      timezone?: string;
      vacationMode?: boolean;
      isTestAlert?: boolean;
      actions?: SWNotificationAction[];
    } = {};

    if (event.data) {
      try {
        const parsed = event.data.json?.();
        if (parsed && typeof parsed === 'object') {
          payload = parsed as typeof payload;
        }
      } catch {
        const text = event.data.text?.();
        if (text) {
          payload = { body: text };
        }
      }
    }

    const isTest = Boolean(payload.isTestAlert || payload.reminderKind === 'test');
    if (!isTest) {
      if (payload.vacationMode && payload.reminderKind !== 'holiday_caretaker') {
        return;
      }
      if (payload.quietHoursEnabled) {
        const hhmm = getLocalHHMM(new Date(), payload.timezone);
        const quietSchedule = {
          quietHoursEnabled: true,
          quietHoursStart: payload.quietHoursStart || '22:30',
          quietHoursEnd: payload.quietHoursEnd || '07:00',
        } as UserSchedule;
        if (isLocalTimeQuietHours(hhmm, quietSchedule)) {
          return;
        }
      }
    }

    const title = payload.title || 'Plantify Care Reminder';
    const body = payload.body || 'Tap to check your plants and care schedule.';
    const targetUrl = resolveSafeTargetUrl({
      url: payload.url,
      plantId: payload.plantId,
      taskId: payload.taskId,
      view: payload.view,
    });

    await sw.registration.showNotification(title, {
      body,
      tag: payload.tag || 'plantify-push-reminder',
      icon: '/pwa-192x192.png',
      badge: '/pwa-192x192.png',
      data: {
        plantId: payload.plantId,
        taskId: payload.taskId,
        view: payload.view,
        reminderKind: payload.reminderKind,
        timezone: payload.timezone,
        url: targetUrl,
      },
      actions: Array.isArray(payload.actions) ? payload.actions : undefined,
    });
  })();

  event.waitUntil(task);
});

// ---------------------------------------------------------------------------
// 2. Push Subscription Rotation Handler
// ---------------------------------------------------------------------------
sw.addEventListener('pushsubscriptionchange', (event: SWPushSubscriptionChangeEvent) => {
  event.waitUntil(
    (async () => {
      try {
        const reg = sw.registration as ServiceWorkerRegistration;
        if (!event.newSubscription && event.oldSubscription?.options && reg.pushManager) {
          await reg.pushManager.subscribe(event.oldSubscription.options).catch(() => null);
        }
        await broadcastToClients({ type: 'SW_PUSH_SUBSCRIPTION_CHANGED' });
      } catch {
        // ignore if browser suppresses auto-resubscribe while closed
      }
    })(),
  );
});

// ---------------------------------------------------------------------------
// 3. Notification Tap & Action Click Handler ("Done", "Snooze 1h", Deep Link)
// ---------------------------------------------------------------------------
sw.addEventListener(
  'notificationclick',
  (event: { action: string; notification: SWNotification; waitUntil: (p: Promise<unknown>) => void }) => {
    event.notification.close();
    const data = event.notification.data || {};
    const { ownerId, taskId, plantId, view, reminderKind, timezone } = data;
    const action = event.action;

    if ((action === 'done' || action === 'snooze_1h') && ownerId && taskId) {
      event.waitUntil(
        (async () => {
          await applyLocalTaskActionToDexie({
            ownerId,
            taskId,
            action,
            timezone,
            notes: `Actioned directly from local notification (${action}).`,
          });

          await broadcastToClients({
            type: 'SW_NOTIFICATION_TASK_ACTION',
            ownerId,
            taskId,
            action,
            eventId: `${ownerId}:${taskId}:${action}:${Date.now()}`,
          });

          if (sw.registration.sync && typeof sw.registration.sync.register === 'function') {
            try {
              await sw.registration.sync.register('plantify-outbox-sync');
            } catch {
              // ignore if background sync unavailable
            }
          }
        })(),
      );
      return;
    }

    const targetPath = resolveSafeTargetUrl(data);
    const fullTargetUrl = new URL(targetPath, sw.location.origin).href;

    event.waitUntil(
      (async () => {
        const clientsList = await sw.clients.matchAll({ type: 'window', includeUncontrolled: true });
        for (const client of clientsList) {
          if (client.url && client.url.startsWith(sw.location.origin)) {
            await client.focus();
            client.postMessage({
              type: 'SW_OPEN_PLANT_REMINDER',
              plantId,
              taskId,
              view: view || (plantId ? undefined : 'planner'),
              reminderKind,
              url: targetPath,
            });
            return client;
          }
        }
        return sw.clients.openWindow(fullTargetUrl);
      })(),
    );
  },
);

// ---------------------------------------------------------------------------
// 4. Background Sync Handler ('plantify-outbox-sync')
// ---------------------------------------------------------------------------
sw.addEventListener('sync', (event: { tag: string; waitUntil: (p: Promise<unknown>) => void }) => {
  if (event.tag === 'plantify-outbox-sync') {
    event.waitUntil(
      broadcastToClients({
        type: 'SW_REQUEST_OUTBOX_FLUSH',
        triggeredAt: new Date().toISOString(),
      }),
    );
  }
});

// ---------------------------------------------------------------------------
// 5. Local Offline Reminder Check via Pre-fetched Dexie Schedules
// ---------------------------------------------------------------------------
sw.addEventListener(
  'message',
  (event: {
    data?: {
      type?: string;
      ownerId?: string;
      language?: 'en' | 'hi';
      permissionGranted?: boolean;
      quietHoursEnabled?: boolean;
      quietHoursStart?: string;
      quietHoursEnd?: string;
      timezone?: string;
      vacationMode?: boolean;
      caretakerConfigured?: boolean;
    };
    waitUntil?: (p: Promise<unknown>) => void;
  }) => {
    const msg = event.data;
    if (msg?.type === 'SKIP_WAITING') {
      void sw.skipWaiting();
      return;
    }
    if (!msg || msg.type !== 'SYNC_OFFLINE_REMINDERS' || !msg.ownerId) return;
    if (!msg.permissionGranted) return;
    if (msg.vacationMode) return;

    const ownerId = msg.ownerId;
    const tz = msg.timezone || 'UTC';
    const lang = msg.language === 'hi' ? 'hi' : 'en';
    const taskPromise = (async () => {
      const db = getOfflineDb();
      const reminders = await db.scheduledReminders.where('ownerId').equals(ownerId).toArray();
      const now = new Date();
      const due = findDueLocalReminders(
        reminders,
        {
          ownerId,
          timezone: tz,
          reminderMethod: 'in_app',
          quietHoursEnabled: Boolean(msg.quietHoursEnabled),
          quietHoursStart: msg.quietHoursStart || '22:30',
          quietHoursEnd: msg.quietHoursEnd || '07:00',
          unavailableDays: [],
          weekday: {
            wakeUpTime: '06:30',
            sleepTime: '22:30',
            workStartTime: '09:00',
            workEndTime: '17:00',
            lunchStartTime: '13:00',
            lunchEndTime: '13:45',
            preferredCareStart: '07:00',
            preferredCareEnd: '08:00',
            freePeriods: [],
            busyPeriods: [],
          },
          weekend: {
            wakeUpTime: '07:30',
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
        },
        now,
        { vacationMode: Boolean(msg.vacationMode) },
      );

      for (const item of due.slice(0, 3)) {
        const copy = formatCareReminderCopy({
          taskType: item.taskType,
          plantName: item.plantName,
          timeLabel: item.recommendedTime,
          instructions: item.instructions,
          language: lang,
          reminderKind: 'care',
        });
        const deepLink = buildNotificationDeepLink({
          plantId: item.plantId,
          taskId: item.taskId,
          view: 'planner',
        });

        await sw.registration.showNotification(copy.title, {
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
          },
          actions: [
            { action: 'done', title: lang === 'hi' ? 'पूर्ण' : 'Done' },
            { action: 'snooze_1h', title: lang === 'hi' ? '1 घंटे टालें' : 'Snooze 1h' },
          ],
        });
        await db.scheduledReminders.update(item.id, { firedAtMs: now.getTime() });
      }
    })();

    if (typeof event.waitUntil === 'function') {
      event.waitUntil(taskPromise);
    }
  },
);
