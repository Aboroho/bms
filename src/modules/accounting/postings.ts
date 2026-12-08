import 'server-only';
import type { TxClient } from '@/lib/db/prisma';
import { Decimal, roundMoney, toDecimal, type DecimalLike } from '@/lib/formatting/money';
import { AppError } from '@/lib/errors/app-error';
import { postJournal, type JournalLineInput } from './journal-service';
import { ACC, salesAccountForOrderType, cashAccountForMethod, type AccountCode } from './chart-of-accounts';

/**
 * Business-event → journal mappings.
 *
 * Each function documents its debit/credit logic in full so that an accountant can audit
 * the system's financial treatment without reading the code. All postings are idempotent
 * through (source, sourceId).
 *
 * ┌────────────────────────────┬───────────────────────────────────────────────────────┐
 * │ Event                      │ Journal                                               │
 * ├────────────────────────────┼───────────────────────────────────────────────────────┤
 * │ Purchase receipt           │ Dr Inventory           Cr Accounts Payable            │
 * │                            │ (landed value incl. allocated inbound charges)        │
 * │ Purchase charges           │ Dr Inventory           Cr Accounts Payable            │
 * │                            │ (charges are capitalised into stock value)            │
 * │ Supplier payment           │ Dr Accounts Payable    Cr Cash/Bank                   │
 * │ Delivered sale (COD)       │ Dr Courier Receivable  Cr Sales Revenue               │
 * │                            │ Dr Courier Receivable  Cr Delivery Income             │
 * │                            │ Dr COGS                Cr Inventory                   │
 * │ Delivered sale (paid)      │ Dr Cash/Bank           Cr Sales Revenue               │
 * │                            │ Dr Cash/Bank           Cr Delivery Income             │
 * │                            │ Dr COGS                Cr Inventory                   │
 * │ Courier settlement         │ Dr Cash in Transit     Cr Courier Receivable          │
 * │                            │ Dr Courier Charges     Cr Courier Receivable          │
 * │                            │ Dr COD Fees            Cr Courier Receivable          │
 * │                            │ Dr Courier Other       Cr Courier Receivable          │
 * │ Payment needs review       │ Dr Cash in Transit     Cr Courier Held for Review     │
 * │ Sales return (inspection)  │ Dr Sales Returns       Cr Refunds Payable / Cash      │
 * │                            │ Dr Inventory           Cr COGS                        │
 * │                            │ Dr COGS Damaged        Cr Inventory  (damaged units)  │
 * │ Refund paid                │ Dr Refunds Payable     Cr Cash/Bank                   │
 * │ Expense                    │ Dr Expense account     Cr Cash/Bank                   │
 * │ Stock adjustment (loss)    │ Dr Adjustment Loss     Cr Inventory                   │
 * │ Stock adjustment (gain)    │ Dr Inventory           Cr Adjustment Gain             │
 * │ Damaged write-off          │ Dr COGS Damaged        Cr Inventory                   │
 * │ Owner investment           │ Dr Cash/Bank           Cr Owner's Capital             │
 * │ Owner withdrawal           │ Dr Owner's Drawings    Cr Cash/Bank                   │
 * │ Store transfer             │ No P&L impact: the value moves between store          │
 * │                            │ attributions of the same Inventory account.           │
 * └────────────────────────────┴───────────────────────────────────────────────────────┘
 *
 * Design notes
 *  - Sales and COGS are recognised only when delivery is confirmed — never at order
 *    creation or dispatch.
 *  - Delivery income is separated from product revenue so gross margin is measurable.
 *  - Courier charges are expenses; they are never netted against revenue, and the
 *    settlement posting is what clears the courier receivable, exactly once.
 *  - Order-level discounts are already netted into the line totals that produce
 *    `recognisedSales`, so no separate discount journal is required for sales; a
 *    discount given *after* invoicing would be posted to 4110.
 */

