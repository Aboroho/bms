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
import { assertStoreAccess } from '@/lib/auth/context';
import { beginIdempotency, completeIdempotency, resolveIdempotency, type IdempotencyRequest } from '@/lib/utilities/idempotency';
import { computeRefundEligibility } from '@/modules/inventory/calculations';
import { postRefund, postSalesReturn } from '@/modules/accounting/postings';
import { getSetting } from '@/lib/settings/settings-service';

/**
 * Returns, inspection, exchanges and refunds.
 *
 * Invariants:
 *  - Returns are always linked to original order items and never exceed the delivered /
 *    unreturned quantity for that line.
 *  - Physical receipt and inspection are required before anything is restocked. The
 *    inspection step is the only place stock moves back into inventory.
 *  - Approved (GOOD) items return to available stock; damaged items go to the damaged bin
 *    and are expensed at cost.
 *  - Refunds are capped at the eligible amount (what the customer actually paid for the
 *    returned units). An authorised exception above that cap is recorded and audited.
 *  - Sales return journals are posted at inspection; the cash refund posts separately when
 *    the money leaves the business, so no double counting occurs.
 */

async function lockOrderForAfterSales(tx: TxClient, orderId: string) {
  const rows = await tx.$queryRaw<Array<{ id: string }>>`SELECT id FROM orders WHERE id = ${orderId} FOR UPDATE`;
  if (rows.length === 0) throw AppError.notFound('Order not found.');
}

function isUniqueViolation(error: unknown): error is Prisma.PrismaClientKnownRequestError {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002';
}

export interface CreateReturnInput {
  orderId: string;
  reason: string;
  notes?: string;
  items: Array<{ orderItemId: string; quantity: string | number }>;
}

