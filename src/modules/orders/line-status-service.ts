import 'server-only';
import type { Prisma, LineItemStatus, LineItemStatusSource, OrderItemStatusPortion, OrderStatus } from '@prisma/client';
import { prisma, type TxClient } from '@/lib/db/prisma';
import type { ActiveSession } from '@/lib/auth/session';
import { recordAudit } from '@/lib/utilities/audit';
import { Decimal, roundQty, toDecimal } from '@/lib/formatting/money';
import { AppError } from '@/lib/errors/app-error';

export const DELIVERED_LINE_STATUSES: LineItemStatus[] = ['DELIVERED', 'PARTIALLY_DELIVERED'];

export function lineStatusForOrder(status: OrderStatus): LineItemStatus {
  if (status === 'RETURN_REQUESTED') return 'DELIVERED';
  return status as LineItemStatus;
}

export function assertReturnEligibleOrder(status: OrderStatus): void {
  if (status !== 'DELIVERED' && status !== 'PARTIALLY_DELIVERED') {
    throw AppError.invalidTransition('Returns and exchanges are only available for delivered or partially delivered orders.');
  }
}

/** Sum only quantities that were actually delivered and are not in a return workflow. */
export function eligibleDeliveredQuantity(portions: Array<Pick<OrderItemStatusPortion, 'quantity' | 'status'>>): Prisma.Decimal {
  return portions
    .filter((portion) => DELIVERED_LINE_STATUSES.includes(portion.status))
    .reduce((total, portion) => total.plus(portion.quantity), new Decimal(0));
}

/**
 * Backfill portions for orders created before quantity-aware statuses existed. New orders
 * always create them atomically; this also makes the transition safe for legacy records.
 */
export async function ensureLineStatusPortions(tx: TxClient, orderId: string, fallbackStatus: LineItemStatus): Promise<void> {
  const items = await tx.orderItem.findMany({
    where: { orderId },
    include: { statusPortions: true },
    orderBy: { createdAt: 'asc' },
  });
  for (const item of items) {
    const represented = item.statusPortions.reduce((total, portion) => total.plus(portion.quantity), new Decimal(0));
    const missing = roundQty(item.quantity.minus(represented));
    if (missing.greaterThan(0)) {
      await tx.orderItemStatusPortion.create({
        data: {
          orderItemId: item.id,
          quantity: missing,
          status: fallbackStatus,
          statusSource: 'INHERITED',
          reason: 'Quantity status initialised',
        },
      });
    }
  }
}

/** Order-level changes affect inherited quantities only; manual overrides remain untouched. */
export async function syncInheritedLineStatuses(
  tx: TxClient,
  input: {
    orderId: string;
    status: LineItemStatus;
    actorId?: string | null;
    reason?: string;
    reference?: string;
  },
): Promise<number> {
  await ensureLineStatusPortions(tx, input.orderId, input.status);
  const portions = await tx.orderItemStatusPortion.findMany({
    where: { orderItem: { orderId: input.orderId }, statusSource: 'INHERITED' },
    include: { orderItem: { select: { orderId: true } } },
  });
  for (const portion of portions) {
    if (portion.status === input.status) continue;
    await tx.orderItemStatusPortion.update({ where: { id: portion.id }, data: { status: input.status } });
    await tx.orderItemStatusHistory.create({
      data: {
        orderId: input.orderId,
        orderItemId: portion.orderItemId,
        portionId: portion.id,
        fromStatus: portion.status,
        toStatus: input.status,
        quantity: portion.quantity,
        source: 'INHERITED',
        reason: input.reason ?? 'Followed order status',
        reference: input.reference ?? null,
        actorId: input.actorId ?? null,
      },
    });
  }
  return portions.length;
}

export interface PortionTransitionInput {
  orderItemId: string;
  quantity: Prisma.Decimal | string | number;
  status: LineItemStatus;
  source: LineItemStatusSource;
  actorId?: string | null;
  reason: string;
  reference?: string;
  returnId?: string | null;
  disposition?: OrderItemStatusPortion['disposition'];
  restoreStatus?: LineItemStatus | null;
  restoreStatusSource?: LineItemStatusSource | null;
}

