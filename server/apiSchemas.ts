import type { Response } from 'express';
import { z } from 'zod';

const LANGUAGE_ENUM = z.enum(['en', 'hi']);
const IMAGE_MIME_ENUM = z.enum(['image/jpeg', 'image/jpg', 'image/png', 'image/webp']);
const INDOOR_OUTDOOR_ENUM = z.enum(['indoor', 'outdoor', 'both']);
const GROWTH_STAGE_ENUM = z.enum(['seedling', 'young', 'mature', 'flowering', 'dormant']);
const TASK_TYPE_ENUM = z.enum([
  'watering',
  'fertilizing',
  'pruning',
  'misting',
  'soil_inspection',
  'leaf_cleaning',
  'pest_inspection',
  'repotting',
  'sunlight_adjustment',
]);
const TASK_STATUS_ENUM = z.enum(['pending', 'completed', 'skipped', 'snoozed', 'overdue']);
const TASK_PRIORITY_ENUM = z.enum(['low', 'medium', 'high', 'urgent']);
const HEALTH_ISSUE_ENUM = z.enum([
  'pest_infestation',
  'disease',
  'wilting',
  'nutrient_deficiency',
  'recovery_progress',
  'other',
]);
const SEVERITY_ENUM = z.enum(['low', 'moderate', 'high']);

const optionalTrimmedString = (max: number) => z.string().max(max).optional();

const TIME_HHMM_REGEX = /^([01]\d|2[0-3]):[0-5]\d$/;
const DATE_YYYYMMDD_REGEX = /^\d{4}-\d{2}-\d{2}$/;

const timeHHMMString = z
  .string()
  .trim()
  .refine((v) => v === '' || TIME_HHMM_REGEX.test(v), {
    message: 'Time must be in HH:MM (24-hour) format.',
  });

const optionalTimeHHMMString = timeHHMMString.optional();

const dateYYYYMMDDString = z
  .string()
  .trim()
  .refine((v) => DATE_YYYYMMDD_REGEX.test(v), {
    message: 'Date must be in YYYY-MM-DD format.',
  });

const optionalDateYYYYMMDDString = z
  .string()
  .trim()
  .refine((v) => v === '' || DATE_YYYYMMDD_REGEX.test(v), {
    message: 'Date must be in YYYY-MM-DD format.',
  })
  .optional();

const boundedTimestampSchema = z
  .union([
    z.string().max(64),
    z.number().finite(),
    z.null(),
    z
      .object({
        seconds: z.number().finite(),
        nanoseconds: z.number().finite().optional(),
      })
      .strict(),
  ])
  .optional();

const storagePathItemSchema = z
  .string()
  .trim()
  .min(10)
  .max(320)
  .refine((v) => !v.includes('..') && !v.includes('\\'), {
    message: 'Invalid storage path.',
  });

// ---------------------------------------------------------------------------
// GET /api/health & GET /api/planner/cron-status
// ---------------------------------------------------------------------------
export const emptyQuerySchema = z.object({}).strict();

// ---------------------------------------------------------------------------
// GET /api/plants/image
// ---------------------------------------------------------------------------
export const plantImageQuerySchema = z
  .object({
    url: z.string().trim().min(1).max(2048).optional(),
    commonName: z.string().trim().max(140).optional(),
    scientificName: z.string().trim().max(160).optional(),
    category: z.string().trim().max(60).optional(),
  })
  .strict()
  .refine(
    (q) =>
      Boolean(q.url && q.url.length > 0) ||
      Boolean(q.commonName && q.commonName.length > 0) ||
      Boolean(q.scientificName && q.scientificName.length > 0),
    {
      message: 'Provide url, commonName, or scientificName to resolve a plant image.',
    },
  );

// ---------------------------------------------------------------------------
// Shared Vision Image Schema (/api/ai/identify & /api/ai/diagnose)
// ---------------------------------------------------------------------------
export const VISION_ORGAN_ENUM = z.enum(['auto', 'leaf', 'flower', 'fruit', 'bark']);

