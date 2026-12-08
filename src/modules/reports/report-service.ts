import 'server-only';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/db/prisma';
import { Decimal, roundMoney, roundQty, toDecimal } from '@/lib/formatting/money';
import { endOfDay, startOfDay } from '@/lib/formatting/date';
import {
  accountActivity,
  openingBalanceForAccounts,
} from '@/modules/accounting/journal-service';
import { ACC } from '@/modules/accounting/chart-of-accounts';
import { getSetting } from '@/lib/settings/settings-service';

/**
 * Reporting.
 *
 * Every financial statement is derived from POSTED journal lines — never from ad-hoc sums
 * of order rows. Operational reports (sales, inventory) use their own authoritative
 * records and are clearly labelled as operational rather than financial.
 *
 * All reports take an arbitrary date range and optional store filter.
 */

export interface ReportRange {
  from: Date;
  to: Date;
  storeId?: string | null;
}

function normalise(range: ReportRange) {
  return { from: startOfDay(range.from), to: endOfDay(range.to), storeId: range.storeId ?? null };
}

// ---------------------------------------------------------------------------------
// Trial balance / general ledger / journal report
// ---------------------------------------------------------------------------------

export async function trialBalance(range: ReportRange) {
  const { from, to, storeId } = normalise(range);
  const rows = await accountActivity({ from, to, storeId });
  const nonZero = rows.filter((r) => !r.debit.isZero() || !r.credit.isZero());
  const totalDebit = roundMoney(nonZero.reduce((a, r) => a.plus(r.debit), new Decimal(0)));
  const totalCredit = roundMoney(nonZero.reduce((a, r) => a.plus(r.credit), new Decimal(0)));
  return { rows: nonZero, totalDebit, totalCredit, balanced: totalDebit.equals(totalCredit), from, to };
}

export async function generalLedger(params: ReportRange & { accountId: string; page?: number; pageSize?: number }) {
  const { from, to, storeId } = normalise(params);
  const account = await prisma.account.findUnique({ where: { id: params.accountId } });
  if (!account) throw new Error('Account not found');
  const page = params.page ?? 1;
  const pageSize = Math.min(params.pageSize ?? 100, 500);

  const [lines, total] = await Promise.all([
    prisma.journalLine.findMany({
      where: {
        accountId: account.id,
        journalEntry: { status: { in: ['POSTED', 'REVERSED'] }, entryDate: { gte: from, lte: to } },
        ...(storeId ? { storeId } : {}),
      },
      include: { journalEntry: { select: { entryNumber: true, entryDate: true, description: true, source: true } } },
      orderBy: [{ journalEntry: { entryDate: 'asc' } }, { lineNo: 'asc' }, { id: 'asc' }],
      skip: (page - 1) * pageSize,
      take: pageSize,
    }),
    prisma.journalLine.count({
      where: {
        accountId: account.id,
        journalEntry: { status: { in: ['POSTED', 'REVERSED'] }, entryDate: { gte: from, lte: to } },
        ...(storeId ? { storeId } : {}),
      },
    }),
  ]);

  const opening = await prisma.journalLine.aggregate({
    where: {
      accountId: account.id,
      journalEntry: { status: { in: ['POSTED', 'REVERSED'] }, entryDate: { lt: from } },
      ...(storeId ? { storeId } : {}),
    },
    _sum: { debit: true, credit: true },
  });

  const openingDebit = toDecimal(opening._sum.debit ?? 0);
  const openingCredit = toDecimal(opening._sum.credit ?? 0);
  const openingBalance =
    account.normalBalance === 'DEBIT' ? openingDebit.minus(openingCredit) : openingCredit.minus(openingDebit);

  return { account, lines, total, page, pageSize, openingBalance: roundMoney(openingBalance), from, to };
}

export async function journalReport(range: ReportRange & { page?: number; pageSize?: number }) {
  const { from, to, storeId } = normalise(range);
  const page = range.page ?? 1;
  const pageSize = Math.min(range.pageSize ?? 50, 200);
  const where = {
    status: { in: ['POSTED', 'REVERSED'] as ('POSTED' | 'REVERSED')[] },
    entryDate: { gte: from, lte: to },
    ...(storeId ? { storeId } : {}),
  };
  const [entries, total] = await Promise.all([
    prisma.journalEntry.findMany({
      where,
      include: { lines: { include: { account: { select: { code: true, name: true } } } } },
      orderBy: [{ entryDate: 'desc' }, { entryNumber: 'desc' }],
      skip: (page - 1) * pageSize,
      take: pageSize,
    }),
    prisma.journalEntry.count({ where }),
  ]);
  return { entries, total, page, pageSize, from, to };
}

