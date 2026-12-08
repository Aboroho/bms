import 'server-only';
import { Prisma } from '@prisma/client';
import { prisma, type TxClient } from '@/lib/db/prisma';
import { Decimal, roundMoney } from '@/lib/formatting/money';
import { AppError } from '@/lib/errors/app-error';
import { logger } from '@/lib/logging/logger';
import { recordAudit } from '@/lib/utilities/audit';
import { notifyRole } from '@/lib/utilities/notifications';
import type { ActiveSession } from '@/lib/auth/session';
import { postCourierSettlement } from '@/modules/accounting/postings';
import { getSteadfastClient, isSteadfastConfigured, pick, toNumber } from '@/server/integrations/steadfast/adapter';

/**
 * COD settlement / reconciliation.
 *
 * A single courier payment normally covers MANY orders. The model is:
 *
 *   CourierPayment (1) ──< CourierPaymentOrder (provider line per order)
 *                      ──> Payment (our cash receipt, one per provider payment)
 *                            └──< PaymentAllocation >── Order
 *
 * Idempotency
 *  - `courier_payments` has a unique (provider, providerPaymentId) key.
 *  - `payments` has a unique (source, providerPaymentId) key.
 *  - `journal_entries` has a unique (source, sourceId) key.
 *  Re-running the synchronisation therefore cannot duplicate a receipt, an allocation or
 *  a journal — the second run finds the existing rows and only fills in new information.
 *
 * Matching
 *  - Provider lines are matched to orders by tracking code, then consignment id, then
 *    invoice/order number. Ambiguous or unmatched lines are NEVER guessed: they are
 *    flagged UNMATCHED and the payment moves to NEEDS_REVIEW for a human decision.
 */

interface ProviderLine {
  trackingCode: string | null;
  consignmentId: string | null;
  invoice: string | null;
  collectedAmount: number;
  codCharge: number;
  deliveryCharge: number;
  otherDeduction: number;
  netAmount: number;
  raw: Record<string, unknown>;
}

/** Extract the per-invoice lines from a payment detail response, tolerating variants. */
export function extractPaymentLines(detail: Record<string, unknown>): ProviderLine[] {
  const candidates =
    (pick<unknown[]>(detail, 'data', 'invoices', 'orders', 'consignments', 'payment_invoices') as unknown[] | undefined) ?? [];
  const list = Array.isArray(candidates) ? candidates : [];
  return list
    .filter((row): row is Record<string, unknown> => !!row && typeof row === 'object')
    .map((row) => {
      const collected = toNumber(pick(row, 'collected_amount', 'cod_amount', 'amount', 'collect_amount', 'total_amount'));
      const codCharge = toNumber(pick(row, 'cod_charge', 'cod_fee', 'collection_charge'));
      const deliveryCharge = toNumber(pick(row, 'delivery_charge', 'delivery_fee', 'shipping_charge'));
      const other = toNumber(pick(row, 'other_charge', 'other_deduction', 'adjustment', 'deduction'));
      const net = toNumber(pick(row, 'net_amount', 'net_payable', 'payable_amount'), collected - codCharge - deliveryCharge - other);
      return {
        trackingCode: (pick<string>(row, 'tracking_code', 'trackingCode') ?? null) as string | null,
        consignmentId: (pick<string | number>(row, 'consignment_id', 'consignmentId') ?? null) as string | null,
        invoice: (pick<string>(row, 'invoice', 'invoice_number', 'order_number') ?? null) as string | null,
        collectedAmount: collected,
        codCharge,
        deliveryCharge,
        otherDeduction: other,
        netAmount: net,
        raw: row,
      };
    });
}