const visionImageItemSchema = z
  .object({
    base64: z.string().min(16).max(3_500_000),
    mimeType: IMAGE_MIME_ENUM.optional(),
    organ: VISION_ORGAN_ENUM.optional(),
  })
  .strict();

export const aiIdentifyBodySchema = z
  .object({
    images: z.array(visionImageItemSchema).min(1).max(3).optional(),
    organs: z.array(VISION_ORGAN_ENUM).max(3).optional(),
    imageBase64: z.string().min(16).max(3_500_000).optional(),
    mimeType: IMAGE_MIME_ENUM.optional(),
    language: LANGUAGE_ENUM.optional(),
    environmentHint: optionalTrimmedString(300),
    skipCareEnrichment: z.boolean().optional(),
  })
  .strict()
  .refine((b) => (Array.isArray(b.images) && b.images.length > 0) || Boolean(b.imageBase64), {
    message: 'Provide 1–3 compressed JPEG, PNG, or WebP photos under 2.4MB each.',
  });

export const aiDiagnoseBodySchema = z
  .object({
    images: z.array(visionImageItemSchema).min(1).max(2).optional(),
    imageBase64: z.string().min(16).max(3_500_000).optional(),
    mimeType: IMAGE_MIME_ENUM.optional(),
    language: LANGUAGE_ENUM.optional(),
    plantContext: z
      .object({
        commonName: optionalTrimmedString(140),
        scientificName: optionalTrimmedString(160),
        location: optionalTrimmedString(120),
        wateringIntervalDays: z.number().int().min(1).max(90).optional(),
      })
      .strict()
      .optional(),
  })
  .strict()
  .refine((b) => (Array.isArray(b.images) && b.images.length > 0) || Boolean(b.imageBase64), {
    message: 'Provide 1–2 compressed JPEG, PNG, or WebP photos under 2.4MB each.',
  });

// ---------------------------------------------------------------------------
// POST /api/ai/research
// ---------------------------------------------------------------------------
export const aiResearchBodySchema = z
  .object({
    plantQuery: z.string().trim().min(1).max(120),
    scientificName: optionalTrimmedString(160),
    language: LANGUAGE_ENUM.optional(),
    environment: z
      .object({
        indoorOutdoor: INDOOR_OUTDOOR_ENUM.optional(),
        potSize: optionalTrimmedString(80),
        soilType: optionalTrimmedString(160),
        location: optionalTrimmedString(120),
      })
      .strict()
      .optional(),
    referenceUrls: z.array(z.string().url().max(400)).max(6).optional(),
  })
  .strict();

// ---------------------------------------------------------------------------
// POST /api/ai/care-guide
// ---------------------------------------------------------------------------
export const aiCareGuideBodySchema = z
  .object({
    id: optionalTrimmedString(140),
    plantId: optionalTrimmedString(140),
    commonName: optionalTrimmedString(140),
    plantName: optionalTrimmedString(140),
    scientificName: optionalTrimmedString(160),
    category: optionalTrimmedString(80),
    environmentNote: optionalTrimmedString(200),
    language: LANGUAGE_ENUM.optional(),
    forceRefresh: z.boolean().optional(),
  })
  .strict()
  .refine(
    (b) => {
      const name = (b.commonName ?? b.plantName ?? '').trim();
      const sci = (b.scientificName ?? '').trim();
      const id = (b.plantId ?? b.id ?? '').trim();
      return name.length >= 2 || sci.length >= 2 || id.length >= 2;
    },
    {
      message:
        'Provide a plant name, scientific name, or plant id (at least 2 characters) to load care rules.',
    },
  );

// ---------------------------------------------------------------------------
// POST /api/catalog/search
// ---------------------------------------------------------------------------
export const catalogSearchBodySchema = z
  .object({
    query: z.string().trim().min(1, 'Enter a plant name to search.').max(120),
    language: LANGUAGE_ENUM.optional(),
    environmentNote: optionalTrimmedString(200),
    preferLiveSearch: z.boolean().optional(),
  })
  .strict();

// ---------------------------------------------------------------------------
// POST /api/ai/explain
// ---------------------------------------------------------------------------
export const aiExplainBodySchema = z
  .object({
    topic: z.string().trim().min(2).max(300),
    context: optionalTrimmedString(800),
    language: LANGUAGE_ENUM.optional(),
  })
  .strict();

