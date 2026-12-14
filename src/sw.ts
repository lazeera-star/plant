import { CacheableResponsePlugin } from 'workbox-cacheable-response';
import { ExpirationPlugin } from 'workbox-expiration';
import { cleanupOutdatedCaches, precacheAndRoute } from 'workbox-precaching';
import { registerRoute } from 'workbox-routing';
import { CacheFirst } from 'workbox-strategies';
import { applyLocalTaskActionToDexie, getOfflineDb } from './lib/offlineDb.ts';
import { findDueLocalReminders } from './lib/localReminders.ts';

interface SWNotificationAction {
  action: string;
  title: string;
}

interface SWNotificationData {
  ownerId?: string;
  taskId?: string;
  plantId?: string;
  notificationType?: string;
  timezone?: string;
  url?: string;
}

interface SWNotification extends Notification {
  readonly data: SWNotificationData;
}

interface SWWindowClient {
  url: string;
  focus: () => Promise<SWWindowClient>;
  postMessage: (msg: unknown) => void;
}

interface SWGlobal {
  __WB_MANIFEST: Array<string | { url: string; revision: string | null }>;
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
  event.waitUntil(sw.clients.claim());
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

// ---------------------------------------------------------------------------
// 1. Notification Action Click Handler ("Done" and "Snooze 1h")
// ---------------------------------------------------------------------------
sw.addEventListener(
  'notificationclick',
  (event: { action: string; notification: SWNotification; waitUntil: (p: Promise<unknown>) => void }) => {
    event.notification.close();
    const { ownerId, taskId, timezone } = event.notification.data || {};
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

    event.waitUntil(
      sw.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clientsList) => {
        for (const client of clientsList) {
          if (client.url) {
            return client.focus();
          }
        }
        return sw.clients.openWindow('/');
      }),
    );
  },
);

// ---------------------------------------------------------------------------
// 3. Background Sync Handler ('plantify-outbox-sync')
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
// 4. Local Offline Reminder Check via Pre-fetched Dexie Schedules
// ---------------------------------------------------------------------------
sw.addEventListener(
  'message',
  (event: {
    data?: {
      type?: string;
      ownerId?: string;
      quietHoursEnabled?: boolean;
      quietHoursStart?: string;
      quietHoursEnd?: string;
      timezone?: string;
      vacationMode?: boolean;
    };
    waitUntil?: (p: Promise<unknown>) => void;
  }) => {
    const msg = event.data;
    if (!msg || msg.type !== 'SYNC_OFFLINE_REMINDERS' || !msg.ownerId) return;
    if (msg.vacationMode) return;

    const ownerId = msg.ownerId;
    const tz = msg.timezone || 'UTC';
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
        await sw.registration.showNotification(
          `PLANTIFY: ${item.taskType.replace(/_/g, ' ')} — ${item.plantName}`,
          {
            body: `${item.instructions} (Offline local schedule)`,
            tag: `local-${item.taskId}-${item.scheduledDate}`,
            icon: '/pwa-192x192.png',
            badge: '/pwa-192x192.png',
            data: {
              ownerId,
              taskId: item.taskId,
              plantId: item.plantId,
              notificationType: item.taskType,
              timezone: tz,
            },
            actions: [
              { action: 'done', title: 'Done' },
              { action: 'snooze_1h', title: 'Snooze 1h' },
            ],
          },
        );
        await db.scheduledReminders.update(item.id, { firedAtMs: now.getTime() });
      }
    })();

    if (typeof event.waitUntil === 'function') {
      event.waitUntil(taskPromise);
    }
  },
);
