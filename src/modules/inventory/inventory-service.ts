import 'server-only';
import { Prisma, type InventoryBin, type InventoryMovementType } from '@prisma/client';
import { prisma, type TxClient } from '@/lib/db/prisma';
import { Decimal, roundCost, roundMoney, roundQty, toDecimal, type DecimalLike } from '@/lib/formatting/money';
import { AppError } from '@/lib/errors/app-error';
import { logger } from '@/lib/logging/logger';
import { availableQuantity, computeOutboundCost, computeWeightedAverageCost, splitReservation } from './calculations';

/**
 * Inventory service — the only place that mutates stock.
 *
 * Invariants enforced here (and verified by the stock-integrity report):
 *   quantityOnHand       >= 0
 *   quantityReserved     >= 0 and <= quantityOnHand
 *   quantityDamaged      >= 0   (separate bin, NOT part of onHand)
 *   quantityAwaitingInspection >= 0 (separate bin)
 *   every balance change writes exactly one InventoryMovement row
 *   inventoryValue reflects quantityOnHand * weightedAvgCost
 *
 * Concurrency: every mutation locks the (storeId, variantId) balance row with
 * `SELECT ... FOR UPDATE` inside the surrounding transaction. Two concurrent orders can
 * therefore never reserve the same unit: the second transaction blocks until the first
 * commits and then re-reads the reserved quantity.
 */

export interface InventorySnapshot {
  id: string;
  storeId: string;
  variantId: string;
  quantityOnHand: Prisma.Decimal;
  quantityReserved: Prisma.Decimal;
  quantityInTransit: Prisma.Decimal;
  quantityDamaged: Prisma.Decimal;
  quantityNonSellable: Prisma.Decimal;
  quantityAwaitingInspection: Prisma.Decimal;
  weightedAvgCost: Prisma.Decimal;
  inventoryValue: Prisma.Decimal;
}

const DEADLOCK_RETRIES = 3;

/**
 * Serialise inventory work for a (store, variant) pair.
 * MySQL row locks via SELECT ... FOR UPDATE; creates the balance row if missing.
 */
export async function lockBalance(tx: TxClient, storeId: string, variantId: string): Promise<InventorySnapshot> {
  // Ensure a row exists, then take a row lock. The upsert is safe under concurrency
  // because of the composite unique constraint.
  await tx.$executeRaw`INSERT INTO inventory_balances (id, storeId, variantId, quantityOnHand, quantityReserved, quantityInTransit, quantityDamaged, quantityNonSellable, quantityAwaitingInspection, weightedAvgCost, inventoryValue, updatedAt, createdAt)
    VALUES (${crypto.randomUUID()}, ${storeId}, ${variantId}, 0, 0, 0, 0, 0, 0, 0, 0, NOW(3), NOW(3))
    ON DUPLICATE KEY UPDATE updatedAt = updatedAt`;

  const rows = await tx.$queryRaw<
    Array<{
      id: string;
      storeId: string;
      variantId: string;
      quantityOnHand: Prisma.Decimal;
      quantityReserved: Prisma.Decimal;
      quantityInTransit: Prisma.Decimal;
      quantityDamaged: Prisma.Decimal;
      quantityNonSellable: Prisma.Decimal;
      quantityAwaitingInspection: Prisma.Decimal;
      weightedAvgCost: Prisma.Decimal;
      inventoryValue: Prisma.Decimal;
    }>
  >`SELECT id, storeId, variantId, quantityOnHand, quantityReserved, quantityInTransit, quantityDamaged, quantityNonSellable,
           quantityAwaitingInspection, weightedAvgCost, inventoryValue
    FROM inventory_balances
    WHERE storeId = ${storeId} AND variantId = ${variantId}
    FOR UPDATE`;

  const row = rows[0];
  if (!row) throw AppError.conflict('Inventory balance row could not be locked.');
  return {
    id: row.id,
    storeId: row.storeId,
    variantId: row.variantId,
    quantityOnHand: toDecimal(row.quantityOnHand),
    quantityReserved: toDecimal(row.quantityReserved),
    quantityInTransit: toDecimal(row.quantityInTransit),
    quantityDamaged: toDecimal(row.quantityDamaged),
    quantityNonSellable: toDecimal(row.quantityNonSellable),
    quantityAwaitingInspection: toDecimal(row.quantityAwaitingInspection),
    weightedAvgCost: toDecimal(row.weightedAvgCost),
    inventoryValue: toDecimal(row.inventoryValue),
  };
}

