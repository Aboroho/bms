/**
 * Parsing helpers for URL search params in server components.
 * Kept in one place so every list page validates the same way and never trusts the URL.
 */
export const DEFAULT_PAGE_SIZE = 25;

export function getInt(params: Record<string, string | string[] | undefined>, key: string, fallback: number, bounds?: { min?: number; max?: number }) {
  const raw = params[key];
  const value = Array.isArray(raw) ? raw[0] : raw;
  const parsed = value ? Number.parseInt(value, 10) : NaN;
  if (!Number.isFinite(parsed)) return fallback;
  const min = bounds?.min ?? Number.NEGATIVE_INFINITY;
  const max = bounds?.max ?? Number.POSITIVE_INFINITY;
  return Math.min(Math.max(parsed, min), max);
}

export function getString(params: Record<string, string | string[] | undefined>, key: string): string | undefined {
  const raw = params[key];
  const value = Array.isArray(raw) ? raw[0] : raw;
  const trimmed = value?.trim();
  return trimmed ? trimmed : undefined;
}

export function getEnum<T extends string>(
  params: Record<string, string | string[] | undefined>,
  key: string,
  allowed: readonly T[],
): T | undefined {
  const value = getString(params, key);
  return value && (allowed as readonly string[]).includes(value) ? (value as T) : undefined;
}

export function getBool(params: Record<string, string | string[] | undefined>, key: string): boolean {
  const value = getString(params, key);
  return value === '1' || value === 'true' || value === 'yes';
}

export function getDateRange(params: Record<string, string | string[] | undefined>) {
  return { from: getString(params, 'from'), to: getString(params, 'to') };
}

/** Page → offset conversion with a hard cap so deep pagination cannot be used to scan. */
export function pageToSkip(page: number, pageSize: number): number {
  return (Math.min(page, 2000) - 1) * pageSize;
}
