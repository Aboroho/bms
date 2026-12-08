import 'server-only';
import { Prisma } from '@prisma/client';
import { prisma, type TxClient } from '@/lib/db/prisma';
import { Decimal, roundMoney, roundQty, toDecimal } from '@/lib/formatting/money';
import { AppError } from '@/lib/errors/app-error';
import { logger } from '@/lib/logging/logger';
import { recordAudit } from '@/lib/utilities/audit';
import { notify } from '@/lib/utilities/notifications';
import { nextDocumentNumber } from '@/lib/utilities/documents';
import type { ActiveSession } from '@/lib/auth/session';
import { postRefund, postSalesReturn } from '@/modules/accounting/postings';
import { getSetting } from '@/lib/settings/settings-service';
import {
  assertReturnEligibleOrder,
  eligibleDeliveredQuantity,
  ensureLineStatusPortions,
  moveDeliveredQuantityToReturnProcessing,
  receiveReturnPortionQuantity,
} from '@/modules/orders/line-status-service';
import { receiveNonSellableStock, receiveStock } from '@/modules/inventory/inventory-service';

/**
 * Returns, inspection, exchanges and refunds.
 *
 * Invariants:
 *  - Returns are always linked to original order items and never exceed the delivered /
 *    unreturned quantity for that line.
 *  - Physical receipt with immediate disposition is the only return operation that moves stock.
 *  - Sellable items return to available stock; damaged and non-sellable items stay unavailable.
 *  - Refunds are capped by physically received return value and the customer's paid balance.
 *    An authorised exception above that cap is recorded and audited.
 *  - Each physical receipt posts its own sales-return journal; the cash refund posts separately
 *    when the money leaves the business, so partial receipts and retries cannot double count.
 */

export interface CreateReturnInput {
  orderId: string;
  requestKey?: string;
  reason: string;
  notes?: string;
  items: Array<{ orderItemId: string; quantity: string | number }>;
}

