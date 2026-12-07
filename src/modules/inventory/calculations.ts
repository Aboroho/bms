import { Prisma } from '@prisma/client';
import { Decimal, roundCost, roundMoney, roundQty, toDecimal, type DecimalLike } from '@/lib/formatting/money';

/**
 * Pure inventory/valuation calculations.
 *
 * These functions contain no database access so they can be unit-tested directly and
 * reasoned about in isolation. The inventory service composes them inside transactions.
 */

export interface WeightedCostInput {
  quantityOnHand: DecimalLike;
  inventoryValue: DecimalLike;
  receivedQuantity: DecimalLike;
  /** Total landed value of the incoming goods (already includes allocated charges). */
  receivedValue: DecimalLike;
}

export interface WeightedCostResult {
  newQuantity: Prisma.Decimal;
  newValue: Prisma.Decimal;
  newUnitCost: Prisma.Decimal;
}

/**
 * Weighted average cost update on receipt.
 *
 *   newValue  = existingValue + receivedValue
 *   newQty    = existingQty + receivedQty
 *   newUnitCost = newValue / newQty        (0 when newQty is 0)
 *
 * The unit cost is kept at 4 decimals; the *value* is the authoritative figure that the
 * accounting ledger and valuation report use, so rounding of the unit cost never leaks
 * into the financial statements.
 */
export function computeWeightedAverageCost(input: WeightedCostInput): WeightedCostResult {
  const existingQty = roundQty(toDecimal(input.quantityOnHand));
  const existingValue = roundMoney(toDecimal(input.inventoryValue));
  const receivedQty = roundQty(toDecimal(input.receivedQuantity));
  const receivedValue = roundMoney(toDecimal(input.receivedValue));

  const newQuantity = roundQty(existingQty.plus(receivedQty));
  const newValue = roundMoney(existingValue.plus(receivedValue));
  const newUnitCost = newQuantity.isZero() ? new Decimal(0) : roundCost(newValue.dividedBy(newQuantity));

  return { newQuantity, newValue, newUnitCost };
}

/**
 * Outbound valuation. Uses the *current* weighted average cost of the store — the cost
 * basis is captured on the order line when the goods are dispatched/delivered so later
 * receipts cannot retroactively change historical COGS.
 */
export function computeOutboundCost(quantity: DecimalLike, unitCost: DecimalLike): Prisma.Decimal {
  return roundMoney(roundQty(toDecimal(quantity)).times(toDecimal(unitCost)));
}

/** On-hand value given quantity & WAC (used when the stored value needs rebuilding). */
export function valueAtCost(quantity: DecimalLike, unitCost: DecimalLike): Prisma.Decimal {
  return roundMoney(roundQty(toDecimal(quantity)).times(toDecimal(unitCost)));
}

export interface StockAvailability {
  onHand: DecimalLike;
  reserved: DecimalLike;
  heldByCourier: DecimalLike;
}

/**
 * Available-to-sell quantity.
 *
 *   available = onHand - reserved - heldByCourier
 *
 * `heldByCourier` is tracked in courier_held_stock; dispatched units leave onHand, so a
 * consignment that is still in transit does not reduce available twice. The function
 * guards against negative results caused by historical data drift and reports it.
 */
export function availableQuantity(input: StockAvailability): { available: Prisma.Decimal; inconsistent: boolean } {
  const available = roundQty(
    toDecimal(input.onHand).minus(toDecimal(input.reserved)).minus(toDecimal(input.heldByCourier)),
  );
  if (available.isNegative()) return { available: new Decimal(0), inconsistent: true };
  return { available, inconsistent: false };
}

/**
 * Split a requested quantity into "reservable now" and "outstanding".
 * Orders reserve everything they can and hold the remainder — the order as a whole is
 * moved to ON_HOLD, but partial reservations are kept so stock is not lost to later
 * orders (SRS requirement: reserve all available quantities).
 */
export function splitReservation(requested: DecimalLike, available: DecimalLike): {
  reservable: Prisma.Decimal;
  outstanding: Prisma.Decimal;
} {
  const req = roundQty(toDecimal(requested));
  const avail = roundQty(toDecimal(available));
  if (avail.greaterThanOrEqualTo(req)) {
    return { reservable: req, outstanding: new Decimal(0) };
  }
  const reservable = avail.isNegative() ? new Decimal(0) : avail;
  return { reservable, outstanding: roundQty(req.minus(reservable)) };
}