interface WriteMovementInput {
  storeId: string;
  variantId: string;
  type: InventoryMovementType;
  fromBin?: InventoryBin;
  toBin?: InventoryBin;
  quantity: DecimalLike;
  unitCost?: DecimalLike | null;
  totalCost?: DecimalLike | null;
  wacBefore?: DecimalLike | null;
  wacAfter?: DecimalLike | null;
  quantityBefore: DecimalLike;
  quantityAfter: DecimalLike;
  referenceType?: string | null;
  referenceId?: string | null;
  orderId?: string | null;
  purchaseId?: string | null;
  transferId?: string | null;
  adjustmentId?: string | null;
  returnId?: string | null;
  countLineId?: string | null;
  notes?: string | null;
  performedById?: string | null;
}

async function writeMovement(tx: TxClient, input: WriteMovementInput) {
  await tx.inventoryMovement.create({
    data: {
      storeId: input.storeId,
      variantId: input.variantId,
      type: input.type,
      fromBin: input.fromBin ?? 'ON_HAND',
      toBin: input.toBin ?? 'ON_HAND',
      quantity: roundQty(toDecimal(input.quantity)),
      quantityBefore: roundQty(toDecimal(input.quantityBefore)),
      quantityAfter: roundQty(toDecimal(input.quantityAfter)),
      unitCost: input.unitCost === null || input.unitCost === undefined ? null : roundCost(toDecimal(input.unitCost)),
      totalCost: input.totalCost === null || input.totalCost === undefined ? null : roundMoney(toDecimal(input.totalCost)),
      wacBefore: input.wacBefore === null || input.wacBefore === undefined ? null : roundCost(toDecimal(input.wacBefore)),
      wacAfter: input.wacAfter === null || input.wacAfter === undefined ? null : roundCost(toDecimal(input.wacAfter)),
      referenceType: input.referenceType ?? null,
      referenceId: input.referenceId ?? null,
      orderId: input.orderId ?? null,
      purchaseId: input.purchaseId ?? null,
      transferId: input.transferId ?? null,
      adjustmentId: input.adjustmentId ?? null,
      returnId: input.returnId ?? null,
      countLineId: input.countLineId ?? null,
      notes: input.notes ?? null,
      performedById: input.performedById ?? null,
    },
  });
}

/** Persist balance fields in one statement (avoids partial updates). */
async function persistBalance(
  tx: TxClient,
  id: string,
  data: {
    quantityOnHand: Prisma.Decimal;
    quantityReserved: Prisma.Decimal;
    quantityInTransit?: Prisma.Decimal;
    quantityDamaged?: Prisma.Decimal;
    quantityNonSellable?: Prisma.Decimal;
    quantityAwaitingInspection?: Prisma.Decimal;
    weightedAvgCost: Prisma.Decimal;
    inventoryValue: Prisma.Decimal;
  },
) {
  if (data.quantityOnHand.isNegative()) throw AppError.conflict('Inventory on-hand cannot become negative.');
  if (data.quantityReserved.isNegative()) throw AppError.conflict('Reserved quantity cannot become negative.');
  if (data.quantityReserved.greaterThan(data.quantityOnHand)) {
    throw AppError.conflict('Reserved quantity cannot exceed on-hand quantity.');
  }
  if ((data.quantityDamaged ?? new Decimal(0)).isNegative()) throw AppError.conflict('Damaged quantity cannot be negative.');
  if ((data.quantityNonSellable ?? new Decimal(0)).isNegative()) throw AppError.conflict('Non-sellable quantity cannot be negative.');
  await tx.inventoryBalance.update({
    where: { id },
    data: {
      quantityOnHand: roundQty(data.quantityOnHand),
      quantityReserved: roundQty(data.quantityReserved),
      ...(data.quantityInTransit ? { quantityInTransit: roundQty(data.quantityInTransit) } : {}),
      ...(data.quantityDamaged ? { quantityDamaged: roundQty(data.quantityDamaged) } : {}),
      ...(data.quantityNonSellable ? { quantityNonSellable: roundQty(data.quantityNonSellable) } : {}),
      ...(data.quantityAwaitingInspection
        ? { quantityAwaitingInspection: roundQty(data.quantityAwaitingInspection) }
        : {}),
      weightedAvgCost: roundCost(data.weightedAvgCost),
      inventoryValue: roundMoney(data.inventoryValue),
      lastMovementAt: new Date(),
    },
  });
}

// ---------------------------------------------------------------------------------
// Receipts (purchases, transfers in, opening balances, production outputs)
// ---------------------------------------------------------------------------------