/** Resolve a provider line to one of our orders, without guessing. */
async function matchOrder(line: ProviderLine): Promise<{ orderId: string | null; consignmentId: string | null; reason: string }> {
  if (line.trackingCode) {
    const matches = await prisma.courierConsignment.findMany({
      where: { trackingCode: line.trackingCode },
      select: { orderId: true, id: true },
      take: 2,
    });
    if (matches.length > 1) return { orderId: null, consignmentId: null, reason: 'ambiguous tracking code' };
    if (matches[0]) return { orderId: matches[0].orderId, consignmentId: matches[0].id, reason: 'matched by tracking code' };
  }
  if (line.consignmentId) {
    const matches = await prisma.courierConsignment.findMany({
      where: { consignmentId: String(line.consignmentId) },
      select: { orderId: true, id: true },
      take: 2,
    });
    if (matches.length > 1) return { orderId: null, consignmentId: null, reason: 'ambiguous consignment id' };
    if (matches[0]) return { orderId: matches[0].orderId, consignmentId: matches[0].id, reason: 'matched by consignment id' };
  }
  if (line.invoice) {
    const orders = await prisma.order.findMany({
      where: { orderNumber: line.invoice },
      select: { id: true, consignment: { select: { id: true } } },
      take: 2,
    });
    if (orders.length > 1) return { orderId: null, consignmentId: null, reason: 'ambiguous invoice/order number' };
    if (orders[0]) return { orderId: orders[0].id, consignmentId: orders[0].consignment?.id ?? null, reason: 'matched by invoice/order number' };
  }
  return { orderId: null, consignmentId: null, reason: 'no matching order found' };
}

/** Actual COD is cumulative across provider lines, not merely the latest settlement. */
async function reportedCodTotal(tx: Pick<TxClient, 'courierPaymentOrder'>, orderId: string) {
  const total = await tx.courierPaymentOrder.aggregate({
    where: { matchedOrderId: orderId },
    _sum: { collectedAmount: true },
  });
  return roundMoney(total._sum.collectedAmount ?? 0);
}

export interface SyncPaymentsResult {
  page: number;
  fetched: number;
  created: number;
  skippedExisting: number;
  needsReview: number;
  errors: string[];
}

/**
 * Synchronise courier payments for a date window.
 * Safe to run repeatedly: existing provider payments are skipped (and their order lines
 * refreshed only when they were previously unmatched).
 */
