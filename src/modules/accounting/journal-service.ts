import 'server-only';
import { Prisma, type JournalSource } from '@prisma/client';
import { prisma, type TxClient } from '@/lib/db/prisma';
import { Decimal, roundMoney, toDecimal, type DecimalLike } from '@/lib/formatting/money';
import { AppError } from '@/lib/errors/app-error';
import { logger } from '@/lib/logging/logger';
import { nextDocumentNumber } from '@/lib/utilities/documents';
import { startOfDay, endOfDay, formatDate } from '@/lib/formatting/date';
import { getSetting } from '@/lib/settings/settings-service';
import { ACC } from '@/modules/accounting/chart-of-accounts';

/**
 * Journal posting service — the ONLY way journal rows are created.
 *
 * Guarantees:
 *   1. Double entry: total debits === total credits or the posting is rejected.
 *   2. Idempotency: one posting per (source, sourceId). Repeated calls return the
 *      existing entry instead of creating a duplicate.
 *   3. Period control: no posting into LOCKED or CLOSED periods.
 *   4. Immutability: posted entries are never updated or deleted; corrections are
 *      reversals that reference the original entry.
 *   5. Every line is attributed to a store when the event is store-specific, so
 *      store-wise profitability is a genuine aggregation of journal lines.
 */

export interface JournalLineInput {
  accountCode: string;
  debit?: DecimalLike;
  credit?: DecimalLike;
  description?: string;
  storeId?: string | null;
}

export interface PostJournalInput {
  source: JournalSource;
  /** Idempotency key; required for automatic postings, optional for manual journals. */
  sourceId?: string | null;
  entryDate?: Date;
  description: string;
  storeId?: string | null;
  orderId?: string | null;
  purchaseId?: string | null;
  returnId?: string | null;
  refundId?: string | null;
  expenseId?: string | null;
  courierPaymentId?: string | null;
  ownerMovementId?: string | null;
  postedById?: string | null;
  lines: JournalLineInput[];
}

export interface PostedJournal {
  id: string;
  entryNumber: string;
  totalDebit: Prisma.Decimal;
  totalCredit: Prisma.Decimal;
  alreadyExisted: boolean;
}

/** Validate that a set of lines is a balanced, non-empty, single-sided ledger entry. */
export function validateJournalLines(lines: JournalLineInput[]): {
  totalDebit: Prisma.Decimal;
  totalCredit: Prisma.Decimal;
} {
  if (!lines.length) throw new AppError('UNBALANCED_JOURNAL', 'A journal entry needs at least two lines.');
  let totalDebit = new Decimal(0);
  let totalCredit = new Decimal(0);
  for (const line of lines) {
    const debit = roundMoney(toDecimal(line.debit ?? 0));
    const credit = roundMoney(toDecimal(line.credit ?? 0));
    if (debit.isNegative() || credit.isNegative()) {
      throw AppError.validation('Journal amounts cannot be negative.');
    }
    if (debit.isZero() && credit.isZero()) {
      throw new AppError('UNBALANCED_JOURNAL', 'Journal lines with no amount are not allowed.');
    }
    if (!debit.isZero() && !credit.isZero()) {
      throw new AppError('UNBALANCED_JOURNAL', 'A journal line must have either a debit or a credit, not both.');
    }
    if (!line.accountCode) throw AppError.validation('Every journal line needs an account.');
    totalDebit = totalDebit.plus(debit);
    totalCredit = totalCredit.plus(credit);
  }
  if (!totalDebit.equals(totalCredit)) {
    throw new AppError(
      'UNBALANCED_JOURNAL',
      `Journal is not balanced: debits ${totalDebit.toFixed(2)} ≠ credits ${totalCredit.toFixed(2)}.`,
    );
  }
  if (totalDebit.isZero()) {
    throw new AppError('UNBALANCED_JOURNAL', 'A zero-value journal entry is not allowed.');
  }
  return { totalDebit: roundMoney(totalDebit), totalCredit: roundMoney(totalCredit) };
}

/** Find the accounting period that contains a date (if periods are configured). */
async function findPeriodForDate(tx: TxClient, date: Date) {
  return tx.accountingPeriod.findFirst({
    where: { startDate: { lte: date }, endDate: { gte: date } },
    orderBy: { startDate: 'desc' },
  });
}

/**
 * Post a balanced journal entry. MUST be called inside the transaction that performs the
 * operational change so the business document and its accounting effect commit together.
 */
