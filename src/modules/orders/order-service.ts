import 'server-only';
import { Prisma, type OrderStatus } from '@prisma/client';
import { prisma, type TxClient } from '@/lib/db/prisma';
import { Decimal, roundMoney, roundQty, toDecimal } from '@/lib/formatting/money';
import { AppError } from '@/lib/errors/app-error';
import { logger } from '@/lib/logging/logger';
import { nextDocumentNumber } from '@/lib/utilities/documents';
import { recordAudit } from '@/lib/utilities/audit';
import { notify, notifyRole } from '@/lib/utilities/notifications';
import type { ActiveSession } from '@/lib/auth/session';
import {
  dispatchReservedStock,
  releaseHeldOnDelivery,
  releaseReservation,
  reserveForOrderLine,
  withDeadlockRetry,
} from '@/modules/inventory/inventory-service';
import { postDeliveryRecognition } from '@/modules/accounting/postings';
import { getSetting } from '@/lib/settings/settings-service';
import { priceOrder } from './order-pricing';
import {
  assertReturnEligibleOrder,
  eligibleDeliveredQuantity,
  ensureLineStatusPortions,
  lineStatusForOrder,
  markQuantityDelivered,
  moveDeliveredQuantityToReturnProcessing,
  restoreExchangeReturnPortions,
  syncInheritedLineStatuses,
} from './line-status-service';
import {
  assertTransition,
  isDispatchable,
  nextOrderStatuses,
  type StatusDimension,
} from './status-machine';

/**
 * Order service.
 *
 * Lifecycle implemented by this module:
 *
 *   create (PENDING; legacy DRAFT remains supported)
 *      └─ confirm → reserve stock for every line
 *             ├─ all reserved          → CONFIRMED      (dispatchable)
 *             └─ any short            → ON_HOLD        (partial reservations retained)
 *   ON_HOLD ─(stock received / re-allocation job)→ CONFIRMED automatically
 *   CONFIRMED/PENDING_DISPATCH ─(courier submission)→ courier consignment created
 *   dispatch → reserved stock moves to courier custody, order DISPATCHED
 *   full/partial delivery → delivered quantities recognised, COD receivable raised
 *   cancel → reservations released, exchange return portions restored where applicable
 *
 * Every stock mutation happens inside the same transaction as the order change so the
 * order can never claim stock it did not actually reserve.
 */

/**
 * What the caller supplies per line: the variant, the quantity, and optionally a manual
 * unit price. Everything else (name, sku, base price, discount price) is read from the
 * catalogue server-side so a client can never inject a price.
 */
export interface CreateOrderLine {
  variantId: string;
  quantity: string | number;
  manualUnitPrice?: string | number | null;
}

export interface CreateOrderInput {
  storeId: string;
  orderType: 'ONLINE' | 'IN_STORE' | 'PREORDER' | 'EXCHANGE';
  status?: 'PENDING' | 'DRAFT';
  referenceOrderId?: string | null;
  salesChannelId?: string | null;
  customerId?: string | null;
  customerName: string;
  customerPhone: string;
  customerEmail?: string | null;
  shippingAddress?: string | null;
  shippingArea?: string | null;
  shippingCity?: string | null;
  shippingDistrict?: string | null;
  shippingPostcode?: string | null;
  lines: CreateOrderLine[];
  discount?: { type: 'FIXED' | 'PERCENTAGE'; value: string | number; reason?: string } | null;
  deliveryCharge?: string | number;
  internalNotes?: string | null;
  customerNotes?: string | null;
}

/** Validate variant availability and gather pricing data from the catalogue. */
async function loadVariantPricing(tx: TxClient, lines: Array<{ variantId: string; quantity: string | number }>) {
  const ids = Array.from(new Set(lines.map((l) => l.variantId)));
  const variants = await tx.productVariant.findMany({
    where: { id: { in: ids } },
    include: {
      product: { include: { images: { orderBy: [{ isPrimary: 'desc' }, { sortOrder: 'asc' }], take: 1 } } },
      attributes: { include: { attribute: true }, orderBy: { sortOrder: 'asc' } },
    },
  });
  const map = new Map(variants.map((v) => [v.id, v]));
  for (const line of lines) {
    if (!map.has(line.variantId)) throw AppError.validation('One or more selected products no longer exist.');
  }
  return map;
}