export interface OrderFinancials {
  orderId: string;
  orderNumber: string;
  orderType: 'ONLINE' | 'IN_STORE' | 'PREORDER' | 'EXCHANGE';
  storeId: string;
  entryDate: Date;
  salesAmount: DecimalLike;
  deliveryIncome: DecimalLike;
  cogsAmount: DecimalLike;
  isCod: boolean;
  paymentMethodKind?: string | null;
  /** Optional per-delivery source key for partial deliveries. */
  sourceId?: string;
  postedById?: string | null;
}

/** Recognise a delivered sale: revenue, delivery income, COGS and the receivable. */
export async function postDeliveryRecognition(tx: TxClient, input: OrderFinancials) {
  const sales = roundMoney(toDecimal(input.salesAmount));
  const delivery = roundMoney(toDecimal(input.deliveryIncome));
  const cogs = roundMoney(toDecimal(input.cogsAmount));
  const revenueAccount = salesAccountForOrderType(input.orderType);
  const debitAccount = input.isCod ? ACC.COURIER_RECEIVABLE : cashAccountForMethod(input.paymentMethodKind);

  const lines: JournalLineInput[] = [];
  if (!sales.isZero()) {
    lines.push({ accountCode: revenueAccount, credit: sales, description: `Sales — ${input.orderNumber}` });
  }
  if (!delivery.isZero()) {
    lines.push({ accountCode: ACC.DELIVERY_INCOME, credit: delivery, description: `Delivery income — ${input.orderNumber}` });
  }
  const totalCredit = sales.plus(delivery);
  if (!totalCredit.isZero()) {
    lines.push({
      accountCode: debitAccount,
      debit: totalCredit,
      description: `${input.isCod ? 'COD receivable' : 'Cash received'} — ${input.orderNumber}`,
    });
  }
  if (!cogs.isZero()) {
    lines.push({ accountCode: ACC.COGS, debit: cogs, description: `COGS — ${input.orderNumber}` });
    lines.push({ accountCode: ACC.INVENTORY, credit: cogs, description: `Inventory released — ${input.orderNumber}` });
  }
  if (!lines.length) return null;

  return postJournal(tx, {
    source: 'ORDER_DELIVERY',
    sourceId: input.sourceId ?? input.orderId,
    entryDate: input.entryDate,
    description: `Delivered order ${input.orderNumber}`,
    storeId: input.storeId,
    orderId: input.orderId,
    postedById: input.postedById,
    lines,
  });
}

/**
 * Record a manual/counter receipt for an order that is not COD (in-store cash, bKash,
 * advance). COD orders are settled through the courier settlement posting instead.
 */
export async function postOrderReceipt(
  tx: TxClient,
  input: {
    orderId: string;
    orderNumber: string;
    storeId: string;
    amount: DecimalLike;
    entryDate: Date;
    paymentMethodKind?: string | null;
    paymentId: string;
    postedById?: string | null;
  },
) {
  const amount = roundMoney(toDecimal(input.amount));
  if (amount.isZero()) return null;
  return postJournal(tx, {
    source: 'COURIER_SETTLEMENT',
    sourceId: `RECEIPT:${input.paymentId}`,
    entryDate: input.entryDate,
    description: `Manual receipt for ${input.orderNumber}`,
    storeId: input.storeId,
    orderId: input.orderId,
    postedById: input.postedById,
    lines: [
      {
        accountCode: cashAccountForMethod(input.paymentMethodKind),
        debit: amount,
        description: `Receipt — ${input.orderNumber}`,
      },
      {
        accountCode: ACC.RECEIVABLE,
        credit: amount,
        description: `Prepaid order balance — ${input.orderNumber}`,
      },
    ],
  });
}

