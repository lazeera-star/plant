import type { SupportedLanguage, TaskType } from '../types.ts';

export type NotificationPlatformKind = 'android' | 'ios' | 'desktop';

export type MobileNotificationUiStatus =
  | 'not_enabled'
  | 'permission_required'
  | 'enabled'
  | 'blocked'
  | 'install_required_ios'
  | 'unsupported';

export interface NotificationEnvironmentSnapshot {
  userAgent: string;
  maxTouchPoints: number;
  isStandalone: boolean;
  hasNotificationApi: boolean;
  notificationPermission: NotificationPermission | 'unsupported';
  hasServiceWorker: boolean;
  hasPushManager: boolean;
}

export interface MobileNotificationPlatformInfo {
  platform: NotificationPlatformKind;
  isAndroid: boolean;
  isIOS: boolean;
  isIOSSafari: boolean;
  isAndroidChrome: boolean;
  isStandalone: boolean;
  hasNotificationApi: boolean;
  hasServiceWorker: boolean;
  hasPushManager: boolean;
}

export interface MobileNotificationUiState {
  status: MobileNotificationUiStatus;
  platformInfo: MobileNotificationPlatformInfo;
  inAppFallbackActive: boolean;
  canPromptPermission: boolean;
  requiresHomeScreenInstall: boolean;
  backgroundPushSupported: boolean;
  backgroundPushSubscribed: boolean;
}

export function readNotificationEnvironmentSnapshot(): NotificationEnvironmentSnapshot {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') {
    return {
      userAgent: '',
      maxTouchPoints: 0,
      isStandalone: false,
      hasNotificationApi: false,
      notificationPermission: 'unsupported',
      hasServiceWorker: false,
      hasPushManager: false,
    };
  }

  const standaloneMedia =
    typeof window.matchMedia === 'function' &&
    (window.matchMedia('(display-mode: standalone)').matches ||
      window.matchMedia('(display-mode: minimal-ui)').matches ||
      window.matchMedia('(display-mode: fullscreen)').matches);
  const safariStandalone =
    (window.navigator as unknown as { standalone?: boolean }).standalone === true;

  const hasNotificationApi = typeof Notification !== 'undefined';
  const notificationPermission: NotificationPermission | 'unsupported' = hasNotificationApi
    ? Notification.permission
    : 'unsupported';

  return {
    userAgent: navigator.userAgent || '',
    maxTouchPoints: typeof navigator.maxTouchPoints === 'number' ? navigator.maxTouchPoints : 0,
    isStandalone: Boolean(standaloneMedia || safariStandalone),
    hasNotificationApi,
    notificationPermission,
    hasServiceWorker: 'serviceWorker' in navigator,
    hasPushManager: 'PushManager' in window,
  };
}

export function detectMobileNotificationPlatform(
  snapshot: Partial<NotificationEnvironmentSnapshot> = {},
): MobileNotificationPlatformInfo {
  const base = snapshot.userAgent !== undefined ? snapshot : readNotificationEnvironmentSnapshot();
  const ua = (base.userAgent ?? '').trim();
  const uaLower = ua.toLowerCase();
  const maxTouchPoints = base.maxTouchPoints ?? 0;

  const isAndroid = /android/i.test(ua);
  const isIPadOSDesktopMode = /macintosh/i.test(ua) && maxTouchPoints > 1;
  const isIOS = /iphone|ipad|ipod/i.test(ua) || isIPadOSDesktopMode;

  const isThirdPartyIOSBrowser = isIOS && /(crios|fxios|edgios|opios|duckduckgo)/i.test(uaLower);
  const isIOSSafari = isIOS && !isThirdPartyIOSBrowser;
  const isAndroidChrome =
    isAndroid && /chrome\//i.test(ua) && !/(opr\/|edga\/|samsungbrowser\/|firefox\/)/i.test(uaLower);

  const platform: NotificationPlatformKind = isIOS ? 'ios' : isAndroid ? 'android' : 'desktop';

  return {
    platform,
    isAndroid,
    isIOS,
    isIOSSafari,
    isAndroidChrome,
    isStandalone: Boolean(base.isStandalone),
    hasNotificationApi: Boolean(base.hasNotificationApi),
    hasServiceWorker: Boolean(base.hasServiceWorker),
    hasPushManager: Boolean(base.hasPushManager),
  };
}