// ---------------------------------------------------------------------------
// Shared RAG & Chat Context Item Schemas (/api/rag/index, /api/ai/chat, /api/ai/assistant)
// ---------------------------------------------------------------------------
const ragPlantItemSchema = z
  .object({
    id: z.string().min(1).max(120).optional(),
    commonName: z.string().min(1).max(140),
    scientificName: optionalTrimmedString(160),
    location: optionalTrimmedString(120),
    indoorOutdoor: optionalTrimmedString(40),
    lastWateredDate: optionalTrimmedString(40),
    wateringIntervalDays: z.number().int().min(1).max(90).optional(),
    sunlight: optionalTrimmedString(180),
    soilType: optionalTrimmedString(200),
    wateringGuidance: optionalTrimmedString(400),
    notes: optionalTrimmedString(1000),
    toxicityWarnings: z.array(z.string().max(240)).max(10).optional(),
  })
  .strict();

const ragTaskItemSchema = z
  .object({
    plantId: optionalTrimmedString(120),
    plantName: z.string().min(1).max(140),
    taskType: z.string().min(1).max(60),
    scheduledDate: z.string().min(1).max(40),
    recommendedTime: optionalTrimmedString(40),
    status: z.string().min(1).max(40),
    instructions: optionalTrimmedString(500),
  })
  .strict();

const ragHealthItemSchema = z
  .object({
    id: optionalTrimmedString(120),
    plantId: z.string().min(1).max(120),
    eventDate: optionalTrimmedString(40),
    issueType: z.string().min(1).max(60),
    severity: z.string().min(1).max(40),
    description: z.string().max(800),
    resolved: z.boolean().optional(),
  })
  .strict();

const ragScanItemSchema = z
  .object({
    id: optionalTrimmedString(120),
    plantId: optionalTrimmedString(120),
    mode: z.enum(['identify', 'diagnose']),
    commonName: z.string().max(140),
    scientificName: optionalTrimmedString(160),
    likelyIssue: optionalTrimmedString(180),
    severity: optionalTrimmedString(40),
    suggestedLocation: optionalTrimmedString(120),
    explanation: z.string().max(1200),
  })
  .strict();

export const ragIndexBodySchema = z
  .object({
    plants: z.array(ragPlantItemSchema).max(100).default([]),
    tasks: z.array(ragTaskItemSchema).max(200).default([]),
    healthHistory: z.array(ragHealthItemSchema).max(100).default([]),
    plantScans: z.array(ragScanItemSchema).max(100).default([]),
  })
  .strict();

const chatHistoryItemSchema = z
  .object({
    role: z.enum(['user', 'assistant']),
    text: z.string().min(1).max(2000),
  })
  .strict();

export const aiChatBodySchema = z
  .object({
    question: optionalTrimmedString(1200),
    message: optionalTrimmedString(1200),
    language: LANGUAGE_ENUM.optional(),
    plantsContext: z.array(ragPlantItemSchema).max(100).optional(),
    tasksContext: z.array(ragTaskItemSchema).max(200).optional(),
    healthHistory: z.array(ragHealthItemSchema).max(100).optional(),
    plantScans: z.array(ragScanItemSchema).max(100).optional(),
    history: z.array(chatHistoryItemSchema).max(20).optional(),
  })
  .strict()
  .refine(
    (b) => {
      const q = (b.question ?? b.message ?? '').trim();
      return q.length > 0;
    },
    { message: 'Please enter a question for the Plant Helper.' },
  );

// ---------------------------------------------------------------------------
// POST /api/security/revoke-sessions
// ---------------------------------------------------------------------------
export const revokeSessionsBodySchema = z.object({}).strict();

// ---------------------------------------------------------------------------
// GET /api/storage/signed-url & POST /api/storage/signed-urls
// ---------------------------------------------------------------------------
export const storageSignedUrlQuerySchema = z
  .object({
    path: storagePathItemSchema,
  })
  .strict();