export async function syncCourierPayments(
  session: ActiveSession | null,
  options: { dateFrom?: string; dateTo?: string; page?: number; perPage?: number } = {},
): Promise<SyncPaymentsResult> {
  const client = getSteadfastClient();
  if (!client) throw AppError.validation('Steadfast is not configured.');

  const page = options.page ?? 1;
  const perPage = options.perPage ?? 50;
  const listResponse = await client.listPayments({
    page,
    perPage,
    dateFrom: options.dateFrom,
    dateTo: options.dateTo,
  });
  if (listResponse.outcome !== 'SUCCESS' || !listResponse.data) {
    throw new AppError('PROVIDER_ERROR', listResponse.errorMessage ?? 'Could not retrieve the courier payment list.');
  }

  const rows =
    (pick<unknown[]>(listResponse.data as unknown as Record<string, unknown>, 'data', 'payments') as unknown[]) ?? [];
  const result: SyncPaymentsResult = { page, fetched: rows.length, created: 0, skippedExisting: 0, needsReview: 0, errors: [] };

  for (const raw of rows) {
    if (!raw || typeof raw !== 'object') continue;
    const row = raw as Record<string, unknown>;
    const providerPaymentId = pick<string | number>(row, 'payment_id', 'id');
    if (providerPaymentId === undefined || providerPaymentId === null) {
      result.errors.push('A payment row had no id — skipped.');
      continue;
    }
    try {
      const existing = await prisma.courierPayment.findUnique({
        where: { provider_providerPaymentId: { provider: 'steadfast', providerPaymentId: String(providerPaymentId) } },
      });
      if (existing) {
        result.skippedExisting++;
        const matchedLines = await prisma.courierPaymentOrder.findMany({ where: { courierPaymentId: existing.id, matchedOrderId: { not: null } } });
        for (const matched of matchedLines) {
          if (!matched.matchedOrderId) continue;
          const order = await prisma.order.findUnique({ where: { id: matched.matchedOrderId }, select: { paymentStatus: true } });
          await prisma.order.update({
            where: { id: matched.matchedOrderId },
            data: {
              actualCodCollected: await reportedCodTotal(prisma, matched.matchedOrderId),
              ...(existing.status === 'RECONCILED' || !order || ['REFUND_PENDING', 'PARTIALLY_REFUNDED', 'REFUNDED', 'COD_COLLECTED_UNSETTLED', 'COD_SETTLED'].includes(order.paymentStatus) ? {} : { paymentStatus: 'COD_COLLECTED_UNSETTLED' as const }),
            },
          });
        }
        continue;
      }

      const detailResponse = await client.paymentDetail(String(providerPaymentId));
      if (detailResponse.outcome !== 'SUCCESS' || !detailResponse.data) {
        result.errors.push(`Payment ${providerPaymentId}: ${detailResponse.errorMessage ?? 'detail unavailable'}`);
        continue;
      }
      const detail = detailResponse.data as unknown as Record<string, unknown>;
      const lines = extractPaymentLines(detail);

      let gross = 0;
      let codFees = 0;
      let deliveryFees = 0;
      let other = 0;
      let netTotal = 0;
      for (const line of lines) {
        gross += line.collectedAmount;
        codFees += line.codCharge;
        deliveryFees += line.deliveryCharge;
        other += line.otherDeduction;
        netTotal += line.netAmount;
      }
      if (!lines.length) {
        gross = toNumber(pick(detail, 'total_amount', 'amount', 'total_cod'));
        codFees = toNumber(pick(detail, 'cod_charge'));
        deliveryFees = toNumber(pick(detail, 'delivery_charge'));
        other = toNumber(pick(detail, 'other_charge'));
        netTotal = toNumber(pick(detail, 'net_amount', 'payable'), gross - codFees - deliveryFees - other);
      }

      const providerDateRaw = pick<string>(detail, 'date', 'provider_date', 'created_at');
      const providerDate = providerDateRaw ? new Date(providerDateRaw) : null;

      const createdPayment = await prisma.$transaction(async (tx) => {
        const courierPayment = await tx.courierPayment.create({
          data: {
            provider: 'steadfast',
            providerPaymentId: String(providerPaymentId),
            providerDate: providerDate && !Number.isNaN(providerDate.getTime()) ? providerDate : null,
            grossAmount: roundMoney(gross),
            codChargeTotal: roundMoney(codFees),
            deliveryChargeTotal: roundMoney(deliveryFees),
            otherDeduction: roundMoney(other),
            netAmount: roundMoney(netTotal),
            rawPayload: detail as Prisma.InputJsonValue,
            status: 'RECEIVED_FROM_PROVIDER',
            syncedAt: new Date(),
          },
        });

        let unmatched = 0;
        for (const line of lines) {
          const match = await matchOrder(line);
          if (!match.orderId) unmatched++;
          await tx.courierPaymentOrder.create({
            data: {
              courierPaymentId: courierPayment.id,
              consignmentId: match.consignmentId,
              orderId: match.orderId,
              matchedOrderId: match.orderId,
              providerOrderRef: line.consignmentId ? String(line.consignmentId) : null,
              trackingCode: line.trackingCode,
              invoice: line.invoice,
              collectedAmount: roundMoney(line.collectedAmount),
              codCharge: roundMoney(line.codCharge),
              deliveryCharge: roundMoney(line.deliveryCharge),
              otherDeduction: roundMoney(line.otherDeduction),
              netAmount: roundMoney(line.netAmount),
              matchStatus: match.orderId ? 'MATCHED' : 'UNMATCHED',
              matchNotes: match.reason,
            },
          });
          if (match.orderId) {
            const order = await tx.order.findUnique({ where: { id: match.orderId }, select: { paymentStatus: true } });
            await tx.order.update({
              where: { id: match.orderId },
              data: {
                actualCodCollected: await reportedCodTotal(tx, match.orderId),
                ...(order && !['REFUND_PENDING', 'PARTIALLY_REFUNDED', 'REFUNDED', 'COD_COLLECTED_UNSETTLED', 'COD_SETTLED'].includes(order.paymentStatus) ? { paymentStatus: 'COD_COLLECTED_UNSETTLED' as const } : {}),
              },
            });
          }
        }

        await tx.courierPayment.update({
          where: { id: courierPayment.id },
          data: {
            status: unmatched > 0 ? 'NEEDS_REVIEW' : 'MATCHED',
            unallocatedAmount: roundMoney(0),
          },
        });
        return { courierPayment, unmatched };
      });

      result.created++;
      if (createdPayment.unmatched > 0) {
        result.needsReview++;
        await notifyRole(prisma, 'ACCOUNTANT', {
          type: 'ACTION_REQUIRED',
          title: `Courier payment ${String(providerPaymentId)} needs review`,
          message: `${createdPayment.unmatched} line(s) could not be matched to an order.`,
          link: `/settlements/${createdPayment.courierPayment.id}`,
        });
      }
      logger.info('payments.courier_payment_synced', {
        providerPaymentId: String(providerPaymentId),
        lines: lines.length,
        unmatched: createdPayment.unmatched,
      });
    } catch (error) {
      logger.exception('payments.sync_row_failed', error, { providerPaymentId: String(providerPaymentId) });
      result.errors.push(`Payment ${String(providerPaymentId)}: ${error instanceof Error ? error.message : 'failed'}`);
    }
  }

  if (session) {
    await recordAudit(prisma, session, {
      action: 'payments.sync',
      entityType: 'CourierPayment',
      summary: `Courier payment sync: ${result.created} new, ${result.skippedExisting} existing, ${result.needsReview} needing review`,
      metadata: { ...result },
    });
  }
  return result;
}

