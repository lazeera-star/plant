import crypto from 'node:crypto';
import { BoundedTtlCache } from './boundedCache.ts';
import { sanitizeText } from './security.ts';

export const DEMO_OTP_TTL_MS = 5 * 60_000;
export const DEMO_OTP_MAX_ATTEMPTS = 5;
export const DEMO_SESSION_TTL_SECONDS = 12 * 60 * 60;
export const DEMO_TOKEN_PREFIX = 'plantify_demo_v1.';

export class DemoOtpError extends Error {
  readonly statusCode: number;
  readonly code: string;
  readonly remainingAttempts?: number;

  constructor(
    statusCode: number,
    code: string,
    message: string,
    remainingAttempts?: number,
  ) {
    super(message);
    this.name = 'DemoOtpError';
    this.statusCode = statusCode;
    this.code = code;
    this.remainingAttempts = remainingAttempts;
  }
}

interface DemoOtpChallenge {
  challengeId: string;
  email: string;
  displayName: string;
  otpHash: string;
  createdAtMs: number;
  expiresAtMs: number;
  attempts: number;
  maxAttempts: number;
}

interface DemoUserRecord {
  uid: string;
  email: string;
  displayName: string;
  createdAt: string;
  lastLoginAt: string;
}

export interface DemoSessionTokenClaims {
  uid: string;
  email: string;
  displayName: string;
  mode: 'demo';
  jti: string;
  iat: number;
  exp: number;
}

const EPHEMERAL_SIGNING_SECRET = crypto.randomBytes(32).toString('hex');

const demoOtpChallenges = new BoundedTtlCache<string, DemoOtpChallenge>({
  maxEntries: 2_000,
  defaultTtlMs: DEMO_OTP_TTL_MS,
});

const demoUserRegistry = new BoundedTtlCache<string, DemoUserRecord>({
  maxEntries: 5_000,
  defaultTtlMs: 7 * 24 * 60 * 60_000,
});

function getDemoSigningSecret(): string {
  const runtimeSecret = (process.env.DEMO_OTP_SECRET || '').trim();
  return runtimeSecret.length >= 16 ? runtimeSecret : EPHEMERAL_SIGNING_SECRET;
}

export function isDemoOtpEnabled(): boolean {
  const disableFlag = (process.env.DISABLE_DEMO_OTP || '').trim().toLowerCase();
  if (disableFlag === 'true' || disableFlag === '1' || disableFlag === 'yes') {
    return false;
  }
  const enabledFlag = (process.env.DEMO_AUTH_ENABLED || '').trim().toLowerCase();
  if (enabledFlag === 'false' || enabledFlag === '0' || enabledFlag === 'no') {
    return false;
  }
  return true;
}

export function normalizeDemoEmail(email: string): string {
  return email.trim().toLowerCase().slice(0, 254);
}

export function deriveDemoUserId(normalizedEmail: string): string {
  const hash = crypto.createHash('sha256').update(`plantify-demo:${normalizedEmail}`).digest('hex');
  return `demo_${hash.slice(0, 20)}`;
}

function hashDemoOtp(challengeId: string, normalizedEmail: string, otp: string): string {
  return crypto
    .createHmac('sha256', getDemoSigningSecret())
    .update(`${challengeId}:${normalizedEmail}:${otp}`)
    .digest('hex');
}

function constantTimeHexEqual(aHex: string, bHex: string): boolean {
  if (aHex.length !== bHex.length || aHex.length === 0) return false;
  const aBuf = Buffer.from(aHex, 'utf8');
  const bBuf = Buffer.from(bHex, 'utf8');
  if (aBuf.length !== bBuf.length) return false;
  return crypto.timingSafeEqual(aBuf, bBuf);
}

function signDemoTokenPayload(payloadB64: string): string {
  return crypto
    .createHmac('sha256', getDemoSigningSecret())
    .update(payloadB64)
    .digest('base64url');
}