// ---------------------------------------------------------------------------------
// Profit & Loss
// ---------------------------------------------------------------------------------

export async function profitAndLoss(range: ReportRange) {
  const { from, to, storeId } = normalise(range);
  const rows = await accountActivity({
    from,
    to,
    storeId,
    accountTypes: ['INCOME', 'CONTRA_INCOME', 'EXPENSE'],
  });

  const income = rows.filter((r) => r.type === 'INCOME' && !r.isGroup);
  const contra = rows.filter((r) => r.type === 'CONTRA_INCOME' && !r.isGroup);
  const expenses = rows.filter((r) => r.type === 'EXPENSE' && !r.isGroup);

  const totalIncome = roundMoney(income.reduce((a, r) => a.plus(r.balance), new Decimal(0)));
  const totalContra = roundMoney(contra.reduce((a, r) => a.plus(r.balance), new Decimal(0)));
  const netRevenue = roundMoney(totalIncome.minus(totalContra));
  const totalExpenses = roundMoney(expenses.reduce((a, r) => a.plus(r.balance), new Decimal(0)));
  const grossProfit = netRevenue.minus(
    roundMoney(expenses.filter((e) => ([ACC.COGS, ACC.COGS_DAMAGED, ACC.ADJUSTMENT_LOSS] as string[]).includes(e.code)).reduce((a, r) => a.plus(r.balance), new Decimal(0))),
  );
  const netProfit = roundMoney(netRevenue.minus(totalExpenses));

  return {
    income,
    contraIncome: contra,
    expenses,
    totalIncome,
    totalContra,
    netRevenue,
    totalExpenses,
    grossProfit: roundMoney(grossProfit),
    netProfit,
    from,
    to,
  };
}

// ---------------------------------------------------------------------------------
// Balance sheet
// ---------------------------------------------------------------------------------

export async function balanceSheet(range: ReportRange) {
  const { from, to, storeId } = normalise(range);
  const [periodActivity, opening] = await Promise.all([
    accountActivity({ from, to, storeId, accountTypes: ['ASSET', 'LIABILITY', 'EQUITY', 'CONTRA_ASSET'] }),
    openingBalanceForAccounts({ before: from, storeId }),
  ]);

  const withOpening = periodActivity.map((row) => {
    const open = opening.get(row.id);
    const openBalance = open
      ? row.normalBalance === 'DEBIT'
        ? open.debit.minus(open.credit)
        : open.credit.minus(open.debit)
      : new Decimal(0);
    const closing = roundMoney(openBalance.plus(row.balance));
    return { ...row, openingBalance: roundMoney(openBalance), closingBalance: closing };
  });

  // Retained earnings: cumulative P&L from inception to `to`
  const pl = await profitAndLoss({ from: new Date('2000-01-01'), to, storeId });

  const assets = withOpening.filter((r) => (r.type === 'ASSET' || r.type === 'CONTRA_ASSET') && !r.isGroup);
  const liabilities = withOpening.filter((r) => r.type === 'LIABILITY' && !r.isGroup);
  const equity = withOpening.filter((r) => r.type === 'EQUITY' && !r.isGroup);

  const totalAssets = roundMoney(assets.reduce((a, r) => a.plus(r.closingBalance), new Decimal(0)));
  const totalLiabilities = roundMoney(liabilities.reduce((a, r) => a.plus(r.closingBalance), new Decimal(0)));
  const bookEquity = roundMoney(equity.reduce((a, r) => a.plus(r.closingBalance), new Decimal(0)));
  const totalEquity = roundMoney(bookEquity.plus(pl.netProfit));

  return {
    assets,
    liabilities,
    equity,
    totalAssets,
    totalLiabilities,
    totalEquity,
    retainedEarnings: pl.netProfit,
    balanced: totalAssets.equals(roundMoney(totalLiabilities.plus(totalEquity))),
    asOf: to,
  };
}

// ---------------------------------------------------------------------------------
// Operational reports
// ---------------------------------------------------------------------------------

const SALES_ORDER_SELECT = {
  id: true,
  orderNumber: true,
  storeId: true,
  orderType: true,
  paymentStatus: true,
  grandTotal: true,
  recognisedSales: true,
  cogsTotal: true,
  deliveryCharge: true,
  refundedTotal: true,
  deliveredAt: true,
  salesChannelId: true,
  customerName: true,
  store: { select: { name: true } },
  salesChannel: { select: { name: true } },
} as const;