export async function postJournal(tx: TxClient, input: PostJournalInput): Promise<PostedJournal> {
  // ---- idempotency
  if (input.sourceId) {
    const existing = await tx.journalEntry.findUnique({
      where: { source_sourceId: { source: input.source, sourceId: input.sourceId } },
      select: { id: true, entryNumber: true, totalDebit: true, totalCredit: true },
    });
    if (existing) {
      return { ...existing, alreadyExisted: true };
    }
  }

  const { totalDebit, totalCredit } = validateJournalLines(input.lines);
  const entryDate = input.entryDate ?? new Date();

  // ---- period control
  // A period that exists must be open, always. Whether a period must *exist* is policy
  // (`accounting.require_period_for_postings`): during a first deployment postings can be
  // allowed before any period has been opened, and the owner can tighten that later.
  const period = await findPeriodForDate(tx, entryDate);
  if (period && period.status !== 'OPEN') {
    throw new AppError(
      'PERIOD_LOCKED',
      `The accounting period "${period.name}" is ${period.status.toLowerCase()}. Reopen it before posting dated ${formatDate(
        entryDate,
      )}.`,
    );
  }
  if (!period && (await getSetting<boolean>('accounting.require_period_for_postings'))) {
    throw new AppError(
      'PERIOD_LOCKED',
      `No accounting period covers ${formatDate(
        entryDate,
      )}. Settings require an open period for every posting — open one before continuing.`,
    );
  }

  // ---- resolve accounts (fail loudly if the chart of accounts is incomplete)
  const codes = Array.from(new Set(input.lines.map((l) => l.accountCode)));
  const accounts = await tx.account.findMany({ where: { code: { in: codes } }, select: { id: true, code: true, isActive: true } });
  const byCode = new Map(accounts.map((a) => [a.code, a]));
  const missing = codes.filter((c) => !byCode.has(c));
  if (missing.length) {
    throw AppError.validation(`Unknown account code(s): ${missing.join(', ')}. Check the chart of accounts.`);
  }
  const inactive = accounts.filter((a) => !a.isActive).map((a) => a.code);
  if (inactive.length) {
    throw AppError.validation(`Account(s) ${inactive.join(', ')} are inactive and cannot be posted to.`);
  }

  const entryNumber = await nextDocumentNumber(tx, 'JOURNAL', entryDate);

  const entry = await tx.journalEntry.create({
    data: {
      entryNumber,
      entryDate,
      periodId: period?.id ?? null,
      source: input.source,
      sourceId: input.sourceId ?? null,
      description: input.description.slice(0, 400),
      storeId: input.storeId ?? null,
      orderId: input.orderId ?? null,
      purchaseId: input.purchaseId ?? null,
      returnId: input.returnId ?? null,
      refundId: input.refundId ?? null,
      expenseId: input.expenseId ?? null,
      courierPaymentId: input.courierPaymentId ?? null,
      ownerMovementId: input.ownerMovementId ?? null,
      totalDebit,
      totalCredit,
      status: 'POSTED',
      postedById: input.postedById ?? null,
      lines: {
        create: input.lines.map((line, index) => ({
          accountId: byCode.get(line.accountCode)!.id,
          storeId: line.storeId ?? input.storeId ?? null,
          debit: roundMoney(toDecimal(line.debit ?? 0)),
          credit: roundMoney(toDecimal(line.credit ?? 0)),
          description: line.description?.slice(0, 400) ?? null,
          lineNo: index + 1,
        })),
      },
    },
  });

  logger.info('accounting.journal_posted', {
    journalId: entry.id,
    entryNumber,
    source: input.source,
    sourceId: input.sourceId,
    totalDebit: totalDebit.toFixed(2),
  });

  return { id: entry.id, entryNumber, totalDebit, totalCredit, alreadyExisted: false };
}

/**
 * Reverse a posted entry. Used for corrections — never edit a posted journal.
 * The reversal is a new entry with debits and credits swapped.
 */
