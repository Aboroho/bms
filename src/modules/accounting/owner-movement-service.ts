import 'server-only';

import { Prisma } from '@prisma/client';
import { prisma, type TxClient } from '@/lib/db/prisma';
import { roundMoney, toDecimal } from '@/lib/formatting/money';
import { AppError } from '@/lib/errors/app-error';
import { recordAudit } from '@/lib/utilities/audit';
import { nextDocumentNumber } from '@/lib/utilities/documents';
import { postOwnerMovement } from '@/modules/accounting/postings';
import { ACC } from '@/modules/accounting/chart-of-accounts';
import type { ActiveSession } from '@/lib/auth/session';

export type OwnerMovementKind = 'INVESTMENT' | 'WITHDRAWAL';

export interface CreateOwnerMovementInput {
  kind: OwnerMovementKind;
  amount: string | number;
  movementDate: Date;
  reason: string;
  storeId?: string | null;
  accountCode?: string;
}

/**
 * Record money the owner puts into or takes out of the business.
 *
 * Why this is not an Expense: a withdrawal is a return of capital, not a cost. Booking it as an
 * expense would understate profit and overstate the owner's stake — the single most common
 * bookkeeping error in a small shop. It posts against 3010 Owner's Capital (in) or 3020 Owner's
 * Drawings (out), never a 5xxx account.
 *
 * The movement row and its journal commit together; the journal is idempotent on the movement id,
 * so a retried request cannot double-post.
 */
export async function createOwnerMovement(session: ActiveSession, input: CreateOwnerMovementInput) {
  const amount = roundMoney(toDecimal(input.amount));
  if (amount.lessThanOrEqualTo(0)) throw AppError.validation('Amount must be greater than zero.');
  if (!input.reason || input.reason.trim().length < 5) {
    throw AppError.validation('Say why the owner moved this money (at least 5 characters).');
  }
  const movementDate = input.movementDate instanceof Date ? input.movementDate : new Date(input.movementDate);
  if (Number.isNaN(movementDate.getTime())) throw AppError.validation('Enter a valid date for the movement.');

  const accountCode = input.accountCode || ACC.CASH;

  return prisma.$transaction(async (tx: TxClient) => {
    // A withdrawal cannot take out more cash than the chosen account actually holds. Checked
    // against the ledger, not a running total, so it reflects every posting to that account.
    if (input.kind === 'WITHDRAWAL') {
      const balance = await accountBalance(tx, accountCode, input.storeId ?? null);
      if (amount.greaterThan(balance)) {
        throw AppError.conflict(
          `A withdrawal of ${amount.toFixed(2)} would overdraw ${accountCode} (current balance ${balance.toFixed(2)}). Record a smaller withdrawal or a transfer from another cash account.`,
        );
      }
    }

    const reference = await nextDocumentNumber(tx, 'OWNER');
    const movement = await tx.ownerMovement.create({
      data: {
        reference,
        kind: input.kind,
        amount,
        storeId: input.storeId ?? null,
        accountCode,
        movementDate,
        reason: input.reason.trim(),
        createdById: session.user.id,
      },
    });

    const journal = await postOwnerMovement(tx, {
      id: movement.id,
      kind: input.kind,
      storeId: input.storeId ?? null,
      entryDate: movementDate,
      amount,
      accountCode,
      notes: `${reference} — ${input.reason.trim()}`,
      postedById: session.user.id,
    });

    await recordAudit(tx, session, {
      action: `owner.${input.kind.toLowerCase()}`,
      entityType: 'OwnerMovement',
      entityId: movement.id,
      storeId: input.storeId ?? null,
      summary: `Owner ${input.kind === 'INVESTMENT' ? 'investment' : 'withdrawal'} ${reference}: ${amount.toFixed(2)} (${input.reason.trim()})`,
      metadata: { amount: amount.toFixed(2), accountCode, journal: journal?.entryNumber ?? null },
    });

    return { id: movement.id, reference, journalNumber: journal?.entryNumber ?? null, amount };
  });
}

/** Signed balance of an account code (debit − credit), optionally scoped to a store. */
async function accountBalance(tx: TxClient, accountCode: string, storeId: string | null): Promise<Prisma.Decimal> {
  const rows = await tx.journalLine.aggregate({
    where: {
      account: { code: accountCode },
      journalEntry: { status: { in: ['POSTED', 'REVERSED'] } },
      ...(storeId ? { storeId } : {}),
    },
    _sum: { debit: true, credit: true },
  });
  return roundMoney(toDecimal(rows._sum.debit ?? 0).minus(toDecimal(rows._sum.credit ?? 0)));
}

/** Everything the owner has put in and taken out, for the dashboard and the tax file. */
export async function ownerMovementSummary(params: { from?: Date; to?: Date; storeId?: string | null } = {}) {
  const where = {
    ...(params.storeId ? { storeId: params.storeId } : {}),
    ...(params.from || params.to
      ? { movementDate: { ...(params.from ? { gte: params.from } : {}), ...(params.to ? { lte: params.to } : {}) } }
      : {}),
  };
  const [invested, withdrawn] = await Promise.all([
    prisma.ownerMovement.aggregate({ where: { ...where, kind: 'INVESTMENT' }, _sum: { amount: true } }),
    prisma.ownerMovement.aggregate({ where: { ...where, kind: 'WITHDRAWAL' }, _sum: { amount: true } }),
  ]);
  const totalIn = roundMoney(toDecimal(invested._sum.amount ?? 0));
  const totalOut = roundMoney(toDecimal(withdrawn._sum.amount ?? 0));
  return { totalIn, totalOut, net: roundMoney(totalIn.minus(totalOut)) };
}