export function requestDemoOtpChallenge(params: {
  email: string;
  displayName?: string;
  nowMs?: number;
}): {
  challengeId: string;
  email: string;
  demoOtp: string;
  expiresAt: string;
  expiresInSeconds: number;
  maxAttempts: number;
  demoMode: true;
  emailSent: false;
  notice: string;
} {
  if (!isDemoOtpEnabled()) {
    throw new DemoOtpError(
      403,
      'DEMO_MODE_DISABLED',
      'Demo OTP mode is disabled. Please use real email authentication.',
    );
  }

  const normalizedEmail = normalizeDemoEmail(params.email);
  const cleanName = sanitizeText(params.displayName || '', 100);
  const nowMs = params.nowMs ?? Date.now();
  const expiresAtMs = nowMs + DEMO_OTP_TTL_MS;
  const challengeId = `dotp_${crypto.randomBytes(16).toString('hex')}`;
  const demoOtp = String(crypto.randomInt(100_000, 1_000_000));

  demoOtpChallenges.set(
    challengeId,
    {
      challengeId,
      email: normalizedEmail,
      displayName: cleanName,
      otpHash: hashDemoOtp(challengeId, normalizedEmail, demoOtp),
      createdAtMs: nowMs,
      expiresAtMs,
      attempts: 0,
      maxAttempts: DEMO_OTP_MAX_ATTEMPTS,
    },
    DEMO_OTP_TTL_MS,
    nowMs,
  );

  return {
    challengeId,
    email: normalizedEmail,
    demoOtp,
    expiresAt: new Date(expiresAtMs).toISOString(),
    expiresInSeconds: Math.round(DEMO_OTP_TTL_MS / 1000),
    maxAttempts: DEMO_OTP_MAX_ATTEMPTS,
    demoMode: true,
    emailSent: false,
    notice:
      'DEMO MODE: No email was sent. Enter the temporary 6-digit demo OTP shown below to verify.',
  };
}

export function verifyDemoOtpChallenge(params: {
  challengeId: string;
  email: string;
  otp: string;
  displayName?: string;
  nowMs?: number;
}): {
  token: string;
  expiresInSeconds: number;
  isExistingUser: boolean;
  demoMode: true;
  user: {
    id: string;
    email: string;
    displayName: string;
    isDemo: true;
  };
} {
  if (!isDemoOtpEnabled()) {
    throw new DemoOtpError(
      403,
      'DEMO_MODE_DISABLED',
      'Demo OTP mode is disabled. Please use real email authentication.',
    );
  }

  const nowMs = params.nowMs ?? Date.now();
  const challenge = demoOtpChallenges.get(params.challengeId, nowMs);
  if (!challenge) {
    throw new DemoOtpError(
      410,
      'DEMO_OTP_EXPIRED',
      'Demo OTP is invalid or expired. Please generate a new 6-digit demo OTP.',
    );
  }

  if (nowMs > challenge.expiresAtMs) {
    demoOtpChallenges.delete(challenge.challengeId);
    throw new DemoOtpError(
      410,
      'DEMO_OTP_EXPIRED',
      'This demo OTP has expired. Please generate a new 6-digit demo OTP.',
    );
  }

  const normalizedEmail = normalizeDemoEmail(params.email);
  if (normalizedEmail !== challenge.email) {
    throw new DemoOtpError(
      400,
      'DEMO_OTP_EMAIL_MISMATCH',
      'Email address does not match this demo OTP challenge.',
    );
  }

  if (challenge.attempts >= challenge.maxAttempts) {
    demoOtpChallenges.delete(challenge.challengeId);
    throw new DemoOtpError(
      429,
      'DEMO_OTP_MAX_ATTEMPTS',
      'Maximum verification attempts reached. Please generate a new demo OTP.',
      0,
    );
  }

  const cleanOtp = params.otp.trim();
  const candidateHash = hashDemoOtp(challenge.challengeId, normalizedEmail, cleanOtp);
  if (!constantTimeHexEqual(candidateHash, challenge.otpHash)) {
    challenge.attempts += 1;
    const remainingAttempts = Math.max(0, challenge.maxAttempts - challenge.attempts);
    if (remainingAttempts <= 0) {
      demoOtpChallenges.delete(challenge.challengeId);
      throw new DemoOtpError(
        429,
        'DEMO_OTP_MAX_ATTEMPTS',
        'Maximum verification attempts reached (5/5). Please generate a new demo OTP.',
        0,
      );
    }
    throw new DemoOtpError(
      401,
      'DEMO_OTP_INCORRECT',
      `Incorrect demo OTP. ${remainingAttempts} attempt${remainingAttempts === 1 ? '' : 's'} remaining.`,
      remainingAttempts,
    );
  }

  // Single-use OTP: consume immediately upon verification
  demoOtpChallenges.delete(challenge.challengeId);

  const existingRecord = demoUserRegistry.get(normalizedEmail, nowMs);
  const nowIso = new Date(nowMs).toISOString();
  const requestedName = sanitizeText(params.displayName || challenge.displayName || '', 100);
  const uid = existingRecord?.uid || deriveDemoUserId(normalizedEmail);
  const resolvedDisplayName =
    requestedName || existingRecord?.displayName || normalizedEmail.split('@')[0] || 'Gardener';

  demoUserRegistry.set(normalizedEmail, {
    uid,
    email: normalizedEmail,
    displayName: resolvedDisplayName,
    createdAt: existingRecord?.createdAt || nowIso,
    lastLoginAt: nowIso,
  });

  const iat = Math.floor(nowMs / 1000);
  const exp = iat + DEMO_SESSION_TTL_SECONDS;
  const claims: DemoSessionTokenClaims = {
    uid,
    email: normalizedEmail,
    displayName: resolvedDisplayName,
    mode: 'demo',
    jti: crypto.randomBytes(8).toString('hex'),
    iat,
    exp,
  };
  const payloadB64 = Buffer.from(JSON.stringify(claims), 'utf8').toString('base64url');
  const sig = signDemoTokenPayload(payloadB64);

  return {
    token: `${DEMO_TOKEN_PREFIX}${payloadB64}.${sig}`,
    expiresInSeconds: DEMO_SESSION_TTL_SECONDS,
    isExistingUser: Boolean(existingRecord),
    demoMode: true,
    user: {
      id: uid,
      email: normalizedEmail,
      displayName: resolvedDisplayName,
      isDemo: true,
    },
  };
}