export async function createOrder(session: ActiveSession, input: CreateOrderInput, existingTx?: TxClient) {
  const execute = async (tx: TxClient) => {
        const mergedLines = new Map<string, CreateOrderLine>();
        for (const line of input.lines) {
          const existing = mergedLines.get(line.variantId);
          if (!existing) mergedLines.set(line.variantId, { ...line });
          else {
            if (existing.manualUnitPrice && line.manualUnitPrice && !toDecimal(existing.manualUnitPrice).equals(toDecimal(line.manualUnitPrice))) {
              throw AppError.validation('The same variant was added twice with different manual prices. Keep one line and edit its quantity.');
            }
            existing.quantity = roundQty(toDecimal(existing.quantity).plus(toDecimal(line.quantity))).toString();
            existing.manualUnitPrice = existing.manualUnitPrice ?? line.manualUnitPrice ?? null;
          }
        }
        input = { ...input, lines: Array.from(mergedLines.values()) };
        const variantMap = await loadVariantPricing(tx, input.lines);

        const pricingLines = input.lines.map((line) => {
          const variant = variantMap.get(line.variantId)!;
          const attributes = variant.attributes.map((a) => `${a.attribute.name}: ${a.value}`).join(', ');
          return {
            variantId: variant.id,
            productId: variant.productId,
            productName: variant.product.name,
            variantName: variant.name,
            sku: variant.sku,
            attributes: attributes || null,
            imageUrl: variant.product.images[0]
              ? (variant.product.images[0].externalUrl ??
                (variant.product.images[0].mediaFileId ? `/api/media/${variant.product.images[0].mediaFileId}` : null))
              : null,
            quantity: line.quantity,
            basePrice: String(variant.product.basePrice),
            baseDiscountPrice: variant.product.baseDiscountPrice ? String(variant.product.baseDiscountPrice) : null,
            priceOverride: variant.priceOverride ? String(variant.priceOverride) : null,
            discountPriceOverride: variant.discountPriceOverride ? String(variant.discountPriceOverride) : null,
            manualUnitPrice: line.manualUnitPrice === null || line.manualUnitPrice === undefined ? null : String(line.manualUnitPrice),
          };
        });

        const priced = priceOrder({
          lines: pricingLines,
          discount: input.discount ?? null,
          deliveryCharge: input.deliveryCharge ?? 0,
        });
        const initialStatus: OrderStatus = input.status ?? 'PENDING';

        const orderNumber = await nextDocumentNumber(tx, 'ORDER');

        const order = await tx.order.create({
          data: {
            orderNumber,
            storeId: input.storeId,
            customerId: input.customerId ?? null,
            orderType: input.orderType,
            referenceOrderId: input.referenceOrderId ?? null,
            salesChannelId: input.salesChannelId ?? null,
            status: initialStatus,
            expectedCod: input.orderType === 'ONLINE' || input.orderType === 'EXCHANGE' ? priced.grandTotal : 0,
            subtotal: priced.subtotal,
            discountTotal: roundMoney(priced.lineDiscountTotal.plus(priced.orderDiscountTotal)),
            deliveryCharge: priced.deliveryCharge,
            grandTotal: priced.grandTotal,
            customerName: input.customerName,
            customerPhone: input.customerPhone,
            customerEmail: input.customerEmail ?? null,
            shippingAddress: input.shippingAddress ?? null,
            shippingArea: input.shippingArea ?? null,
            shippingCity: input.shippingCity ?? null,
            shippingDistrict: input.shippingDistrict ?? null,
            shippingPostcode: input.shippingPostcode ?? null,
            internalNotes: input.internalNotes ?? null,
            customerNotes: input.customerNotes ?? null,
            createdById: session.user.id,
            items: {
              create: priced.lines.map((line) => ({
                variantId: line.variantId,
                productName: line.productName,
                variantName: line.variantName,
                sku: line.sku,
                attributesSnapshot: line.attributes,
                imageUrl: line.imageUrl,
                quantity: line.quantity,
                unitPrice: line.unitPrice,
                effectiveUnitPrice: line.effectiveUnitPrice,
                lineDiscountTotal: line.lineDiscountTotal,
                allocatedOrderDiscount: line.allocatedOrderDiscount,
                lineTotal: line.lineTotal,
                statusPortions: { create: { quantity: line.quantity, status: initialStatus, statusSource: 'INHERITED' } },
              })),
            },
            discounts: input.discount
              ? {
                  create: {
                    type: input.discount.type,
                    value: toDecimal(input.discount.value),
                    amount: priced.orderDiscountTotal,
                    reason: input.discount.reason ?? null,
                    appliedById: session.user.id,
                  },
                }
              : undefined,
            statusHistory: {
              create: {
                dimension: 'order',
                fromStatus: null,
                toStatus: initialStatus,
                actorId: session.user.id,
                reason: initialStatus === 'DRAFT' ? 'Order saved as draft' : 'Order created — pending confirmation',
              },
            },
          },
          include: { items: true },
        });

        // Keep the customer's lifetime counters in step (cheap, transactional).
        if (input.customerId) {
          await tx.customer.update({
            where: { id: input.customerId },
            data: { totalOrders: { increment: 1 } },
          });
        }

        await recordAudit(tx, session, {
          action: 'order.create',
          entityType: 'Order',
          entityId: order.id,
          storeId: order.storeId,
          summary: `Created order ${order.orderNumber} (${priced.lines.length} lines, total ${priced.grandTotal.toFixed(2)})`,
          metadata: { orderNumber: order.orderNumber, grandTotal: priced.grandTotal.toFixed(2) },
        });

        return { orderId: order.id, orderNumber: order.orderNumber, grandTotal: priced.grandTotal };
  };
  if (existingTx) return execute(existingTx);
  return withDeadlockRetry(async () => prisma.$transaction(execute, { timeout: 25000 }));
}

export interface CreateExchangeOrderInput extends CreateOrderInput {
  requestKey: string;
  originalOrderId: string;
  reason: string;
  returnedItems: Array<{ orderItemId: string; quantity: string | number }>;
}

/**
 * An exchange is a normal priced order linked to the original sale. The selected original
 * quantities enter Return Processing, but no original-price offset or immediate stock
 * movement is applied. Cancelling the exchange restores those exact portions.
 */
