export type SupportedLanguage = 'en' | 'hi';
export type ThemePreference = 'system' | 'light' | 'dark';
export type ReminderMethod = 'in_app' | 'email';
export type DayType = 'weekday' | 'weekend';
export type SlotType = 'free' | 'busy' | 'preferred_care' | 'break';

export type TaskType =
  | 'watering'
  | 'fertilizing'
  | 'pruning'
  | 'misting'
  | 'soil_inspection'
  | 'leaf_cleaning'
  | 'pest_inspection'
  | 'repotting'
  | 'sunlight_adjustment';

export type TaskStatus = 'pending' | 'completed' | 'skipped' | 'snoozed' | 'overdue';
export type TaskPriority = 'low' | 'medium' | 'high' | 'urgent';

export type HealthIssueType =
  | 'pest_infestation'
  | 'disease'
  | 'wilting'
  | 'nutrient_deficiency'
  | 'recovery_progress'
  | 'other';

export interface TimeBlock {
  id: string;
  slotType: SlotType;
  startTime: string; // HH:mm
  endTime: string;   // HH:mm
  label: string;
}

export interface DayRoutine {
  wakeUpTime: string;
  sleepTime: string;
  workStartTime: string;
  workEndTime: string;
  lunchStartTime: string;
  lunchEndTime: string;
  preferredCareStart: string;
  preferredCareEnd: string;
  freePeriods: TimeBlock[];
  busyPeriods: TimeBlock[];
}

export interface UserSchedule {
  ownerId: string;
  timezone: string;
  reminderMethod: ReminderMethod;
  weekday: DayRoutine;
  weekend: DayRoutine;
  weeklyCustom?: Record<string, DayRoutine>; // "0".."6" -> custom per-day override
  commuteMinutes?: number;
  quietHoursEnabled?: boolean;
  quietHoursStart?: string; // HH:mm
  quietHoursEnd?: string; // HH:mm
  unavailableDays: number[]; // 0 = Sun .. 6 = Sat
  lastReplannedAt?: string;
  updatedAt?: unknown;
}

export interface UserPreferences {
  ownerId: string;
  language: SupportedLanguage;
  theme: ThemePreference;
  reminderMethod: ReminderMethod;
  timezone: string;
  quietHoursEnabled?: boolean;
  quietHoursStart?: string;
  quietHoursEnd?: string;
  updatedAt?: unknown;
}