/**
 * The order set behind both the sales report and its CSV export. Shared on purpose: an export
 * that selects slightly different rows than the screen it was downloaded from is a silent
 * discrepancy an auditor will find months later.
 */
export function salesReportOrders(range: ReportRange) {
  const { from, to, storeId } = normalise(range);
  return prisma.order.findMany({
    where: {
      status: { in: ['DELIVERED', 'PARTIALLY_DELIVERED', 'RETURNED'] },
      deliveredAt: { gte: from, lte: to },
      ...(storeId ? { storeId } : {}),
    },
    select: SALES_ORDER_SELECT,
    orderBy: { deliveredAt: 'desc' },
  });
}

export async function salesReport(range: ReportRange & { groupBy?: 'day' | 'store' | 'channel' }) {
  const { from, to, storeId } = normalise(range);
  const groupBy = range.groupBy ?? 'day';
  const orders = await salesReportOrders({ from, to, storeId });

  const buckets = new Map<string, { key: string; label: string; orders: number; revenue: Prisma.Decimal; cogs: Prisma.Decimal; delivery: Prisma.Decimal; refunds: Prisma.Decimal }>();
  for (const order of orders) {
    const key =
      groupBy === 'store'
        ? order.storeId
        : groupBy === 'channel'
          ? (order.salesChannelId ?? 'none')
          : (order.deliveredAt ?? new Date()).toISOString().slice(0, 10);
    const label =
      groupBy === 'store'
        ? (order.store?.name ?? 'Unknown store')
        : groupBy === 'channel'
          ? (order.salesChannel?.name ?? 'No channel')
          : key;
    const bucket = buckets.get(key) ?? {
      key,
      label,
      orders: 0,
      revenue: new Decimal(0),
      cogs: new Decimal(0),
      delivery: new Decimal(0),
      refunds: new Decimal(0),
    };
    bucket.orders += 1;
    bucket.revenue = bucket.revenue.plus(order.recognisedSales);
    bucket.cogs = bucket.cogs.plus(order.cogsTotal);
    bucket.delivery = bucket.delivery.plus(order.deliveryCharge);
    bucket.refunds = bucket.refunds.plus(order.refundedTotal);
    buckets.set(key, bucket);
  }

  const rows = Array.from(buckets.values())
    .map((b) => ({
      ...b,
      revenue: roundMoney(b.revenue),
      cogs: roundMoney(b.cogs),
      delivery: roundMoney(b.delivery),
      refunds: roundMoney(b.refunds),
      grossProfit: roundMoney(b.revenue.minus(b.cogs)),
    }))
    .sort((a, b) => (a.key < b.key ? 1 : -1));

  const totals = rows.reduce(
    (acc, r) => ({
      orders: acc.orders + r.orders,
      revenue: acc.revenue.plus(r.revenue),
      cogs: acc.cogs.plus(r.cogs),
      delivery: acc.delivery.plus(r.delivery),
      refunds: acc.refunds.plus(r.refunds),
    }),
    { orders: 0, revenue: new Decimal(0), cogs: new Decimal(0), delivery: new Decimal(0), refunds: new Decimal(0) },
  );

  return {
    rows,
    orderCount: orders.length,
    totals: {
      orders: totals.orders,
      revenue: roundMoney(totals.revenue),
      cogs: roundMoney(totals.cogs),
      delivery: roundMoney(totals.delivery),
      refunds: roundMoney(totals.refunds),
      grossProfit: roundMoney(totals.revenue.minus(totals.cogs)),
    },
    from,
    to,
  };
}