export async function createReturn(session: ActiveSession, input: CreateReturnInput, idempotency?: IdempotencyRequest) {
  if (!input.items.length) throw AppError.validation('Select at least one item to return.');

  try {
    return await prisma.$transaction(async (tx) => {
      if (idempotency) {
        const responseRef = await beginIdempotency(tx, idempotency);
        if (responseRef) {
          const existing = await tx.return.findUnique({ where: { id: responseRef }, select: { id: true, reference: true, refundableAmount: true, storeId: true } });
          if (!existing) throw AppError.conflict('The return linked to this submission key is no longer available.');
          assertStoreAccess(session, existing.storeId);
          return { returnId: existing.id, reference: existing.reference, refundableAmount: existing.refundableAmount, replayed: true };
        }
      }

      await lockOrderForAfterSales(tx, input.orderId);
      const order = await tx.order.findUnique({
      where: { id: input.orderId },
      include: { items: true, returnRecords: { include: { items: true } }, exchanges: { include: { items: true } } },
    });
    if (!order) throw AppError.notFound('Order not found.');
    assertStoreAccess(session, order.storeId);
    if (!['DELIVERED', 'PARTIALLY_DELIVERED', 'DISPATCHED', 'RETURN_REQUESTED'].includes(order.status)) {
      throw AppError.invalidTransition('Returns can only be recorded against dispatched or delivered orders.');
    }

    // Return window is operational policy, not a hard-coded rule: the owner sets it in
    // Settings. It is measured from delivery, because that is when the customer received it.
    const windowDays = await getSetting<number>('selling.return_window_days');
    if (order.deliveredAt && windowDays > 0) {
      const deadline = new Date(order.deliveredAt.getTime() + windowDays * 86_400_000);
      if (Date.now() > deadline.getTime()) {
        throw AppError.validation(
          `The return window has closed: this order was delivered ${Math.floor(
            (Date.now() - order.deliveredAt.getTime()) / 86_400_000,
          )} days ago and the policy allows ${windowDays}. An administrator can raise the window in Settings, but existing documents are never rewritten.`,
        );
      }
    }

    const previouslyReturned = new Map<string, Prisma.Decimal>();
    for (const existing of order.returnRecords) {
      if (['REJECTED', 'CANCELLED'].includes(existing.status)) continue;
      for (const item of existing.items) {
        previouslyReturned.set(
          item.orderItemId,
          (previouslyReturned.get(item.orderItemId) ?? new Decimal(0)).plus(item.quantity),
        );
      }
    }
    for (const exchange of order.exchanges) {
      if (exchange.status === 'CANCELLED') continue;
      for (const item of exchange.items) {
        if (item.direction !== 'IN' || !item.orderItemId) continue;
        previouslyReturned.set(
          item.orderItemId,
          (previouslyReturned.get(item.orderItemId) ?? new Decimal(0)).plus(item.quantity),
        );
      }
    }

    const reference = await nextDocumentNumber(tx, 'RETURN');
    const lines = input.items.map((line) => {
      const orderItem = order.items.find((i) => i.id === line.orderItemId);
      if (!orderItem) throw AppError.validation('One of the selected items does not belong to this order.');
      const qty = roundQty(toDecimal(line.quantity));
      if (qty.lessThanOrEqualTo(0)) throw AppError.validation('Return quantity must be greater than zero.');
      const already = previouslyReturned.get(orderItem.id) ?? new Decimal(0);
      const returnable = roundQty(orderItem.deliveredQuantity.minus(already));
      if (qty.greaterThan(returnable)) {
        throw AppError.validation(
          `Cannot return ${qty.toString()} of ${orderItem.sku} — only ${returnable.toString()} delivered and not yet returned.`,
        );
      }
      const eligibility = computeRefundEligibility({
        orderedQty: orderItem.quantity,
        lineTotal: orderItem.lineTotal,
        alreadyReturnedQty: already,
        returnQty: qty,
        orderPaidTotal: order.grandTotal,
        alreadyRefundedTotal: order.refundedTotal,
      });
      return {
        orderItem,
        quantity: qty,
        unitRefund: eligibility.unitRefund,
        refundAmount: eligibility.refundAmount,
        costBasisUnit: orderItem.costBasisUnit,
      };
    });

    const refundable = roundMoney(lines.reduce<Prisma.Decimal>((a, l) => a.plus(l.refundAmount), new Decimal(0)));

    const created = await tx.return.create({
      data: {
        reference,
        orderId: order.id,
        customerId: order.customerId,
        storeId: order.storeId,
        status: 'REQUESTED',
        reason: input.reason,
        notes: input.notes ?? null,
        refundableAmount: refundable,
        items: {
          create: lines.map((l) => ({
            orderItemId: l.orderItem.id,
            variantId: l.orderItem.variantId,
            quantity: l.quantity,
            unitRefund: l.unitRefund,
            refundAmount: l.refundAmount,
            costBasisUnit: l.costBasisUnit,
          })),
        },
      },
      include: { items: true },
    });

    await tx.order.update({ where: { id: order.id }, data: { status: 'RETURN_REQUESTED' } });
    await tx.orderStatusHistory.create({
      data: {
        orderId: order.id,
        dimension: 'order',
        fromStatus: order.status,
        toStatus: 'RETURN_REQUESTED',
        actorId: session.user.id,
        reason: `Return ${reference} requested`,
      },
    });
    await recordAudit(tx, session, {
      action: 'return.create',
      entityType: 'Return',
      entityId: created.id,
      storeId: order.storeId,
      summary: `Return ${reference} requested for ${order.orderNumber} (${lines.length} lines, refundable ${refundable.toFixed(2)})`,
      required: true,
    });
    if (idempotency) await completeIdempotency(tx, idempotency, created.id);

    return { returnId: created.id, reference, refundableAmount: refundable, replayed: false };
    });
  } catch (error) {
    if (idempotency && isUniqueViolation(error)) {
      const responseRef = await resolveIdempotency(idempotency);
      if (responseRef) {
        const existing = await prisma.return.findUnique({ where: { id: responseRef }, select: { id: true, reference: true, refundableAmount: true, storeId: true } });
        if (existing) {
          assertStoreAccess(session, existing.storeId);
          return { returnId: existing.id, reference: existing.reference, refundableAmount: existing.refundableAmount, replayed: true };
        }
      }
    }
    throw error;
  }
}