export interface ReceiveInput {
  storeId: string;
  variantId: string;
  quantity: DecimalLike;
  /** Total landed value of the received quantity (after allocated charges). */
  receivedValue: DecimalLike;
  type: InventoryMovementType;
  referenceType?: string;
  referenceId?: string;
  purchaseId?: string;
  transferId?: string;
  returnId?: string;
  notes?: string;
  performedById?: string;
}

/** Receive stock and recompute the store-specific weighted average cost. */
export async function receiveStock(tx: TxClient, input: ReceiveInput) {
  const balance = await lockBalance(tx, input.storeId, input.variantId);
  const qty = roundQty(toDecimal(input.quantity));
  if (qty.lessThanOrEqualTo(0)) throw AppError.validation('Received quantity must be greater than zero.');

  const { newQuantity, newValue, newUnitCost } = computeWeightedAverageCost({
    quantityOnHand: balance.quantityOnHand,
    inventoryValue: balance.inventoryValue,
    receivedQuantity: qty,
    receivedValue: input.receivedValue,
  });

  await persistBalance(tx, balance.id, {
    quantityOnHand: newQuantity,
    quantityReserved: balance.quantityReserved,
    weightedAvgCost: newUnitCost,
    inventoryValue: newValue,
  });

  await writeMovement(tx, {
    storeId: input.storeId,
    variantId: input.variantId,
    type: input.type,
    quantity: qty,
    unitCost: roundCost(toDecimal(input.receivedValue).dividedBy(qty)),
    totalCost: roundMoney(toDecimal(input.receivedValue)),
    wacBefore: balance.weightedAvgCost,
    wacAfter: newUnitCost,
    quantityBefore: balance.quantityOnHand,
    quantityAfter: newQuantity,
    referenceType: input.referenceType,
    referenceId: input.referenceId,
    purchaseId: input.purchaseId,
    transferId: input.transferId,
    returnId: input.returnId,
    notes: input.notes,
    performedById: input.performedById,
  });

  return { quantityAfter: newQuantity, unitCost: newUnitCost, inventoryValue: newValue };
}

/** Receive a physical return into a non-sellable bin without increasing available stock. */
export async function receiveNonSellableStock(
  tx: TxClient,
  input: {
    storeId: string;
    variantId: string;
    quantity: DecimalLike;
    unitCost: DecimalLike;
    disposition: 'DAMAGED' | 'NON_SELLABLE';
    returnId: string;
    reference: string;
    performedById?: string;
  },
) {
  const balance = await lockBalance(tx, input.storeId, input.variantId);
  const qty = roundQty(toDecimal(input.quantity));
  if (qty.lessThanOrEqualTo(0)) throw AppError.validation('Received quantity must be greater than zero.');
  const damaged = input.disposition === 'DAMAGED';
  const before = damaged ? balance.quantityDamaged : balance.quantityNonSellable;
  const after = before.plus(qty);
  await persistBalance(tx, balance.id, {
    quantityOnHand: balance.quantityOnHand,
    quantityReserved: balance.quantityReserved,
    quantityDamaged: damaged ? after : balance.quantityDamaged,
    quantityNonSellable: damaged ? balance.quantityNonSellable : after,
    weightedAvgCost: balance.weightedAvgCost,
    inventoryValue: balance.inventoryValue,
  });
  await writeMovement(tx, {
    storeId: input.storeId,
    variantId: input.variantId,
    type: 'RETURN_DAMAGED',
    fromBin: 'AWAITING_INSPECTION',
    toBin: damaged ? 'DAMAGED' : 'NON_SELLABLE',
    quantity: qty,
    unitCost: input.unitCost,
    totalCost: roundMoney(toDecimal(input.unitCost).times(qty)),
    quantityBefore: before,
    quantityAfter: after,
    returnId: input.returnId,
    referenceType: 'return',
    referenceId: input.returnId,
    notes: `${input.reference} — ${input.disposition === 'DAMAGED' ? 'Damaged' : 'Non-sellable'} physical return`,
    performedById: input.performedById,
  });
  return { quantityAfter: after };
}

// ---------------------------------------------------------------------------------
// Reservations
// ---------------------------------------------------------------------------------

export interface ReservationResult {
  variantId: string;
  requested: Prisma.Decimal;
  reserved: Prisma.Decimal;
  outstanding: Prisma.Decimal;
  reservationId?: string;
}

/**
 * Reserve as much of `requested` as is available for one order line.
 * Returns what could not be reserved so the caller can mark the order ON_HOLD and
 * record the outstanding quantity. Locking guarantees no double allocation.
 */