/** Purchase receipt: capitalise landed stock value and raise the supplier liability. */
export async function postPurchaseReceipt(
  tx: TxClient,
  input: {
    purchaseId: string;
    reference: string;
    storeId: string;
    entryDate: Date;
    inventoryValue: DecimalLike;
    supplierPayable: DecimalLike;
    chargeTotal?: DecimalLike;
    receiptId: string;
    postedById?: string | null;
  },
) {
  const inventory = roundMoney(toDecimal(input.inventoryValue));
  const payable = roundMoney(toDecimal(input.supplierPayable));
  const lines: JournalLineInput[] = [
    { accountCode: ACC.INVENTORY, debit: inventory, description: `Purchase received — ${input.reference}` },
    { accountCode: ACC.ACCOUNTS_PAYABLE, credit: payable, description: `Payable — ${input.reference}` },
  ];
  const charges = roundMoney(toDecimal(input.chargeTotal ?? 0));
  if (charges.greaterThan(0)) {
    // Inbound charges are allocated into the inventory value; they clear the freight
    // expense account that was credited when the charge was raised.
    lines.push({ accountCode: ACC.FREIGHT_INBOUND, credit: charges, description: `Inbound charges capitalised — ${input.reference}` });
  }
  return postJournal(tx, {
    source: 'PURCHASE_RECEIPT',
    sourceId: input.receiptId,
    entryDate: input.entryDate,
    description: `Stock received against ${input.reference}`,
    storeId: input.storeId,
    purchaseId: input.purchaseId,
    postedById: input.postedById,
    lines,
  });
}

/** Supplier payment: settle the payable from cash/bank. */
export async function postSupplierPayment(
  tx: TxClient,
  input: {
    supplierPaymentId: string;
    reference: string;
    storeId: string | null;
    entryDate: Date;
    amount: DecimalLike;
    accountCode?: AccountCode;
    postedById?: string | null;
  },
) {
  const amount = roundMoney(toDecimal(input.amount));
  if (amount.isZero()) return null;
  return postJournal(tx, {
    source: 'SUPPLIER_PAYMENT',
    sourceId: input.supplierPaymentId,
    entryDate: input.entryDate,
    description: `Supplier payment ${input.reference}`,
    storeId: input.storeId,
    postedById: input.postedById,
    lines: [
      { accountCode: ACC.ACCOUNTS_PAYABLE, debit: amount, description: `Supplier payment — ${input.reference}` },
      { accountCode: input.accountCode ?? ACC.CASH, credit: amount, description: `Paid — ${input.reference}` },
    ],
  });
}

export interface SettlementLine {
  orderId: string | null;
  collectedAmount: DecimalLike;
  codCharge?: DecimalLike;
  deliveryCharge?: DecimalLike;
  otherDeduction?: DecimalLike;
}

/**
 * Courier COD settlement for ONE provider payment.
 *
 *   Dr Cash in Transit            gross collected
 *   Dr Courier Charges            delivery charges billed by the courier
 *   Dr COD Collection Fees        COD handling fees
 *   Dr Courier Other Deductions   any remaining deduction
 *   Cr Courier Receivable         per order, the gross amount that was receivable
 *   Cr Courier Held for Review    unallocated remainder (needs manual matching)
 *
 * Total debits and credits are equal by construction because
 *   gross = net + codFees + deliveryCharges + otherDeductions.
 */