export async function createExchangeOrder(session: ActiveSession, input: CreateExchangeOrderInput) {
  if (!input.returnedItems.length) throw AppError.validation('Select at least one delivered quantity to exchange.');
  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM orders WHERE id = ${input.originalOrderId} FOR UPDATE`;
    const key = `exchange:${input.requestKey}`;
    const existing = await tx.idempotencyKey.findUnique({ where: { key } });
    if (existing?.responseRef) {
      const order = await tx.order.findUnique({ where: { id: existing.responseRef } });
      if (!order || order.referenceOrderId !== input.originalOrderId) throw AppError.conflict('This exchange request key was already used for another order.');
      return { orderId: order.id, orderNumber: order.orderNumber, returnId: null, duplicate: true };
    }

    const original = await tx.order.findUnique({
      where: { id: input.originalOrderId },
      include: { items: { include: { statusPortions: true } } },
    });
    if (!original) throw AppError.notFound('Original order not found.');
    assertReturnEligibleOrder(original.status);
    await ensureLineStatusPortions(tx, original.id, 'DELIVERED');

    const requested = new Map<string, Prisma.Decimal>();
    for (const line of input.returnedItems) {
      const qty = roundQty(toDecimal(line.quantity));
      if (qty.lessThanOrEqualTo(0)) throw AppError.validation('Exchange quantity must be greater than zero.');
      requested.set(line.orderItemId, (requested.get(line.orderItemId) ?? new Decimal(0)).plus(qty));
    }
    for (const [orderItemId, qty] of requested) {
      const item = original.items.find((line) => line.id === orderItemId);
      if (!item) throw AppError.validation('One of the selected items does not belong to the original order.');
      if (qty.greaterThan(eligibleDeliveredQuantity(item.statusPortions))) {
        throw AppError.validation(`Only ${eligibleDeliveredQuantity(item.statusPortions).toString()} delivered unit(s) of ${item.sku} are eligible for exchange.`);
      }
    }

    const returningSkus = Array.from(requested.keys()).map((id) => original.items.find((item) => item.id === id)!.sku);
    const returnNote = `Exchange for ${original.orderNumber}. Returning SKU(s): ${returningSkus.join(', ')}.`;
    const order = await createOrder(session, {
      ...input,
      orderType: 'EXCHANGE',
      referenceOrderId: original.id,
      customerNotes: [input.customerNotes, returnNote].filter((value) => !!value?.trim()).join('\n'),
    }, tx);

    const reference = await nextDocumentNumber(tx, 'RETURN');
    const returnRecord = await tx.return.create({
      data: {
        reference,
        requestKey: `exchange:${input.requestKey}`,
        exchangeOrderId: order.orderId,
        orderId: original.id,
        customerId: original.customerId,
        storeId: original.storeId,
        status: 'REQUESTED',
        reason: input.reason,
        notes: `Original quantities reserved in Return Processing for exchange order ${order.orderNumber}.`,
        refundableAmount: 0,
      },
    });
    for (const [orderItemId, qty] of requested) {
      const item = original.items.find((line) => line.id === orderItemId)!;
      const portions = await moveDeliveredQuantityToReturnProcessing(tx, {
        orderItemId,
        quantity: qty,
        status: 'RETURN_PROCESSING',
        source: 'MANUAL',
        actorId: session.user.id,
        reason: `Exchange order ${order.orderNumber} created`,
        reference: order.orderNumber,
        returnId: returnRecord.id,
      });
      for (const portion of portions) {
        await tx.returnItem.create({
          data: {
            returnId: returnRecord.id,
            orderItemId,
            variantId: item.variantId,
            quantity: portion.quantity,
            unitRefund: roundMoney(item.lineTotal.dividedBy(item.quantity.isZero() ? 1 : item.quantity)),
            refundAmount: 0,
            costBasisUnit: item.costBasisUnit,
            statusPortionId: portion.id,
          },
        });
      }
    }
    await tx.orderStatusHistory.create({
      data: {
        orderId: original.id,
        dimension: 'line_item',
        fromStatus: 'DELIVERED',
        toStatus: 'RETURN_PROCESSING',
        actorId: session.user.id,
        reason: `Selected quantities moved to Return Processing for exchange ${order.orderNumber}`,
      },
    });
    await tx.idempotencyKey.create({ data: { key, scope: 'exchange_order', responseRef: order.orderId } });
    await recordAudit(tx, session, {
      action: 'order.exchange_created',
      entityType: 'Order',
      entityId: order.orderId,
      storeId: input.storeId,
      summary: `Exchange order ${order.orderNumber} created from ${original.orderNumber}; original quantities are Return Processing`,
      metadata: { originalOrderId: original.id, returnId: returnRecord.id, returningSkus },
    });
    await notify(tx, {
      type: 'ACTION_REQUIRED',
      title: `Exchange ${order.orderNumber} created`,
      message: 'The new order uses normal pricing and fulfilment. Original quantities remain Return Processing until physically received.',
      link: `/orders/${order.orderId}`,
      orderId: order.orderId,
    });
    return { orderId: order.orderId, orderNumber: order.orderNumber, returnId: returnRecord.id };
  }, { timeout: 30000 });
}

export interface ConfirmationResult {
  orderId: string;
  orderNumber: string;
  status: OrderStatus;
  reserved: Array<{ variantId: string; reserved: string; outstanding: string }>;
  onHold: boolean;
}

/**
 * Confirm an order: reserve stock for every line.
 *
 * SRS rule: if ANY line cannot be fully reserved the whole order becomes ON_HOLD, but
 * everything that *could* be reserved is reserved and the outstanding quantities are
 * recorded so the allocation job can complete the order later (oldest first).
 */
export async function confirmOrder(session: ActiveSession, orderId: string): Promise<ConfirmationResult> {
  return withDeadlockRetry(async () =>
    prisma.$transaction(
      async (tx) => {
        const order = await tx.order.findUnique({
          where: { id: orderId },
          include: { items: true },
        });
        if (!order) throw AppError.notFound('Order not found.');
        if (!['PENDING', 'DRAFT', 'ON_HOLD'].includes(order.status)) {
          throw AppError.invalidTransition(
            `Only pending, draft or on-hold orders can be confirmed (current status: ${order.status.replaceAll('_', ' ').toLowerCase()}).`,
          );
        }

        // "Allow selling without stock" decides whether a shortfall puts the order on hold
        // or is accepted deliberately. When it is on, the order proceeds unreserved: the stock
        // ledger is never allowed to go negative, so dispatch is the point that later refuses
        // the goods until real stock exists (see the short-line guard in dispatchOrder).
        const allowBackorder = await getSetting<boolean>('selling.allow_negative_stock');

        const results: ConfirmationResult['reserved'] = [];
        let anyOutstanding = false;
        let backorderedUnits = new Decimal(0);

        for (const item of order.items) {
          const outstandingAlready = roundQty(item.quantity.minus(item.reservedQuantity));
          if (outstandingAlready.lessThanOrEqualTo(0)) {
            results.push({ variantId: item.variantId, reserved: item.reservedQuantity.toFixed(3), outstanding: '0' });
            continue;
          }
          const reservation = await reserveForOrderLine(tx, {
            storeId: order.storeId,
            variantId: item.variantId,
            orderId: order.id,
            orderItemId: item.id,
            requested: outstandingAlready,
          });
          // reserveForOrderLine sets reservedQuantity on the item; accumulate for
          // previously reserved quantities when re-confirming an on-hold order.
          if (item.reservedQuantity.greaterThan(0)) {
            await tx.orderItem.update({
              where: { id: item.id },
              data: { reservedQuantity: roundQty(item.reservedQuantity.plus(reservation.reserved)) },
            });
          }
          if (reservation.outstanding.greaterThan(0)) {
            anyOutstanding = true;
            backorderedUnits = backorderedUnits.plus(reservation.outstanding);
          }
          results.push({
            variantId: item.variantId,
            reserved: reservation.reserved.toFixed(3),
            outstanding: reservation.outstanding.toFixed(3),
          });
        }

        const acceptingBackorder = anyOutstanding && allowBackorder;
        // A backordered confirmation must not claim to be fully RESERVED. Only stock that was
        // really set aside is reserved; the remainder is tracked on the order as a backorder.
        const fullyReserved = !anyOutstanding || allowBackorder;
        const inventoryStatus = fullyReserved
          ? 'RESERVED'
          : results.some((r) => Number(r.reserved) > 0)
            ? 'PARTIALLY_RESERVED'
            : 'NOT_ALLOCATED';
        if (acceptingBackorder) {
          // Record the deliberate shortfall on the order itself so it is visible to fulfilment.
          await tx.order.update({
            where: { id: order.id },
            data: {
              internalNotes: [
                order.internalNotes,
                `Backorder accepted at confirmation: ${backorderedUnits.toFixed(3)} unit(s) had no stock (settings allow selling without stock).`,
              ]
                .filter(Boolean)
                .join('\n'),
            },
          });
        }

        const newStatus: OrderStatus = anyOutstanding && !allowBackorder ? 'ON_HOLD' : 'CONFIRMED';

        assertTransition('order', order.status, newStatus);
        assertTransition('inventory', order.inventoryStatus, inventoryStatus, {
          override: order.inventoryStatus === 'NOT_ALLOCATED' && inventoryStatus === 'NOT_ALLOCATED',
          reason: 'no stock reserved',
        });

        await tx.order.update({
          where: { id: order.id },
          data: {
            status: newStatus,
            inventoryStatus,
            // Confirmed means "accepted by the shop". For an on-hold order nothing was accepted;
            // for an explicitly backordered one it was accepted with a known shortfall.
            confirmedAt: newStatus === 'CONFIRMED' ? new Date() : null,
            paymentStatus: order.paymentStatus === 'UNPAID' && order.orderType === 'ONLINE' ? 'COD_PENDING' : order.paymentStatus,
          },
        });

        await tx.orderStatusHistory.createMany({
          data: [
            {
              orderId: order.id,
              dimension: 'order',
              fromStatus: order.status,
              toStatus: newStatus,
              actorId: session.user.id,
              reason: anyOutstanding
                ? allowBackorder
                  ? `Confirmed with backorder — ${backorderedUnits.toFixed(3)} unit(s) had no stock`
                  : 'Insufficient stock — order placed on hold'
                : 'Order confirmed',
            },
            {
              orderId: order.id,
              dimension: 'inventory',
              fromStatus: order.inventoryStatus,
              toStatus: inventoryStatus,
              actorId: session.user.id,
              reason: anyOutstanding ? 'Partial reservation' : 'Stock reserved',
            },
          ],
        });

        await syncInheritedLineStatuses(tx, {
          orderId: order.id,
          status: lineStatusForOrder(newStatus),
          actorId: session.user.id,
          reason: anyOutstanding ? 'Order placed on hold' : 'Order confirmed',
        });

        await recordAudit(tx, session, {
          action: anyOutstanding ? 'order.confirm.on_hold' : 'order.confirm',
          entityType: 'Order',
          entityId: order.id,
          storeId: order.storeId,
          summary: anyOutstanding
            ? `Order ${order.orderNumber} confirmed with insufficient stock — on hold`
            : `Order ${order.orderNumber} confirmed and stock reserved`,
          metadata: { results },
        });

        if (anyOutstanding) {
          await notifyRole(tx, 'MANAGER', {
            type: 'ACTION_REQUIRED',
            title: `Order ${order.orderNumber} is on hold`,
            message: 'Stock was not fully available. Receive or transfer stock to release the order.',
            link: `/orders/${order.id}`,
            orderId: order.id,
          });
        }

        logger.info('order.confirmed', {
          orderId: order.id,
          orderNumber: order.orderNumber,
          onHold: anyOutstanding && !allowBackorder,
          backorderedUnits: backorderedUnits.toFixed(3),
        });

        return {
          orderId: order.id,
          orderNumber: order.orderNumber,
          status: newStatus,
          reserved: results,
          onHold: anyOutstanding && !allowBackorder,
          backorderedUnits: backorderedUnits.toFixed(3),
        };
      },
      { timeout: 30000 },
    ),
  );
}

/**
 * Orders waiting for stock.
 *
 * Two shapes of waiting exist and both must be served, in one queue:
 *  - `ON_HOLD` — the shop refused to accept the shortfall at confirmation.
 *  - `CONFIRMED` with unreserved units — a backorder accepted under
 *    `selling.allow_negative_stock`. Without this arm a backordered order would stay
 *    permanently unallocated and could never be dispatched.
 *
 * Ordering is deterministic: createdAt ASC, then id ASC — a refresh of the job produces the
 * same sequence every time.
 */
export async function allocateHeldOrders(params: { storeId?: string; variantId?: string; limit?: number } = {}) {
  const scope = {
    ...(params.storeId ? { storeId: params.storeId } : {}),
    ...(params.variantId ? { items: { some: { variantId: params.variantId } } } : {}),
  };

  const [onHold, backordered] = await Promise.all([
    prisma.order.findMany({
      where: { status: 'ON_HOLD', ...scope },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      take: params.limit ?? 50,
      include: { items: true },
    }),
    prisma.order.findMany({
      where: {
        status: 'CONFIRMED',
        inventoryStatus: { in: ['PARTIALLY_RESERVED', 'NOT_ALLOCATED'] },
        ...scope,
      },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      take: params.limit ?? 50,
      include: { items: true },
    }),
  ]);

  // Merge so allocation follows true age, not two separate queues.
  const heldOrders = [...onHold, ...backordered]
    .sort((a, b) => (a.createdAt.getTime() - b.createdAt.getTime()) || (a.id < b.id ? -1 : 1))
    .slice(0, params.limit ?? 50);

  const results: Array<{ orderId: string; orderNumber: string; status: OrderStatus; remaining: number }> = [];

  for (const order of heldOrders) {
    let anyOutstanding = false;
    await withDeadlockRetry(async () =>
      prisma.$transaction(async (tx) => {
        for (const item of order.items) {
          const outstanding = roundQty(item.quantity.minus(item.reservedQuantity));
          if (outstanding.lessThanOrEqualTo(0)) continue;
          const reservation = await reserveForOrderLine(tx, {
            storeId: order.storeId,
            variantId: item.variantId,
            orderId: order.id,
            orderItemId: item.id,
            requested: outstanding,
          });
          if (item.reservedQuantity.greaterThan(0) && reservation.reserved.greaterThan(0)) {
            await tx.orderItem.update({
              where: { id: item.id },
              data: { reservedQuantity: roundQty(item.reservedQuantity.plus(reservation.reserved)) },
            });
          }
          if (reservation.outstanding.greaterThan(0)) anyOutstanding = true;
        }

        if (!anyOutstanding) {
          // A backordered order was already CONFIRMED; only its stock position changes.
          await tx.order.update({
            where: { id: order.id },
            data: { status: 'CONFIRMED', inventoryStatus: 'RESERVED', confirmedAt: order.confirmedAt ?? new Date() },
          });
          await tx.orderStatusHistory.create({
            data: {
              orderId: order.id,
              dimension: 'order',
              fromStatus: order.status,
              toStatus: 'CONFIRMED',
              reason:
                order.status === 'ON_HOLD'
                  ? 'Stock became available — allocated from the on-hold queue'
                  : 'Backordered units were allocated once stock arrived',
            },
          });
          await syncInheritedLineStatuses(tx, {
            orderId: order.id,
            status: 'CONFIRMED',
            reason: 'Stock allocation completed',
          });
          await notify(tx, {
            type: 'SUCCESS',
            title: order.status === 'ON_HOLD' ? `Order ${order.orderNumber} released from hold` : `Order ${order.orderNumber} is fully allocated`,
            message: 'Sufficient stock is now available. The order can be dispatched.',
            link: `/orders/${order.id}`,
            orderId: order.id,
          });
        }
      }),
    );
    results.push({
      orderId: order.id,
      orderNumber: order.orderNumber,
      // A backorder that is still short stays CONFIRMED — it never became ON_HOLD.
      status: anyOutstanding ? order.status : 'CONFIRMED',
      remaining: order.items.length,
    });
  }
  return results;
}

/** Mark an order as dispatched and move reserved stock into courier custody. */
export async function dispatchOrder(session: ActiveSession, orderId: string, consignmentId: string, existingTx?: TxClient) {
  const execute = async (tx: TxClient) => {
      const order = await tx.order.findUnique({
        where: { id: orderId },
        include: { items: true, reservations: true },
      });
      if (!order) throw AppError.notFound('Order not found.');
      if (order.status === 'ON_HOLD') throw AppError.invalidTransition('On-hold orders cannot be dispatched.');
      if (order.inventoryStatus !== 'RESERVED' && order.inventoryStatus !== 'PARTIALLY_RESERVED') {
        throw AppError.invalidTransition('No reserved stock is available to dispatch for this order.');
      }

      let totalCost = new Decimal(0);
      for (const item of order.items) {
        const reservations = order.reservations.filter((r) => r.variantId === item.variantId && r.status === 'ACTIVE');
        for (const reservation of reservations) {
          const result = await dispatchReservedStock(tx, { reservationId: reservation.id, consignmentId, performedById: session.user.id });
          totalCost = totalCost.plus(result.costBasis);
          const unitCost = result.unitCost;
          await tx.orderItem.update({
            where: { id: item.id },
            data: { costBasisUnit: unitCost, cogsAmount: roundMoney(item.cogsAmount.plus(result.costBasis)) },
          });
        }
      }

      // Every ordered unit must have left the shelf. A backordered line is caught here, before
      // any courier handover, rather than shipping units the ledger never costed.
      const shortLines = order.items.filter((item) => item.reservedQuantity.lessThan(item.quantity));
      if (shortLines.length > 0) {
        const detail = shortLines
          .map((item) => `${item.sku}: ${item.quantity.minus(item.reservedQuantity).toFixed(3)} of ${item.quantity.toFixed(3)} unreserved`)
          .join('; ');
        throw AppError.insufficientStock(
          `Order ${order.orderNumber} cannot be dispatched — stock is missing for ${detail}. Receive stock and allocate it first.`,
        );
      }

      assertTransition('order', order.status, 'DISPATCHED');
      await tx.order.update({
        where: { id: order.id },
        data: {
          status: 'DISPATCHED',
          inventoryStatus: 'DISPATCHED',
          dispatchedAt: new Date(),
          courierStatus: 'SUBMITTED',
        },
      });
      await tx.orderStatusHistory.createMany({
        data: [
          { orderId: order.id, dimension: 'order', fromStatus: order.status, toStatus: 'DISPATCHED', actorId: session.user.id, reason: 'Dispatched to courier' },
          { orderId: order.id, dimension: 'inventory', fromStatus: order.inventoryStatus, toStatus: 'DISPATCHED', actorId: session.user.id, reason: 'Stock moved to courier custody' },
        ],
      });
      await syncInheritedLineStatuses(tx, {
        orderId: order.id,
        status: 'DISPATCHED',
        actorId: session.user.id,
        reason: 'Dispatched to courier',
      });
      await recordAudit(tx, session, {
        action: 'order.dispatch',
        entityType: 'Order',
        entityId: order.id,
        storeId: order.storeId,
        summary: `Order ${order.orderNumber} dispatched (cost ${totalCost.toFixed(2)})`,
      });
      return { orderId: order.id, costBasis: totalCost };
  };
  if (existingTx) return execute(existingTx);
  return withDeadlockRetry(async () => prisma.$transaction(execute));
}

/**
 * Confirm delivery. This is the single point where sales, delivery income and COGS are
 * recognised, and where COD becomes a receivable from the courier.
 */
export async function markDelivered(
  session: ActiveSession | null,
  orderId: string,
  options: { deliveredAt?: Date; reason?: string; actorId?: string | null } = {},
) {
  return withDeadlockRetry(async () =>
    prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM orders WHERE id = ${orderId} FOR UPDATE`;
      const order = await tx.order.findUnique({
        where: { id: orderId },
        include: { items: true, consignment: true },
      });
      if (!order) throw AppError.notFound('Order not found.');
      if (order.status === 'DELIVERED') return { orderId: order.id, alreadyDelivered: true };
      if (order.status === 'CANCELLED' || order.status === 'RETURNED') {
        throw AppError.invalidTransition('Cancelled or returned orders cannot be marked delivered.');
      }

      const deliveredAt = options.deliveredAt ?? new Date();
      const isCod = order.consignment
        ? toDecimal(order.consignment.codAmount ?? 0).greaterThan(0)
        : order.orderType === 'ONLINE' || order.orderType === 'EXCHANGE';
      const newlyDelivered = order.items.map((item) => ({ item, quantity: roundQty(item.quantity.minus(item.deliveredQuantity)) }));
      const previouslyDeliveredUnits = order.items.reduce((total, item) => total.plus(item.deliveredQuantity), new Decimal(0));
      const orderedUnits = order.items.reduce((total, item) => total.plus(item.quantity), new Decimal(0));
      // The final handover true-ups any rounding left by earlier partial deliveries so the
      // lifetime recognised sales, COGS and delivery income equal the original order exactly.
      const targetSales = roundMoney(order.items.reduce((total, item) => total.plus(item.lineTotal), new Decimal(0)));
      const targetCogs = roundMoney(order.items.reduce((total, item) => total.plus(item.cogsAmount), new Decimal(0)));
      const recognisedSales = roundMoney(Decimal.max(targetSales.minus(order.recognisedSales), new Decimal(0)));
      const cogs = roundMoney(Decimal.max(targetCogs.minus(order.cogsTotal), new Decimal(0)));
      const previouslyRecognisedDelivery = roundMoney(order.deliveryCharge.times(previouslyDeliveredUnits).dividedBy(orderedUnits.isZero() ? 1 : orderedUnits));
      const deliveryIncome = roundMoney(Decimal.max(order.deliveryCharge.minus(previouslyRecognisedDelivery), new Decimal(0)));

      for (const line of newlyDelivered) {
        await tx.orderItem.update({ where: { id: line.item.id }, data: { deliveredQuantity: line.item.quantity } });
        if (order.consignment && line.quantity.greaterThan(0)) {
          await releaseHeldOnDelivery(tx, {
            consignmentId: order.consignment.id,
            variantId: line.item.variantId,
            quantity: line.quantity,
            performedById: options.actorId ?? session?.user.id ?? undefined,
          });
        }
      }

      const previousDeliveryCount = await tx.journalEntry.count({ where: { orderId: order.id, source: 'ORDER_DELIVERY' } });
      const sourceId = previousDeliveryCount > 0 ? `DELIVERY:${order.id}:${previousDeliveryCount + 1}` : order.id;
      await tx.order.update({
        where: { id: order.id },
        data: {
          status: 'DELIVERED',
          courierStatus: 'DELIVERED',
          inventoryStatus: 'DELIVERED',
          deliveredAt: order.deliveredAt ?? deliveredAt,
          cogsTotal: { increment: cogs },
          recognisedSales: { increment: recognisedSales },
          paymentStatus: isCod
            ? ['REFUND_PENDING', 'PARTIALLY_REFUNDED', 'REFUNDED', 'COD_COLLECTED_UNSETTLED', 'COD_SETTLED'].includes(order.paymentStatus)
              ? order.paymentStatus
              : 'COD_PENDING'
            : order.paymentStatus === 'UNPAID' ? 'PAID' : order.paymentStatus,
          paidTotal: isCod ? order.paidTotal : order.grandTotal,
        },
      });
      await tx.orderStatusHistory.create({
        data: {
          orderId: order.id,
          dimension: 'order',
          fromStatus: order.status,
          toStatus: 'DELIVERED',
          actorId: options.actorId ?? session?.user.id ?? null,
          reason: options.reason ?? 'Delivery confirmed',
        },
      });
      await syncInheritedLineStatuses(tx, {
        orderId: order.id,
        status: 'DELIVERED',
        actorId: options.actorId ?? session?.user.id ?? null,
        reason: options.reason ?? 'Delivery confirmed',
      });
      await postDeliveryRecognition(tx, {
        orderId: order.id,
        orderNumber: order.orderNumber,
        orderType: order.orderType,
        storeId: order.storeId,
        entryDate: deliveredAt,
        salesAmount: recognisedSales,
        deliveryIncome,
        cogsAmount: cogs,
        isCod,
        sourceId,
        postedById: options.actorId ?? session?.user.id ?? null,
      });
      if (session) {
        await recordAudit(tx, session, {
          action: 'order.delivered',
          entityType: 'Order',
          entityId: order.id,
          storeId: order.storeId,
          summary: `Order ${order.orderNumber} delivery completed — sales ${recognisedSales.toFixed(2)}, COGS ${cogs.toFixed(2)}`,
          metadata: { isCod, recognisedSales: recognisedSales.toFixed(2), cogs: cogs.toFixed(2), sourceId },
        });
      }
      logger.info('order.delivered', { orderId: order.id, recognisedSales: recognisedSales.toFixed(2), cogs: cogs.toFixed(2) });
      return { orderId: order.id, alreadyDelivered: false, recognisedSales, cogs };
    }),
  );
}

