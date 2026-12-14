import { getOfflineDb, type ScheduledLocalReminder } from './offlineDb.ts';
import { isLocalTimeQuietHours } from './offlineSync.ts';
import { formatTime12h } from './timeFormat.ts';
import type { UserSchedule } from '../types.ts';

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

export async function dispatchDueOfflineReminders(
  ownerId: string,
  schedule?: UserSchedule | null,
  now = new Date(),
  options?: LocalReminderOptions,
): Promise<number> {
  if (options?.vacationMode) return 0;
  if (typeof window === 'undefined' || typeof Notification === 'undefined') return 0;
  if (Notification.permission !== 'granted') return 0;

  const db = getOfflineDb();
  const reminders = await db.scheduledReminders.where('ownerId').equals(ownerId).toArray();
  const due = findDueLocalReminders(reminders, schedule, now, options);
  if (due.length === 0) return 0;

  let fired = 0;
  const reg = 'serviceWorker' in navigator ? await navigator.serviceWorker.ready.catch(() => null) : null;
  const tz = schedule?.timezone || Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';

  for (const item of due.slice(0, 4)) {
    const timeLabel12h = formatTime12h(item.recommendedTime);
    const title = `PLANTIFY (${timeLabel12h}): ${item.taskType.replace(/_/g, ' ')} — ${item.plantName}`;
    const body = `${item.instructions} (Scheduled ${timeLabel12h})`;
    const notifOptions: NotificationOptions & {
      actions?: Array<{ action: string; title: string }>;
    } = {
      body,
      tag: `local-${item.taskId}-${item.scheduledDate}`,
      icon: '/pwa-192x192.png',
      badge: '/pwa-192x192.png',
      data: {
        ownerId,
        taskId: item.taskId,
        plantId: item.plantId,
        notificationType: item.taskType,
        timezone: tz,
        source: 'offline_local_fallback',
      },
      actions: [
        { action: 'done', title: 'Done' },
        { action: 'snooze_1h', title: 'Snooze 1h' },
      ],
    };

    try {
      if (reg && typeof reg.showNotification === 'function') {
        await reg.showNotification(title, notifOptions);
      } else {
        new Notification(title, { body, tag: notifOptions.tag, icon: '/pwa-192x192.png' });
      }
      await db.scheduledReminders.update(item.id, { firedAtMs: now.getTime() });
      fired++;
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
  try {
    return await Notification.requestPermission();
  } catch {
    return Notification.permission;
  }
}

export function showLocalTaskNotification(params: {
  title: string;
  body: string;
  tag?: string;
}): boolean {
  if (typeof window === 'undefined' || typeof Notification === 'undefined') {
    return false;
  }
  if (Notification.permission !== 'granted') return false;
  try {
    new Notification(params.title, {
      body: params.body,
      tag: params.tag,
      icon: '/pwa-192x192.png',
    });
    return true;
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
  try {
    const reg = await navigator.serviceWorker.ready;
    if (!reg.active) return false;
    reg.active.postMessage({
      type: 'SYNC_OFFLINE_REMINDERS',
      ownerId,
      quietHoursEnabled: Boolean(schedule?.quietHoursEnabled),
      quietHoursStart: schedule?.quietHoursStart || '22:30',
      quietHoursEnd: schedule?.quietHoursEnd || '07:00',
      timezone: schedule?.timezone || Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC',
      vacationMode: Boolean(options?.vacationMode),
    });
    return true;
  } catch {
    return false;
  }
}
