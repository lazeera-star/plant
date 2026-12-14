import type { SupportedLanguage } from '../types.ts';

/**
 * Formats an internal 'HH:MM' 24-hour time string into a clear 12-hour AM/PM string
 * (e.g. '00:00' -> '12:00 AM', '07:30' -> '7:30 AM', '12:00' -> '12:00 PM', '22:30' -> '10:30 PM').
 * Internal scheduling, sorting, and <input type="time"> values still use 'HH:MM'.
 */
export function formatTime12h(
  hhmm?: string | null,
  _language: SupportedLanguage = 'en',
): string {
  const raw = String(hhmm || '').trim();
  if (!raw) return '7:30 AM';

  // If already formatted with AM/PM, normalize spacing/case cleanly
  const already12h = /^(\d{1,2}):(\d{2})\s*(am|pm)$/i.exec(raw);
  if (already12h) {
    const h = Number(already12h[1]);
    const m = already12h[2];
    const suffix = already12h[3].toUpperCase();
    return `${h}:${m} ${suffix}`;
  }

  const match = /^(\d{1,2}):(\d{2})(?::\d{2})?$/.exec(raw);
  if (!match) return raw;

  let hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (!Number.isFinite(hours) || !Number.isFinite(minutes) || minutes < 0 || minutes > 59) {
    return raw;
  }
  if (hours === 24 && minutes === 0) {
    hours = 0;
  }
  if (hours < 0 || hours > 23) return raw;

  const suffix = hours >= 12 ? 'PM' : 'AM';
  const hour12 = hours % 12 || 12;
  return `${hour12}:${String(minutes).padStart(2, '0')} ${suffix}`;
}

/**
 * Formats a start/end 'HH:MM' pair as a clear 12-hour AM/PM range.
 */
export function formatTimeRange12h(
  startHHMM?: string | null,
  endHHMM?: string | null,
  language: SupportedLanguage = 'en',
): string {
  return `${formatTime12h(startHHMM, language)} – ${formatTime12h(endHHMM, language)}`;
}

/**
 * Formats an ISO string, epoch ms, or Date into a 12-hour AM/PM clock time.
 */
export function formatDateTime12h(
  value?: string | number | Date | null,
  _language: SupportedLanguage = 'en',
  fallback = '',
): string {
  if (value === null || value === undefined || value === '') return fallback;
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return fallback;

  try {
    return new Intl.DateTimeFormat('en-US', {
      hour: 'numeric',
      minute: '2-digit',
      hour12: true,
    })
      .format(date)
      .replace(/\u202f/g, ' ');
  } catch {
    const h = date.getHours();
    const m = date.getMinutes();
    const suffix = h >= 12 ? 'PM' : 'AM';
    const hour12 = h % 12 || 12;
    return `${hour12}:${String(m).padStart(2, '0')} ${suffix}`;
  }
}

/**
 * Axis ticks for the daily availability timeline in 12-hour AM/PM format.
 */
export function formatHourTickLabels12h(_language: SupportedLanguage = 'en'): readonly string[] {
  return ['12 AM', '6 AM', '12 PM', '6 PM', '12 AM'];
}
