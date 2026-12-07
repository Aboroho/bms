/**
 * The chart of accounts.
 *
 * A duplicate code is not a cosmetic bug: the seed upserts by `code`, so the second definition
 * silently overwrites the first. The account keeps the *name* of one entry and the *type* of the
 * other, and every report that groups by type afterwards is quietly wrong. This happened: a new
 * expense account was added at 5320 while 5320 was already "Software & Subscriptions".
 *
 * These assertions read the seed array itself, so they fail on the day the collision is
 * introduced rather than at the first confusing ledger.
 */
import { describe, expect, it } from 'vitest';
import { ACC, CHART_OF_ACCOUNTS } from '@/modules/accounting/chart-of-accounts';

const byCode = new Map<string, (typeof CHART_OF_ACCOUNTS)[number]>();
for (const account of CHART_OF_ACCOUNTS) {
  if (!byCode.has(account.code)) byCode.set(account.code, account);
}

describe('chart of accounts integrity', () => {
  it('has no duplicate account codes', () => {
    const seen = new Map<string, number>();
    for (const account of CHART_OF_ACCOUNTS) seen.set(account.code, (seen.get(account.code) ?? 0) + 1);
    const duplicates = [...seen.entries()].filter(([, count]) => count > 1).map(([code]) => code);
    expect(duplicates, `duplicate account codes: ${duplicates.join(', ')}`).toEqual([]);
  });

  it('uses the conventional numeric block for every account type', () => {
    const block: Record<string, string> = {
      ASSET: '1',
      CONTRA_ASSET: '1',
      LIABILITY: '2',
      EQUITY: '3',
      INCOME: '4',
      CONTRA_INCOME: '4',
      EXPENSE: '5',
    };
    for (const account of CHART_OF_ACCOUNTS) {
      expect(account.code.startsWith(block[account.type]), `${account.code} ${account.name} is a ${account.type}`).toBe(true);
    }
  });

  it('keeps every system account the posting engine maps to', () => {
    for (const [key, code] of Object.entries(ACC)) {
      const account = byCode.get(code);
      expect(account, `ACC.${key} points at ${code}, which is not in the chart of accounts`).toBeDefined();
      expect(account!.isSystem, `ACC.${key} (${code}) must be a system account so it cannot be deleted`).toBe(true);
    }
  });

  it('every non-group account has a parent that exists', () => {
    for (const account of CHART_OF_ACCOUNTS) {
      if (!account.parentCode) continue;
      expect(byCode.has(account.parentCode), `${account.code} points at missing parent ${account.parentCode}`).toBe(true);
    }
  });

  it('Cash Over/Short is an expense that debits a shortage', () => {
    const account = byCode.get(ACC.CASH_OVER_SHORT)!;
    expect(account.name).toBe('Cash Over / Short');
    expect(account.type).toBe('EXPENSE');
    expect(account.normalBalance).toBe('DEBIT');
  });

  it('protects every group account from deletion', () => {
    for (const group of CHART_OF_ACCOUNTS.filter((account) => account.isGroup)) {
      expect(group.parentCode, `group ${group.code} should be a root`).toBeUndefined();
      expect(group.isSystem, `group ${group.code} should not be deletable`).toBe(true);
    }
  });
});