export async function postCourierSettlement(
  tx: TxClient,
  input: {
    courierPaymentId: string;
    providerPaymentId: string;
    entryDate: Date;
    storeId?: string | null;
    lines: SettlementLine[];
    netAmount: DecimalLike;
    unallocatedAmount?: DecimalLike;
    postedById?: string | null;
  },
) {
  let gross = new Decimal(0);
  let codFees = new Decimal(0);
  let deliveryCharges = new Decimal(0);
  let other = new Decimal(0);
  let receivableCleared = new Decimal(0);

  for (const line of input.lines) {
    const collected = roundMoney(toDecimal(line.collectedAmount));
    const cod = roundMoney(toDecimal(line.codCharge ?? 0));
    const delivery = roundMoney(toDecimal(line.deliveryCharge ?? 0));
    const otherDeduction = roundMoney(toDecimal(line.otherDeduction ?? 0));
    gross = gross.plus(collected);
    codFees = codFees.plus(cod);
    deliveryCharges = deliveryCharges.plus(delivery);
    other = other.plus(otherDeduction);
    if (line.orderId) {
      // the receivable recognised at delivery for this order
      receivableCleared = receivableCleared.plus(collected);
    }
  }

  const unallocated = roundMoney(toDecimal(input.unallocatedAmount ?? 0));
  const net = roundMoney(toDecimal(input.netAmount));
  const totalDeductions = codFees.plus(deliveryCharges).plus(other);
  if (!gross.minus(totalDeductions).equals(net)) {
    // Guard: the provider figures must reconcile, otherwise the settlement is rejected
    // and the payment is flagged for review instead of silently mis-posting.
    throw new Error(
      `Courier settlement does not reconcile for payment ${input.providerPaymentId}: gross ${gross.toFixed(
        2,
      )} - deductions ${totalDeductions.toFixed(2)} != net ${net.toFixed(2)}`,
    );
  }

  const lines: JournalLineInput[] = [
    { accountCode: ACC.CASH_IN_TRANSIT, debit: net, description: `COD settlement ${input.providerPaymentId}` },
  ];
  if (codFees.greaterThan(0)) {
    lines.push({ accountCode: ACC.COD_FEES, debit: codFees, description: `COD collection fees — ${input.providerPaymentId}` });
  }
  if (deliveryCharges.greaterThan(0)) {
    lines.push({
      accountCode: ACC.COURIER_CHARGES,
      debit: deliveryCharges,
      description: `Courier delivery charges — ${input.providerPaymentId}`,
    });
  }
  if (other.greaterThan(0)) {
    lines.push({ accountCode: ACC.COURIER_OTHER, debit: other, description: `Courier deductions — ${input.providerPaymentId}` });
  }
  if (receivableCleared.greaterThan(0)) {
    lines.push({
      accountCode: ACC.COURIER_RECEIVABLE,
      credit: receivableCleared,
      description: `COD receivable settled — ${input.providerPaymentId}`,
    });
  }
  if (unallocated.greaterThan(0)) {
    lines.push({
      accountCode: ACC.COURIER_HELD,
      credit: unallocated,
      description: `Unmatched courier receipt held for review — ${input.providerPaymentId}`,
    });
  }
  // accounting identity guard before posting
  const debitTotal = lines.reduce((a, l) => a.plus(toDecimal(l.debit ?? 0)), new Decimal(0));
  const creditTotal = lines.reduce((a, l) => a.plus(toDecimal(l.credit ?? 0)), new Decimal(0));
  if (!roundMoney(debitTotal).equals(roundMoney(creditTotal))) {
    // Add the difference as a discrepancy rather than forcing a fake balance.
    const diff = roundMoney(debitTotal.minus(creditTotal));
    if (diff.greaterThan(0)) {
      lines.push({ accountCode: ACC.COURIER_DISCREPANCY, credit: diff, description: 'Settlement discrepancy' });
    } else {
      lines.push({ accountCode: ACC.COURIER_DISCREPANCY, debit: diff.abs(), description: 'Settlement discrepancy' });
    }
  }

  return postJournal(tx, {
    source: 'COURIER_SETTLEMENT',
    sourceId: input.courierPaymentId,
    entryDate: input.entryDate,
    description: `Courier COD settlement — ${input.providerPaymentId}`,
    storeId: input.storeId ?? null,
    courierPaymentId: input.courierPaymentId,
    postedById: input.postedById,
    lines,
  });
}

