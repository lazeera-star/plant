import 'dotenv/config';
import express, { type NextFunction, type Request, type Response } from 'express';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  markUserBetaAuthorized,
  requireAuth,
  revokeBearerToken,
  revokeSessionsForUid,
  type AuthenticatedRequest,
} from './server/auth.ts';
import {
  askPlantAssistant,
  explainSimplyWithGemini,
  researchPlantWithGemini,
} from './server/gemini.ts';
import { generatePlantCareGuideWithGemini } from './server/careGuide.ts';
import { isSearchGroundingInCooldown } from './server/geminiConfig.ts';
import { classifyGeminiError, GeminiServiceError } from './server/geminiErrors.ts';
import {
  buildSafeDefaultIdentification,
  diagnosePlantWithVision,
  identifyPlantWithVision,
  verifyIdentificationCandidateWithSearch,
  VisionServiceError,
  type VisionImageInput,
} from './server/vision.ts';
import {
  getNightlyCronStatus,
  getUserLatestReplannedResult,
  registerUserPlanningSnapshot,
  startNightlyPlannerCron,
  stopNightlyPlannerCron,
} from './server/nightlyCron.ts';
import { searchProvider } from './server/searchProvider.ts';
import { matchPlantCatalogEntry } from './server/supabaseCache.ts';
import { resolvePlantImageServer } from './server/plantImages.ts';
import { fetchSafeAllowlistedImage, ImageProxyError } from './server/imageProxy.ts';
import { geminiDailyQuotaMiddleware } from './server/geminiQuota.ts';
import { indexUserPlantChunks, retrievePlantRagContext } from './server/plantRag.ts';
import { fetchOpenMeteoForecast, WeatherFetchError } from './server/weather.ts';
import { formatLocalDate, scheduleGardenHorizon } from './src/lib/scheduler.ts';
import {
  AccountPrivacyError,
  createUserSignedPhotoUrl,
  createUserSignedPhotoUrlsBatch,
  deleteAuthenticatedUserAccount,
  exportAuthenticatedUserData,
} from './server/accountPrivacy.ts';
import {
  authorizeOAuthUserWithInvite,
  BetaInviteError,
  cancelUnauthorizedOAuthSignup,
  checkUserBetaAuthorization,
  redeemBetaInviteCode,
  signUpWithBetaInvite,
} from './server/invites.ts';
import {
  createInstantDemoSession,
  DemoOtpError,
  isDemoOtpEnabled,
  requestDemoOtpChallenge,
  verifyDemoOtpChallenge,
} from './server/demoOtp.ts';
import {
  aiCareGuideBodySchema,
  aiChatBodySchema,
  aiDiagnoseBodySchema,
  aiExplainBodySchema,
  aiIdentifyBodySchema,
  aiResearchBodySchema,
  betaSignupBodySchema,
  catalogSearchBodySchema,
  deleteAccountBodySchema,
  demoOtpRequestBodySchema,
  demoOtpVerifyBodySchema,
  demoSessionBodySchema,
  emptyQuerySchema,
  locationReverseQuerySchema,
  notificationSubscribeBodySchema,
  notificationSyncScheduleBodySchema,
  notificationTestBodySchema,
  notificationUnsubscribeBodySchema,
  plannerReplanBodySchema,
  plantImageQuerySchema,
  ragIndexBodySchema,
  redeemInviteBodySchema,
  revokeSessionsBodySchema,
  storageSignedUrlQuerySchema,
  storageSignedUrlsBatchBodySchema,
  validateRequestInput,
  weatherQuerySchema,
} from './server/apiSchemas.ts';
import {
  getPublicVapidStatus,
  isValidPushEndpointUrl,
  removeUserPushSubscription,
  saveUserPushSubscription,
  sendTestPushToUser,
  startNotificationDispatchCron,
  stopNotificationDispatchCron,
  syncUserPushSchedule,
} from './server/webPush.ts';
import {
  createIpBackstopRateLimiter,
  createRateLimiter,
  isValidImageUpload,
  originCheckMiddleware,
  sanitizeText,
  securityHeadersMiddleware,
  stripBase64DataUrlHeader,
} from './server/security.ts';

const PORT = Number(process.env.PORT) || 3000;

function sendJsonOk<T>(res: Response, data: T, status = 200): void {
  res.status(status).type('application/json').json({
    ok: true,
    data,
  });
}

function sendJsonError(
  res: Response,
  status: number,
  code: string,
  message: string,
  extra?: { retryable?: boolean; retryAfterSeconds?: number },
): void {
  if (extra?.retryAfterSeconds && extra.retryAfterSeconds > 0) {
    res.setHeader('Retry-After', String(extra.retryAfterSeconds));
  }
  res.status(status).type('application/json').json({
    ok: false,
    error: {
      code,
      message,
      ...(extra?.retryable !== undefined ? { retryable: extra.retryable } : {}),
      ...(extra?.retryAfterSeconds ? { retryAfterSeconds: extra.retryAfterSeconds } : {}),
    },
  });
}

function sendGeminiError(res: Response, err: unknown): void {
  const classified = classifyGeminiError(err);
  const retryAfterSeconds = classified.retryAfterMs
    ? Math.max(1, Math.ceil(classified.retryAfterMs / 1000))
    : undefined;
  sendJsonError(res, classified.statusCode, classified.code, classified.message, {
    retryable: classified.retryable,
    retryAfterSeconds,
  });
}

