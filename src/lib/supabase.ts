import { createClient, type SupabaseClient, type User } from '@supabase/supabase-js';
import type { UserSchedule } from '../types.ts';

function readEnv(key: string): string {
  const metaEnv = (import.meta as unknown as { env?: Record<string, string | undefined> }).env;
  if (metaEnv && typeof metaEnv[key] === 'string') {
    return metaEnv[key]!.trim();
  }
  if (typeof process !== 'undefined' && process.env && typeof process.env[key] === 'string') {
    return process.env[key]!.trim();
  }
  return '';
}

const supabaseUrl = readEnv('VITE_SUPABASE_URL');
const supabaseAnonKey = readEnv('VITE_SUPABASE_ANON_KEY');

export const isSupabaseConfigured = Boolean(
  supabaseUrl &&
    supabaseAnonKey &&
    /^https?:\/\//i.test(supabaseUrl),
);

export const supabase: SupabaseClient | null = isSupabaseConfigured
  ? createClient(supabaseUrl, supabaseAnonKey, {
      auth: {
        autoRefreshToken: true,
        persistSession: true,
        detectSessionInUrl: true,
      },
    })
  : null;

export interface SupabaseProfileRow {
  id: string;
  full_name?: string | null;
  caretaker_name: string | null;
  caretaker_phone: string | null;
  updated_at: string | null;
}

export interface SupabasePlantRow {
  id: string;
  user_id: string;
  name: string;
  task_type: string;
  frequency_days: number;
  next_due_date: string; // YYYY-MM-DD
  completed_today: boolean;
  image_url?: string | null;
  created_at?: string | null;
}

export function requireSupabaseClient(): SupabaseClient {
  if (!supabase) {
    throw new Error(
      'Supabase is not configured. Set VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY in your environment variables.',
    );
  }
  return supabase;
}

export async function getAuthenticatedSupabaseUser(): Promise<User | null> {
  if (!supabase) return null;
  const { data, error } = await supabase.auth.getUser();
  if (error || !data.user) return null;
  return data.user;
}

export async function getSupabaseAuthHeaders(): Promise<Record<string, string>> {
  const client = requireSupabaseClient();
  const { data, error } = await client.auth.getSession();
  const token = data.session?.access_token;
  if (error || !token) {
    throw new Error('You must be signed in with Supabase to perform this action.');
  }
  return {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${token}`,
  };
}

export async function signInWithSupabaseGoogle(): Promise<void> {
  const client = requireSupabaseClient();
  const redirectTo = typeof window !== 'undefined' ? window.location.origin : undefined;
  const { error } = await client.auth.signInWithOAuth({
    provider: 'google',
    options: redirectTo ? { redirectTo } : undefined,
  });
  if (error) throw error;
}

export async function signInWithSupabaseEmail(email: string, password: string): Promise<User> {
  const client = requireSupabaseClient();
  const { data, error } = await client.auth.signInWithPassword({
    email: email.trim(),
    password,
  });
  if (error) throw error;
  if (!data.user) throw new Error('Sign-in succeeded without a user session.');
  return data.user;
}

export async function signUpWithSupabaseEmail(
  email: string,
  password: string,
  displayName: string,
): Promise<{ user: User | null; needsEmailConfirmation: boolean }> {
  const client = requireSupabaseClient();
  const { data, error } = await client.auth.signUp({
    email: email.trim(),
    password,
    options: {
      data: displayName.trim() ? { full_name: displayName.trim().slice(0, 100) } : undefined,
    },
  });
  if (error) throw error;
  return {
    user: data.user,
    needsEmailConfirmation: !data.session,
  };
}

export async function resendSupabaseConfirmation(email: string): Promise<void> {
  const client = requireSupabaseClient();
  const { error } = await client.auth.resend({
    type: 'signup',
    email: email.trim(),
  });
  if (error) throw error;
}

export async function sendSupabasePasswordReset(email: string): Promise<void> {
  const client = requireSupabaseClient();
  const redirectTo = typeof window !== 'undefined' ? window.location.origin : undefined;
  const { error } = await client.auth.resetPasswordForEmail(
    email.trim(),
    redirectTo ? { redirectTo } : undefined,
  );
  if (error) throw error;
}

export async function updateSupabasePassword(newPassword: string): Promise<void> {
  const client = requireSupabaseClient();
  const { error } = await client.auth.updateUser({ password: newPassword });
  if (error) throw error;
}

export async function updateSupabaseOwnerName(fullName: string): Promise<User | null> {
  const client = requireSupabaseClient();
  const trimmed = fullName.trim().slice(0, 100);
  const { data, error } = await client.auth.updateUser({
    data: { full_name: trimmed },
  });
  if (error) throw error;
  return data.user ?? null;
}

export async function signOutSupabase(scope: 'local' | 'global' = 'local'): Promise<void> {
  if (!supabase) return;
  const { error } = await supabase.auth.signOut({ scope });
  if (error) throw error;
}

// ---------------------------------------------------------------------------
// Local Date, Task Due Filtering & WhatsApp Caretaker Formatting Helpers
// ---------------------------------------------------------------------------

export function getLocalTodayYYYYMMDD(now: Date = new Date(), timeZone?: string): string {
  if (timeZone) {
    try {
      const parts = new Intl.DateTimeFormat('en-CA', {
        timeZone,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
      }).formatToParts(now);
      const year = parts.find((p) => p.type === 'year')?.value;
      const month = parts.find((p) => p.type === 'month')?.value;
      const day = parts.find((p) => p.type === 'day')?.value;
      if (year && month && day) {
        return `${year}-${month}-${day}`;
      }
    } catch {
      // Fallback to device local calendar date
    }
  }
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function addDaysToYYYYMMDD(dateStr: string, days: number): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr.trim());
  const baseDate = match
    ? new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]), 12, 0, 0))
    : new Date();
  baseDate.setUTCDate(baseDate.getUTCDate() + Math.round(days));
  const y = baseDate.getUTCFullYear();
  const m = String(baseDate.getUTCMonth() + 1).padStart(2, '0');
  const d = String(baseDate.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function computeNextDueDateOnDone(
  frequencyDays: number,
  today: string = getLocalTodayYYYYMMDD(),
): string {
  const safeDays = Math.max(1, Math.round(Number(frequencyDays) || 1));
  return addDaysToYYYYMMDD(today, safeDays);
}

export function filterDueTodayPlants(
  plants: SupabasePlantRow[],
  today: string = getLocalTodayYYYYMMDD(),
): SupabasePlantRow[] {
  return plants.filter(
    (plant) =>
      Boolean(plant.next_due_date) &&
      plant.next_due_date.slice(0, 10) <= today &&
      plant.completed_today === false,
  );
}

export function formatWhatsAppPhone(phone: string): string {
  const digits = String(phone || '').replace(/\D/g, '');
  if (digits.length < 10 || digits.length > 15) return '';
  return digits;
}

export function formatTaskTypeLabel(taskType: string): string {
  const normalized = String(taskType || 'watering')
    .trim()
    .replace(/_/g, ' ');
  return normalized
    .split(/\s+/)
    .filter(Boolean)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1).toLowerCase())
    .join(' ');
}

export function buildWhatsAppChecklistMessage(
  caretakerName: string,
  duePlants: SupabasePlantRow[],
  today: string = getLocalTodayYYYYMMDD(),
  ownerName?: string,
): string {
  const recipient = caretakerName.trim() || 'Caretaker';
  const cleanOwner = (ownerName || '').trim();
  const lines = [
    `Hi ${recipient}, here is today's plant care checklist (${today}):`,
    ...(cleanOwner ? [`Owner: ${cleanOwner}`] : []),
    '',
    ...duePlants.map((plant) => `- [ ] ${plant.name} (${formatTaskTypeLabel(plant.task_type)})`),
  ];
  return lines.join('\n');
}