export async function reserveForOrderLine(
  tx: TxClient,
  input: {
    storeId: string;
    variantId: string;
    orderId: string;
    orderItemId: string;
    requested: DecimalLike;
  },
): Promise<ReservationResult> {
  const requested = roundQty(toDecimal(input.requested));
  if (requested.lessThanOrEqualTo(0)) {
    return { variantId: input.variantId, requested, reserved: new Decimal(0), outstanding: new Decimal(0) };
  }
  const balance = await lockBalance(tx, input.storeId, input.variantId);

  // Courier-held units are tracked in courier_held_stock, not in the balance row, and are
  // already excluded from onHand when dispatched. Reserved is the only subtraction here.
  const { available } = availableQuantity({
    onHand: balance.quantityOnHand,
    reserved: balance.quantityReserved,
    heldByCourier: 0,
  });
  const { reservable, outstanding } = splitReservation(requested, available);
  if (reservable.lessThanOrEqualTo(0)) {
    return { variantId: input.variantId, requested, reserved: new Decimal(0), outstanding };
  }

  const newReserved = roundQty(balance.quantityReserved.plus(reservable));
  await persistBalance(tx, balance.id, {
    quantityOnHand: balance.quantityOnHand,
    quantityReserved: newReserved,
    weightedAvgCost: balance.weightedAvgCost,
    inventoryValue: balance.inventoryValue,
  });

  const reservation = await tx.inventoryReservation.create({
    data: {
      storeId: input.storeId,
      variantId: input.variantId,
      orderId: input.orderId,
      orderItemId: input.orderItemId,
      quantity: reservable,
      status: 'ACTIVE',
    },
  });

  await tx.orderItem.update({
    where: { id: input.orderItemId },
    data: { reservedQuantity: reservable },
  });

  await writeMovement(tx, {
    storeId: input.storeId,
    variantId: input.variantId,
    type: 'SALE_RESERVED',
    fromBin: 'ON_HAND',
    toBin: 'RESERVED',
    quantity: reservable,
    quantityBefore: balance.quantityOnHand.minus(balance.quantityReserved),
    quantityAfter: balance.quantityOnHand.minus(newReserved),
    orderId: input.orderId,
    referenceType: 'order',
    referenceId: input.orderId,
    notes: outstanding.greaterThan(0) ? `Partially reserved; ${outstanding.toString()} outstanding` : 'Reserved',
  });

  return {
    variantId: input.variantId,
    requested,
    reserved: reservable,
    outstanding,
    reservationId: reservation.id,
  };
}

/** Release reservations (order cancelled, or stock re-allocated elsewhere). */
export async function releaseReservation(
  tx: TxClient,
  reservationId: string,
  options: { quantity?: DecimalLike; reason?: string; type?: InventoryMovementType } = {},
): Promise<Prisma.Decimal> {
  const reservation = await tx.inventoryReservation.findUnique({ where: { id: reservationId } });
  if (!reservation) throw AppError.notFound('Reservation not found.');
  if (reservation.status !== 'ACTIVE') return new Decimal(0);

  const balance = await lockBalance(tx, reservation.storeId, reservation.variantId);
  const outstandingOnReservation = roundQty(reservation.quantity.minus(reservation.releasedQty).minus(reservation.consumedQty));
  const requested = options.quantity === undefined ? outstandingOnReservation : roundQty(toDecimal(options.quantity));
  const releaseQty = requested.greaterThan(outstandingOnReservation) ? outstandingOnReservation : requested;
  if (releaseQty.lessThanOrEqualTo(0)) return new Decimal(0);

  const newReleased = roundQty(reservation.releasedQty.plus(releaseQty));
  const newReserved = roundQty(balance.quantityReserved.minus(releaseQty));
  const fullyReleased = newReleased.plus(reservation.consumedQty).greaterThanOrEqualTo(reservation.quantity);

  await persistBalance(tx, balance.id, {
    quantityOnHand: balance.quantityOnHand,
    quantityReserved: newReserved.isNegative() ? new Decimal(0) : newReserved,
    weightedAvgCost: balance.weightedAvgCost,
    inventoryValue: balance.inventoryValue,
  });

  await tx.inventoryReservation.update({
    where: { id: reservation.id },
    data: { releasedQty: newReleased, status: fullyReleased ? 'RELEASED' : 'ACTIVE' },
  });

  if (reservation.orderItemId) {
    await tx.orderItem
      .update({
        where: { id: reservation.orderItemId },
        data: { reservedQuantity: roundQty(reservation.quantity.minus(newReleased).minus(reservation.consumedQty)) },
      })
      .catch(() => undefined);
  }

  await writeMovement(tx, {
    storeId: reservation.storeId,
    variantId: reservation.variantId,
    type: options.type ?? 'SALE_RELEASED',
    fromBin: 'RESERVED',
    toBin: 'ON_HAND',
    quantity: releaseQty,
    quantityBefore: balance.quantityOnHand.minus(balance.quantityReserved),
    quantityAfter: balance.quantityOnHand.minus(balance.quantityReserved.minus(releaseQty)),
    orderId: reservation.orderId,
    referenceType: 'order',
    referenceId: reservation.orderId,
    notes: options.reason ?? 'Reservation released',
  });

  return releaseQty;
}