/**
 * Move a quantity out of eligible delivered portions without changing the original ordered
 * quantity. A partial move splits the portion; a full move updates it in place.
 */
export async function moveDeliveredQuantityToReturnProcessing(tx: TxClient, input: PortionTransitionInput): Promise<OrderItemStatusPortion[]> {
  const item = await tx.orderItem.findUnique({
    where: { id: input.orderItemId },
    include: { statusPortions: { orderBy: { createdAt: 'asc' } } },
  });
  if (!item) throw AppError.validation('The selected order line no longer exists.');
  let remaining = roundQty(toDecimal(input.quantity));
  if (remaining.lessThanOrEqualTo(0)) throw AppError.validation('Return quantity must be greater than zero.');
  const eligible = item.statusPortions.filter((portion) => DELIVERED_LINE_STATUSES.includes(portion.status));
  if (eligibleDeliveredQuantity(eligible).lessThan(remaining)) {
    throw AppError.validation(`Only ${eligibleDeliveredQuantity(eligible).toString()} delivered unit(s) of ${item.sku} are still eligible.`);
  }

  const moved: OrderItemStatusPortion[] = [];
  for (const portion of eligible) {
    if (remaining.lessThanOrEqualTo(0)) break;
    const take = Decimal.min(remaining, portion.quantity);
    const common = {
      status: input.status,
      statusSource: input.source,
      disposition: input.disposition ?? null,
      returnId: input.returnId ?? null,
      reason: input.reason,
      restoreStatus: input.restoreStatus ?? portion.status,
      restoreStatusSource: input.restoreStatusSource ?? portion.statusSource,
    };
    let target: OrderItemStatusPortion;
    if (take.equals(portion.quantity)) {
      target = await tx.orderItemStatusPortion.update({ where: { id: portion.id }, data: common });
    } else {
      await tx.orderItemStatusPortion.update({ where: { id: portion.id }, data: { quantity: portion.quantity.minus(take) } });
      target = await tx.orderItemStatusPortion.create({ data: { ...common, orderItemId: item.id, quantity: take } });
    }
    await tx.orderItemStatusHistory.create({
      data: {
        orderId: item.orderId,
        orderItemId: item.id,
        portionId: target.id,
        fromStatus: portion.status,
        toStatus: input.status,
        quantity: take,
        source: input.source,
        reason: input.reason,
        reference: input.reference ?? null,
        actorId: input.actorId ?? null,
      },
    });
    moved.push(target);
    remaining = remaining.minus(take);
  }
  return moved;
}

