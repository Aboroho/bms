import 'server-only';
import { prisma } from '@/lib/db/prisma';
import { periodKey } from '@/lib/formatting/date';

/**
 * Human readable document numbers, e.g. ORD-2026-000123.
 *
 * Numbers come from an atomically incremented row in `document_sequences` inside a
 * transaction, so concurrent order creation can never duplicate a number even under
 * load. The yearly/periodic component resets the counter.
 */
export type DocumentScope =
  | 'ORDER'
  | 'PURCHASE'
  | 'RECEIPT'
  | 'TRANSFER'
  | 'ADJUSTMENT'
  | 'COUNT'
  | 'PAYMENT'
  | 'REFUND'
  | 'RETURN'
  | 'EXCHANGE'
  | 'EXPENSE'
  | 'PRODUCTION'
  | 'JOURNAL'
  | 'SUPPLIER_PAYMENT'
  | 'CUSTOMER'
  | 'SUPPLIER'
  | 'EMPLOYEE'
  | 'STOCK_COUNT'
  | 'OWNER';

const PREFIX: Record<DocumentScope, string> = {
  ORDER: 'ORD',
  PURCHASE: 'PO',
  RECEIPT: 'GRN',
  TRANSFER: 'TRF',
  ADJUSTMENT: 'ADJ',
  COUNT: 'CNT',
  PAYMENT: 'RCP',
  REFUND: 'REF',
  RETURN: 'RTN',
  EXCHANGE: 'EXC',
  EXPENSE: 'EXP',
  PRODUCTION: 'PRD',
  JOURNAL: 'JV',
  SUPPLIER_PAYMENT: 'SPP',
  CUSTOMER: 'CUS',
  SUPPLIER: 'SUP',
  EMPLOYEE: 'EMP',
  STOCK_COUNT: 'CNT',
  OWNER: 'OWN',
};

type Db = Pick<typeof prisma, 'documentSequence'> | Parameters<Parameters<typeof prisma.$transaction>[0]>[0];

/** Generate the next number for a scope. MUST run inside a transaction for atomicity. */
export async function nextDocumentNumber(tx: Db, scope: DocumentScope, date: Date = new Date()): Promise<string> {
  const period = periodKey(date).slice(0, 4); // yearly sequence
  const key = `${scope}:${period}`;
  const row = await (tx as typeof prisma).documentSequence.upsert({
    where: { scope_period: { scope: key, period } },
    create: { scope: key, period, lastValue: 1 },
    update: { lastValue: { increment: 1 } },
  });
  return `${PREFIX[scope]}-${period}-${String(row.lastValue).padStart(6, '0')}`;
}

/** Non-transactional helper for low-volume masters (customers, suppliers). */
export async function nextMasterCode(scope: DocumentScope, date: Date = new Date()): Promise<string> {
  return prisma.$transaction((tx) => nextDocumentNumber(tx, scope, date));
}