/**
 * Consume a reservation on dispatch: reserved stock leaves physical stock and moves to
 * courier custody. The cost basis is captured here and returned so the order line can
 * snapshot it (COGS is recognised only on delivery).
 */
export async function dispatchReservedStock(
  tx: TxClient,
  input: { reservationId: string; consignmentId: string; performedById?: string },
): Promise<{ quantity: Prisma.Decimal; unitCost: Prisma.Decimal; costBasis: Prisma.Decimal }> {
  const reservation = await tx.inventoryReservation.findUnique({ where: { id: input.reservationId } });
  if (!reservation) throw AppError.notFound('Reservation not found.');
  if (reservation.status !== 'ACTIVE') {
    throw AppError.invalidTransition('Only active reservations can be dispatched.');
  }
  const outstanding = roundQty(reservation.quantity.minus(reservation.releasedQty).minus(reservation.consumedQty));
  if (outstanding.lessThanOrEqualTo(0)) throw AppError.invalidTransition('Reservation has no remaining quantity.');

  const balance = await lockBalance(tx, reservation.storeId, reservation.variantId);
  const unitCost = balance.weightedAvgCost;
  const costBasis = computeOutboundCost(outstanding, unitCost);

  const newOnHand = roundQty(balance.quantityOnHand.minus(outstanding));
  const newReserved = roundQty(balance.quantityReserved.minus(outstanding));
  const newValue = roundMoney(balance.inventoryValue.minus(costBasis));

  await persistBalance(tx, balance.id, {
    quantityOnHand: newOnHand,
    quantityReserved: newReserved.isNegative() ? new Decimal(0) : newReserved,
    weightedAvgCost: balance.weightedAvgCost,
    inventoryValue: newValue.isNegative() ? new Decimal(0) : newValue,
  });

  await tx.inventoryReservation.update({
    where: { id: reservation.id },
    data: { consumedQty: roundQty(reservation.consumedQty.plus(outstanding)), status: 'CONSUMED' },
  });

  await tx.courierHeldStock.create({
    data: {
      storeId: reservation.storeId,
      variantId: reservation.variantId,
      consignmentId: input.consignmentId,
      quantity: outstanding,
      unitCost,
    },
  });

  await writeMovement(tx, {
    storeId: reservation.storeId,
    variantId: reservation.variantId,
    type: 'COURIER_DISPATCH',
    fromBin: 'ON_HAND',
    toBin: 'HELD_BY_COURIER',
    quantity: outstanding,
    unitCost,
    totalCost: costBasis,
    quantityBefore: balance.quantityOnHand,
    quantityAfter: newOnHand,
    wacBefore: balance.weightedAvgCost,
    wacAfter: balance.weightedAvgCost,
    orderId: reservation.orderId,
    referenceType: 'consignment',
    referenceId: input.consignmentId,
    notes: 'Dispatched to courier',
    performedById: input.performedById,
  });

  // snapshot held quantity on the order item for operational visibility
  if (reservation.orderItemId) {
    await tx.orderItem
      .update({ where: { id: reservation.orderItemId }, data: { heldQuantity: outstanding } })
      .catch(() => undefined);
  }

  return { quantity: outstanding, unitCost, costBasis };
}

/**
 * Return units from courier custody back into the store (inspection outcome):
 *  - GOOD       → back to ON_HAND at the original cost basis
 *  - DAMAGED    → into the DAMAGED bin (not sellable) at the original cost basis
 */