export async function reverseJournal(
  tx: TxClient,
  journalEntryId: string,
  reason: string,
  postedById?: string,
  date?: Date,
): Promise<PostedJournal> {
  const original = await tx.journalEntry.findUnique({
    where: { id: journalEntryId },
    include: { lines: { include: { account: true } }, reversedBy: true },
  });
  if (!original) throw AppError.notFound('Journal entry not found.');
  if (original.status === 'REVERSED' || original.reversedBy) {
    throw AppError.conflict('This journal entry has already been reversed.');
  }
  if (original.reversalOfId) {
    throw AppError.conflict('A reversal entry cannot itself be reversed; post a correcting entry instead.');
  }

  const entryDate = date ?? new Date();
  const entryNumber = await nextDocumentNumber(tx, 'JOURNAL', entryDate);
  const period = await findPeriodForDate(tx, entryDate);
  if (period && period.status !== 'OPEN') {
    throw new AppError('PERIOD_LOCKED', `The accounting period "${period.name}" is ${period.status.toLowerCase()}.`);
  }

  const reversal = await tx.journalEntry.create({
    data: {
      entryNumber,
      entryDate,
      periodId: period?.id ?? null,
      source: 'MANUAL',
      sourceId: `REVERSAL:${original.id}`,
      description: `Reversal of ${original.entryNumber}: ${reason}`.slice(0, 400),
      storeId: original.storeId,
      orderId: original.orderId,
      purchaseId: original.purchaseId,
      returnId: original.returnId,
      refundId: original.refundId,
      expenseId: original.expenseId,
      courierPaymentId: original.courierPaymentId,
      totalDebit: original.totalCredit,
      totalCredit: original.totalDebit,
      status: 'POSTED',
      postedById: postedById ?? null,
      reversalOfId: original.id,
      lines: {
        create: original.lines.map((line, index) => ({
          accountId: line.accountId,
          storeId: line.storeId,
          debit: line.credit,
          credit: line.debit,
          description: `Reversal: ${line.description ?? original.description}`.slice(0, 400),
          lineNo: index + 1,
        })),
      },
    },
  });

  await tx.journalEntry.update({ where: { id: original.id }, data: { status: 'REVERSED' } });

  logger.info('accounting.journal_reversed', {
    originalId: original.id,
    reversalId: reversal.id,
    reason,
  });

  return {
    id: reversal.id,
    entryNumber,
    totalDebit: original.totalCredit,
    totalCredit: original.totalDebit,
    alreadyExisted: false,
  };
}

/** Trial-balance style aggregate used by reports and the posting guard. */
export async function journalTotals(from: Date, to: Date, storeId?: string | null) {
  const result = await prisma.journalLine.aggregate({
    where: {
      journalEntry: { status: { in: ['POSTED', 'REVERSED'] }, entryDate: { gte: from, lte: to } },
      ...(storeId ? { storeId } : {}),
    },
    _sum: { debit: true, credit: true },
  });
  return {
    debit: roundMoney(toDecimal(result._sum.debit ?? 0)),
    credit: roundMoney(toDecimal(result._sum.credit ?? 0)),
  };
}

/**
 * Verify that every posted journal is balanced and that the whole ledger balances.
 * Used by the accounting health check and by tests.
 */
export async function verifyLedgerIntegrity(): Promise<{
  ok: boolean;
  unbalanced: Array<{ id: string; entryNumber: string; debit: string; credit: string }>;
  ledgerDebit: string;
  ledgerCredit: string;
}> {
  const rows = await prisma.$queryRaw<
    Array<{ id: string; entryNumber: string; debit: Prisma.Decimal; credit: Prisma.Decimal }>
  >`SELECT je.id, je.entryNumber,
           COALESCE(SUM(jl.debit), 0) AS debit,
           COALESCE(SUM(jl.credit), 0) AS credit
      FROM journal_entries je
      JOIN journal_lines jl ON jl.journalEntryId = je.id
     GROUP BY je.id, je.entryNumber
    HAVING ABS(COALESCE(SUM(jl.debit), 0) - COALESCE(SUM(jl.credit), 0)) > 0.005`;

  const totals = await prisma.journalLine.aggregate({ _sum: { debit: true, credit: true } });
  const ledgerDebit = roundMoney(toDecimal(totals._sum.debit ?? 0));
  const ledgerCredit = roundMoney(toDecimal(totals._sum.credit ?? 0));

  return {
    ok: rows.length === 0 && ledgerDebit.equals(ledgerCredit),
    unbalanced: rows.map((r) => ({
      id: r.id,
      entryNumber: r.entryNumber,
      debit: String(r.debit),
      credit: String(r.credit),
    })),
    ledgerDebit: ledgerDebit.toFixed(2),
    ledgerCredit: ledgerCredit.toFixed(2),
  };
}

/**
 * Monthly activity per account — the primitive behind the trial balance, P&L and balance
 * sheet. Aggregated in SQL (grouped) to avoid N+1 queries.
 */
