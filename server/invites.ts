import { sanitizeText } from './security.ts';

export class BetaInviteError extends Error {
  readonly statusCode: number;
  readonly code: string;

  constructor(statusCode: number, code: string, message: string) {
    super(message);
    this.name = 'BetaInviteError';
    this.statusCode = statusCode;
    this.code = code;
  }
}

interface SupabaseAnonConfig {
  url: string;
  anonKey: string;
}

/**
 * Uses only public SUPABASE_URL + SUPABASE_ANON_KEY (never a service role key).
 * Invite validation and redemption run through tightly scoped RLS / RPC functions in docs/BETA.sql.
 */
function requireSupabaseAnonConfig(): SupabaseAnonConfig {
  const url = (process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || '')
    .trim()
    .replace(/\/+$/, '');
  const anonKey = (process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY || '').trim();
  if (!url || !anonKey || !/^https?:\/\//i.test(url)) {
    throw new BetaInviteError(
      503,
      'SUPABASE_NOT_CONFIGURED',
      'Sign-up is temporarily unavailable because Supabase is not configured.',
    );
  }
  return { url, anonKey };
}

export function normalizeInviteCode(raw: string): string {
  return sanitizeText(raw, 64)
    .toUpperCase()
    .replace(/\s+/g, '');
}

/**
 * Verifies on the server whether an invite code exists and is unused via
 * Supabase RPC `check_beta_invite_code(p_code text)`.
 */