/**
 * Landed cost allocation for purchase lines.
 *
 * Charges (transport, duty, handling) are distributed across lines in proportion to
 * line subtotal (after line discounts), using largest-remainder rounding so that the sum
 * of allocated charges equals the total charge exactly.
 */
export function allocateLandedCharges(
  lines: Array<{ quantity: DecimalLike; unitCost: DecimalLike; discount?: DecimalLike }>,
  totalCharges: DecimalLike,
): Array<{ lineSubtotal: Prisma.Decimal; allocatedCharge: Prisma.Decimal; landedUnitCost: Prisma.Decimal; landedValue: Prisma.Decimal }> {
  const charges = roundMoney(toDecimal(totalCharges));
  const subtotals = lines.map((l) =>
    roundMoney(roundQty(toDecimal(l.quantity)).times(toDecimal(l.unitCost)).minus(toDecimal(l.discount ?? 0))),
  );
  const sumSubtotals = subtotals.reduce<Prisma.Decimal>((a, b) => a.plus(b), new Decimal(0));

  const allocations: Prisma.Decimal[] = [];
  if (charges.isZero() || subtotals.length === 0) {
    subtotals.forEach(() => allocations.push(new Decimal(0)));
  } else if (sumSubtotals.isZero()) {
    // Even split, remainder to the first line(s)
    const base = charges.dividedBy(subtotals.length).toDecimalPlaces(2, Prisma.Decimal.ROUND_DOWN);
    let remainder = charges.minus(base.times(subtotals.length));
    for (let i = 0; i < subtotals.length; i++) {
      let part = base;
      if (remainder.greaterThan(0)) {
        part = part.plus('0.01');
        remainder = remainder.minus('0.01');
      }
      allocations.push(roundMoney(part));
    }
  } else {
    const exact = subtotals.map((s) => charges.times(s).dividedBy(sumSubtotals));
    const floored = exact.map((v) => v.toDecimalPlaces(2, Prisma.Decimal.ROUND_DOWN));
    let remainder = charges.minus(floored.reduce<Prisma.Decimal>((a, b) => a.plus(b), new Decimal(0)));
    const order = exact
      .map((v, i) => ({ i, frac: v.minus(floored[i]) }))
      .sort((a, b) => (b.frac.greaterThan(a.frac) ? 1 : b.frac.equals(a.frac) ? a.i - b.i : -1));
    let k = 0;
    while (!remainder.isZero() && k < order.length * 200) {
      const target = order[k % order.length].i;
      floored[target] = floored[target].plus('0.01');
      remainder = remainder.minus('0.01');
      k++;
    }
    floored.forEach((v) => allocations.push(roundMoney(v)));
  }

  return lines.map((line, i) => {
    const qty = roundQty(toDecimal(line.quantity));
    const landedValue = roundMoney(subtotals[i].plus(allocations[i]));
    const landedUnitCost = qty.isZero() ? new Decimal(0) : roundCost(landedValue.dividedBy(qty));
    return { lineSubtotal: subtotals[i], allocatedCharge: allocations[i], landedUnitCost, landedValue };
  });
}

/**
 * Proportional allocation of an order-level discount across order lines, weighting by
 * line total after any line-level discount. Largest-remainder rounding guarantees the
 * allocated discounts sum exactly to the order discount.
 */