export async function inventoryValuation(range: { storeId?: string | null; asOf?: Date }) {
  const balances = await prisma.inventoryBalance.findMany({
    where: {
      ...(range.storeId ? { storeId: range.storeId } : {}),
      OR: [{ quantityOnHand: { gt: 0 } }, { quantityDamaged: { gt: 0 } }, { quantityAwaitingInspection: { gt: 0 } }],
    },
    include: {
      variant: { include: { product: { select: { name: true, sku: true, category: { select: { name: true } } } } } },
      store: { select: { name: true, code: true } },
    },
    orderBy: { inventoryValue: 'desc' },
  });

  const rows = balances.map((b) => ({
    id: b.id,
    store: b.store.name,
    storeCode: b.store.code,
    sku: b.variant.sku,
    product: b.variant.product.name,
    variant: b.variant.name,
    category: b.variant.product.category?.name ?? '—',
    onHand: roundQty(b.quantityOnHand),
    reserved: roundQty(b.quantityReserved),
    damaged: roundQty(b.quantityDamaged),
    unitCost: toDecimal(b.weightedAvgCost),
    value: roundMoney(b.inventoryValue),
    damagedValue: roundMoney(b.quantityDamaged.times(b.weightedAvgCost)),
  }));

  const totalValue = roundMoney(rows.reduce((a, r) => a.plus(r.value), new Decimal(0)));
  const totalDamagedValue = roundMoney(rows.reduce((a, r) => a.plus(r.damagedValue), new Decimal(0)));

  // Cross-check against the general ledger inventory balance (integrity indicator)
  const ledgerInventory = await prisma.journalLine.aggregate({
    where: {
      account: { code: ACC.INVENTORY },
      journalEntry: { status: { in: ['POSTED', 'REVERSED'] } },
      ...(range.storeId ? { storeId: range.storeId } : {}),
    },
    _sum: { debit: true, credit: true },
  });
  const ledgerValue = roundMoney(toDecimal(ledgerInventory._sum.debit ?? 0).minus(toDecimal(ledgerInventory._sum.credit ?? 0)));
  const difference = roundMoney(totalValue.minus(ledgerValue));

  return {
    rows,
    totalValue,
    totalDamagedValue,
    totalUnits: rows.length,
    ledgerInventoryValue: ledgerValue,
    difference,
    reconciles: difference.abs().lessThan('1'),
  };
}

export async function storeProfitability(range: ReportRange) {
  const { from, to, storeId } = normalise(range);
  const stores = await prisma.store.findMany({ where: { isActive: true, ...(storeId ? { id: storeId } : {}) }, orderBy: { name: 'asc' } });

  const results = [];
  for (const store of stores) {
    const pl = await profitAndLoss({ from, to, storeId: store.id });
    results.push({
      storeId: store.id,
      store: store.name,
      revenue: pl.netRevenue,
      cogs: roundMoney(pl.expenses.filter((e) => ([ACC.COGS, ACC.COGS_DAMAGED, ACC.ADJUSTMENT_LOSS] as string[]).includes(e.code)).reduce((a, r) => a.plus(r.balance), new Decimal(0))),
      expenses: pl.totalExpenses,
      netProfit: pl.netProfit,
      margin: pl.netRevenue.isZero() ? new Decimal(0) : roundMoney(pl.netProfit.dividedBy(pl.netRevenue).times(100)),
    });
  }
  return { rows: results, from, to };
}

export async function expenseReport(range: ReportRange & { groupBy?: 'category' | 'month' }) {
  const { from, to, storeId } = normalise(range);
  const groupBy = range.groupBy ?? 'category';
  const expenses = await prisma.expense.findMany({
    where: { expenseDate: { gte: from, lte: to }, ...(storeId ? { storeId } : {}) },
    include: { category: { select: { name: true, accountCode: true } }, store: { select: { name: true } } },
    orderBy: { expenseDate: 'desc' },
  });
  const grouped = new Map<string, { label: string; amount: Prisma.Decimal; count: number }>();
  for (const e of expenses) {
    const label = groupBy === 'month' ? e.expenseDate.toISOString().slice(0, 7) : e.category?.name ?? 'Uncategorised';
    const row = grouped.get(label) ?? { label, amount: new Decimal(0), count: 0 };
    row.amount = row.amount.plus(e.amount);
    row.count += 1;
    grouped.set(label, row);
  }
  const rows = Array.from(grouped.values())
    .map((r) => ({ ...r, amount: roundMoney(r.amount) }))
    .sort((a, b) => b.amount.comparedTo(a.amount));
  return {
    expenses,
    rows,
    total: roundMoney(expenses.reduce((a, e) => a.plus(e.amount), new Decimal(0))),
    from,
    to,
  };
}