export async function receiveCourierReturn(
  tx: TxClient,
  input: {
    consignmentId: string;
    variantId: string;
    quantity: DecimalLike;
    outcome: 'GOOD' | 'DAMAGED';
    orderId?: string;
    performedById?: string;
  },
): Promise<{ unitCost: Prisma.Decimal; value: Prisma.Decimal }> {
  const held = await tx.courierHeldStock.findFirst({
    where: { consignmentId: input.consignmentId, variantId: input.variantId, releasedAt: null },
    orderBy: { createdAt: 'asc' },
  });
  if (!held) throw AppError.notFound('No courier-held stock found for this consignment line.');

  const qty = roundQty(toDecimal(input.quantity));
  const heldRemaining = roundQty(held.quantity);
  const releaseQty = qty.greaterThan(heldRemaining) ? heldRemaining : qty;
  if (releaseQty.lessThanOrEqualTo(0)) throw AppError.validation('Return quantity must be greater than zero.');

  const balance = await lockBalance(tx, held.storeId, input.variantId);
  const unitCost = held.unitCost;
  const value = roundMoney(releaseQty.times(unitCost));

  if (input.outcome === 'GOOD') {
    const { newQuantity, newValue, newUnitCost } = computeWeightedAverageCost({
      quantityOnHand: balance.quantityOnHand,
      inventoryValue: balance.inventoryValue,
      receivedQuantity: releaseQty,
      receivedValue: value,
    });
    await persistBalance(tx, balance.id, {
      quantityOnHand: newQuantity,
      quantityReserved: balance.quantityReserved,
      weightedAvgCost: newUnitCost,
      inventoryValue: newValue,
    });
    await writeMovement(tx, {
      storeId: held.storeId,
      variantId: input.variantId,
      type: 'CUSTOMER_RETURN',
      fromBin: 'HELD_BY_COURIER',
      toBin: 'ON_HAND',
      quantity: releaseQty,
      unitCost,
      totalCost: value,
      wacBefore: balance.weightedAvgCost,
      wacAfter: newUnitCost,
      quantityBefore: balance.quantityOnHand,
      quantityAfter: newQuantity,
      orderId: input.orderId,
      referenceType: 'consignment',
      referenceId: input.consignmentId,
      notes: 'Courier return — good condition, restocked',
      performedById: input.performedById,
    });
  } else {
    await persistBalance(tx, balance.id, {
      quantityOnHand: balance.quantityOnHand,
      quantityReserved: balance.quantityReserved,
      quantityDamaged: roundQty(balance.quantityDamaged.plus(releaseQty)),
      weightedAvgCost: balance.weightedAvgCost,
      inventoryValue: balance.inventoryValue,
    });
    await writeMovement(tx, {
      storeId: held.storeId,
      variantId: input.variantId,
      type: 'RETURN_DAMAGED',
      fromBin: 'HELD_BY_COURIER',
      toBin: 'DAMAGED',
      quantity: releaseQty,
      unitCost,
      totalCost: value,
      wacBefore: balance.weightedAvgCost,
      wacAfter: balance.weightedAvgCost,
      quantityBefore: balance.quantityOnHand,
      quantityAfter: balance.quantityOnHand,
      orderId: input.orderId,
      referenceType: 'consignment',
      referenceId: input.consignmentId,
      notes: 'Courier return — damaged, moved to damaged bin',
      performedById: input.performedById,
    });
  }

  const remaining = roundQty(heldRemaining.minus(releaseQty));
  if (remaining.lessThanOrEqualTo(0)) {
    await tx.courierHeldStock.update({ where: { id: held.id }, data: { releasedAt: new Date() } });
  } else {
    await tx.courierHeldStock.update({ where: { id: held.id }, data: { quantity: remaining } });
  }

  return { unitCost, value };
}

/**
 * Remove courier-held stock without returning it to the store — this is what happens
 * when a courier marks a parcel as delivered. The units are gone from custody; COGS was
 * snapshotted at dispatch and is recognised by the accounting service at delivery.
 */
export async function releaseHeldOnDelivery(
  tx: TxClient,
  input: { consignmentId: string; variantId: string; quantity: DecimalLike; performedById?: string },
): Promise<{ quantity: Prisma.Decimal; value: Prisma.Decimal }> {
  const held = await tx.courierHeldStock.findFirst({
    where: { consignmentId: input.consignmentId, variantId: input.variantId, releasedAt: null },
  });
  if (!held) return { quantity: new Decimal(0), value: new Decimal(0) };
  const qty = roundQty(toDecimal(input.quantity));
  const releaseQty = qty.greaterThan(held.quantity) ? held.quantity : qty;
  const value = roundMoney(releaseQty.times(held.unitCost));
  const remaining = roundQty(held.quantity.minus(releaseQty));
  await tx.courierHeldStock.update({
    where: { id: held.id },
    data: remaining.isZero() ? { releasedAt: new Date(), quantity: 0 } : { quantity: remaining },
  });
  return { quantity: releaseQty, value };
}

// ---------------------------------------------------------------------------------
// Adjustments, transfers, production
// ---------------------------------------------------------------------------------