/** Sales return recognised at inspection: reverse revenue and restore inventory at cost. */
export async function postSalesReturn(
  tx: TxClient,
  input: {
    returnId: string;
    reference: string;
    orderNumber: string;
    storeId: string | null;
    entryDate: Date;
    refundableAmount: DecimalLike;
    restockCost: DecimalLike;
    damagedCost: DecimalLike;
    alreadyPaid: boolean;
    /** Unique per physical receipt so partial receipts post exactly once each. */
    sourceId?: string;
    postedById?: string | null;
  },
) {
  const refundable = roundMoney(toDecimal(input.refundableAmount));
  const restock = roundMoney(toDecimal(input.restockCost));
  const damaged = roundMoney(toDecimal(input.damagedCost));
  const lines: JournalLineInput[] = [];

  if (refundable.greaterThan(0)) {
    lines.push({ accountCode: ACC.SALES_RETURNS, debit: refundable, description: `Sales return — ${input.orderNumber}` });
    // If the customer was already paid (or credited at the counter) the contra is cash;
    // otherwise a liability is raised until the refund is disbursed.
    lines.push({
      accountCode: input.alreadyPaid ? ACC.CASH : ACC.REFUNDS_PAYABLE,
      credit: refundable,
      description: `Refund ${input.alreadyPaid ? 'paid' : 'payable'} — ${input.reference}`,
    });
  }
  if (restock.greaterThan(0)) {
    lines.push({ accountCode: ACC.INVENTORY, debit: restock, description: `Stock returned to saleable inventory — ${input.reference}` });
    lines.push({ accountCode: ACC.COGS, credit: restock, description: `COGS credit on return — ${input.reference}` });
  }
  if (damaged.greaterThan(0)) {
    lines.push({ accountCode: ACC.COGS_DAMAGED, debit: damaged, description: `Damaged returned goods — ${input.reference}` });
    lines.push({ accountCode: ACC.COGS, credit: damaged, description: `COGS relief (damaged) — ${input.reference}` });
  }
  if (!lines.length) return null;

  return postJournal(tx, {
    source: 'SALES_RETURN',
    sourceId: input.sourceId ?? input.returnId,
    entryDate: input.entryDate,
    description: `Sales return ${input.reference} against ${input.orderNumber}`,
    storeId: input.storeId,
    returnId: input.returnId,
    postedById: input.postedById,
    lines,
  });
}

/** Refund disbursement (cash out). */
export async function postRefund(
  tx: TxClient,
  input: {
    refundId: string;
    reference: string;
    storeId: string | null;
    entryDate: Date;
    amount: DecimalLike;
    payableAmount?: DecimalLike;
    method: string;
    postedById?: string | null;
    orderId?: string | null;
  },
) {
  const amount = roundMoney(toDecimal(input.amount));
  if (amount.isZero()) return null;
  const payable = roundMoney(Decimal.min(amount, toDecimal(input.payableAmount ?? amount)));
  const exceptionAmount = roundMoney(amount.minus(payable));
  const cashAccount = input.method === 'BKASH' ? ACC.BKASH : input.method === 'NAGAD' ? ACC.NAGAD : input.method === 'BANK_TRANSFER' ? ACC.BANK : ACC.CASH;
  const lines: JournalLineInput[] = [];
  if (payable.greaterThan(0)) lines.push({ accountCode: ACC.REFUNDS_PAYABLE, debit: payable, description: `Refund — ${input.reference}` });
  if (exceptionAmount.greaterThan(0)) lines.push({ accountCode: ACC.SALES_RETURNS, debit: exceptionAmount, description: `Authorised refund exception — ${input.reference}` });
  lines.push({ accountCode: cashAccount, credit: amount, description: `Refund paid — ${input.reference}` });
  return postJournal(tx, {
    source: 'REFUND',
    sourceId: input.refundId,
    entryDate: input.entryDate,
    description: `Refund paid ${input.reference}`,
    storeId: input.storeId,
    refundId: input.refundId,
    orderId: input.orderId ?? null,
    postedById: input.postedById,
    lines,
  });
}

/** Operating expense. */
export async function postExpense(
  tx: TxClient,
  input: {
    expenseId: string;
    reference: string;
    storeId: string | null;
    entryDate: Date;
    amount: DecimalLike;
    expenseAccountCode: string;
    paidFromAccountCode?: string;
    postedById?: string | null;
  },
) {
  const amount = roundMoney(toDecimal(input.amount));
  if (amount.isZero()) return null;
  return postJournal(tx, {
    source: 'EXPENSE',
    sourceId: input.expenseId,
    entryDate: input.entryDate,
    description: `Expense ${input.reference}`,
    storeId: input.storeId,
    expenseId: input.expenseId,
    postedById: input.postedById,
    lines: [
      { accountCode: input.expenseAccountCode, debit: amount, description: input.reference },
      { accountCode: input.paidFromAccountCode ?? ACC.CASH, credit: amount, description: `Paid — ${input.reference}` },
    ],
  });
}

