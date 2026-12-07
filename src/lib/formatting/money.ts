/**
 * Money & quantity helpers.
 *
 * All monetary arithmetic in the application goes through Prisma.Decimal (decimal.js)
 * — never floating point. These helpers centralise rounding policy so that inventory
 * valuation, journals and reports agree to the paisa.
 */
import { Prisma } from '@prisma/client';

export type DecimalLike = Prisma.Decimal | string | number;

export const Decimal = Prisma.Decimal;

export function toDecimal(value: DecimalLike | null | undefined): Prisma.Decimal {
  if (value === null || value === undefined || value === '') return new Prisma.Decimal(0);
  return new Prisma.Decimal(value as Prisma.Decimal.Value);
}

/** Money is stored with 2 decimals; round half-up (commercial rounding). */
export function roundMoney(value: DecimalLike): Prisma.Decimal {
  return toDecimal(value).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
}

/** Unit costs keep 4 decimals so weighted averages do not drift. */
export function roundCost(value: DecimalLike): Prisma.Decimal {
  return toDecimal(value).toDecimalPlaces(4, Prisma.Decimal.ROUND_HALF_UP);
}

/** Quantities keep 3 decimals. */
export function roundQty(value: DecimalLike): Prisma.Decimal {
  return toDecimal(value).toDecimalPlaces(3, Prisma.Decimal.ROUND_HALF_UP);
}

export function add(...values: DecimalLike[]): Prisma.Decimal {
  return values.reduce<Prisma.Decimal>((acc, v) => acc.plus(toDecimal(v)), new Prisma.Decimal(0));
}

export function sum(values: DecimalLike[]): Prisma.Decimal {
  return add(...values);
}

export function moneyEquals(a: DecimalLike, b: DecimalLike): boolean {
  return roundMoney(a).equals(roundMoney(b));
}

/**
 * Allocate a total across weights using the largest-remainder method so that the parts
 * add up exactly to the total (used for proportional order-discount allocation).
 */
export function allocateProportionally(
  total: DecimalLike,
  weights: DecimalLike[],
  round: (v: DecimalLike) => Prisma.Decimal = roundMoney,
): Prisma.Decimal[] {
  const totalRounded = round(total);
  const w = weights.map((x) => toDecimal(x));
  const weightSum = w.reduce<Prisma.Decimal>((a, b) => a.plus(b), new Prisma.Decimal(0));
  if (w.length === 0) return [];
  if (weightSum.isZero()) {
    // Even split with remainder to the first lines
    const base = totalRounded.dividedBy(w.length).toDecimalPlaces(2, Prisma.Decimal.ROUND_DOWN);
    const parts = w.map(() => base);
    let remainder = totalRounded.minus(base.times(w.length));
    for (let i = 0; i < parts.length && !remainder.isZero(); i++) {
      const step = remainder.greaterThan(0) ? '0.01' : '-0.01';
      parts[i] = parts[i].plus(step);
      remainder = remainder.minus(step);
    }
    return parts;
  }

  const exact = w.map((weight) => totalRounded.times(weight).dividedBy(weightSum));
  const floored = exact.map((v) => v.toDecimalPlaces(2, Prisma.Decimal.ROUND_DOWN));
  const allocated = floored.reduce<Prisma.Decimal>((a, b) => a.plus(b), new Prisma.Decimal(0));
  let remainder = totalRounded.minus(allocated);
  const remainders = exact.map((v, i) => ({ i, frac: v.minus(floored[i]) }));
  remainders.sort((a, b) => (b.frac.greaterThan(a.frac) ? 1 : b.frac.equals(a.frac) ? a.i - b.i : -1));
  let idx = 0;
  while (!remainder.isZero() && idx < remainders.length * 100) {
    const target = remainders[idx % remainders.length].i;
    const step = remainder.greaterThan(0) ? '0.01' : '-0.01';
    floored[target] = floored[target].plus(step);
    remainder = remainder.minus(step);
    idx++;
  }
  return floored.map((v) => round(v));
}

const CURRENCY_SYMBOLS: Record<string, string> = { BDT: '৳', USD: '$', EUR: '€', INR: '₹' };

export function formatMoney(
  value: DecimalLike | null | undefined,
  currency = 'BDT',
  options: { withSymbol?: boolean; locale?: string } = {},
): string {
  const { withSymbol = true, locale = 'en-BD' } = options;
  const amount = roundMoney(toDecimal(value));
  const formatted = amount.toNumber().toLocaleString(locale, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  return withSymbol ? `${CURRENCY_SYMBOLS[currency] ?? currency + ' '}${formatted}` : formatted;
}

export function formatQty(value: DecimalLike | null | undefined): string {
  const qty = roundQty(toDecimal(value));
  const asNumber = qty.toNumber();
  return Number.isInteger(asNumber) ? String(asNumber) : asNumber.toFixed(3).replace(/0+$/, '').replace(/\.$/, '');
}

/** Compact display for dashboards (৳1.2L / ৳3.4M style is avoided intentionally). */
export function formatCompactMoney(value: DecimalLike | null | undefined, currency = 'BDT'): string {
  const n = roundMoney(toDecimal(value)).toNumber();
  const symbol = CURRENCY_SYMBOLS[currency] ?? '';
  const abs = Math.abs(n);
  if (abs >= 10_000_000) return `${symbol}${(n / 10_000_000).toFixed(2)}Cr`;
  if (abs >= 100_000) return `${symbol}${(n / 100_000).toFixed(2)}L`;
  if (abs >= 1_000) return `${symbol}${(n / 1_000).toFixed(1)}K`;
  return `${symbol}${n.toFixed(0)}`;
}
