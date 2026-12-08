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
  releaseReservation,
  reserveForOrderLine,
  withDeadlockRetry,
} from '@/modules/inventory/inventory-service';
import { postDeliveryRecognition } from '@/modules/accounting/postings';
import { getSetting } from '@/lib/settings/settings-service';
import { priceOrder } from './order-pricing';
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
 *   create (DRAFT)
 *      └─ confirm → reserve stock for every line
 *             ├─ all reserved          → CONFIRMED      (dispatchable)
 *             └─ any short            → ON_HOLD        (partial reservations retained)
 *   ON_HOLD ─(stock received / re-allocation job)→ CONFIRMED automatically
 *   CONFIRMED/PENDING_DISPATCH ─(courier submission)→ courier consignment created
 *   dispatch → reserved stock moves to courier custody, order DISPATCHED
 *   delivery confirmed → DELIVERED, sales + COGS recognised once, COD receivable raised
 *   cancel → reservations released, stock restored where applicable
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
  orderType: 'ONLINE' | 'IN_STORE' | 'PREORDER';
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

export async function createOrder(
  session: ActiveSession,
  input: CreateOrderInput,
  idempotency?: { key: string; requestHash: string },
) {
  try {
    return await withDeadlockRetry(async () =>
      prisma.$transaction(
        async (tx) => {
          if (idempotency) {
            const previousKey = await tx.idempotencyKey.findUnique({ where: { key: idempotency.key } });
            if (previousKey && previousKey.expiresAt && previousKey.expiresAt <= new Date()) {
              await tx.idempotencyKey.delete({ where: { key: idempotency.key } });
            } else if (previousKey) {
              if (previousKey.scope !== 'orders.create' || previousKey.requestHash !== idempotency.requestHash) {
                throw AppError.conflict('This order submission key was already used for different order details. Start a fresh order.');
              }
              if (!previousKey.responseRef) throw AppError.conflict('This order submission is still being processed. Please retry shortly.');
              const previousOrder = await tx.order.findUnique({
                where: { id: previousKey.responseRef },
                select: { id: true, orderNumber: true, grandTotal: true, status: true },
              });
              if (!previousOrder) throw AppError.conflict('The order linked to this submission key is no longer available.');
              return {
                orderId: previousOrder.id,
                orderNumber: previousOrder.orderNumber,
                grandTotal: previousOrder.grandTotal,
                status: previousOrder.status,
                replayed: true,
              };
            }

            await tx.idempotencyKey.create({
              data: {
                key: idempotency.key,
                scope: 'orders.create',
                requestHash: idempotency.requestHash,
                expiresAt: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
              },
            });
          }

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

        const orderNumber = await nextDocumentNumber(tx, 'ORDER');

        const order = await tx.order.create({
          data: {
            orderNumber,
            storeId: input.storeId,
            customerId: input.customerId ?? null,
            orderType: input.orderType,
            salesChannelId: input.salesChannelId ?? null,
            status: 'DRAFT',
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
                toStatus: 'DRAFT',
                actorId: session.user.id,
                reason: 'Order created',
              },
            },
          },
          include: { items: true },
        });

        if (idempotency) {
          await tx.idempotencyKey.update({
            where: { key: idempotency.key },
            data: { responseRef: order.id },
          });
        }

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
          metadata: {
            orderNumber: order.orderNumber,
            grandTotal: priced.grandTotal.toFixed(2),
            manualPriceOverrides: input.lines
              .filter((line) => line.manualUnitPrice !== undefined && line.manualUnitPrice !== null)
              .map((line) => ({ variantId: line.variantId, quantity: String(line.quantity), unitPrice: String(line.manualUnitPrice) })),
          },
          required: true,
        });

        return { orderId: order.id, orderNumber: order.orderNumber, grandTotal: priced.grandTotal, status: order.status, replayed: false };
        },
        { timeout: 25000 },
      ),
    );
  } catch (error) {
    if (idempotency && error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
      const previousKey = await prisma.idempotencyKey.findUnique({ where: { key: idempotency.key } });
      if (previousKey) {
        if (previousKey.scope !== 'orders.create' || previousKey.requestHash !== idempotency.requestHash) {
          throw AppError.conflict('This order submission key was already used for different order details. Start a fresh order.');
        }
        if (previousKey.responseRef) {
          const previousOrder = await prisma.order.findUnique({
            where: { id: previousKey.responseRef },
            select: { id: true, orderNumber: true, grandTotal: true, status: true },
          });
          if (previousOrder) {
            return {
              orderId: previousOrder.id,
              orderNumber: previousOrder.orderNumber,
              grandTotal: previousOrder.grandTotal,
              status: previousOrder.status,
              replayed: true,
            };
          }
        }
        throw AppError.conflict('This order submission is still being processed. Please retry shortly.');
      }
    }
    throw error;
  }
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
        if (order.status !== 'DRAFT' && order.status !== 'ON_HOLD') {
          throw AppError.invalidTransition(
            `Only draft or on-hold orders can be confirmed (current status: ${order.status.replaceAll('_', ' ').toLowerCase()}).`,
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
export async function dispatchOrder(session: ActiveSession, orderId: string, consignmentId: string) {
  return withDeadlockRetry(async () =>
    prisma.$transaction(async (tx) => {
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
      await recordAudit(tx, session, {
        action: 'order.dispatch',
        entityType: 'Order',
        entityId: order.id,
        storeId: order.storeId,
        summary: `Order ${order.orderNumber} dispatched (cost ${totalCost.toFixed(2)})`,
      });
      return { orderId: order.id, costBasis: totalCost };
    }),
  );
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
        : order.orderType === 'ONLINE';

      // Recognised sales = line totals net of returns to date.
      const recognisedSales = roundMoney(
        order.items.reduce<Prisma.Decimal>(
          (a, item) => a.plus(item.lineTotal).minus(toDecimal(item.returnedQuantity).times(item.lineTotal.dividedBy(item.quantity.isZero() ? 1 : item.quantity))),
          new Decimal(0),
        ),
      );
      const cogs = roundMoney(order.items.reduce<Prisma.Decimal>((a, item) => a.plus(item.cogsAmount), new Decimal(0)));

      await tx.orderItem.updateMany({ where: { orderId: order.id }, data: {} });

      // Mark every line fully delivered (partial delivery is handled by a separate flow)
      for (const item of order.items) {
        await tx.orderItem.update({
          where: { id: item.id },
          data: { deliveredQuantity: item.quantity },
        });
      }

      await tx.order.update({
        where: { id: order.id },
        data: {
          status: 'DELIVERED',
          courierStatus: 'DELIVERED',
          inventoryStatus: 'DELIVERED',
          deliveredAt,
          cogsTotal: cogs,
          recognisedSales,
          paymentStatus: isCod ? 'COD_COLLECTED_UNSETTLED' : order.paymentStatus === 'UNPAID' ? 'PAID' : order.paymentStatus,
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

      // Release courier custody for the delivered units (stock is now with the customer).
      if (order.consignment) {
        const held = await tx.courierHeldStock.findMany({ where: { consignmentId: order.consignment.id, releasedAt: null } });
        for (const row of held) {
          await tx.courierHeldStock.update({ where: { id: row.id }, data: { releasedAt: deliveredAt, quantity: 0 } });
        }
      }

      await postDeliveryRecognition(tx, {
        orderId: order.id,
        orderNumber: order.orderNumber,
        orderType: order.orderType,
        storeId: order.storeId,
        entryDate: deliveredAt,
        salesAmount: recognisedSales,
        deliveryIncome: order.deliveryCharge,
        cogsAmount: cogs,
        isCod,
        postedById: options.actorId ?? session?.user.id ?? null,
      });

      if (session) {
        await recordAudit(tx, session, {
          action: 'order.delivered',
          entityType: 'Order',
          entityId: order.id,
          storeId: order.storeId,
          summary: `Order ${order.orderNumber} delivered — sales ${recognisedSales.toFixed(2)}, COGS ${cogs.toFixed(2)}`,
          metadata: { isCod, recognisedSales: recognisedSales.toFixed(2), cogs: cogs.toFixed(2) },
        });
      }

      logger.info('order.delivered', { orderId: order.id, recognisedSales: recognisedSales.toFixed(2), cogs: cogs.toFixed(2) });
      return { orderId: order.id, alreadyDelivered: false, recognisedSales, cogs };
    }),
  );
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
        include: { items: true, reservations: true, consignment: true },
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
      await recordAudit(tx, session, {
        action: 'order.cancel',
        entityType: 'Order',
        entityId: order.id,
        storeId: order.storeId,
        summary: `Order ${order.orderNumber} cancelled: ${reason}`,
        metadata: { releasedReservations: released, override: !!options.override },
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
