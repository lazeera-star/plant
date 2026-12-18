import { apiFetchJson } from '../lib/apiClient';
import { getSupabaseAuthHeaders } from '../lib/supabase';
import type {
  PlantCareGuide,
  PlantCatalogItem,
  SupportedLanguage,
  WeatherCacheEntry,
} from '../types';

export interface ChatSourceLink {
  title: string;
  url: string;
  publisher?: string;
}

export interface GardenContextBadge {
  plantId: string;
  commonName: string;
  scientificName?: string;
  room?: string;
  chunkType: 'plant_profile' | 'care_schedule' | 'scan_diagnosis' | 'watering_notes';
  similarity: number;
  snippet: string;
}

export interface RagPlantPayload {
  id: string;
  commonName: string;
  scientificName?: string;
  location?: string;
  indoorOutdoor?: string;
  lastWateredDate?: string;
  wateringIntervalDays?: number;
  sunlight?: string;
  soilType?: string;
  wateringGuidance?: string;
  notes?: string;
  toxicityWarnings?: string[];
}

export async function indexPlantGardenRag(payload: {
  plants: RagPlantPayload[];
  tasks: Array<{
    plantId: string;
    plantName: string;
    taskType: string;
    scheduledDate: string;
    recommendedTime?: string;
    status: string;
    instructions?: string;
  }>;
  healthHistory: Array<{
    id: string;
    plantId: string;
    eventDate?: string;
    issueType: string;
    severity: string;
    description: string;
    resolved?: boolean;
  }>;
  plantScans: Array<{
    id: string;
    plantId?: string;
    mode: string;
    commonName: string;
    scientificName: string;
    likelyIssue?: string;
    severity?: string;
    suggestedLocation?: string;
    explanation: string;
  }>;
}): Promise<void> {
  const headers = await getSupabaseAuthHeaders();
  await apiFetchJson('/api/rag/index', {
    method: 'POST',
    headers,
    timeoutMs: 20_000,
    body: JSON.stringify(payload),
  });
}

export async function askPlantHelperChat(params: {
  question: string;
  language: SupportedLanguage;
  plantsContext: RagPlantPayload[];
  tasksContext: Array<Record<string, unknown>>;
  healthHistory: Array<Record<string, unknown>>;
  plantScans: Array<Record<string, unknown>>;
  history: Array<{ role: 'user' | 'assistant'; text: string }>;
  onSlowNotice?: () => void;
}): Promise<{
  reply: string;
  sources: ChatSourceLink[];
  gardenContext: GardenContextBadge[];
}> {
  const headers = await getSupabaseAuthHeaders();
  const data = await apiFetchJson<{
    reply?: string;
    sources?: ChatSourceLink[];
    gardenContext?: GardenContextBadge[];
  }>('/api/ai/chat', {
    method: 'POST',
    headers,
    timeoutMs: 25_000,
    slowThresholdMs: 3_200,
    onSlowNotice: params.onSlowNotice,
    body: JSON.stringify({
      question: params.question,
      language: params.language,
      plantsContext: params.plantsContext,
      tasksContext: params.tasksContext,
      healthHistory: params.healthHistory,
      plantScans: params.plantScans,
      history: params.history,
    }),
  });

  return {
    reply: data.reply || '',
    sources: Array.isArray(data.sources) ? data.sources : [],
    gardenContext: Array.isArray(data.gardenContext) ? data.gardenContext : [],
  };
}

export async function searchPlantCatalogApi(params: {
  query: string;
  language: SupportedLanguage;
  preferLiveSearch?: boolean;
}): Promise<{
  item?: PlantCatalogItem;
  provider?: string;
  cached?: boolean;
  dataSourceTier?: PlantCatalogItem['dataSourceTier'];
  sourceBadge?: string;
  upstreamError?: { code: string; message: string };
}> {
  const headers = await getSupabaseAuthHeaders();
  return apiFetchJson('/api/catalog/search', {
    method: 'POST',
    headers,
    timeoutMs: 25_000,
    body: JSON.stringify(params),
  });
}

export async function fetchLocalWeatherApi(params: {
  lat?: number;
  lon?: number;
  city?: string;
}): Promise<WeatherCacheEntry | undefined> {
  const headers = await getSupabaseAuthHeaders();
  const qs = new URLSearchParams();
  if (typeof params.lat === 'number' && typeof params.lon === 'number') {
    qs.set('lat', String(params.lat));
    qs.set('lon', String(params.lon));
  } else if (params.city?.trim()) {
    qs.set('city', params.city.trim());
  }
  const respData = await apiFetchJson<{ weather?: WeatherCacheEntry } & Partial<WeatherCacheEntry>>(
    `/api/weather?${qs.toString()}`,
    { headers, timeoutMs: 20_000 },
  );
  return (
    respData.weather ||
    (typeof respData.currentTempC === 'number' && Array.isArray(respData.daily)
      ? (respData as WeatherCacheEntry)
      : undefined)
  );
}