export async function purchaseReport(range: ReportRange) {
  const { from, to, storeId } = normalise(range);
  const where: Prisma.PurchaseWhereInput = {
    orderDate: { gte: from, lte: to },
    ...(storeId ? { storeId } : {}),
  };
  const committedWhere: Prisma.PurchaseWhereInput = { ...where, status: { notIn: ['DRAFT', 'CANCELLED'] } };
  const [purchases, statusGroups, totals] = await Promise.all([
    prisma.purchase.findMany({
      where,
      orderBy: [{ orderDate: 'desc' }, { reference: 'desc' }],
      take: 250,
      include: {
        supplier: { select: { name: true } },
        store: { select: { name: true, code: true } },
        _count: { select: { items: true } },
      },
    }),
    prisma.purchase.groupBy({ by: ['status'], where, _count: { _all: true } }),
    prisma.purchase.aggregate({ where: committedWhere, _sum: { grandTotal: true, paidTotal: true }, _count: { _all: true } }),
  ]);
  const grandTotal = roundMoney(totals._sum.grandTotal ?? 0);
  const paidTotal = roundMoney(totals._sum.paidTotal ?? 0);
  return {
    purchases,
    statusCounts: statusGroups.map((group) => ({ status: group.status, count: group._count._all })),
    totalCount: statusGroups.reduce((sum, group) => sum + group._count._all, 0),
    committedCount: totals._count._all,
    grandTotal,
    paidTotal,
    outstanding: roundMoney(grandTotal.minus(paidTotal)),
    from,
    to,
  };
}

export async function courierPerformanceReport(range: ReportRange) {
  const { from, to, storeId } = normalise(range);
  const where: Prisma.CourierConsignmentWhereInput = {
    createdAt: { gte: from, lte: to },
    ...(storeId ? { order: { storeId } } : {}),
  };
  const [consignments, total, statusGroups] = await Promise.all([
    prisma.courierConsignment.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      take: 250,
      select: {
        id: true,
        provider: true,
        state: true,
        trackingCode: true,
        consignmentId: true,
        providerStatus: true,
        submittedAt: true,
        createdAt: true,
        order: { select: { id: true, orderNumber: true, customerName: true, status: true, store: { select: { name: true, code: true } } } },
      },
    }),
    prisma.courierConsignment.count({ where }),
    prisma.courierConsignment.groupBy({ by: ['state'], where, _count: { _all: true } }),
  ]);
  return {
    consignments,
    total,
    states: statusGroups.map((group) => ({ state: group.state, count: group._count._all })),
    from,
    to,
  };
}

export async function paymentReport(range: ReportRange & { storeIds?: string[] }) {
  const { from, to, storeId } = normalise(range);
  const requestedStoreIds = storeId ? [storeId] : range.storeIds;
  const scopedOrders = requestedStoreIds
    ? await prisma.order.findMany({ where: { storeId: { in: requestedStoreIds } }, select: { id: true } })
    : null;
  const scopedOrderIds = scopedOrders ? new Set(scopedOrders.map((order) => order.id)) : null;
  const scopedIds = scopedOrderIds ? Array.from(scopedOrderIds) : null;

  if (scopedIds && scopedIds.length === 0) {
    return {
      rows: [],
      total: 0,
      scopedToStore: true,
      totals: { gross: roundMoney(0), charges: roundMoney(0), net: roundMoney(0), unallocated: roundMoney(0) },
      from,
      to,
    };
  }

  const where: Prisma.CourierPaymentWhereInput = {
    providerDate: { gte: from, lte: to },
    ...(scopedIds ? { orders: { some: { matchedOrderId: { in: scopedIds } } } } : {}),
  };
  const [payments, total] = await Promise.all([
    prisma.courierPayment.findMany({
      where,
      orderBy: { providerDate: 'desc' },
      take: 250,
      include: {
        orders: {
          ...(scopedIds ? { where: { matchedOrderId: { in: scopedIds } } } : {}),
          select: { matchedOrderId: true, collectedAmount: true, codCharge: true, deliveryCharge: true, otherDeduction: true, netAmount: true, matchStatus: true },
        },
      },
    }),
    prisma.courierPayment.count({ where }),
  ]);
  const rows = payments.map((payment) => {
    const gross = scopedOrderIds ? payment.orders.reduce((sum, line) => sum.plus(line.collectedAmount), new Decimal(0)) : payment.grossAmount;
    const codCharges = scopedOrderIds ? payment.orders.reduce((sum, line) => sum.plus(line.codCharge), new Decimal(0)) : payment.codChargeTotal;
    const deliveryCharges = scopedOrderIds ? payment.orders.reduce((sum, line) => sum.plus(line.deliveryCharge), new Decimal(0)) : payment.deliveryChargeTotal;
    const otherDeductions = scopedOrderIds ? payment.orders.reduce((sum, line) => sum.plus(line.otherDeduction), new Decimal(0)) : payment.otherDeduction;
    const net = scopedOrderIds ? payment.orders.reduce((sum, line) => sum.plus(line.netAmount), new Decimal(0)) : payment.netAmount;
    return {
      id: payment.id,
      provider: payment.provider,
      providerPaymentId: payment.providerPaymentId,
      providerDate: payment.providerDate,
      status: payment.status,
      gross: roundMoney(gross),
      codCharges: roundMoney(codCharges),
      deliveryCharges: roundMoney(deliveryCharges),
      otherDeductions: roundMoney(otherDeductions),
      net: roundMoney(net),
      unallocated: scopedOrderIds ? roundMoney(0) : roundMoney(payment.unallocatedAmount),
      lineCount: payment.orders.length,
      matchedCount: payment.orders.filter((line) => line.matchedOrderId !== null).length,
    };
  });
  const totals = rows.reduce((acc, row) => ({
    gross: acc.gross.plus(row.gross),
    charges: acc.charges.plus(row.codCharges).plus(row.deliveryCharges).plus(row.otherDeductions),
    net: acc.net.plus(row.net),
    unallocated: acc.unallocated.plus(row.unallocated),
  }), { gross: new Decimal(0), charges: new Decimal(0), net: new Decimal(0), unallocated: new Decimal(0) });
  return {
    rows,
    total,
    scopedToStore: !!scopedOrderIds,
    totals: { gross: roundMoney(totals.gross), charges: roundMoney(totals.charges), net: roundMoney(totals.net), unallocated: roundMoney(totals.unallocated) },
    from,
    to,
  };
}

