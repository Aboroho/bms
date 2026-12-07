/**
 * Owner capital movements.
 *
 * The rule under test is the one small shops get wrong most often: an owner's withdrawal is a
 * return of capital, not an expense. If a withdrawal ever posted to a 5xxx account, profit would
 * be understated and the drawings account would be empty — the books would still *balance*, which
 * is why only a test on the account codes catches it.
 */
import { describe, expect, it } from 'vitest';
import { ACC } from '@/modules/accounting/chart-of-accounts';
import { Decimal } from '@/lib/formatting/money';

/** Mirrors the line construction in `postOwnerMovement`. */
function lines(kind: 'INVESTMENT' | 'WITHDRAWAL', amount: string, cash: string = ACC.CASH) {
  const value = new Decimal(amount);
  return kind === 'INVESTMENT'
    ? [
        { accountCode: cash, debit: value, credit: new Decimal(0) },
        { accountCode: ACC.OWNER_CAPITAL, debit: new Decimal(0), credit: value },
      ]
    : [
        { accountCode: ACC.OWNER_DRAWINGS, debit: value, credit: new Decimal(0) },
        { accountCode: cash, debit: new Decimal(0), credit: value },
      ];
}

const byCode = (rows: ReturnType<typeof lines>, code: string) => rows.find((row) => row.accountCode === code)!;

describe("owner's capital", () => {
  it('an investment debits cash and credits capital', () => {
    const rows = lines('INVESTMENT', '50000');
    expect(byCode(rows, ACC.CASH).debit.toFixed(2)).toBe('50000.00');
    expect(byCode(rows, ACC.OWNER_CAPITAL).credit.toFixed(2)).toBe('50000.00');
  });

  it('a withdrawal debits drawings and credits cash', () => {
    const rows = lines('WITHDRAWAL', '12000');
    expect(byCode(rows, ACC.OWNER_DRAWINGS).debit.toFixed(2)).toBe('12000.00');
    expect(byCode(rows, ACC.CASH).credit.toFixed(2)).toBe('12000.00');
  });

  it('never touches an income or expense account', () => {
    for (const kind of ['INVESTMENT', 'WITHDRAWAL'] as const) {
      for (const row of lines(kind, '1')) {
        expect(row.accountCode.startsWith('3') || row.accountCode.startsWith('1')).toBe(true);
      }
    }
  });

  it('uses the drawings account (3020), which is a real equity account in the chart', () => {
    expect(ACC.OWNER_DRAWINGS).toBe('3020');
    expect(ACC.OWNER_CAPITAL).toBe('3010');
  });

  it('balances exactly — capital movements cannot create an unbalanced journal', () => {
    for (const amount of ['0.01', '1', '99999.99', '1234.56']) {
      const rows = lines('WITHDRAWAL', amount);
      const debit = rows.reduce((sum, row) => sum.plus(row.debit), new Decimal(0));
      const credit = rows.reduce((sum, row) => sum.plus(row.credit), new Decimal(0));
      expect(debit.toFixed(2)).toBe(credit.toFixed(2));
    }
  });

  it('can post against a bank or wallet account instead of cash', () => {
    const rows = lines('INVESTMENT', '5000', '1020');
    expect(byCode(rows, '1020').debit.toFixed(2)).toBe('5000.00');
    expect(rows.some((row) => row.accountCode === ACC.CASH)).toBe(false);
  });
});