export interface AdjustmentInput {
  storeId: string;
  variantId: string;
  quantity: DecimalLike;
  bin: Exclude<InventoryBin, 'RESERVED'>;
  reason: 'DAMAGE' | 'LOSS' | 'THEFT' | 'EXPIRY' | 'FOUND' | 'DATA_CORRECTION' | 'SUPPLIER_SHORTAGE' | 'OTHER';
  adjustmentId?: string;
  notes?: string;
  performedById?: string;
  /** Links the movement to the stock-count line that produced it (audit traceability). */
  countLineId?: string;
  /**
   * Overrides the movement's reference fields. Adjustments default to
   * `referenceType: 'adjustment'`; production and other callers pass their own so the
   * ledger records the real business event rather than a generic adjustment.
   */
  referenceType?: string;
  referenceId?: string | null;
  movementType?: InventoryMovementType;
  /**
   * Allow decrementing on-hand below the reserved quantity. Only used by stock counts,
   * where a physical count is authoritative and the resulting negative availability is a
   * genuine finding to be resolved, not a bug to be blocked.
   */
  allowNegative?: boolean;
}

/**
 * Adjust stock out of (or into) a bin. Outbound adjustments value the stock at the
 * current WAC; inbound FOUND/DATA_CORRECTION units are valued at the current WAC (so an
 * adjustment never invents value — a genuine cost correction must use a purchase).
 */
export async function adjustStock(
  tx: TxClient,
  input: AdjustmentInput & { direction: 'IN' | 'OUT' },
): Promise<{ unitCost: Prisma.Decimal; value: Prisma.Decimal }> {
  const balance = await lockBalance(tx, input.storeId, input.variantId);
  const qty = roundQty(toDecimal(input.quantity));
  if (qty.lessThanOrEqualTo(0)) throw AppError.validation('Adjustment quantity must be greater than zero.');
  const unitCost = balance.weightedAvgCost;
  const value = roundMoney(qty.times(unitCost));

  if (input.direction === 'OUT') {
    const availableBinQty =
      input.bin === 'DAMAGED'
        ? balance.quantityDamaged
        : input.bin === 'AWAITING_INSPECTION'
          ? balance.quantityAwaitingInspection
          : balance.quantityOnHand;

    if (qty.greaterThan(availableBinQty)) {
      throw AppError.insufficientStock(
        `Cannot adjust out ${qty.toString()} — only ${availableBinQty.toString()} available in ${input.bin}.`,
      );
    }
    if (
      input.bin === 'ON_HAND' &&
      !input.allowNegative &&
      qty.greaterThan(balance.quantityOnHand.minus(balance.quantityReserved))
    ) {
      throw AppError.insufficientStock('Cannot adjust out stock that is reserved for an order.');
    }
    const newOnHand = input.bin === 'ON_HAND' ? roundQty(balance.quantityOnHand.minus(qty)) : balance.quantityOnHand;
    const newValue =
      input.bin === 'ON_HAND'
        ? roundMoney(balance.inventoryValue.minus(value))
        : balance.inventoryValue;
    await persistBalance(tx, balance.id, {
      quantityOnHand: newOnHand,
      quantityReserved: balance.quantityReserved,
      quantityDamaged:
        input.bin === 'DAMAGED' ? roundQty(balance.quantityDamaged.minus(qty)) : balance.quantityDamaged,
      quantityAwaitingInspection:
        input.bin === 'AWAITING_INSPECTION'
          ? roundQty(balance.quantityAwaitingInspection.minus(qty))
          : balance.quantityAwaitingInspection,
      weightedAvgCost: balance.weightedAvgCost,
      inventoryValue: newValue.isNegative() ? new Decimal(0) : newValue,
    });
    await writeMovement(tx, {
      storeId: input.storeId,
      variantId: input.variantId,
      type: input.movementType ?? (input.bin === 'DAMAGED' ? 'DAMAGE_WRITE_OFF' : 'ADJUSTMENT_OUT'),
      fromBin: input.bin,
      toBin: input.bin,
      quantity: qty,
      unitCost,
      totalCost: value,
      wacBefore: balance.weightedAvgCost,
      wacAfter: balance.weightedAvgCost,
      quantityBefore: input.bin === 'ON_HAND' ? balance.quantityOnHand : availableBinQty,
      quantityAfter: input.bin === 'ON_HAND' ? newOnHand : roundQty(availableBinQty.minus(qty)),
      adjustmentId: input.adjustmentId,
      countLineId: input.countLineId,
      referenceType: input.referenceType ?? 'adjustment',
      referenceId: input.referenceId ?? input.adjustmentId,
      notes: `${input.reason}: ${input.notes ?? ''}`.slice(0, 400),
      performedById: input.performedById,
    });
    return { unitCost, value };
  }

  // IN
  const newOnHand = input.bin === 'ON_HAND' ? roundQty(balance.quantityOnHand.plus(qty)) : balance.quantityOnHand;
  const { newUnitCost, newValue } = computeWeightedAverageCost({
    quantityOnHand: balance.quantityOnHand,
    inventoryValue: balance.inventoryValue,
    receivedQuantity: input.bin === 'ON_HAND' ? qty : 0,
    receivedValue: input.bin === 'ON_HAND' ? value : 0,
  });
  await persistBalance(tx, balance.id, {
    quantityOnHand: newOnHand,
    quantityReserved: balance.quantityReserved,
    quantityDamaged:
      input.bin === 'DAMAGED' ? roundQty(balance.quantityDamaged.plus(qty)) : balance.quantityDamaged,
    weightedAvgCost: input.bin === 'ON_HAND' ? newUnitCost : balance.weightedAvgCost,
    inventoryValue: input.bin === 'ON_HAND' ? newValue : balance.inventoryValue,
  });
  await writeMovement(tx, {
    storeId: input.storeId,
    variantId: input.variantId,
    type: input.movementType ?? 'ADJUSTMENT_IN',
    fromBin: input.bin,
    toBin: input.bin,
    quantity: qty,
    unitCost,
    totalCost: value,
    wacBefore: balance.weightedAvgCost,
    wacAfter: input.bin === 'ON_HAND' ? newUnitCost : balance.weightedAvgCost,
    quantityBefore: balance.quantityOnHand,
    quantityAfter: newOnHand,
    adjustmentId: input.adjustmentId,
    countLineId: input.countLineId,
    referenceType: input.referenceType ?? 'adjustment',
    referenceId: input.referenceId ?? input.adjustmentId,
    notes: `${input.reason}: ${input.notes ?? ''}`.slice(0, 400),
    performedById: input.performedById,
  });
  return { unitCost, value };
}