/** Stock adjustment: loss reduces inventory, gain increases it (no invented value). */
export async function postStockAdjustment(
  tx: TxClient,
  input: {
    adjustmentId: string;
    reference: string;
    storeId: string;
    entryDate: Date;
    value: DecimalLike;
    direction: 'IN' | 'OUT';
    reason: string;
    damaged?: boolean;
    postedById?: string | null;
  },
) {
  const value = roundMoney(toDecimal(input.value));
  if (value.isZero()) return null;
  if (input.direction === 'OUT') {
    return postJournal(tx, {
      source: 'INVENTORY_ADJUSTMENT',
      sourceId: input.adjustmentId,
      entryDate: input.entryDate,
      description: `Stock adjustment ${input.reference} (${input.reason})`,
      storeId: input.storeId,
      postedById: input.postedById,
      lines: [
        {
          accountCode: input.damaged ? ACC.COGS_DAMAGED : ACC.ADJUSTMENT_LOSS,
          debit: value,
          description: `${input.reason} — ${input.reference}`,
        },
        { accountCode: ACC.INVENTORY, credit: value, description: `Inventory reduced — ${input.reference}` },
      ],
    });
  }
  return postJournal(tx, {
    source: 'INVENTORY_ADJUSTMENT',
    sourceId: input.adjustmentId,
    entryDate: input.entryDate,
    description: `Stock adjustment ${input.reference} (${input.reason})`,
    storeId: input.storeId,
    postedById: input.postedById,
    lines: [
      { accountCode: ACC.INVENTORY, debit: value, description: `Inventory increased — ${input.reference}` },
      { accountCode: ACC.ADJUSTMENT_GAIN, credit: value, description: `${input.reason} — ${input.reference}` },
    ],
  });
}

/**
 * Loss of stock while in transit between stores.
 *
 * The source store already relieved its inventory at dispatch, so the shortfall is written
 * off against the destination store's adjustment-loss account (never as COGS — nothing was
 * sold). Journals are idempotent per reference via the (source, sourceId) constraint.
 */
export async function postTransferLoss(
  tx: TxClient,
  input: { reference: string; storeId: string; entryDate: Date; amount: DecimalLike; postedById?: string | null },
) {
  const value = roundMoney(toDecimal(input.amount));
  if (value.isZero()) return null;
  return postJournal(tx, {
    source: 'INVENTORY_ADJUSTMENT',
    sourceId: `transfer-loss:${input.reference}`,
    entryDate: input.entryDate,
    description: `Stock lost in transit (${input.reference})`,
    storeId: input.storeId,
    postedById: input.postedById,
    lines: [
      { accountCode: ACC.ADJUSTMENT_LOSS, debit: value, description: `Transfer shortfall — ${input.reference}` },
      { accountCode: ACC.INVENTORY, credit: value, description: `Inventory in transit written off — ${input.reference}` },
    ],
  });
}

/** Owner capital injection / withdrawal. */
export async function postOwnerMovement(
  tx: TxClient,
  input: {
    /** Primary key of the `OwnerMovement` row (also the journal's idempotency key). */
    id: string;
    kind: 'INVESTMENT' | 'WITHDRAWAL';
    storeId: string | null;
    entryDate: Date;
    amount: DecimalLike;
    accountCode?: AccountCode;
    notes?: string;
    postedById?: string | null;
  },
) {
  const amount = roundMoney(toDecimal(input.amount));
  if (amount.isZero()) return null;
  const cashAccount = input.accountCode ?? ACC.CASH;
  return postJournal(tx, {
    source: input.kind === 'INVESTMENT' ? 'OWNER_INVESTMENT' : 'OWNER_WITHDRAWAL',
    sourceId: input.id,
    ownerMovementId: input.id,
    entryDate: input.entryDate,
    description: input.notes ?? (input.kind === 'INVESTMENT' ? 'Owner investment' : 'Owner withdrawal'),
    storeId: input.storeId,
    postedById: input.postedById,
    lines:
      input.kind === 'INVESTMENT'
        ? [
            { accountCode: cashAccount, debit: amount, description: 'Owner capital received' },
            { accountCode: ACC.OWNER_CAPITAL, credit: amount, description: 'Owner capital' },
          ]
        : [
            { accountCode: ACC.OWNER_DRAWINGS, debit: amount, description: 'Owner withdrawal' },
            { accountCode: cashAccount, credit: amount, description: 'Cash withdrawn' },
          ],
  });
}