export function allocateOrderDiscount(orderDiscount: DecimalLike, lineTotals: DecimalLike[]): Prisma.Decimal[] {
  const discount = roundMoney(toDecimal(orderDiscount));
  const weights = lineTotals.map((t) => toDecimal(t));
  const weightSum = weights.reduce<Prisma.Decimal>((a, b) => a.plus(b), new Decimal(0));
  if (weights.length === 0) return [];
  if (discount.isZero()) return weights.map(() => new Decimal(0));

  if (weightSum.isZero()) {
    const base = discount.dividedBy(weights.length).toDecimalPlaces(2, Prisma.Decimal.ROUND_DOWN);
    let remainder = discount.minus(base.times(weights.length));
    return weights.map(() => {
      let part = base;
      if (remainder.greaterThan(0)) {
        part = part.plus('0.01');
        remainder = remainder.minus('0.01');
      }
      return roundMoney(part);
    });
  }

  const exact = weights.map((w) => discount.times(w).dividedBy(weightSum));
  const floored = exact.map((v) => v.toDecimalPlaces(2, Prisma.Decimal.ROUND_DOWN));
  let remainder = discount.minus(floored.reduce<Prisma.Decimal>((a, b) => a.plus(b), new Decimal(0)));
  const order = exact
    .map((v, i) => ({ i, frac: v.minus(floored[i]) }))
    .sort((a, b) => (b.frac.greaterThan(a.frac) ? 1 : b.frac.equals(a.frac) ? a.i - b.i : -1));
  let k = 0;
  while (!remainder.isZero() && k < order.length * 200) {
    floored[order[k % order.length].i] = floored[order[k % order.length].i].plus('0.01');
    remainder = remainder.minus('0.01');
    k++;
  }
  return floored.map((v) => roundMoney(v));
}

/** Resolve which price a variant sells at, honouring independent overrides. */
export function resolveVariantPricing(product: {
  basePrice: DecimalLike;
  baseDiscountPrice?: DecimalLike | null;
}, variant?: {
  priceOverride?: DecimalLike | null;
  discountPriceOverride?: DecimalLike | null;
} | null): { regularPrice: Prisma.Decimal; discountPrice: Prisma.Decimal | null; effectivePrice: Prisma.Decimal } {
  const regularPrice = roundMoney(toDecimal(variant?.priceOverride ?? product.basePrice));
  const discountRaw = variant?.discountPriceOverride ?? product.baseDiscountPrice ?? null;
  const discountPrice = discountRaw === null || discountRaw === undefined ? null : roundMoney(toDecimal(discountRaw));
  const effectivePrice = discountPrice !== null && discountPrice.lessThan(regularPrice) ? discountPrice : regularPrice;
  return { regularPrice, discountPrice, effectivePrice };
}

/**
 * Refund eligibility for a returned quantity.
 *
 * Eligibility is based on what the customer actually paid for the line: after the
 * line-level discount and its proportional share of the order-level discount.
 *   eligible = returnedQty * (lineTotal / orderedQty)
 * Capped so the sum of all refunds for an order can never exceed the paid amount.
 */
export function computeRefundEligibility(params: {
  orderedQty: DecimalLike;
  lineTotal: DecimalLike;
  alreadyReturnedQty: DecimalLike;
  returnQty: DecimalLike;
  orderPaidTotal: DecimalLike;
  alreadyRefundedTotal: DecimalLike;
}): { unitRefund: Prisma.Decimal; refundAmount: Prisma.Decimal; remainingEligible: Prisma.Decimal } {
  const ordered = roundQty(toDecimal(params.orderedQty));
  const qty = roundQty(toDecimal(params.returnQty));
  const lineTotal = roundMoney(toDecimal(params.lineTotal));
  const unitRefund = ordered.isZero() ? new Decimal(0) : roundMoney(lineTotal.dividedBy(ordered));
  const requested = roundMoney(unitRefund.times(qty));
  const remainingOrder = roundMoney(toDecimal(params.orderPaidTotal).minus(toDecimal(params.alreadyRefundedTotal)));
  const refundAmount = requested.greaterThan(remainingOrder) ? (remainingOrder.isNegative() ? new Decimal(0) : remainingOrder) : requested;
  return { unitRefund, refundAmount, remainingEligible: remainingOrder.isNegative() ? new Decimal(0) : remainingOrder };
}

/** Courier deduction arithmetic for a COD settlement line. */
export function courierDeductions(input: {
  collectedAmount: DecimalLike;
  codCharge?: DecimalLike;
  deliveryCharge?: DecimalLike;
  otherDeduction?: DecimalLike;
}): { total: Prisma.Decimal; net: Prisma.Decimal } {
  const total = roundMoney(
    toDecimal(input.codCharge ?? 0).plus(toDecimal(input.deliveryCharge ?? 0)).plus(toDecimal(input.otherDeduction ?? 0)),
  );
  const net = roundMoney(toDecimal(input.collectedAmount).minus(total));
  return { total, net };
}
