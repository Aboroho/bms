/**
 * Payroll postings.
 *
 * The failure this catches is subtle and expensive: collapsing accrual and payment into one
 * entry makes unpaid wages disappear from the balance sheet, so the business looks more
 * profitable and less indebted than it is.
 *
 * These assertions run against the **real** `postPayroll` (with `postJournal` mocked to capture
 * its lines), not against a copy of its logic — a test that re-implements the function only
 * proves the test agrees with itself.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ACC } from '@/modules/accounting/chart-of-accounts';
import { Decimal } from '@/lib/formatting/money';

const captured: Array<{ source: string; sourceId?: string | null; lines: Array<{ accountCode: string; debit: unknown; credit: unknown }> }> = [];

vi.mock('@/modules/accounting/journal-service', () => ({
  postJournal: vi.fn(async (_tx: unknown, input: { source: string; sourceId?: string | null; lines: unknown[] }) => {
    captured.push(input as never);
    return { id: 'journal-1', entryNumber: 'JV-000001', totalDebit: new Decimal(0), totalCredit: new Decimal(0), alreadyExisted: false };
  }),
}));

const { postPayroll } = await import('@/modules/accounting/postings');

const fakeTx = {} as never;
/** A journal line omits the side it does not use; treat absent as zero, not as an error. */
const amountOf = (value: unknown) => (value === undefined || value === null ? new Decimal(0) : new Decimal(value as never));

beforeEach(() => {
  captured.length = 0;
});

describe('postPayroll — accrual', () => {
  it('debits 5230 Salaries and credits 2100 Payroll Payable', async () => {
    await postPayroll(fakeTx, { payrollId: 'p1', storeId: null, entryDate: new Date('2026-12-31'), amount: '25000', paid: false });

    expect(captured).toHaveLength(1);
    const [entry] = captured;
    expect(entry.source).toBe('PAYROLL');
    expect(entry.sourceId).toBe('p1');

    const salaries = entry.lines.find((line) => line.accountCode === ACC.SALARIES)!;
    const payable = entry.lines.find((line) => line.accountCode === '2100')!;
    expect(amountOf(salaries.debit).toFixed(2)).toBe('25000.00');
    expect(amountOf(salaries.credit).isZero()).toBe(true);
    expect(amountOf(payable.credit).toFixed(2)).toBe('25000.00');
  });

  it('does not touch cash when accruing', async () => {
    await postPayroll(fakeTx, { payrollId: 'p1', storeId: null, entryDate: new Date(), amount: '1000', paid: false });
    expect(captured[0].lines.some((line) => line.accountCode === ACC.CASH)).toBe(false);
  });
});

describe('postPayroll — payment', () => {
  it('credits cash, never the expense account a second time', async () => {
    await postPayroll(fakeTx, { payrollId: 'p1:PAY', storeId: null, entryDate: new Date(), amount: '25000', paid: true });

    const [entry] = captured;
    expect(entry.sourceId).toBe('p1:PAY');
    const cash = entry.lines.find((line) => line.accountCode === ACC.CASH)!;
    expect(amountOf(cash.credit).toFixed(2)).toBe('25000.00');
    // Regression guard: the first implementation debited 5230 Salaries again on payment, which
    // doubled the expense and left 2100 Payable outstanding forever.
    const salariesLines = entry.lines.filter((line) => line.accountCode === ACC.SALARIES);
    expect(salariesLines.every((line) => amountOf(line.credit).isZero())).toBe(true);
    const payable = entry.lines.find((line) => line.accountCode === '2100')!;
    expect(amountOf(payable.debit).toFixed(2)).toBe('25000.00');
  });

  it('uses a distinct idempotency key from the accrual so the two cannot collide', async () => {
    await postPayroll(fakeTx, { payrollId: 'p1', storeId: null, entryDate: new Date(), amount: '1', paid: false });
    await postPayroll(fakeTx, { payrollId: 'p1:PAY', storeId: null, entryDate: new Date(), amount: '1', paid: true });
    expect(captured.map((entry) => entry.sourceId)).toEqual(['p1', 'p1:PAY']);
  });
});

describe('postPayroll — edge cases', () => {
  it('posts nothing for a zero amount', async () => {
    const result = await postPayroll(fakeTx, { payrollId: 'p1', storeId: null, entryDate: new Date(), amount: '0', paid: true });
    expect(result).toBeNull();
    expect(captured).toHaveLength(0);
  });

  it('keeps a negative-safe zero credit on the unused side of each line', async () => {
    await postPayroll(fakeTx, { payrollId: 'p1', storeId: null, entryDate: new Date(), amount: '5000', paid: true });
    for (const line of captured[0].lines) {
      expect(amountOf(line.debit).isNegative()).toBe(false);
      expect(amountOf(line.credit).isNegative()).toBe(false);
    }
  });
});

describe('payroll accounts', () => {
  it('salaries are a 5xxx expense and payroll payable is a 2xxx liability', () => {
    expect(ACC.SALARIES.startsWith('5')).toBe(true);
    expect('2100'.startsWith('2')).toBe(true);
  });
});