/** Payroll expense recognition / payment. */
export async function postPayroll(
  tx: TxClient,
  input: {
    payrollId: string;
    storeId: string | null;
    entryDate: Date;
    amount: DecimalLike;
    paid: boolean;
    postedById?: string | null;
  },
) {
  const amount = roundMoney(toDecimal(input.amount));
  if (amount.isZero()) return null;

  // Two genuinely different entries, not one with a swapped account:
  //   accrue  Dr 5230 Salaries        / Cr 2100 Payroll Payable
  //   pay     Dr 2100 Payroll Payable / Cr 1010 Cash
  // Debiting salaries again on payment would double the expense and leave the liability
  // outstanding forever — the exact error this split exists to prevent.
  const lines = input.paid
    ? [
        { accountCode: ACC.PAYROLL_PAYABLE, debit: amount, description: 'Clear payroll payable' },
        { accountCode: ACC.CASH, credit: amount, description: 'Salary paid' },
      ]
    : [
        { accountCode: ACC.SALARIES, debit: amount, description: 'Salary expense' },
        { accountCode: ACC.PAYROLL_PAYABLE, credit: amount, description: 'Payroll payable' },
      ];

  return postJournal(tx, {
    source: 'PAYROLL',
    sourceId: input.payrollId,
    entryDate: input.entryDate,
    description: input.paid ? 'Salary paid' : 'Salary accrued',
    storeId: input.storeId,
    postedById: input.postedById,
    lines,
  });
}

/**
 * Exchange, money leg.
 *
 * An exchange is a return and a counter sale in one visit, plus a restocking fee and whatever
 * cash balances the two. Posting it as a single "swap" line would hide three separate events, so
 * the entry names all of them:
 *
 *   Rt = what the returned goods were worth to the customer (the price on the original order)
 *   Nw = what the goods leaving are worth today
 *   F  = restocking / handling fee (never negative)
 *   D  = Nw − Rt + F, the cash the customer pays (positive) or receives (negative)
 *
 *   Dr 4100 Sales Returns        Rt        the original sale of these units is reversed
 *   Cr 4011 Sales — In Store     Nw        the replacement is a sale, handed over at the counter
 *   Cr 4030 Exchange fees        F         the fee is income, not a discount on the new item
 *   Dr 1010 Cash                 D         only when D > 0
 *   Cr 1010 Cash                |D|        only when D < 0
 *
 * Debits always equal credits because D is *defined* as the figure that closes the gap. Stock
 * and cost of goods are a separate entry (`postExchangeStock`) so a stock failure can never
 * leave the ledger claiming cash that never changed hands.
 */