export function resolveMobileNotificationUiState(params: {
  snapshot?: Partial<NotificationEnvironmentSnapshot>;
  explainingPermission?: boolean;
  pushSubscribed?: boolean;
}): MobileNotificationUiState {
  const fullSnap: NotificationEnvironmentSnapshot = {
    ...readNotificationEnvironmentSnapshot(),
    ...params.snapshot,
  };
  const platformInfo = detectMobileNotificationPlatform(fullSnap);
  const backgroundPushSupported =
    platformInfo.hasNotificationApi && platformInfo.hasServiceWorker && platformInfo.hasPushManager;

  // On iPhone/iPad, iOS requires Home Screen installation before Web Push & Notification API are active.
  if (platformInfo.isIOS && !platformInfo.isStandalone) {
    return {
      status: 'install_required_ios',
      platformInfo,
      inAppFallbackActive: true,
      canPromptPermission: false,
      requiresHomeScreenInstall: true,
      backgroundPushSupported: false,
      backgroundPushSubscribed: false,
    };
  }

  if (!platformInfo.hasNotificationApi || fullSnap.notificationPermission === 'unsupported') {
    return {
      status: 'unsupported',
      platformInfo,
      inAppFallbackActive: true,
      canPromptPermission: false,
      requiresHomeScreenInstall: false,
      backgroundPushSupported: false,
      backgroundPushSubscribed: false,
    };
  }

  if (fullSnap.notificationPermission === 'denied') {
    return {
      status: 'blocked',
      platformInfo,
      inAppFallbackActive: true,
      canPromptPermission: false,
      requiresHomeScreenInstall: false,
      backgroundPushSupported,
      backgroundPushSubscribed: false,
    };
  }

  if (fullSnap.notificationPermission === 'granted') {
    return {
      status: 'enabled',
      platformInfo,
      inAppFallbackActive: true,
      canPromptPermission: false,
      requiresHomeScreenInstall: false,
      backgroundPushSupported,
      backgroundPushSubscribed: Boolean(params.pushSubscribed),
    };
  }

  return {
    status: params.explainingPermission ? 'permission_required' : 'not_enabled',
    platformInfo,
    inAppFallbackActive: true,
    canPromptPermission: true,
    requiresHomeScreenInstall: false,
    backgroundPushSupported,
    backgroundPushSubscribed: false,
  };
}

export interface NotificationDeepLinkPayload {
  plantId?: string;
  taskId?: string;
  view?: 'dashboard' | 'plants' | 'identify' | 'planner' | 'calendar' | 'assistant' | 'settings';
}

const VALID_DEEP_LINK_VIEWS = new Set([
  'dashboard',
  'plants',
  'identify',
  'planner',
  'calendar',
  'assistant',
  'settings',
]);

export function buildNotificationDeepLink(payload: NotificationDeepLinkPayload): string {
  const params = new URLSearchParams();
  if (payload.plantId) {
    params.set('plantId', payload.plantId);
  }
  if (payload.taskId) {
    params.set('taskId', payload.taskId);
  }
  if (payload.view && VALID_DEEP_LINK_VIEWS.has(payload.view)) {
    params.set('view', payload.view);
  } else if (!payload.plantId && payload.taskId) {
    params.set('view', 'planner');
  }
  const query = params.toString();
  return query ? `/?${query}` : '/';
}

export function parseNotificationDeepLink(search: string): NotificationDeepLinkPayload {
  try {
    const params = new URLSearchParams(search.startsWith('?') ? search.slice(1) : search);
    const plantId = params.get('plantId')?.trim() || undefined;
    const taskId = params.get('taskId')?.trim() || undefined;
    const rawView = params.get('view')?.trim() || undefined;
    const view =
      rawView && VALID_DEEP_LINK_VIEWS.has(rawView)
        ? (rawView as NotificationDeepLinkPayload['view'])
        : undefined;
    return { plantId, taskId, view };
  } catch {
    return {};
  }
}

