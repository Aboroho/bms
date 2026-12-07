'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { requirePermission } from '@/lib/auth/context';
import { runAction, actionOk, type ActionResult } from '@/lib/http/action-result';
import { prisma } from '@/lib/db/prisma';
import { AppError } from '@/lib/errors/app-error';
import { recordAudit } from '@/lib/utilities/audit';
import { postJournal, postOpeningBalances, reverseJournal, validateJournalLines } from '@/modules/accounting/journal-service';
import { createOwnerMovement } from '@/modules/accounting/owner-movement-service';
import { CHART_OF_ACCOUNTS } from '@/modules/accounting/chart-of-accounts';
import { toDecimal, roundMoney } from '@/lib/formatting/money';

const ACCOUNT_TYPES = ['ASSET', 'LIABILITY', 'EQUITY', 'INCOME', 'EXPENSE', 'CONTRA_ASSET', 'CONTRA_INCOME'] as const;

/**
 * Install (or top up) the standard chart of accounts. Idempotent: existing codes keep their
 * names and settings, missing codes are created so new posting rules never fail silently.
 */
export async function syncChartOfAccountsAction(): Promise<
  ActionResult<{ created: number; protectedCount: number; existing: number }>
> {
  return runAction(async () => {
    const session = await requirePermission('accounting.manage');
    const result = await prisma.$transaction(async (tx) => {
      const existing = await tx.account.findMany({ select: { code: true, isSystem: true, isGroup: true } });
      const byCode = new Map(existing.map((account) => [account.code, account]));
      const known = new Set(existing.map((account) => account.code));
      let created = 0;
      let protectedCount = 0;

      // Parents must exist before children — the seed list is ordered by design.
      for (const seed of CHART_OF_ACCOUNTS) {
        const present = byCode.get(seed.code);
        if (present) {
          // An account that maps to an automatic posting must never be deletable, even if it was
          // created before that mapping existed.
          if (seed.isSystem && !present.isSystem) {
            await tx.account.update({ where: { code: seed.code }, data: { isSystem: true } });
            protectedCount++;
          }
          continue;
        }
        const parent = seed.parentCode
          ? await tx.account.findUnique({ where: { code: seed.parentCode }, select: { id: true } })
          : null;
        await tx.account.create({
          data: {
            code: seed.code,
            name: seed.name,
            type: seed.type,
            normalBalance: seed.normalBalance,
            parentId: parent?.id ?? null,
            isGroup: seed.isGroup ?? false,
            isSystem: seed.isSystem ?? false,
            description: seed.description ?? null,
          },
        });
        created++;
      }

      await recordAudit(tx, session, {
        action: 'accounting.chart_sync',
        entityType: 'Account',
        entityId: null,
        summary: `Chart of accounts synchronised: ${created} account(s) created, ${protectedCount} system account(s) protected, ${known.size} already present`,
        metadata: { created, protectedCount, existing: known.size },
      });
      return { created, protectedCount, existing: known.size };
    });

    revalidatePath('/accounting');
    revalidatePath('/accounting/accounts');
    const parts: string[] = [];
    if (result.created) parts.push(`Added ${result.created} account(s)`);
    if (result.protectedCount) parts.push(`protected ${result.protectedCount} newly mapped system account(s)`);
    return actionOk(
      result,
      parts.length ? `${parts.join(' and ')}.` : 'The chart of accounts was already complete.',
    );
  });
}

