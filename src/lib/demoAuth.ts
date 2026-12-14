import type { User } from '@supabase/supabase-js';
import { apiFetchJson } from './apiClient';
import type { SupabasePlantRow, SupabaseProfileRow } from './supabase';

export interface AuthRuntimeConfig {
  demoOtpEnabled: boolean;
  supabaseConfigured: boolean;
  emailOtpSupported: boolean;
  googleOAuthSupported: boolean;
}

export interface DemoOtpRequestResult {
  challengeId: string;
  email: string;
  demoOtp: string;
  expiresAt: string;
  expiresInSeconds: number;
  maxAttempts: number;
  demoMode: true;
  emailSent: false;
  notice: string;
}

export interface DemoOtpVerifyResult {
  token: string;
  expiresInSeconds: number;
  isExistingUser: boolean;
  demoMode: true;
  user: User;
}

type DemoAuthListener = (user: User | null) => void;

const DEMO_PROFILE_PREFIX = 'plantify_demo_profile_';
const DEMO_PLANTS_PREFIX = 'plantify_demo_plants_';

// Session Bearer token is kept strictly in JS memory (never localStorage/sessionStorage).
let activeDemoToken: string | null = null;
let activeDemoUser: User | null = null;
const listeners = new Set<DemoAuthListener>();

function notifyListeners(): void {
  for (const listener of listeners) {
    try {
      listener(activeDemoUser);
    } catch {
      // isolate listener errors
    }
  }
}

function buildDemoUserObject(raw: {
  id: string;
  email: string;
  displayName?: string;
}): User {
  const nowIso = new Date().toISOString();
  return {
    id: raw.id,
    aud: 'authenticated',
    role: 'authenticated',
    email: raw.email,
    email_confirmed_at: nowIso,
    phone: '',
    confirmed_at: nowIso,
    last_sign_in_at: nowIso,
    app_metadata: {
      provider: 'demo_otp',
      providers: ['demo_otp'],
    },
    user_metadata: {
      full_name: raw.displayName || '',
      is_demo: true,
    },
    identities: [],
    created_at: nowIso,
    updated_at: nowIso,
  } as User;
}

export function isDemoAuthUser(user: User | null | undefined): boolean {
  if (!user) return false;
  return (
    user.id.startsWith('demo_') ||
    user.app_metadata?.provider === 'demo_otp' ||
    Boolean(user.user_metadata?.is_demo)
  );
}

export function getActiveDemoAuthToken(): string | null {
  return activeDemoToken;
}

export function getActiveDemoUser(): User | null {
  return activeDemoUser;
}

export function subscribeDemoAuth(listener: DemoAuthListener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export async function fetchAuthConfig(): Promise<AuthRuntimeConfig> {
  return apiFetchJson<AuthRuntimeConfig>('/api/auth/config', {
    method: 'GET',
    headers: { Accept: 'application/json' },
    timeoutMs: 6000,
  });
}

export async function requestDemoOtp(params: {
  email: string;
  displayName?: string;
}): Promise<DemoOtpRequestResult> {
  return apiFetchJson<DemoOtpRequestResult>('/api/auth/demo-otp/request', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    body: JSON.stringify({
      email: params.email.trim(),
      ...(params.displayName?.trim() ? { displayName: params.displayName.trim() } : {}),
    }),
    timeoutMs: 8000,
  });
}

export async function verifyDemoOtp(params: {
  challengeId: string;
  email: string;
  otp: string;
  displayName?: string;
}): Promise<DemoOtpVerifyResult> {
  const res = await apiFetchJson<{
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
  }>('/api/auth/demo-otp/verify', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    body: JSON.stringify({
      challengeId: params.challengeId,
      email: params.email.trim(),
      otp: params.otp.trim(),
      ...(params.displayName?.trim() ? { displayName: params.displayName.trim() } : {}),
    }),
    timeoutMs: 8000,
  });

  // Preserve locally stored full_name for existing demo users across server restarts
  const existingProfile = readDemoProfileRow(res.user.id);
  const resolvedName =
    params.displayName?.trim() ||
    existingProfile?.full_name?.trim() ||
    res.user.displayName ||
    '';

  const userObj = buildDemoUserObject({
    id: res.user.id,
    email: res.user.email,
    displayName: resolvedName,
  });

  activeDemoToken = res.token;
  activeDemoUser = userObj;
  notifyListeners();

  return {
    token: res.token,
    expiresInSeconds: res.expiresInSeconds,
    isExistingUser: res.isExistingUser || Boolean(existingProfile),
    demoMode: true,
    user: userObj,
  };
}

export async function signOutDemoSession(): Promise<void> {
  const token = activeDemoToken;
  activeDemoToken = null;
  activeDemoUser = null;
  notifyListeners();

  if (token) {
    await fetch('/api/auth/demo-otp/logout', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({}),
    }).catch(() => {
      // Best-effort server revocation; memory state is already cleared
    });
  }
}