/** Mark a return as physically received (goods in hand, waiting for inspection). */
export async function receiveReturn(session: ActiveSession, returnId: string) {
  return prisma.$transaction(async (tx) => {
    const record = await tx.return.findUnique({ where: { id: returnId } });
    if (!record) throw AppError.notFound('Return not found.');
    assertStoreAccess(session, record.storeId);
    if (!['APPROVED', 'REQUESTED', 'IN_TRANSIT'].includes(record.status)) {
      throw AppError.invalidTransition(`A return in status ${record.status} cannot be received.`);
    }
    await tx.return.update({
      where: { id: returnId },
      data: { status: 'RECEIVED', receivedAt: new Date() },
    });
    await recordAudit(tx, session, {
      action: 'return.received',
      entityType: 'Return',
      entityId: returnId,
      storeId: record.storeId,
      summary: `Return ${record.reference} marked as physically received`,
      required: true,
    });
    return { ok: true };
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

/**
 * Inspect returned items. This is the step that moves stock and posts the sales-return
 * journal. Restocked units go to on-hand; damaged units go to the damaged bin and are
 * expensed at their original cost basis.
 */
export async function inspectReturn(session: ActiveSession, input: InspectionInput) {
  if (!input.items.length) throw AppError.validation('Record an inspection result for every returned line.');

  return prisma.$transaction(async (tx) => {
    const record = await tx.return.findUnique({
      where: { id: input.returnId },
      include: { items: true, order: true },
    });
    if (!record) throw AppError.notFound('Return not found.');
    assertStoreAccess(session, record.storeId);
    if (record.status !== 'RECEIVED') {
      throw AppError.invalidTransition('Only a physically received return can be inspected. Inspection and its stock postings cannot be repeated.');
    }

    let restockCost = new Decimal(0);
    let damagedCost = new Decimal(0);
    let restockValue = new Decimal(0);
    let damagedValue = new Decimal(0);

    for (const line of record.items) {
      const result = input.items.find((i) => i.returnItemId === line.id);
      if (!result) throw AppError.validation('Every returned line needs an inspection result.');

      if (result.result === 'MISSING') {
        await tx.returnItem.update({
          where: { id: line.id },
          data: { inspectionResult: 'MISSING', inspectionNotes: result.notes ?? null, restockedQuantity: new Decimal(0), damagedQuantity: new Decimal(0) },
        });
        continue;
      }

      const goodQty =
        result.restockQuantity !== undefined
          ? roundQty(toDecimal(result.restockQuantity))
          : result.result === 'GOOD'
            ? roundQty(line.quantity)
            : new Decimal(0);
      const damagedQty =
        result.damagedQuantity !== undefined
          ? roundQty(toDecimal(result.damagedQuantity))
          : result.result === 'GOOD'
            ? new Decimal(0)
            : roundQty(line.quantity);

      if (goodQty.plus(damagedQty).greaterThan(line.quantity)) {
        throw AppError.validation('Restocked + damaged quantities cannot exceed the returned quantity.');
      }

      const costPerUnit = line.costBasisUnit;
      restockCost = restockCost.plus(roundMoney(goodQty.times(costPerUnit)));
      damagedCost = damagedCost.plus(roundMoney(damagedQty.times(costPerUnit)));

      if (record.storeId) {
        if (goodQty.greaterThan(0)) {
          const { receiveStock } = await import('@/modules/inventory/inventory-service');
          const res = await receiveStock(tx, {
            storeId: record.storeId,
            variantId: line.variantId,
            quantity: goodQty,
            receivedValue: roundMoney(goodQty.times(costPerUnit)),
            type: 'RETURN_RESTOCK',
            referenceType: 'return',
            referenceId: record.id,
            returnId: record.id,
            notes: 'Returned goods restocked after inspection',
            performedById: session.user.id,
          });
          restockValue = restockValue.plus(res.inventoryValue.isZero() ? roundMoney(goodQty.times(costPerUnit)) : roundMoney(goodQty.times(costPerUnit)));
        }
        if (damagedQty.greaterThan(0)) {
          // Damaged units never enter saleable stock; they are booked straight into the
          // damaged bin, preserving the original cost basis for the write-off.
          await tx.inventoryBalance.upsert({
            where: { storeId_variantId: { storeId: record.storeId, variantId: line.variantId } },
            create: { storeId: record.storeId, variantId: line.variantId, quantityDamaged: damagedQty },
            update: { quantityDamaged: { increment: damagedQty } },
          });
          await tx.inventoryMovement.create({
            data: {
              storeId: record.storeId,
              variantId: line.variantId,
              type: 'RETURN_DAMAGED',
              fromBin: 'AWAITING_INSPECTION',
              toBin: 'DAMAGED',
              quantity: damagedQty,
              unitCost: costPerUnit,
              totalCost: roundMoney(damagedQty.times(costPerUnit)),
              quantityBefore: 0,
              quantityAfter: 0,
              returnId: record.id,
              referenceType: 'return',
              referenceId: record.id,
              notes: `Damaged on return inspection — ${result.notes ?? record.reason}`.slice(0, 400),
              performedById: session.user.id,
            },
          });
          damagedValue = damagedValue.plus(roundMoney(damagedQty.times(costPerUnit)));
        }
      }

      await tx.returnItem.update({
        where: { id: line.id },
        data: {
          inspectionResult: result.result,
          inspectionNotes: result.notes ?? null,
          restockedQuantity: goodQty,
          damagedQuantity: damagedQty,
        },
      });
    }

    await tx.return.update({
      where: { id: record.id },
      data: {
        status: 'INSPECTED',
        inspectedAt: new Date(),
        inspectedById: session.user.id,
        restockAmount: restockCost,
        damagedAmount: damagedCost,
      },
    });

    await postSalesReturn(tx, {
      returnId: record.id,
      reference: record.reference,
      orderNumber: record.order.orderNumber,
      storeId: record.storeId,
      entryDate: new Date(),
      refundableAmount: record.refundableAmount,
      restockCost,
      damagedCost,
      alreadyPaid: false,
      postedById: session.user.id,
    });

    await recordAudit(tx, session, {
      action: 'return.inspected',
      entityType: 'Return',
      entityId: record.id,
      storeId: record.storeId,
      summary: `Return ${record.reference} inspected — restocked ${restockCost.toFixed(2)}, damaged ${damagedCost.toFixed(2)}`,
      metadata: { restockValue: restockValue.toFixed(2), damagedValue: damagedValue.toFixed(2) },
      required: true,
    });

    return { ok: true, restockCost, damagedCost };
  });
}

export interface RefundInput {
  orderId: string;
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
  idempotency?: IdempotencyRequest,
) {
  try {
    return await prisma.$transaction(async (tx) => {
      if (idempotency) {
        const responseRef = await beginIdempotency(tx, idempotency);
        if (responseRef) {
          const existing = await tx.refund.findUnique({ where: { id: responseRef }, select: { id: true, reference: true, amount: true, isException: true, order: { select: { storeId: true } } } });
          if (!existing) throw AppError.conflict('The refund linked to this submission key is no longer available.');
          assertStoreAccess(session, existing.order.storeId);
          return { refundId: existing.id, reference: existing.reference, amount: existing.amount, isException: existing.isException, replayed: true };
        }
      }

      await lockOrderForAfterSales(tx, input.orderId);
      const order = await tx.order.findUnique({ where: { id: input.orderId }, include: { returnRecords: true } });
    if (!order) throw AppError.notFound('Order not found.');
    assertStoreAccess(session, order.storeId);

    let returnRecord: { id: string; orderId: string; storeId: string | null; refundableAmount: Prisma.Decimal; status: string } | null = null;
    if (input.returnId) {
      returnRecord = await tx.return.findUnique({
        where: { id: input.returnId },
        select: { id: true, orderId: true, storeId: true, refundableAmount: true, status: true },
      });
      if (!returnRecord || returnRecord.orderId !== order.id) throw AppError.validation('The selected return does not belong to this order.');
      assertStoreAccess(session, returnRecord.storeId);
      if (['REJECTED', 'CANCELLED'].includes(returnRecord.status)) throw AppError.invalidTransition('A rejected or cancelled return cannot be refunded.');
    }

    if (input.exchangeId) {
      const exchange = await tx.exchange.findUnique({ where: { id: input.exchangeId }, select: { id: true, orderId: true } });
      if (!exchange || exchange.orderId !== order.id) throw AppError.validation('The selected exchange does not belong to this order.');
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
    const orderRemaining = roundMoney(order.paidTotal.greaterThan(0) ? order.paidTotal.minus(previouslyRefunded) : order.grandTotal.minus(previouslyRefunded));
    const returnRefunds = input.returnId
      ? await tx.refund.aggregate({
          where: { returnId: input.returnId, status: { in: ['APPROVED', 'PAID', 'PENDING'] } },
          _sum: { amount: true },
        })
      : null;
    const returnRemaining = returnRecord
      ? roundMoney(returnRecord.refundableAmount.minus(returnRefunds?._sum.amount ?? 0))
      : orderRemaining;
    const maxRefundable = roundMoney(returnRemaining.lessThan(orderRemaining) ? returnRemaining : orderRemaining);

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
        orderId: order.id,
        returnId: input.returnId ?? null,
        exchangeId: input.exchangeId ?? null,
        amount,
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
        const refundTotal = roundMoney(record.refundTotal.plus(amount));
        const completesReturn = paid && record.status === 'INSPECTED' && refundTotal.greaterThanOrEqualTo(record.refundableAmount);
        await tx.return.update({
          where: { id: record.id },
          data: {
            refundTotal,
            status: completesReturn ? 'COMPLETED' : record.status,
            completedAt: completesReturn ? new Date() : record.completedAt,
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
      required: true,
    });
    if (idempotency) await completeIdempotency(tx, idempotency, refund.id);

    logger.info('refund.created', { refundId: refund.id, amount: amount.toFixed(2), isException: refund.isException });
    return { refundId: refund.id, reference, amount, isException: refund.isException, replayed: false };
    });
  } catch (error) {
    if (idempotency && isUniqueViolation(error)) {
      const responseRef = await resolveIdempotency(idempotency);
      if (responseRef) {
        const existing = await prisma.refund.findUnique({ where: { id: responseRef }, select: { id: true, reference: true, amount: true, isException: true, order: { select: { storeId: true } } } });
        if (existing) {
          assertStoreAccess(session, existing.order.storeId);
          return { refundId: existing.id, reference: existing.reference, amount: existing.amount, isException: existing.isException, replayed: true };
        }
      }
    }
    throw error;
  }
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
export async function createExchange(session: ActiveSession, input: ExchangeInput, idempotency?: IdempotencyRequest) {
  try {
    return await prisma.$transaction(async (tx) => {
      if (idempotency) {
        const responseRef = await beginIdempotency(tx, idempotency);
        if (responseRef) {
          const existing = await tx.exchange.findUnique({ where: { id: responseRef }, select: { id: true, reference: true, priceDifference: true, order: { select: { storeId: true } } } });
          if (!existing) throw AppError.conflict('The exchange linked to this submission key is no longer available.');
          assertStoreAccess(session, existing.order.storeId);
          return { exchangeId: existing.id, reference: existing.reference, priceDifference: existing.priceDifference, replayed: true };
        }
      }

      await lockOrderForAfterSales(tx, input.orderId);
      const order = await tx.order.findUnique({
      where: { id: input.orderId },
      include: { items: true, returnRecords: { include: { items: true } }, exchanges: { include: { items: true } } },
    });
    if (!order) throw AppError.notFound('Order not found.');
    assertStoreAccess(session, order.storeId);
    if (!['DELIVERED', 'PARTIALLY_DELIVERED', 'RETURN_REQUESTED'].includes(order.status)) {
      throw AppError.invalidTransition('Only delivered orders can be exchanged.');
    }
    if (!input.returnedItems.length || !input.newItems.length) {
      throw AppError.validation('An exchange needs at least one returned item and one new item.');
    }

    const previouslyReturned = new Map<string, Prisma.Decimal>();
    for (const existing of order.returnRecords) {
      if (['REJECTED', 'CANCELLED'].includes(existing.status)) continue;
      for (const item of existing.items) {
        previouslyReturned.set(item.orderItemId, (previouslyReturned.get(item.orderItemId) ?? new Decimal(0)).plus(item.quantity));
      }
    }
    for (const exchange of order.exchanges) {
      if (exchange.status === 'CANCELLED') continue;
      for (const item of exchange.items) {
        if (item.direction !== 'IN' || !item.orderItemId) continue;
        previouslyReturned.set(item.orderItemId, (previouslyReturned.get(item.orderItemId) ?? new Decimal(0)).plus(item.quantity));
      }
    }

    let returnedValue = new Decimal(0);
    const inLines = input.returnedItems.map((line) => {
      const orderItem = order.items.find((i) => i.id === line.orderItemId);
      if (!orderItem) throw AppError.validation('A returned item does not belong to this order.');
      const qty = roundQty(toDecimal(line.quantity));
      const already = previouslyReturned.get(orderItem.id) ?? new Decimal(0);
      const returnable = roundQty(orderItem.deliveredQuantity.minus(already));
      if (qty.lessThanOrEqualTo(0) || qty.greaterThan(returnable)) {
        throw AppError.validation(`Invalid exchange quantity for ${orderItem.sku} (returnable ${returnable.toString()}).`);
      }
      const unitPrice = roundMoney(orderItem.lineTotal.dividedBy(orderItem.quantity.isZero() ? 1 : orderItem.quantity));
      returnedValue = returnedValue.plus(roundMoney(unitPrice.times(qty)));
      return { orderItem, qty, unitPrice };
    });

    const variantIds = input.newItems.map((i) => i.variantId);
    const variants = await tx.productVariant.findMany({
      where: { id: { in: variantIds } },
      include: { product: true, inventory: { where: { storeId: order.storeId } } },
    });
    const variantMap = new Map(variants.map((v) => [v.id, v]));

    let newValue = new Decimal(0);
    const outLines = input.newItems.map((line) => {
      const variant = variantMap.get(line.variantId);
      if (!variant) throw AppError.validation('One of the new items no longer exists.');
      const qty = roundQty(toDecimal(line.quantity));
      if (qty.lessThanOrEqualTo(0)) throw AppError.validation('New item quantity must be greater than zero.');
      const price = roundMoney(toDecimal(variant.discountPriceOverride ?? variant.product.baseDiscountPrice ?? variant.priceOverride ?? variant.product.basePrice));
      newValue = newValue.plus(roundMoney(price.times(qty)));
      const balance = variant.inventory[0];
      const available = balance ? balance.quantityOnHand.minus(balance.quantityReserved) : new Decimal(0);
      if (available.lessThan(qty)) {
        throw AppError.insufficientStock(`Not enough stock for ${variant.sku} to complete this exchange.`);
      }
      return { variant, qty, price };
    });

    const charge = roundMoney(toDecimal(input.exchangeCharge ?? 0));
    if (charge.isNegative()) throw AppError.validation('An exchange charge cannot be negative.');
    const priceDifference = roundMoney(newValue.minus(returnedValue).plus(charge));
    const reference = await nextDocumentNumber(tx, 'EXCHANGE');

    const exchange = await tx.exchange.create({
      data: {
        reference,
        orderId: order.id,
        status: 'RECEIVED',
        reason: input.reason,
        exchangeCharge: charge,
        chargeReason: input.chargeReason ?? null,
        priceDifference,
        notes: input.notes ?? null,
        items: {
          create: [
            ...inLines.map((l) => ({
              direction: 'IN' as const,
              orderItemId: l.orderItem.id,
              variantId: l.orderItem.variantId,
              quantity: l.qty,
              unitPrice: l.unitPrice,
              lineTotal: roundMoney(l.unitPrice.times(l.qty)),
            })),
            ...outLines.map((l) => ({
              direction: 'OUT' as const,
              variantId: l.variant.id,
              quantity: l.qty,
              unitPrice: l.price,
              lineTotal: roundMoney(l.price.times(l.qty)),
            })),
          ],
        },
      },
      include: { items: true },
    });

    // Returned units come back into stock; new units leave stock. Both use the inventory
    // service so the ledger stays authoritative, and both keep the *actual* cost the inventory
    // engine applied — the returned unit at the cost the original order sold it for, the outgoing
    // unit at today's weighted average. Guessing either would make the COGS legs drift.
    const { receiveStock, adjustStock } = await import('@/modules/inventory/inventory-service');
    let returnedCost = new Decimal(0);
    let outgoingCost = new Decimal(0);

    for (const line of inLines) {
      const cost = roundMoney(line.qty.times(line.orderItem.costBasisUnit));
      await receiveStock(tx, {
        storeId: order.storeId,
        variantId: line.orderItem.variantId,
        quantity: line.qty,
        receivedValue: cost,
        type: 'RETURN_RESTOCK',
        referenceType: 'exchange',
        referenceId: exchange.id,
        notes: `Exchange return ${reference}`,
        performedById: session.user.id,
      });
      // Inventory rises by exactly the value handed to receiveStock (weighted average recalculates
      // the unit cost, it does not revalue the receipt).
      returnedCost = returnedCost.plus(cost);
    }
    for (const line of outLines) {
      const result = await adjustStock(tx, {
        storeId: order.storeId,
        variantId: line.variant.id,
        quantity: line.qty,
        bin: 'ON_HAND',
        reason: 'OTHER',
        notes: `Exchange out ${reference}`,
        performedById: session.user.id,
        direction: 'OUT',
      });
      outgoingCost = outgoingCost.plus(result.value);
    }

    // Money already moved at the counter (the difference was taken or handed over in this
    // transaction), so the exchange entry settles to cash rather than raising a payable.
    const { postExchange, postExchangeStock } = await import('@/modules/accounting/postings');
    const { salesAccountForOrderType } = await import('@/modules/accounting/chart-of-accounts');
    await postExchangeStock(tx, {
      exchangeId: exchange.id,
      reference,
      storeId: order.storeId,
      entryDate: new Date(),
      returnedCost,
      outgoingCost,
      postedById: session.user.id,
    });
    await postExchange(tx, {
      exchangeId: exchange.id,
      reference,
      orderNumber: order.orderNumber,
      storeId: order.storeId,
      entryDate: new Date(),
      returnedValue,
      newValue,
      exchangeCharge: charge,
      priceDifference,
      revenueAccountCode: salesAccountForOrderType(order.orderType),
      postedById: session.user.id,
    });

    await tx.exchange.update({ where: { id: exchange.id }, data: { status: 'COMPLETED', completedAt: new Date() } });

    await recordAudit(tx, session, {
      action: 'exchange.complete',
      entityType: 'Exchange',
      entityId: exchange.id,
      storeId: order.storeId,
      summary: `Exchange ${reference} completed — returned ${returnedValue.toFixed(2)}, new ${newValue.toFixed(
        2,
      )}, charge ${charge.toFixed(2)}, difference ${priceDifference.toFixed(2)}`,
      metadata: {
        priceDifference: priceDifference.toFixed(2),
        returnedCost: returnedCost.toFixed(2),
        outgoingCost: outgoingCost.toFixed(2),
      },
      required: true,
    });
    if (idempotency) await completeIdempotency(tx, idempotency, exchange.id);

    return { exchangeId: exchange.id, reference, priceDifference, returnedValue, newValue, charge, replayed: false };
    });
  } catch (error) {
    if (idempotency && isUniqueViolation(error)) {
      const responseRef = await resolveIdempotency(idempotency);
      if (responseRef) {
        const existing = await prisma.exchange.findUnique({ where: { id: responseRef }, select: { id: true, reference: true, priceDifference: true, order: { select: { storeId: true } } } });
        if (existing) {
          assertStoreAccess(session, existing.order.storeId);
          return { exchangeId: existing.id, reference: existing.reference, priceDifference: existing.priceDifference, replayed: true };
        }
      }
    }
    throw error;
  }
}

/** Mark a pending refund as paid (money actually disbursed). */
export async function payRefund(session: ActiveSession, refundId: string) {
  return prisma.$transaction(async (tx) => {
    const refund = await tx.refund.findUnique({ where: { id: refundId }, include: { order: true } });
    if (!refund) throw AppError.notFound('Refund not found.');
    assertStoreAccess(session, refund.order.storeId);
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
      method: refund.method,
      postedById: session.user.id,
      orderId: refund.orderId,
    });
    await tx.order.update({
      where: { id: refund.orderId },
      data: {
        refundedTotal: roundMoney(refund.order.refundedTotal.plus(refund.amount)),
        paymentStatus: 'PARTIALLY_REFUNDED',
      },
    });
    await recordAudit(tx, session, {
      action: 'return.refund_paid',
      entityType: 'Refund',
      entityId: refund.id,
      storeId: refund.order.storeId,
      summary: `Refund ${refund.reference} marked paid (${refund.amount.toFixed(2)})`,
      required: true,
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
    assertStoreAccess(session, record.storeId);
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
      required: true,
    });
    return { ok: true };
  });
}