export function verifyDemoSessionToken(
  token: string,
  nowMs = Date.now(),
): DemoSessionTokenClaims | null {
  if (!isDemoOtpEnabled() || !token.startsWith(DEMO_TOKEN_PREFIX)) {
    return null;
  }
  const rest = token.slice(DEMO_TOKEN_PREFIX.length);
  const dotIdx = rest.indexOf('.');
  if (dotIdx <= 0 || dotIdx >= rest.length - 1) return null;

  const payloadB64 = rest.slice(0, dotIdx);
  const providedSig = rest.slice(dotIdx + 1);
  if (!payloadB64 || !providedSig || providedSig.includes('.')) return null;

  const expectedSig = signDemoTokenPayload(payloadB64);
  if (!constantTimeHexEqual(providedSig, expectedSig)) {
    return null;
  }

  try {
    const parsed = JSON.parse(
      Buffer.from(payloadB64, 'base64url').toString('utf8'),
    ) as Partial<DemoSessionTokenClaims>;
    const nowSec = Math.floor(nowMs / 1000);
    if (
      parsed.mode !== 'demo' ||
      typeof parsed.uid !== 'string' ||
      !parsed.uid.startsWith('demo_') ||
      typeof parsed.email !== 'string' ||
      !parsed.email.includes('@') ||
      typeof parsed.iat !== 'number' ||
      typeof parsed.exp !== 'number' ||
      parsed.exp <= nowSec
    ) {
      return null;
    }
    return {
      uid: parsed.uid,
      email: parsed.email,
      displayName: typeof parsed.displayName === 'string' ? parsed.displayName : '',
      mode: 'demo',
      jti: typeof parsed.jti === 'string' ? parsed.jti : '',
      iat: parsed.iat,
      exp: parsed.exp,
    };
  } catch {
    return null;
  }
}

function slugifyDemoHandle(raw: string): string {
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/^@+/, '')
    .replace(/[^a-z0-9._-]+/g, '.')
    .replace(/\.{2,}/g, '.')
    .replace(/^[._-]+|[._-]+$/g, '')
    .slice(0, 48);
  return cleaned || 'gardener';
}