/** Split a Return Processing portion when only some of its units physically arrive. */
export async function receiveReturnPortionQuantity(
  tx: TxClient,
  input: {
    returnId: string;
    orderItemId: string;
    quantity: Prisma.Decimal;
    disposition: 'SELLABLE' | 'DAMAGED' | 'NON_SELLABLE';
    actorId: string;
    reason: string;
    reference: string;
  },
): Promise<OrderItemStatusPortion[]> {
  const portions = await tx.orderItemStatusPortion.findMany({
    where: { returnId: input.returnId, orderItemId: input.orderItemId, status: 'RETURN_PROCESSING' },
    orderBy: { createdAt: 'asc' },
  });
  const available = portions.reduce((total, portion) => total.plus(portion.quantity), new Decimal(0));
  if (available.lessThan(input.quantity)) throw AppError.validation('Receipt quantity exceeds the quantity awaiting physical receipt.');
  let remaining = input.quantity;
  const received: OrderItemStatusPortion[] = [];
  for (const portion of portions) {
    if (remaining.lessThanOrEqualTo(0)) break;
    const take = Decimal.min(remaining, portion.quantity);
    const status: LineItemStatus = input.disposition === 'DAMAGED' ? 'DAMAGED' : 'RETURNED';
    const data = {
      status,
      statusSource: 'MANUAL' as const,
      disposition: input.disposition,
      reason: input.reason,
    };
    const target = take.equals(portion.quantity)
      ? await tx.orderItemStatusPortion.update({ where: { id: portion.id }, data })
      : await (async () => {
          await tx.orderItemStatusPortion.update({ where: { id: portion.id }, data: { quantity: portion.quantity.minus(take) } });
          return tx.orderItemStatusPortion.create({ data: { ...data, orderItemId: portion.orderItemId, quantity: take, returnId: portion.returnId } });
        })();
    await tx.orderItemStatusHistory.create({
      data: {
        orderId: (await tx.orderItem.findUniqueOrThrow({ where: { id: portion.orderItemId }, select: { orderId: true } })).orderId,
        orderItemId: portion.orderItemId,
        portionId: target.id,
        fromStatus: 'RETURN_PROCESSING',
        toStatus: status,
        quantity: take,
        source: 'MANUAL',
        reason: input.reason,
        reference: input.reference,
        actorId: input.actorId,
      },
    });
    received.push(target);
    remaining = remaining.minus(take);
  }
  return received;
}