export async function createReturn(session: ActiveSession, input: CreateReturnInput) {
  if (!input.items.length) throw AppError.validation('Select at least one item to return.');

  return prisma.$transaction(async (tx) => {
    // Serialise return initiation per order so two operators cannot claim the same delivered
    // quantity. The eligibility check and portion split then run in the same transaction.
    await tx.$queryRaw`SELECT id FROM orders WHERE id = ${input.orderId} FOR UPDATE`;
    if (input.requestKey) {
      const duplicate = await tx.return.findUnique({ where: { requestKey: input.requestKey } });
      if (duplicate) {
        if (duplicate.orderId !== input.orderId) throw AppError.conflict('This return request key belongs to a different order.');
        return { returnId: duplicate.id, reference: duplicate.reference, refundableAmount: duplicate.refundableAmount, duplicate: true };
      }
    }
    const order = await tx.order.findUnique({
      where: { id: input.orderId },
      include: { items: { include: { statusPortions: true } }, returnRecords: { include: { items: true } } },
    });
    if (!order) throw AppError.notFound('Order not found.');
    assertReturnEligibleOrder(order.status);

    // Ordinary returns retain the configurable SRS return window, measured from delivery.
    // Exchange orders use their own linked-return workflow and do not call this function.
    const windowDays = await getSetting<number>('selling.return_window_days');
    if (order.deliveredAt && windowDays > 0) {
      const deadline = new Date(order.deliveredAt.getTime() + windowDays * 86_400_000);
      if (Date.now() > deadline.getTime()) {
        throw AppError.validation(
          `The return window has closed: this order was delivered ${Math.floor(
            (Date.now() - order.deliveredAt.getTime()) / 86_400_000,
          )} days ago and the policy allows ${windowDays}.`,
        );
      }
    }

    const requested = new Map<string, Prisma.Decimal>();
    for (const line of input.items) {
      const qty = roundQty(toDecimal(line.quantity));
      if (qty.lessThanOrEqualTo(0)) throw AppError.validation('Return quantity must be greater than zero.');
      requested.set(line.orderItemId, (requested.get(line.orderItemId) ?? new Decimal(0)).plus(qty));
    }

    await ensureLineStatusPortions(tx, order.id, 'DELIVERED');
    const reference = await nextDocumentNumber(tx, 'RETURN');
    const created = await tx.return.create({
      data: {
        reference,
        requestKey: input.requestKey ?? null,
        orderId: order.id,
        customerId: order.customerId,
        storeId: order.storeId,
        status: 'REQUESTED',
        reason: input.reason,
        notes: input.notes ?? null,
      },
    });

    const returnLines: Array<{ orderItemId: string; quantity: Prisma.Decimal; unitRefund: Prisma.Decimal }> = [];
    for (const [orderItemId, qty] of requested) {
      const orderItem = order.items.find((item) => item.id === orderItemId);
      if (!orderItem) throw AppError.validation('One of the selected items does not belong to this order.');
      const eligible = eligibleDeliveredQuantity(orderItem.statusPortions);
      if (qty.greaterThan(eligible)) {
        throw AppError.validation(`Cannot return ${qty.toString()} of ${orderItem.sku} — only ${eligible.toString()} delivered unit(s) are eligible.`);
      }
      const unitRefund = roundMoney(orderItem.lineTotal.dividedBy(orderItem.quantity.isZero() ? 1 : orderItem.quantity));
      returnLines.push({ orderItemId, quantity: qty, unitRefund });
    }

    const requestedValue = roundMoney(returnLines.reduce((total, line) => total.plus(line.unitRefund.times(line.quantity)), new Decimal(0)));
    const reservedRefunds = roundMoney(
      (
        await tx.refund.aggregate({
          where: { orderId: order.id, status: { in: ['APPROVED', 'PAID', 'PENDING'] } },
          _sum: { amount: true },
        })
      )._sum.amount ?? 0,
    );
    const paidRemaining = roundMoney(Decimal.max(order.paidTotal.minus(reservedRefunds), new Decimal(0)));
    const refundable = Decimal.min(requestedValue, paidRemaining);
    let allocatedRefund = new Decimal(0);

    for (const [index, line] of returnLines.entries()) {
      const portions = await moveDeliveredQuantityToReturnProcessing(tx, {
        orderItemId: line.orderItemId,
        quantity: line.quantity,
        status: 'RETURN_PROCESSING',
        source: 'MANUAL',
        actorId: session.user.id,
        reason: input.reason,
        reference,
        returnId: created.id,
        restoreStatus: 'DELIVERED',
        restoreStatusSource: 'INHERITED',
      });
      for (const portion of portions) {
        const isLast = index === returnLines.length - 1 && portion.id === portions[portions.length - 1].id;
        const share = requestedValue.isZero()
          ? new Decimal(0)
          : isLast
            ? refundable.minus(allocatedRefund)
            : roundMoney(refundable.times(portion.quantity).times(line.unitRefund).dividedBy(requestedValue));
        const refundAmount = share.isNegative() ? new Decimal(0) : share;
        allocatedRefund = allocatedRefund.plus(refundAmount);
        await tx.returnItem.create({
          data: {
            returnId: created.id,
            orderItemId: line.orderItemId,
            variantId: order.items.find((item) => item.id === line.orderItemId)!.variantId,
            quantity: portion.quantity,
            unitRefund: line.unitRefund,
            refundAmount,
            costBasisUnit: order.items.find((item) => item.id === line.orderItemId)!.costBasisUnit,
            statusPortionId: portion.id,
          },
        });
      }
    }

    await tx.return.update({ where: { id: created.id }, data: { refundableAmount: refundable } });
    await tx.orderStatusHistory.create({
      data: {
        orderId: order.id,
        dimension: 'line_item',
        fromStatus: 'DELIVERED',
        toStatus: 'RETURN_PROCESSING',
        actorId: session.user.id,
        reason: `Return ${reference} requested — selected quantities only`,
      },
    });
    await recordAudit(tx, session, {
      action: 'return.processing_initiated',
      entityType: 'Return',
      entityId: created.id,
      storeId: order.storeId,
      summary: `Return ${reference} initiated for ${order.orderNumber}; selected quantities are Return Processing (no stock added)`,
      metadata: { refundableAmount: refundable.toFixed(2), lines: returnLines.length },
    });
    await notify(tx, {
      type: 'ACTION_REQUIRED',
      title: `Return ${reference} awaits physical receipt`,
      message: 'No stock has been added. Receive the item and choose its disposition when it arrives.',
      link: `/orders/${order.id}`,
      orderId: order.id,
    });

    return { returnId: created.id, reference, refundableAmount: refundable };
  });
}