/** Transfer out of the source store at its WAC; value is preserved for the destination. */
export async function transferOut(
  tx: TxClient,
  input: { storeId: string; variantId: string; quantity: DecimalLike; transferId?: string; performedById?: string },
): Promise<{ unitCost: Prisma.Decimal; value: Prisma.Decimal }> {
  return adjustStock(tx, {
    storeId: input.storeId,
    variantId: input.variantId,
    quantity: input.quantity,
    bin: 'ON_HAND',
    reason: 'DATA_CORRECTION',
    adjustmentId: undefined,
    notes: 'Store transfer out',
    performedById: input.performedById,
    direction: 'OUT',
  });
}

/** Aggregate helper used by the dashboard and the integrity report. */
export async function getStoreAvailability(storeId: string, variantId: string) {
  const balance = await prisma.inventoryBalance.findUnique({
    where: { storeId_variantId: { storeId, variantId } },
  });
  if (!balance) {
    return {
      onHand: new Decimal(0),
      reserved: new Decimal(0),
      held: new Decimal(0),
      available: new Decimal(0),
      unitCost: new Decimal(0),
    };
  }
  const held = await prisma.courierHeldStock.aggregate({
    where: { storeId, variantId, releasedAt: null },
    _sum: { quantity: true },
  });
  const heldQty = roundQty(toDecimal(held._sum.quantity ?? 0));
  const { available } = availableQuantity({
    onHand: balance.quantityOnHand,
    reserved: balance.quantityReserved,
    heldByCourier: new Decimal(0),
  });
  return {
    onHand: toDecimal(balance.quantityOnHand),
    reserved: toDecimal(balance.quantityReserved),
    held: heldQty,
    available,
    unitCost: toDecimal(balance.weightedAvgCost),
  };
}

/** Retry wrapper for MySQL deadlocks (errno 1213 / code P2034). */
export async function withDeadlockRetry<T>(fn: () => Promise<T>, attempts = DEADLOCK_RETRIES): Promise<T> {
  let lastError: unknown;
  for (let i = 0; i < attempts; i++) {
    try {
      return await fn();
    } catch (error) {
      lastError = error;
      const isDeadlock =
        error instanceof Prisma.PrismaClientKnownRequestError && (error.code === 'P2034' || error.message.includes('1213'));
      if (!isDeadlock) throw error;
      logger.warn('inventory.deadlock_retry', { attempt: i + 1 });
      await new Promise((r) => setTimeout(r, 25 * (i + 1)));
    }
  }
  throw lastError;
}