export async function verifyBetaInviteCode(params: {
  inviteCode: string;
  fetcher?: typeof fetch;
}): Promise<boolean> {
  const code = normalizeInviteCode(params.inviteCode);
  if (code.length < 4 || code.length > 64) {
    return false;
  }

  const cfg = requireSupabaseAnonConfig();
  const doFetch = params.fetcher ?? fetch;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);
  try {
    const resp = await doFetch(`${cfg.url}/rest/v1/rpc/check_beta_invite_code`, {
      method: 'POST',
      headers: {
        apikey: cfg.anonKey,
        Authorization: `Bearer ${cfg.anonKey}`,
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({ p_code: code }),
      signal: controller.signal,
    });

    if (!resp.ok) {
      if (resp.status === 404) {
        throw new BetaInviteError(
          503,
          'INVITES_NOT_INITIALIZED',
          'Closed-beta invites are not set up yet. Run docs/BETA.sql in Supabase.',
        );
      }
      throw new BetaInviteError(
        502,
        'INVITE_CHECK_FAILED',
        'Unable to verify invite code right now. Please try again.',
      );
    }

    const payload = (await resp.json().catch(() => null)) as boolean | { valid?: boolean } | null;
    if (typeof payload === 'boolean') {
      return payload;
    }
    if (payload && typeof payload === 'object' && typeof payload.valid === 'boolean') {
      return payload.valid;
    }
    return false;
  } catch (err) {
    if (err instanceof BetaInviteError) throw err;
    throw new BetaInviteError(
      502,
      'INVITE_CHECK_FAILED',
      'Unable to verify invite code right now. Please try again.',
    );
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Atomically marks a beta invite code as used by the authenticated caller (`auth.uid()`)
 * via Supabase RPC `redeem_beta_invite_code(p_code text)`.
 */
export async function redeemBetaInviteCode(params: {
  inviteCode: string;
  authHeader?: string;
  fetcher?: typeof fetch;
}): Promise<{ redeemed: boolean }> {
  const code = normalizeInviteCode(params.inviteCode);
  if (code.length < 4 || code.length > 64) {
    throw new BetaInviteError(400, 'INVALID_INVITE_CODE', 'Please provide a valid invite code.');
  }

  const auth = (params.authHeader || '').trim();
  if (!auth.startsWith('Bearer ')) {
    throw new BetaInviteError(401, 'UNAUTHORIZED', 'Authentication required to redeem an invite code.');
  }

  const cfg = requireSupabaseAnonConfig();
  const doFetch = params.fetcher ?? fetch;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);
  try {
    const resp = await doFetch(`${cfg.url}/rest/v1/rpc/redeem_beta_invite_code`, {
      method: 'POST',
      headers: {
        apikey: cfg.anonKey,
        Authorization: auth,
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({ p_code: code }),
      signal: controller.signal,
    });

    if (!resp.ok) {
      if (resp.status === 401 || resp.status === 403) {
        throw new BetaInviteError(401, 'UNAUTHORIZED', 'Please sign in again to redeem your invite code.');
      }
      throw new BetaInviteError(
        502,
        'INVITE_REDEEM_FAILED',
        'Unable to record invite redemption right now.',
      );
    }

    const payload = (await resp.json().catch(() => false)) as boolean;
    return { redeemed: Boolean(payload) };
  } catch (err) {
    if (err instanceof BetaInviteError) throw err;
    throw new BetaInviteError(
      502,
      'INVITE_REDEEM_FAILED',
      'Unable to record invite redemption right now.',
    );
  } finally {
    clearTimeout(timer);
  }
}

export interface BetaSignupResult {
  needsEmailConfirmation: boolean;
  inviteRedeemed: boolean;
  session?: {
    access_token: string;
    refresh_token: string;
  };
  user?: {
    id: string;
    email: string;
  };
}

/**
 * Public email sign-up (invite code no longer required):
 * Creates the account directly through Supabase Auth `/auth/v1/signup` (using anon key).
 */
export async function signUpWithBetaInvite(params: {
  email: string;
  password: string;
  displayName: string;
  inviteCode?: string;
  fetcher?: typeof fetch;
}): Promise<BetaSignupResult> {
  const code = params.inviteCode ? normalizeInviteCode(params.inviteCode) : '';
  const cfg = requireSupabaseAnonConfig();
  const doFetch = params.fetcher ?? fetch;
  const cleanName = sanitizeText(params.displayName, 100);
  const cleanEmail = params.email.trim().toLowerCase();

  const signupController = new AbortController();
  const signupTimer = setTimeout(() => signupController.abort(), 8000);
  let resp: Response;
  try {
    resp = await doFetch(`${cfg.url}/auth/v1/signup`, {
      method: 'POST',
      headers: {
        apikey: cfg.anonKey,
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({
        email: cleanEmail,
        password: params.password,
        data: {
          ...(cleanName ? { full_name: cleanName } : {}),
          ...(code ? { invite_code: code } : {}),
        },
      }),
      signal: signupController.signal,
    });
  } catch (err) {
    if (err instanceof Error && (err.name === 'AbortError' || err.name === 'TimeoutError')) {
      throw new BetaInviteError(504, 'SIGNUP_TIMEOUT', 'Sign-up timed out. Please try again.');
    }
    throw new BetaInviteError(502, 'SIGNUP_FAILED', 'Unable to reach authentication service right now.');
  } finally {
    clearTimeout(signupTimer);
  }

  const payload = (await resp.json().catch(() => null)) as {
    access_token?: string;
    refresh_token?: string;
    user?: { id?: string; email?: string };
    id?: string;
    email?: string;
    msg?: string;
    error_description?: string;
    message?: string;
  } | null;

  if (!resp.ok) {
    const msg =
      payload?.msg ||
      payload?.error_description ||
      payload?.message ||
      'Unable to create account. Please check your details and try again.';
    throw new BetaInviteError(resp.status >= 400 && resp.status < 500 ? resp.status : 400, 'SIGNUP_FAILED', msg);
  }

  const accessToken = typeof payload?.access_token === 'string' ? payload.access_token : '';
  const refreshToken = typeof payload?.refresh_token === 'string' ? payload.refresh_token : '';
  const userId = payload?.user?.id || payload?.id || '';
  const userEmail = payload?.user?.email || payload?.email || cleanEmail;

  return {
    needsEmailConfirmation: !accessToken,
    inviteRedeemed: false,
    ...(accessToken && refreshToken
      ? {
          session: {
            access_token: accessToken,
            refresh_token: refreshToken,
          },
        }
      : {}),
    ...(userId ? { user: { id: userId, email: userEmail } } : {}),
  };
}

export type BetaAuthorizationReason =
  | 'public_access'
  | 'email_signup'
  | 'existing_profile'
  | 'existing_plants'
  | 'invite_redeemed'
  | 'invite_required';

async function hasExistingUserRow(params: {
  cfg: SupabaseAnonConfig;
  authHeader: string;
  table: 'profiles' | 'plants';
  filterQuery: string;
  fetcher: typeof fetch;
}): Promise<boolean> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);
  try {
    const resp = await params.fetcher(
      `${params.cfg.url}/rest/v1/${params.table}?${params.filterQuery}&select=id&limit=1`,
      {
        method: 'GET',
        headers: {
          apikey: params.cfg.anonKey,
          Authorization: params.authHeader,
          Accept: 'application/json',
        },
        signal: controller.signal,
      },
    );
    if (!resp.ok) {
      throw new BetaInviteError(
        503,
        'BETA_CHECK_UNAVAILABLE',
        'Unable to verify account status right now. Please try again.',
      );
    }
    const rows = (await resp.json().catch(() => null)) as unknown;
    return Array.isArray(rows) && rows.length > 0;
  } catch (err) {
    if (err instanceof BetaInviteError) throw err;
    throw new BetaInviteError(
      503,
      'BETA_CHECK_UNAVAILABLE',
      'Unable to verify account status right now. Please try again.',
    );
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Public access mode: invite codes are no longer required for email or OAuth sign-in.
 * Preserves profile/plant checks if explicitly queried, always authorizing authenticated users.
 */
export async function checkUserBetaAuthorization(params: {
  userId: string;
  authHeader?: string;
  userMetaInviteCode?: string;
  isOAuthUser?: boolean;
  fetcher?: typeof fetch;
}): Promise<{ authorized: boolean; reason: BetaAuthorizationReason }> {
  void hasExistingUserRow;
  if (!params.isOAuthUser) {
    return { authorized: true, reason: 'email_signup' };
  }
  return { authorized: true, reason: 'public_access' };
}

/**
 * Redeems a closed-beta invite code for an authenticated OAuth user and ensures
 * their `public.profiles` row exists so subsequent Google sign-ins proceed directly.
 */
export async function authorizeOAuthUserWithInvite(params: {
  userId: string;
  authHeader?: string;
  inviteCode: string;
  displayName?: string;
  fetcher?: typeof fetch;
}): Promise<{ authorized: boolean; inviteRedeemed: boolean }> {
  const auth = (params.authHeader || '').trim();
  if (!auth.startsWith('Bearer ')) {
    throw new BetaInviteError(401, 'UNAUTHORIZED', 'Authentication required to activate invite code.');
  }

  const redeemRes = await redeemBetaInviteCode({
    inviteCode: params.inviteCode,
    authHeader: auth,
    fetcher: params.fetcher,
  });

  if (!redeemRes.redeemed) {
    throw new BetaInviteError(
      403,
      'INVALID_INVITE_CODE',
      'That invite code is invalid or has already been used.',
    );
  }

  const cfg = requireSupabaseAnonConfig();
  const doFetch = params.fetcher ?? fetch;
  const cleanName = sanitizeText(params.displayName || '', 100);
  const nowIso = new Date().toISOString();

  const tryCreateProfile = async (includeFullName: boolean) => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    try {
      return await doFetch(`${cfg.url}/rest/v1/profiles?on_conflict=id`, {
        method: 'POST',
        headers: {
          apikey: cfg.anonKey,
          Authorization: auth,
          'Content-Type': 'application/json',
          Prefer: 'resolution=merge-duplicates,return=minimal',
        },
        body: JSON.stringify(
          includeFullName
            ? {
                id: params.userId,
                full_name: cleanName,
                caretaker_name: '',
                caretaker_phone: '',
                updated_at: nowIso,
              }
            : {
                id: params.userId,
                caretaker_name: '',
                caretaker_phone: '',
                updated_at: nowIso,
              },
        ),
        signal: controller.signal,
      });
    } finally {
      clearTimeout(timer);
    }
  };

  try {
    const first = await tryCreateProfile(true);
    if (!first.ok && first.status === 400) {
      await tryCreateProfile(false).catch(() => {});
    }
  } catch {
    // Non-fatal: client syncProfileOnLogin will also create the profile once authorized
  }

  return { authorized: true, inviteRedeemed: true };
}

/**
 * Safely cleans up a brand-new unauthorized OAuth registration when the user cancels
 * before redeeming an invite code. Never deletes accounts that already have profile or plant data.
 */
export async function cancelUnauthorizedOAuthSignup(params: {
  userId: string;
  authHeader?: string;
  fetcher?: typeof fetch;
}): Promise<{ deleted: boolean }> {
  const auth = (params.authHeader || '').trim();
  if (!auth.startsWith('Bearer ')) {
    throw new BetaInviteError(401, 'UNAUTHORIZED', 'Authentication required.');
  }

  const status = await checkUserBetaAuthorization({
    userId: params.userId,
    authHeader: auth,
    isOAuthUser: true,
    fetcher: params.fetcher,
  });

  if (status.authorized) {
    throw new BetaInviteError(
      409,
      'ALREADY_AUTHORIZED',
      'This account is already authorized and cannot be cancelled as a pending beta signup.',
    );
  }

  const cfg = requireSupabaseAnonConfig();
  const doFetch = params.fetcher ?? fetch;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);
  try {
    const resp = await doFetch(`${cfg.url}/rest/v1/rpc/delete_my_account`, {
      method: 'POST',
      headers: {
        apikey: cfg.anonKey,
        Authorization: auth,
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({}),
      signal: controller.signal,
    });
    if (resp.status === 404) {
      return { deleted: false };
    }
    return { deleted: resp.ok };
  } catch {
    return { deleted: false };
  } finally {
    clearTimeout(timer);
  }
}