export function resetDemoAuthForTests(): void {
  activeDemoToken = null;
  activeDemoUser = null;
  listeners.clear();
}

// ---------------------------------------------------------------------------
// Demo Mode User-Scoped Persistence Helpers (no secrets, no DB changes)
// ---------------------------------------------------------------------------

function readStorage<T>(key: string, fallback: T): T {
  if (typeof window === 'undefined') return fallback;
  try {
    const raw = window.localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

function writeStorage(key: string, value: unknown): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // ignore quota errors
  }
}

export function readDemoProfileRow(uid: string): SupabaseProfileRow | null {
  return readStorage<SupabaseProfileRow | null>(`${DEMO_PROFILE_PREFIX}${uid}`, null);
}

export function syncDemoProfileRow(authUser: User): SupabaseProfileRow {
  const existing = readDemoProfileRow(authUser.id);
  const nowIso = new Date().toISOString();
  const metaName =
    typeof authUser.user_metadata?.full_name === 'string'
      ? authUser.user_metadata.full_name.trim()
      : '';
  const row: SupabaseProfileRow = {
    id: authUser.id,
    full_name: existing?.full_name?.trim() ? existing.full_name.trim() : metaName,
    caretaker_name: existing?.caretaker_name ?? '',
    caretaker_phone: existing?.caretaker_phone ?? '',
    updated_at: existing?.updated_at || nowIso,
  };
  writeStorage(`${DEMO_PROFILE_PREFIX}${authUser.id}`, row);
  return row;
}

export function saveDemoProfileCaretaker(
  uid: string,
  caretakerName: string,
  caretakerPhone: string,
): SupabaseProfileRow {
  const existing = readDemoProfileRow(uid);
  const row: SupabaseProfileRow = {
    id: uid,
    full_name: existing?.full_name ?? '',
    caretaker_name: caretakerName.trim(),
    caretaker_phone: caretakerPhone.trim(),
    updated_at: new Date().toISOString(),
  };
  writeStorage(`${DEMO_PROFILE_PREFIX}${uid}`, row);
  return row;
}

export function saveDemoProfileOwnerName(uid: string, fullName: string): SupabaseProfileRow {
  const trimmed = fullName.trim().slice(0, 100);
  const existing = readDemoProfileRow(uid);
  const row: SupabaseProfileRow = {
    id: uid,
    full_name: trimmed,
    caretaker_name: existing?.caretaker_name ?? '',
    caretaker_phone: existing?.caretaker_phone ?? '',
    updated_at: new Date().toISOString(),
  };
  writeStorage(`${DEMO_PROFILE_PREFIX}${uid}`, row);

  if (activeDemoUser && activeDemoUser.id === uid) {
    activeDemoUser = {
      ...activeDemoUser,
      user_metadata: {
        ...(activeDemoUser.user_metadata || {}),
        full_name: trimmed,
      },
    };
  }
  return row;
}

export function readDemoPlantRows(uid: string): SupabasePlantRow[] {
  const rows = readStorage<SupabasePlantRow[]>(`${DEMO_PLANTS_PREFIX}${uid}`, []);
  return Array.isArray(rows)
    ? [...rows].sort((a, b) => (a.next_due_date || '').localeCompare(b.next_due_date || ''))
    : [];
}

export function insertDemoPlantRow(
  uid: string,
  input: Omit<SupabasePlantRow, 'id' | 'created_at'>,
): SupabasePlantRow {
  const id =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? `demo_plant_${crypto.randomUUID()}`
      : `demo_plant_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const row: SupabasePlantRow = {
    ...input,
    id,
    user_id: uid,
    created_at: new Date().toISOString(),
  };
  const current = readDemoPlantRows(uid);
  writeStorage(`${DEMO_PLANTS_PREFIX}${uid}`, [...current, row]);
  return row;
}

export function updateDemoPlantRow(
  uid: string,
  plantId: string,
  patch: Partial<SupabasePlantRow>,
): SupabasePlantRow | null {
  const current = readDemoPlantRows(uid);
  let updated: SupabasePlantRow | null = null;
  const next = current.map((row) => {
    if (row.id !== plantId || row.user_id !== uid) return row;
    updated = { ...row, ...patch };
    return updated;
  });
  if (updated) {
    writeStorage(`${DEMO_PLANTS_PREFIX}${uid}`, next);
  }
  return updated;
}

export function deleteDemoPlantRow(uid: string, plantId: string): void {
  const current = readDemoPlantRows(uid);
  const next = current.filter((row) => !(row.id === plantId && row.user_id === uid));
  writeStorage(`${DEMO_PLANTS_PREFIX}${uid}`, next);
}

export function clearDemoUserStorage(uid: string): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.removeItem(`${DEMO_PROFILE_PREFIX}${uid}`);
    window.localStorage.removeItem(`${DEMO_PLANTS_PREFIX}${uid}`);
  } catch {
    // ignore storage errors
  }
}