/**
 * Reconcile a courier payment into the ledger and create the cash receipt.
 *
 * This is the step that turns "courier says it paid us" into "we have recorded the money,
 * matched it to orders and posted the journals". It is idempotent: an already reconciled
 * payment returns without doing anything.
 */
export async function reconcileCourierPayment(session: ActiveSession, courierPaymentId: string) {
  let payment = await prisma.courierPayment.findUnique({
    where: { id: courierPaymentId },
    include: { orders: true, payment: true },
  });
  if (!payment) throw AppError.notFound('Courier payment not found.');
  if (payment.status === 'RECONCILED' && payment.paymentId) {
    return { alreadyReconciled: true, paymentId: payment.paymentId };
  }

  const unmatched = payment.orders.filter((o) => !o.matchedOrderId);
  if (unmatched.length > 0) {
    throw AppError.conflict(
      `${unmatched.length} line(s) in this payment are not matched to an order. Match or reject them before reconciling.`,
    );
  }

  const result = await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM courier_payments WHERE id = ${courierPaymentId} FOR UPDATE`;
    payment = await tx.courierPayment.findUniqueOrThrow({ where: { id: courierPaymentId }, include: { orders: true, payment: true } });
    if (payment.status === 'RECONCILED' && payment.paymentId) return { alreadyReconciled: true, paymentId: payment.paymentId };
    // 1. Cash receipt
    const receipt = await tx.payment.upsert({
      where: { source_providerPaymentId: { source: 'COURIER_COD', providerPaymentId: payment.providerPaymentId } },
      create: {
        reference: `CODPAY-${payment.providerPaymentId}`,
        source: 'COURIER_COD',
        providerPaymentId: payment.providerPaymentId,
        amount: payment.netAmount,
        receivedAt: payment.providerDate ?? new Date(),
        payerName: 'Steadfast',
        notes: `COD settlement ${payment.providerPaymentId}`,
      },
      update: {},
    });

    await tx.courierPayment.update({
      where: { id: payment.id },
      data: { paymentId: receipt.id },
    });

    // 2. Allocate the receipt across the matched orders (gross collected per order)
    let allocated = new Decimal(0);
    for (const line of payment.orders) {
      if (!line.matchedOrderId) continue;
      const gross = line.collectedAmount;
      await tx.paymentAllocation.upsert({
        where: { paymentId_orderId: { paymentId: receipt.id, orderId: line.matchedOrderId } },
        create: {
          paymentId: receipt.id,
          orderId: line.matchedOrderId,
          amount: gross,
        },
        update: { amount: gross },
      });
      allocated = allocated.plus(gross);

      const order = await tx.order.findUnique({ where: { id: line.matchedOrderId } });
      if (order) {
        const allocationTotal = await tx.paymentAllocation.aggregate({ where: { orderId: order.id }, _sum: { amount: true } });
        const newPaid = roundMoney(allocationTotal._sum.amount ?? 0);
        await tx.order.update({
          where: { id: order.id },
          data: {
            paidTotal: newPaid,
            actualCodCollected: await reportedCodTotal(tx, order.id),
            paymentStatus: ['REFUND_PENDING', 'PARTIALLY_REFUNDED', 'REFUNDED'].includes(order.paymentStatus) ? order.paymentStatus : 'COD_SETTLED',
            codCharge: roundMoney(line.codCharge),
          },
        });
        await tx.orderStatusHistory.create({
          data: {
            orderId: order.id,
            dimension: 'payment',
            fromStatus: order.paymentStatus,
            toStatus: ['REFUND_PENDING', 'PARTIALLY_REFUNDED', 'REFUNDED'].includes(order.paymentStatus) ? order.paymentStatus : 'COD_SETTLED',
            reason: `COD settled in courier payment ${payment.providerPaymentId}`,
          },
        });
      }
    }

    const unallocated = roundMoney(payment.grossAmount.minus(allocated));

    // 3. Journals (idempotent on source+sourceId)
    await postCourierSettlement(tx, {
      courierPaymentId: payment.id,
      providerPaymentId: payment.providerPaymentId,
      entryDate: payment.providerDate ?? new Date(),
      storeId: null,
      lines: payment.orders.map((o) => ({
        orderId: o.matchedOrderId,
        collectedAmount: o.collectedAmount,
        codCharge: o.codCharge,
        deliveryCharge: o.deliveryCharge,
        otherDeduction: o.otherDeduction,
      })),
      netAmount: payment.netAmount,
      unallocatedAmount: unallocated.isNegative() ? new Decimal(0) : unallocated,
      postedById: session.user.id,
    });

    await tx.courierPayment.update({
      where: { id: payment.id },
      data: {
        status: 'RECONCILED',
        reconciledAt: new Date(),
        reconciledById: session.user.id,
        unallocatedAmount: unallocated.isNegative() ? new Decimal(0) : unallocated,
      },
    });

    await recordAudit(tx, session, {
      action: 'payments.reconcile',
      entityType: 'CourierPayment',
      entityId: payment.id,
      summary: `Reconciled courier payment ${payment.providerPaymentId}: net ${payment.netAmount.toFixed(2)} across ${
        payment.orders.length
      } order(s)`,
      metadata: { allocated: allocated.toFixed(2), unallocated: unallocated.toFixed(2) },
    });

    return { alreadyReconciled: false, paymentId: receipt.id, allocated, unallocated };
  });

  logger.info('payments.reconciled', { courierPaymentId, allocated: 'allocated' in result ? result.allocated?.toFixed(2) : undefined });
  return result;
}

/**
 * Manually match an unmatched provider line to an order.
 * Requires an explicit order id — the system never invents a match.
 */
export async function matchPaymentLine(
  session: ActiveSession,
  input: { courierPaymentOrderId: string; orderId: string; note?: string },
) {
  return prisma.$transaction(async (tx) => {
    const initial = await tx.courierPaymentOrder.findUnique({
      where: { id: input.courierPaymentOrderId },
      select: { courierPaymentId: true },
    });
    if (!initial) throw AppError.notFound('Payment line not found.');
    await tx.$queryRaw`SELECT id FROM courier_payments WHERE id = ${initial.courierPaymentId} FOR UPDATE`;
    const line = await tx.courierPaymentOrder.findUniqueOrThrow({
      where: { id: input.courierPaymentOrderId },
      include: { courierPayment: true },
    });
    if (line.courierPayment.status === 'RECONCILED') {
      throw AppError.conflict('This payment is already reconciled. Reverse it before changing matches.');
    }
    const order = await tx.order.findUnique({ where: { id: input.orderId }, select: { id: true, orderNumber: true, paymentStatus: true, consignment: { select: { id: true, trackingCode: true, consignmentId: true } } } });
    if (!order) throw AppError.notFound('Order not found.');

    // Guard against double-settling the same order in one payment
    const duplicate = await tx.courierPaymentOrder.findFirst({
      where: { courierPaymentId: line.courierPaymentId, matchedOrderId: input.orderId, id: { not: line.id } },
    });
    if (duplicate) throw AppError.conflict('This order is already matched to another line in the same payment.');

    if (line.trackingCode && order.consignment?.trackingCode && line.trackingCode !== order.consignment.trackingCode) {
      throw AppError.conflict('The selected order has a different courier tracking code.');
    }
    if (line.consignmentId && order.consignment?.consignmentId && String(line.consignmentId) !== order.consignment.consignmentId) {
      throw AppError.conflict('The selected order has a different courier consignment id.');
    }
    await tx.courierPaymentOrder.update({
      where: { id: line.id },
      data: {
        matchedOrderId: order.id,
        orderId: order.id,
        consignmentId: order.consignment?.id ?? line.consignmentId,
        matchStatus: 'MANUAL',
        matchNotes: input.note ?? `Manually matched by ${session.user.email}`,
      },
    });
    if (line.matchedOrderId && line.matchedOrderId !== order.id) {
      const previous = await tx.order.findUnique({ where: { id: line.matchedOrderId }, select: { paymentStatus: true } });
      const previousCod = await reportedCodTotal(tx, line.matchedOrderId);
      await tx.order.update({
        where: { id: line.matchedOrderId },
        data: {
          actualCodCollected: previousCod,
          ...(previousCod.isZero() && previous?.paymentStatus === 'COD_COLLECTED_UNSETTLED' ? { paymentStatus: 'COD_PENDING' as const } : {}),
        },
      });
    }
    await tx.order.update({
      where: { id: order.id },
      data: {
        actualCodCollected: await reportedCodTotal(tx, order.id),
        ...(order && !['REFUND_PENDING', 'PARTIALLY_REFUNDED', 'REFUNDED', 'COD_COLLECTED_UNSETTLED', 'COD_SETTLED'].includes(order.paymentStatus) ? { paymentStatus: 'COD_COLLECTED_UNSETTLED' as const } : {}),
      },
    });

    const remaining = await tx.courierPaymentOrder.count({
      where: { courierPaymentId: line.courierPaymentId, matchedOrderId: null },
    });
    await tx.courierPayment.update({
      where: { id: line.courierPaymentId },
      data: { status: remaining === 0 ? 'MATCHED' : 'PARTIALLY_MATCHED' },
    });

    await recordAudit(tx, session, {
      action: 'payments.match_line',
      entityType: 'CourierPaymentOrder',
      entityId: line.id,
      summary: `Manually matched courier payment line to order ${order.orderNumber}`,
      metadata: { orderId: order.id, note: input.note ?? null },
    });
    return { ok: true, remaining };
  });
}

/** Payment list retrieval on demand by payment id (manual pull from the provider). */
export async function fetchCourierPaymentById(session: ActiveSession, providerPaymentId: string) {
  if (!isSteadfastConfigured()) throw AppError.validation('Steadfast is not configured.');
  const client = getSteadfastClient()!;
  const existing = await prisma.courierPayment.findUnique({
    where: { provider_providerPaymentId: { provider: 'steadfast', providerPaymentId } },
  });
  if (existing) return { created: false, courierPaymentId: existing.id };

  const detail = await client.paymentDetail(providerPaymentId);
  if (detail.outcome !== 'SUCCESS' || !detail.data) {
    throw new AppError('PROVIDER_ERROR', detail.errorMessage ?? 'Payment could not be retrieved from the courier.');
  }
  const data = detail.data as unknown as Record<string, unknown>;
  const lines = extractPaymentLines(data);
  const providerDateRaw = pick<string>(data, 'date', 'provider_date', 'created_at');
  const providerDate = providerDateRaw ? new Date(providerDateRaw) : null;

  let gross = 0;
  let codFees = 0;
  let deliveryFees = 0;
  let other = 0;
  let net = 0;
  for (const line of lines) {
    gross += line.collectedAmount;
    codFees += line.codCharge;
    deliveryFees += line.deliveryCharge;
    other += line.otherDeduction;
    net += line.netAmount;
  }
  if (!net) {
    gross = toNumber(pick(data, 'total_amount', 'amount'));
    net = toNumber(pick(data, 'net_amount', 'payable'), gross - codFees - deliveryFees - other);
  }

  const created = await prisma.$transaction(async (tx) => {
    const courierPayment = await tx.courierPayment.create({
      data: {
        provider: 'steadfast',
        providerPaymentId,
        providerDate: providerDate && !Number.isNaN(providerDate.getTime()) ? providerDate : null,
        grossAmount: roundMoney(gross),
        codChargeTotal: roundMoney(codFees),
        deliveryChargeTotal: roundMoney(deliveryFees),
        otherDeduction: roundMoney(other),
        netAmount: roundMoney(net),
        rawPayload: data as Prisma.InputJsonValue,
        status: lines.length ? 'RECEIVED_FROM_PROVIDER' : 'NEEDS_REVIEW',
      },
    });
    let unmatched = 0;
    for (const line of lines) {
      const match = await matchOrder(line);
      if (!match.orderId) unmatched++;
      await tx.courierPaymentOrder.create({
        data: {
          courierPaymentId: courierPayment.id,
          consignmentId: match.consignmentId,
          orderId: match.orderId,
          matchedOrderId: match.orderId,
          providerOrderRef: line.consignmentId,
          trackingCode: line.trackingCode,
          invoice: line.invoice,
          collectedAmount: roundMoney(line.collectedAmount),
          codCharge: roundMoney(line.codCharge),
          deliveryCharge: roundMoney(line.deliveryCharge),
          otherDeduction: roundMoney(line.otherDeduction),
          netAmount: roundMoney(line.netAmount),
          matchStatus: match.orderId ? 'MATCHED' : 'UNMATCHED',
          matchNotes: match.reason,
        },
      });
      if (match.orderId) {
        const order = await tx.order.findUnique({ where: { id: match.orderId }, select: { paymentStatus: true } });
        await tx.order.update({
          where: { id: match.orderId },
          data: {
            actualCodCollected: await reportedCodTotal(tx, match.orderId),
            ...(order && !['REFUND_PENDING', 'PARTIALLY_REFUNDED', 'REFUNDED', 'COD_COLLECTED_UNSETTLED', 'COD_SETTLED'].includes(order.paymentStatus) ? { paymentStatus: 'COD_COLLECTED_UNSETTLED' as const } : {}),
          },
        });
      }
    }
    await tx.courierPayment.update({
      where: { id: courierPayment.id },
      data: { status: unmatched > 0 || !lines.length ? 'NEEDS_REVIEW' : 'MATCHED' },
    });
    await recordAudit(tx, session, {
      action: 'payments.fetch_by_id',
      entityType: 'CourierPayment',
      entityId: courierPayment.id,
      summary: `Retrieved courier payment ${providerPaymentId} on demand`,
    });
    return courierPayment.id;
  });

  return { created: true, courierPaymentId: created };
}