export function createApp() {
  const app = express();
  app.set('trust proxy', 1);
  app.disable('x-powered-by');
  app.use(securityHeadersMiddleware);

  // Scoped JSON body size limits: 100kb default everywhere; 8mb ONLY on image-upload routes
  const defaultJsonParser = express.json({ limit: '100kb' });
  const imageJsonParser = express.json({ limit: '8mb' });
  const IMAGE_UPLOAD_ROUTES = new Set(['/api/ai/identify', '/api/ai/diagnose']);
  app.use((req: Request, res: Response, next: NextFunction) => {
    if (IMAGE_UPLOAD_ROUTES.has(req.path)) {
      imageJsonParser(req, res, next);
      return;
    }
    defaultJsonParser(req, res, next);
  });

  // Explicit Origin check against APP_URL on state-changing API requests
  app.use('/api', originCheckMiddleware);

  const apiIpRateLimit = createIpBackstopRateLimiter('api', 120, 60_000);
  const signupIpRateLimit = createIpBackstopRateLimiter('beta-signup', 10, 15 * 60_000);
  const demoOtpIpRateLimit = createIpBackstopRateLimiter('demo-otp', 60, 15 * 60_000);
  const aiRateLimit = createRateLimiter('ai', 20, 60_000);
  const aiIpBackstop = createIpBackstopRateLimiter('ai', 30, 60_000);
  const securityRateLimit = createRateLimiter('security', 15, 60_000);
  const geminiGuards = [aiIpBackstop, requireAuth, aiRateLimit, geminiDailyQuotaMiddleware] as const;

  // Global per-IP rate limit across all /api/* routes except /api/health
  app.use('/api', (req: Request, res: Response, next: NextFunction) => {
    if (req.path === '/health') {
      next();
      return;
    }
    apiIpRateLimit(req, res, next);
  });

  function extractValidatedImages(body: {
    images?: Array<{ base64: string; mimeType?: string }>;
    imageBase64?: string;
    mimeType?: string;
  }): VisionImageInput[] | null {
    const rawList =
      Array.isArray(body.images) && body.images.length > 0
        ? body.images.slice(0, 2)
        : body.imageBase64
        ? [{ base64: body.imageBase64, mimeType: body.mimeType }]
        : [];
    if (rawList.length === 0) return null;
    const valid: VisionImageInput[] = [];
    for (const item of rawList) {
      const rawBase64 = typeof item.base64 === 'string' ? item.base64 : '';
      const headerMimeMatch = /^data:(image\/[a-zA-Z0-9+.-]+);base64,/i.exec(rawBase64);
      const normalizedMime = (
        typeof item.mimeType === 'string' && item.mimeType.trim()
          ? item.mimeType.trim().toLowerCase()
          : headerMimeMatch?.[1]?.toLowerCase() || 'image/jpeg'
      ).replace('image/jpg', 'image/jpeg');
      const cleanedBase64 = stripBase64DataUrlHeader(rawBase64);
      if (!isValidImageUpload(normalizedMime, cleanedBase64)) return null;
      valid.push({
        mimeType: normalizedMime as VisionImageInput['mimeType'],
        base64: cleanedBase64,
      });
    }
    return valid;
  }

  app.get('/api/health', (req, res) => {
    try {
      const validQuery = validateRequestInput(emptyQuerySchema, req.query, res, 'INVALID_QUERY');
      if (!validQuery) return;
      res.status(200).type('application/json').json({
        ok: true,
        data: { status: 'ok', service: 'PLANTIFY' },
        status: 'ok',
        service: 'PLANTIFY',
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Health check failed.';
      sendJsonError(res, 500, 'INTERNAL_ERROR', msg);
    }
  });

  // ---------------------------------------------------------------------------
  // Public Auth Config, Demo OTP Verification & Public Registration
  // ---------------------------------------------------------------------------
  app.get('/api/auth/config', (req: Request, res: Response) => {
    const validQuery = validateRequestInput(emptyQuerySchema, req.query, res, 'INVALID_QUERY');
    if (!validQuery) return;
    const supabaseUrl = (process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || '').trim();
    const supabaseAnonKey = (
      process.env.SUPABASE_ANON_KEY ||
      process.env.VITE_SUPABASE_ANON_KEY ||
      ''
    ).trim();
    const supabaseConfigured = Boolean(
      supabaseUrl && supabaseAnonKey && /^https?:\/\//i.test(supabaseUrl),
    );
    const demoOtpEnabled = isDemoOtpEnabled();
    res.setHeader('Cache-Control', 'no-store');
    sendJsonOk(res, {
      demoOtpEnabled,
      supabaseConfigured,
      emailOtpSupported: supabaseConfigured,
      googleOAuthSupported: supabaseConfigured,
    });
  });

  app.post('/api/auth/demo-otp/request', demoOtpIpRateLimit, (req: Request, res: Response) => {
    try {
      const body = validateRequestInput(demoOtpRequestBodySchema, req.body, res, 'VALIDATION_ERROR');
      if (!body) return;

      const challenge = requestDemoOtpChallenge({
        email: body.email,
        displayName: body.displayName,
      });
      res.setHeader('Cache-Control', 'no-store');
      sendJsonOk(res, challenge, 200);
    } catch (err) {
      if (err instanceof DemoOtpError) {
        sendJsonError(res, err.statusCode, err.code, err.message);
        return;
      }
      sendJsonError(res, 500, 'DEMO_OTP_ERROR', 'Unable to generate a demo OTP right now.');
    }
  });

  app.post('/api/auth/demo-otp/verify', demoOtpIpRateLimit, (req: Request, res: Response) => {
    try {
      const body = validateRequestInput(demoOtpVerifyBodySchema, req.body, res, 'VALIDATION_ERROR');
      if (!body) return;

      const verified = verifyDemoOtpChallenge({
        challengeId: body.challengeId,
        email: body.email,
        otp: body.otp,
        displayName: body.displayName,
      });
      res.setHeader('Cache-Control', 'no-store');
      sendJsonOk(res, verified, 200);
    } catch (err) {
      if (err instanceof DemoOtpError) {
        res.setHeader('Cache-Control', 'no-store');
        res.status(err.statusCode).type('application/json').json({
          ok: false,
          error: {
            code: err.code,
            message: err.message,
            ...(err.remainingAttempts !== undefined
              ? { remainingAttempts: err.remainingAttempts }
              : {}),
          },
        });
        return;
      }
      sendJsonError(res, 500, 'DEMO_OTP_VERIFY_ERROR', 'Unable to verify demo OTP right now.');
    }
  });

  app.post('/api/auth/demo/session', demoOtpIpRateLimit, (req: Request, res: Response) => {
    try {
      const body = validateRequestInput(demoSessionBodySchema, req.body, res, 'VALIDATION_ERROR');
      if (!body) return;

      const session = createInstantDemoSession({
        mode: body.mode,
        identifier: body.identifier,
        email: body.email,
        displayName: body.displayName,
      });
      res.setHeader('Cache-Control', 'no-store');
      sendJsonOk(res, session, 200);
    } catch (err) {
      if (err instanceof DemoOtpError) {
        res.setHeader('Cache-Control', 'no-store');
        sendJsonError(res, err.statusCode, err.code, err.message);
        return;
      }
      sendJsonError(res, 500, 'DEMO_SESSION_ERROR', 'Unable to start a demo session right now.');
    }
  });

  app.post('/api/auth/demo-otp/logout', requireAuth, securityRateLimit, (req: AuthenticatedRequest, res: Response) => {
    const uid = req.authUser!.uid;
    const header = req.headers.authorization || '';
    const token = header.startsWith('Bearer ') ? header.slice('Bearer '.length).trim() : '';
    if (token) {
      revokeBearerToken(token);
    }
    const revokedBefore = revokeSessionsForUid(uid);
    res.setHeader('Cache-Control', 'no-store');
    sendJsonOk(res, { signedOut: true, revokedBefore });
  });

  app.post('/api/auth/signup', signupIpRateLimit, async (req: Request, res: Response) => {
    try {
      const body = validateRequestInput(betaSignupBodySchema, req.body, res, 'VALIDATION_ERROR');
      if (!body) return;

      const result = await signUpWithBetaInvite({
        email: body.email,
        password: body.password,
        displayName: body.displayName,
        inviteCode: body.inviteCode,
      });
      res.setHeader('Cache-Control', 'no-store');
      sendJsonOk(res, result, 201);
    } catch (err) {
      if (err instanceof BetaInviteError) {
        sendJsonError(res, err.statusCode, err.code, err.message);
        return;
      }
      sendJsonError(res, 500, 'SIGNUP_FAILED', 'Unable to complete sign-up right now.');
    }
  });

  app.post(
    '/api/invites/redeem',
    requireAuth,
    securityRateLimit,
    async (req: AuthenticatedRequest, res: Response) => {
      try {
        const body = validateRequestInput(redeemInviteBodySchema, req.body, res, 'VALIDATION_ERROR');
        if (!body) return;

        const result = await redeemBetaInviteCode({
          inviteCode: body.inviteCode,
          authHeader: req.headers.authorization,
        });
        res.setHeader('Cache-Control', 'no-store');
        sendJsonOk(res, result);
      } catch (err) {
        if (err instanceof BetaInviteError) {
          sendJsonError(res, err.statusCode, err.code, err.message);
          return;
        }
        sendJsonError(res, 500, 'INVITE_REDEEM_FAILED', 'Unable to redeem invite code right now.');
      }
    },
  );

  app.get(
    '/api/auth/beta-status',
    requireAuth,
    securityRateLimit,
    async (req: AuthenticatedRequest, res: Response) => {
      try {
        const validQuery = validateRequestInput(emptyQuerySchema, req.query, res, 'INVALID_QUERY');
        if (!validQuery) return;

        const authUser = req.authUser!;
        const status = await checkUserBetaAuthorization({
          userId: authUser.uid,
          authHeader: req.headers.authorization,
          userMetaInviteCode: authUser.inviteCode,
          isOAuthUser: authUser.isOAuthUser,
        });
        if (status.authorized) {
          markUserBetaAuthorized(authUser.uid);
        }
        res.setHeader('Cache-Control', 'no-store');
        sendJsonOk(res, {
          authorized: status.authorized,
          reason: status.reason,
          isOAuthUser: Boolean(authUser.isOAuthUser),
          emailVerified: authUser.emailVerified,
        });
      } catch (err) {
        if (err instanceof BetaInviteError) {
          sendJsonError(res, err.statusCode, err.code, err.message, {
            retryable: err.statusCode >= 500,
          });
          return;
        }
        sendJsonError(res, 503, 'BETA_CHECK_UNAVAILABLE', 'Unable to verify closed-beta access right now.', {
          retryable: true,
        });
      }
    },
  );

  app.post(
    '/api/auth/beta-authorize',
    requireAuth,
    securityRateLimit,
    async (req: AuthenticatedRequest, res: Response) => {
      try {
        const body = validateRequestInput(redeemInviteBodySchema, req.body, res, 'VALIDATION_ERROR');
        if (!body) return;

        const authUser = req.authUser!;
        const result = await authorizeOAuthUserWithInvite({
          userId: authUser.uid,
          authHeader: req.headers.authorization,
          inviteCode: body.inviteCode,
          displayName: authUser.displayName,
        });
        markUserBetaAuthorized(authUser.uid);
        res.setHeader('Cache-Control', 'no-store');
        sendJsonOk(res, result);
      } catch (err) {
        if (err instanceof BetaInviteError) {
          sendJsonError(res, err.statusCode, err.code, err.message);
          return;
        }
        sendJsonError(res, 500, 'INVITE_REDEEM_FAILED', 'Unable to activate your invite code right now.');
      }
    },
  );

  app.post(
    '/api/auth/beta-cancel',
    requireAuth,
    securityRateLimit,
    async (req: AuthenticatedRequest, res: Response) => {
      try {
        const authUser = req.authUser!;
        const result = await cancelUnauthorizedOAuthSignup({
          userId: authUser.uid,
          authHeader: req.headers.authorization,
        });
        revokeSessionsForUid(authUser.uid);
        res.setHeader('Cache-Control', 'no-store');
        sendJsonOk(res, { cancelled: true, deleted: result.deleted });
      } catch (err) {
        if (err instanceof BetaInviteError) {
          sendJsonError(res, err.statusCode, err.code, err.message);
          return;
        }
        sendJsonError(res, 500, 'BETA_CANCEL_FAILED', 'Unable to cancel pending sign-in right now.');
      }
    },
  );

  const imageRateLimit = createRateLimiter('plant-image', 90, 60_000);
  const imageIpBackstop = createIpBackstopRateLimiter('plant-image', 120, 60_000);

  // ---------------------------------------------------------------------------
  // Authenticated Plant Image Proxy & Lookup (Allowlisted hosts only, no SSRF)
  // ---------------------------------------------------------------------------
  app.get(
    '/api/plants/image',
    imageIpBackstop,
    requireAuth,
    imageRateLimit,
    async (req: AuthenticatedRequest, res: Response) => {
      try {
        const query = validateRequestInput(plantImageQuerySchema, req.query, res, 'INVALID_QUERY');
        if (!query) return;

        if (query.url) {
          const proxied = await fetchSafeAllowlistedImage(query.url);
          res.setHeader('Content-Type', proxied.contentType);
          res.setHeader('Content-Length', String(proxied.byteLength));
          res.setHeader('Content-Disposition', 'inline');
          res.setHeader('Cache-Control', 'private, max-age=86400');
          res.status(200).send(proxied.buffer);
          return;
        }

        const commonName = sanitizeText(query.commonName || '', 140);
        const scientificName = sanitizeText(query.scientificName || '', 160);
        const category = sanitizeText(query.category || '', 60);

        if (!commonName && !scientificName) {
          sendJsonError(
            res,
            400,
            'INVALID_QUERY',
            'Provide url, commonName, or scientificName to resolve a plant image.',
          );
          return;
        }

        const resolved = await resolvePlantImageServer({
          commonName,
          scientificName,
          category,
        });

        res.setHeader('Cache-Control', 'private, max-age=86400');
        sendJsonOk(res, resolved);
      } catch (err) {
        if (err instanceof ImageProxyError) {
          sendJsonError(res, err.statusCode, err.code, err.message);
          return;
        }
        const message = err instanceof Error ? err.message : 'Unable to resolve plant image.';
        sendJsonError(res, 502, 'IMAGE_LOOKUP_ERROR', message);
      }
    },
  );

  // ---------------------------------------------------------------------------
  // AI Plant Identification (Step 3a Vision + Shared Fallback Chain)
  // ---------------------------------------------------------------------------
  app.post('/api/ai/identify', ...geminiGuards, async (req: AuthenticatedRequest, res) => {
    try {
      const body = validateRequestInput(aiIdentifyBodySchema, req.body, res, 'VALIDATION_ERROR');
      if (!body) return;

      const images = extractValidatedImages(body);
      if (!images) {
        sendJsonError(
          res,
          400,
          'INVALID_IMAGE_UPLOAD',
          'Provide 1–2 valid JPEG, PNG, or WebP photos under 2.4MB each.',
        );
        return;
      }

      const lang: 'en' | 'hi' = body.language === 'hi' ? 'hi' : 'en';

      let visionResult;
      try {
        visionResult = await identifyPlantWithVision({
          images,
          language: lang,
          environmentHint: body.environmentHint,
        });
      } catch (visionErr) {
        const classified = classifyGeminiError(visionErr);
        console.warn('[API /api/ai/identify] Vision failed, applying safe default fallback:', classified.code, classified.message);
        const safeFallback = buildSafeDefaultIdentification({
          language: lang,
          upstreamError: { code: classified.code, message: classified.message },
        });
        sendJsonOk(res, safeFallback);
        return;
      }

      if (visionResult.identified && visionResult.confidence >= 0.65) {
        const primaryCommon =
          visionResult.commonName && visionResult.commonName !== 'Unknown plant'
            ? visionResult.commonName
            : '';
        const primarySci =
          visionResult.scientificName &&
          visionResult.scientificName !== 'Species undetermined' &&
          visionResult.scientificName !== 'Species to confirm'
            ? visionResult.scientificName
            : '';
        const aliasTerms = [
          visionResult.localizedCommonName,
          visionResult.plant_name,
          ...(visionResult.candidates?.slice(0, 2).map((c) => c.commonName) || []),
          ...(visionResult.candidates?.slice(0, 2).map((c) => c.localizedCommonName || '') || []),
        ].filter(Boolean) as string[];

        const catalogMatch =
          primaryCommon || primarySci || aliasTerms.length > 0
            ? await matchPlantCatalogEntry({
                commonName: primaryCommon,
                scientificName: primarySci,
                aliases: aliasTerms,
                authHeader: req.headers.authorization,
              })
            : null;

        if (catalogMatch) {
          const row = catalogMatch.row;
          if (
            (!visionResult.scientificName ||
              visionResult.scientificName === 'Species undetermined') &&
            row.scientific_name
          ) {
            visionResult.scientificName = row.scientific_name;
            visionResult.likelySpecies = row.scientific_name;
          }
          if (
            (!visionResult.commonName || visionResult.commonName === 'Unknown plant') &&
            row.common_name
          ) {
            visionResult.commonName = row.common_name;
            visionResult.plant_name = row.common_name;
          }
          if (!visionResult.family && row.family) {
            visionResult.family = row.family;
          }
          if (
            row.indoor_outdoor === 'indoor' ||
            row.indoor_outdoor === 'outdoor' ||
            row.indoor_outdoor === 'both'
          ) {
            visionResult.indoorOutdoorSuitability = row.indoor_outdoor;
          }
          if (row.water_frequency_days) {
            visionResult.careRequirements.wateringIntervalDays = row.water_frequency_days;
            visionResult.watering_frequency_days = row.water_frequency_days;
          }
          if (row.fertilizing_interval_days) {
            visionResult.careRequirements.fertilizingIntervalDays =
              row.fertilizing_interval_days;
          }
          if (row.pruning_interval_days) {
            visionResult.careRequirements.pruningIntervalDays = row.pruning_interval_days;
          }
          if (row.light_description) {
            visionResult.careRequirements.sunlight = row.light_description;
          }
          if (row.watering_guidance) {
            visionResult.careRequirements.watering = row.watering_guidance;
          }
          if (row.soil_type) {
            visionResult.careRequirements.soil = row.soil_type;
          }
          if (row.humidity) {
            visionResult.careRequirements.humidity = row.humidity;
          }
          if (row.temperature_range) {
            visionResult.careRequirements.temperature = row.temperature_range;
          }
          if (row.fertilizer_type) {
            visionResult.careRequirements.fertilizer = row.fertilizer_type;
          }
          if (
            row.pet_safe === false &&
            row.toxicity_to_pets &&
            !visionResult.warnings.includes(row.toxicity_to_pets)
          ) {
            visionResult.warnings = [row.toxicity_to_pets, ...visionResult.warnings].slice(0, 6);
          }
          if (
            row.source_url &&
            !(visionResult.researchSources || []).some((s) => s.url === row.source_url)
          ) {
            visionResult.researchSources = [
              ...(visionResult.researchSources || []),
              {
                title: `${row.common_name || primaryCommon || 'Plant'} Botanical Reference`,
                url: row.source_url,
                publisher: row.source_attribution || 'Plantify Botanical Catalog',
              },
            ].slice(0, 5);
          }
          visionResult.searchEnriched = Boolean(row.source_url);
          visionResult.searchProvider = catalogMatch.source;
          visionResult.dataSourceTier =
            catalogMatch.source === 'supabase_plant_catalog'
              ? 'supabase_cache'
              : row.source_url
              ? 'grounded_research'
              : 'general_knowledge';
          visionResult.sourceBadge =
            lang === 'hi' ? 'Plantify कैटलॉग से मिलान' : 'Matched in Plantify Catalog';
        }

        if (!body.skipCareEnrichment && (!catalogMatch || !isSearchGroundingInCooldown())) {
          const queryTerm =
            primarySci ||
            (visionResult.scientificName &&
            visionResult.scientificName !== 'Species undetermined' &&
            visionResult.scientificName !== 'Species to confirm'
              ? visionResult.scientificName
              : visionResult.commonName);
          if (queryTerm && queryTerm !== 'Unknown plant') {
            try {
              const enriched = await searchProvider.searchPlantWithFallback({
                rawQuery: queryTerm,
                language: lang,
                authHeader: req.headers.authorization,
                userId: req.authUser?.uid,
                environmentNote:
                  visionResult.backgroundHints?.observation || body.environmentHint,
                preferLiveSearch: true,
              });

              const item = enriched.item;
              const mergedSources = [...(visionResult.researchSources || [])];
              for (const src of enriched.sources || []) {
                if (src.url && !mergedSources.some((existing) => existing.url === src.url)) {
                  mergedSources.push(src);
                }
              }

              if (enriched.dataSourceTier === 'grounded_research' || !catalogMatch) {
                visionResult.searchEnriched =
                  enriched.dataSourceTier === 'grounded_research' ||
                  enriched.dataSourceTier === 'supabase_cache';
                visionResult.searchProvider = enriched.provider;
                visionResult.dataSourceTier = enriched.dataSourceTier;
                visionResult.sourceBadge = enriched.sourceBadge;
                visionResult.researchSources = mergedSources.slice(0, 5);
                visionResult.upstreamError = enriched.upstreamError;
              } else if (mergedSources.length > 0) {
                visionResult.researchSources = mergedSources.slice(0, 5);
              }

              if (!catalogMatch || enriched.dataSourceTier === 'grounded_research') {
                visionResult.careRequirements.wateringIntervalDays =
                  item.waterFrequencyDays || visionResult.careRequirements.wateringIntervalDays;
                visionResult.watering_frequency_days =
                  item.waterFrequencyDays || visionResult.watering_frequency_days;
                visionResult.careRequirements.fertilizingIntervalDays =
                  item.fertilizingIntervalDays ||
                  visionResult.careRequirements.fertilizingIntervalDays;
                visionResult.careRequirements.pruningIntervalDays =
                  item.pruningIntervalDays || visionResult.careRequirements.pruningIntervalDays;
                visionResult.careRequirements.pestInspectionDays =
                  item.pestInspectionDays || visionResult.careRequirements.pestInspectionDays;
                visionResult.careRequirements.sunlight =
                  item.lightDescription || visionResult.careRequirements.sunlight;
                visionResult.careRequirements.watering =
                  item.wateringGuidance || visionResult.careRequirements.watering;
                visionResult.careRequirements.soil =
                  item.soilType || visionResult.careRequirements.soil;
                visionResult.careRequirements.humidity =
                  item.humidity || visionResult.careRequirements.humidity;
                visionResult.careRequirements.temperature =
                  item.temperatureRange || visionResult.careRequirements.temperature;
                visionResult.careRequirements.fertilizer =
                  item.fertilizerType || visionResult.careRequirements.fertilizer;
                if (
                  !item.petSafe &&
                  item.toxicityToPets &&
                  !visionResult.warnings.includes(item.toxicityToPets)
                ) {
                  visionResult.warnings = [item.toxicityToPets, ...visionResult.warnings].slice(
                    0,
                    6,
                  );
                }
              }
            } catch (enrichErr) {
              console.info(
                '[API /api/ai/identify] Live search verification skipped:',
                enrichErr instanceof Error ? enrichErr.message : enrichErr,
              );
            }
          }
        }
      } else if (
        visionResult.isPlantDetected &&
        !visionResult.identified &&
        (visionResult.candidates?.length ?? 0) > 0 &&
        !body.skipCareEnrichment &&
        !isSearchGroundingInCooldown()
      ) {
        const topCandidate = visionResult.candidates[0];
        if (topCandidate && (topCandidate.scientificName || topCandidate.commonName)) {
          try {
            const candidateVerify = await verifyIdentificationCandidateWithSearch({
              commonName: topCandidate.commonName,
              scientificName: topCandidate.scientificName,
              characteristics: visionResult.characteristics,
              language: lang,
            });
            if (candidateVerify.sources.length > 0) {
              visionResult.researchSources = candidateVerify.sources;
              visionResult.searchProvider = candidateVerify.searchProvider;
              visionResult.dataSourceTier = 'grounded_research';
              visionResult.sourceBadge =
                lang === 'hi' ? 'Google सर्च द्वारा सत्यापित' : 'Verified via Google Search';
              if (candidateVerify.verifiedSummary) {
                visionResult.explanation = sanitizeText(
                  `${visionResult.explanation} ${candidateVerify.verifiedSummary}`,
                  700,
                );
              }
            }
          } catch (candidateErr) {
            console.info(
              '[API /api/ai/identify] Candidate search verification skipped:',
              candidateErr instanceof Error ? candidateErr.message : candidateErr,
            );
          }
        }
      }

      sendJsonOk(res, visionResult);
    } catch (err) {
      sendGeminiError(res, err);
    }
  });

  // ---------------------------------------------------------------------------
  // AI Leaf & Soil Disease / Deficiency Diagnosis
  // ---------------------------------------------------------------------------
  app.post('/api/ai/diagnose', ...geminiGuards, async (req: AuthenticatedRequest, res) => {
    try {
      const body = validateRequestInput(aiDiagnoseBodySchema, req.body, res, 'VALIDATION_ERROR');
      if (!body) return;

      const images = extractValidatedImages(body);
      if (!images) {
        sendJsonError(
          res,
          400,
          'INVALID_IMAGE_UPLOAD',
          'Provide 1–2 valid JPEG, PNG, or WebP photos under 2.4MB each.',
        );
        return;
      }
      const lang: 'en' | 'hi' = body.language === 'hi' ? 'hi' : 'en';
      const result = await diagnosePlantWithVision({
        images,
        language: lang,
        plantContext: body.plantContext,
      });
      sendJsonOk(res, result);
    } catch (err) {
      if (err instanceof VisionServiceError) {
        sendJsonError(res, err.statusCode, err.code, err.message);
        return;
      }
      sendGeminiError(res, err);
    }
  });

  // ---------------------------------------------------------------------------
  // Live Web Plant Research Engine (Split 3b Search -> 3c JSON Structuring)
  // ---------------------------------------------------------------------------
  app.post('/api/ai/research', ...geminiGuards, async (req: AuthenticatedRequest, res) => {
    try {
      const body = validateRequestInput(aiResearchBodySchema, req.body, res, 'INVALID_QUERY');
      if (!body) return;

      const cleanQuery = sanitizeText(body.plantQuery, 120);
      if (!cleanQuery) {
        sendJsonError(res, 400, 'INVALID_QUERY', 'Plant name or query is required for live research.');
        return;
      }
      const lang: 'en' | 'hi' = body.language === 'hi' ? 'hi' : 'en';
      const result = await researchPlantWithGemini({
        plantQuery: cleanQuery,
        scientificName: body.scientificName,
        language: lang,
        environment: body.environment,
        referenceUrls: body.referenceUrls,
      });
      sendJsonOk(res, result);
    } catch (err) {
      sendGeminiError(res, err);
    }
  });

  // ---------------------------------------------------------------------------
  // AI Auto-Fill Complete Plant Care Guide (Supabase Cache -> Google Search -> Structured JSON)
  // ---------------------------------------------------------------------------
  app.post('/api/ai/care-guide', ...geminiGuards, async (req: AuthenticatedRequest, res) => {
    try {
      const body = validateRequestInput(aiCareGuideBodySchema, req.body, res, 'INVALID_QUERY');
      if (!body) return;

      const cleanName = sanitizeText(body.commonName ?? body.plantName, 140).trim();
      const cleanSci = sanitizeText(body.scientificName, 160).trim();
      const cleanId = sanitizeText(body.plantId ?? body.id, 140).trim();
      if (
        (!cleanName || cleanName.length < 2) &&
        (!cleanSci || cleanSci.length < 2) &&
        (!cleanId || cleanId.length < 2)
      ) {
        sendJsonError(
          res,
          400,
          'INVALID_QUERY',
          'Provide a plant name, scientific name, or plant id (at least 2 characters) to load care rules.',
        );
        return;
      }

      const lang: 'en' | 'hi' = body.language === 'hi' ? 'hi' : 'en';
      const guide = await generatePlantCareGuideWithGemini({
        plantId: cleanId || undefined,
        commonName: cleanName || cleanSci || cleanId,
        scientificName: cleanSci || undefined,
        category: body.category ? sanitizeText(body.category, 80) : undefined,
        environmentNote: body.environmentNote ? sanitizeText(body.environmentNote, 200) : undefined,
        language: lang,
        forceRefresh: Boolean(body.forceRefresh),
        authHeader: req.headers.authorization,
        userId: req.authUser?.uid,
      });
      sendJsonOk(res, guide);
    } catch (err) {
      sendGeminiError(res, err);
    }
  });

  // ---------------------------------------------------------------------------
  // Shared Catalog Search & Care Fallback Chain (Never ends in dead-end error)
  // ---------------------------------------------------------------------------
  app.post('/api/catalog/search', ...geminiGuards, async (req: AuthenticatedRequest, res) => {
    try {
      const body = validateRequestInput(catalogSearchBodySchema, req.body, res, 'INVALID_QUERY');
      if (!body) return;

      const cleanQuery = sanitizeText(body.query, 120);
      const lang: 'en' | 'hi' = body.language === 'hi' ? 'hi' : 'en';

      const result = await searchProvider.searchPlantWithFallback({
        rawQuery: cleanQuery,
        language: lang,
        authHeader: req.headers.authorization,
        userId: req.authUser?.uid,
        environmentNote: body.environmentNote,
        preferLiveSearch: Boolean(body.preferLiveSearch),
      });

      sendJsonOk(res, result);
    } catch (err) {
      sendGeminiError(res, err);
    }
  });

  // ---------------------------------------------------------------------------
  // Bilingual Voice Explainer ("Explain This Simply" via Google Search Grounding)
  // ---------------------------------------------------------------------------
  app.post('/api/ai/explain', ...geminiGuards, async (req: AuthenticatedRequest, res) => {
    try {
      const body = validateRequestInput(aiExplainBodySchema, req.body, res, 'INVALID_QUERY');
      if (!body) return;

      const cleanTopic = sanitizeText(body.topic, 300);
      if (!cleanTopic || cleanTopic.length < 2) {
        sendJsonError(res, 400, 'INVALID_QUERY', 'Please specify a plant, diagnosis, or term to explain.');
        return;
      }
      const lang: 'en' | 'hi' = body.language === 'hi' ? 'hi' : 'en';
      const result = await explainSimplyWithGemini({
        topic: cleanTopic,
        context: body.context,
        language: lang,
      });
      sendJsonOk(res, result);
    } catch (err) {
      sendGeminiError(res, err);
    }
  });

  // ---------------------------------------------------------------------------
  // Vector RAG Indexing (Supabase pgvector `plant_knowledge_chunks` + Gemini 768-dim embeddings)
  // ---------------------------------------------------------------------------
  app.post('/api/rag/index', ...geminiGuards, async (req: AuthenticatedRequest, res) => {
    try {
      const body = validateRequestInput(ragIndexBodySchema, req.body, res, 'VALIDATION_ERROR');
      if (!body) return;

      const uid = req.authUser!.uid;
      const summary = await indexUserPlantChunks({
        userId: uid,
        authHeader: req.headers.authorization,
        plants: body.plants.map((p, idx) => ({
          ...p,
          id: p.id || `plant-${idx + 1}`,
        })),
        tasks: body.tasks.map((t) => ({
          ...t,
          plantId: t.plantId || '',
        })),
        healthHistory: body.healthHistory.map((h, idx) => ({
          ...h,
          id: h.id || `health-${idx + 1}`,
        })),
        plantScans: body.plantScans.map((s, idx) => ({
          ...s,
          id: s.id || `scan-${idx + 1}`,
        })),
      });
      sendJsonOk(res, summary);
    } catch (err) {
      sendGeminiError(res, err);
    }
  });

  // ---------------------------------------------------------------------------
  // True Vector RAG + Live Web Search Plant Helper Chatbot (/api/ai/chat & /api/ai/assistant)
  // ---------------------------------------------------------------------------
  const handlePlantHelperChat = async (req: AuthenticatedRequest, res: Response) => {
    try {
      const body = validateRequestInput(aiChatBodySchema, req.body, res, 'INVALID_QUERY');
      if (!body) return;

      const uid = req.authUser!.uid;
      const cleanQuestion = sanitizeText(body.question ?? body.message, 1200);
      if (!cleanQuestion) {
        sendJsonError(res, 400, 'INVALID_QUERY', 'Please enter a question for the Plant Helper.');
        return;
      }
      const lang: 'en' | 'hi' = body.language === 'hi' ? 'hi' : 'en';
      const safePlants = (body.plantsContext || []).map((p, idx) => ({
        ...p,
        id: p.id || `plant-${idx + 1}`,
        scientificName: p.scientificName || '',
        location: p.location || '',
      }));
      const safeTasks = (body.tasksContext || []).map((t) => ({
        ...t,
        plantId: t.plantId || '',
        recommendedTime: t.recommendedTime || '',
        instructions: t.instructions || '',
      }));
      const safeHealth = (body.healthHistory || []).map((h, idx) => ({
        ...h,
        id: h.id || `health-${idx + 1}`,
      }));
      const safeScans = (body.plantScans || []).map((s, idx) => ({
        ...s,
        id: s.id || `scan-${idx + 1}`,
      }));

      const ragResult = await retrievePlantRagContext({
        userId: uid,
        authHeader: req.headers.authorization,
        query: cleanQuestion,
        plants: safePlants,
        tasks: safeTasks,
        healthHistory: safeHealth,
        plantScans: safeScans,
        topK: 5,
      });

      const result = await askPlantAssistant({
        question: cleanQuestion,
        language: lang,
        plantsContext: safePlants,
        tasksContext: safeTasks,
        history: body.history || [],
        ragMatches: ragResult.matches,
        ragMeta: {
          storage: ragResult.storage,
          embeddingModel: ragResult.embeddingModel,
          pgvectorAvailable: ragResult.pgvectorAvailable,
        },
      });
      sendJsonOk(res, result);
    } catch (err) {
      sendGeminiError(res, err);
    }
  };

  app.post('/api/ai/chat', ...geminiGuards, handlePlantHelperChat);
  app.post('/api/ai/assistant', ...geminiGuards, handlePlantHelperChat);

  // ---------------------------------------------------------------------------
  // Session Revocation (Sign out from all devices)
  // ---------------------------------------------------------------------------
  app.post('/api/security/revoke-sessions', requireAuth, securityRateLimit, (req: AuthenticatedRequest, res) => {
    try {
      const body = validateRequestInput(revokeSessionsBodySchema, req.body ?? {}, res, 'VALIDATION_ERROR');
      if (!body) return;
      const uid = req.authUser!.uid;
      const cutoff = revokeSessionsForUid(uid);
      sendJsonOk(res, { revokedBefore: cutoff });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to revoke sessions.';
      sendJsonError(res, 500, 'INTERNAL_ERROR', msg);
    }
  });

  // ---------------------------------------------------------------------------
  // Private Storage Short-Lived Signed URL (Strictly owner-folder scoped)
  // ---------------------------------------------------------------------------
  app.get(
    '/api/storage/signed-url',
    imageIpBackstop,
    requireAuth,
    imageRateLimit,
    async (req: AuthenticatedRequest, res: Response) => {
      try {
        const query = validateRequestInput(
          storageSignedUrlQuerySchema,
          req.query,
          res,
          'INVALID_STORAGE_PATH',
        );
        if (!query) return;

        const signed = await createUserSignedPhotoUrl({
          userId: req.authUser!.uid,
          authHeader: req.headers.authorization,
          storagePath: query.path,
        });
        res.setHeader('Cache-Control', 'no-store');
        sendJsonOk(res, signed);
      } catch (err) {
        if (err instanceof AccountPrivacyError) {
          sendJsonError(res, err.statusCode, err.code, err.message);
          return;
        }
        const msg = err instanceof Error ? err.message : 'Unable to sign private photo URL.';
        sendJsonError(res, 500, 'STORAGE_SIGN_FAILED', msg);
      }
    },
  );

  // Batch private storage signed URLs (eliminates N+1 calls on plant list load)
  app.post(
    '/api/storage/signed-urls',
    imageIpBackstop,
    requireAuth,
    imageRateLimit,
    async (req: AuthenticatedRequest, res: Response) => {
      try {
        const body = validateRequestInput(
          storageSignedUrlsBatchBodySchema,
          req.body,
          res,
          'INVALID_STORAGE_PATH',
        );
        if (!body) return;

        const signedBatch = await createUserSignedPhotoUrlsBatch({
          userId: req.authUser!.uid,
          authHeader: req.headers.authorization,
          storagePaths: body.paths,
        });
        res.setHeader('Cache-Control', 'no-store');
        sendJsonOk(res, signedBatch);
      } catch (err) {
        if (err instanceof AccountPrivacyError) {
          sendJsonError(res, err.statusCode, err.code, err.message);
          return;
        }
        const msg = err instanceof Error ? err.message : 'Unable to sign private photo URLs.';
        sendJsonError(res, 500, 'STORAGE_SIGN_FAILED', msg);
      }
    },
  );

  // ---------------------------------------------------------------------------
  // Export My Personal Data (RLS-scoped JSON download, includes photo paths)
  // ---------------------------------------------------------------------------
  app.get(
    '/api/account/export',
    requireAuth,
    securityRateLimit,
    async (req: AuthenticatedRequest, res: Response) => {
      try {
        const query = validateRequestInput(emptyQuerySchema, req.query, res, 'INVALID_QUERY');
        if (!query) return;

        const exported = await exportAuthenticatedUserData({
          userId: req.authUser!.uid,
          userEmail: req.authUser!.email,
          authHeader: req.headers.authorization,
        });

        const dateStamp = new Date().toISOString().slice(0, 10);
        res.setHeader('Cache-Control', 'no-store');
        res.setHeader(
          'Content-Disposition',
          `attachment; filename="plantify-data-export-${dateStamp}.json"`,
        );
        res.status(200).type('application/json; charset=utf-8').send(JSON.stringify(exported, null, 2));
      } catch (err) {
        if (err instanceof AccountPrivacyError) {
          sendJsonError(res, err.statusCode, err.code, err.message);
          return;
        }
        const msg = err instanceof Error ? err.message : 'Unable to export personal data.';
        sendJsonError(res, 500, 'EXPORT_FAILED', msg);
      }
    },
  );

  // ---------------------------------------------------------------------------
  // Delete My Account (Requires "DELETE", deletes Storage files + delete_my_account RPC)
  // ---------------------------------------------------------------------------
  app.post(
    '/api/account/delete',
    requireAuth,
    securityRateLimit,
    async (req: AuthenticatedRequest, res: Response) => {
      try {
        const body = validateRequestInput(deleteAccountBodySchema, req.body, res, 'VALIDATION_ERROR');
        if (!body) return;

        const uid = req.authUser!.uid;
        const result = await deleteAuthenticatedUserAccount({
          userId: uid,
          authHeader: req.headers.authorization,
        });
        revokeSessionsForUid(uid);
        res.setHeader('Cache-Control', 'no-store');
        sendJsonOk(res, result);
      } catch (err) {
        if (err instanceof AccountPrivacyError) {
          sendJsonError(res, err.statusCode, err.code, err.message);
          return;
        }
        const msg = err instanceof Error ? err.message : 'Unable to delete account.';
        sendJsonError(res, 500, 'DELETE_ACCOUNT_FAILED', msg);
      }
    },
  );

  // ---------------------------------------------------------------------------
  // City Reverse Geocoding
  // ---------------------------------------------------------------------------
  app.get('/api/location/reverse', requireAuth, securityRateLimit, async (req, res) => {
    try {
      const query = validateRequestInput(locationReverseQuerySchema, req.query, res, 'INVALID_COORDS');
      if (!query) return;
      const { lat, lon } = query;
      const url = `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${lat.toFixed(4)}&lon=${lon.toFixed(4)}&zoom=10`;
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 5000);
      let resp: globalThis.Response;
      try {
        resp = await fetch(url, {
          headers: {
            'User-Agent': 'PLANTIFY-Botanical-App/1.0',
            Accept: 'application/json',
          },
          signal: controller.signal,
        });
      } finally {
        clearTimeout(timer);
      }
      if (!resp.ok) {
        sendJsonError(res, 502, 'LOCATION_UPSTREAM_ERROR', 'Unable to resolve city from coordinates.');
        return;
      }
      const data = (await resp.json()) as {
        address?: {
          city?: string;
          town?: string;
          village?: string;
          state_district?: string;
          state?: string;
          country?: string;
        };
      };
      const addr = data.address || {};
      const city = addr.city || addr.town || addr.village || addr.state_district || '';
      const region = addr.state || '';
      const country = addr.country || '';
      const parts = [city, region, country].filter(Boolean);
      sendJsonOk(res, {
        city,
        region,
        country,
        displayLocation: parts.join(', ').slice(0, 120),
      });
    } catch (err) {
      if (err instanceof Error && (err.name === 'AbortError' || err.name === 'TimeoutError')) {
        sendJsonError(res, 504, 'LOCATION_TIMEOUT', 'Location lookup timed out. Please try again.', {
          retryable: true,
        });
        return;
      }
      sendJsonError(res, 502, 'LOCATION_UPSTREAM_ERROR', 'Location lookup failed.');
    }
  });

  // ---------------------------------------------------------------------------
  // Open-Meteo Live Weather & 7-Day Forecast (30-min cache)
  // ---------------------------------------------------------------------------
  app.get('/api/weather', requireAuth, aiRateLimit, async (req: AuthenticatedRequest, res) => {
    try {
      const query = validateRequestInput(weatherQuerySchema, req.query, res, 'INVALID_LOCATION');
      if (!query) return;

      const cityRaw = query.city ? sanitizeText(query.city, 120) : '';
      const tzRaw = query.timezone ? sanitizeText(query.timezone, 80) : 'auto';
      const forceRefresh = query.refresh === '1' || query.refresh === 'true';

      const weather = await fetchOpenMeteoForecast({
        lat: query.lat,
        lon: query.lon,
        city: cityRaw || undefined,
        timezone: tzRaw || 'auto',
        forceRefresh,
      });
      sendJsonOk(res, weather);
    } catch (err) {
      if (err instanceof WeatherFetchError) {
        sendJsonError(res, err.statusCode, err.code, err.message);
        return;
      }
      const message = err instanceof Error ? err.message : 'Unable to fetch weather forecast.';
      sendJsonError(res, 502, 'WEATHER_UPSTREAM_ERROR', message);
    }
  });

  // ---------------------------------------------------------------------------
  // 14-Day Care Horizon Re-Planner & Nightly Cron Snapshot Sync
  // ---------------------------------------------------------------------------
  app.post('/api/planner/replan', requireAuth, aiRateLimit, async (req: AuthenticatedRequest, res) => {
    try {
      const body = validateRequestInput(plannerReplanBodySchema, req.body, res, 'INVALID_SCHEDULE');
      if (!body) return;

      const uid = req.authUser!.uid;
      const schedule = { ...body.schedule, ownerId: uid };
      const cleanPlants = (body.plants || []).map((p) => ({ ...p, ownerId: uid }));
      const cleanProfiles = Object.fromEntries(
        Object.entries(body.careProfiles || {}).map(([k, v]) => [k, { ...v, ownerId: uid }]),
      );
      const cleanExisting = (body.existingTasks || []).map((t) => ({ ...t, ownerId: uid }));
      const cleanHealth = (body.healthHistory || []).map((h) => ({ ...h, ownerId: uid }));
      const cleanHorizon = Math.max(7, Math.min(28, body.horizonDays ?? 14));

      let resolvedDaily = body.weatherDaily;
      let weatherPayload = null;
      if (!resolvedDaily && (body.city || (body.latitude !== undefined && body.longitude !== undefined))) {
        try {
          weatherPayload = await fetchOpenMeteoForecast({
            city: body.city,
            lat: body.latitude,
            lon: body.longitude,
            timezone: schedule.timezone,
          });
          resolvedDaily = weatherPayload.daily;
        } catch {
          // Non-blocking: still generate pure biological+routine schedule
        }
      }

      const todayStr = formatLocalDate(new Date(), schedule.timezone);
      const result = scheduleGardenHorizon({
        ownerId: uid,
        plants: cleanPlants,
        careProfiles: cleanProfiles,
        schedule,
        existingTasks: cleanExisting,
        healthHistory: cleanHealth,
        weatherDaily: resolvedDaily,
        todayStr,
        horizonDays: cleanHorizon,
        maxTasksPerDay: body.maxTasksPerDay ?? 4,
      });

      const replannedAt = new Date().toISOString();
      registerUserPlanningSnapshot({
        ownerId: uid,
        city: body.city ? sanitizeText(body.city, 120) : undefined,
        latitude: body.latitude,
        longitude: body.longitude,
        schedule,
        plants: cleanPlants,
        careProfiles: cleanProfiles,
        existingTasks: cleanExisting,
        healthHistory: cleanHealth,
        weatherDaily: resolvedDaily,
        lastPlannedAt: replannedAt,
        latestResult: result,
      });

      sendJsonOk(res, {
        replannedAt,
        horizonDays: cleanHorizon,
        tasks: result.tasks,
        adjustments: result.adjustments,
        workloadByDay: result.workloadByDay,
        weather: weatherPayload,
        cron: getNightlyCronStatus(),
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Unable to compute 14-day care schedule.';
      sendJsonError(res, 500, 'PLANNER_ERROR', message);
    }
  });

  app.get('/api/planner/cron-status', requireAuth, (req: AuthenticatedRequest, res) => {
    try {
      const validQuery = validateRequestInput(emptyQuerySchema, req.query, res, 'INVALID_QUERY');
      if (!validQuery) return;
      const snap = getUserLatestReplannedResult(req.authUser!.uid);
      sendJsonOk(res, {
        ...getNightlyCronStatus(),
        userLastPlannedAt: snap?.lastPlannedAt || null,
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Unable to read cron status.';
      sendJsonError(res, 500, 'CRON_STATUS_ERROR', message);
    }
  });

  // ---------------------------------------------------------------------------
  // Mobile-First Notifications & Web Push (Authenticated + VAPID + Quiet Hours)
  // ---------------------------------------------------------------------------
  app.get('/api/notifications/push-config', requireAuth, (req, res) => {
    const validQuery = validateRequestInput(emptyQuerySchema, req.query, res, 'INVALID_QUERY');
    if (!validQuery) return;
    res.setHeader('Cache-Control', 'no-store');
    sendJsonOk(res, getPublicVapidStatus());
  });

  app.post(
    '/api/notifications/subscribe',
    requireAuth,
    securityRateLimit,
    async (req: AuthenticatedRequest, res: Response) => {
      try {
        const body = validateRequestInput(
          notificationSubscribeBodySchema,
          req.body,
          res,
          'VALIDATION_ERROR',
        );
        if (!body) return;

        if (!isValidPushEndpointUrl(body.subscription.endpoint)) {
          sendJsonError(
            res,
            400,
            'INVALID_PUSH_ENDPOINT',
            'Push subscription endpoint must be a valid public HTTPS URL.',
          );
          return;
        }

        const result = await saveUserPushSubscription({
          userId: req.authUser!.uid,
          authHeader: req.headers.authorization,
          subscription: {
            endpoint: body.subscription.endpoint,
            keys: {
              p256dh: body.subscription.keys.p256dh,
              auth: body.subscription.keys.auth,
            },
          },
          platform: body.platform,
          isStandalone: body.isStandalone,
          timezone: body.timezone,
          language: body.language,
          quietHoursEnabled: body.quietHoursEnabled,
          quietHoursStart: body.quietHoursStart,
          quietHoursEnd: body.quietHoursEnd,
          vacationMode: body.vacationMode,
          caretakerConfigured: body.caretakerConfigured,
          userAgent: req.get('user-agent') || '',
        });
        res.setHeader('Cache-Control', 'no-store');
        sendJsonOk(res, result);
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Unable to save push subscription.';
        sendJsonError(res, 500, 'PUSH_SUBSCRIBE_FAILED', message);
      }
    },
  );

  app.delete(
    '/api/notifications/unsubscribe',
    requireAuth,
    securityRateLimit,
    async (req: AuthenticatedRequest, res: Response) => {
      try {
        const body = validateRequestInput(
          notificationUnsubscribeBodySchema,
          req.body ?? {},
          res,
          'VALIDATION_ERROR',
        );
        if (!body) return;

        if (body.endpoint && !isValidPushEndpointUrl(body.endpoint)) {
          sendJsonError(res, 400, 'INVALID_PUSH_ENDPOINT', 'Invalid push endpoint URL.');
          return;
        }

        const result = await removeUserPushSubscription({
          userId: req.authUser!.uid,
          authHeader: req.headers.authorization,
          endpoint: body.endpoint,
        });
        res.setHeader('Cache-Control', 'no-store');
        sendJsonOk(res, result);
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Unable to remove push subscription.';
        sendJsonError(res, 500, 'PUSH_UNSUBSCRIBE_FAILED', message);
      }
    },
  );

  app.post(
    '/api/notifications/sync-schedule',
    requireAuth,
    aiRateLimit,
    async (req: AuthenticatedRequest, res: Response) => {
      try {
        const body = validateRequestInput(
          notificationSyncScheduleBodySchema,
          req.body,
          res,
          'VALIDATION_ERROR',
        );
        if (!body) return;

        const result = await syncUserPushSchedule({
          userId: req.authUser!.uid,
          authHeader: req.headers.authorization,
          reminders: body.reminders.map((r) => ({
            ...r,
            plantName: sanitizeText(r.plantName, 140),
            instructions: sanitizeText(r.instructions, 400),
          })),
          timezone: body.timezone,
          language: body.language,
          quietHoursEnabled: body.quietHoursEnabled,
          quietHoursStart: body.quietHoursStart,
          quietHoursEnd: body.quietHoursEnd,
          vacationMode: body.vacationMode,
          caretakerConfigured: body.caretakerConfigured,
        });
        res.setHeader('Cache-Control', 'no-store');
        sendJsonOk(res, result);
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Unable to sync reminder schedule.';
        sendJsonError(res, 500, 'PUSH_SYNC_FAILED', message);
      }
    },
  );

  app.post(
    '/api/notifications/test',
    requireAuth,
    securityRateLimit,
    async (req: AuthenticatedRequest, res: Response) => {
      try {
        const body = validateRequestInput(
          notificationTestBodySchema,
          req.body ?? {},
          res,
          'VALIDATION_ERROR',
        );
        if (!body) return;

        const result = await sendTestPushToUser({
          userId: req.authUser!.uid,
          language: body.language,
        });
        res.setHeader('Cache-Control', 'no-store');
        sendJsonOk(res, result);
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Unable to deliver test push.';
        sendJsonError(res, 500, 'PUSH_TEST_FAILED', message);
      }
    },
  );

  // ---------------------------------------------------------------------------
  // Unknown /api and /api/* routes MUST always return JSON 404 (never index.html)
  // ---------------------------------------------------------------------------
  app.use('/api', (req: Request, res: Response) => {
    sendJsonError(res, 404, 'not_found', `API endpoint not found: ${req.method} ${req.originalUrl}`);
  });

  // Express JSON Error Handler for body-parser / payload errors under /api/*
  app.use('/api', (err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof GeminiServiceError) {
      sendJsonError(res, err.statusCode, err.code, err.message);
      return;
    }
    const errObj = err as { status?: unknown; statusCode?: unknown; type?: unknown };
    const status =
      typeof errObj?.status === 'number'
        ? errObj.status
        : typeof errObj?.statusCode === 'number'
        ? errObj.statusCode
        : 400;
    if (errObj?.type === 'entity.too.large' || status === 413) {
      sendJsonError(
        res,
        413,
        'PAYLOAD_TOO_LARGE',
        'Request body exceeds the allowed size limit for this endpoint.',
      );
      return;
    }
    const msg = err instanceof Error ? err.message : 'Malformed API request.';
    sendJsonError(res, status >= 400 ? status : 400, 'BAD_REQUEST', msg);
  });

  return app;
}

export function listRegisteredApiRoutes(
  app: express.Express,
): Array<{ method: string; path: string }> {
  const routes: Array<{ method: string; path: string }> = [];
  const stack = (
    app as unknown as {
      _router?: {
        stack?: Array<{
          route?: { path?: string; methods?: Record<string, boolean> };
        }>;
      };
    }
  )._router?.stack;

  if (!Array.isArray(stack)) return routes;

  for (const layer of stack) {
    const routePath = layer.route?.path;
    const methods = layer.route?.methods;
    if (typeof routePath !== 'string' || !routePath.startsWith('/api') || !methods) continue;
    for (const [method, enabled] of Object.entries(methods)) {
      if (enabled) {
        routes.push({ method: method.toUpperCase(), path: routePath });
      }
    }
  }
  return routes;
}

async function startServer() {
  const app = createApp();
  startNightlyPlannerCron();
  startNotificationDispatchCron();
  const httpServer = http.createServer(app);

  const distDir = path.resolve(process.cwd(), 'dist');
  const distIndexPath = path.join(distDir, 'index.html');
  const isProduction = process.env.NODE_ENV !== 'development' && fs.existsSync(distIndexPath);

  if (!isProduction) {
    const isHmrEnabled = process.env.ENABLE_HMR === 'true' && process.env.DISABLE_HMR !== 'true';
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: isHmrEnabled ? { server: httpServer } : false,
        ws: isHmrEnabled ? { server: httpServer } : false,
      },
      appType: 'spa',
    });

    if (!isHmrEnabled) {
      app.get('/@vite/client', (_req, res) => {
        res
          .status(200)
          .type('application/javascript')
          .send(`// HMR disabled in preview: WebSocket connection intentionally omitted.
const sheetsMap = new Map();
export function updateStyle(id, content) {
  if (typeof document === 'undefined') return;
  let style = sheetsMap.get(id);
  if (!style) {
    style = document.createElement('style');
    style.setAttribute('type', 'text/css');
    style.setAttribute('data-vite-dev-id', id);
    style.textContent = content;
    document.head.appendChild(style);
  } else {
    style.textContent = content;
  }
  sheetsMap.set(id, style);
}
export function removeStyle(id) {
  if (typeof document === 'undefined') return;
  const style = sheetsMap.get(id);
  if (style && style.parentNode) {
    style.parentNode.removeChild(style);
    sheetsMap.delete(id);
  }
}
export function createHotContext() {
  return {
    data: {},
    accept() {},
    acceptExports() {},
    dispose() {},
    prune() {},
    decline() {},
    invalidate() {},
    on() {},
    off() {},
    send() {},
  };
}
export function injectQuery(url) {
  return url;
}
export class ErrorOverlay extends (typeof HTMLElement !== 'undefined' ? HTMLElement : Object) {}
`);
      });
    }

    app.use((req: Request, res: Response, next: NextFunction) => {
      if (req.path === '/api' || req.path.startsWith('/api/')) {
        sendJsonError(res, 404, 'not_found', `API endpoint not found: ${req.method} ${req.originalUrl}`);
        return;
      }
      vite.middlewares(req, res, next);
    });
  } else {
    configureProductionStaticRoutes(app, distDir);
  }

  let isShuttingDown = false;
  const handleShutdown = (signal: string) => {
    if (isShuttingDown) return;
    isShuttingDown = true;
    console.log(`[PLANTIFY] Received ${signal}. Shutting down gracefully...`);
    stopNightlyPlannerCron();
    stopNotificationDispatchCron();

    const forceExitTimer = setTimeout(() => {
      console.warn('[PLANTIFY] Graceful shutdown timed out after 10s; forcing exit.');
      process.exit(1);
    }, 10_000);
    if (typeof forceExitTimer.unref === 'function') {
      forceExitTimer.unref();
    }

    httpServer.close((err) => {
      clearTimeout(forceExitTimer);
      if (err) {
        console.error('[PLANTIFY] Error closing HTTP server:', err);
        process.exit(1);
        return;
      }
      process.exit(0);
    });
  };

  process.once('SIGTERM', () => handleShutdown('SIGTERM'));
  process.once('SIGINT', () => handleShutdown('SIGINT'));

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`PLANTIFY server listening on http://0.0.0.0:${PORT}`);
    if (process.env.NODE_ENV !== 'production') {
      const apiRoutes = listRegisteredApiRoutes(app);
      console.log('Registered API routes:');
      console.table(apiRoutes);
    }
  });
}

