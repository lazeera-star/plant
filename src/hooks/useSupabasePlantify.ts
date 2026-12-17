import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { User } from '@supabase/supabase-js';
import { PLANTS_CATALOG_SEED } from '../data/plantsCatalogSeed';
import {
  apiFetchJson,
  GENERIC_RETRY_ERROR_TEXT,
  isJsonResponse,
} from '../lib/apiClient';
import {
  addDaysToYYYYMMDD,
  computeNextDueDateOnDone,
  createDefaultSchedule,
  filterDueTodayPlants,
  formatTaskTypeLabel,
  getLocalTodayYYYYMMDD,
  getSupabaseAuthHeaders,
  isSupabaseConfigured,
  requireSupabaseClient,
  signOutSupabase,
  updateSupabaseOwnerName,
  type SupabasePlantRow,
  type SupabaseProfileRow,
} from '../lib/supabase';
import {
  clearDemoUserStorage,
  deleteDemoPlantRow,
  getActiveDemoUser,
  insertDemoPlantRow,
  isDemoAuthUser,
  readDemoPlantRows,
  restoreDemoSessionIfSaved,
  saveDemoProfileCaretaker,
  saveDemoProfileOwnerName,
  signOutDemoSession,
  subscribeDemoAuth,
  syncDemoProfileRow,
  updateDemoPlantRow,
} from '../lib/demoAuth';
import {
  dispatchDueOfflineReminders,
  notifyServiceWorkerScheduleRefresh,
  subscribeDeviceToWebPush,
  syncMobilePushScheduleToServer,
} from '../lib/localReminders';
import {
  flushOutboxQueue,
  mirrorOwnerCollectionsToDexie,
  prefetchNext7DaysToDexie,
  readOwnerOfflineSnapshot,
} from '../lib/offlineDb';
import { applyCaretakerPatchToProfileRow, resolveOwnerName } from '../lib/profileName';
import {
  computeNextDueDateForCareTask,
  generateCalendarCareTasks,
  type CareTaskSnoozeRecord,
} from '../lib/calendarUtils';
import {
  evaluateSmartWateringAdjustment,
  pickSmartFreeTimeSlotForTask,
} from '../lib/smartWateringEngine';
import {
  clearClientPlantImageCache,
  isPlaceholderCatalogImage,
  lookupBackfilledCatalogImage,
  resolvePlantImage,
} from '../lib/plantImageResolver';
import {
  clearSignedPhotoUrlCache,
  isBase64ImageDataUrl,
  isPrivateStoragePhotoPath,
  migrateLegacyBase64PhotosOnce,
  prefetchSignedPlantPhotoUrls,
  uploadPrivatePlantPhoto,
  wipeAllClientCachesAndStorage,
} from '../lib/plantPhotoStorage';
import { formatTime12h } from '../lib/timeFormat';
import { fetchAiPlantCareGuideApi } from '../services/plantApiService';
import type {
  CareTask,
  OfflineSyncState,
  Plant,
  PlantCareGuide,
  PlantCareProfile,
  PlantCatalogItem,
  PlantDiagnosisResult,
  PlantHealthEntry,
  PlantIdentificationResult,
  PlantScanRecord,
  ResearchSource,
  SupportedLanguage,
  TaskHistoryEntry,
  TaskType,
  ThemePreference,
  UserProfile,
  UserSchedule,
  WeatherAdjustmentRecord,
  WeatherCacheEntry,
} from '../types';
import type { CatalogBatchSelection } from '../components/PlantCatalogBrowser';

export interface LocalPlantExtras {
  scientificName?: string;
  localizedCommonName?: string;
  family?: string;
  origin?: string;
  confirmedLocation?: string;
  indoorOutdoor?: 'indoor' | 'outdoor' | 'both';
  plantCategory?: string;
  sunlight?: string;
  sunlightPlacementAdvice?: string;
  wateringAmount?: string;
  wateringSummary?: string;
  wateringWeatherHints?: string;
  fertilizingIntervalDays?: number;
  fertilizerType?: string;
  fertilizerScheduleNote?: string;
  fertilizerPauseNote?: string;
  pruningIntervalDays?: number;
  pruningGuidance?: string;
  mistingIntervalDays?: number;
  repottingMonths?: number;
  pestInspectionDays?: number;
  humidity?: string;
  temperatureRange?: string;
  soilType?: string;
  botanicalTheoryNote?: string;
  beginnerTips?: string[];
  careGuideSourceBadge?: string;
  photoDataUrl?: string;
  imageAuthor?: string;
  imageLicense?: string;
  imageAttribution?: string;
  imageAttributionUrl?: string;
  imageSource?: string;
  lastWateredDate?: string;
  lastWateredAt?: string;
  lastFertilizedDate?: string;
  lastPrunedDate?: string;
  lastMistedDate?: string;
  lastRepottedDate?: string;
  lastPestCheckDate?: string;
  careNextDueDates?: Partial<Record<TaskType, string>>;
  careSnoozes?: Partial<Record<TaskType, CareTaskSnoozeRecord>>;
  toxicityWarnings?: string[];
  researchSources?: ResearchSource[];
  sourceConflicts?: string[];
  lastResearchedAt?: string;
}

export interface PlantImageCacheMeta {
  author?: string;
  license?: string;
  attribution?: string;
  attributionUrl?: string;
  source?: string;
}

export interface TaskScheduleOverride {
  recommendedTime?: string;
  snoozed?: boolean;
  snoozeLabel?: string;
  keepOriginalOverride?: boolean;
  originalDate?: string;
  updatedAt?: string;
}

export interface WaterUndoSnapshot {
  plantId: string;
  plantName: string;
  prevNextDueDate: string;
  prevCompletedToday: boolean;
  prevLastWateredDate?: string;
  prevLastWateredAt?: string;
  prevOverride?: TaskScheduleOverride | null;
}

export interface ScheduleUndoSnapshot {
  plantId: string;
  plantName: string;
  prevNextDueDate: string;
  prevOverride?: TaskScheduleOverride | null;
}

const EXTRAS_KEY_PREFIX = 'plantify_supa_extras_';
const SCHEDULE_KEY_PREFIX = 'plantify_supa_schedule_';
const OVERRIDES_KEY_PREFIX = 'plantify_supa_overrides_';
const CARE_LOGS_KEY_PREFIX = 'plantify_supa_carelogs_';
const PREFS_KEY_PREFIX = 'plantify_supa_prefs_';
const WEATHER_KEY_PREFIX = 'plantify_supa_weather_';

export interface SavedWeatherLocation {
  label: string;
  lat?: number;
  lon?: number;
  source: 'city' | 'gps';
  updatedAt: string;
}

export function resolveRestoredWeatherLocation(
  prefs: { homeCity?: string; weatherLocation?: SavedWeatherLocation } | null | undefined,
  weather: WeatherCacheEntry | null | undefined,
): SavedWeatherLocation | null {
  if (prefs?.weatherLocation && typeof prefs.weatherLocation.label === 'string' && prefs.weatherLocation.label.trim()) {
    return {
      label: prefs.weatherLocation.label.trim(),
      lat: typeof prefs.weatherLocation.lat === 'number' ? prefs.weatherLocation.lat : undefined,
      lon: typeof prefs.weatherLocation.lon === 'number' ? prefs.weatherLocation.lon : undefined,
      source: prefs.weatherLocation.source === 'gps' ? 'gps' : 'city',
      updatedAt: prefs.weatherLocation.updatedAt || new Date().toISOString(),
    };
  }
  const city = typeof prefs?.homeCity === 'string' ? prefs.homeCity.trim() : '';
  if (city) {
    return {
      label: city,
      lat: typeof weather?.latitude === 'number' ? weather.latitude : undefined,
      lon: typeof weather?.longitude === 'number' ? weather.longitude : undefined,
      source: 'city',
      updatedAt: weather?.fetchedAt || new Date().toISOString(),
    };
  }
  if (weather?.locationLabel?.trim()) {
    return {
      label: weather.locationLabel.trim(),
      lat: typeof weather.latitude === 'number' ? weather.latitude : undefined,
      lon: typeof weather.longitude === 'number' ? weather.longitude : undefined,
      source: 'city',
      updatedAt: weather.fetchedAt || new Date().toISOString(),
    };
  }
  return null;
}
const HEALTH_KEY_PREFIX = 'plantify_supa_health_';
const SCANS_KEY_PREFIX = 'plantify_supa_scans_';
const SEARCH_CACHE_SESSION_KEY = 'plantify_plant_search_cache_v1';
const plantSearchMemoryCache = new Map<string, { item: PlantCatalogItem; provider?: string }>();

function readSearchSessionCache(key: string): { item: PlantCatalogItem; provider?: string } | null {
  const mem = plantSearchMemoryCache.get(key);
  if (mem) return mem;
  if (typeof window === 'undefined' || !window.sessionStorage) return null;
  try {
    const raw = window.sessionStorage.getItem(SEARCH_CACHE_SESSION_KEY);
    if (!raw) return null;
    const store = JSON.parse(raw) as Record<string, { item: PlantCatalogItem; provider?: string }>;
    const hit = store[key];
    if (hit && hit.item) {
      plantSearchMemoryCache.set(key, hit);
      return hit;
    }
  } catch {
    // Ignore storage read errors
  }
  return null;
}

function writeSearchSessionCache(key: string, entry: { item: PlantCatalogItem; provider?: string }): void {
  plantSearchMemoryCache.set(key, entry);
  if (typeof window === 'undefined' || !window.sessionStorage) return;
  try {
    const raw = window.sessionStorage.getItem(SEARCH_CACHE_SESSION_KEY);
    const store = raw
      ? (JSON.parse(raw) as Record<string, { item: PlantCatalogItem; provider?: string }>)
      : {};
    store[key] = entry;
    const keys = Object.keys(store);
    if (keys.length > 50) {
      delete store[keys[0]];
    }
    window.sessionStorage.setItem(SEARCH_CACHE_SESSION_KEY, JSON.stringify(store));
  } catch {
    // Ignore storage quota errors
  }
}

function readJsonStorage<T>(key: string, fallback: T): T {
  if (typeof window === 'undefined') return fallback;
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function writeJsonStorage(key: string, value: unknown): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // ignore storage errors
  }
}

const BASE_PLANT_COLUMNS = 'id, user_id, name, task_type, frequency_days, next_due_date, completed_today, created_at';
const PLANT_COLUMNS_WITH_IMAGE = `${BASE_PLANT_COLUMNS}, image_url`;
const BASE_PROFILE_COLUMNS = 'id, caretaker_name, caretaker_phone, updated_at';
const PROFILE_COLUMNS_WITH_FULL_NAME = 'id, full_name, caretaker_name, caretaker_phone, updated_at';

function isMissingImageUrlColumnError(err: { code?: string; message?: string } | null | undefined): boolean {
  if (!err) return false;
  const code = String(err.code || '');
  const msg = String(err.message || '').toLowerCase();
  return code === '42703' || code === 'PGRST204' || (msg.includes('image_url') && (msg.includes('column') || msg.includes('schema')));
}

function isMissingFullNameColumnError(err: { code?: string; message?: string } | null | undefined): boolean {
  if (!err) return false;
  const code = String(err.code || '');
  const msg = String(err.message || '').toLowerCase();
  return code === '42703' || code === 'PGRST204' || (msg.includes('full_name') && (msg.includes('column') || msg.includes('schema')));
}

function isCacheableImageUrlForSupabase(url?: string | null): boolean {
  if (!url) return false;
  const trimmed = url.trim();
  if (!trimmed || trimmed.startsWith('/images/catalog/')) return false;
  // Never store base64 images or expiring signed URLs in plants.image_url
  if (isBase64ImageDataUrl(trimmed) || trimmed.includes('/storage/v1/object/sign/')) {
    return false;
  }
  if (isPrivateStoragePhotoPath(trimmed)) {
    return trimmed.length <= 320;
  }
  if (/^https?:\/\//i.test(trimmed) || trimmed.startsWith('/assets/') || trimmed.startsWith('/src/assets/')) {
    return trimmed.length <= 2048;
  }
  return false;
}

function sanitizeExtraForLocalStorage(extra: LocalPlantExtras): LocalPlantExtras {
  if (
    extra.photoDataUrl &&
    (isBase64ImageDataUrl(extra.photoDataUrl) ||
      extra.photoDataUrl.includes('/storage/v1/object/sign/'))
  ) {
    const cleaned = { ...extra };
    delete cleaned.photoDataUrl;
    return cleaned;
  }
  return extra;
}

function mapSupabasePlantToUi(
  row: SupabasePlantRow,
  extras?: LocalPlantExtras,
  options?: {
    schedule?: UserSchedule | null;
    weatherCache?: WeatherCacheEntry | null;
    override?: TaskScheduleOverride | null;
    todayStr?: string;
    slotOffset?: number;
  },
): {
  plant: Plant;
  careProfile: PlantCareProfile;
  task: CareTask;
  weatherAdjustment?: WeatherAdjustmentRecord;
} {
  const location = extras?.confirmedLocation || 'Living room';
  const freq = Math.max(1, Number(row.frequency_days) || 7);
  const userCaptureDataUrl =
    typeof extras?.photoDataUrl === 'string' && extras.photoDataUrl.trim().startsWith('data:image/')
      ? extras.photoDataUrl.trim()
      : undefined;
  const resolvedPhoto =
    userCaptureDataUrl ||
    (typeof row.image_url === 'string' && row.image_url.trim()) ||
    extras?.photoDataUrl ||
    undefined;
  const backfillAttribution = lookupBackfilledCatalogImage(row.name, extras?.scientificName);
  const usesBackfillPhoto =
    Boolean(backfillAttribution && resolvedPhoto && backfillAttribution.imageUrl === resolvedPhoto);
  const taskType = (row.task_type || 'watering') as TaskType;
  const normalizedTaskType: TaskType = (
    [
      'watering',
      'fertilizing',
      'pruning',
      'misting',
      'soil_inspection',
      'leaf_cleaning',
      'pest_inspection',
      'repotting',
      'sunlight_adjustment',
    ] as const
  ).includes(taskType)
    ? taskType
    : 'watering';

  const plant: Plant = {
    id: row.id,
    ownerId: row.user_id,
    commonName: row.name,
    localizedCommonName: extras?.localizedCommonName,
    scientificName: extras?.scientificName || row.name,
    family: extras?.family,
    photoDataUrl: resolvedPhoto,
    imageAuthor: extras?.imageAuthor || (usesBackfillPhoto ? backfillAttribution?.author : undefined),
    imageLicense: extras?.imageLicense || (usesBackfillPhoto ? backfillAttribution?.license : undefined),
    imageAttribution:
      extras?.imageAttribution || (usesBackfillPhoto ? backfillAttribution?.attribution : undefined),
    imageAttributionUrl:
      extras?.imageAttributionUrl || (usesBackfillPhoto ? backfillAttribution?.attributionUrl : undefined),
    imageSource: extras?.imageSource || (usesBackfillPhoto ? backfillAttribution?.source : undefined),
    confirmedLocation: location,
    indoorOutdoor: extras?.indoorOutdoor || 'indoor',
    growthStage: 'mature',
    lastWateredDate: extras?.lastWateredDate,
    lastWateredAt: extras?.lastWateredAt,
    lastFertilizedDate: extras?.lastFertilizedDate,
    lastPrunedDate: extras?.lastPrunedDate,
    lastMistedDate: extras?.lastMistedDate,
    lastRepottedDate: extras?.lastRepottedDate,
    lastPestCheckDate: extras?.lastPestCheckDate,
    plantCategory: extras?.plantCategory,
    createdAt: row.created_at,
  };

  const careProfile: PlantCareProfile = {
    ownerId: row.user_id,
    plantId: row.id,
    wateringIntervalDays: freq,
    wateringAmount: extras?.wateringAmount || 'Check topsoil moisture before watering.',
    wateringSummary: extras?.wateringSummary,
    wateringWeatherHints: extras?.wateringWeatherHints,
    sunlight: extras?.sunlight || 'Bright indirect sunlight',
    sunlightPlacementAdvice: extras?.sunlightPlacementAdvice,
    fertilizingIntervalDays: extras?.fertilizingIntervalDays || 30,
    fertilizerType: extras?.fertilizerType,
    fertilizerScheduleNote: extras?.fertilizerScheduleNote,
    fertilizerPauseNote: extras?.fertilizerPauseNote,
    pruningIntervalDays: extras?.pruningIntervalDays || 60,
    pruningGuidance: extras?.pruningGuidance,
    mistingIntervalDays: extras?.mistingIntervalDays,
    repottingMonths: extras?.repottingMonths,
    pestInspectionDays: extras?.pestInspectionDays || 14,
    humidity: extras?.humidity,
    temperatureRange: extras?.temperatureRange,
    soilType: extras?.soilType,
    botanicalTheoryNote: extras?.botanicalTheoryNote,
    beginnerTips: extras?.beginnerTips,
    careGuideSourceBadge: extras?.careGuideSourceBadge,
    toxicityWarnings: extras?.toxicityWarnings,
    researchSources: extras?.researchSources,
    sourceConflicts: extras?.sourceConflicts,
    lastResearchedAt: extras?.lastResearchedAt,
  };

  const today = options?.todayStr || getLocalTodayYYYYMMDD(new Date(), options?.schedule?.timezone);
  const smartAdj = evaluateSmartWateringAdjustment({
    plant,
    profile: careProfile,
    targetDate: row.next_due_date,
    todayStr: today,
    weatherDaily: options?.weatherCache?.daily,
  });

  const override = options?.override;
  const keepOriginal = Boolean(override?.keepOriginalOverride);
  const dateShiftedByWeather =
    !keepOriginal &&
    (smartAdj.action === 'delayed' || smartAdj.action === 'advanced' || smartAdj.action === 'extended');
  const effectiveDate = dateShiftedByWeather ? smartAdj.adjustedDate : row.next_due_date;

  const slotPicked = pickSmartFreeTimeSlotForTask({
    schedule: options?.schedule || null,
    dateStr: effectiveDate,
    taskType: normalizedTaskType,
    preferredSessionTime: careProfile.preferredWateringTime,
    offsetSlotIdx: options?.slotOffset ?? 0,
  });

  const recommendedTime = override?.recommendedTime || slotPicked.recommendedTime;
  const isSkippedByWeather = !keepOriginal && smartAdj.action === 'skipped';
  const isOverdue = !row.completed_today && !isSkippedByWeather && effectiveDate < today;

  const status: CareTask['status'] = row.completed_today
    ? 'completed'
    : isSkippedByWeather
    ? 'skipped'
    : override?.snoozed
    ? 'snoozed'
    : isOverdue
    ? 'overdue'
    : 'pending';

  const hasWeatherAdjustment = smartAdj.action !== 'none';
  const task: CareTask = {
    id: row.id,
    ownerId: row.user_id,
    plantId: row.id,
    plantName: row.name,
    plantPhoto: resolvedPhoto,
    taskType: normalizedTaskType,
    scheduledDate: effectiveDate,
    recommendedTime,
    estimatedMinutes: 10,
    instructions: `${formatTaskTypeLabel(row.task_type)} every ${freq} day(s) · Check topsoil moisture before care.`,
    priority: isOverdue ? 'high' : smartAdj.action === 'advanced' && !keepOriginal ? 'high' : 'medium',
    status,
    needsExternalHelp: false,
    roomLocation: location,
    sessionGroup: `${location}_${effectiveDate}`,
    weatherAdjusted: hasWeatherAdjustment,
    weatherAction: smartAdj.action,
    originalScheduledDate: row.next_due_date,
    originalRecommendedTime: slotPicked.recommendedTime,
    weatherReasonEn: smartAdj.reason || undefined,
    weatherReasonHi: smartAdj.reasonHi || undefined,
    weatherOverrideKept: keepOriginal && hasWeatherAdjustment,
    adjustmentReason:
      !keepOriginal && hasWeatherAdjustment
        ? smartAdj.reason
        : keepOriginal && hasWeatherAdjustment
        ? 'Original schedule kept by your choice.'
        : undefined,
    lastWateredAt: extras?.lastWateredAt,
    snoozeLabel: override?.snoozeLabel,
  };

  const weatherAdjustment: WeatherAdjustmentRecord | undefined =
    !keepOriginal && smartAdj.action !== 'none'
      ? {
          id: `wadj_${row.id}_${effectiveDate}`,
          ownerId: row.user_id,
          plantId: row.id,
          plantName: row.name,
          taskType: normalizedTaskType,
          action: smartAdj.action,
          originalDate: row.next_due_date,
          adjustedDate: effectiveDate,
          reason: smartAdj.reason,
          reasonHi: smartAdj.reasonHi,
          weatherSummary: smartAdj.weatherSummary,
          updatedAtMs: Date.now(),
        }
      : undefined;

  return { plant, careProfile, task, weatherAdjustment };
}