/**
 * Converts a base64url-encoded VAPID public key into a Uint8Array for PushManager.subscribe().
 */
export function urlBase64ToUint8Array(base64Url: string): Uint8Array<ArrayBuffer> {
  const padding = '='.repeat((4 - (base64Url.length % 4)) % 4);
  const base64 = (base64Url + padding).replace(/-/g, '+').replace(/_/g, '/');
  const raw = atob(base64);
  const buffer = new ArrayBuffer(raw.length);
  const output = new Uint8Array(buffer);
  for (let i = 0; i < raw.length; i++) {
    output[i] = raw.charCodeAt(i);
  }
  return output;
}

const TASK_LABEL_EN: Record<TaskType, string> = {
  watering: 'Watering',
  fertilizing: 'Fertilizing',
  pruning: 'Pruning',
  misting: 'Misting',
  soil_inspection: 'Soil Check',
  leaf_cleaning: 'Leaf Care',
  pest_inspection: 'Pest Check',
  repotting: 'Repotting',
  sunlight_adjustment: 'Sunlight Check',
};

const TASK_LABEL_HI: Record<TaskType, string> = {
  watering: 'पानी दें',
  fertilizing: 'खाद दें',
  pruning: 'छंटाई करें',
  misting: 'मिस्टिंग करें',
  soil_inspection: 'मिट्टी जांचें',
  leaf_cleaning: 'पत्तियाँ साफ करें',
  pest_inspection: 'कीट जांचें',
  repotting: 'गमला बदलें',
  sunlight_adjustment: 'धूप समायोजित करें',
};

export function formatCareReminderCopy(params: {
  taskType: TaskType | string;
  plantName: string;
  timeLabel?: string;
  instructions?: string;
  language?: SupportedLanguage;
  reminderKind?: 'care' | 'holiday_caretaker' | 'test';
  caretakerConfigured?: boolean;
}): { title: string; body: string } {
  const isHi = params.language === 'hi';

  if (params.reminderKind === 'holiday_caretaker') {
    if (isHi) {
      return {
        title: params.caretakerConfigured
          ? 'Plantify अवकाश मोड — केयरटेकर अपडेट'
          : 'Plantify अवकाश मोड — केयरटेकर जोड़ें',
        body: params.caretakerConfigured
          ? `आप अवकाश मोड में हैं। ${params.plantName} की देखभाल के लिए केयरटेकर को WhatsApp चेकलिस्ट भेजें।`
          : `आप अवकाश मोड में हैं। ${params.plantName} की देखभाल के लिए आज की योजना में केयरटेकर जोड़ें।`,
      };
    }
    return {
      title: params.caretakerConfigured
        ? 'Plantify Holiday Mode — Caretaker Update'
        : 'Plantify Holiday Mode — Caretaker Reminder',
      body: params.caretakerConfigured
        ? `Holiday mode is active. Tap to send your caretaker a WhatsApp update for ${params.plantName}.`
        : `Holiday mode is active. Tap to add an emergency caretaker for ${params.plantName}.`,
    };
  }

  const normalizedType = params.taskType as TaskType;
  const actionLabel = isHi
    ? TASK_LABEL_HI[normalizedType] || 'पौधे की देखभाल'
    : TASK_LABEL_EN[normalizedType] || String(params.taskType).replace(/_/g, ' ');

  const timeSuffix = params.timeLabel ? ` (${params.timeLabel})` : '';
  const cleanInstructions = (params.instructions || '').trim();

  if (isHi) {
    return {
      title: `Plantify · ${actionLabel}: ${params.plantName}${timeSuffix}`,
      body: cleanInstructions || `${params.plantName} के लिए देखभाल का समय हो गया है।`,
    };
  }

  return {
    title: `Plantify · ${actionLabel}: ${params.plantName}${timeSuffix}`,
    body: cleanInstructions || `Time for ${actionLabel.toLowerCase()} for ${params.plantName}.`,
  };
}