/** Legacy receipt endpoint retained for compatibility; v3 receipt must include disposition. */
export async function receiveReturn(_session: ActiveSession, _returnId: string): Promise<never> {
  throw AppError.invalidTransition('Use physical receipt with an immediate Sellable, Damaged or Non-Sellable disposition.');
}

export interface ReceiveReturnInput {
  returnId: string;
  idempotencyKey: string;
  storeId: string;
  notes?: string;
  items: Array<{
    returnItemId: string;
    quantity: string | number;
    disposition: 'SELLABLE' | 'DAMAGED' | 'NON_SELLABLE';
  }>;
}

/**
 * Physical receipt and stock disposition are one operation. Return Processing never calls
 * this function, so a request alone can never increase inventory.
 */
export async function receiveReturnWithDisposition(session: ActiveSession, input: ReceiveReturnInput) {
  if (!input.items.length) throw AppError.validation('Enter at least one received quantity.');

  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM returns WHERE id = ${input.returnId} FOR UPDATE`;
    const duplicate = await tx.returnReceipt.findUnique({
      where: { idempotencyKey: input.idempotencyKey },
      include: { returnRecord: { select: { orderId: true } } },
    });
    if (duplicate) {
      if (duplicate.returnId !== input.returnId) throw AppError.conflict('This receipt key belongs to a different return.');
      return { receiptId: duplicate.id, orderId: duplicate.returnRecord.orderId, restockCost: new Decimal(0), damagedCost: new Decimal(0), duplicate: true };
    }
    const record = await tx.return.findUnique({
      where: { id: input.returnId },
      include: { items: true, order: { include: { items: true } } },
    });
    if (!record) throw AppError.notFound('Return not found.');
    if (!['REQUESTED', 'APPROVED', 'IN_TRANSIT', 'RECEIVED', 'INSPECTED'].includes(record.status)) {
      throw AppError.invalidTransition(`A return in status ${record.status} cannot be received.`);
    }

    const quantities = new Map<string, Prisma.Decimal>();
    for (const line of input.items) {
      const qty = roundQty(toDecimal(line.quantity));
      if (qty.lessThanOrEqualTo(0)) throw AppError.validation('Received quantity must be greater than zero.');
      quantities.set(line.returnItemId, (quantities.get(line.returnItemId) ?? new Decimal(0)).plus(qty));
    }

    const receipt = await tx.returnReceipt.create({
      data: {
        idempotencyKey: input.idempotencyKey,
        returnId: record.id,
        storeId: input.storeId,
        receivedById: session.user.id,
        notes: input.notes ?? null,
      },
    });

    let restockCost = new Decimal(0);
    let damagedCost = new Decimal(0);
    let refundableReceived = new Decimal(0);
    for (const [returnItemId, qty] of quantities) {
      const line = record.items.find((item) => item.id === returnItemId);
      if (!line) throw AppError.validation('One of the received items does not belong to this return.');
      const outstanding = roundQty(line.quantity.minus(line.physicallyReceivedQuantity));
      if (qty.greaterThan(outstanding)) {
        throw AppError.validation(`Cannot receive ${qty.toString()} of this item — only ${outstanding.toString()} remains expected.`);
      }
      const portions = await receiveReturnPortionQuantity(tx, {
        returnId: record.id,
        orderItemId: line.orderItemId,
        quantity: qty,
        disposition: input.items.find((item) => item.returnItemId === returnItemId)!.disposition,
        actorId: session.user.id,
        reason: `Physical return receipt ${record.reference}`,
        reference: receipt.id,
      });

      for (const portion of portions) {
        const cost = roundMoney(portion.quantity.times(line.costBasisUnit));
        if (portion.disposition === 'SELLABLE') {
          await receiveStock(tx, {
            storeId: input.storeId,
            variantId: line.variantId,
            quantity: portion.quantity,
            receivedValue: cost,
            type: 'RETURN_RESTOCK',
            referenceType: 'return',
            referenceId: record.id,
            returnId: record.id,
            notes: `Sellable physical return — ${record.reference}`,
            performedById: session.user.id,
          });
          restockCost = restockCost.plus(cost);
        } else {
          await receiveNonSellableStock(tx, {
            storeId: input.storeId,
            variantId: line.variantId,
            quantity: portion.quantity,
            unitCost: line.costBasisUnit,
            disposition: portion.disposition as 'DAMAGED' | 'NON_SELLABLE',
            returnId: record.id,
            reference: record.reference,
            performedById: session.user.id,
          });
          damagedCost = damagedCost.plus(cost);
        }
      }

      await tx.returnReceiptItem.create({
        data: { receiptId: receipt.id, returnItemId, quantity: qty, disposition: input.items.find((item) => item.returnItemId === returnItemId)!.disposition },
      });
      const disposition = input.items.find((item) => item.returnItemId === returnItemId)!.disposition;
      await tx.returnItem.update({
        where: { id: line.id },
        data: {
          physicallyReceivedQuantity: line.physicallyReceivedQuantity.plus(qty),
          restockedQuantity: line.restockedQuantity.plus(disposition === 'SELLABLE' ? qty : 0),
          damagedQuantity: line.damagedQuantity.plus(disposition === 'DAMAGED' ? qty : 0),
          nonSellableQuantity: line.nonSellableQuantity.plus(disposition === 'NON_SELLABLE' ? qty : 0),
          inspectionResult: disposition === 'SELLABLE' ? 'GOOD' : disposition === 'DAMAGED' ? 'DAMAGED' : 'UNSALEABLE',
        },
      });
      await tx.orderItem.update({
        where: { id: line.orderItemId },
        data: { returnedQuantity: { increment: qty } },
      });
      refundableReceived = refundableReceived.plus(roundMoney(line.refundAmount.times(qty).dividedBy(line.quantity.isZero() ? 1 : line.quantity)));
    }

    // Re-read because the loop updated the receipt counters.
    const refreshed = await tx.returnItem.findMany({ where: { returnId: record.id } });
    const allReceived = refreshed.every((line) => line.physicallyReceivedQuantity.greaterThanOrEqualTo(line.quantity));
    await tx.return.update({
      where: { id: record.id },
      data: {
        status: allReceived ? (record.exchangeOrderId ? 'COMPLETED' : 'INSPECTED') : 'RECEIVED',
        receivedAt: record.receivedAt ?? new Date(),
        inspectedAt: allReceived ? new Date() : record.inspectedAt,
        inspectedById: allReceived ? session.user.id : record.inspectedById,
        completedAt: allReceived && record.exchangeOrderId ? new Date() : record.completedAt,
        restockAmount: { increment: restockCost },
        damagedAmount: { increment: damagedCost },
      },
    });
    await postSalesReturn(tx, {
      returnId: record.id,
      sourceId: receipt.id,
      reference: record.reference,
      orderNumber: record.order.orderNumber,
      storeId: input.storeId,
      entryDate: new Date(),
      refundableAmount: refundableReceived,
      restockCost,
      damagedCost,
      alreadyPaid: false,
      postedById: session.user.id,
    });
    await recordAudit(tx, session, {
      action: 'return.physically_received',
      entityType: 'ReturnReceipt',
      entityId: receipt.id,
      storeId: input.storeId,
      summary: `Return ${record.reference} physically received with immediate stock disposition`,
      metadata: { restockCost: restockCost.toFixed(2), damagedCost: damagedCost.toFixed(2), refundableReceived: refundableReceived.toFixed(2) },
    });
    await notify(tx, {
      type: 'SUCCESS',
      title: `Return ${record.reference} received`,
      message: 'Physical receipt and stock disposition were recorded. Only sellable units increased available stock.',
      link: `/orders/${record.orderId}`,
      orderId: record.orderId,
    });
    return { receiptId: receipt.id, orderId: record.orderId, restockCost, damagedCost };
  });
}

export interface InspectionInput {
  returnId: string;
  items: Array<{
    returnItemId: string;
    result: 'GOOD' | 'DAMAGED' | 'UNSALEABLE' | 'MISSING';
    notes?: string;
    restockQuantity?: string | number;
    damagedQuantity?: string | number;
  }>;
}

/** Legacy inspection is disabled: stock may move only through receipt-with-disposition. */
export async function inspectReturn(_session: ActiveSession, _input: InspectionInput): Promise<never> {
  throw AppError.invalidTransition('Inspection without physical receipt is disabled. Receive the item with its stock disposition instead.');
}

/** Refundable value is earned only when the returned goods physically arrive. */
export async function refundableReturnBalance(tx: TxClient, input: { orderId: string; returnId?: string }) {
  const returns = await tx.return.findMany({
    where: { orderId: input.orderId, ...(input.returnId ? { id: input.returnId } : {}) },
    include: { items: true, refunds: { where: { status: { in: ['APPROVED', 'PAID', 'PENDING'] } } } },
  });
  if (input.returnId && returns.length === 0) throw AppError.validation('The selected return does not belong to this order.');
  let received = new Decimal(0);
  let refunded = new Decimal(0);
  for (const record of returns) {
    refunded = refunded.plus(record.refunds.reduce((total, refund) => total.plus(refund.amount), new Decimal(0)));
    for (const line of record.items) {
      if (line.physicallyReceivedQuantity.greaterThan(0)) {
        received = received.plus(roundMoney(line.refundAmount.times(line.physicallyReceivedQuantity).dividedBy(line.quantity.isZero() ? 1 : line.quantity)));
      }
    }
  }
  return roundMoney(Decimal.max(received.minus(refunded), new Decimal(0)));
}

export interface RefundInput {
  orderId: string;
  requestKey?: string;
  returnId?: string;
  exchangeId?: string;
  amount: string | number;
  method: 'CASH' | 'BKASH' | 'NAGAD' | 'BANK_TRANSFER' | 'STORE_CREDIT' | 'MANUAL';
  reason?: string;
  transactionRef?: string;
  /** Authorised exception above the computed eligibility — audited. */
  exception?: { reason: string };
}

/**
 * Record and (optionally) pay a refund.
 *
 * Eligibility is re-checked server-side against the paid total and what has already been
 * refunded. Amounts above eligibility require `returns.refund_exception` and a reason.
 */
export async function createRefund(
  session: ActiveSession,
  input: RefundInput,
  options: { canException: boolean; payImmediately?: boolean } = { canException: false, payImmediately: true },
) {
  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM orders WHERE id = ${input.orderId} FOR UPDATE`;
    const order = await tx.order.findUnique({ where: { id: input.orderId }, include: { returnRecords: true } });
    if (!order) throw AppError.notFound('Order not found.');
    if (input.requestKey) {
      const duplicate = await tx.refund.findUnique({ where: { requestKey: input.requestKey } });
      if (duplicate) {
        if (duplicate.orderId !== order.id) throw AppError.conflict('This refund key belongs to a different order.');
        return { refundId: duplicate.id, reference: duplicate.reference, amount: duplicate.amount, isException: duplicate.isException, duplicate: true };
      }
    }

    const amount = roundMoney(toDecimal(input.amount));
    if (amount.lessThanOrEqualTo(0)) throw AppError.validation('Refund amount must be greater than zero.');

    const previouslyRefunded = roundMoney(
      (
        await tx.refund.aggregate({
          where: { orderId: order.id, status: { in: ['APPROVED', 'PAID', 'PENDING'] } },
          _sum: { amount: true },
        })
      )._sum.amount ?? 0,
    );
    const paidBalance = roundMoney(Decimal.max(order.paidTotal.minus(previouslyRefunded), new Decimal(0)));
    const returnBalance = await refundableReturnBalance(tx, { orderId: order.id, returnId: input.returnId });
    const maxRefundable = Decimal.min(paidBalance, returnBalance);

    if (amount.greaterThan(maxRefundable)) {
      if (!input.exception || !options.canException) {
        throw AppError.validation(
          `Refund of ${amount.toFixed(2)} exceeds the eligible amount of ${maxRefundable.toFixed(2)}. An authorised exception is required.`,
        );
      }
      if (input.exception.reason.trim().length < 10) {
        throw AppError.validation('An exception reason of at least 10 characters is required.');
      }
    }

    const reference = await nextDocumentNumber(tx, 'REFUND');
    const paid = options.payImmediately !== false;

    const refund = await tx.refund.create({
      data: {
        reference,
        requestKey: input.requestKey ?? null,
        orderId: order.id,
        returnId: input.returnId ?? null,
        exchangeId: input.exchangeId ?? null,
        amount,
        payableAmount: Decimal.min(amount, returnBalance),
        method: input.method,
        status: paid ? 'PAID' : 'APPROVED',
        reason: input.reason ?? null,
        isException: amount.greaterThan(maxRefundable),
        exceptionReason: input.exception?.reason ?? null,
        approvedById: session.user.id,
        paidAt: paid ? new Date() : null,
        transactionRef: input.transactionRef ?? null,
        accountCode: input.method === 'BKASH' ? '1020' : input.method === 'BANK_TRANSFER' ? '1030' : '1010',
      },
    });

    if (paid) {
      await postRefund(tx, {
        refundId: refund.id,
        reference: refund.reference,
        storeId: order.storeId,
        entryDate: refund.paidAt ?? new Date(),
        amount,
        payableAmount: refund.payableAmount,
        method: input.method,
        postedById: session.user.id,
        orderId: order.id,
      });

      await tx.order.update({
        where: { id: order.id },
        data: {
          refundedTotal: roundMoney(order.refundedTotal.plus(amount)),
          paymentStatus: roundMoney(order.refundedTotal.plus(amount)).greaterThanOrEqualTo(order.paidTotal)
            ? 'REFUNDED'
            : 'PARTIALLY_REFUNDED',
        },
      });
    }

    if (input.returnId) {
      const record = await tx.return.findUnique({ where: { id: input.returnId } });
      if (record) {
        // Approved-but-unpaid refunds reserve eligibility through refundableReturnBalance,
        // but only money actually disbursed may complete the return.
        const totalRefunded = roundMoney(record.refundTotal.plus(paid ? amount : new Decimal(0)));
        const fullyRefunded = totalRefunded.greaterThanOrEqualTo(record.refundableAmount) && record.refundableAmount.greaterThan(0);
        await tx.return.update({
          where: { id: record.id },
          data: {
            refundTotal: totalRefunded,
            status: fullyRefunded && ['INSPECTED', 'RECEIVED'].includes(record.status) ? 'COMPLETED' : record.status,
            completedAt: fullyRefunded && ['INSPECTED', 'RECEIVED'].includes(record.status) ? new Date() : record.completedAt,
          },
        });
      }
    }

    await recordAudit(tx, session, {
      action: 'return.refund',
      entityType: 'Refund',
      entityId: refund.id,
      storeId: order.storeId,
      summary: `Refund ${reference} of ${amount.toFixed(2)} via ${input.method} for ${order.orderNumber}${
        refund.isException ? ' (exception)' : ''
      }`,
      metadata: { maxRefundable: maxRefundable.toFixed(2), exception: refund.isException },
    });

    logger.info('refund.created', { refundId: refund.id, amount: amount.toFixed(2), isException: refund.isException });
    return { refundId: refund.id, reference, amount, isException: refund.isException };
  });
}

