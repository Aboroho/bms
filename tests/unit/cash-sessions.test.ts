/**
 * Cash sessions (till reconciliation).
 *
 * Three rules matter and each is easy to get quietly wrong:
 *  1. Expected cash is derived — float + cash in − cash out. If the opening float is counted
 *     twice (it is stored on the session *and* recorded as an IN movement), every session closes
 *     "over" by the float and the variance column becomes noise.
 *  2. A variance is recorded, not smoothed. A short drawer must post Dr 5320 / Cr 1010, an over
 *     drawer must post Dr 1010 / Cr 5320, and a difference inside tolerance must post nothing at
 *     all — otherwise the ledger accumulates entries for rounding.
 *  3. An unexplained material variance is refused, not accepted with an empty note.
 *
 * These run the **real** `closeCashSession` / `openCashSession` with `postJournal` mocked, over a
 * tiny in-memory Prisma double. A test that re-implemented the arithmetic would only prove the
 * test agrees with itself.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Prisma } from '@prisma/client';
import { Decimal } from '@/lib/formatting/money';
import { ACC } from '@/modules/accounting/chart-of-accounts';

const captured: Array<{ source: string; sourceId?: string | null; lines: Array<Record<string, unknown>> }> = [];

vi.mock('@/modules/accounting/journal-service', () => ({
  postJournal: vi.fn(async (_tx: unknown, input: Record<string, unknown>) => {
    captured.push(input as never);
    return { id: 'j1', entryNumber: 'JV-000042', totalDebit: new Decimal(0), totalCredit: new Decimal(0), alreadyExisted: false };
  }),
}));

vi.mock('@/lib/utilities/audit', () => ({ recordAudit: vi.fn(async () => undefined) }));

/** Minimal store the service actually uses: sessions, movements, and a transaction wrapper. */
const db = {
  sessions: [] as Array<Record<string, unknown>>,
  movements: [] as Array<Record<string, unknown>>,
};

function resetDb() {
  db.sessions.length = 0;
  db.movements.length = 0;
  captured.length = 0;
}

const tx = {
  cashSession: {
    findUnique: async ({ where, include }: { where: { id: string }; include?: { movements?: boolean } }) => {
      const row = db.sessions.find((candidate) => candidate.id === where.id);
      if (!row) return null;
      return include?.movements
        ? { ...row, movements: db.movements.filter((movement) => movement.sessionId === row.id) }
        : { ...row };
    },
    findFirst: async ({ where }: { where: { storeId: string; closedAt: null } }) =>
      db.sessions.find((row) => row.storeId === where.storeId && row.closedAt === null) ?? null,
    create: async ({ data }: { data: Record<string, unknown> }) => {
      const row = { id: `cs-${db.sessions.length + 1}`, closedAt: null, openedAt: new Date('2026-12-01T09:00:00Z'), ...data };
      db.sessions.push(row);
      return row;
    },
    update: async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
      const row = db.sessions.find((candidate) => candidate.id === where.id)!;
      Object.assign(row, data);
      return row;
    },
  },
  cashMovement: {
    create: async ({ data }: { data: Record<string, unknown> }) => {
      const row = { id: `cm-${db.movements.length + 1}`, createdAt: new Date(), ...data };
      db.movements.push(row);
      return row;
    },
  },
};

vi.mock('@/lib/db/prisma', () => ({
  prisma: {
    $transaction: vi.fn(async (fn: (client: unknown) => unknown) => fn(tx)),
  },
}));

const { closeCashSession, expectedCash, openCashSession, summariseSession } = await import(
  '@/modules/cash/cash-session-service'
);

const session = {
  user: { id: 'user-1', name: 'Rahul' },
  roleCodes: ['MANAGER'],
  permissionCodes: [],
  accessibleStoreIds: ['store-1'],
  canAccessAllStores: false,
  activeStoreId: 'store-1',
} as never;

const movement = (direction: 'IN' | 'OUT', amount: string, referenceType?: string) => ({
  direction,
  amount: new Decimal(amount),
  referenceType: referenceType ?? 'manual',
});

beforeEach(() => resetDb());

describe('expected cash derivation', () => {
  it('is float + cash in − cash out', () => {
    const expected = expectedCash('5000.00', [movement('IN', '1500.00'), movement('OUT', '200.50')]);
    expect(expected.toFixed(2)).toBe('6299.50');
  });

  it('does not count the opening float twice when it is also stored as an IN movement', async () => {
    await openCashSession(session, { storeId: 'store-1', openingFloat: '5000.00' });
    // The service records the float as a movement for traceability.
    expect(db.movements).toHaveLength(1);
    expect(db.movements[0]).toMatchObject({ direction: 'IN', referenceType: 'float' });

    const totals = summariseSession({ openingFloat: '5000.00', movements: db.movements as never });
    expect(totals.expected.toFixed(2)).toBe('5000.00');
    expect(totals.cashIn.toFixed(2)).toBe('0.00');
  });

  it('counts real movements after the float', async () => {
    await openCashSession(session, { storeId: 'store-1', openingFloat: '5000.00' });
    db.movements.push({ direction: 'IN', amount: new Decimal('1200.00'), referenceType: 'manual' });
    db.movements.push({ direction: 'OUT', amount: new Decimal('700.00'), referenceType: 'manual' });

    const totals = summariseSession({ openingFloat: '5000.00', movements: db.movements as never });
    expect(totals.expected.toFixed(2)).toBe('5500.00');
    expect(totals.cashIn.toFixed(2)).toBe('1200.00');
    expect(totals.cashOut.toFixed(2)).toBe('700.00');
  });
});

