/**
 * Date helpers. All datetimes are stored in UTC; business-day boundaries are derived in
 * the configured business timezone (default Asia/Dhaka, UTC+6, no DST).
 *
 * NOTE: this module is imported by client components (relative timestamps, date inputs),
 * so it must not import `server-only` configuration. It reads the single public timezone
 * variable directly instead.
 */
export const BUSINESS_TZ = process.env.NEXT_PUBLIC_BUSINESS_TIMEZONE ?? process.env.BUSINESS_TIMEZONE ?? 'Asia/Dhaka';

export function startOfDay(date: Date = new Date(), tz = BUSINESS_TZ): Date {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: tz,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? 0);
  const y = get('year');
  const m = get('month');
  const d = get('day');
  // Offset of the timezone at this instant
  const offsetMinutes = tzOffsetMinutes(date, tz);
  return new Date(Date.UTC(y, m - 1, d, 0, 0, 0) - offsetMinutes * 60_000);
}

export function endOfDay(date: Date = new Date(), tz = BUSINESS_TZ): Date {
  const start = startOfDay(date, tz);
  return new Date(start.getTime() + 24 * 60 * 60 * 1000 - 1);
}

export function tzOffsetMinutes(date: Date, tz: string): number {
  const dtf = new Intl.DateTimeFormat('en-US', {
    timeZone: tz,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
  const parts = dtf.formatToParts(date);
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? 0);
  const asUtc = Date.UTC(get('year'), get('month') - 1, get('day'), get('hour'), get('minute'));
  return (asUtc - date.getTime()) / 60_000;
}

export function formatDate(date: Date | string | null | undefined, tz = BUSINESS_TZ): string {
  if (!date) return '—';
  const d = typeof date === 'string' ? new Date(date) : date;
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: tz,
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  }).format(d);
}

export function formatDateTime(date: Date | string | null | undefined, tz = BUSINESS_TZ): string {
  if (!date) return '—';
  const d = typeof date === 'string' ? new Date(date) : date;
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: tz,
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  }).format(d);
}

export function formatRelative(date: Date | string | null | undefined): string {
  if (!date) return '—';
  const d = typeof date === 'string' ? new Date(date) : date;
  const diffMs = Date.now() - d.getTime();
  const mins = Math.round(diffMs / 60000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.round(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.round(hours / 24);
  if (days < 30) return `${days}d ago`;
  return formatDate(d);
}

export function addDays(date: Date, days: number): Date {
  return new Date(date.getTime() + days * 24 * 60 * 60 * 1000);
}

export function subDays(date: Date, days: number): Date {
  return addDays(date, -days);
}

/** Short date without the year — for dense tables ("07 Dec"). */
export function formatDayShort(date: Date | string | null | undefined, tz = BUSINESS_TZ): string {
  if (!date) return '—';
  const d = typeof date === 'string' ? new Date(date) : date;
  return new Intl.DateTimeFormat('en-GB', { timeZone: tz, day: '2-digit', month: 'short' }).format(d);
}

/** Day + time, used in activity feeds and audit columns ("07 Dec, 14:30"). */
export function formatStamp(date: Date | string | null | undefined, tz = BUSINESS_TZ): string {
  if (!date) return '—';
  const d = typeof date === 'string' ? new Date(date) : date;
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: tz,
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).format(d);
}

/** Long form for headers ("Sunday, 7 December 2026"). */
export function formatLongDate(date: Date = new Date(), tz = BUSINESS_TZ): string {
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: tz,
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  }).format(date);
}

/**
 * yyyy-mm-dd in business timezone — the key format used for daily grouping and for
 * <input type="date"> values.
 */
export function toDateInput(date: Date = new Date(), tz = BUSINESS_TZ): string {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(date);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? '';
  return `${get('year')}-${get('month')}-${get('day')}`;
}

/** Parse a yyyy-mm-dd string as the start of that day in the business timezone. */
export function parseDateInput(value: string | null | undefined): Date | null {
  if (!value) return null;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const [y, m, d] = value.split('-').map(Number);
  const offset = tzOffsetMinutes(new Date(Date.UTC(y, m - 1, d, 12)), BUSINESS_TZ);
  return new Date(Date.UTC(y, m - 1, d, 0, 0, 0) - offset * 60_000);
}

export function periodKey(date: Date = new Date(), tz = BUSINESS_TZ): string {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit' }).formatToParts(date);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? '';
  return `${get('year')}-${get('month')}`;
}

export function monthName(date: Date = new Date(), tz = BUSINESS_TZ): string {
  return new Intl.DateTimeFormat('en-GB', { timeZone: tz, month: 'long', year: 'numeric' }).format(date);
}