export interface ExchangeInput {
  orderId: string;
  reason: string;
  /** Original lines being returned. */
  returnedItems: Array<{ orderItemId: string; quantity: string | number }>;
  /** New items being given out. */
  newItems: Array<{ variantId: string; quantity: string | number }>;
  exchangeCharge?: string | number;
  chargeReason?: string;
  notes?: string;
}

/**
 * Process an exchange: the customer returns item(s) and takes different item(s).
 *
 * Charges:
 *  - `exchangeCharge` is the configurable restocking/handling fee for the reason given.
 *  - The price difference (new value − returned value − charge) is added to or refunded
 *    to the customer. Positive = customer pays, negative = we refund.
 */
export async function createExchange(_session: ActiveSession, _input: ExchangeInput): Promise<{ exchangeId: string; reference: string; priceDifference: Prisma.Decimal }> {
  throw AppError.invalidTransition('Exchanges are normal orders. Use Create exchange order from the original order; legacy immediate exchanges are disabled.');
}

export async function payRefund(session: ActiveSession, refundId: string) {
  return prisma.$transaction(async (tx) => {
    const initial = await tx.refund.findUnique({ where: { id: refundId }, select: { orderId: true } });
    if (!initial) throw AppError.notFound('Refund not found.');

    // All refund writers serialise on the order. Re-read both records after acquiring the
    // lock so two operators cannot both pay the same approved refund or use stale totals.
    await tx.$queryRaw`SELECT id FROM orders WHERE id = ${initial.orderId} FOR UPDATE`;
    const refund = await tx.refund.findUnique({ where: { id: refundId }, include: { order: true } });
    if (!refund) throw AppError.notFound('Refund not found.');
    if (refund.status === 'PAID') return { alreadyPaid: true };
    if (refund.status !== 'APPROVED' && refund.status !== 'PENDING') {
      throw AppError.invalidTransition(`A ${refund.status.toLowerCase()} refund cannot be paid.`);
    }

    await tx.refund.update({ where: { id: refundId }, data: { status: 'PAID', paidAt: new Date() } });
    await postRefund(tx, {
      refundId: refund.id,
      reference: refund.reference,
      storeId: refund.order.storeId,
      entryDate: new Date(),
      amount: refund.amount,
      payableAmount: refund.payableAmount,
      method: refund.method,
      postedById: session.user.id,
      orderId: refund.orderId,
    });
    const refundedTotal = roundMoney(refund.order.refundedTotal.plus(refund.amount));
    await tx.order.update({
      where: { id: refund.orderId },
      data: {
        refundedTotal,
        paymentStatus: refundedTotal.greaterThanOrEqualTo(refund.order.paidTotal) ? 'REFUNDED' : 'PARTIALLY_REFUNDED',
      },
    });
    if (refund.returnId) {
      const record = await tx.return.findUnique({ where: { id: refund.returnId } });
      if (!record || record.orderId !== refund.orderId) throw AppError.validation('The refund return does not belong to this order.');
      const totalRefunded = roundMoney(record.refundTotal.plus(refund.amount));
      const complete = totalRefunded.greaterThanOrEqualTo(record.refundableAmount) && record.refundableAmount.greaterThan(0);
      await tx.return.update({
        where: { id: record.id },
        data: {
          refundTotal: totalRefunded,
          status: complete && ['INSPECTED', 'RECEIVED'].includes(record.status) ? 'COMPLETED' : record.status,
          completedAt: complete && ['INSPECTED', 'RECEIVED'].includes(record.status) ? new Date() : record.completedAt,
        },
      });
    }
    await recordAudit(tx, session, {
      action: 'return.refund_paid',
      entityType: 'Refund',
      entityId: refund.id,
      storeId: refund.order.storeId,
      summary: `Refund ${refund.reference} marked paid (${refund.amount.toFixed(2)})`,
    });
    await notify(tx, {
      type: 'SUCCESS',
      title: `Refund ${refund.reference} paid`,
      message: `${refund.amount.toFixed(2)} paid via ${refund.method}.`,
      link: `/orders/${refund.orderId}`,
      orderId: refund.orderId,
    });
    return { alreadyPaid: false };
  });
}

/** Approve a return request (before physical receipt). */
export async function approveReturn(session: ActiveSession, returnId: string) {
  return prisma.$transaction(async (tx) => {
    const record = await tx.return.findUnique({ where: { id: returnId } });
    if (!record) throw AppError.notFound('Return not found.');
    if (record.status !== 'REQUESTED') throw AppError.invalidTransition('Only requested returns can be approved.');
    await tx.return.update({
      where: { id: returnId },
      data: { status: 'APPROVED', approvedAt: new Date(), approvedById: session.user.id },
    });
    await recordAudit(tx, session, {
      action: 'return.approved',
      entityType: 'Return',
      entityId: returnId,
      storeId: record.storeId,
      summary: `Return ${record.reference} approved`,
    });
    return { ok: true };
  });
}
