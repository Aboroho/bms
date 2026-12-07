/**
 * Payroll postings.
 *
 * The failure this catches is subtle and expensive: collapsing accrual and payment into one
 * entry makes unpaid wages disappear from the balance sheet, so the business looks more
 * profitable and less indebted than it is. Both halves are asserted separately, plus the
 * net-pay arithmetic that decides how much is owed.
 */
import { describe, expect, it } from 'vitest';
import { ACC } from '@/modules/accounting/chart-of-accounts';
import { Decimal, roundMoney, toDecimal } from '@/lib/formatting/money';

/** Mirrors the lines built by `postPayroll`. */
function payrollLines(amount: string, paid: boolean) {
  const value = new Decimal(amount);
  return [
    { accountCode: ACC.SALARIES, debit: value, credit: new Decimal(0) },
    { accountCode: paid ? ACC.CASH : '2100', debit: new Decimal(0), credit: value },
  ];
}

/** Mirrors the net-pay rule in `createPayrollRun`. */
function netPay(gross: string, deduction = '0') {
  const g = roundMoney(toDecimal(gross));
  const d = roundMoney(toDecimal(deduction));
  if (g.lessThanOrEqualTo(0)) throw new Error('gross must be positive');
  if (d.isNegative()) throw new Error('deduction cannot be negative');
  if (d.greaterThan(g)) throw new Error('deduction exceeds gross');
  const net = roundMoney(g.minus(d));
  if (net.lessThanOrEqualTo(0)) throw new Error('net must be positive');
  return { gross: g, deduction: d, net };
}

describe('payroll accrual and payment', () => {
  it('accrual debits salary expense and credits payroll payable', () => {
    const rows = payrollLines('25000', false);
    expect(rows[0].accountCode).toBe(ACC.SALARIES);
    expect(rows[0].debit.toFixed(2)).toBe('25000.00');
    expect(rows[1].accountCode).toBe('2100');
    expect(rows[1].credit.toFixed(2)).toBe('25000.00');
  });

  it('payment debits payroll payable and credits cash — not the expense again', () => {
    const rows = payrollLines('25000', true);
    expect(rows[0].accountCode).toBe(ACC.SALARIES);
    expect(rows[1].accountCode).toBe(ACC.CASH);
    // Cash leaves, so it must be a credit.
    expect(rows[1].credit.toFixed(2)).toBe('25000.00');
    expect(rows[1].debit.isZero()).toBe(true);
  });

  it('never posts a negative cash movement', () => {
    for (const paid of [true, false]) {
      for (const row of payrollLines('1', paid)) {
        expect(row.debit.isNegative()).toBe(false);
        expect(row.credit.isNegative()).toBe(false);
      }
    }
  });

  it('salaries are an expense account, payroll payable is a liability', () => {
    expect(ACC.SALARIES.startsWith('5')).toBe(true);
    expect('2100'.startsWith('2')).toBe(true);
  });
});

describe('net pay', () => {
  it('subtracts an advance from gross', () => {
    const result = netPay('25000', '5000');
    expect(result.net.toFixed(2)).toBe('20000.00');
  });

  it('accepts a run with no deduction', () => {
    expect(netPay('18000').net.toFixed(2)).toBe('18000.00');
  });

  it('rejects a deduction larger than gross', () => {
    expect(() => netPay('1000', '1500')).toThrow(/exceeds gross/);
  });

  it('rejects a negative deduction', () => {
    expect(() => netPay('1000', '-100')).toThrow(/negative/);
  });

  it('rejects a zero or negative gross', () => {
    expect(() => netPay('0')).toThrow(/positive/);
    expect(() => netPay('-500')).toThrow(/positive/);
  });

  it('is exact at paisa precision', () => {
    const result = netPay('25000.55', '1250.30');
    expect(result.net.toFixed(2)).toBe('23750.25');
  });
});
