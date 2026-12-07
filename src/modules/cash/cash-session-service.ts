import 'server-only';

import { Prisma } from '@prisma/client';
import { prisma, type TxClient } from '@/lib/db/prisma';
import { Decimal, roundMoney, toDecimal, type DecimalLike } from '@/lib/formatting/money';
import { AppError } from '@/lib/errors/app-error';
import { recordAudit } from '@/lib/utilities/audit';
import { postJournal } from '@/modules/accounting/journal-service';
import { ACC } from '@/modules/accounting/chart-of-accounts';
import type { ActiveSession } from '@/lib/auth/session';

/**
 * Cash sessions (till reconciliation).
 *
 * Purpose: at the end of a shift the drawer is counted and the difference is explained. The
 * question this answers is not "how much cash is there" (the ledger knows) but "does the physical
 * drawer agree with the ledger, and if not, by how much and why".
 *
 * Rules:
 *  - One open session per store at a time. Two open drawers means two people counting the same
 *    notes and no way to attribute a shortage.
 *  - Expected cash is **derived** from recorded movements, never typed in. It is
 *    opening float + cash in − cash out, computed inside the transaction that closes the session.
 *  - A variance is **recorded, not forced to zero**. Writing a balancing entry to make the drawer
 *    "agree" destroys the only evidence of a shortage.
 *  - Closing a session with a variance outside tolerance posts a journal to Cash Over/Short. A
 *    clean close posts nothing.
 */

/** Differences at or below this are rounding, not a finding. */
export const TILL_TOLERANCE = new Decimal('1.00');

export type CashDirection = 'IN' | 'OUT';

export interface CashMovementInput {
  direction: CashDirection;
  amount: string | number;
  notes?: string | null;
  paymentMethodId?: string | null;
  referenceType?: string | null;
  referenceId?: string | null;
}

/** The open session for a store, if any. */
export async function openSessionFor(storeId: string) {
  return prisma.cashSession.findFirst({
    where: { storeId, closedAt: null },
    orderBy: { openedAt: 'desc' },
    include: { movements: true },
  });
}

/** opening float + in − out. Pure so it can be unit-tested against the database logic. */
export function expectedCash(
  openingFloat: DecimalLike,
  movements: Array<{ direction: string; amount: DecimalLike; referenceType?: string | null }>,
): Prisma.Decimal {
  let total = new Decimal(openingFloat.toString());
  for (const movement of movements) {
    // The float was recorded as an IN movement when the session opened; the parameter above
    // already counts it, so including it again would double the expected drawer.
    if (movement.referenceType === 'float') continue;
    const amount = new Decimal(movement.amount.toString());
    total = movement.direction === 'IN' ? total.plus(amount) : total.minus(amount);
  }
  return roundMoney(total);
}

export async function openCashSession(session: ActiveSession, input: { storeId: string; openingFloat: string | number; notes?: string | null }) {
  const openingFloat = roundMoney(toDecimal(input.openingFloat ?? 0));
  if (openingFloat.isNegative()) throw AppError.validation('The opening float cannot be negative.');

  return prisma.$transaction(async (tx: TxClient) => {
    const already = await tx.cashSession.findFirst({ where: { storeId: input.storeId, closedAt: null }, select: { id: true, openedAt: true } });
    if (already) {
      throw AppError.conflict(
        `A cash session is already open for this store since ${already.openedAt.toISOString().slice(0, 16).replace('T', ' ')}. Close it before opening another.`,
      );
    }

    const created = await tx.cashSession.create({
      data: {
        storeId: input.storeId,
        openingFloat,
        openedById: session.user.id,
        notes: input.notes?.trim() || null,
      },
    });

    // The float is real cash in the drawer. If it came from the safe, that is a transfer the
    // ledger already sees; recording the movement keeps the session's arithmetic explainable.
    if (openingFloat.greaterThan(0)) {
      await tx.cashMovement.create({
        data: {
          storeId: input.storeId,
          sessionId: created.id,
          direction: 'IN',
          amount: openingFloat,
          referenceType: 'float',
          notes: 'Opening float',
          recordedById: session.user.id,
        },
      });
    }

    await recordAudit(tx, session, {
      action: 'cash.session_open',
      entityType: 'CashSession',
      entityId: created.id,
      storeId: input.storeId,
      summary: `Cash session opened with float ${openingFloat.toFixed(2)}`,
    });

    return { id: created.id };
  });
}

export async function recordCashMovement(session: ActiveSession, sessionId: string, input: CashMovementInput) {
  const amount = roundMoney(toDecimal(input.amount));
  const notes = input.notes?.trim() ?? '';
  if (amount.lessThanOrEqualTo(0)) throw AppError.validation('Amount must be greater than zero.');
  if (notes.length < 3) throw AppError.validation('Describe the cash movement (at least 3 characters).');

  return prisma.$transaction(async (tx: TxClient) => {
    const cashSession = await tx.cashSession.findUnique({ where: { id: sessionId } });
    if (!cashSession) throw AppError.notFound('Cash session not found.');
    if (cashSession.closedAt) throw AppError.invalidTransition('This session is closed; movements cannot be added.');

    const movement = await tx.cashMovement.create({
      data: {
        storeId: cashSession.storeId,
        sessionId,
        direction: input.direction,
        amount,
        paymentMethodId: input.paymentMethodId || null,
        referenceType: input.referenceType || 'manual',
        referenceId: input.referenceId || null,
        notes,
        recordedById: session.user.id,
      },
    });

    await recordAudit(tx, session, {
      action: 'cash.movement',
      entityType: 'CashMovement',
      entityId: movement.id,
      storeId: cashSession.storeId,
      summary: `Cash ${input.direction === 'IN' ? 'in' : 'out'} ${amount.toFixed(2)} — ${notes}`,
      metadata: { sessionId },
    });

    return { id: movement.id };
  });
}