export async function postExchange(
  tx: TxClient,
  input: {
    exchangeId: string;
    reference: string;
    orderNumber: string;
    storeId: string | null;
    entryDate: Date;
    /** What the returned goods were worth to the customer, at the order's own prices. */
    returnedValue: DecimalLike;
    /** What the goods leaving are worth today. */
    newValue: DecimalLike;
    /** Restocking / handling fee. Never negative. */
    exchangeCharge: DecimalLike;
    /** Positive: the customer pays. Negative: we refund. */
    priceDifference: DecimalLike;
    /** Which revenue account the replacement sale belongs on. Defaults to the in-store channel. */
    revenueAccountCode?: string;
    postedById?: string | null;
  },
) {
  const returned = roundMoney(toDecimal(input.returnedValue));
  const outgoing = roundMoney(toDecimal(input.newValue));
  const fee = roundMoney(toDecimal(input.exchangeCharge));
  const difference = roundMoney(toDecimal(input.priceDifference));

  if (fee.isNegative()) throw AppError.validation('An exchange charge cannot be negative.');
  if (returned.isZero() && outgoing.isZero() && fee.isZero()) return null;

  const lines: JournalLineInput[] = [];

  // 1. The returned goods come off the customer's hands: revenue reversed at the price they paid.
  if (returned.greaterThan(0)) {
    lines.push({ accountCode: ACC.SALES_RETURNS, debit: returned, description: `Exchange return — ${input.reference}` });
  }

  // 2. The goods leaving are a sale of the new item, valued at today's price.
  if (outgoing.greaterThan(0)) {
    lines.push({
      accountCode: input.revenueAccountCode ?? ACC.SALES_IN_STORE,
      credit: outgoing,
      description: `Exchange sale — ${input.reference}`,
    });
  }

  // 3. The restocking fee is income, not a discount against the new item.
  if (fee.greaterThan(0)) {
    lines.push({ accountCode: ACC.EXCHANGE_INCOME, credit: fee, description: `Exchange handling fee — ${input.reference}` });
  }

  // 4. Only the net difference changes the drawer. Because returned − outgoing − fee = −difference
  //    by construction, this single line is what makes the entry balance.
  if (difference.greaterThan(0)) {
    lines.push({ accountCode: ACC.CASH, debit: difference, description: `Collected on exchange — ${input.reference}` });
  } else if (difference.isNegative()) {
    lines.push({ accountCode: ACC.CASH, credit: difference.abs(), description: `Refunded on exchange — ${input.reference}` });
  }

  if (!lines.length) return null;

  return postJournal(tx, {
    source: 'EXCHANGE',
    sourceId: input.exchangeId,
    entryDate: input.entryDate,
    description: `Exchange ${input.reference} against ${input.orderNumber}`,
    storeId: input.storeId,
    postedById: input.postedById,
    lines,
  });
}

/**
 * Exchange, stock legs: the returned units go back to saleable inventory and the outgoing units
 * leave it, each at the weighted-average cost the inventory service actually applied.
 *
 *   Dr 1200 Inventory  returnedCost   / Cr 5001 COGS   returnedCost
 *   Dr 5001 COGS       outgoingCost   / Cr 1200 Inventory outgoingCost
 *
 * Posted separately from the money leg so a stock failure cannot leave the ledger claiming cash
 * that never changed hands. Both are wrapped in the same transaction by the caller.
 */
export async function postExchangeStock(
  tx: TxClient,
  input: {
    exchangeId: string;
    reference: string;
    storeId: string | null;
    entryDate: Date;
    returnedCost: DecimalLike;
    outgoingCost: DecimalLike;
    postedById?: string | null;
  },
) {
  const returnedCost = roundMoney(toDecimal(input.returnedCost));
  const outgoingCost = roundMoney(toDecimal(input.outgoingCost));
  if (returnedCost.isZero() && outgoingCost.isZero()) return null;

  const lines: JournalLineInput[] = [];
  if (returnedCost.greaterThan(0)) {
    lines.push({ accountCode: ACC.INVENTORY, debit: returnedCost, description: `Returned stock — ${input.reference}` });
    lines.push({ accountCode: ACC.COGS, credit: returnedCost, description: `COGS relief — ${input.reference}` });
  }
  if (outgoingCost.greaterThan(0)) {
    lines.push({ accountCode: ACC.COGS, debit: outgoingCost, description: `Exchange COGS — ${input.reference}` });
    lines.push({ accountCode: ACC.INVENTORY, credit: outgoingCost, description: `Stock out — ${input.reference}` });
  }

  return postJournal(tx, {
    source: 'EXCHANGE',
    sourceId: `STOCK:${input.exchangeId}`,
    entryDate: input.entryDate,
    description: `Exchange stock movement ${input.reference}`,
    storeId: input.storeId,
    postedById: input.postedById,
    lines,
  });
}