const NO_CACHE_STATIC_FILES = new Set([
  'index.html',
  'sw.js',
  'registerSW.js',
  'manifest.webmanifest',
]);

/**
 * Configures production static serving with proper Cache-Control policies:
 * - Hashed Vite bundles under `/assets/*`: immutable 1-year cache
 * - `index.html`, `sw.js`, `manifest.webmanifest`: `no-cache, must-revalidate`
 * - Other static assets (icons, local plant photos): 1-day cache
 */
export function configureProductionStaticRoutes(app: express.Express, distDir: string): void {
  const distIndexPath = path.join(distDir, 'index.html');
  const assetsDir = path.join(distDir, 'assets');

  app.use(
    express.static(distDir, {
      etag: true,
      lastModified: true,
      setHeaders: (res, filePath) => {
        const normalizedFile = path.resolve(filePath);
        const baseName = path.basename(normalizedFile);
        if (NO_CACHE_STATIC_FILES.has(baseName)) {
          res.setHeader('Cache-Control', 'no-cache, must-revalidate');
          return;
        }
        if (normalizedFile.startsWith(assetsDir + path.sep)) {
          res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
          return;
        }
        res.setHeader('Cache-Control', 'public, max-age=86400');
      },
    }),
  );

  app.get('*', (req: Request, res: Response) => {
    if (req.path === '/api' || req.path.startsWith('/api/')) {
      sendJsonError(res, 404, 'not_found', `API endpoint not found: ${req.method} ${req.originalUrl}`);
      return;
    }
    res.setHeader('Cache-Control', 'no-cache, must-revalidate');
    res.sendFile(distIndexPath);
  });
}

let resolvedEntryUrl = '';
if (typeof process.argv[1] === 'string' && process.argv[1].length > 0) {
  try {
    resolvedEntryUrl = pathToFileURL(fs.realpathSync(process.argv[1])).href;
  } catch {
    resolvedEntryUrl = pathToFileURL(path.resolve(process.argv[1])).href;
  }
}

const isMainModule = resolvedEntryUrl !== '' && import.meta.url === resolvedEntryUrl;

if (isMainModule && process.env.NODE_ENV !== 'test') {
  startServer().catch((err) => {
    console.error('Failed to start PLANTIFY server:', err);
    process.exit(1);
  });
}