/** Record a partial handover while leaving the undispatched remainder in courier custody. */
export async function markOrderPartiallyDelivered(
  session: ActiveSession,
  orderId: string,
  deliveries: Array<{ orderItemId: string; quantity: string | number }>,
  options: { deliveredAt?: Date; reason?: string } = {},
) {
  if (!deliveries.length) throw AppError.validation('Enter at least one delivered quantity.');
  return withDeadlockRetry(async () => prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM orders WHERE id = ${orderId} FOR UPDATE`;
    const order = await tx.order.findUnique({ where: { id: orderId }, include: { items: true, consignment: true } });
    if (!order) throw AppError.notFound('Order not found.');
    if (!['DISPATCHED', 'PARTIALLY_DELIVERED'].includes(order.status)) throw AppError.invalidTransition('Only dispatched or partially delivered orders can record a partial delivery.');
    const requested = new Map<string, Prisma.Decimal>();
    for (const line of deliveries) {
      const quantity = roundQty(toDecimal(line.quantity));
      if (quantity.lessThanOrEqualTo(0)) throw AppError.validation('Delivered quantity must be greater than zero.');
      requested.set(line.orderItemId, (requested.get(line.orderItemId) ?? new Decimal(0)).plus(quantity));
    }
    const lines = Array.from(requested.entries()).map(([orderItemId, quantity]) => {
      const item = order.items.find((line) => line.id === orderItemId);
      if (!item) throw AppError.validation('One of the selected items does not belong to this order.');
      const outstanding = roundQty(item.quantity.minus(item.deliveredQuantity));
      if (quantity.greaterThan(outstanding)) throw AppError.validation(`Delivered quantity for ${item.sku} exceeds its outstanding ${outstanding.toString()}.`);
      return { item, quantity };
    });
    const deliveredAt = options.deliveredAt ?? new Date();
    const deliveredUnits = lines.reduce((total, line) => total.plus(line.quantity), new Decimal(0));
    const totalOutstandingUnits = order.items.reduce((total, item) => total.plus(roundQty(item.quantity.minus(item.deliveredQuantity))), new Decimal(0));
    if (deliveredUnits.equals(totalOutstandingUnits)) {
      throw AppError.validation('Use Mark delivered when all remaining quantities are being handed over.');
    }
    const orderedUnits = order.items.reduce((total, item) => total.plus(item.quantity), new Decimal(0));
    const sales = roundMoney(lines.reduce((total, line) => total.plus(line.item.lineTotal.times(line.quantity).dividedBy(line.item.quantity.isZero() ? 1 : line.item.quantity)), new Decimal(0)));
    const cogs = roundMoney(lines.reduce((total, line) => total.plus(line.item.costBasisUnit.times(line.quantity)), new Decimal(0)));
    const deliveryIncome = roundMoney(order.deliveryCharge.times(deliveredUnits).dividedBy(orderedUnits.isZero() ? 1 : orderedUnits));
    for (const line of lines) {
      await tx.orderItem.update({ where: { id: line.item.id }, data: { deliveredQuantity: { increment: line.quantity } } });
      await markQuantityDelivered(tx, { orderItemId: line.item.id, quantity: line.quantity, actorId: session.user.id, reason: options.reason ?? 'Partial delivery confirmed', reference: order.orderNumber });
      if (order.consignment) await releaseHeldOnDelivery(tx, { consignmentId: order.consignment.id, variantId: line.item.variantId, quantity: line.quantity, performedById: session.user.id });
    }
    const deliveryCount = await tx.journalEntry.count({ where: { orderId: order.id, source: 'ORDER_DELIVERY' } });
    const isCod = order.consignment ? toDecimal(order.consignment.codAmount ?? 0).greaterThan(0) : order.orderType === 'ONLINE' || order.orderType === 'EXCHANGE';
    await tx.order.update({
      where: { id: order.id },
      data: {
        status: 'PARTIALLY_DELIVERED',
        courierStatus: 'PARTIAL_DELIVERED',
        inventoryStatus: 'DISPATCHED',
        deliveredAt: order.deliveredAt ?? deliveredAt,
        cogsTotal: { increment: cogs },
        recognisedSales: { increment: sales },
        paymentStatus: isCod
          ? ['REFUND_PENDING', 'PARTIALLY_REFUNDED', 'REFUNDED', 'COD_COLLECTED_UNSETTLED', 'COD_SETTLED'].includes(order.paymentStatus)
            ? order.paymentStatus
            : 'COD_PENDING'
          : order.paymentStatus,
      },
    });
    await tx.orderStatusHistory.create({ data: { orderId, dimension: 'order', fromStatus: order.status, toStatus: 'PARTIALLY_DELIVERED', actorId: session.user.id, reason: options.reason ?? 'Partial delivery confirmed' } });
    await postDeliveryRecognition(tx, {
      orderId, orderNumber: order.orderNumber, orderType: order.orderType, storeId: order.storeId,
      entryDate: deliveredAt, salesAmount: sales, deliveryIncome, cogsAmount: cogs, isCod,
      sourceId: `DELIVERY:${order.id}:${deliveryCount + 1}`, postedById: session.user.id,
    });
    await recordAudit(tx, session, {
      action: 'order.partially_delivered', entityType: 'Order', entityId: order.id, storeId: order.storeId,
      summary: `Order ${order.orderNumber} partially delivered — ${deliveredUnits.toString()} unit(s), sales ${sales.toFixed(2)}, COGS ${cogs.toFixed(2)}`,
      metadata: { deliveredUnits: deliveredUnits.toString(), sales: sales.toFixed(2), cogs: cogs.toFixed(2) },
    });
    return { orderId, deliveredUnits, recognisedSales: sales, cogs };
  }, { timeout: 30000 }));
}

/** Cancel an order, releasing reservations and restoring stock already dispatched. */
export async function cancelOrder(
  session: ActiveSession,
  orderId: string,
  reason: string,
  options: { override?: boolean } = {},
) {
  return withDeadlockRetry(async () =>
    prisma.$transaction(async (tx) => {
      const order = await tx.order.findUnique({
        where: { id: orderId },
        include: { items: true, reservations: true, consignment: true, exchangeReturn: { include: { items: true } } },
      });
      if (!order) throw AppError.notFound('Order not found.');
      if (order.status === 'CANCELLED') return { orderId: order.id, alreadyCancelled: true };
      if (order.status === 'DELIVERED') {
        throw AppError.invalidTransition('A delivered order cannot be cancelled — record a return instead.');
      }
      assertTransition('order', order.status, 'CANCELLED', { override: options.override, reason });

      let released = 0;
      for (const reservation of order.reservations) {
        if (reservation.status === 'ACTIVE') {
          await releaseReservation(tx, reservation.id, { reason: `Order cancelled: ${reason}`, type: 'SALE_CANCELLED' });
          released++;
        } else if (reservation.status === 'CONSUMED' && order.consignment) {
          // Already dispatched: bring the goods back from courier custody.
          await tx.courierHeldStock.updateMany({
            where: { consignmentId: order.consignment.id, variantId: reservation.variantId, releasedAt: null },
            data: { releasedAt: new Date() },
          });
        }
      }

      let restoredExchangeQuantity = 0;
      if (order.exchangeReturn) {
        restoredExchangeQuantity = await restoreExchangeReturnPortions(tx, {
          returnId: order.exchangeReturn.id,
          actorId: session.user.id,
          reason: `Exchange order ${order.orderNumber} cancelled: ${reason}`,
          reference: order.orderNumber,
        });
        const hasReceivedExchangeItems = order.exchangeReturn.items.some((item) => item.physicallyReceivedQuantity.greaterThan(0));
        await tx.return.update({
          where: { id: order.exchangeReturn.id },
          data: {
            status: hasReceivedExchangeItems ? order.exchangeReturn.status : 'CANCELLED',
            notes: [order.exchangeReturn.notes, `Cancelled with exchange order ${order.orderNumber}; ${restoredExchangeQuantity} unresolved portion(s) restored.`].filter(Boolean).join('\n'),
          },
        });
      }

      await tx.order.update({
        where: { id: order.id },
        data: {
          status: 'CANCELLED',
          inventoryStatus: 'RELEASED',
          cancelledAt: new Date(),
          cancellationReason: reason,
        },
      });
      await tx.orderStatusHistory.createMany({
        data: [
          { orderId: order.id, dimension: 'order', fromStatus: order.status, toStatus: 'CANCELLED', actorId: session.user.id, reason, isOverride: !!options.override },
          { orderId: order.id, dimension: 'inventory', fromStatus: order.inventoryStatus, toStatus: 'RELEASED', actorId: session.user.id, reason: 'Reservations released' },
        ],
      });
      await syncInheritedLineStatuses(tx, {
        orderId: order.id,
        status: 'CANCELLED',
        actorId: session.user.id,
        reason,
      });
      await recordAudit(tx, session, {
        action: 'order.cancel',
        entityType: 'Order',
        entityId: order.id,
        storeId: order.storeId,
        summary: `Order ${order.orderNumber} cancelled: ${reason}`,
        metadata: { releasedReservations: released, override: !!options.override, restoredExchangePortions: restoredExchangeQuantity },
      });
      return { orderId: order.id, alreadyCancelled: false, released };
    }),
  );
}

/**
 * Advance a status dimension. Normal transitions are validated; overrides are audited
 * and require a reason. Courier-driven inventory/accounting effects are NOT triggered
 * automatically from a manual override — the business workflow (dispatch/delivery/
 * return) must be run explicitly, which is the safety property required by the SRS.
 */
export async function updateOrderStatus(
  session: ActiveSession,
  input: {
    orderId: string;
    dimension: StatusDimension;
    toStatus: string;
    reason?: string;
    override?: boolean;
  },
) {
  const order = await prisma.order.findUnique({ where: { id: input.orderId } });
  if (!order) throw AppError.notFound('Order not found.');

  const from =
    input.dimension === 'order'
      ? order.status
      : input.dimension === 'courier'
        ? order.courierStatus
        : input.dimension === 'payment'
          ? order.paymentStatus
          : order.inventoryStatus;

  assertTransition(input.dimension, from, input.toStatus, { override: input.override, reason: input.reason });

  const data: Prisma.OrderUpdateInput = {};
  if (input.dimension === 'order') data.status = input.toStatus as OrderStatus;
  else if (input.dimension === 'courier') data.courierStatus = input.toStatus as never;
  else if (input.dimension === 'payment') data.paymentStatus = input.toStatus as never;
  else data.inventoryStatus = input.toStatus as never;

  return prisma.$transaction(async (tx) => {
    await tx.order.update({ where: { id: order.id }, data });
    if (input.dimension === 'order') {
      await syncInheritedLineStatuses(tx, {
        orderId: order.id,
        status: lineStatusForOrder(input.toStatus as OrderStatus),
        actorId: session.user.id,
        reason: input.reason ?? 'Order status changed',
      });
    }
    await tx.orderStatusHistory.create({
      data: {
        orderId: order.id,
        dimension: input.dimension,
        fromStatus: from,
        toStatus: input.toStatus,
        reason: input.reason ?? null,
        isOverride: !!input.override,
        actorId: session.user.id,
      },
    });
    if (input.override) {
      await tx.order.update({ where: { id: order.id }, data: { overrideReason: input.reason ?? null } });
    }
    await recordAudit(tx, session, {
      action: input.override ? 'order.status_override' : 'order.status_change',
      entityType: 'Order',
      entityId: order.id,
      storeId: order.storeId,
      summary: `${input.dimension} status ${from} → ${input.toStatus}${input.override ? ' (override)' : ''}`,
      changes: { [input.dimension]: { from, to: input.toStatus } },
      metadata: { reason: input.reason ?? null, override: !!input.override },
    });
    return { ok: true, from, to: input.toStatus };
  });
}

/** Available status options for the UI. */
export function statusOptions(dimension: StatusDimension, current: string) {
  return nextOrderStatusesForDimension(dimension, current);
}

function nextOrderStatusesForDimension(dimension: StatusDimension, current: string): string[] {
  const tables: Record<StatusDimension, Record<string, string[]>> = {
    order: {
      DRAFT: ['ON_HOLD', 'CONFIRMED', 'CANCELLED'],
      ON_HOLD: ['CONFIRMED', 'CANCELLED'],
      CONFIRMED: ['PENDING_DISPATCH', 'DISPATCHED', 'CANCELLED'],
      PENDING_DISPATCH: ['DISPATCHED', 'CANCELLED'],
      DISPATCHED: ['DELIVERED', 'PARTIALLY_DELIVERED', 'RETURN_REQUESTED', 'RETURNED', 'CANCELLED'],
      DELIVERED: ['RETURN_REQUESTED', 'RETURNED'],
      PARTIALLY_DELIVERED: ['DELIVERED', 'RETURN_REQUESTED', 'RETURNED'],
      RETURN_REQUESTED: ['RETURNED', 'DELIVERED'],
      RETURNED: [],
      CANCELLED: [],
    },
    courier: {},
    payment: {},
    inventory: {},
  };
  if (dimension === 'order') return tables.order[current] ?? [];
  return nextOrderStatuses(current as OrderStatus);
}

/** Statuses that block courier submission. */
export function assertCanSubmit(order: { status: OrderStatus; inventoryStatus: string; courierStatus: string }) {
  if (order.status === 'ON_HOLD') {
    throw AppError.invalidTransition('This order is on hold because stock is unavailable. It cannot be sent to the courier yet.');
  }
  if (!isDispatchable(order as never)) {
    throw AppError.invalidTransition(
      `This order cannot be submitted to the courier (order: ${order.status}, inventory: ${order.inventoryStatus}, courier: ${order.courierStatus}).`,
    );
  }
}