export async function accountActivity(params: {
  from: Date;
  to: Date;
  storeId?: string | null;
  accountTypes?: Array<
    'ASSET' | 'LIABILITY' | 'EQUITY' | 'INCOME' | 'EXPENSE' | 'CONTRA_ASSET' | 'CONTRA_INCOME'
  >;
}) {
  const from = startOfDay(params.from);
  const to = endOfDay(params.to);
  const accounts = await prisma.account.findMany({
    where: {
      isActive: true,
      ...(params.accountTypes ? { type: { in: params.accountTypes } } : {}),
    },
    include: {
      lines: {
        where: {
          journalEntry: { status: { in: ['POSTED', 'REVERSED'] }, entryDate: { gte: from, lte: to } },
          ...(params.storeId ? { storeId: params.storeId } : {}),
        },
        select: { debit: true, credit: true },
      },
    },
    orderBy: { code: 'asc' },
  });

  return accounts.map((account) => {
    const debit = account.lines.reduce<Prisma.Decimal>((a, l) => a.plus(l.debit), new Decimal(0));
    const credit = account.lines.reduce<Prisma.Decimal>((a, l) => a.plus(l.credit), new Decimal(0));
    const isDebitNormal = account.normalBalance === 'DEBIT';
    const balance = isDebitNormal ? debit.minus(credit) : credit.minus(debit);
    return {
      id: account.id,
      code: account.code,
      name: account.name,
      type: account.type,
      normalBalance: account.normalBalance,
      isGroup: account.isGroup,
      debit: roundMoney(debit),
      credit: roundMoney(credit),
      balance: roundMoney(balance),
    };
  });
}

/** Balance-sheet accounts additionally need all activity BEFORE the period start. */
export async function openingBalanceForAccounts(params: { before: Date; storeId?: string | null }) {
  const rows = await prisma.journalLine.groupBy({
    by: ['accountId'],
    where: {
      journalEntry: { status: { in: ['POSTED', 'REVERSED'] }, entryDate: { lt: startOfDay(params.before) } },
      ...(params.storeId ? { storeId: params.storeId } : {}),
    },
    _sum: { debit: true, credit: true },
  });
  return new Map(
    rows.map((r) => [r.accountId, { debit: roundMoney(toDecimal(r._sum.debit ?? 0)), credit: roundMoney(toDecimal(r._sum.credit ?? 0)) }]),
  );
}

/**
 * Opening balances.
 *
 * A new deployment starts with real assets, real liabilities and a real owner stake; those
 * numbers have to enter the ledger somehow. They are entered here as a set, dated on the
 * opening date, and posted as a single balanced journal:
 *
 *   - each account's opening amount is stored on `AccountOpeningBalance` (the auditable input),
 *   - the journal's other side is `3200 Opening Balance Equity` (the balancing figure),
 *   - a set that does not balance cannot be posted at all.
 *
 * The journal is idempotent on `(OPENING_BALANCE, asOfDate)`: re-entering the same opening date
 * replaces nothing silently — it is refused, because rewriting an opening balance after
 * trading has begun would falsify history. Correct it with a manual journal instead.
 */
export interface OpeningBalanceLine {
  accountCode: string;
  debit: DecimalLike;
  credit: DecimalLike;
}