export const storageSignedUrlsBatchBodySchema = z
  .object({
    paths: z.array(storagePathItemSchema).min(1).max(100),
  })
  .strict();

// ---------------------------------------------------------------------------
// Public Sign-Up, Demo OTP Auth & Legacy Invite Schema
// ---------------------------------------------------------------------------
export const betaSignupBodySchema = z
  .object({
    email: z.string().trim().email('Please enter a valid email address.').max(254),
    password: z.string().min(8, 'Password must be at least 8 characters.').max(128),
    displayName: z.string().trim().min(1, 'Please enter your name.').max(100),
    inviteCode: z.string().trim().max(64).optional(),
  })
  .strict();

export const demoOtpRequestBodySchema = z
  .object({
    email: z.string().trim().email('Please enter a valid email address.').max(254),
    displayName: z.string().trim().max(100).optional(),
  })
  .strict();

export const demoOtpVerifyBodySchema = z
  .object({
    challengeId: z.string().trim().min(10).max(120),
    email: z.string().trim().email('Please enter a valid email address.').max(254),
    otp: z
      .string()
      .trim()
      .regex(/^\d{6}$/, 'Enter the 6-digit demo OTP code.'),
    displayName: z.string().trim().max(100).optional(),
  })
  .strict();

export const demoSessionBodySchema = z
  .object({
    mode: z.enum(['login', 'signup']).optional().default('login'),
    identifier: z.string().trim().max(254).optional(),
    email: z.string().trim().max(254).optional(),
    displayName: z.string().trim().max(100).optional(),
  })
  .strict();

export const redeemInviteBodySchema = z
  .object({
    inviteCode: z.string().trim().min(4).max(64),
  })
  .strict();

// ---------------------------------------------------------------------------
// POST /api/account/delete
// ---------------------------------------------------------------------------
export const deleteAccountBodySchema = z
  .object({
    confirmation: z.literal('DELETE', {
      error: 'Type "DELETE" exactly to confirm permanent account deletion.',
    }),
  })
  .strict();

// ---------------------------------------------------------------------------
// GET /api/location/reverse
// ---------------------------------------------------------------------------
export const locationReverseQuerySchema = z
  .object({
    lat: z.coerce.number().finite().min(-90).max(90),
    lon: z.coerce.number().finite().min(-180).max(180),
  })
  .strict();

// ---------------------------------------------------------------------------
// GET /api/weather
// ---------------------------------------------------------------------------
export const weatherQuerySchema = z
  .object({
    lat: z.coerce.number().finite().min(-90).max(90).optional(),
    lon: z.coerce.number().finite().min(-180).max(180).optional(),
    city: z.string().trim().max(120).optional(),
    timezone: z.string().trim().max(80).optional(),
    refresh: z.enum(['0', '1', 'true', 'false']).optional(),
  })
  .strict()
  .refine(
    (q) => {
      const hasLat = q.lat !== undefined;
      const hasLon = q.lon !== undefined;
      if (hasLat || hasLon) {
        return hasLat && hasLon;
      }
      return Boolean(q.city && q.city.length >= 2);
    },
    { message: 'Provide valid lat and lon coordinates or a city name (at least 2 characters).' },
  );

// ---------------------------------------------------------------------------
// POST /api/planner/replan
// ---------------------------------------------------------------------------
const timeBlockSchema = z
  .object({
    id: z.string().min(1).max(80),
    slotType: z.enum(['free', 'busy', 'preferred_care', 'break']),
    startTime: timeHHMMString,
    endTime: timeHHMMString,
    label: z.string().max(120),
  })
  .strict();

const dayRoutineSchema = z
  .object({
    wakeUpTime: timeHHMMString,
    sleepTime: timeHHMMString,
    workStartTime: timeHHMMString,
    workEndTime: timeHHMMString,
    lunchStartTime: timeHHMMString,
    lunchEndTime: timeHHMMString,
    preferredCareStart: timeHHMMString,
    preferredCareEnd: timeHHMMString,
    freePeriods: z.array(timeBlockSchema).max(20).default([]),
    busyPeriods: z.array(timeBlockSchema).max(20).default([]),
  })
  .strict();