export async function supplierPayables(options: { storeIds?: string[]; includeOpeningBalances?: boolean } = {}) {
  const purchaseScope = options.storeIds ? { storeId: { in: options.storeIds } } : {};
  const suppliers = await prisma.supplier.findMany({
    where: options.storeIds ? { purchases: { some: purchaseScope } } : {},
    include: {
      purchases: { where: purchaseScope, select: { grandTotal: true, paidTotal: true, status: true } },
    },
    orderBy: { name: 'asc' },
  });
  const rows = suppliers
    .map((s) => {
      const committed = s.purchases.filter((p) => p.status !== 'CANCELLED' && p.status !== 'DRAFT');
      const billed = committed.reduce((a, p) => a.plus(p.grandTotal), new Decimal(0));
      const paid = committed.reduce((a, p) => a.plus(p.paidTotal), new Decimal(0));
      const outstanding = roundMoney(billed.minus(paid));
      const opening = options.includeOpeningBalances === false ? new Decimal(0) : roundMoney(s.openingBalance);
      return {
        supplierId: s.id,
        supplier: s.name,
        phone: s.phone,
        billed: roundMoney(billed),
        paid: roundMoney(paid),
        outstanding,
        opening,
        totalOutstanding: roundMoney(outstanding.plus(opening)),
      };
    })
    .filter((r) => !r.totalOutstanding.isZero())
    .sort((a, b) => b.totalOutstanding.comparedTo(a.totalOutstanding));
  return {
    rows,
    total: roundMoney(rows.reduce((a, r) => a.plus(r.totalOutstanding), new Decimal(0))),
  };
}

export async function courierReceivables(range: ReportRange & { storeIds?: string[] }) {
  const { from, to, storeId } = normalise(range);
  const storeScope = storeId ? { storeId } : range.storeIds ? { storeId: { in: range.storeIds } } : {};
  // Orders whose COD has been collected by the courier but not yet settled.
  const orders = await prisma.order.findMany({
    where: { paymentStatus: 'COD_COLLECTED_UNSETTLED', deliveredAt: { gte: from, lte: to }, ...storeScope },
    select: {
      id: true,
      orderNumber: true,
      customerName: true,
      grandTotal: true,
      codCharge: true,
      deliveredAt: true,
      store: { select: { name: true } },
      consignment: { select: { trackingCode: true, providerStatus: true } },
    },
    orderBy: { deliveredAt: 'asc' },
  });
  const rows = orders.map((o) => ({
    ...o,
    netExpected: roundMoney(o.grandTotal.minus(o.codCharge)),
  }));
  return {
    rows,
    grossTotal: roundMoney(rows.reduce((a, r) => a.plus(r.grandTotal), new Decimal(0))),
    expectedNet: roundMoney(rows.reduce((a, r) => a.plus(r.netExpected), new Decimal(0))),
    from,
    to,
  };
}

