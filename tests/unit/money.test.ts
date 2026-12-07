import { describe, expect, it } from 'vitest';
import {
  allocateProportionally,
  formatMoney,
  formatQty,
  moneyEquals,
  roundCost,
  roundMoney,
  roundQty,
  toDecimal,
} from '@/lib/formatting/money';

describe('rounding policy', () => {
  it('rounds money half-up to the paisa', () => {
    expect(roundMoney('10.005').toFixed(2)).toBe('10.01');
    expect(roundMoney('10.004').toFixed(2)).toBe('10.00');
    expect(roundMoney('0.015').toFixed(2)).toBe('0.02');
    expect(roundMoney('-0.015').toFixed(2)).toBe('-0.02');
  });

  it('keeps four decimals on unit cost so weighted averages do not drift', () => {
    expect(roundCost('1.00005').toFixed(4)).toBe('1.0001');
    expect(roundCost('3.33333').toFixed(4)).toBe('3.3333');
  });

  it('keeps three decimals on quantities', () => {
    expect(roundQty('1.23456').toFixed(3)).toBe('1.235');
  });

  it('treats null, undefined and empty strings as zero', () => {
    expect(toDecimal(null).toFixed(2)).toBe('0.00');
    expect(toDecimal(undefined).toFixed(2)).toBe('0.00');
    expect(toDecimal('').toFixed(2)).toBe('0.00');
  });

  it('compares money after rounding, not on raw floats', () => {
    expect(moneyEquals('0.1', '0.10')).toBe(true);
    expect(moneyEquals('1.004', '1.00')).toBe(true);
    expect(moneyEquals('1.006', '1.00')).toBe(false);
    // The classic float trap must not leak into the ledger.
    expect(moneyEquals('0.1', 0.1 + 0.2 - 0.2)).toBe(true);
  });
});

describe('proportional allocation (largest remainder)', () => {
  it('always allocates exactly the total — no paisa created or lost', () => {
    const parts = allocateProportionally('100.00', ['1', '1', '1']);
    const sum = parts.reduce((acc, part) => acc.plus(part), toDecimal(0));
    expect(sum.toFixed(2)).toBe('100.00');
    expect(parts.map((part) => part.toFixed(2))).toEqual(['33.34', '33.33', '33.33']);
  });

  it('allocates by weight when weights differ', () => {
    const parts = allocateProportionally('100.00', ['75', '25']);
    expect(parts.map((part) => part.toFixed(2))).toEqual(['75.00', '25.00']);
  });

  it('handles a zero total and empty weights', () => {
    expect(allocateProportionally('0.00', ['5', '5']).map((part) => part.toFixed(2))).toEqual(['0.00', '0.00']);
    expect(allocateProportionally('10.00', [])).toEqual([]);
  });

  it('splits evenly when every weight is zero', () => {
    const parts = allocateProportionally('10.00', ['0', '0', '0', '0']);
    const sum = parts.reduce((acc, part) => acc.plus(part), toDecimal(0));
    expect(sum.toFixed(2)).toBe('10.00');
    expect(parts.map((part) => part.toFixed(2))).toEqual(['2.50', '2.50', '2.50', '2.50']);
  });

  it('copes with odd totals that cannot divide cleanly', () => {
    const parts = allocateProportionally('0.03', ['1', '1']);
    expect(parts.reduce((acc, part) => acc.plus(part), toDecimal(0)).toFixed(2)).toBe('0.03');
  });
});

describe('formatting', () => {
  it('formats money with two decimals', () => {
    expect(formatMoney('1234.5')).toContain('1,234.50');
    expect(formatMoney(null)).toContain('0.00');
  });

  it('drops trailing zeros on quantities', () => {
    expect(formatQty('2.000')).toBe('2');
    expect(formatQty('2.500')).toBe('2.5');
  });
});