export function buildWhatsAppShareUrl(phone: string, message: string): string | null {
  const formattedPhone = formatWhatsAppPhone(phone);
  if (!formattedPhone || !message.trim()) return null;
  return `https://wa.me/${formattedPhone}?text=${encodeURIComponent(message)}`;
}

// ---------------------------------------------------------------------------
// Default User Routine Schedule (no mock plants)
// ---------------------------------------------------------------------------

export function createDefaultSchedule(ownerId: string): UserSchedule {
  const tz =
    typeof Intl !== 'undefined'
      ? Intl.DateTimeFormat().resolvedOptions().timeZone || 'Asia/Kolkata'
      : 'Asia/Kolkata';

  return {
    ownerId,
    timezone: tz,
    reminderMethod: 'in_app',
    commuteMinutes: 20,
    quietHoursEnabled: true,
    quietHoursStart: '22:30',
    quietHoursEnd: '07:00',
    unavailableDays: [],
    weekday: {
      wakeUpTime: '06:30',
      sleepTime: '22:30',
      workStartTime: '09:00',
      workEndTime: '17:00',
      lunchStartTime: '12:30',
      lunchEndTime: '13:30',
      preferredCareStart: '07:00',
      preferredCareEnd: '08:15',
      freePeriods: [
        { id: 'wd_morn', slotType: 'free', startTime: '07:00', endTime: '08:15', label: 'Morning free time' },
        { id: 'wd_eve', slotType: 'free', startTime: '18:00', endTime: '19:30', label: 'Evening free time' },
      ],
      busyPeriods: [],
    },
    weekend: {
      wakeUpTime: '07:30',
      sleepTime: '23:00',
      workStartTime: '',
      workEndTime: '',
      lunchStartTime: '13:00',
      lunchEndTime: '14:00',
      preferredCareStart: '08:30',
      preferredCareEnd: '10:30',
      freePeriods: [
        { id: 'we_morn', slotType: 'free', startTime: '08:30', endTime: '11:00', label: 'Weekend morning' },
      ],
      busyPeriods: [],
    },
  };
}