/** Manually override one quantity portion, or resume inherited status for that quantity. */
export async function setLineItemQuantityStatus(
  session: ActiveSession,
  input: {
    orderId: string;
    portionId: string;
    quantity: string | number;
    status?: LineItemStatus;
    resumeInherited?: boolean;
    reason: string;
  },
) {
  const qty = roundQty(toDecimal(input.quantity));
  if (qty.lessThanOrEqualTo(0)) throw AppError.validation('Quantity must be greater than zero.');
  if (!input.resumeInherited && !input.status) throw AppError.validation('Choose a line-item status.');
  if (input.reason.trim().length < 5) throw AppError.validation('Enter a reason of at least five characters.');

  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM orders WHERE id = ${input.orderId} FOR UPDATE`;
    const order = await tx.order.findUnique({ where: { id: input.orderId } });
    if (!order) throw AppError.notFound('Order not found.');
    const portion = await tx.orderItemStatusPortion.findUnique({
      where: { id: input.portionId },
      include: { orderItem: true },
    });
    if (!portion || portion.orderItem.orderId !== order.id) throw AppError.notFound('Line-item quantity portion not found.');
    if (portion.returnId) throw AppError.invalidTransition('Return-linked quantities must be resolved through the return receipt workflow.');
    if (qty.greaterThan(portion.quantity)) throw AppError.validation('Quantity exceeds the selected status portion.');

    const status = input.resumeInherited ? lineStatusForOrder(order.status) : input.status!;
    const source: LineItemStatusSource = input.resumeInherited ? 'INHERITED' : 'MANUAL';
    const data = {
      status,
      statusSource: source,
      disposition: null,
      returnId: null,
      restoreStatus: null,
      restoreStatusSource: null,
      reason: input.reason,
    };
    const target = qty.equals(portion.quantity)
      ? await tx.orderItemStatusPortion.update({ where: { id: portion.id }, data })
      : await (async () => {
          await tx.orderItemStatusPortion.update({ where: { id: portion.id }, data: { quantity: portion.quantity.minus(qty) } });
          return tx.orderItemStatusPortion.create({ data: { ...data, orderItemId: portion.orderItemId, quantity: qty } });
        })();
    await tx.orderItemStatusHistory.create({
      data: {
        orderId: order.id,
        orderItemId: portion.orderItemId,
        portionId: target.id,
        fromStatus: portion.status,
        toStatus: status,
        quantity: qty,
        source,
        reason: input.reason,
        actorId: session.user.id,
      },
    });
    await tx.orderStatusHistory.create({
      data: {
        orderId: order.id,
        dimension: 'line_item',
        fromStatus: portion.status,
        toStatus: status,
        reason: input.reason,
        isOverride: !input.resumeInherited,
        actorId: session.user.id,
      },
    });
    await recordAudit(tx, session, {
      action: input.resumeInherited ? 'order.line_status_resumed' : 'order.line_status_override',
      entityType: 'OrderItemStatusPortion',
      entityId: target.id,
      storeId: order.storeId,
      summary: `${portion.orderItem.sku}: ${qty.toString()} ${portion.status} → ${status} (${source.toLowerCase()})`,
      metadata: { orderId: order.id, portionId: portion.id, reason: input.reason },
    });
    return { ok: true, status, source };
  });
}

/** Restore the exact original status/source when an exchange order is cancelled. */
export async function restoreExchangeReturnPortions(
  tx: TxClient,
  input: { returnId: string; actorId: string; reason: string; reference: string },
): Promise<number> {
  const portions = await tx.orderItemStatusPortion.findMany({
    where: { returnId: input.returnId, status: 'RETURN_PROCESSING' },
    orderBy: { createdAt: 'asc' },
    include: { orderItem: { select: { orderId: true } } },
  });
  for (const portion of portions) {
    const status = portion.restoreStatus ?? 'DELIVERED';
    const statusSource = portion.restoreStatusSource ?? 'INHERITED';
    await tx.orderItemStatusPortion.update({
      where: { id: portion.id },
      data: {
        status,
        statusSource,
        returnId: null,
        disposition: null,
        restoreStatus: null,
        restoreStatusSource: null,
        reason: input.reason,
      },
    });
    await tx.orderItemStatusHistory.create({
      data: {
        orderId: portion.orderItem.orderId,
        orderItemId: portion.orderItemId,
        portionId: portion.id,
        fromStatus: portion.status,
        toStatus: status,
        quantity: portion.quantity,
        source: statusSource,
        reason: input.reason,
        reference: input.reference,
        actorId: input.actorId,
      },
    });
  }
  return portions.length;
}

/** Move actually handed-over quantities out of dispatched portions without touching overrides. */
export async function markQuantityDelivered(
  tx: TxClient,
  input: { orderItemId: string; quantity: Prisma.Decimal; actorId?: string | null; reason: string; reference?: string },
): Promise<number> {
  const portions = await tx.orderItemStatusPortion.findMany({
    where: { orderItemId: input.orderItemId, status: 'DISPATCHED', statusSource: 'INHERITED' },
    orderBy: { createdAt: 'asc' },
  });
  const available = portions.reduce((total, portion) => total.plus(portion.quantity), new Decimal(0));
  if (available.lessThan(input.quantity)) throw AppError.validation('Delivered quantity exceeds the dispatched quantity awaiting delivery.');
  let remaining = input.quantity;
  for (const portion of portions) {
    if (remaining.lessThanOrEqualTo(0)) break;
    const take = Decimal.min(remaining, portion.quantity);
    const target = take.equals(portion.quantity)
      ? await tx.orderItemStatusPortion.update({ where: { id: portion.id }, data: { status: 'DELIVERED' } })
      : await (async () => {
          await tx.orderItemStatusPortion.update({ where: { id: portion.id }, data: { quantity: portion.quantity.minus(take) } });
          return tx.orderItemStatusPortion.create({ data: { orderItemId: portion.orderItemId, quantity: take, status: 'DELIVERED', statusSource: 'INHERITED' } });
        })();
    await tx.orderItemStatusHistory.create({
      data: {
        orderId: target.orderItemId ? (await tx.orderItem.findUniqueOrThrow({ where: { id: target.orderItemId }, select: { orderId: true } })).orderId : '',
        orderItemId: target.orderItemId,
        portionId: target.id,
        fromStatus: 'DISPATCHED',
        toStatus: 'DELIVERED',
        quantity: take,
        source: 'INHERITED',
        reason: input.reason,
        reference: input.reference ?? null,
        actorId: input.actorId ?? null,
      },
    });
    remaining = remaining.minus(take);
  }
  return portions.length;
}