export function resolveDemoIdentity(params: {
  mode?: 'login' | 'signup';
  identifier?: string;
  email?: string;
  displayName?: string;
}): { normalizedEmail: string; displayName: string } {
  const mode = params.mode === 'signup' ? 'signup' : 'login';
  const rawIdentifier = sanitizeText(params.identifier || params.email || '', 254);
  const cleanName = sanitizeText(params.displayName || '', 100);

  if (mode === 'signup' && !cleanName) {
    throw new DemoOtpError(
      400,
      'DEMO_NAME_REQUIRED',
      'Please enter a display name to create a demo account.',
    );
  }

  if (!rawIdentifier && !cleanName) {
    throw new DemoOtpError(
      400,
      'DEMO_IDENTITY_REQUIRED',
      'Please pick a demo user or enter a demo name, username, or email.',
    );
  }

  let normalizedEmail: string;
  if (rawIdentifier) {
    const emailCandidate = normalizeDemoEmail(rawIdentifier);
    if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(emailCandidate)) {
      normalizedEmail = emailCandidate;
    } else {
      normalizedEmail = `${slugifyDemoHandle(rawIdentifier)}@plantify.local`;
    }
  } else {
    normalizedEmail = `${slugifyDemoHandle(cleanName)}.demo@plantify.local`;
  }

  const fallbackName = normalizedEmail
    .split('@')[0]
    .replace(/[._-]+/g, ' ')
    .replace(/\b\w/g, (ch) => ch.toUpperCase())
    .trim();

  return {
    normalizedEmail,
    displayName: cleanName || fallbackName || 'Gardener',
  };
}

export function createInstantDemoSession(params: {
  mode?: 'login' | 'signup';
  identifier?: string;
  email?: string;
  displayName?: string;
  nowMs?: number;
}): {
  token: string;
  expiresInSeconds: number;
  isExistingUser: boolean;
  demoMode: true;
  user: {
    id: string;
    email: string;
    displayName: string;
    isDemo: true;
  };
} {
  if (!isDemoOtpEnabled()) {
    throw new DemoOtpError(
      403,
      'DEMO_MODE_DISABLED',
      'Demo mode is disabled. Please use real email or password authentication.',
    );
  }

  const nowMs = params.nowMs ?? Date.now();
  const { normalizedEmail, displayName } = resolveDemoIdentity(params);
  const existingRecord = demoUserRegistry.get(normalizedEmail, nowMs);
  const nowIso = new Date(nowMs).toISOString();
  const uid = existingRecord?.uid || deriveDemoUserId(normalizedEmail);
  const resolvedDisplayName =
    sanitizeText(params.displayName || '', 100) || existingRecord?.displayName || displayName;

  demoUserRegistry.set(normalizedEmail, {
    uid,
    email: normalizedEmail,
    displayName: resolvedDisplayName,
    createdAt: existingRecord?.createdAt || nowIso,
    lastLoginAt: nowIso,
  });

  const iat = Math.floor(nowMs / 1000);
  const exp = iat + DEMO_SESSION_TTL_SECONDS;
  const claims: DemoSessionTokenClaims = {
    uid,
    email: normalizedEmail,
    displayName: resolvedDisplayName,
    mode: 'demo',
    jti: crypto.randomBytes(8).toString('hex'),
    iat,
    exp,
  };
  const payloadB64 = Buffer.from(JSON.stringify(claims), 'utf8').toString('base64url');
  const sig = signDemoTokenPayload(payloadB64);

  return {
    token: `${DEMO_TOKEN_PREFIX}${payloadB64}.${sig}`,
    expiresInSeconds: DEMO_SESSION_TTL_SECONDS,
    isExistingUser: Boolean(existingRecord),
    demoMode: true,
    user: {
      id: uid,
      email: normalizedEmail,
      displayName: resolvedDisplayName,
      isDemo: true,
    },
  };
}

export function resetDemoOtpStateForTests(): void {
  demoOtpChallenges.clear();
  demoUserRegistry.clear();
}