export async function saveAccountAction(raw: unknown): Promise<ActionResult<{ accountId: string }>> {
  return runAction(async () => {
    const session = await requirePermission('accounting.manage');
    const input = z
      .object({
        id: z.string().optional().nullable(),
        code: z
          .string()
          .trim()
          .regex(/^\d{4,6}$/, 'Use a numeric code of 4–6 digits (e.g. 5410)'),
        name: z.string().trim().min(2, 'Enter an account name').max(160),
        type: z.enum(ACCOUNT_TYPES),
        parentId: z.string().optional().nullable(),
        normalBalance: z.enum(['DEBIT', 'CREDIT']).optional(),
        description: z.string().trim().max(400).optional().nullable(),
      })
      .parse(raw);

    const normalBalance = input.normalBalance ?? (['LIABILITY', 'EQUITY', 'INCOME', 'CONTRA_ASSET'].includes(input.type) ? 'CREDIT' : 'DEBIT');

    const accountId = await prisma.$transaction(async (tx) => {
      if (input.id) {
        const existing = await tx.account.findUnique({ where: { id: input.id } });
        if (!existing) throw AppError.notFound('Account not found.');
        if (existing.isSystem && existing.type !== input.type) {
          throw AppError.conflict('This is a system account — its type drives postings and cannot be changed.');
        }
        await tx.account.update({
          where: { id: existing.id },
          data: {
            name: input.name,
            type: existing.isSystem ? existing.type : input.type,
            normalBalance: existing.isSystem ? existing.normalBalance : normalBalance,
            parentId: input.parentId || null,
            description: input.description || null,
          },
        });
        await recordAudit(tx, session, {
          action: 'accounting.account_update',
          entityType: 'Account',
          entityId: existing.id,
          summary: `Updated account ${existing.code} — ${input.name}`,
        });
        return existing.id;
      }

      const duplicate = await tx.account.findUnique({ where: { code: input.code } });
      if (duplicate) throw AppError.conflict(`Account code ${input.code} is already in use (${duplicate.name}).`);

      const created = await tx.account.create({
        data: {
          code: input.code,
          name: input.name,
          type: input.type,
          normalBalance,
          parentId: input.parentId || null,
          description: input.description || null,
        },
      });
      await recordAudit(tx, session, {
        action: 'accounting.account_create',
        entityType: 'Account',
        entityId: created.id,
        summary: `Created account ${created.code} — ${created.name}`,
      });
      return created.id;
    });

    revalidatePath('/accounting/accounts');
    return actionOk({ accountId }, input.id ? 'Account updated.' : 'Account created.');
  });
}

export async function setAccountActiveAction(accountId: string, isActive: boolean): Promise<ActionResult> {
  return runAction(async () => {
    const session = await requirePermission('accounting.manage');
    await prisma.$transaction(async (tx) => {
      const account = await tx.account.findUnique({ where: { id: accountId } });
      if (!account) throw AppError.notFound('Account not found.');
      if (account.isSystem && !isActive) throw AppError.conflict('System accounts are required by the posting rules and cannot be deactivated.');
      await tx.account.update({ where: { id: account.id }, data: { isActive } });
      await recordAudit(tx, session, {
        action: isActive ? 'accounting.account_activate' : 'accounting.account_deactivate',
        entityType: 'Account',
        entityId: account.id,
        summary: `${isActive ? 'Activated' : 'Deactivated'} account ${account.code} — ${account.name}`,
      });
    });
    revalidatePath('/accounting/accounts');
    return actionOk(undefined, isActive ? 'Account activated.' : 'Account deactivated — it will be rejected by new postings.');
  });
}

/** Post a manual (adjusting) journal. Both sides must balance to the paisa. */
export async function postManualJournalAction(raw: unknown): Promise<ActionResult<{ entryNumber: string }>> {
  return runAction(async () => {
    const session = await requirePermission('accounting.post');
    const input = z
      .object({
        entryDate: z.string().optional().nullable(),
        description: z.string().trim().min(5, 'Describe what this entry is for').max(400),
        storeId: z.string().optional().nullable(),
        lines: z
          .array(
            z.object({
              accountCode: z.string().trim().min(1, 'Choose an account'),
              debit: z.string().optional().nullable(),
              credit: z.string().optional().nullable(),
              description: z.string().trim().max(200).optional().nullable(),
            }),
          )
          .min(2, 'A journal needs at least two lines'),
      })
      .parse(raw);

    const lines = input.lines
      .map((line) => ({
        accountCode: line.accountCode,
        debit: toDecimal(line.debit || 0),
        credit: toDecimal(line.credit || 0),
        description: line.description ?? undefined,
      }))
      .filter((line) => !line.debit.isZero() || !line.credit.isZero());

    if (lines.length < 2) throw AppError.validation('Enter an amount on at least two lines.');
    const { totalDebit, totalCredit } = validateJournalLines(lines);
    if (!roundMoney(totalDebit).equals(roundMoney(totalCredit))) {
      throw AppError.validation(`Entry is out of balance: debits ${totalDebit.toFixed(2)} vs credits ${totalCredit.toFixed(2)}.`);
    }

    const entryDate = input.entryDate ? new Date(input.entryDate) : new Date();
    if (Number.isNaN(entryDate.getTime())) throw AppError.validation('Enter a valid entry date.');

    const result = await prisma.$transaction(async (tx) => {
      const posted = await postJournal(tx, {
        source: 'MANUAL',
        entryDate,
        description: input.description,
        storeId: input.storeId || null,
        postedById: session.user.id,
        lines,
      });
      await recordAudit(tx, session, {
        action: 'accounting.journal_post',
        entityType: 'JournalEntry',
        entityId: posted.id,
        storeId: input.storeId || null,
        summary: `Posted manual journal ${posted.entryNumber} — ${input.description}`,
        metadata: { totalDebit: totalDebit.toFixed(2), lines: lines.length },
      });
      return posted;
    });

    revalidatePath('/accounting/journals');
    return actionOk({ entryNumber: result.entryNumber }, `Journal ${result.entryNumber} posted.`);
  });
}