export async function postOpeningBalances(
  tx: TxClient,
  input: {
    asOfDate: Date;
    lines: OpeningBalanceLine[];
    notes?: string | null;
    postedById?: string | null;
    storeId?: string | null;
  },
): Promise<PostedJournal & { linesWritten: number; balancingEquity: Prisma.Decimal }> {
  const asOfDate = startOfDay(input.asOfDate);
  if (Number.isNaN(asOfDate.getTime())) throw AppError.validation('Enter a valid opening date.');

  const lines = input.lines
    .map((line) => ({
      accountCode: line.accountCode,
      debit: roundMoney(toDecimal(line.debit ?? 0)),
      credit: roundMoney(toDecimal(line.credit ?? 0)),
    }))
    .filter((line) => !line.debit.isZero() || !line.credit.isZero());

  if (lines.length === 0) throw AppError.validation('Enter at least one opening balance.');
  for (const line of lines) {
    if (line.debit.isNegative() || line.credit.isNegative()) {
      throw AppError.validation(`Account ${line.accountCode}: opening amounts cannot be negative.`);
    }
    if (!line.debit.isZero() && !line.credit.isZero()) {
      throw AppError.validation(`Account ${line.accountCode}: enter a debit or a credit, not both.`);
    }
  }

  const openingEquityCode = ACC.OPENING_BALANCE_EQUITY;
  if (lines.some((line) => line.accountCode === openingEquityCode)) {
    throw AppError.validation(
      `Account ${openingEquityCode} is the balancing account and cannot be part of the entered set.`,
    );
  }

  // Only balance-sheet accounts can carry an opening balance. Carrying an income or expense
  // forward as "opening" would mix two different periods in one figure.
  const accounts = await tx.account.findMany({
    where: { code: { in: lines.map((line) => line.accountCode) } },
    select: { id: true, code: true, type: true, isGroup: true, isActive: true },
  });
  const byCode = new Map(accounts.map((account) => [account.code, account]));
  for (const line of lines) {
    const account = byCode.get(line.accountCode);
    if (!account) throw AppError.validation(`Unknown account code ${line.accountCode}.`);
    if (account.isGroup) throw AppError.validation(`Account ${account.code} is a group heading, not a posting account.`);
    if (!account.isActive) throw AppError.validation(`Account ${account.code} is inactive.`);
    if (account.type === 'INCOME' || account.type === 'EXPENSE' || account.type === 'CONTRA_INCOME') {
      throw AppError.validation(
        `Account ${account.code} is ${account.type.toLowerCase()}. Opening balances apply to assets, liabilities and equity only — prior-year profit is carried in retained earnings (${ACC.RETAINED_EARNINGS}).`,
      );
    }
  }

  const totalDebit = roundMoney(lines.reduce((sum, line) => sum.plus(line.debit), new Decimal(0)));
  const totalCredit = roundMoney(lines.reduce((sum, line) => sum.plus(line.credit), new Decimal(0)));
  const balancingEquity = roundMoney(totalDebit.minus(totalCredit));

  const journalLines: Array<{ accountCode: string; debit: Prisma.Decimal; credit: Prisma.Decimal }> = [
    ...lines.map((line) => ({ accountCode: line.accountCode, debit: line.debit, credit: line.credit })),
  ];
  if (balancingEquity.greaterThan(0)) {
    // Debits exceed credits: the owner's stake is the difference.
    journalLines.push({ accountCode: openingEquityCode, debit: new Decimal(0), credit: balancingEquity });
  } else if (balancingEquity.lessThan(0)) {
    // Credits exceed debits: the difference is a negative stake (drawings exceed capital).
    journalLines.push({ accountCode: openingEquityCode, debit: balancingEquity.negated(), credit: new Decimal(0) });
  } else {
    throw AppError.validation('The opening set already balances — against which equity? Enter the owner stake or adjust the amounts.');
  }

  const sourceId = asOfDate.toISOString().slice(0, 10);
  const existing = await tx.journalEntry.findUnique({
    where: { source_sourceId: { source: 'OPENING_BALANCE', sourceId } },
    select: { id: true, entryNumber: true },
  });
  if (existing) {
    throw AppError.conflict(
      `Opening balances for ${sourceId} are already posted as ${existing.entryNumber}. Post a manual correcting journal instead of rewriting the opening.`,
    );
  }

  const posted = await postJournal(tx, {
    source: 'OPENING_BALANCE',
    sourceId,
    entryDate: asOfDate,
    description: `Opening balances as of ${formatDate(asOfDate)}${input.notes ? ` — ${input.notes}` : ''}`,
    storeId: input.storeId ?? null,
    postedById: input.postedById ?? null,
    lines: journalLines,
  });

  // Store the entered figures (not the balancing line) so the screen can show what was entered.
  // A plain create is correct: re-posting the same opening date is refused above, and a NULL
  // storeId does not participate in a MySQL unique index, so an upsert would not dedupe anyway.
  for (const line of lines) {
    await tx.accountOpeningBalance.create({
      data: {
        accountId: byCode.get(line.accountCode)!.id,
        asOfDate,
        storeId: input.storeId ?? null,
        debit: line.debit,
        credit: line.credit,
        notes: input.notes ?? null,
      },
    });
  }

  logger.info('accounting.opening_balances_posted', {
    entryNumber: posted.entryNumber,
    asOfDate: sourceId,
    accounts: lines.length,
    balancingEquity: balancingEquity.toFixed(2),
  });

  return { ...posted, linesWritten: lines.length, balancingEquity };
}
