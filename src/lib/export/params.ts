import 'server-only';
import { AppError } from '@/lib/errors/app-error';

/**
 * Query-parameter parsing for exports.
 *
 * An export is downloaded, not watched: a wrong date silently defaults could hand the owner a
 * spreadsheet covering the wrong month and look entirely plausible. So a malformed date is a
 * hard 422, never a fallback.
 */
export function getStringParam(url: URL, key: string): string | null {
  const value = url.searchParams.get(key)?.trim();
  return value ? value : null;
}

export function getDateParam(url: URL, key: string, fallback: Date, options: { endOfDay?: boolean } = {}): Date {
  const raw = getStringParam(url, key);
  if (!raw) return options.endOfDay ? new Date(new Date(fallback.getTime()).setHours(23, 59, 59, 999)) : new Date(new Date(fallback.getTime()).setHours(0, 0, 0, 0));
  if (!/^\d{4}-\d{2}-\d{2}$/.test(raw)) {
    throw AppError.validation(`"${key}" must be a date in YYYY-MM-DD form.`);
  }
  const parsed = new Date(`${raw}T${options.endOfDay ? '23:59:59.999' : '00:00:00.000'}`);
  if (Number.isNaN(parsed.getTime())) throw AppError.validation(`"${key}" is not a valid date.`);
  return parsed;
}