describe('opening a session', () => {
  it('refuses a second open drawer for the same store', async () => {
    await openCashSession(session, { storeId: 'store-1', openingFloat: '1000.00' });
    await expect(openCashSession(session, { storeId: 'store-1', openingFloat: '1000.00' })).rejects.toThrow(
      /already open/i,
    );
    expect(db.sessions).toHaveLength(1);
  });

  it('refuses a negative float', async () => {
    await expect(openCashSession(session, { storeId: 'store-1', openingFloat: '-1.00' })).rejects.toThrow(
      /cannot be negative/i,
    );
  });
});

describe('closing a session', () => {
  const setup = async (openingFloat = '5000.00') => {
    const opened = await openCashSession(session, { storeId: 'store-1', openingFloat });
    return opened.id;
  };

  it('posts nothing when the drawer agrees', async () => {
    const id = await setup();
    const result = await closeCashSession(session, id, { countedCash: '5000.00' });

    expect(result.variance.toFixed(2)).toBe('0.00');
    expect(result.material).toBe(false);
    expect(captured).toHaveLength(0);
    expect(db.sessions[0].closedAt).toBeInstanceOf(Date);
  });

  it('treats a variance inside the 1.00 tolerance as rounding and posts nothing', async () => {
    const id = await setup();
    const result = await closeCashSession(session, id, { countedCash: '5000.75' });

    expect(result.variance.toFixed(2)).toBe('0.75');
    expect(result.material).toBe(false);
    expect(captured).toHaveLength(0);
  });

  it('books a shortage as Dr 5320 Cash Over/Short / Cr 1010 Cash', async () => {
    const id = await setup();
    const result = await closeCashSession(session, id, {
      countedCash: '4850.00',
      notes: 'Fifty short — change handed out without a receipt',
    });

    expect(result.material).toBe(true);
    expect(result.variance.toFixed(2)).toBe('-150.00');
    expect(captured).toHaveLength(1);

    const [entry] = captured;
    expect(entry.source).toBe('CASH_VARIANCE');
    expect(entry.lines).toEqual([
      expect.objectContaining({ accountCode: ACC.CASH_OVER_SHORT, debit: expect.anything() }),
      expect.objectContaining({ accountCode: ACC.CASH, credit: expect.anything() }),
    ]);
    const debit = entry.lines.find((line) => line.accountCode === ACC.CASH_OVER_SHORT)!.debit as Prisma.Decimal;
    const credit = entry.lines.find((line) => line.accountCode === ACC.CASH)!.credit as Prisma.Decimal;
    expect(debit.toFixed(2)).toBe('150.00');
    expect(credit.toFixed(2)).toBe('150.00');
  });

  it('books an overage as Dr 1010 Cash / Cr 5320 — never as income', async () => {
    const id = await setup();
    const result = await closeCashSession(session, id, {
      countedCash: '5075.00',
      notes: 'Seventy five over — a note was miscounted during change',
    });

    expect(result.material).toBe(true);
    expect(result.variance.toFixed(2)).toBe('75.00');
    expect(captured[0].lines).toEqual([
      expect.objectContaining({ accountCode: ACC.CASH, debit: expect.anything() }),
      expect.objectContaining({ accountCode: ACC.CASH_OVER_SHORT, credit: expect.anything() }),
    ]);
  });

  it('refuses a material variance with no explanation', async () => {
    const id = await setup();
    await expect(closeCashSession(session, id, { countedCash: '4600.00' })).rejects.toThrow(/explain/i);
    // Nothing was closed and nothing was posted.
    expect(db.sessions[0].closedAt).toBeNull();
    expect(captured).toHaveLength(0);
  });

  it('refuses a material variance with a throwaway explanation', async () => {
    const id = await setup();
    await expect(closeCashSession(session, id, { countedCash: '4600.00', notes: 'oops' })).rejects.toThrow(/explain/i);
  });

  it('refuses to close the same session twice', async () => {
    const id = await setup();
    await closeCashSession(session, id, { countedCash: '5000.00' });
    await expect(closeCashSession(session, id, { countedCash: '5000.00' })).rejects.toThrow(/already closed/i);
  });

  it('records the variance on the session so the screen can show it later', async () => {
    const id = await setup();
    await closeCashSession(session, id, {
      countedCash: '4900.00',
      notes: 'One hundred short — till left unattended during the lunch rush',
    });

    const row = db.sessions.find((candidate) => candidate.id === id)!;
    expect((row.expectedCash as Prisma.Decimal).toFixed(2)).toBe('5000.00');
    expect((row.countedCash as Prisma.Decimal).toFixed(2)).toBe('4900.00');
    expect((row.variance as Prisma.Decimal).toFixed(2)).toBe('-100.00');
  });
});