const CARE_GUIDE_CLIENT_CACHE_KEY = 'plantify_care_guide_cache_v1';
const careGuideClientMemoryCache = new Map<string, PlantCareGuide>();

function normalizeClientCareGuideKey(commonName: string, scientificName?: string): string {
  const cleanSci = (scientificName || '').trim().toLowerCase();
  const base =
    cleanSci && cleanSci !== 'species undetermined' && cleanSci !== 'species to confirm'
      ? cleanSci
      : commonName.trim().toLowerCase();
  return base.replace(/[^a-z0-9\u0900-\u097f]+/gi, '_').replace(/^_+|_+$/g, '').slice(0, 120);
}

function readClientCareGuideCache(scopedKey: string): PlantCareGuide | null {
  const mem = careGuideClientMemoryCache.get(scopedKey);
  if (mem) return mem;
  if (typeof window === 'undefined' || !window.sessionStorage) return null;
  try {
    const raw = window.sessionStorage.getItem(CARE_GUIDE_CLIENT_CACHE_KEY);
    if (!raw) return null;
    const store = JSON.parse(raw) as Record<string, PlantCareGuide>;
    const hit = store[scopedKey];
    if (hit && hit.commonName && hit.watering) {
      careGuideClientMemoryCache.set(scopedKey, hit);
      return hit;
    }
  } catch {
    // Ignore storage read errors
  }
  return null;
}

function writeClientCareGuideCache(scopedKey: string, guide: PlantCareGuide): void {
  careGuideClientMemoryCache.set(scopedKey, guide);
  if (typeof window === 'undefined' || !window.sessionStorage) return;
  try {
    const raw = window.sessionStorage.getItem(CARE_GUIDE_CLIENT_CACHE_KEY);
    const store = raw ? (JSON.parse(raw) as Record<string, PlantCareGuide>) : {};
    store[scopedKey] = guide;
    const keys = Object.keys(store);
    if (keys.length > 60) {
      delete store[keys[0]];
    }
    window.sessionStorage.setItem(CARE_GUIDE_CLIENT_CACHE_KEY, JSON.stringify(store));
  } catch {
    // Ignore storage quota errors
  }
}

export async function fetchAiPlantCareGuideApi(params: {
  commonName: string;
  scientificName?: string;
  category?: string;
  environmentNote?: string;
  language: SupportedLanguage;
  forceRefresh?: boolean;
}): Promise<PlantCareGuide> {
  const cleanCommon = params.commonName.trim();
  const keySlug = normalizeClientCareGuideKey(cleanCommon, params.scientificName);
  const scopedKey = `${params.language}:${keySlug}`;
  const altKey = `${params.language}:${normalizeClientCareGuideKey(cleanCommon)}`;

  if (!params.forceRefresh) {
    const cached = readClientCareGuideCache(scopedKey) || readClientCareGuideCache(altKey);
    if (cached) {
      return { ...cached, cached: true };
    }
  }

  const headers = await getSupabaseAuthHeaders();
  const guide = await apiFetchJson<PlantCareGuide>('/api/ai/care-guide', {
    method: 'POST',
    headers,
    timeoutMs: 25_000,
    body: JSON.stringify({
      commonName: cleanCommon,
      scientificName: params.scientificName?.trim() || undefined,
      category: params.category,
      environmentNote: params.environmentNote,
      language: params.language,
      forceRefresh: Boolean(params.forceRefresh),
    }),
  });

  if (guide && guide.commonName) {
    writeClientCareGuideCache(scopedKey, guide);
    writeClientCareGuideCache(altKey, guide);
  }
  return guide;
}

export interface GeminiFailureLogItem {
  id: string;
  timestamp: string;
  step: string;
  model: string;
  attempt: number;
  code: string;
  statusCode: number;
  errorName: string;
  errorCauseCode: string;
  elapsedMs: number;
  requestBodyBytes: number;
  thinkingSetting: string;
}

export async function fetchScanDebugInfoApi(): Promise<{
  diagnostics: import('../types').ScanDiagnosticEntry[];
  geminiFailures: GeminiFailureLogItem[];
}> {
  const headers = await getSupabaseAuthHeaders();
  const data = await apiFetchJson<{
    diagnostics?: import('../types').ScanDiagnosticEntry[];
    geminiFailures?: GeminiFailureLogItem[];
  }>('/api/ai/scan-diagnostics', {
    method: 'GET',
    headers,
    timeoutMs: 12_000,
  });
  return {
    diagnostics: Array.isArray(data.diagnostics) ? data.diagnostics : [],
    geminiFailures: Array.isArray(data.geminiFailures) ? data.geminiFailures : [],
  };
}

export async function fetchScanDiagnosticsApi(): Promise<
  import('../types').ScanDiagnosticEntry[]
> {
  const { diagnostics } = await fetchScanDebugInfoApi();
  return diagnostics;
}