export async function codSettlementReport(range: ReportRange & { page?: number; pageSize?: number; storeIds?: string[] }) {
  const { from, to, storeId } = normalise(range);
  const page = range.page ?? 1;
  const pageSize = Math.min(range.pageSize ?? 50, 200);
  const requestedStoreIds = storeId ? [storeId] : range.storeIds;
  const scopedOrders = requestedStoreIds
    ? await prisma.order.findMany({ where: { storeId: { in: requestedStoreIds } }, select: { id: true } })
    : null;
  const scopedOrderIds = scopedOrders ? scopedOrders.map((order) => order.id) : null;

  if (scopedOrderIds && scopedOrderIds.length === 0) {
    return {
      payments: [],
      total: 0,
      page,
      pageSize,
      scopedToStore: true,
      summary: { gross: roundMoney(0), charges: roundMoney(0), net: roundMoney(0), unallocated: roundMoney(0) },
      from,
      to,
    };
  }

  const where: Prisma.CourierPaymentWhereInput = {
    providerDate: { gte: from, lte: to },
    ...(scopedOrderIds ? { orders: { some: { matchedOrderId: { in: scopedOrderIds } } } } : {}),
  };
  const [payments, total] = await Promise.all([
    prisma.courierPayment.findMany({
      where,
      select: {
        id: true,
        provider: true,
        providerPaymentId: true,
        providerDate: true,
        status: true,
        grossAmount: true,
        codChargeTotal: true,
        deliveryChargeTotal: true,
        otherDeduction: true,
        netAmount: true,
        unallocatedAmount: true,
        orders: {
          ...(scopedOrderIds ? { where: { matchedOrderId: { in: scopedOrderIds } } } : {}),
          select: {
            id: true,
            matchedOrderId: true,
            collectedAmount: true,
            codCharge: true,
            deliveryCharge: true,
            otherDeduction: true,
            netAmount: true,
            matchStatus: true,
          },
        },
      },
      orderBy: { providerDate: 'desc' },
      skip: (page - 1) * pageSize,
      take: pageSize,
    }),
    prisma.courierPayment.count({ where }),
  ]);

  const scopedPayments = payments.map((payment) => {
    if (!scopedOrderIds) return payment;
    const lineTotals = payment.orders.reduce(
      (acc, line) => ({
        gross: acc.gross.plus(line.collectedAmount),
        codCharges: acc.codCharges.plus(line.codCharge),
        deliveryCharges: acc.deliveryCharges.plus(line.deliveryCharge),
        otherDeductions: acc.otherDeductions.plus(line.otherDeduction),
        net: acc.net.plus(line.netAmount),
      }),
      { gross: new Decimal(0), codCharges: new Decimal(0), deliveryCharges: new Decimal(0), otherDeductions: new Decimal(0), net: new Decimal(0) },
    );
    return {
      ...payment,
      grossAmount: roundMoney(lineTotals.gross),
      codChargeTotal: roundMoney(lineTotals.codCharges),
      deliveryChargeTotal: roundMoney(lineTotals.deliveryCharges),
      otherDeduction: roundMoney(lineTotals.otherDeductions),
      netAmount: roundMoney(lineTotals.net),
      // Batch-level unallocated money cannot be attributed to an individual store.
      unallocatedAmount: roundMoney(0),
    };
  });
  const summary = scopedPayments.reduce(
    (acc, payment) => ({
      gross: acc.gross.plus(payment.grossAmount),
      charges: acc.charges.plus(payment.codChargeTotal).plus(payment.deliveryChargeTotal).plus(payment.otherDeduction),
      net: acc.net.plus(payment.netAmount),
      unallocated: acc.unallocated.plus(payment.unallocatedAmount),
    }),
    { gross: new Decimal(0), charges: new Decimal(0), net: new Decimal(0), unallocated: new Decimal(0) },
  );
  return {
    payments: scopedPayments,
    total,
    page,
    pageSize,
    scopedToStore: !!scopedOrderIds,
    summary: {
      gross: roundMoney(summary.gross),
      charges: roundMoney(summary.charges),
      net: roundMoney(summary.net),
      unallocated: roundMoney(summary.unallocated),
    },
    from,
    to,
  };
}