export async function reverseJournalAction(journalEntryId: string, reason: string): Promise<ActionResult<{ entryNumber: string }>> {
  return runAction(async () => {
    const session = await requirePermission('accounting.reverse');
    if (reason.trim().length < 10) throw AppError.validation('A reversal reason of at least 10 characters is required.');

    const result = await prisma.$transaction(async (tx) => {
      const reversal = await reverseJournal(tx, journalEntryId, reason, session.user.id);
      await recordAudit(tx, session, {
        action: 'accounting.journal_reverse',
        entityType: 'JournalEntry',
        entityId: journalEntryId,
        summary: `Reversed journal with ${reversal.entryNumber}: ${reason}`,
      });
      return reversal;
    });

    revalidatePath('/accounting/journals');
    revalidatePath(`/accounting/journals/${journalEntryId}`);
    return actionOk({ entryNumber: result.entryNumber }, `Reversal ${result.entryNumber} posted.`);
  });
}

export async function createPeriodAction(raw: unknown): Promise<ActionResult<{ periodId: string }>> {
  return runAction(async () => {
    const session = await requirePermission('accounting.periods');
    const input = z
      .object({
        name: z.string().trim().min(3, 'Name the period, e.g. December 2026').max(40),
        startDate: z.string().min(1, 'Choose a start date'),
        endDate: z.string().min(1, 'Choose an end date'),
      })
      .parse(raw);

    const startDate = new Date(`${input.startDate}T00:00:00.000Z`);
    const endDate = new Date(`${input.endDate}T23:59:59.999Z`);
    if (endDate <= startDate) throw AppError.validation('The end date must be after the start date.');

    const periodId = await prisma.$transaction(async (tx) => {
      const overlap = await tx.accountingPeriod.findFirst({
        where: { OR: [{ startDate: { lte: endDate }, endDate: { gte: startDate } }] },
      });
      if (overlap) throw AppError.conflict(`These dates overlap "${overlap.name}". Periods must not overlap — journals would be controlled twice.`);

      const period = await tx.accountingPeriod.create({ data: { name: input.name, startDate, endDate, status: 'OPEN' } });
      await recordAudit(tx, session, {
        action: 'accounting.period_create',
        entityType: 'AccountingPeriod',
        entityId: period.id,
        summary: `Created accounting period ${period.name}`,
      });
      return period.id;
    });

    revalidatePath('/accounting/periods');
    return actionOk({ periodId }, 'Period created.');
  });
}

export async function setPeriodStatusAction(periodId: string, status: 'OPEN' | 'LOCKED' | 'CLOSED', reason?: string): Promise<ActionResult> {
  return runAction(async () => {
    const session = await requirePermission('accounting.periods');
    if (status !== 'OPEN' && (!reason || reason.trim().length < 10)) {
      throw AppError.validation('Explain why the period is being locked or closed (10+ characters).');
    }

    await prisma.$transaction(async (tx) => {
      const period = await tx.accountingPeriod.findUnique({ where: { id: periodId } });
      if (!period) throw AppError.notFound('Period not found.');
      if (period.status === 'CLOSED' && status !== 'CLOSED') {
        throw AppError.conflict('A closed period cannot be reopened — create a new period and post an adjusting entry there.');
      }

      await tx.accountingPeriod.update({
        where: { id: period.id },
        data: {
          status,
          lockedAt: status === 'LOCKED' ? new Date() : period.lockedAt,
          lockedById: status === 'LOCKED' ? session.user.id : period.lockedById,
          closedAt: status === 'CLOSED' ? new Date() : period.closedAt,
          reopenedAt: status === 'OPEN' ? new Date() : period.reopenedAt,
          reopenedById: status === 'OPEN' ? session.user.id : period.reopenedById,
          reopenReason: status === 'OPEN' ? (reason ?? null) : period.reopenReason,
        },
      });

      await recordAudit(tx, session, {
        action: `accounting.period_${status.toLowerCase()}`,
        entityType: 'AccountingPeriod',
        entityId: period.id,
        summary: `Period ${period.name}: ${period.status} → ${status}${reason ? ` — ${reason}` : ''}`,
      });
    });

    revalidatePath('/accounting/periods');
    return actionOk(undefined, `Period ${status.toLowerCase()}.`);
  });
}

/**
 * Post the opening balances for a new set of books.
 *
 * The action is deliberately all-or-nothing: a set that does not balance is refused, a second
 * opening for the same date is refused, and the resulting journal is idempotent on its source.
 * Once trading has started the opening figures are history — corrections belong in a manual
 * journal, never in a rewrite.
 */