const userScheduleSchema = z
  .object({
    ownerId: optionalTrimmedString(120),
    timezone: z.string().min(1).max(80),
    reminderMethod: z.enum(['in_app', 'email']).default('in_app'),
    weekday: dayRoutineSchema,
    weekend: dayRoutineSchema,
    weeklyCustom: z.record(z.string().max(10), dayRoutineSchema).optional(),
    commuteMinutes: z.number().int().min(0).max(360).optional(),
    quietHoursEnabled: z.boolean().optional(),
    quietHoursStart: optionalTimeHHMMString,
    quietHoursEnd: optionalTimeHHMMString,
    unavailableDays: z.array(z.number().int().min(0).max(6)).max(7).default([]),
    lastReplannedAt: optionalTrimmedString(60),
    updatedAt: boundedTimestampSchema,
  })
  .strict();

const plannerPlantSchema = z
  .object({
    id: z.string().min(1).max(120),
    ownerId: optionalTrimmedString(120),
    commonName: z.string().min(1).max(140),
    localizedCommonName: optionalTrimmedString(140),
    scientificName: z.string().max(160).default(''),
    family: optionalTrimmedString(100),
    photoDataUrl: optionalTrimmedString(2048),
    imageAuthor: optionalTrimmedString(160),
    imageLicense: optionalTrimmedString(120),
    imageAttribution: optionalTrimmedString(240),
    imageAttributionUrl: optionalTrimmedString(500),
    imageSource: optionalTrimmedString(60),
    confirmedLocation: z.string().max(120).default(''),
    indoorOutdoor: INDOOR_OUTDOOR_ENUM.default('indoor'),
    growthStage: GROWTH_STAGE_ENUM.default('mature'),
    lastWateredDate: optionalDateYYYYMMDDString,
    lastWateredAt: optionalTrimmedString(60),
    lastFertilizedDate: optionalDateYYYYMMDDString,
    lastPrunedDate: optionalDateYYYYMMDDString,
    lastMistedDate: optionalDateYYYYMMDDString,
    lastRepottedDate: optionalDateYYYYMMDDString,
    lastPestCheckDate: optionalDateYYYYMMDDString,
    plantCategory: optionalTrimmedString(80),
    notes: optionalTrimmedString(1000),
    createdAt: boundedTimestampSchema,
    updatedAt: boundedTimestampSchema,
  })
  .strict();

const researchSourceSchema = z
  .object({
    title: z.string().max(200),
    url: z.string().max(500),
    publisher: z.string().max(120),
    retrievedAt: z.string().max(60),
    extractedSummary: z.string().max(500),
    confidence: z.enum(['high', 'medium', 'low']),
    category: z.enum([
      'botanical_database',
      'university_extension',
      'botanical_garden',
      'government_agri',
      'horticulture_publication',
    ]),
  })
  .strict();

const plannerCareProfileSchema = z
  .object({
    ownerId: optionalTrimmedString(120),
    plantId: z.string().min(1).max(120),
    wateringIntervalDays: z.number().int().min(1).max(90),
    wateringAmount: optionalTrimmedString(300),
    wateringSummary: optionalTrimmedString(400),
    wateringWeatherHints: optionalTrimmedString(400),
    preferredWateringTime: optionalTrimmedString(20),
    soilMoisturePreference: optionalTrimmedString(160),
    sunlight: z.string().max(180).default('Medium indirect light'),
    sunlightPlacementAdvice: optionalTrimmedString(320),
    fertilizingIntervalDays: z.number().int().min(1).max(365).default(30),
    fertilizerType: optionalTrimmedString(200),
    fertilizerScheduleNote: optionalTrimmedString(300),
    fertilizerPauseNote: optionalTrimmedString(300),
    pruningIntervalDays: z.number().int().min(1).max(365).default(60),
    pruningGuidance: optionalTrimmedString(400),
    mistingIntervalDays: z.number().int().min(1).max(90).optional(),
    repottingMonths: z.number().int().min(1).max(60).optional(),
    pestInspectionDays: z.number().int().min(1).max(90).default(14),
    humidity: optionalTrimmedString(80),
    temperatureRange: optionalTrimmedString(80),
    potSize: optionalTrimmedString(80),
    soilType: optionalTrimmedString(240),
    drainage: optionalTrimmedString(120),
    seasonalAdjustment: optionalTrimmedString(300),
    botanicalTheoryNote: optionalTrimmedString(500),
    beginnerTips: z.array(z.string().max(260)).max(6).optional(),
    careGuideSourceBadge: optionalTrimmedString(120),
    toxicityWarnings: z.array(z.string().max(260)).max(8).optional(),
    researchDefaults: z.record(z.string().max(80), z.union([z.string().max(300), z.number()])).optional(),
    aiRecommendations: z.record(z.string().max(80), z.union([z.string().max(300), z.number()])).optional(),
    userOverrides: z.record(z.string().max(80), z.union([z.string().max(300), z.number()])).optional(),
    researchSources: z.array(researchSourceSchema).max(10).optional(),
    sourceConflicts: z.array(z.string().max(300)).max(10).optional(),
    lastResearchedAt: optionalTrimmedString(60),
    updatedAt: boundedTimestampSchema,
  })
  .strict();