export interface UserProfile {
  uid: string;
  displayName: string;
  language: SupportedLanguage;
  theme: ThemePreference;
  homeCity?: string;
  timezone?: string;
  onboardingComplete: boolean;
  onboardingStep?: number;
  sessionRevokedBefore?: number;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface UserSessionRecord {
  id: string;
  ownerId: string;
  sessionId: string;
  deviceLabel: string;
  browserInfo: string;
  platform: string;
  active: boolean;
  createdAt?: unknown;
  lastActiveAt: string;
  revokedAt?: string;
}

export interface ResearchSource {
  title: string;
  url: string;
  publisher: string;
  retrievedAt: string;
  extractedSummary: string;
  confidence: 'high' | 'medium' | 'low';
  category: 'botanical_database' | 'university_extension' | 'botanical_garden' | 'government_agri' | 'horticulture_publication';
}

export interface Plant {
  id: string;
  ownerId: string;
  commonName: string;
  localizedCommonName?: string;
  scientificName: string;
  family?: string;
  photoDataUrl?: string;
  imageAuthor?: string;
  imageLicense?: string;
  imageAttribution?: string;
  imageAttributionUrl?: string;
  imageSource?: string;
  confirmedLocation: string;
  indoorOutdoor: 'indoor' | 'outdoor' | 'both';
  growthStage: 'seedling' | 'young' | 'mature' | 'flowering' | 'dormant';
  lastWateredDate?: string;
  lastWateredAt?: string;
  lastFertilizedDate?: string;
  lastPrunedDate?: string;
  lastMistedDate?: string;
  lastRepottedDate?: string;
  lastPestCheckDate?: string;
  plantCategory?: string;
  notes?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface PlantCareGuide {
  plantKey: string;
  commonName: string;
  localizedCommonName: string;
  scientificName: string;
  family?: string;
  origin?: string;
  careSummary?: string;
  botanicalTheoryNote: string;
  plantCategory: 'fruits' | 'vegetables' | 'flowers' | 'indoor_foliage' | 'herbs' | 'succulents_cacti';
  indoorOutdoor: 'indoor' | 'outdoor' | 'both';
  lightNeeds: LightNeedLevel;
  watering: {
    frequencyDays: number;
    amount: string;
    summary: string;
    weatherAdjustmentHints: string;
  };
  sunlight: {
    summary: string;
    placementAdvice: string;
  };
  soilMix: string;
  fertilization: {
    frequencyDays: number;
    fertilizerType: string;
    scheduleNote: string;
    whenToPause: string;
  };
  pruning: {
    intervalDays: number;
    guidance: string;
  };
  humidity: string;
  temperatureRange: string;
  pestInspectionDays: number;
  petSafe: boolean;
  petSafety?: {
    safe: boolean;
    summary: string;
    warnings: string[];
  };
  toxicityWarnings: string[];
  beginnerTips: string[];
  estimated?: boolean;
  dataSourceTier: 'supabase_cache' | 'plant_catalog' | 'grounded_research' | 'general_knowledge' | 'estimated_defaults';
  sourceBadge: string;
  sources: CatalogSourceLink[];
  language: SupportedLanguage;
  cached: boolean;
  generatedAt: string;
}

export interface PlantCareProfile {
  ownerId: string;
  plantId: string;
  wateringIntervalDays: number;
  wateringAmount?: string;
  wateringSummary?: string;
  wateringWeatherHints?: string;
  preferredWateringTime?: string;
  soilMoisturePreference?: string;
  sunlight: string;
  sunlightPlacementAdvice?: string;
  fertilizingIntervalDays: number;
  fertilizerType?: string;
  fertilizerScheduleNote?: string;
  fertilizerPauseNote?: string;
  pruningIntervalDays: number;
  pruningGuidance?: string;
  mistingIntervalDays?: number;
  repottingMonths?: number;
  pestInspectionDays: number;
  humidity?: string;
  temperatureRange?: string;
  potSize?: string;
  soilType?: string;
  drainage?: string;
  seasonalAdjustment?: string;
  botanicalTheoryNote?: string;
  beginnerTips?: string[];
  careGuideSourceBadge?: string;
  toxicityWarnings?: string[];
  researchDefaults?: Record<string, string | number>;
  aiRecommendations?: Record<string, string | number>;
  userOverrides?: Record<string, string | number>;
  researchSources?: ResearchSource[];
  sourceConflicts?: string[];
  lastResearchedAt?: string;
  updatedAt?: unknown;
}

export interface PlantHealthEntry {
  id: string;
  ownerId: string;
  plantId: string;
  eventDate: string; // YYYY-MM-DD
  issueType: HealthIssueType;
  severity: 'low' | 'moderate' | 'high';
  description: string;
  photoDataUrl?: string;
  resolved: boolean;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface CareTask {
  id: string;
  ownerId: string;
  plantId: string;
  plantName: string;
  plantPhoto?: string;
  taskType: TaskType;
  scheduledDate: string; // YYYY-MM-DD
  recommendedTime: string; // HH:mm
  safeWindowStart?: string;
  safeWindowEnd?: string;
  estimatedMinutes: number;
  instructions: string;
  priority: TaskPriority;
  status: TaskStatus;
  rescheduleReason?: string;
  needsExternalHelp: boolean;
  roomLocation?: string;
  sessionGroup?: string;
  weatherAdjusted?: boolean;
  adjustmentReason?: string;
  weatherAction?: 'none' | 'skipped' | 'delayed' | 'advanced' | 'extended';
  originalScheduledDate?: string;
  originalRecommendedTime?: string;
  weatherReasonEn?: string;
  weatherReasonHi?: string;
  weatherOverrideKept?: boolean;
  lastWateredAt?: string;
  snoozeLabel?: string;
  isEstimated?: boolean;
  estimatedReason?: string;
  customNote?: string;
  completedAt?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface TaskHistoryEntry {
  id: string;
  ownerId: string;
  plantId: string;
  taskId: string;
  taskType: TaskType;
  outcome: 'completed' | 'skipped' | 'snoozed';
  notes?: string;
  completedAt?: unknown;
}

export type BackgroundEnvironmentHint =
  | 'window'
  | 'balcony'
  | 'dim_corner'
  | 'bright_room'
  | 'outdoor_garden'
  | 'unclear';

export interface BackgroundLightHint {
  detectedEnvironment: BackgroundEnvironmentHint;
  suggestedRoom: string;
  windowProximity: 'right_by_window' | 'near_window' | 'across_room' | 'outdoors';
  lightEstimate: 'bright_direct' | 'bright_indirect' | 'medium' | 'low';
  observation: string;
}

export type PlantScanOrgan = 'auto' | 'leaf' | 'flower' | 'fruit' | 'bark';

export interface ScanDiagnosticEntry {
  id: string;
  timestamp: string;
  imageCount: number;
  byteSizes: number[];
  totalBytes: number;
  mimeTypes: string[];
  organs: PlantScanOrgan[];
  providerUsed: 'plantnet' | 'gemini' | 'cache' | 'none';
  fallbackUsed: boolean;
  httpStatusOrCategory: string;
  latencyMs: number;
  parsePassed: boolean;
  candidateCount: number;
  topScore: number;
  errorCode?: string;
}

export interface PlantIdentificationCandidate {
  commonName: string;
  localizedCommonName?: string;
  hindiName?: string;
  scientificName: string;
  family?: string;
  confidence: number;
  score?: number;
  confidenceLabel?: 'Very likely' | 'Possible';
  reason: string;
  catalogPhotoUrl?: string;
  catalogId?: string;
  matchedInCatalog?: boolean;
}

export interface PlantIdentificationResult {
  isPlantDetected: boolean;
  identified: boolean;
  plant_name?: string;
  health_status?: string;
  recommended_task?: string;
  watering_frequency_days?: number;
  care_tips?: string;
  commonName: string;
  localizedCommonName: string;
  scientificName: string;
  family: string;
  likelySpecies: string;
  confidence: number;
  alternatives: Array<{ commonName: string; scientificName: string; confidence?: number; reason: string }>;
  candidates?: PlantIdentificationCandidate[];
  preselectedCandidateIndex?: number | null;
  preselectionLeadMargin?: number;
  providerUsed?: 'plantnet' | 'gemini' | 'none';
  fallbackUsed?: boolean;
  bothProvidersFailed?: boolean;
  showNameSearchFallback?: boolean;
  attribution?: {
    provider: 'plantnet';
    text: string;
    url: string;
  };
  diagnostic?: ScanDiagnosticEntry;
  characteristics: string[];
  indoorOutdoorSuitability: 'indoor' | 'outdoor' | 'both';
  careRequirements: {
    watering: string;
    wateringIntervalDays: number;
    sunlight: string;
    soil: string;
    soilMoisturePreference: string;
    humidity: string;
    temperature: string;
    fertilizer: string;
    fertilizingIntervalDays: number;
    pruningIntervalDays: number;
    pestInspectionDays: number;
  };
  suggestedLocation: string;
  locationReason: string;
  backgroundHints?: BackgroundLightHint;
  retakeTips?: string[];
  warnings: string[];
  explanation: string;
  searchEnriched?: boolean;
  searchProvider?: string;
  visionProvider?: string;
  dataSourceTier?: 'supabase_cache' | 'grounded_research' | 'general_knowledge' | 'estimated_defaults';
  sourceBadge?: string;
  upstreamError?: { code: string; message: string };
  researchSources?: CatalogSourceLink[];
}

export type DiagnosisCategory =
  | 'pests'
  | 'fungal'
  | 'overwatering'
  | 'underwatering'
  | 'nutrient_deficiency'
  | 'sunburn'
  | 'healthy'
  | 'other';

export interface PlantDiagnosisResult {
  isPlantDetected: boolean;
  issueDetected: boolean;
  likelyIssue: string;
  category: DiagnosisCategory;
  confidence: number;
  severity: 'low' | 'moderate' | 'high';
  affectedArea: string;
  observations: string[];
  treatmentSteps: Array<{
    stepNumber: number;
    title: string;
    action: string;
    timeframe: string;
  }>;
  scheduleAdjustment: {
    action:
      | 'reduce_watering'
      | 'increase_watering'
      | 'pause_fertilizing'
      | 'adjust_sunlight'
      | 'increase_pest_checks'
      | 'none';
    newWateringIntervalDays?: number;
    newPestInspectionDays?: number;
    summary: string;
  };
  summaryExplanation: string;
  visionProvider?: string;
  searchProvider?: string;
  dataSourceTier?: 'grounded_research' | 'general_knowledge' | 'estimated_defaults';
  sourceBadge?: string;
  researchSources?: CatalogSourceLink[];
}

export interface PlantScanRecord {
  id: string;
  ownerId: string;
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
  treatmentApplied: boolean;
  reportedWrong: boolean;
  reportReason?: string;
  reportedCorrectName?: string;
  imageStorageKey?: string;
  explanation: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}



export interface AuditLogEntry {
  id: string;
  ownerId: string;
  action: string;
  resourceType: string;
  summary: string;
  createdAt?: unknown;
}

export type LightNeedLevel = 'bright_direct' | 'bright_indirect' | 'medium' | 'low';
export type PlantDifficulty = 'easy' | 'moderate' | 'expert';

export interface CatalogSourceLink {
  title: string;
  url: string;
  publisher: string;
}

export interface PlantCatalogItem {
  id: string;
  commonName: string;
  scientificName: string;
  hindiName?: string;
  kannadaName?: string;
  regionalNames?: string;
  nativeRegion?: string;
  growthHabit?: string;
  floweringFruitingSeason?: string;
  commonPestsDiseases?: string;
  propagationMethod?: string;
  synonyms?: string[];
  family?: string;
  category?: string;
  lightNeeds: LightNeedLevel;
  lightDescription: string;
  waterFrequencyDays: number;
  humidity: string;
  temperatureRange: string;
  fertilizingIntervalDays: number;
  pruningIntervalDays: number;
  pestInspectionDays?: number;
  toxicityToPets: string;
  petSafe: boolean;
  difficulty: PlantDifficulty;
  indoorOutdoor: 'indoor' | 'outdoor' | 'both';
  imageUrl: string;
  imageAuthor?: string;
  imageLicense?: string;
  imageAttribution?: string;
  imageAttributionUrl?: string;
  careSummary: string;
  wateringGuidance?: string;
  soilType?: string;
  fertilizerType?: string;
  sourceUrl?: string;
  sourceAttribution?: string;
  source: 'seed' | 'live_search' | 'supabase_cache' | 'general_knowledge' | 'estimated_defaults';
  searchProvider?: string;
  dataSourceTier?: 'supabase_cache' | 'grounded_research' | 'general_knowledge' | 'estimated_defaults';
  sourceBadge?: string;
  upstreamError?: { code: string; message: string };
  researchSources?: CatalogSourceLink[];
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface DailyWeatherForecast {
  date: string; // YYYY-MM-DD
  tempMaxC: number;
  tempMinC: number;
  humidityAvg: number;
  precipitationMm: number;
  precipitationChance: number;
  uvIndexMax: number;
  weatherCode: number;
  conditionLabel: string;
}

export interface HourlyRadarPoint {
  time: string; // ISO local hour e.g. 2026-12-13T18:00
  precipitationChance: number;
  precipitationMm: number;
  humidity: number;
  windKmh: number;
  weatherCode: number;
}

export interface WeatherCacheEntry {
  ownerId: string;
  locationLabel: string;
  latitude: number;
  longitude: number;
  timezone: string;
  currentTempC: number;
  currentHumidity: number;
  currentPrecipitationChance: number;
  currentUvIndex: number;
  currentWeatherCode: number;
  currentCondition: string;
  currentWindKmh?: number;
  currentWindGustsKmh?: number;
  currentPrecipitationMm?: number;
  currentCloudCover?: number;
  hourlyRadar?: HourlyRadarPoint[];
  daily: DailyWeatherForecast[];
  fetchedAt: string;
  expiresAt: string;
  updatedAt?: unknown;
}

export interface WeatherAdjustmentRecord {
  id: string;
  ownerId: string;
  plantId: string;
  plantName: string;
  taskType: TaskType;
  action: 'skipped' | 'delayed' | 'advanced' | 'extended';
  originalDate: string;
  adjustedDate: string;
  reason: string;
  reasonHi?: string;
  weatherSummary?: string;
  updatedAtMs?: number;
  createdAt?: unknown;
}



export type OutboxEntityType = 'careTask' | 'taskHistory' | 'healthHistory' | 'plant';

export interface OutboxMutationItem {
  seq?: number;
  opId: string;
  ownerId: string;
  entityType: OutboxEntityType;
  operation: 'create' | 'update' | 'delete';
  docId: string;
  payload: Record<string, unknown>;
  clientTimestampMs: number;
  status: 'pending' | 'syncing' | 'failed';
  attempts: number;
  lastError?: string;
  createdAtMs: number;
}

export interface OfflineSyncState {
  isOnline: boolean;
  pendingCount: number;
  failedCount: number;
  syncing: boolean;
  lastSyncedAt: string | null;
  lastPrefetchedAt: string | null;
  prefetchedDays: number;
  prefetchedTaskCount: number;
  lastConflictCount: number;
  backgroundSyncSupported: boolean;
}