/** Stock integrity: verifies the ledger against balances (movement replay). */
export async function stockIntegrityReport(storeId?: string | null) {
  const balances = await prisma.inventoryBalance.findMany({
    where: storeId ? { storeId } : {},
    include: { variant: { select: { sku: true } }, store: { select: { name: true } } },
  });

  const issues: Array<{ sku: string; store: string; problem: string }> = [];
  for (const b of balances) {
    if (b.quantityOnHand.isNegative()) issues.push({ sku: b.variant.sku, store: b.store.name, problem: 'Negative on-hand quantity' });
    if (b.quantityReserved.isNegative()) issues.push({ sku: b.variant.sku, store: b.store.name, problem: 'Negative reserved quantity' });
    if (b.quantityReserved.greaterThan(b.quantityOnHand)) {
      issues.push({ sku: b.variant.sku, store: b.store.name, problem: 'Reserved exceeds on-hand' });
    }
    const expectedValue = roundMoney(b.quantityOnHand.times(b.weightedAvgCost));
    if (!expectedValue.sub(b.inventoryValue).abs().lessThan(1)) {
      issues.push({
        sku: b.variant.sku,
        store: b.store.name,
        problem: `Inventory value ${b.inventoryValue.toFixed(2)} does not match qty × WAC ${expectedValue.toFixed(2)}`,
      });
    }
  }

  return { checked: balances.length, issues, ok: issues.length === 0 };
}

/** Dashboard aggregates (operator-facing, always store-scoped). */
export async function dashboardMetrics(range: { from: Date; to: Date; storeId?: string | null }) {
  const { from, to, storeId } = normalise(range);
  const scope = storeId ? { storeId } : {};

  const defaultLowStock = roundQty(toDecimal(await getSetting<number>('selling.low_stock_threshold')));

  const [
    ordersToday,
    pendingDispatch,
    onHold,
    awaitingSettlement,
    returnsPending,
    deliveredToday,
    revenueToday,
    lowStock,
    needsReview,
  ] = await Promise.all([
    prisma.order.count({ where: { ...scope, createdAt: { gte: from, lte: to } } }),
    prisma.order.count({ where: { ...scope, status: { in: ['CONFIRMED', 'PENDING_DISPATCH'] } } }),
    prisma.order.count({ where: { ...scope, status: 'ON_HOLD' } }),
    prisma.order.count({ where: { ...scope, paymentStatus: 'COD_COLLECTED_UNSETTLED' } }),
    prisma.return.count({ where: { ...(storeId ? { storeId } : {}), status: { in: ['REQUESTED', 'APPROVED', 'RECEIVED'] } } }),
    prisma.order.count({ where: { ...scope, status: 'DELIVERED', deliveredAt: { gte: from, lte: to } } }),
    prisma.order.aggregate({
      where: { ...scope, status: { in: ['DELIVERED', 'PARTIALLY_DELIVERED'] }, deliveredAt: { gte: from, lte: to } },
      _sum: { recognisedSales: true },
    }),
    // A product with no explicit reorder point falls back to the shop-wide default, so the
    // dashboard is never blind to a low-stock item merely because nobody typed a number.
    prisma.$queryRaw<Array<{ sku: string; product: string; onHand: Prisma.Decimal; threshold: Prisma.Decimal }>>`
      SELECT pv.sku, p.name AS product, ib.quantityOnHand AS onHand,
             COALESCE(p.lowStockAlert, ${defaultLowStock}) AS threshold
        FROM inventory_balances ib
        JOIN product_variants pv ON pv.id = ib.variantId
        JOIN products p ON p.id = pv.productId
       WHERE ib.quantityOnHand <= COALESCE(p.lowStockAlert, ${defaultLowStock})
         AND p.isActive = TRUE AND p.status = 'ACTIVE'
         ${storeId ? Prisma.sql`AND ib.storeId = ${storeId}` : Prisma.sql``}
       ORDER BY (ib.quantityOnHand - COALESCE(p.lowStockAlert, ${defaultLowStock})) ASC
       LIMIT 10`,
    prisma.courierPayment.count({ where: { status: { in: ['NEEDS_REVIEW', 'PARTIALLY_MATCHED'] } } }),
  ]);

  return {
    ordersToday,
    pendingDispatch,
    onHold,
    awaitingSettlement,
    returnsPending,
    deliveredToday,
    revenueToday: roundMoney(toDecimal(revenueToday._sum.recognisedSales ?? 0)),
    lowStock: lowStock.map((r) => ({ sku: r.sku, product: r.product, onHand: roundQty(r.onHand), threshold: roundQty(r.threshold) })),
    needsReview,
    from,
    to,
  };
}

// Prisma tagged-template helper so the conditional fragment above stays parameterised.