const plannerTaskSchema = z
  .object({
    id: z.string().min(1).max(140),
    ownerId: optionalTrimmedString(120),
    plantId: z.string().min(1).max(120),
    plantName: z.string().min(1).max(140),
    plantPhoto: optionalTrimmedString(2048),
    taskType: TASK_TYPE_ENUM,
    scheduledDate: dateYYYYMMDDString,
    recommendedTime: timeHHMMString,
    safeWindowStart: optionalTimeHHMMString,
    safeWindowEnd: optionalTimeHHMMString,
    estimatedMinutes: z.number().int().min(1).max(240).default(5),
    instructions: z.string().max(600).default(''),
    priority: TASK_PRIORITY_ENUM.default('medium'),
    status: TASK_STATUS_ENUM,
    rescheduleReason: optionalTrimmedString(300),
    needsExternalHelp: z.boolean().default(false),
    roomLocation: optionalTrimmedString(120),
    sessionGroup: optionalTrimmedString(80),
    weatherAdjusted: z.boolean().optional(),
    adjustmentReason: optionalTrimmedString(300),
    weatherAction: z.enum(['none', 'skipped', 'delayed', 'advanced', 'extended']).optional(),
    originalScheduledDate: optionalDateYYYYMMDDString,
    originalRecommendedTime: optionalTimeHHMMString,
    weatherReasonEn: optionalTrimmedString(300),
    weatherReasonHi: optionalTrimmedString(300),
    weatherOverrideKept: z.boolean().optional(),
    lastWateredAt: optionalTrimmedString(60),
    snoozeLabel: optionalTrimmedString(80),
    isEstimated: z.boolean().optional(),
    estimatedReason: optionalTrimmedString(200),
    completedAt: optionalTrimmedString(60),
    createdAt: boundedTimestampSchema,
    updatedAt: boundedTimestampSchema,
  })
  .strict();

const plannerHealthSchema = z
  .object({
    id: z.string().min(1).max(120),
    ownerId: optionalTrimmedString(120),
    plantId: z.string().min(1).max(120),
    eventDate: optionalDateYYYYMMDDString.default(''),
    issueType: HEALTH_ISSUE_ENUM,
    severity: SEVERITY_ENUM,
    description: z.string().max(800),
    photoDataUrl: optionalTrimmedString(2048),
    resolved: z.boolean().default(false),
    createdAt: boundedTimestampSchema,
    updatedAt: boundedTimestampSchema,
  })
  .strict();

const dailyWeatherSchema = z
  .object({
    date: dateYYYYMMDDString,
    tempMaxC: z.number().finite().min(-60).max(70),
    tempMinC: z.number().finite().min(-60).max(70),
    humidityAvg: z.number().finite().min(0).max(100),
    precipitationMm: z.number().finite().min(0).max(1000),
    precipitationChance: z.number().finite().min(0).max(100),
    uvIndexMax: z.number().finite().min(0).max(20),
    weatherCode: z.number().int().min(0).max(200),
    conditionLabel: z.string().max(120),
  })
  .strict();