/**
 * Close the drawer.
 *
 * The counted amount is the human's number; the expected amount is computed from the session's
 * movements. The difference is stored on the session and, when it exceeds tolerance, posted to
 * Cash Over/Short so it appears in the ledger rather than only in this table.
 */
export async function closeCashSession(
  session: ActiveSession,
  sessionId: string,
  input: { countedCash: string | number; notes?: string | null },
) {
  const countedCash = roundMoney(toDecimal(input.countedCash));
  if (countedCash.isNegative()) throw AppError.validation('Counted cash cannot be negative.');

  return prisma.$transaction(async (tx: TxClient) => {
    const cashSession = await tx.cashSession.findUnique({ where: { id: sessionId }, include: { movements: true } });
    if (!cashSession) throw AppError.notFound('Cash session not found.');
    if (cashSession.closedAt) throw AppError.conflict('This session is already closed.');

    const expected = expectedCash(cashSession.openingFloat, cashSession.movements);
    const variance = roundMoney(countedCash.minus(expected));
    const material = variance.abs().greaterThan(TILL_TOLERANCE);

    if (material && (!input.notes || input.notes.trim().length < 10)) {
      throw AppError.validation(
        `The drawer is ${variance.isNegative() ? 'short' : 'over'} by ${variance.abs().toFixed(2)}. Explain it (at least 10 characters) — an unexplained variance is the one an owner needs to read.`,
      );
    }

    await tx.cashSession.update({
      where: { id: sessionId },
      data: {
        closedAt: new Date(),
        closedById: session.user.id,
        countedCash,
        expectedCash: expected,
        variance,
        notes: [cashSession.notes, input.notes?.trim()].filter(Boolean).join('\n') || null,
      },
    });

    let journalNumber: string | null = null;
    if (material) {
      const entry = await postJournal(tx, {
        source: 'CASH_VARIANCE',
        sourceId: `TILL:${cashSession.id}`,
        entryDate: new Date(),
        description: `Cash ${variance.isNegative() ? 'shortage' : 'overage'} on session ${cashSession.id.slice(-6)}${input.notes ? ` — ${input.notes.trim()}` : ''}`,
        storeId: cashSession.storeId,
        postedById: session.user.id,
        // A shortage is an expense; an overage is a negative expense (income from error).
        lines: variance.isNegative()
          ? [
              { accountCode: ACC.CASH_OVER_SHORT, debit: variance.abs(), description: 'Till shortage' },
              { accountCode: ACC.CASH, credit: variance.abs(), description: 'Cash missing from drawer' },
            ]
          : [
              { accountCode: ACC.CASH, debit: variance, description: 'Cash over in drawer' },
              { accountCode: ACC.CASH_OVER_SHORT, credit: variance, description: 'Till overage' },
            ],
      });
      journalNumber = entry?.entryNumber ?? null;
    }

    await recordAudit(tx, session, {
      action: 'cash.session_close',
      entityType: 'CashSession',
      entityId: sessionId,
      storeId: cashSession.storeId,
      summary: `Cash session closed: expected ${expected.toFixed(2)}, counted ${countedCash.toFixed(2)}, variance ${variance.toFixed(2)}${
        material ? ' (posted)' : ' (within tolerance)'
      }`,
      changes: { variance: { from: null, to: variance.toFixed(2) } },
      metadata: { journal: journalNumber, material },
    });

    return { expected, countedCash, variance, material, journalNumber };
  });
}

/** Money totals for one open session, computed once so the page does no arithmetic. */
export function summariseSession(input: {
  openingFloat: Prisma.Decimal | DecimalLike;
  movements: Array<{ direction: string; amount: Prisma.Decimal | DecimalLike; referenceType?: string | null }>;
}) {
  let cashIn = new Decimal(0);
  let cashOut = new Decimal(0);
  for (const movement of input.movements) {
    if (movement.referenceType === 'float') continue;
    const amount = new Decimal(movement.amount.toString());
    if (movement.direction === 'IN') cashIn = cashIn.plus(amount);
    else cashOut = cashOut.plus(amount);
  }
  return {
    openingFloat: roundMoney(new Decimal(input.openingFloat.toString())),
    cashIn: roundMoney(cashIn),
    cashOut: roundMoney(cashOut),
    expected: expectedCash(input.openingFloat, input.movements),
  };
}

/** Aggregate picture for the screen: how many drawers are open, and how large the variances are. */
export async function cashSessionSummary(storeIds?: string[]) {
  const scope = storeIds ? { storeId: { in: storeIds } } : {};
  const [open, closed, variances] = await Promise.all([
    prisma.cashSession.count({ where: { ...scope, closedAt: null } }),
    prisma.cashSession.count({ where: { ...scope, closedAt: { not: null } } }),
    prisma.cashSession.aggregate({
      where: { ...scope, closedAt: { not: null } },
      _sum: { variance: true },
      _count: true,
    }),
  ]);
  return {
    openCount: open,
    closedCount: closed,
    netVariance: roundMoney(toDecimal(variances._sum.variance ?? 0)),
  };
}