export function useSupabasePlantify() {
  const [authReady, setAuthReady] = useState(!isSupabaseConfigured);
  const [user, setUser] = useState<User | null>(null);
  const [betaInviteRequired, setBetaInviteRequired] = useState(false);
  const [betaCheckError, setBetaCheckError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [profileRow, setProfileRow] = useState<SupabaseProfileRow | null>(null);
  const [plantRows, setPlantRows] = useState<SupabasePlantRow[]>([]);
  const [plantExtrasMap, setPlantExtrasMap] = useState<Record<string, LocalPlantExtras>>({});
  const [taskOverridesMap, setTaskOverridesMap] = useState<Record<string, TaskScheduleOverride>>({});
  const [careLogs, setCareLogs] = useState<TaskHistoryEntry[]>([]);
  const [schedule, setSchedule] = useState<UserSchedule | null>(null);
  const [languagePref, setLanguagePref] = useState<SupportedLanguage>('en');
  const [themePref, setThemePref] = useState<ThemePreference>('system');
  const [ownerNamePref, setOwnerNamePref] = useState<string>('');
  const [ownerNamePromptDismissed, setOwnerNamePromptDismissed] = useState<boolean>(false);
  const [homeCityPref, setHomeCityPref] = useState<string>('');
  const [savedLocationPref, setSavedLocationPref] = useState<SavedWeatherLocation | null>(null);
  const [weatherCache, setWeatherCache] = useState<WeatherCacheEntry | null>(null);
  const [weatherBusy, setWeatherBusy] = useState(false);
  const [replanBusy, setReplanBusy] = useState(false);
  const [weatherError, setWeatherError] = useState<string | null>(null);
  const autoWeatherAttemptedRef = useRef<string | null>(null);

  const [healthHistory, setHealthHistory] = useState<PlantHealthEntry[]>([]);
  const [plantScans, setPlantScans] = useState<PlantScanRecord[]>([]);
  const [catalogCache, setCatalogCache] = useState<PlantCatalogItem[]>([]);
  const [liveSearchBusy, setLiveSearchBusy] = useState(false);
  const [liveSearchError, setLiveSearchError] = useState<{
    code: string;
    status: number;
    message: string;
  } | null>(null);
  const [isOnline, setIsOnline] = useState(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true,
  );
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(null);
  const [offlineMeta, setOfflineMeta] = useState<{
    pendingCount: number;
    failedCount: number;
    syncing: boolean;
    lastPrefetchedAt: string | null;
    prefetchedTaskCount: number;
    lastConflictCount: number;
    backgroundSyncSupported: boolean;
  }>({
    pendingCount: 0,
    failedCount: 0,
    syncing: false,
    lastPrefetchedAt: null,
    prefetchedTaskCount: 0,
    lastConflictCount: 0,
    backgroundSyncSupported:
      typeof window !== 'undefined' &&
      'serviceWorker' in navigator &&
      'SyncManager' in window,
  });
  const outboxSyncingRef = useRef(false);
  const handledSwEventsRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onOnline = () => setIsOnline(true);
    const onOffline = () => setIsOnline(false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);

  const ensureAuthenticatedUser = useCallback(async (): Promise<User> => {
    const demoUser = getActiveDemoUser();
    if (demoUser) {
      return demoUser;
    }
    const client = requireSupabaseClient();
    const { data, error: authErr } = await client.auth.getUser();
    if (authErr || !data.user) {
      throw new Error('Authentication session expired. Please sign in again.');
    }
    return data.user;
  }, []);

  const [supportsImageUrlColumn, setSupportsImageUrlColumn] = useState(true);
  const [supportsFullNameColumn, setSupportsFullNameColumn] = useState(true);
  const supportsImageUrlColumnRef = useRef(true);
  const supportsFullNameColumnRef = useRef(true);
  const loadedUserIdRef = useRef<string | null>(null);
  const loadSeqRef = useRef(0);
  const inviteRedeemedUsersRef = useRef<Set<string>>(new Set());

  const withTimeout = useCallback(
    <T,>(promise: PromiseLike<T>, ms: number, timeoutMessage: string): Promise<T> => {
      return new Promise<T>((resolve, reject) => {
        const timer = window.setTimeout(() => reject(new Error(timeoutMessage)), ms);
        Promise.resolve(promise).then(
          (value) => {
            window.clearTimeout(timer);
            resolve(value);
          },
          (err) => {
            window.clearTimeout(timer);
            reject(err);
          },
        );
      });
    },
    [],
  );

  const fetchRealPlants = useCallback(async (uid: string): Promise<SupabasePlantRow[]> => {
    if (uid.startsWith('demo_')) {
      const demoRows = readDemoPlantRows(uid);
      setPlantRows(demoRows);
      setLastSyncedAt(new Date().toISOString());
      return demoRows;
    }
    const client = requireSupabaseClient();
    const useImageCol = supportsImageUrlColumnRef.current;

    const firstRes = await withTimeout(
      client
        .from('plants')
        .select(useImageCol ? PLANT_COLUMNS_WITH_IMAGE : BASE_PLANT_COLUMNS)
        .eq('user_id', uid)
        .order('next_due_date', { ascending: true }),
      8000,
      'Loading your plants timed out. Please try again.',
    );

    let finalData: unknown = firstRes.data;
    let finalError = firstRes.error;

    if (finalError && useImageCol && isMissingImageUrlColumnError(finalError)) {
      supportsImageUrlColumnRef.current = false;
      setSupportsImageUrlColumn(false);
      const retryRes = await withTimeout(
        client
          .from('plants')
          .select(BASE_PLANT_COLUMNS)
          .eq('user_id', uid)
          .order('next_due_date', { ascending: true }),
        8000,
        'Loading your plants timed out. Please try again.',
      );
      finalData = retryRes.data;
      finalError = retryRes.error;
    }

    if (finalError) {
      throw new Error(finalError.message);
    }

    const rows = (finalData || []) as SupabasePlantRow[];
    setPlantRows(rows);
    setLastSyncedAt(new Date().toISOString());

    // Batch-sign private plant photos in one request so cards hit the memory cache without N+1 calls
    const privatePhotoPaths = rows
      .map((r) => r.image_url)
      .filter((u): u is string => typeof u === 'string' && isPrivateStoragePhotoPath(u));
    if (privatePhotoPaths.length > 0) {
      void prefetchSignedPlantPhotoUrls(privatePhotoPaths, { userId: uid });
    }

    return rows;
  }, [withTimeout]);

  const syncProfileOnLogin = useCallback(async (authUser: User): Promise<SupabaseProfileRow | null> => {
    if (isDemoAuthUser(authUser)) {
      const demoRow = syncDemoProfileRow(authUser);
      setProfileRow(demoRow);
      return demoRow;
    }
    const client = requireSupabaseClient();
    let hasFullNameCol = supportsFullNameColumnRef.current;
    const firstSelect = await withTimeout(
      client
        .from('profiles')
        .select(hasFullNameCol ? PROFILE_COLUMNS_WITH_FULL_NAME : BASE_PROFILE_COLUMNS)
        .eq('id', authUser.id)
        .maybeSingle(),
      8000,
      'Loading your profile timed out. Please try again.',
    );

    let existing = firstSelect.data as SupabaseProfileRow | null;
    let selectErr = firstSelect.error;

    if (selectErr && hasFullNameCol && isMissingFullNameColumnError(selectErr)) {
      hasFullNameCol = false;
      supportsFullNameColumnRef.current = false;
      setSupportsFullNameColumn(false);
      const retrySelect = await withTimeout(
        client
          .from('profiles')
          .select(BASE_PROFILE_COLUMNS)
          .eq('id', authUser.id)
          .maybeSingle(),
        8000,
        'Loading your profile timed out. Please try again.',
      );
      existing = retrySelect.data as SupabaseProfileRow | null;
      selectErr = retrySelect.error;
    }

    if (selectErr) {
      throw new Error(selectErr.message);
    }

    const caretakerName = existing?.caretaker_name ?? '';
    const caretakerPhone = existing?.caretaker_phone ?? '';
    const authMetaFullName =
      typeof authUser.user_metadata?.full_name === 'string'
        ? authUser.user_metadata.full_name.trim()
        : '';
    const preservedFullName =
      typeof existing?.full_name === 'string' && existing.full_name.trim()
        ? existing.full_name.trim()
        : !existing
        ? authMetaFullName
        : '';

    // Skip redundant write on login/refresh when the profile row already exists with initialized fields
    const existingAlreadyInitialized =
      Boolean(existing) &&
      existing!.caretaker_name !== null &&
      existing!.caretaker_name !== undefined &&
      existing!.caretaker_phone !== null &&
      existing!.caretaker_phone !== undefined &&
      (!hasFullNameCol || (existing!.full_name !== null && existing!.full_name !== undefined));

    if (existingAlreadyInitialized) {
      setProfileRow(existing!);
      return existing!;
    }

    const upsertRes = await withTimeout(
      hasFullNameCol
        ? client
            .from('profiles')
            .upsert({
              id: authUser.id,
              full_name: preservedFullName,
              caretaker_name: caretakerName,
              caretaker_phone: caretakerPhone,
              updated_at: new Date().toISOString(),
            })
            .select('id, full_name, caretaker_name, caretaker_phone, updated_at')
            .single()
        : client
            .from('profiles')
            .upsert({
              id: authUser.id,
              caretaker_name: caretakerName,
              caretaker_phone: caretakerPhone,
              updated_at: new Date().toISOString(),
            })
            .select('id, caretaker_name, caretaker_phone, updated_at')
            .single(),
      8000,
      'Syncing your profile timed out. Please try again.',
    );

    if (upsertRes.error) {
      throw new Error(upsertRes.error.message);
    }

    const row = upsertRes.data as SupabaseProfileRow;
    setProfileRow(row);
    return row;
  }, [withTimeout]);

  // Load initial authenticated user + real data & listen to Supabase Auth + Demo OTP state changes
  useEffect(() => {
    let mounted = true;
    const pendingTimers: number[] = [];

    const loadSessionData = async (nextUser: User | null, opts?: { background?: boolean }) => {
      if (!mounted) return;
      const seq = ++loadSeqRef.current;
      setUser(nextUser);
      setAuthReady(true);
      if (!nextUser) {
        loadedUserIdRef.current = null;
        setBetaInviteRequired(false);
        setBetaCheckError(null);
        setProfileRow(null);
        setPlantRows([]);
        setPlantExtrasMap({});
        setTaskOverridesMap({});
        setCareLogs([]);
        setSchedule(null);
        setOwnerNamePref('');
        setOwnerNamePromptDismissed(false);
        setHomeCityPref('');
        setSavedLocationPref(null);
        setWeatherCache(null);
        setHealthHistory([]);
        setPlantScans([]);
        setLoading(false);
        return;
      }

      const alreadyLoadedSameUser = loadedUserIdRef.current === nextUser.id;
      const isBackgroundRefresh = Boolean(opts?.background && alreadyLoadedSameUser);
      if (!isBackgroundRefresh) {
        setLoading(true);
      }
      setError(null);
      try {
        // Public access mode: no closed-beta invite code gate for email or OAuth users.
        setBetaInviteRequired(false);
        setBetaCheckError(null);

        const storedExtras = readJsonStorage<Record<string, LocalPlantExtras>>(
          `${EXTRAS_KEY_PREFIX}${nextUser.id}`,
          {},
        );
        const storedOverrides = readJsonStorage<Record<string, TaskScheduleOverride>>(
          `${OVERRIDES_KEY_PREFIX}${nextUser.id}`,
          {},
        );
        const storedCareLogs = readJsonStorage<TaskHistoryEntry[]>(
          `${CARE_LOGS_KEY_PREFIX}${nextUser.id}`,
          [],
        );
        const storedSched = readJsonStorage<UserSchedule | null>(
          `${SCHEDULE_KEY_PREFIX}${nextUser.id}`,
          null,
        );
        const storedPrefs = readJsonStorage<{
          language?: SupportedLanguage;
          theme?: ThemePreference;
          homeCity?: string;
          weatherLocation?: SavedWeatherLocation;
          ownerName?: string;
          ownerNamePromptDismissed?: boolean;
        }>(`${PREFS_KEY_PREFIX}${nextUser.id}`, {});
        const storedWeather = readJsonStorage<WeatherCacheEntry | null>(
          `${WEATHER_KEY_PREFIX}${nextUser.id}`,
          null,
        );
        const restoredLocation = resolveRestoredWeatherLocation(storedPrefs, storedWeather);
        const storedHealth = readJsonStorage<PlantHealthEntry[]>(
          `${HEALTH_KEY_PREFIX}${nextUser.id}`,
          [],
        );
        const storedScans = readJsonStorage<PlantScanRecord[]>(
          `${SCANS_KEY_PREFIX}${nextUser.id}`,
          [],
        );

        setPlantExtrasMap(storedExtras);
        setTaskOverridesMap(storedOverrides);
        setCareLogs(storedCareLogs);
        setSchedule(storedSched || createDefaultSchedule(nextUser.id));
        if (storedPrefs.language) setLanguagePref(storedPrefs.language);
        if (storedPrefs.theme) setThemePref(storedPrefs.theme);
        setOwnerNamePref(typeof storedPrefs.ownerName === 'string' ? storedPrefs.ownerName.trim() : '');
        setOwnerNamePromptDismissed(Boolean(storedPrefs.ownerNamePromptDismissed));
        setHomeCityPref(restoredLocation?.label || '');
        setSavedLocationPref(restoredLocation);
        if (restoredLocation && !storedPrefs.homeCity) {
          writeJsonStorage(`${PREFS_KEY_PREFIX}${nextUser.id}`, {
            ...storedPrefs,
            homeCity: restoredLocation.label,
            weatherLocation: restoredLocation,
          });
        }
        setWeatherCache(storedWeather);
        setHealthHistory(storedHealth);
        setPlantScans(storedScans);

        const [, loadedPlantRows] = await withTimeout(
          Promise.all([
            syncProfileOnLogin(nextUser),
            fetchRealPlants(nextUser.id),
          ]),
          8000,
          'Loading your plants timed out. Tap Retry to try again.',
        );

        if (!mounted || loadSeqRef.current !== seq) return;
        loadedUserIdRef.current = nextUser.id;
        void inviteRedeemedUsersRef.current;

        if (!isDemoAuthUser(nextUser)) {
          const client = requireSupabaseClient();
          // One-time migration moving any legacy base64 photos from plants.image_url & localStorage into private storage
          void migrateLegacyBase64PhotosOnce({
            userId: nextUser.id,
            plantRows: loadedPlantRows,
            extrasMap: storedExtras,
            healthHistory: storedHealth,
            supportsImageUrlColumn: supportsImageUrlColumnRef.current,
            onUpdatePlantImageUrl: async (plantId, storagePath) => {
              const { error: migErr } = await client
                .from('plants')
                .update({ image_url: storagePath })
                .eq('id', plantId)
                .eq('user_id', nextUser.id);
            if (!migErr && mounted) {
              setPlantRows((prev) =>
                prev.map((row) => (row.id === plantId ? { ...row, image_url: storagePath } : row)),
              );
            }
          },
          onPersistExtrasMap: (nextExtras) => {
            if (!mounted) return;
            const sanitizedMap: Record<string, LocalPlantExtras> = {};
            for (const [k, v] of Object.entries(nextExtras)) {
              sanitizedMap[k] = sanitizeExtraForLocalStorage(v);
            }
            setPlantExtrasMap(sanitizedMap);
            writeJsonStorage(`${EXTRAS_KEY_PREFIX}${nextUser.id}`, sanitizedMap);
          },
            onPersistHealthHistory: (nextHealth) => {
              if (!mounted) return;
              const sanitizedHealth = nextHealth.map((h) =>
                isBase64ImageDataUrl(h.photoDataUrl) ? { ...h, photoDataUrl: undefined } : h,
              );
              setHealthHistory(sanitizedHealth);
              writeJsonStorage(`${HEALTH_KEY_PREFIX}${nextUser.id}`, sanitizedHealth);
            },
          }).catch(() => {
            // Non-blocking background migration; will retry on next launch if offline
          });
        }
      } catch (err) {
        if (mounted && loadSeqRef.current === seq) {
          setError(err instanceof Error ? err.message : 'Unable to load Supabase user data.');
        }
      } finally {
        if (mounted && loadSeqRef.current === seq) {
          setLoading(false);
        }
      }
    };

    const unsubscribeDemo = subscribeDemoAuth((demoUser) => {
      if (!mounted) return;
      if (demoUser) {
        void loadSessionData(demoUser);
      } else if (!isSupabaseConfigured) {
        void loadSessionData(null);
      } else {
        const client = requireSupabaseClient();
        void client.auth.getUser().then(({ data }) => {
          if (mounted) void loadSessionData(data.user ?? null);
        });
      }
    });

    if (!isSupabaseConfigured) {
      const activeDemo = getActiveDemoUser();
      if (activeDemo) {
        void loadSessionData(activeDemo);
      } else {
        void restoreDemoSessionIfSaved().then((restored) => {
          if (!mounted) return;
          if (restored) {
            void loadSessionData(restored);
          } else {
            setAuthReady(true);
            setUser(null);
          }
        });
      }
      return () => {
        mounted = false;
        unsubscribeDemo();
        for (const timerId of pendingTimers) {
          window.clearTimeout(timerId);
        }
      };
    }

    const client = requireSupabaseClient();

    void (async () => {
      const activeDemo = getActiveDemoUser();
      if (activeDemo) {
        await loadSessionData(activeDemo);
        return;
      }
      try {
        const { data } = await withTimeout(
          client.auth.getUser(),
          8000,
          'Checking your session timed out. Please try again.',
        );
        if (data.user) {
          await loadSessionData(data.user);
          return;
        }
        const restoredDemo = await restoreDemoSessionIfSaved();
        if (!mounted) return;
        await loadSessionData(restoredDemo ?? null);
      } catch (err) {
        if (mounted) {
          setAuthReady(true);
          setLoading(false);
          setError(err instanceof Error ? err.message : 'Unable to verify your session right now.');
        }
      }
    })();

    const { data: subscriptionData } = client.auth.onAuthStateChange((event, session) => {
      const nextUser = session?.user ?? null;
      // Defer Supabase queries off the auth lock callback to prevent JS v2 auth deadlocks
      const timerId = window.setTimeout(() => {
        if (!mounted) return;
        if (getActiveDemoUser() && !nextUser) {
          return;
        }
        if (event === 'INITIAL_SESSION' && loadedUserIdRef.current && nextUser?.id === loadedUserIdRef.current) {
          return;
        }
        const isBackground = event === 'TOKEN_REFRESHED' || event === 'USER_UPDATED';
        void loadSessionData(nextUser, { background: isBackground });
      }, 0);
      pendingTimers.push(timerId);
    });

    return () => {
      mounted = false;
      unsubscribeDemo();
      for (const timerId of pendingTimers) {
        window.clearTimeout(timerId);
      }
      subscriptionData.subscription.unsubscribe();
    };
  }, [fetchRealPlants, syncProfileOnLogin, withTimeout]);

  const saveCaretakerDetails = useCallback(
    async (caretakerName: string, caretakerPhone: string): Promise<SupabaseProfileRow> => {
      const activeUser = await ensureAuthenticatedUser();
      if (isDemoAuthUser(activeUser)) {
        const row = saveDemoProfileCaretaker(activeUser.id, caretakerName, caretakerPhone);
        setProfileRow(row);
        setLastSyncedAt(row.updated_at || new Date().toISOString());
        return row;
      }
      const client = requireSupabaseClient();
      const trimmedName = caretakerName.trim();
      const trimmedPhone = caretakerPhone.trim();
      const nowIso = new Date().toISOString();

      // Update ONLY caretaker_name and caretaker_phone so profiles.full_name is never overwritten.
      const updateRes = supportsFullNameColumn
        ? await client
            .from('profiles')
            .update({
              caretaker_name: trimmedName,
              caretaker_phone: trimmedPhone,
              updated_at: nowIso,
            })
            .eq('id', activeUser.id)
            .select('id, full_name, caretaker_name, caretaker_phone, updated_at')
            .maybeSingle()
        : await client
            .from('profiles')
            .update({
              caretaker_name: trimmedName,
              caretaker_phone: trimmedPhone,
              updated_at: nowIso,
            })
            .eq('id', activeUser.id)
            .select('id, caretaker_name, caretaker_phone, updated_at')
            .maybeSingle();

      if (updateRes.error) {
        if (supportsFullNameColumn && isMissingFullNameColumnError(updateRes.error)) {
          setSupportsFullNameColumn(false);
          const retryUpdate = await client
            .from('profiles')
            .update({
              caretaker_name: trimmedName,
              caretaker_phone: trimmedPhone,
              updated_at: nowIso,
            })
            .eq('id', activeUser.id)
            .select('id, caretaker_name, caretaker_phone, updated_at')
            .maybeSingle();
          if (retryUpdate.error) {
            throw new Error(retryUpdate.error.message);
          }
          if (retryUpdate.data) {
            const merged = applyCaretakerPatchToProfileRow(
              profileRow,
              activeUser.id,
              retryUpdate.data.caretaker_name,
              retryUpdate.data.caretaker_phone,
              retryUpdate.data.updated_at ?? nowIso,
            );
            setProfileRow(merged);
            setLastSyncedAt(nowIso);
            return merged;
          }
        } else {
          throw new Error(updateRes.error.message);
        }
      }

      let row = (updateRes.data as SupabaseProfileRow | null) ?? null;
      if (!row) {
        const insertRes = supportsFullNameColumn
          ? await client
              .from('profiles')
              .upsert({
                id: activeUser.id,
                caretaker_name: trimmedName,
                caretaker_phone: trimmedPhone,
                updated_at: nowIso,
              })
              .select('id, full_name, caretaker_name, caretaker_phone, updated_at')
              .single()
          : await client
              .from('profiles')
              .upsert({
                id: activeUser.id,
                caretaker_name: trimmedName,
                caretaker_phone: trimmedPhone,
                updated_at: nowIso,
              })
              .select('id, caretaker_name, caretaker_phone, updated_at')
              .single();
        if (insertRes.error) {
          throw new Error(insertRes.error.message);
        }
        row = insertRes.data as SupabaseProfileRow;
      }

      const finalRow =
        typeof row.full_name === 'string'
          ? row
          : applyCaretakerPatchToProfileRow(
              profileRow,
              activeUser.id,
              row.caretaker_name,
              row.caretaker_phone,
              row.updated_at ?? nowIso,
            );

      setProfileRow(finalRow);
      setLastSyncedAt(nowIso);
      return finalRow;
    },
    [ensureAuthenticatedUser, profileRow, supportsFullNameColumn],
  );

  const removeCaretakerDetails = useCallback(async (): Promise<SupabaseProfileRow> => {
    const activeUser = await ensureAuthenticatedUser();
    if (isDemoAuthUser(activeUser)) {
      const row = saveDemoProfileCaretaker(activeUser.id, '', '');
      setProfileRow(row);
      setLastSyncedAt(row.updated_at || new Date().toISOString());
      return row;
    }
    const client = requireSupabaseClient();
    const nowIso = new Date().toISOString();

    const updateRes = supportsFullNameColumn
      ? await client
          .from('profiles')
          .update({
            caretaker_name: '',
            caretaker_phone: '',
            updated_at: nowIso,
          })
          .eq('id', activeUser.id)
          .select('id, full_name, caretaker_name, caretaker_phone, updated_at')
          .maybeSingle()
      : await client
          .from('profiles')
          .update({
            caretaker_name: '',
            caretaker_phone: '',
            updated_at: nowIso,
          })
          .eq('id', activeUser.id)
          .select('id, caretaker_name, caretaker_phone, updated_at')
          .maybeSingle();

    if (updateRes.error) {
      if (supportsFullNameColumn && isMissingFullNameColumnError(updateRes.error)) {
        setSupportsFullNameColumn(false);
        const retryUpdate = await client
          .from('profiles')
          .update({
            caretaker_name: '',
            caretaker_phone: '',
            updated_at: nowIso,
          })
          .eq('id', activeUser.id)
          .select('id, caretaker_name, caretaker_phone, updated_at')
          .maybeSingle();
        if (retryUpdate.error) {
          throw new Error(retryUpdate.error.message);
        }
        if (retryUpdate.data) {
          const merged = applyCaretakerPatchToProfileRow(
            profileRow,
            activeUser.id,
            retryUpdate.data.caretaker_name,
            retryUpdate.data.caretaker_phone,
            retryUpdate.data.updated_at ?? nowIso,
          );
          setProfileRow(merged);
          setLastSyncedAt(nowIso);
          return merged;
        }
      } else {
        throw new Error(updateRes.error.message);
      }
    }

    let row = (updateRes.data as SupabaseProfileRow | null) ?? null;
    if (!row) {
      const insertRes = supportsFullNameColumn
        ? await client
            .from('profiles')
            .upsert({
              id: activeUser.id,
              caretaker_name: '',
              caretaker_phone: '',
              updated_at: nowIso,
            })
            .select('id, full_name, caretaker_name, caretaker_phone, updated_at')
            .single()
        : await client
            .from('profiles')
            .upsert({
              id: activeUser.id,
              caretaker_name: '',
              caretaker_phone: '',
              updated_at: nowIso,
            })
            .select('id, caretaker_name, caretaker_phone, updated_at')
            .single();
      if (insertRes.error) {
        throw new Error(insertRes.error.message);
      }
      row = insertRes.data as SupabaseProfileRow;
    }

    const finalRow =
      typeof row.full_name === 'string'
        ? row
        : applyCaretakerPatchToProfileRow(
            profileRow,
            activeUser.id,
            row.caretaker_name,
            row.caretaker_phone,
            row.updated_at ?? nowIso,
          );

    setProfileRow(finalRow);
    setLastSyncedAt(nowIso);
    return finalRow;
  }, [ensureAuthenticatedUser, profileRow, supportsFullNameColumn]);

  const saveOwnerName = useCallback(
    async (fullName: string): Promise<string> => {
      const activeUser = await ensureAuthenticatedUser();
      const trimmed = fullName.trim().slice(0, 100);
      const nowIso = new Date().toISOString();

      if (isDemoAuthUser(activeUser)) {
        const row = saveDemoProfileOwnerName(activeUser.id, trimmed);
        setProfileRow(row);
        setOwnerNamePref(trimmed);
        if (trimmed) {
          setOwnerNamePromptDismissed(true);
        }
        const prevPrefs = readJsonStorage<Record<string, unknown>>(`${PREFS_KEY_PREFIX}${activeUser.id}`, {});
        writeJsonStorage(`${PREFS_KEY_PREFIX}${activeUser.id}`, {
          ...prevPrefs,
          ownerName: trimmed,
          ...(trimmed ? { ownerNamePromptDismissed: true } : {}),
        });
        setLastSyncedAt(nowIso);
        return trimmed;
      }

      const client = requireSupabaseClient();

      const updatedUser = await updateSupabaseOwnerName(trimmed);
      if (updatedUser) {
        setUser(updatedUser);
      }

      if (supportsFullNameColumn) {
        const updateRes = await client
          .from('profiles')
          .upsert({
            id: activeUser.id,
            full_name: trimmed,
            caretaker_name: profileRow?.caretaker_name ?? '',
            caretaker_phone: profileRow?.caretaker_phone ?? '',
            updated_at: nowIso,
          })
          .select(PROFILE_COLUMNS_WITH_FULL_NAME)
          .single();

        if (updateRes.error) {
          if (isMissingFullNameColumnError(updateRes.error)) {
            setSupportsFullNameColumn(false);
          } else {
            throw new Error(updateRes.error.message);
          }
        } else if (updateRes.data) {
          setProfileRow(updateRes.data as SupabaseProfileRow);
        }
      }

      setOwnerNamePref(trimmed);
      if (trimmed) {
        setOwnerNamePromptDismissed(true);
      }
      const prevPrefs = readJsonStorage<Record<string, unknown>>(`${PREFS_KEY_PREFIX}${activeUser.id}`, {});
      writeJsonStorage(`${PREFS_KEY_PREFIX}${activeUser.id}`, {
        ...prevPrefs,
        ownerName: trimmed,
        ...(trimmed ? { ownerNamePromptDismissed: true } : {}),
      });
      setLastSyncedAt(nowIso);
      return trimmed;
    },
    [ensureAuthenticatedUser, profileRow?.caretaker_name, profileRow?.caretaker_phone, supportsFullNameColumn],
  );

  const dismissOwnerNamePrompt = useCallback(() => {
    setOwnerNamePromptDismissed(true);
    if (user) {
      const prevPrefs = readJsonStorage<Record<string, unknown>>(`${PREFS_KEY_PREFIX}${user.id}`, {});
      writeJsonStorage(`${PREFS_KEY_PREFIX}${user.id}`, {
        ...prevPrefs,
        ownerNamePromptDismissed: true,
      });
    }
  }, [user]);

  const persistExtraForPlant = useCallback(
    (uid: string, plantId: string, extra: LocalPlantExtras) => {
      const cleanedExtra = sanitizeExtraForLocalStorage(extra);
      setPlantExtrasMap((prev) => {
        const merged = sanitizeExtraForLocalStorage({ ...(prev[plantId] || {}), ...cleanedExtra });
        const next = { ...prev, [plantId]: merged };
        writeJsonStorage(`${EXTRAS_KEY_PREFIX}${uid}`, next);
        return next;
      });
    },
    [],
  );

  const cachePlantImageUrl = useCallback(
    async (plantId: string, imageUrl: string, meta?: PlantImageCacheMeta): Promise<void> => {
      if (!user || !plantId || !isCacheableImageUrlForSupabase(imageUrl)) return;
      const cleanUrl = imageUrl.trim();
      const existingRow = plantRows.find((r) => r.id === plantId);
      const existingExtra = plantExtrasMap[plantId];
      // Never overwrite a user's private storage photo path with a catalog/Wiki URL
      if (
        (isPrivateStoragePhotoPath(existingRow?.image_url) ||
          isPrivateStoragePhotoPath(existingExtra?.photoDataUrl)) &&
        !isPrivateStoragePhotoPath(cleanUrl)
      ) {
        return;
      }
      const hasSameUrl =
        existingRow?.image_url === cleanUrl || existingExtra?.photoDataUrl === cleanUrl;
      const hasNewAttribution = Boolean(
        (meta?.author && meta.author !== existingExtra?.imageAuthor) ||
          (meta?.license && meta.license !== existingExtra?.imageLicense) ||
          (meta?.attribution && meta.attribution !== existingExtra?.imageAttribution),
      );
      if (hasSameUrl && !hasNewAttribution) {
        return;
      }

      persistExtraForPlant(user.id, plantId, {
        photoDataUrl: isPrivateStoragePhotoPath(existingExtra?.photoDataUrl)
          ? existingExtra!.photoDataUrl
          : cleanUrl,
        ...(meta?.author ? { imageAuthor: meta.author } : {}),
        ...(meta?.license ? { imageLicense: meta.license } : {}),
        ...(meta?.attribution ? { imageAttribution: meta.attribution } : {}),
        ...(meta?.attributionUrl ? { imageAttributionUrl: meta.attributionUrl } : {}),
        ...(meta?.source ? { imageSource: meta.source } : {}),
      });
      if (!existingRow?.image_url) {
        setPlantRows((prev) =>
          prev.map((row) => (row.id === plantId ? { ...row, image_url: cleanUrl } : row)),
        );
      }

      if (!supportsImageUrlColumn || existingRow?.image_url === cleanUrl) return;
      if (isDemoAuthUser(user)) {
        updateDemoPlantRow(user.id, plantId, { image_url: cleanUrl });
        return;
      }
      try {
        const client = requireSupabaseClient();
        const { error: updateErr } = await client
          .from('plants')
          .update({ image_url: cleanUrl })
          .eq('id', plantId)
          .eq('user_id', user.id);

        if (updateErr && isMissingImageUrlColumnError(updateErr)) {
          setSupportsImageUrlColumn(false);
        }
      } catch {
        // Non-blocking image cache write; local extras already persisted
      }
    },
    [persistExtraForPlant, plantExtrasMap, plantRows, supportsImageUrlColumn, user],
  );

  const addRealPlant = useCallback(
    async (params: {
      name: string;
      task_type: string;
      frequency_days: number;
      next_due_date?: string;
      image_url?: string;
      extras?: LocalPlantExtras;
    }): Promise<SupabasePlantRow> => {
      const activeUser = await ensureAuthenticatedUser();
      const isDemo = isDemoAuthUser(activeUser);

      const freq = Math.max(1, Math.round(Number(params.frequency_days) || 7));
      const dueDate =
        params.next_due_date && /^\d{4}-\d{2}-\d{2}$/.test(params.next_due_date)
          ? params.next_due_date
          : getLocalTodayYYYYMMDD(new Date(), schedule?.timezone);

      let candidateImage = params.image_url || params.extras?.photoDataUrl;
      let resolvedExtras: LocalPlantExtras | undefined = params.extras ? { ...params.extras } : undefined;

      // Upload user-provided base64 photos to the private `plant-photos` bucket (real Supabase users only)
      if (!isDemo && candidateImage && isBase64ImageDataUrl(candidateImage)) {
        try {
          const uploadedPath = await uploadPrivatePlantPhoto({
            userId: activeUser.id,
            dataUrl: candidateImage,
            folder: 'plants',
            recordId: params.name,
          });
          candidateImage = uploadedPath;
          resolvedExtras = {
            ...(resolvedExtras || {}),
            photoDataUrl: uploadedPath,
            imageSource: 'user_photo',
          };
        } catch {
          // Never store raw base64 in DB or localStorage; fall back to species photo lookup
          candidateImage = undefined;
          if (resolvedExtras) {
            delete resolvedExtras.photoDataUrl;
          }
        }
      }

      // Ensure newly added or identified plants receive an image + attribution at creation time
      if (!candidateImage || isPlaceholderCatalogImage(candidateImage)) {
        try {
          const resolved = await resolvePlantImage(
            params.name,
            params.extras?.scientificName,
            undefined,
            { category: params.extras?.plantCategory },
          );
          if (resolved.imageUrl && resolved.source !== 'botanical_svg' && !isPlaceholderCatalogImage(resolved.imageUrl)) {
            candidateImage = resolved.imageUrl;
            resolvedExtras = {
              ...(resolvedExtras || {}),
              photoDataUrl: resolved.imageUrl,
              imageAuthor: resolved.author || resolvedExtras?.imageAuthor,
              imageLicense: resolved.license || resolvedExtras?.imageLicense,
              imageAttribution: resolved.attribution || resolvedExtras?.imageAttribution,
              imageAttributionUrl: resolved.attributionUrl || resolvedExtras?.imageAttributionUrl,
              imageSource: resolved.source || resolvedExtras?.imageSource,
            };
          }
        } catch {
          // Non-blocking: component-level <PlantImage> still cascades safely if offline
        }
      }

      const baseInsert = {
        user_id: activeUser.id,
        name: params.name.trim(),
        task_type: (params.task_type || 'watering').trim(),
        frequency_days: freq,
        next_due_date: dueDate,
        completed_today: false,
      };

      if (isDemo) {
        const createdDemo = insertDemoPlantRow(activeUser.id, {
          ...baseInsert,
          ...(isCacheableImageUrlForSupabase(candidateImage)
            ? { image_url: candidateImage!.trim() }
            : {}),
        });
        if (resolvedExtras) {
          persistExtraForPlant(activeUser.id, createdDemo.id, resolvedExtras);
        }
        await fetchRealPlants(activeUser.id);
        return createdDemo;
      }

      const client = requireSupabaseClient();
      const withImageInsert =
        supportsImageUrlColumn && isCacheableImageUrlForSupabase(candidateImage)
          ? { ...baseInsert, image_url: candidateImage!.trim() }
          : baseInsert;

      let res = await client
        .from('plants')
        .insert(withImageInsert)
        .select(supportsImageUrlColumn ? PLANT_COLUMNS_WITH_IMAGE : BASE_PLANT_COLUMNS)
        .single();

      if (res.error && supportsImageUrlColumn && isMissingImageUrlColumnError(res.error)) {
        setSupportsImageUrlColumn(false);
        res = await client
          .from('plants')
          .insert(baseInsert)
          .select(BASE_PLANT_COLUMNS)
          .single();
      }

      if (res.error) {
        throw new Error(res.error.message);
      }

      const created = res.data as unknown as SupabasePlantRow;
      if (resolvedExtras) {
        persistExtraForPlant(activeUser.id, created.id, resolvedExtras);
      }
      await fetchRealPlants(activeUser.id);
      return created;
    },
    [ensureAuthenticatedUser, fetchRealPlants, persistExtraForPlant, schedule?.timezone, supportsImageUrlColumn],
  );

  const persistTaskOverride = useCallback(
    (uid: string, plantId: string, override: TaskScheduleOverride | null) => {
      setTaskOverridesMap((prev) => {
        const next = { ...prev };
        if (override === null) {
          delete next[plantId];
        } else {
          next[plantId] = override;
        }
        writeJsonStorage(`${OVERRIDES_KEY_PREFIX}${uid}`, next);
        return next;
      });
    },
    [],
  );

  const appendCareLogEntry = useCallback(
    (uid: string, entry: Omit<TaskHistoryEntry, 'id' | 'ownerId' | 'completedAt'>) => {
      const record: TaskHistoryEntry = {
        ...entry,
        id: `log_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        ownerId: uid,
        completedAt: new Date().toISOString(),
      };
      setCareLogs((prev) => {
        const next = [record, ...prev].slice(0, 100);
        writeJsonStorage(`${CARE_LOGS_KEY_PREFIX}${uid}`, next);
        return next;
      });
    },
    [],
  );

  const waterPlantWithUndo = useCallback(
    async (plantOrTaskId: string): Promise<WaterUndoSnapshot | null> => {
      const activeUser = await ensureAuthenticatedUser();
      const row = plantRows.find((p) => p.id === plantOrTaskId);
      if (!row) return null;

      const prevPlantRows = plantRows;
      const prevExtras = plantExtrasMap[row.id];
      const prevOverride = taskOverridesMap[row.id] ?? null;
      const prevCareLogs = careLogs;

      const snapshot: WaterUndoSnapshot = {
        plantId: row.id,
        plantName: row.name,
        prevNextDueDate: row.next_due_date,
        prevCompletedToday: Boolean(row.completed_today),
        prevLastWateredDate: prevExtras?.lastWateredDate,
        prevLastWateredAt: prevExtras?.lastWateredAt,
        prevOverride,
      };

      const nowIso = new Date().toISOString();
      const today = getLocalTodayYYYYMMDD(new Date(), schedule?.timezone);
      const nextDueDate = computeNextDueDateOnDone(row.frequency_days, today);

      // Optimistic update: reflect watered state immediately
      setPlantRows((prev) =>
        prev.map((item) =>
          item.id === row.id
            ? { ...item, next_due_date: nextDueDate, completed_today: false }
            : item,
        ),
      );
      persistExtraForPlant(activeUser.id, row.id, {
        lastWateredDate: today,
        lastWateredAt: nowIso,
      });
      persistTaskOverride(activeUser.id, row.id, null);
      appendCareLogEntry(activeUser.id, {
        plantId: row.id,
        taskId: row.id,
        taskType: (row.task_type as TaskType) || 'watering',
        outcome: 'completed',
        notes: `Watered on ${today} at ${formatTime12h(nowIso.slice(11, 16))}`,
      });

      try {
        if (isDemoAuthUser(activeUser)) {
          updateDemoPlantRow(activeUser.id, row.id, {
            next_due_date: nextDueDate,
            completed_today: false,
          });
        } else {
          const client = requireSupabaseClient();
          const { error: updateErr } = await client
            .from('plants')
            .update({
              next_due_date: nextDueDate,
              completed_today: false,
            })
            .eq('id', row.id)
            .eq('user_id', activeUser.id);

          if (updateErr) {
            throw new Error(updateErr.message);
          }
        }

        await fetchRealPlants(activeUser.id);
        return snapshot;
      } catch (err) {
        // Roll back optimistic changes on failure
        setPlantRows(prevPlantRows);
        persistExtraForPlant(activeUser.id, row.id, {
          lastWateredDate: snapshot.prevLastWateredDate,
          lastWateredAt: snapshot.prevLastWateredAt,
        });
        persistTaskOverride(activeUser.id, row.id, snapshot.prevOverride ?? null);
        setCareLogs(prevCareLogs);
        writeJsonStorage(`${CARE_LOGS_KEY_PREFIX}${activeUser.id}`, prevCareLogs);
        throw err;
      }
    },
    [
      appendCareLogEntry,
      careLogs,
      ensureAuthenticatedUser,
      fetchRealPlants,
      persistExtraForPlant,
      persistTaskOverride,
      plantExtrasMap,
      plantRows,
      schedule?.timezone,
      taskOverridesMap,
    ],
  );

  const undoWaterPlant = useCallback(
    async (snapshot: WaterUndoSnapshot): Promise<void> => {
      const activeUser = await ensureAuthenticatedUser();
      const prevPlantRows = plantRows;
      const currentExtras = plantExtrasMap[snapshot.plantId];
      const currentOverride = taskOverridesMap[snapshot.plantId] ?? null;

      // Optimistically restore pre-water state
      setPlantRows((prev) =>
        prev.map((item) =>
          item.id === snapshot.plantId
            ? {
                ...item,
                next_due_date: snapshot.prevNextDueDate,
                completed_today: snapshot.prevCompletedToday,
              }
            : item,
        ),
      );
      persistExtraForPlant(activeUser.id, snapshot.plantId, {
        lastWateredDate: snapshot.prevLastWateredDate,
        lastWateredAt: snapshot.prevLastWateredAt,
      });
      persistTaskOverride(activeUser.id, snapshot.plantId, snapshot.prevOverride ?? null);

      try {
        if (isDemoAuthUser(activeUser)) {
          updateDemoPlantRow(activeUser.id, snapshot.plantId, {
            next_due_date: snapshot.prevNextDueDate,
            completed_today: snapshot.prevCompletedToday,
          });
        } else {
          const client = requireSupabaseClient();
          const { error: updateErr } = await client
            .from('plants')
            .update({
              next_due_date: snapshot.prevNextDueDate,
              completed_today: snapshot.prevCompletedToday,
            })
            .eq('id', snapshot.plantId)
            .eq('user_id', activeUser.id);

          if (updateErr) {
            throw new Error(updateErr.message);
          }
        }

        await fetchRealPlants(activeUser.id);
      } catch (err) {
        // Roll back if undo persistence failed
        setPlantRows(prevPlantRows);
        persistExtraForPlant(activeUser.id, snapshot.plantId, {
          lastWateredDate: currentExtras?.lastWateredDate,
          lastWateredAt: currentExtras?.lastWateredAt,
        });
        persistTaskOverride(activeUser.id, snapshot.plantId, currentOverride);
        throw err;
      }
    },
    [
      ensureAuthenticatedUser,
      fetchRealPlants,
      persistExtraForPlant,
      persistTaskOverride,
      plantExtrasMap,
      plantRows,
      taskOverridesMap,
    ],
  );

  const markPlantTaskDone = useCallback(
    async (plantOrTaskId: string): Promise<void> => {
      await waterPlantWithUndo(plantOrTaskId);
    },
    [waterPlantWithUndo],
  );

  const completeCareTask = useCallback(
    async (
      task: CareTask,
    ): Promise<{ kind: 'water'; snapshot: WaterUndoSnapshot | null; nextDueDate?: string } | { kind: 'care'; nextDueDate: string }> => {
      if (task.taskType === 'watering') {
        const snapshot = await waterPlantWithUndo(task.plantId);
        return { kind: 'water', snapshot };
      }

      const activeUser = await ensureAuthenticatedUser();
      const today = getLocalTodayYYYYMMDD(new Date(), schedule?.timezone);
      const prevExtras = plantExtrasMap[task.plantId] || {};
      const row = plantRows.find((r) => r.id === task.plantId);
      const nextDueDate = computeNextDueDateForCareTask({
        taskType: task.taskType,
        todayStr: today,
        extras: prevExtras,
        wateringFrequencyDays: row?.frequency_days,
      });

      const nextDueMap: Partial<Record<TaskType, string>> = {
        ...(prevExtras.careNextDueDates || {}),
        [task.taskType]: nextDueDate,
      };
      const nextSnoozes: Partial<Record<TaskType, CareTaskSnoozeRecord>> = {
        ...(prevExtras.careSnoozes || {}),
      };
      delete nextSnoozes[task.taskType];

      const lastDatePatch: Partial<LocalPlantExtras> = {};
      if (task.taskType === 'fertilizing') lastDatePatch.lastFertilizedDate = today;
      else if (task.taskType === 'pruning') lastDatePatch.lastPrunedDate = today;
      else if (task.taskType === 'misting') lastDatePatch.lastMistedDate = today;
      else if (task.taskType === 'repotting') lastDatePatch.lastRepottedDate = today;
      else if (task.taskType === 'pest_inspection') lastDatePatch.lastPestCheckDate = today;

      persistExtraForPlant(activeUser.id, task.plantId, {
        ...lastDatePatch,
        careNextDueDates: nextDueMap,
        careSnoozes: nextSnoozes,
      });

      const trimmedCustomNote = task.customNote?.trim();
      appendCareLogEntry(activeUser.id, {
        plantId: task.plantId,
        taskId: task.id,
        taskType: task.taskType,
        outcome: 'completed',
        notes: `${formatTaskTypeLabel(task.taskType)} completed on ${today} · next due ${nextDueDate}${trimmedCustomNote ? ` · ${trimmedCustomNote}` : ''}`,
      });

      setLastSyncedAt(new Date().toISOString());
      return { kind: 'care', nextDueDate };
    },
    [
      appendCareLogEntry,
      ensureAuthenticatedUser,
      persistExtraForPlant,
      plantExtrasMap,
      plantRows,
      schedule?.timezone,
      waterPlantWithUndo,
    ],
  );

  const reassignPlantRoom = useCallback(
    (plantId: string, nextRoomLabel: string): void => {
      if (!user || !plantId || !nextRoomLabel.trim()) return;
      persistExtraForPlant(user.id, plantId, {
        confirmedLocation: nextRoomLabel.trim(),
      });
    },
    [persistExtraForPlant, user],
  );

  const skipPlantTask = useCallback(
    async (plantId: string): Promise<WaterUndoSnapshot | null> => {
      const activeUser = await ensureAuthenticatedUser();
      const row = plantRows.find((p) => p.id === plantId);
      if (!row) return null;
      const snap = await waterPlantWithUndo(plantId);
      appendCareLogEntry(activeUser.id, {
        plantId: row.id,
        taskId: row.id,
        taskType: (row.task_type as TaskType) || 'watering',
        outcome: 'skipped',
        notes: `Skipped cycle for ${row.name}`,
      });
      return snap;
    },
    [appendCareLogEntry, ensureAuthenticatedUser, plantRows, waterPlantWithUndo],
  );

  const reschedulePlantTask = useCallback(
    async (
      plantId: string,
      newDate: string,
      newTime?: string,
      snoozed?: boolean,
      snoozeLabel?: string,
    ): Promise<ScheduleUndoSnapshot | null> => {
      const activeUser = await ensureAuthenticatedUser();
      const row = plantRows.find((p) => p.id === plantId);
      if (!row) return null;

      const prevOverride = taskOverridesMap[plantId] ?? null;
      const snapshot: ScheduleUndoSnapshot = {
        plantId,
        plantName: row.name,
        prevNextDueDate: row.next_due_date,
        prevOverride,
      };

      const safeDate = /^\d{4}-\d{2}-\d{2}$/.test(newDate)
        ? newDate
        : addDaysToYYYYMMDD(getLocalTodayYYYYMMDD(new Date(), schedule?.timezone), 1);

      if (isDemoAuthUser(activeUser)) {
        updateDemoPlantRow(activeUser.id, plantId, {
          next_due_date: safeDate,
          completed_today: false,
        });
      } else {
        const client = requireSupabaseClient();
        const { error: updateErr } = await client
          .from('plants')
          .update({
            next_due_date: safeDate,
            completed_today: false,
          })
          .eq('id', plantId)
          .eq('user_id', activeUser.id);

        if (updateErr) {
          throw new Error(updateErr.message);
        }
      }

      const nextOverride: TaskScheduleOverride = {
        ...(prevOverride || {}),
        recommendedTime: newTime || prevOverride?.recommendedTime,
        snoozed: Boolean(snoozed),
        snoozeLabel: snoozed ? snoozeLabel || formatTime12h(newTime || '08:00') : undefined,
        updatedAt: new Date().toISOString(),
      };
      persistTaskOverride(activeUser.id, plantId, nextOverride);

      if (snoozed) {
        appendCareLogEntry(activeUser.id, {
          plantId,
          taskId: plantId,
          taskType: (row.task_type as TaskType) || 'watering',
          outcome: 'snoozed',
          notes: `Snoozed to ${safeDate} ${formatTime12h(newTime || '08:00')}`,
        });
      }

      await fetchRealPlants(activeUser.id);
      return snapshot;
    },
    [
      appendCareLogEntry,
      ensureAuthenticatedUser,
      fetchRealPlants,
      persistTaskOverride,
      plantRows,
      schedule?.timezone,
      taskOverridesMap,
    ],
  );

  const snoozeCareTask = useCallback(
    async (
      task: CareTask,
      newDate: string,
      newTime?: string,
      snoozed?: boolean,
      snoozeLabel?: string,
    ): Promise<ScheduleUndoSnapshot | null> => {
      if (task.taskType === 'watering') {
        return reschedulePlantTask(task.plantId, newDate, newTime, snoozed, snoozeLabel);
      }

      const activeUser = await ensureAuthenticatedUser();
      const safeDate = /^\d{4}-\d{2}-\d{2}$/.test(newDate)
        ? newDate
        : addDaysToYYYYMMDD(getLocalTodayYYYYMMDD(new Date(), schedule?.timezone), 1);
      const prevExtras = plantExtrasMap[task.plantId] || {};
      const nextSnoozes: Partial<Record<TaskType, CareTaskSnoozeRecord>> = {
        ...(prevExtras.careSnoozes || {}),
        [task.taskType]: {
          scheduledDate: safeDate,
          recommendedTime: newTime || task.recommendedTime,
          snoozed: Boolean(snoozed),
          snoozeLabel: snoozed ? snoozeLabel || formatTime12h(newTime || task.recommendedTime || '08:00') : undefined,
          updatedAt: new Date().toISOString(),
        },
      };

      persistExtraForPlant(activeUser.id, task.plantId, {
        careSnoozes: nextSnoozes,
      });

      appendCareLogEntry(activeUser.id, {
        plantId: task.plantId,
        taskId: task.id,
        taskType: task.taskType,
        outcome: 'snoozed',
        notes: `Snoozed ${formatTaskTypeLabel(task.taskType)} to ${safeDate} ${formatTime12h(newTime || task.recommendedTime || '08:00')}`,
      });

      return null;
    },
    [
      appendCareLogEntry,
      ensureAuthenticatedUser,
      persistExtraForPlant,
      plantExtrasMap,
      reschedulePlantTask,
      schedule?.timezone,
    ],
  );

  const keepOriginalSchedule = useCallback(
    async (plantId: string, originalDate?: string): Promise<ScheduleUndoSnapshot | null> => {
      const activeUser = await ensureAuthenticatedUser();
      const row = plantRows.find((p) => p.id === plantId);
      if (!row) return null;

      const prevOverride = taskOverridesMap[plantId] ?? null;
      const snapshot: ScheduleUndoSnapshot = {
        plantId,
        plantName: row.name,
        prevNextDueDate: row.next_due_date,
        prevOverride,
      };

      const safeOriginalDate =
        originalDate && /^\d{4}-\d{2}-\d{2}$/.test(originalDate) ? originalDate : row.next_due_date;

      if (isDemoAuthUser(activeUser)) {
        updateDemoPlantRow(activeUser.id, plantId, {
          next_due_date: safeOriginalDate,
          completed_today: false,
        });
      } else {
        const client = requireSupabaseClient();
        const { error: updateErr } = await client
          .from('plants')
          .update({
            next_due_date: safeOriginalDate,
            completed_today: false,
          })
          .eq('id', plantId)
          .eq('user_id', activeUser.id);

        if (updateErr) {
          throw new Error(updateErr.message);
        }
      }

      persistTaskOverride(activeUser.id, plantId, {
        ...(prevOverride || {}),
        keepOriginalOverride: true,
        originalDate: safeOriginalDate,
        snoozed: false,
        snoozeLabel: undefined,
        updatedAt: new Date().toISOString(),
      });

      await fetchRealPlants(activeUser.id);
      return snapshot;
    },
    [ensureAuthenticatedUser, fetchRealPlants, persistTaskOverride, plantRows, taskOverridesMap],
  );

  const undoScheduleChange = useCallback(
    async (snapshot: ScheduleUndoSnapshot): Promise<void> => {
      const activeUser = await ensureAuthenticatedUser();
      if (isDemoAuthUser(activeUser)) {
        updateDemoPlantRow(activeUser.id, snapshot.plantId, {
          next_due_date: snapshot.prevNextDueDate,
          completed_today: false,
        });
      } else {
        const client = requireSupabaseClient();
        const { error: updateErr } = await client
          .from('plants')
          .update({
            next_due_date: snapshot.prevNextDueDate,
            completed_today: false,
          })
          .eq('id', snapshot.plantId)
          .eq('user_id', activeUser.id);

        if (updateErr) {
          throw new Error(updateErr.message);
        }
      }

      persistTaskOverride(activeUser.id, snapshot.plantId, snapshot.prevOverride ?? null);
      await fetchRealPlants(activeUser.id);
    },
    [ensureAuthenticatedUser, fetchRealPlants, persistTaskOverride],
  );

  const updateRealPlant = useCallback(
    async (
      plantId: string,
      plantPatch: Partial<Plant>,
      profilePatch: Partial<PlantCareProfile>,
      nextDueDateOverride?: string,
    ): Promise<void> => {
      const activeUser = await ensureAuthenticatedUser();
      const isDemo = isDemoAuthUser(activeUser);
      const existing = plantRows.find((p) => p.id === plantId);
      if (!existing) return;

      const nextName = (plantPatch.commonName ?? existing.name).trim();
      const nextFreq = Math.max(
        1,
        Math.round(Number(profilePatch.wateringIntervalDays ?? existing.frequency_days) || 7),
      );

      let storedPhotoRef = plantPatch.photoDataUrl;
      if (!isDemo && storedPhotoRef && isBase64ImageDataUrl(storedPhotoRef)) {
        storedPhotoRef = await uploadPrivatePlantPhoto({
          userId: activeUser.id,
          dataUrl: storedPhotoRef,
          folder: 'plants',
          recordId: plantId,
        });
      }

      const updateBody: Record<string, unknown> = {
        name: nextName,
        frequency_days: nextFreq,
      };
      if (nextDueDateOverride && /^\d{4}-\d{2}-\d{2}$/.test(nextDueDateOverride)) {
        updateBody.next_due_date = nextDueDateOverride;
      }
      if ((isDemo || supportsImageUrlColumn) && isCacheableImageUrlForSupabase(storedPhotoRef)) {
        updateBody.image_url = storedPhotoRef!.trim();
      }

      if (isDemo) {
        updateDemoPlantRow(activeUser.id, plantId, {
          name: nextName,
          frequency_days: nextFreq,
          ...(nextDueDateOverride && /^\d{4}-\d{2}-\d{2}$/.test(nextDueDateOverride)
            ? { next_due_date: nextDueDateOverride }
            : {}),
          ...(isCacheableImageUrlForSupabase(storedPhotoRef)
            ? { image_url: storedPhotoRef!.trim() }
            : {}),
        });
      } else {
        const client = requireSupabaseClient();
        let { error: updateErr } = await client
          .from('plants')
          .update(updateBody)
          .eq('id', plantId)
          .eq('user_id', activeUser.id);

        if (updateErr && 'image_url' in updateBody && isMissingImageUrlColumnError(updateErr)) {
          setSupportsImageUrlColumn(false);
          delete updateBody.image_url;
          const retry = await client
            .from('plants')
            .update(updateBody)
            .eq('id', plantId)
            .eq('user_id', activeUser.id);
          updateErr = retry.error;
        }

        if (updateErr) {
          throw new Error(updateErr.message);
        }
      }

      persistExtraForPlant(activeUser.id, plantId, {
        scientificName: plantPatch.scientificName,
        localizedCommonName: plantPatch.localizedCommonName,
        family: plantPatch.family,
        confirmedLocation: plantPatch.confirmedLocation,
        indoorOutdoor: plantPatch.indoorOutdoor,
        plantCategory: plantPatch.plantCategory,
        photoDataUrl: storedPhotoRef,
        wateringAmount: profilePatch.wateringAmount,
        wateringSummary: profilePatch.wateringSummary,
        wateringWeatherHints: profilePatch.wateringWeatherHints,
        sunlight: profilePatch.sunlight,
        sunlightPlacementAdvice: profilePatch.sunlightPlacementAdvice,
        fertilizingIntervalDays: profilePatch.fertilizingIntervalDays,
        fertilizerType: profilePatch.fertilizerType,
        fertilizerScheduleNote: profilePatch.fertilizerScheduleNote,
        fertilizerPauseNote: profilePatch.fertilizerPauseNote,
        pruningIntervalDays: profilePatch.pruningIntervalDays,
        pruningGuidance: profilePatch.pruningGuidance,
        pestInspectionDays: profilePatch.pestInspectionDays,
        humidity: profilePatch.humidity,
        temperatureRange: profilePatch.temperatureRange,
        soilType: profilePatch.soilType,
        botanicalTheoryNote: profilePatch.botanicalTheoryNote,
        beginnerTips: profilePatch.beginnerTips,
        careGuideSourceBadge: profilePatch.careGuideSourceBadge,
        toxicityWarnings: profilePatch.toxicityWarnings,
        researchSources: profilePatch.researchSources,
        sourceConflicts: profilePatch.sourceConflicts,
        lastResearchedAt: profilePatch.lastResearchedAt,
      });

      await fetchRealPlants(activeUser.id);
    },
    [ensureAuthenticatedUser, fetchRealPlants, persistExtraForPlant, plantRows],
  );

  const autoFillPlantCareGuide = useCallback(
    async (params: {
      commonName: string;
      scientificName?: string;
      category?: string;
      environmentNote?: string;
      language?: SupportedLanguage;
      forceRefresh?: boolean;
      plantId?: string;
      applyFrequencyToPlant?: boolean;
    }): Promise<PlantCareGuide> => {
      const lang: SupportedLanguage = params.language || languagePref;
      const guide = await fetchAiPlantCareGuideApi({
        commonName: params.commonName,
        scientificName: params.scientificName,
        category: params.category,
        environmentNote: params.environmentNote,
        language: lang,
        forceRefresh: params.forceRefresh,
      });

      if (params.plantId && user) {
        const mappedSources: ResearchSource[] = (guide.sources || []).map((s) => ({
          title: s.title,
          url: s.url,
          publisher: s.publisher || 'Botanical Source',
          retrievedAt: guide.generatedAt || new Date().toISOString(),
          extractedSummary: guide.watering.summary,
          confidence: 'high',
          category: 'horticulture_publication',
        }));

        persistExtraForPlant(user.id, params.plantId, {
          scientificName:
            guide.scientificName && guide.scientificName !== 'Species to confirm'
              ? guide.scientificName
              : undefined,
          localizedCommonName: guide.localizedCommonName || guide.commonName,
          family: guide.family || undefined,
          origin: guide.origin || undefined,
          plantCategory: guide.plantCategory,
          indoorOutdoor: guide.indoorOutdoor,
          wateringAmount: guide.watering.amount,
          wateringSummary: guide.watering.summary,
          wateringWeatherHints: guide.watering.weatherAdjustmentHints,
          sunlight: guide.sunlight.summary,
          sunlightPlacementAdvice: guide.sunlight.placementAdvice,
          soilType: guide.soilMix,
          fertilizingIntervalDays: guide.fertilization.frequencyDays,
          fertilizerType: guide.fertilization.fertilizerType,
          fertilizerScheduleNote: guide.fertilization.scheduleNote,
          fertilizerPauseNote: guide.fertilization.whenToPause,
          pruningIntervalDays: guide.pruning.intervalDays,
          pruningGuidance: guide.pruning.guidance,
          humidity: guide.humidity,
          temperatureRange: guide.temperatureRange,
          pestInspectionDays: guide.pestInspectionDays,
          botanicalTheoryNote: guide.botanicalTheoryNote,
          beginnerTips: guide.beginnerTips,
          careGuideSourceBadge: guide.sourceBadge,
          toxicityWarnings: guide.toxicityWarnings,
          researchSources: mappedSources.length > 0 ? mappedSources : undefined,
          lastResearchedAt: guide.generatedAt,
        });

        if (params.applyFrequencyToPlant && guide.watering.frequencyDays > 0) {
          try {
            if (isDemoAuthUser(user)) {
              updateDemoPlantRow(user.id, params.plantId, {
                frequency_days: guide.watering.frequencyDays,
              });
            } else {
              const client = requireSupabaseClient();
              await client
                .from('plants')
                .update({ frequency_days: guide.watering.frequencyDays })
                .eq('id', params.plantId)
                .eq('user_id', user.id);
            }
            await fetchRealPlants(user.id);
          } catch {
            // Non-blocking frequency sync
          }
        }
      }

      return guide;
    },
    [fetchRealPlants, languagePref, persistExtraForPlant, user],
  );

  const refreshPlantResearch = useCallback(
    async (plantId: string, lang: SupportedLanguage = languagePref) => {
      const activeUser = await ensureAuthenticatedUser();
      const existing = plantRows.find((p) => p.id === plantId);
      if (!existing) return null;
      const extras = plantExtrasMap[plantId];

      const headers = await getSupabaseAuthHeaders();
      const data = await apiFetchJson<{
        scientificName?: string;
        family?: string;
        sunlight?: string;
        soilType?: string;
        humidity?: string;
        temperatureRange?: string;
        fertilizingIntervalDays?: number;
        pruningIntervalDays?: number;
        pestInspectionDays?: number;
        toxicityWarnings?: string[];
        researchSources?: ResearchSource[];
        sourceConflicts?: string[];
        lastResearchedAt?: string;
      }>('/api/ai/research', {
        method: 'POST',
        headers,
        timeoutMs: 25_000,
        body: JSON.stringify({
          plantQuery: existing.name,
          scientificName: extras?.scientificName,
          language: lang,
          environment: {
            indoorOutdoor: extras?.indoorOutdoor || 'indoor',
            soilType: extras?.soilType,
            location: extras?.confirmedLocation,
          },
        }),
      });

      persistExtraForPlant(activeUser.id, plantId, {
        scientificName: data.scientificName || extras?.scientificName,
        family: data.family || extras?.family,
        sunlight: data.sunlight || extras?.sunlight,
        soilType: data.soilType || extras?.soilType,
        humidity: data.humidity || extras?.humidity,
        temperatureRange: data.temperatureRange || extras?.temperatureRange,
        fertilizingIntervalDays: data.fertilizingIntervalDays || extras?.fertilizingIntervalDays,
        pruningIntervalDays: data.pruningIntervalDays || extras?.pruningIntervalDays,
        pestInspectionDays: data.pestInspectionDays || extras?.pestInspectionDays,
        toxicityWarnings: Array.isArray(data.toxicityWarnings)
          ? data.toxicityWarnings
          : extras?.toxicityWarnings,
        researchSources: Array.isArray(data.researchSources)
          ? data.researchSources
          : extras?.researchSources,
        sourceConflicts: Array.isArray(data.sourceConflicts)
          ? data.sourceConflicts
          : extras?.sourceConflicts,
        lastResearchedAt: data.lastResearchedAt || new Date().toISOString(),
      });

      return data;
    },
    [ensureAuthenticatedUser, languagePref, persistExtraForPlant, plantExtrasMap, plantRows],
  );

  const deleteRealPlant = useCallback(
    async (plantId: string): Promise<void> => {
      const activeUser = await ensureAuthenticatedUser();
      if (isDemoAuthUser(activeUser)) {
        deleteDemoPlantRow(activeUser.id, plantId);
      } else {
        const client = requireSupabaseClient();
        const { error: deleteErr } = await client
          .from('plants')
          .delete()
          .eq('id', plantId)
          .eq('user_id', activeUser.id);

        if (deleteErr) {
          throw new Error(deleteErr.message);
        }
      }

      await fetchRealPlants(activeUser.id);
    },
    [ensureAuthenticatedUser, fetchRealPlants],
  );

  // Derived UI state directly from real Supabase rows
  const todayYYYYMMDD = getLocalTodayYYYYMMDD(new Date(), schedule?.timezone);

  const dueTodayPlants = useMemo(
    () => filterDueTodayPlants(plantRows, todayYYYYMMDD),
    [plantRows, todayYYYYMMDD],
  );

  const mappedCollection = useMemo(() => {
    const uiPlants: Plant[] = [];
    const uiCareProfiles: Record<string, PlantCareProfile> = {};
    const uiTasks: CareTask[] = [];
    const uiWeatherAdjustments: WeatherAdjustmentRecord[] = [];
    const roomSlotAssignments = new Map<string, number>();
    const dateRoomCounters = new Map<string, number>();

    for (const row of plantRows) {
      const extras = plantExtrasMap[row.id];
      const room = (extras?.confirmedLocation || 'Living room').toLowerCase();
      const roomDateKey = `${row.next_due_date}_${room}`;
      let slotIdx = roomSlotAssignments.get(roomDateKey);
      if (slotIdx === undefined) {
        const countForDate = dateRoomCounters.get(row.next_due_date) || 0;
        slotIdx = countForDate;
        roomSlotAssignments.set(roomDateKey, slotIdx);
        dateRoomCounters.set(row.next_due_date, countForDate + 1);
      }

      const mapped = mapSupabasePlantToUi(row, extras, {
        schedule,
        weatherCache,
        override: taskOverridesMap[row.id],
        todayStr: todayYYYYMMDD,
        slotOffset: slotIdx,
      });
      uiPlants.push(mapped.plant);
      uiCareProfiles[row.id] = mapped.careProfile;
      uiTasks.push(mapped.task);
      if (mapped.weatherAdjustment) {
        uiWeatherAdjustments.push(mapped.weatherAdjustment);
      }
    }
    const calendarTasks = generateCalendarCareTasks({
      plants: uiPlants,
      careProfiles: uiCareProfiles,
      primaryTasks: uiTasks,
      extrasMap: plantExtrasMap,
      careLogs,
      schedule,
      todayStr: todayYYYYMMDD,
      horizonDays: 60,
    });

    return {
      plants: uiPlants,
      careProfiles: uiCareProfiles,
      tasks: uiTasks,
      calendarTasks,
      weatherAdjustments: uiWeatherAdjustments,
    };
  }, [plantRows, plantExtrasMap, careLogs, schedule, weatherCache, taskOverridesMap, todayYYYYMMDD]);

  const ownerName = useMemo(
    () =>
      resolveOwnerName({
        profileRow,
        authUser: user,
        storedOwnerName: ownerNamePref,
      }),
    [profileRow, user, ownerNamePref],
  );

  const userProfileSummary: UserProfile | null = useMemo(() => {
    if (!user) return null;

    return {
      uid: user.id,
      displayName: ownerName,
      language: languagePref,
      theme: themePref,
      homeCity: homeCityPref || savedLocationPref?.label || weatherCache?.locationLabel || '',
      timezone: schedule?.timezone,
      onboardingComplete: true,
    };
  }, [user, ownerName, languagePref, themePref, homeCityPref, savedLocationPref?.label, weatherCache?.locationLabel, schedule?.timezone]);

  const catalogItems = useMemo(() => {
    const map = new Map<string, PlantCatalogItem>();
    for (const item of PLANTS_CATALOG_SEED) {
      map.set(item.scientificName.toLowerCase(), item);
    }
    for (const cached of catalogCache) {
      map.set(cached.scientificName.toLowerCase(), cached);
    }
    return Array.from(map.values());
  }, [catalogCache]);

  const searchAndCachePlantCatalog = useCallback(
    async (
      query: string,
      languageOverride?: SupportedLanguage,
      options?: { preferLiveSearch?: boolean },
    ): Promise<{ item: PlantCatalogItem; cached: boolean; provider?: string }> => {
      const trimmed = query.trim();
      const activeLang = languageOverride || languagePref;
      const lowerKey = trimmed.toLowerCase();
      const scopedKey = `${activeLang}:${lowerKey}`;
      const preferLiveSearch = Boolean(options?.preferLiveSearch);

      const sessionHit = readSearchSessionCache(scopedKey);
      if (
        sessionHit &&
        (!preferLiveSearch ||
          (sessionHit.item.dataSourceTier === 'grounded_research' &&
            (sessionHit.item.researchSources?.length ?? 0) > 0))
      ) {
        return { item: sessionHit.item, cached: true, provider: sessionHit.provider || 'session-cache' };
      }

      // 1. Check user's real Supabase plants cache first
      const supabaseMatch = plantRows.find(
        (row) => row.name.toLowerCase().includes(lowerKey) && lowerKey.length >= 2,
      );
      let supaItemFallback: PlantCatalogItem | null = null;
      if (supabaseMatch) {
        const paren = /^(.+?)\s*\(([^)]+)\)\s*$/.exec(supabaseMatch.name);
        const supaExtras = plantExtrasMap[supabaseMatch.id];
        supaItemFallback = {
          id: `supa-${supabaseMatch.id}`,
          commonName: paren ? paren[1].trim() : supabaseMatch.name,
          scientificName: supaExtras?.scientificName || (paren ? paren[2].trim() : supabaseMatch.name),
          lightNeeds: 'medium',
          lightDescription:
            supaExtras?.sunlight ||
            (activeLang === 'hi'
              ? 'मध्यम अप्रत्यक्ष रोशनी (आपके Supabase रिकॉर्ड से)'
              : 'Medium indirect light (from your Supabase plant record)'),
          waterFrequencyDays: Math.max(1, Math.round(supabaseMatch.frequency_days || 7)),
          humidity: supaExtras?.humidity || '45%–60%',
          temperatureRange: supaExtras?.temperatureRange || '18°C–28°C',
          fertilizingIntervalDays: supaExtras?.fertilizingIntervalDays || 30,
          pruningIntervalDays: supaExtras?.pruningIntervalDays || 60,
          pestInspectionDays: supaExtras?.pestInspectionDays || 14,
          toxicityToPets: 'Verify pet safety.',
          petSafe: false,
          difficulty: 'moderate',
          indoorOutdoor: supaExtras?.indoorOutdoor || 'indoor',
          imageUrl: supabaseMatch.image_url || supaExtras?.photoDataUrl || '/images/catalog/foliage.svg',
          imageAuthor: supaExtras?.imageAuthor,
          imageLicense: supaExtras?.imageLicense,
          imageAttribution: supaExtras?.imageAttribution,
          imageAttributionUrl: supaExtras?.imageAttributionUrl,
          careSummary:
            activeLang === 'hi'
              ? `आपके Supabase संग्रह में सहेजा गया पौधा (हर ${supabaseMatch.frequency_days} दिन देखभाल)।`
              : `Saved in your Supabase collection (${supabaseMatch.task_type} every ${supabaseMatch.frequency_days} days).`,
          source: 'supabase_cache',
          searchProvider: 'supabase-cache',
          dataSourceTier: 'supabase_cache',
          sourceBadge: activeLang === 'hi' ? 'Supabase से सहेजा गया डेटा' : 'Saved in Supabase',
          researchSources: supaExtras?.researchSources || [],
        };
        if (!preferLiveSearch || (supaExtras?.researchSources?.length ?? 0) > 0) {
          return { item: supaItemFallback, cached: true, provider: 'supabase-cache' };
        }
      }

      const localMatch =
        activeLang === 'en'
          ? catalogItems.find(
              (c) =>
                c.commonName.toLowerCase() === lowerKey ||
                c.scientificName.toLowerCase() === lowerKey,
            )
          : undefined;
      if (
        localMatch &&
        (!preferLiveSearch ||
          (localMatch.dataSourceTier === 'grounded_research' &&
            (localMatch.researchSources?.length ?? 0) > 0))
      ) {
        writeSearchSessionCache(scopedKey, { item: localMatch, provider: 'catalog-cache' });
        return { item: localMatch, cached: true, provider: 'catalog-cache' };
      }

      setLiveSearchBusy(true);
      setLiveSearchError(null);
      try {
        const headers = await withTimeout(
          getSupabaseAuthHeaders(),
          8000,
          'Session check timed out. Please try again.',
        );
        const data = await apiFetchJson<{
          item?: PlantCatalogItem;
          provider?: string;
          cached?: boolean;
          dataSourceTier?: PlantCatalogItem['dataSourceTier'];
          sourceBadge?: string;
          upstreamError?: { code: string; message: string };
        }>('/api/catalog/search', {
          method: 'POST',
          headers,
          timeoutMs: 18_000,
          body: JSON.stringify({
            query: trimmed,
            language: activeLang,
            ...(preferLiveSearch ? { preferLiveSearch: true } : {}),
          }),
        });

        if (!data.item) {
          throw new Error('Server returned empty plant care payload.');
        }

        const enrichedItem: PlantCatalogItem = {
          ...data.item,
          dataSourceTier: data.dataSourceTier || data.item.dataSourceTier,
          sourceBadge: data.sourceBadge || data.item.sourceBadge,
          upstreamError: data.upstreamError || data.item.upstreamError,
        };

        if (enrichedItem.dataSourceTier === 'grounded_research') {
          const entry = { item: enrichedItem, provider: data.provider || 'gemini-google-search' };
          writeSearchSessionCache(scopedKey, entry);
          writeSearchSessionCache(`${activeLang}:${enrichedItem.commonName.toLowerCase()}`, entry);
          setCatalogCache((prev) => [...prev, enrichedItem]);
        }
        return { item: enrichedItem, cached: Boolean(data.cached), provider: data.provider };
      } catch (err) {
        if (supaItemFallback) {
          return { item: supaItemFallback, cached: true, provider: 'supabase-cache' };
        }
        if (localMatch) {
          return { item: localMatch, cached: true, provider: 'catalog-cache' };
        }
        const message = err instanceof Error ? err.message : 'Live search unavailable.';
        const fallbackItem: PlantCatalogItem = {
          id: `est-${Date.now()}`,
          commonName: trimmed || (activeLang === 'hi' ? 'नया पौधा' : 'Custom Plant'),
          scientificName: 'Species to confirm',
          lightNeeds: 'medium',
          lightDescription: activeLang === 'hi' ? 'मध्यम अप्रत्यक्ष रोशनी' : 'Medium indirect light',
          waterFrequencyDays: 7,
          humidity: '45%–60%',
          temperatureRange: '18°C–29°C',
          fertilizingIntervalDays: 30,
          pruningIntervalDays: 60,
          pestInspectionDays: 14,
          toxicityToPets:
            activeLang === 'hi'
              ? 'अनुमानित: पालतू जानवरों से दूर रखकर पुष्टि करें।'
              : 'Estimated: keep out of reach of pets until verified.',
          petSafe: false,
          difficulty: 'moderate',
          indoorOutdoor: 'indoor',
          imageUrl: '/images/catalog/foliage.svg',
          careSummary:
            activeLang === 'hi'
              ? `अनुमानित, कृपया जांचें: हर 7 दिन पानी और मध्यम अप्रत्यक्ष रोशनी लागू की गई (${message})।`
              : `Estimated, please review: safe defaults applied (water every 7 days, medium indirect light). Reason: ${message}`,
          wateringGuidance:
            activeLang === 'hi'
              ? 'हर 7 दिन में ऊपरी मिट्टी जांच कर पानी दें।'
              : 'Water every 7 days once the top 2–3 cm of soil feels dry.',
          soilType: 'Well-draining indoor potting mix',
          source: 'estimated_defaults',
          searchProvider: 'safe-defaults',
          dataSourceTier: 'estimated_defaults',
          sourceBadge: 'Estimated, please review',
          upstreamError: { code: 'CLIENT_FALLBACK', message },
          researchSources: [],
        };
        setLiveSearchError({ code: 'FALLBACK_ESTIMATED', status: 200, message });
        return { item: fallbackItem, cached: false, provider: 'safe-defaults' };
      } finally {
        setLiveSearchBusy(false);
      }
    },
    [catalogItems, languagePref, plantRows],
  );

  const addMultiplePlantsFromCatalog = useCallback(
    async (selections: CatalogBatchSelection[]): Promise<string[]> => {
      const activeUser = await ensureAuthenticatedUser();
      const isDemo = isDemoAuthUser(activeUser);
      const client = isDemo ? null : requireSupabaseClient();
      const today = getLocalTodayYYYYMMDD(new Date(), schedule?.timezone);
      const createdIds: string[] = [];

      for (const sel of selections) {
        const item = sel.catalogItem;
        const cg = sel.careGuide;
        const name = (sel.nickname || cg?.commonName || item.commonName).trim();
        const freq = Math.max(
          1,
          Math.round(Number(cg?.watering?.frequencyDays || item.waterFrequencyDays) || 7),
        );
        const calculatedDueDate = computeNextDueDateOnDone(freq, today);
        let resolvedImageUrl = item.imageUrl;
        let resolvedMeta: {
          author?: string;
          license?: string;
          attribution?: string;
          attributionUrl?: string;
          source?: string;
        } = {
          author: item.imageAuthor,
          license: item.imageLicense,
          attribution: item.imageAttribution,
          attributionUrl: item.imageAttributionUrl,
        };
        if (!resolvedImageUrl || isPlaceholderCatalogImage(resolvedImageUrl)) {
          try {
            const fetched = await resolvePlantImage(
              cg?.commonName || item.commonName,
              cg?.scientificName || item.scientificName,
              undefined,
              { category: cg?.plantCategory || item.category },
            );
            if (fetched.imageUrl && fetched.source !== 'botanical_svg' && !isPlaceholderCatalogImage(fetched.imageUrl)) {
              resolvedImageUrl = fetched.imageUrl;
              resolvedMeta = {
                author: fetched.author || resolvedMeta.author,
                license: fetched.license || resolvedMeta.license,
                attribution: fetched.attribution || resolvedMeta.attribution,
                attributionUrl: fetched.attributionUrl || resolvedMeta.attributionUrl,
                source: fetched.source,
              };
            }
          } catch {
            // Non-blocking fallback
          }
        }

        const baseInsert = {
          user_id: activeUser.id,
          name,
          task_type: (sel.taskType || 'Water plant').trim(),
          frequency_days: freq,
          next_due_date: calculatedDueDate,
          completed_today: false,
        };

        let createdId: string;
        if (isDemo) {
          const demoCreated = insertDemoPlantRow(activeUser.id, {
            ...baseInsert,
            ...(isCacheableImageUrlForSupabase(resolvedImageUrl)
              ? { image_url: resolvedImageUrl.trim() }
              : {}),
          });
          createdId = demoCreated.id;
        } else {
          const withImageInsert =
            supportsImageUrlColumn && isCacheableImageUrlForSupabase(resolvedImageUrl)
              ? { ...baseInsert, image_url: resolvedImageUrl.trim() }
              : baseInsert;

          let res = await client!
            .from('plants')
            .insert(withImageInsert)
            .select('id')
            .single();

          if (res.error && 'image_url' in withImageInsert && isMissingImageUrlColumnError(res.error)) {
            setSupportsImageUrlColumn(false);
            res = await client!
              .from('plants')
              .insert(baseInsert)
              .select('id')
              .single();
          }

          if (res.error) throw new Error(res.error.message);
          createdId = (res.data as { id: string }).id;
        }
        createdIds.push(createdId);
        persistExtraForPlant(activeUser.id, createdId, {
          scientificName: cg?.scientificName || item.scientificName,
          localizedCommonName: cg?.localizedCommonName || item.commonName,
          family: cg?.family || item.family,
          origin: cg?.origin,
          confirmedLocation: sel.confirmedLocation,
          indoorOutdoor: sel.indoorOutdoor || cg?.indoorOutdoor || item.indoorOutdoor,
          plantCategory: cg?.plantCategory || item.category,
          wateringAmount: cg?.watering?.amount || item.wateringGuidance,
          wateringSummary: cg?.watering?.summary,
          wateringWeatherHints: cg?.watering?.weatherAdjustmentHints,
          sunlight: cg?.sunlight?.summary || item.lightDescription,
          sunlightPlacementAdvice: cg?.sunlight?.placementAdvice,
          fertilizingIntervalDays: cg?.fertilization?.frequencyDays || item.fertilizingIntervalDays,
          fertilizerType: cg?.fertilization?.fertilizerType || item.fertilizerType,
          fertilizerScheduleNote: cg?.fertilization?.scheduleNote,
          fertilizerPauseNote: cg?.fertilization?.whenToPause,
          pruningIntervalDays: cg?.pruning?.intervalDays || item.pruningIntervalDays,
          pruningGuidance: cg?.pruning?.guidance,
          pestInspectionDays: cg?.pestInspectionDays || item.pestInspectionDays || 14,
          humidity: cg?.humidity || item.humidity,
          temperatureRange: cg?.temperatureRange || item.temperatureRange,
          soilType: cg?.soilMix || item.soilType,
          botanicalTheoryNote: cg?.botanicalTheoryNote,
          beginnerTips: cg?.beginnerTips,
          careGuideSourceBadge: cg?.sourceBadge || item.sourceBadge,
          photoDataUrl: resolvedImageUrl,
          imageAuthor: resolvedMeta.author,
          imageLicense: resolvedMeta.license,
          imageAttribution: resolvedMeta.attribution,
          imageAttributionUrl: resolvedMeta.attributionUrl,
          imageSource: resolvedMeta.source,
          toxicityWarnings:
            cg?.toxicityWarnings && cg.toxicityWarnings.length > 0
              ? cg.toxicityWarnings
              : !item.petSafe && item.toxicityToPets
              ? [item.toxicityToPets]
              : [],
        });
      }

      await fetchRealPlants(activeUser.id);
      return createdIds;
    },
    [ensureAuthenticatedUser, fetchRealPlants, persistExtraForPlant, schedule?.timezone, supportsImageUrlColumn],
  );

  const addIdentifiedPlantFromCamera = useCallback(
    async (params: {
      plantName?: string;
      recommendedTask?: string;
      nextDueDate?: string;
      commonName: string;
      localizedCommonName?: string;
      scientificName: string;
      family?: string;
      photoDataUrl?: string;
      confirmedLocation: string;
      indoorOutdoor: 'indoor' | 'outdoor' | 'both';
      wateringIntervalDays: number;
      wateringAmount?: string;
      sunlight: string;
      fertilizingIntervalDays: number;
      fertilizerType?: string;
      pruningIntervalDays: number;
      pestInspectionDays: number;
      humidity?: string;
      temperatureRange?: string;
      soilType?: string;
      careGuide?: PlantCareGuide;
      toxicityWarnings?: string[];
      researchSources?: ResearchSource[];
      identificationScan: PlantIdentificationResult;
    }) => {
      const today = getLocalTodayYYYYMMDD(new Date(), schedule?.timezone);
      const safeFreq = Math.max(1, Math.round(Number(params.wateringIntervalDays) || 7));
      const calculatedDueDate =
        params.nextDueDate && /^\d{4}-\d{2}-\d{2}$/.test(params.nextDueDate)
          ? params.nextDueDate
          : computeNextDueDateOnDone(safeFreq, today);

      const resolvedName = (
        params.plantName ||
        (params.scientificName &&
        params.scientificName !== 'Species undetermined' &&
        params.scientificName !== params.commonName
          ? `${params.commonName} (${params.scientificName})`
          : params.commonName)
      ).trim();

      const resolvedTaskType = (
        params.recommendedTask ||
        params.identificationScan?.recommended_task ||
        'watering'
      ).trim();

      const cg = params.careGuide;
      const created = await addRealPlant({
        name: resolvedName,
        task_type: resolvedTaskType,
        frequency_days: safeFreq,
        next_due_date: calculatedDueDate,
        image_url: params.photoDataUrl,
        extras: {
          scientificName: cg?.scientificName || params.scientificName,
          localizedCommonName: params.localizedCommonName || cg?.localizedCommonName || params.commonName,
          family: cg?.family || params.family,
          origin: cg?.origin,
          plantCategory: cg?.plantCategory,
          confirmedLocation: params.confirmedLocation,
          indoorOutdoor: params.indoorOutdoor,
          wateringAmount: cg?.watering?.amount || params.wateringAmount,
          wateringSummary: cg?.watering?.summary,
          wateringWeatherHints: cg?.watering?.weatherAdjustmentHints,
          sunlight: params.sunlight || cg?.sunlight?.summary,
          sunlightPlacementAdvice: cg?.sunlight?.placementAdvice,
          fertilizingIntervalDays: params.fertilizingIntervalDays || cg?.fertilization?.frequencyDays,
          fertilizerType: params.fertilizerType || cg?.fertilization?.fertilizerType,
          fertilizerScheduleNote: cg?.fertilization?.scheduleNote,
          fertilizerPauseNote: cg?.fertilization?.whenToPause,
          pruningIntervalDays: params.pruningIntervalDays || cg?.pruning?.intervalDays,
          pruningGuidance: cg?.pruning?.guidance,
          pestInspectionDays: params.pestInspectionDays || cg?.pestInspectionDays,
          humidity: params.humidity || cg?.humidity,
          temperatureRange: params.temperatureRange || cg?.temperatureRange,
          soilType: params.soilType || cg?.soilMix,
          botanicalTheoryNote: cg?.botanicalTheoryNote,
          beginnerTips: cg?.beginnerTips,
          careGuideSourceBadge: cg?.sourceBadge,
          photoDataUrl: params.photoDataUrl,
          toxicityWarnings:
            params.toxicityWarnings && params.toxicityWarnings.length > 0
              ? params.toxicityWarnings
              : cg?.toxicityWarnings,
          researchSources: params.researchSources,
        },
      });

      const scanId = `scan_${Date.now()}`;
      const mapped = mapSupabasePlantToUi(created, {
        confirmedLocation: params.confirmedLocation,
        photoDataUrl: created.image_url || undefined,
      });

      return {
        plantId: created.id,
        scanId,
        scheduledTasks: [mapped.task],
      };
    },
    [addRealPlant, schedule?.timezone],
  );

  const savePlantScanRecord = useCallback(
    async (params: {
      mode: 'identify' | 'diagnose';
      plantId?: string;
      identified: boolean;
      commonName: string;
      scientificName: string;
      likelyIssue?: string;
      category?: string;
      severity?: 'low' | 'moderate' | 'high';
      confidence: number;
      backgroundEnvironment?: string;
      suggestedLocation?: string;
      treatmentApplied?: boolean;
      explanation: string;
    }) => {
      const uid = user?.id || '';
      const record: PlantScanRecord = {
        id: `scan_${Date.now()}`,
        ownerId: uid,
        mode: params.mode,
        plantId: params.plantId,
        identified: params.identified,
        commonName: params.commonName,
        scientificName: params.scientificName,
        likelyIssue: params.likelyIssue,
        category: params.category,
        severity: params.severity,
        confidence: params.confidence,
        backgroundEnvironment: params.backgroundEnvironment,
        suggestedLocation: params.suggestedLocation,
        treatmentApplied: Boolean(params.treatmentApplied),
        reportedWrong: false,
        explanation: params.explanation,
        createdAt: new Date().toISOString(),
      };
      if (uid) {
        setPlantScans((prev) => {
          const next = [record, ...prev].slice(0, 30);
          writeJsonStorage(`${SCANS_KEY_PREFIX}${uid}`, next);
          return next;
        });
      }
      return { scanId: record.id };
    },
    [user?.id],
  );

  const applyDiagnosisTreatmentPlan = useCallback(
    async (params: {
      scanId?: string;
      diagnosis: PlantDiagnosisResult;
      targetPlantId?: string;
      photoDataUrl?: string;
    }) => {
      const targetPlant = params.targetPlantId
        ? plantRows.find((p) => p.id === params.targetPlantId)
        : undefined;
      const updatedIntervalDays = params.diagnosis.scheduleAdjustment.newWateringIntervalDays;
      let addedTasksCount = 0;
      if (targetPlant && updatedIntervalDays) {
        await updateRealPlant(
          targetPlant.id,
          {},
          { wateringIntervalDays: updatedIntervalDays },
        );
        addedTasksCount = 1;
      }
      return {
        addedTasksCount,
        updatedIntervalDays,
        targetPlantName: targetPlant?.name || params.diagnosis.likelyIssue || 'Plant',
      };
    },
    [plantRows, updateRealPlant],
  );

  const reportWrongScanResult = useCallback(
    async (scanId: string, reason: string, correctName?: string) => {
      if (!user) return;
      setPlantScans((prev) => {
        const next = prev.map((s) =>
          s.id === scanId
            ? { ...s, reportedWrong: true, reportReason: reason, reportedCorrectName: correctName }
            : s,
        );
        writeJsonStorage(`${SCANS_KEY_PREFIX}${user.id}`, next);
        return next;
      });
    },
    [user],
  );

  const refreshWeather = useCallback(
    async (opts?: { lat?: number; lon?: number; city?: string; forceRefresh?: boolean }) => {
      if (!user) return null;
      const trimmedCity = opts?.city?.trim() || '';
      const hasCoords = typeof opts?.lat === 'number' && typeof opts?.lon === 'number';
      if (trimmedCity && typeof navigator !== 'undefined' && navigator.onLine === false) {
        const offlineLocation: SavedWeatherLocation = {
          label: trimmedCity,
          source: 'city',
          updatedAt: new Date().toISOString(),
        };
        setHomeCityPref(trimmedCity);
        setSavedLocationPref(offlineLocation);
        const prevPrefs = readJsonStorage<Record<string, unknown>>(`${PREFS_KEY_PREFIX}${user.id}`, {});
        writeJsonStorage(`${PREFS_KEY_PREFIX}${user.id}`, {
          ...prevPrefs,
          homeCity: trimmedCity,
          weatherLocation: offlineLocation,
        });
        setWeatherError(null);
        return null;
      }

      setWeatherBusy(true);
      setWeatherError(null);
      try {
        const headers = await getSupabaseAuthHeaders();
        const qs = new URLSearchParams();
        if (hasCoords) {
          qs.set('lat', String(opts!.lat));
          qs.set('lon', String(opts!.lon));
        } else if (trimmedCity) {
          qs.set('city', trimmedCity);
        } else if (weatherCache) {
          qs.set('lat', String(weatherCache.latitude));
          qs.set('lon', String(weatherCache.longitude));
        } else if (typeof savedLocationPref?.lat === 'number' && typeof savedLocationPref?.lon === 'number') {
          qs.set('lat', String(savedLocationPref.lat));
          qs.set('lon', String(savedLocationPref.lon));
        } else if (savedLocationPref?.label || homeCityPref) {
          qs.set('city', savedLocationPref?.label || homeCityPref);
        } else {
          setWeatherBusy(false);
          return null;
        }
        const respData = await apiFetchJson<{ weather?: WeatherCacheEntry } & Partial<WeatherCacheEntry>>(
          `/api/weather?${qs.toString()}`,
          { headers, timeoutMs: 20_000 },
        );
        const resolvedWeather: WeatherCacheEntry | undefined =
          respData.weather ||
          (typeof respData.currentTempC === 'number' && Array.isArray(respData.daily)
            ? (respData as WeatherCacheEntry)
            : undefined);
        if (!resolvedWeather) {
          throw new Error('Weather lookup returned empty data.');
        }
        const resolvedLabel = (
          resolvedWeather.locationLabel ||
          trimmedCity ||
          homeCityPref ||
          savedLocationPref?.label ||
          ''
        ).trim();
        const nextSavedLocation: SavedWeatherLocation = {
          label: resolvedLabel,
          lat: resolvedWeather.latitude,
          lon: resolvedWeather.longitude,
          source: hasCoords ? 'gps' : trimmedCity ? 'city' : savedLocationPref?.source || 'city',
          updatedAt: new Date().toISOString(),
        };
        setWeatherCache(resolvedWeather);
        writeJsonStorage(`${WEATHER_KEY_PREFIX}${user.id}`, resolvedWeather);
        if (resolvedLabel) {
          setHomeCityPref(resolvedLabel);
          setSavedLocationPref(nextSavedLocation);
          const prevPrefs = readJsonStorage<Record<string, unknown>>(`${PREFS_KEY_PREFIX}${user.id}`, {});
          writeJsonStorage(`${PREFS_KEY_PREFIX}${user.id}`, {
            ...prevPrefs,
            homeCity: resolvedLabel,
            weatherLocation: nextSavedLocation,
          });
        }
        return resolvedWeather;
      } catch (err) {
        setWeatherError(err instanceof Error ? err.message : 'Unable to fetch Open-Meteo forecast.');
        return null;
      } finally {
        setWeatherBusy(false);
      }
    },
    [homeCityPref, savedLocationPref, user, weatherCache],
  );

  useEffect(() => {
    if (!user || betaInviteRequired) return;
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
    const hasSavedLocation = Boolean(
      savedLocationPref?.label ||
        (typeof savedLocationPref?.lat === 'number' && typeof savedLocationPref?.lon === 'number') ||
        homeCityPref,
    );
    if (!hasSavedLocation) return;
    const isStaleOrMissing = !weatherCache || weatherCache.expiresAt < new Date().toISOString();
    if (!isStaleOrMissing) return;
    const attemptKey = `${user.id}:${savedLocationPref?.label || homeCityPref}:${savedLocationPref?.lat ?? ''}`;
    if (autoWeatherAttemptedRef.current === attemptKey) return;
    autoWeatherAttemptedRef.current = attemptKey;
    void refreshWeather();
  }, [betaInviteRequired, homeCityPref, refreshWeather, savedLocationPref, user, weatherCache]);

  const saveLanguage = useCallback(
    async (lang: SupportedLanguage) => {
      setLanguagePref(lang);
      if (user) {
        const prev = readJsonStorage<Record<string, unknown>>(`${PREFS_KEY_PREFIX}${user.id}`, {});
        writeJsonStorage(`${PREFS_KEY_PREFIX}${user.id}`, { ...prev, language: lang });
      }
    },
    [user],
  );

  const saveTheme = useCallback(
    async (nextTheme: ThemePreference) => {
      setThemePref(nextTheme);
      if (user) {
        const prev = readJsonStorage<Record<string, unknown>>(`${PREFS_KEY_PREFIX}${user.id}`, {});
        writeJsonStorage(`${PREFS_KEY_PREFIX}${user.id}`, { ...prev, theme: nextTheme });
      }
    },
    [user],
  );

  const saveRoutine = useCallback(
    async (nextSchedule: UserSchedule) => {
      setSchedule(nextSchedule);
      if (user) {
        writeJsonStorage(`${SCHEDULE_KEY_PREFIX}${user.id}`, nextSchedule);
      }
    },
    [user],
  );

  const addHealthHistoryEntry = useCallback(
    async (params: Omit<PlantHealthEntry, 'id' | 'ownerId' | 'resolved'>) => {
      if (!user) return;
      const entryId = `health_${Date.now()}`;
      let safePhotoRef = params.photoDataUrl;
      if (safePhotoRef && isBase64ImageDataUrl(safePhotoRef)) {
        try {
          safePhotoRef = await uploadPrivatePlantPhoto({
            userId: user.id,
            dataUrl: safePhotoRef,
            folder: 'health',
            recordId: entryId,
          });
        } catch {
          // Never store raw base64 in localStorage
          safePhotoRef = undefined;
        }
      }
      const entry: PlantHealthEntry = {
        ...params,
        photoDataUrl: safePhotoRef,
        id: entryId,
        ownerId: user.id,
        resolved: false,
        createdAt: new Date().toISOString(),
      };
      setHealthHistory((prev) => {
        const next = [entry, ...prev];
        writeJsonStorage(`${HEALTH_KEY_PREFIX}${user.id}`, next);
        return next;
      });
    },
    [user],
  );

  const toggleHealthResolved = useCallback(
    async (entryId: string, resolved: boolean) => {
      if (!user) return;
      setHealthHistory((prev) => {
        const next = prev.map((e) => (e.id === entryId ? { ...e, resolved } : e));
        writeJsonStorage(`${HEALTH_KEY_PREFIX}${user.id}`, next);
        return next;
      });
    },
    [user],
  );

  const deleteHealthHistoryEntry = useCallback(
    async (entryId: string) => {
      if (!user) return;
      setHealthHistory((prev) => {
        const next = prev.filter((e) => e.id !== entryId);
        writeJsonStorage(`${HEALTH_KEY_PREFIX}${user.id}`, next);
        return next;
      });
    },
    [user],
  );

  const exportPersonalData = useCallback(async () => {
    const activeUser = user || getActiveDemoUser();
    if (isDemoAuthUser(activeUser)) {
      const jsonText = JSON.stringify(
        {
          exportedAt: new Date().toISOString(),
          demoMode: true,
          user: { id: activeUser!.id, email: activeUser!.email || '' },
          profile: profileRow,
          plants: plantRows,
          plantExtras: plantExtrasMap,
          schedule,
          careLogs,
          healthHistory,
          plantScans,
        },
        null,
        2,
      );
      const blob = new Blob([jsonText], { type: 'application/json;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `plantify-data-export-${getLocalTodayYYYYMMDD()}.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      return;
    }

    const authHeaders = await getSupabaseAuthHeaders();
    if (!authHeaders.Authorization) {
      throw new Error('Please sign in to export your personal data.');
    }
    const resp = await fetch('/api/account/export', {
      method: 'GET',
      headers: {
        Accept: 'application/json',
        Authorization: authHeaders.Authorization,
      },
    });
    if (!isJsonResponse(resp)) {
      throw new Error(GENERIC_RETRY_ERROR_TEXT);
    }
    if (!resp.ok) {
      const errBody = (await resp.json().catch(() => null)) as
        | { error?: { message?: string } }
        | null;
      throw new Error(errBody?.error?.message || GENERIC_RETRY_ERROR_TEXT);
    }
    const jsonText = await resp.text();
    const blob = new Blob([jsonText], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `plantify-data-export-${getLocalTodayYYYYMMDD()}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }, [careLogs, healthHistory, plantExtrasMap, plantRows, plantScans, profileRow, schedule, user]);

  const deleteMyAccount = useCallback(
    async (confirmationText: string): Promise<void> => {
      if (confirmationText !== 'DELETE') {
        throw new Error('Type "DELETE" exactly to confirm permanent account deletion.');
      }
      const activeUser = await ensureAuthenticatedUser();
      if (isDemoAuthUser(activeUser)) {
        await signOutDemoSession().catch(() => {});
        clearDemoUserStorage(activeUser.id);
      } else {
        const authHeaders = await getSupabaseAuthHeaders();
        if (!authHeaders.Authorization) {
          throw new Error('Please sign in again before deleting your account.');
        }

        await apiFetchJson<{
          deletedUserId: string;
          deletedStorageFilesCount: number;
          accountDeleted: boolean;
        }>('/api/account/delete', {
          method: 'POST',
          headers: {
            ...authHeaders,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ confirmation: 'DELETE' }),
          timeoutMs: 30_000,
        });

        await signOutSupabase('local').catch(() => {});
      }

      clearClientPlantImageCache();
      clearSignedPhotoUrlCache();
      await wipeAllClientCachesAndStorage(activeUser.id);

      setUser(null);
      setProfileRow(null);
      setPlantRows([]);
      setPlantExtrasMap({});
      setTaskOverridesMap({});
      setCareLogs([]);
      setSchedule(null);
      setOwnerNamePref('');
      setOwnerNamePromptDismissed(false);
      setHealthHistory([]);
      setPlantScans([]);
      setWeatherCache(null);
    },
    [ensureAuthenticatedUser],
  );

  const refreshOfflineMetaFromDexie = useCallback(async (ownerId: string) => {
    try {
      const snap = await readOwnerOfflineSnapshot(ownerId);
      const pendingCount = snap.outbox.filter((o) => o.status === 'pending' || o.status === 'syncing').length;
      const failedCount = snap.outbox.filter((o) => o.status === 'failed').length;
      setOfflineMeta((prev) => ({
        ...prev,
        pendingCount,
        failedCount,
        lastPrefetchedAt: snap.syncMeta.lastPrefetchedAt,
        prefetchedTaskCount: snap.syncMeta.prefetchedTaskCount,
        lastConflictCount: snap.syncMeta.lastConflictCount,
      }));
    } catch {
      // IndexedDB unavailable in private mode; keep in-memory defaults
    }
  }, []);

  const flushOfflineOutbox = useCallback(async (): Promise<{
    syncedCount: number;
    failedCount: number;
    remainingCount: number;
  }> => {
    if (!user || betaInviteRequired) {
      return { syncedCount: 0, failedCount: 0, remainingCount: 0 };
    }
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      await refreshOfflineMetaFromDexie(user.id);
      return { syncedCount: 0, failedCount: 0, remainingCount: offlineMeta.pendingCount };
    }
    if (outboxSyncingRef.current) {
      return { syncedCount: 0, failedCount: 0, remainingCount: offlineMeta.pendingCount };
    }

    outboxSyncingRef.current = true;
    setOfflineMeta((prev) => ({ ...prev, syncing: true }));
    try {
      const result = await flushOutboxQueue(user.id, async (item) => {
        if (item.entityType === 'careTask' && item.operation === 'update') {
          const payload = item.payload as {
            plantId?: string;
            taskType?: TaskType;
            status?: CareTask['status'];
            scheduledDate?: string;
            recommendedTime?: string;
          };
          const matchedTask =
            mappedCollection.tasks.find((t) => t.id === item.docId) ||
            (payload.plantId && payload.taskType
              ? mappedCollection.tasks.find(
                  (t) => t.plantId === payload.plantId && t.taskType === payload.taskType,
                )
              : undefined);
          const resolvedPlantId = payload.plantId || matchedTask?.plantId || item.docId;
          const resolvedTaskType = payload.taskType || matchedTask?.taskType || 'watering';

          if (payload.status === 'completed') {
            if (resolvedTaskType === 'watering') {
              await waterPlantWithUndo(resolvedPlantId);
            } else if (matchedTask) {
              await completeCareTask(matchedTask);
            }
          } else if (payload.status === 'snoozed') {
            const targetDate = payload.scheduledDate || todayYYYYMMDD;
            const targetTime = payload.recommendedTime || '09:00';
            if (resolvedTaskType === 'watering') {
              await reschedulePlantTask(resolvedPlantId, targetDate, targetTime, true);
            } else if (matchedTask) {
              await snoozeCareTask(matchedTask, targetDate, targetTime, true);
            }
          } else if (payload.status === 'skipped') {
            if (resolvedTaskType === 'watering') {
              await skipPlantTask(resolvedPlantId);
            }
          } else if (payload.status === 'pending' && payload.scheduledDate) {
            if (resolvedTaskType === 'watering') {
              await reschedulePlantTask(resolvedPlantId, payload.scheduledDate, payload.recommendedTime, false);
            } else if (matchedTask) {
              await snoozeCareTask(matchedTask, payload.scheduledDate, payload.recommendedTime, false);
            }
          }
        } else if (item.entityType === 'taskHistory' && item.operation === 'create') {
          const payload = item.payload as {
            plantId?: string;
            taskId?: string;
            taskType?: TaskType;
            outcome?: TaskHistoryEntry['outcome'];
            notes?: string;
          };
          if (payload.plantId && payload.outcome) {
            setCareLogs((prev) => {
              if (prev.some((entry) => entry.id === item.docId)) return prev;
              const next: TaskHistoryEntry[] = [
                {
                  id: item.docId,
                  ownerId: user.id,
                  plantId: payload.plantId!,
                  taskId: payload.taskId || item.docId,
                  taskType: payload.taskType || 'watering',
                  outcome: payload.outcome!,
                  notes: payload.notes,
                  completedAt: new Date(item.clientTimestampMs).toISOString(),
                },
                ...prev,
              ].slice(0, 300);
              writeJsonStorage(`${CARE_LOGS_KEY_PREFIX}${user.id}`, next);
              return next;
            });
          }
        }
      });

      if (result.syncedCount > 0) {
        setLastSyncedAt(new Date().toISOString());
      }
      await refreshOfflineMetaFromDexie(user.id);
      return {
        syncedCount: result.syncedCount,
        failedCount: result.failedCount,
        remainingCount: result.remainingCount,
      };
    } catch {
      await refreshOfflineMetaFromDexie(user.id);
      return { syncedCount: 0, failedCount: offlineMeta.failedCount, remainingCount: offlineMeta.pendingCount };
    } finally {
      outboxSyncingRef.current = false;
      setOfflineMeta((prev) => ({ ...prev, syncing: false }));
    }
  }, [
    betaInviteRequired,
    completeCareTask,
    mappedCollection.tasks,
    offlineMeta.failedCount,
    offlineMeta.pendingCount,
    refreshOfflineMetaFromDexie,
    reschedulePlantTask,
    skipPlantTask,
    snoozeCareTask,
    todayYYYYMMDD,
    user,
    waterPlantWithUndo,
  ]);

  const syncOfflineRemindersNow = useCallback(
    async (opts?: { vacationMode?: boolean; language?: SupportedLanguage }): Promise<void> => {
      if (!user || betaInviteRequired || loading) return;
      try {
        const effectiveLang = opts?.language || languagePref || 'en';
        const caretakerConfigured = Boolean((profileRow?.caretaker_phone || '').trim());
        await prefetchNext7DaysToDexie(user.id, mappedCollection.tasks, schedule);
        await refreshOfflineMetaFromDexie(user.id);

        // Keep server-side background Web Push schedule synced when push is already enabled
        void syncMobilePushScheduleToServer({
          tasks: mappedCollection.tasks,
          schedule,
          todayStr: todayYYYYMMDD,
          language: effectiveLang,
          vacationMode: opts?.vacationMode,
          caretakerConfigured,
        });

        const reminderOpts = {
          vacationMode: opts?.vacationMode,
          caretakerConfigured,
          language: effectiveLang,
        };
        const handledBySw = await notifyServiceWorkerScheduleRefresh(
          user.id,
          schedule,
          reminderOpts,
        );
        if (!handledBySw) {
          await dispatchDueOfflineReminders(user.id, schedule, new Date(), reminderOpts);
        }
      } catch {
        // Non-blocking: local reminder check degrades gracefully if IndexedDB/SW unavailable
      }
    },
    [
      betaInviteRequired,
      languagePref,
      loading,
      mappedCollection.tasks,
      profileRow?.caretaker_phone,
      refreshOfflineMetaFromDexie,
      schedule,
      todayYYYYMMDD,
      user,
    ],
  );

  // Mirror real collections & next 7 days of scheduled reminders into Dexie whenever data changes
  useEffect(() => {
    if (!user || betaInviteRequired || loading) return;
    let cancelled = false;
    void (async () => {
      try {
        await mirrorOwnerCollectionsToDexie(user.id, {
          plants: mappedCollection.plants,
          careTasks: mappedCollection.tasks,
          healthHistory,
          taskHistory: careLogs,
          weatherAdjustments: mappedCollection.weatherAdjustments,
          todayDateStr: todayYYYYMMDD,
        });
        await prefetchNext7DaysToDexie(user.id, mappedCollection.tasks, schedule);
        if (!cancelled) {
          await refreshOfflineMetaFromDexie(user.id);
        }
      } catch {
        // IndexedDB unavailable in restricted environments
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [
    betaInviteRequired,
    careLogs,
    healthHistory,
    loading,
    mappedCollection.plants,
    mappedCollection.tasks,
    mappedCollection.weatherAdjustments,
    refreshOfflineMetaFromDexie,
    schedule,
    todayYYYYMMDD,
    user,
  ]);

  // Listen to Service Worker notification actions ("Done" / "Snooze 1h"), Background Sync flushes, and online reconnects
  useEffect(() => {
    if (!user || betaInviteRequired || typeof window === 'undefined') return;

    const handleSwPayload = (msg: {
      type?: string;
      ownerId?: string;
      taskId?: string;
      action?: string;
      eventId?: string;
      triggeredAt?: string;
    }) => {
      if (!msg || typeof msg.type !== 'string') return;
      if (msg.type === 'SW_NOTIFICATION_TASK_ACTION') {
        if (msg.ownerId && msg.ownerId !== user.id) return;
        const dedupeKey = msg.eventId || `${msg.type}:${msg.taskId}:${msg.action}`;
        if (handledSwEventsRef.current.has(dedupeKey)) return;
        handledSwEventsRef.current.add(dedupeKey);
        if (handledSwEventsRef.current.size > 50) {
          handledSwEventsRef.current.clear();
        }
        void refreshOfflineMetaFromDexie(user.id);
        if (navigator.onLine) {
          void flushOfflineOutbox();
        }
      } else if (msg.type === 'SW_REQUEST_OUTBOX_FLUSH') {
        const dedupeKey = `${msg.type}:${msg.triggeredAt || ''}`;
        if (handledSwEventsRef.current.has(dedupeKey)) return;
        handledSwEventsRef.current.add(dedupeKey);
        void flushOfflineOutbox();
      } else if (msg.type === 'SW_PUSH_SUBSCRIPTION_CHANGED') {
        void subscribeDeviceToWebPush({
          schedule,
          language: languagePref,
          caretakerConfigured: Boolean((profileRow?.caretaker_phone || '').trim()),
        });
      }
    };

    const onSwMessage = (event: MessageEvent) => {
      handleSwPayload(event.data || {});
    };

    let channel: BroadcastChannel | null = null;
    if (typeof BroadcastChannel !== 'undefined') {
      try {
        channel = new BroadcastChannel('plantify-sw-sync');
        channel.onmessage = (event) => handleSwPayload(event.data || {});
      } catch {
        channel = null;
      }
    }

    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.addEventListener('message', onSwMessage);
    }

    const onOnlineReconnect = () => {
      void flushOfflineOutbox();
    };
    window.addEventListener('online', onOnlineReconnect);

    // Flush any queued offline mutations left from while the tab was closed
    if (navigator.onLine) {
      void flushOfflineOutbox();
    }

    return () => {
      if ('serviceWorker' in navigator) {
        navigator.serviceWorker.removeEventListener('message', onSwMessage);
      }
      if (channel) {
        channel.close();
      }
      window.removeEventListener('online', onOnlineReconnect);
    };
  }, [betaInviteRequired, flushOfflineOutbox, refreshOfflineMetaFromDexie, user]);

  const offlineSyncState: OfflineSyncState = useMemo(
    () => ({
      isOnline,
      pendingCount: offlineMeta.pendingCount,
      failedCount: offlineMeta.failedCount,
      syncing: offlineMeta.syncing,
      lastSyncedAt,
      lastPrefetchedAt: offlineMeta.lastPrefetchedAt || lastSyncedAt,
      prefetchedDays: 7,
      prefetchedTaskCount: offlineMeta.prefetchedTaskCount || plantRows.length,
      lastConflictCount: offlineMeta.lastConflictCount,
      backgroundSyncSupported: offlineMeta.backgroundSyncSupported,
    }),
    [isOnline, lastSyncedAt, offlineMeta, plantRows.length],
  );

  const replanSmartSchedule14Days = useCallback(async () => {
    if (!user) return { updatedCount: 0, adjustmentsCount: 0 };
    setReplanBusy(true);
    try {
      let latestWeather = weatherCache;
      if (latestWeather && latestWeather.expiresAt < new Date().toISOString()) {
        const refreshed = await refreshWeather({
          lat: latestWeather.latitude,
          lon: latestWeather.longitude,
          forceRefresh: true,
        });
        if (refreshed) latestWeather = refreshed;
      }

      const baseSchedule = schedule || createDefaultSchedule(user.id);
      const nextSchedule: UserSchedule = {
        ...baseSchedule,
        lastReplannedAt: new Date().toISOString(),
      };
      await saveRoutine(nextSchedule);

      return {
        updatedCount: mappedCollection.tasks.length,
        adjustmentsCount: mappedCollection.weatherAdjustments.length,
      };
    } finally {
      setReplanBusy(false);
    }
  }, [
    mappedCollection.tasks.length,
    mappedCollection.weatherAdjustments.length,
    refreshWeather,
    saveRoutine,
    schedule,
    user,
    weatherCache,
  ]);

  return {
    authReady,
    user,
    betaInviteRequired,
    betaCheckError,
    loading,
    error,
    profileRow,
    ownerName,
    ownerNamePromptDismissed,
    plantRows,
    dueTodayPlants,
    todayYYYYMMDD,
    profile: userProfileSummary,
    schedule,
    plants: mappedCollection.plants,
    careProfiles: mappedCollection.careProfiles,
    tasks: mappedCollection.tasks,
    calendarTasks: mappedCollection.calendarTasks,
    weatherAdjustments: mappedCollection.weatherAdjustments,
    careLogs,
    healthHistory,
    plantScans,
    catalogItems,
    liveSearchBusy,
    liveSearchError,
    setLiveSearchError,
    weatherCache,
    weatherBusy,
    replanBusy,
    weatherError,
    offlineSyncState,
    flushOfflineOutbox,
    syncOfflineRemindersNow,
    refreshPlants: async () => {
      setError(null);
      try {
        let activeUser = user || getActiveDemoUser();
        if (!activeUser && isSupabaseConfigured) {
          const client = requireSupabaseClient();
          const { data } = await withTimeout(
            client.auth.getUser(),
            8000,
            'Checking your session timed out. Please try again.',
          );
          activeUser = data.user ?? null;
          setUser(activeUser);
          setAuthReady(true);
        }
        if (!activeUser || betaInviteRequired) return [];
        await flushOfflineOutbox();
        const [, rows] = await withTimeout(
          Promise.all([syncProfileOnLogin(activeUser), fetchRealPlants(activeUser.id)]),
          8000,
          'Loading your plants timed out. Tap Retry to try again.',
        );
        loadedUserIdRef.current = activeUser.id;
        return rows;
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Unable to load your plants right now.');
        return [];
      } finally {
        setLoading(false);
      }
    },
    saveOwnerName,
    dismissOwnerNamePrompt,
    saveCaretakerDetails,
    removeCaretakerDetails,
    addRealPlant,
    cachePlantImageUrl,
    waterPlantWithUndo,
    undoWaterPlant,
    undoScheduleChange,
    keepOriginalSchedule,
    replanSmartSchedule14Days,
    reassignPlantRoom,
    markPlantTaskDone,
    completeCareTask,
    snoozeCareTask,
    skipPlantTask,
    reschedulePlantTask,
    updateRealPlant,
    autoFillPlantCareGuide,
    refreshPlantResearch,
    deleteRealPlant,
    searchAndCachePlantCatalog,
    addMultiplePlantsFromCatalog,
    addIdentifiedPlantFromCamera,
    savePlantScanRecord,
    applyDiagnosisTreatmentPlan,
    reportWrongScanResult,
    refreshWeather,
    saveLanguage,
    saveTheme,
    saveRoutine,
    addHealthHistoryEntry,
    toggleHealthResolved,
    deleteHealthHistoryEntry,
    exportPersonalData,
    deleteMyAccount,
    signOut: () => signOutSupabase('local'),
    signOutAll: () => signOutSupabase('global'),
  };
}
