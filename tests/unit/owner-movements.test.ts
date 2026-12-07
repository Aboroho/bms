/**
 * Owner capital movements.
 *
 * The rule under test is the one small shops get wrong most often: an owner's withdrawal is a
 * return of capital, not an expense. If a withdrawal ever posted to a 5xxx account, profit would
 * be understated and the drawings account would be empty — the books would still *balance*, so
 * only an assertion on the account codes catches it.
 *
 * Runs the **real** `postOwnerMovement` with `postJournal` mocked to capture the lines.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ACC } from '@/modules/accounting/chart-of-accounts';
import { Decimal } from '@/lib/formatting/money';

const captured: Array<{ source: string; sourceId?: string | null; ownerMovementId?: string | null; lines: Array<Record<string, unknown>> }> = [];

vi.mock('@/modules/accounting/journal-service', () => ({
  postJournal: vi.fn(async (_tx: unknown, input: Record<string, unknown>) => {
    captured.push(input as never);
    return { id: 'j1', entryNumber: 'JV-000001', totalDebit: new Decimal(0), totalCredit: new Decimal(0), alreadyExisted: false };
  }),
}));

const { postOwnerMovement } = await import('@/modules/accounting/postings');

const fakeTx = {} as never;
const amountOf = (value: unknown) => (value === undefined || value === null ? new Decimal(0) : new Decimal(value as never));
const find = (code: string) => captured[0].lines.find((line) => line.accountCode === code)!;

beforeEach(() => {
  captured.length = 0;
});

describe("owner's capital — investment", () => {
  it('debits the cash account and credits 3010 Owner’s Capital', async () => {
    await postOwnerMovement(fakeTx, {
      id: 'om1',
      kind: 'INVESTMENT',
      storeId: null,
      entryDate: new Date('2026-12-01'),
      amount: '50000',
    });

    expect(captured[0].source).toBe('OWNER_INVESTMENT');
    expect(amountOf(find(ACC.CASH).debit).toFixed(2)).toBe('50000.00');
    expect(amountOf(find(ACC.OWNER_CAPITAL).credit).toFixed(2)).toBe('50000.00');
  });

  it('links the journal to the movement row so the document is traceable', async () => {
    await postOwnerMovement(fakeTx, {
      id: 'om1',
      kind: 'INVESTMENT',
      storeId: null,
      entryDate: new Date(),
      amount: '1',
    });
    expect(captured[0].ownerMovementId).toBe('om1');
    expect(captured[0].sourceId).toBe('om1');
  });
});

describe("owner's capital — withdrawal", () => {
  it('debits 3020 Owner’s Drawings and credits cash', async () => {
    await postOwnerMovement(fakeTx, {
      id: 'om2',
      kind: 'WITHDRAWAL',
      storeId: null,
      entryDate: new Date(),
      amount: '12000',
    });

    expect(captured[0].source).toBe('OWNER_WITHDRAWAL');
    expect(amountOf(find(ACC.OWNER_DRAWINGS).debit).toFixed(2)).toBe('12000.00');
    expect(amountOf(find(ACC.CASH).credit).toFixed(2)).toBe('12000.00');
  });

  it('never touches an income or expense account', async () => {
    for (const kind of ['INVESTMENT', 'WITHDRAWAL'] as const) {
      captured.length = 0;
      await postOwnerMovement(fakeTx, { id: `x-${kind}`, kind, storeId: null, entryDate: new Date(), amount: '1' });
      for (const line of captured[0].lines) {
        const code = String(line.accountCode);
        expect(code.startsWith('3') || code.startsWith('1')).toBe(true);
      }
    }
  });

  it('uses the real equity codes 3010 and 3020 from the chart', () => {
    expect(ACC.OWNER_CAPITAL).toBe('3010');
    expect(ACC.OWNER_DRAWINGS).toBe('3020');
  });
});

describe("owner's capital — general", () => {
  it('balances exactly for any amount', async () => {
    for (const amount of ['0.01', '1', '99999.99', '1234.56']) {
      captured.length = 0;
      await postOwnerMovement(fakeTx, { id: `b-${amount}`, kind: 'WITHDRAWAL', storeId: null, entryDate: new Date(), amount });
      const debit = captured[0].lines.reduce((sum, line) => sum.plus(amountOf(line.debit)), new Decimal(0));
      const credit = captured[0].lines.reduce((sum, line) => sum.plus(amountOf(line.credit)), new Decimal(0));
      expect(debit.toFixed(2)).toBe(credit.toFixed(2));
    }
  });

  it('can post against a bank or wallet account instead of cash', async () => {
    await postOwnerMovement(fakeTx, { id: 'bank', kind: 'INVESTMENT', storeId: null, entryDate: new Date(), amount: '5000', accountCode: '1020' });
    expect(amountOf(find('1020').debit).toFixed(2)).toBe('5000.00');
    expect(captured[0].lines.some((line) => line.accountCode === ACC.CASH)).toBe(false);
  });

  it('posts nothing for a zero amount', async () => {
    const result = await postOwnerMovement(fakeTx, { id: 'zero', kind: 'INVESTMENT', storeId: null, entryDate: new Date(), amount: '0' });
    expect(result).toBeNull();
    expect(captured).toHaveLength(0);
  });
});
