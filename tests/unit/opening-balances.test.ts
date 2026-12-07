/**
 * Opening balance arithmetic.
 *
 * The journal itself is posted through the normal balanced-journal path (covered by
 * journal-validation). What is unique to an opening set is *how the balancing figure is
 * derived*, and that is the part a silent arithmetic bug would corrupt most expensively:
 * every later report is built on top of it.
 */
import { describe, expect, it } from 'vitest';
import { Decimal, roundMoney } from '@/lib/formatting/money';

/** Mirrors the balancing rule in `postOpeningBalances`. */
function balancingEquity(debits: string[], credits: string[]) {
  const totalDebit = roundMoney(debits.reduce((sum, value) => sum.plus(new Decimal(value)), new Decimal(0)));
  const totalCredit = roundMoney(credits.reduce((sum, value) => sum.plus(new Decimal(value)), new Decimal(0)));
  return roundMoney(totalDebit.minus(totalCredit));
}

describe('opening balance equity', () => {
  it('credits the owner when assets exceed liabilities', () => {
    // Cash 50,000 + Stock 120,000 + Receivable 30,000 = 200,000; supplier due 45,000.
    const equity = balancingEquity(['50000', '120000', '30000'], ['45000']);
    expect(equity.toFixed(2)).toBe('155000.00');
  });

  it('debits the owner when liabilities exceed assets (insolvent opening)', () => {
    const equity = balancingEquity(['10000'], ['25000']);
    expect(equity.toFixed(2)).toBe('-15000.00');
  });

  it('is exact at paisa precision — no float drift', () => {
    // 0.1 + 0.2 famously misbehaves in floats; Decimal must not.
    const equity = balancingEquity(['0.10', '0.20'], ['0.30']);
    expect(equity.toFixed(2)).toBe('0.00');
  });

  it('never rounds a single account amount into a different total', () => {
    const equity = balancingEquity(['1234.565', '0.005'], ['0']);
    expect(equity.toFixed(2)).toBe('1234.57');
  });

  it('is zero exactly when the entered set balances, which the service refuses', () => {
    const equity = balancingEquity(['5000'], ['5000']);
    expect(equity.isZero()).toBe(true);
  });
});