export const plannerReplanBodySchema = z
  .object({
    schedule: userScheduleSchema,
    plants: z.array(plannerPlantSchema).max(100).optional(),
    careProfiles: z.record(z.string().max(120), plannerCareProfileSchema).optional(),
    existingTasks: z.array(plannerTaskSchema).max(300).optional(),
    healthHistory: z.array(plannerHealthSchema).max(100).optional(),
    weatherDaily: z.array(dailyWeatherSchema).max(21).optional(),
    city: optionalTrimmedString(120),
    latitude: z.number().finite().min(-90).max(90).optional(),
    longitude: z.number().finite().min(-180).max(180).optional(),
    horizonDays: z.number().int().min(1).max(28).optional(),
    maxTasksPerDay: z.number().int().min(1).max(20).optional(),
  })
  .strict();

// ---------------------------------------------------------------------------
// Mobile-First Notifications & Web Push (/api/notifications/*)
// ---------------------------------------------------------------------------
const pushSubscriptionKeysSchema = z
  .object({
    p256dh: z.string().trim().min(20).max(256),
    auth: z.string().trim().min(12).max(128),
  })
  .strict();

export const notificationSubscribeBodySchema = z
  .object({
    subscription: z
      .object({
        endpoint: z.string().trim().url().max(2048),
        expirationTime: z.number().nullable().optional(),
        keys: pushSubscriptionKeysSchema,
      })
      .strict(),
    platform: z.enum(['android', 'ios', 'desktop']).optional(),
    isStandalone: z.boolean().optional(),
    timezone: optionalTrimmedString(80),
    language: LANGUAGE_ENUM.optional(),
    quietHoursEnabled: z.boolean().optional(),
    quietHoursStart: optionalTimeHHMMString,
    quietHoursEnd: optionalTimeHHMMString,
    vacationMode: z.boolean().optional(),
    caretakerConfigured: z.boolean().optional(),
  })
  .strict();

export const notificationUnsubscribeBodySchema = z
  .object({
    endpoint: z.string().trim().url().max(2048).optional(),
  })
  .strict();

const notificationReminderItemSchema = z
  .object({
    taskId: z.string().trim().min(1).max(140),
    plantId: z.string().trim().min(1).max(120),
    plantName: z.string().trim().min(1).max(140),
    taskType: TASK_TYPE_ENUM,
    scheduledDate: dateYYYYMMDDString,
    recommendedTime: timeHHMMString,
    instructions: z.string().max(400).default(''),
    reminderKind: z.enum(['care', 'holiday_caretaker']).optional(),
  })
  .strict();

export const notificationSyncScheduleBodySchema = z
  .object({
    reminders: z.array(notificationReminderItemSchema).max(60),
    timezone: optionalTrimmedString(80),
    language: LANGUAGE_ENUM.optional(),
    quietHoursEnabled: z.boolean().optional(),
    quietHoursStart: optionalTimeHHMMString,
    quietHoursEnd: optionalTimeHHMMString,
    vacationMode: z.boolean().optional(),
    caretakerConfigured: z.boolean().optional(),
  })
  .strict();

export const notificationTestBodySchema = z
  .object({
    language: LANGUAGE_ENUM.optional(),
  })
  .strict();

// ---------------------------------------------------------------------------
// Uniform Validation Helper
// ---------------------------------------------------------------------------
export function validateRequestInput<T extends z.ZodTypeAny>(
  schema: T,
  input: unknown,
  res: Response,
  errorCode = 'VALIDATION_ERROR',
): z.infer<T> | null {
  const result = schema.safeParse(input);
  if (result.success) {
    return result.data;
  }
  const firstIssue = result.error.issues[0];
  const pathPrefix =
    firstIssue && firstIssue.path.length > 0 ? `${firstIssue.path.join('.')}: ` : '';
  const message = firstIssue
    ? `${pathPrefix}${firstIssue.message}`
    : 'Invalid request payload.';

  res.status(400).type('application/json').json({
    ok: false,
    error: {
      code: errorCode,
      message,
    },
  });
  return null;
}