export async function postOpeningBalancesAction(raw: unknown): Promise<ActionResult<{ entryNumber: string; balancingEquity: string }>> {
  return runAction(async () => {
    const session = await requirePermission('accounting.post');
    const input = z
      .object({
        asOfDate: z.string().min(1, 'Choose the opening date'),
        notes: z.string().trim().max(400).optional().nullable(),
        storeId: z.string().optional().nullable(),
        lines: z
          .array(
            z.object({
              accountCode: z.string().trim().min(1, 'Choose an account'),
              debit: z.string().optional().nullable(),
              credit: z.string().optional().nullable(),
            }),
          )
          .min(1, 'Enter at least one opening balance'),
      })
      .parse(raw);

    const asOfDate = new Date(`${input.asOfDate}T00:00:00.000Z`);
    if (Number.isNaN(asOfDate.getTime())) throw AppError.validation('Enter a valid opening date.');

    // The safest moment for an opening balance is before any trading date exists in the books.
    const laterPosting = await prisma.journalEntry.findFirst({
      where: { entryDate: { gt: asOfDate }, source: { not: 'OPENING_BALANCE' } },
      select: { entryNumber: true, entryDate: true },
      orderBy: { entryDate: 'asc' },
    });
    if (laterPosting) {
      throw AppError.conflict(
        `The books already contain journal ${laterPosting.entryNumber} dated after ${input.asOfDate}. An opening balance must predate all activity — use a manual adjusting journal instead.`,
      );
    }

    const result = await prisma.$transaction(async (tx) => {
      const posted = await postOpeningBalances(tx, {
        asOfDate,
        lines: input.lines.map((line) => ({
          accountCode: line.accountCode,
          debit: line.debit || 0,
          credit: line.credit || 0,
        })),
        notes: input.notes ?? null,
        postedById: session.user.id,
        storeId: input.storeId || null,
      });

      await recordAudit(tx, session, {
        action: 'accounting.opening_balances',
        entityType: 'JournalEntry',
        entityId: posted.id,
        storeId: input.storeId || null,
        summary: `Posted opening balances (${posted.linesWritten} account(s), balancing equity ${posted.balancingEquity.toFixed(2)}) as of ${input.asOfDate}`,
        metadata: { entryNumber: posted.entryNumber, balancingEquity: posted.balancingEquity.toFixed(2) },
      });
      return posted;
    });

    revalidatePath('/accounting/opening-balances');
    revalidatePath('/accounting/journals');
    revalidatePath('/accounting');
    return actionOk(
      { entryNumber: result.entryNumber, balancingEquity: result.balancingEquity.toFixed(2) },
      `Opening balances posted as ${result.entryNumber}.`,
    );
  });
}

const ownerMovementSchema = z.object({
  kind: z.enum(['INVESTMENT', 'WITHDRAWAL']),
  amount: z.string().trim().min(1, 'Enter an amount'),
  movementDate: z.string().min(1, 'Choose a date'),
  reason: z.string().trim().min(5, 'Say why the owner moved this money').max(400),
  storeId: z.string().optional().nullable(),
  accountCode: z.string().trim().optional().nullable(),
});

/**
 * Record an owner investment or withdrawal.
 *
 * Kept out of the expense screen on purpose: neither is a profit-and-loss event. The action
 * delegates every rule (positive amount, reason required, no overdrawn withdrawal, one journal,
 * audit) to the service so the same guarantees hold if a second caller is added later.
 */
export async function createOwnerMovementAction(
  raw: unknown,
): Promise<ActionResult<{ reference: string; journalNumber: string | null }>> {
  return runAction(async () => {
    const session = await requirePermission('accounting.post');
    const input = ownerMovementSchema.parse(raw);

    const movementDate = new Date(`${input.movementDate}T12:00:00.000`);
    if (Number.isNaN(movementDate.getTime())) throw AppError.validation('Enter a valid date.');

    const result = await createOwnerMovement(session, {
      kind: input.kind,
      amount: input.amount,
      movementDate,
      reason: input.reason,
      storeId: input.storeId || null,
      accountCode: input.accountCode || undefined,
    });

    revalidatePath('/accounting/owner-movements');
    revalidatePath('/accounting');
    return actionOk(
      { reference: result.reference, journalNumber: result.journalNumber },
      `${input.kind === 'INVESTMENT' ? 'Investment' : 'Withdrawal'} ${result.reference} recorded${result.journalNumber ? ` — journal ${result.journalNumber}` : ''}.`,
    );
  });
}
