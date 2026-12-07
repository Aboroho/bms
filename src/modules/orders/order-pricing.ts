import { Prisma } from '@prisma/client';
import { Decimal, roundMoney, roundQty, toDecimal } from '@/lib/formatting/money';
import { allocateOrderDiscount, resolveVariantPricing } from '@/modules/inventory/calculations';
import { AppError } from '@/lib/errors/app-error';

/**
 * Order pricing engine (pure functions).
 *
 * Rules implemented exactly as specified:
 *  - Variant price overrides are independent: an overridden regular price does not force
 *    the discount price, and vice versa. A variant inherits from the product only where
 *    it has no override.
 *  - The discount price is used when it is lower than the regular price.
 *  - Order-level discounts support FIXED and PERCENTAGE and are allocated *proportionally*
 *    across lines using largest-remainder rounding so that the allocation sums exactly.
 *  - Line totals are the authoritative revenue figure (net of all discounts).
 */

export interface PricingLineInput {
  variantId: string;
  productId: string;
  productName: string;
  variantName?: string | null;
  sku: string;
  attributes?: string | null;
  imageUrl?: string | null;
  quantity: string | number;
  basePrice: string;
  baseDiscountPrice?: string | null;
  priceOverride?: string | null;
  discountPriceOverride?: string | null;
  /** Optional manual price for this line (requires orders.discount permission). */
  manualUnitPrice?: string | null;
}

export interface PricedLine {
  variantId: string;
  productId: string;
  productName: string;
  variantName: string | null;
  sku: string;
  attributes: string | null;
  imageUrl: string | null;
  quantity: Prisma.Decimal;
  unitPrice: Prisma.Decimal;
  effectiveUnitPrice: Prisma.Decimal;
  lineDiscountTotal: Prisma.Decimal;
  allocatedOrderDiscount: Prisma.Decimal;
  lineTotal: Prisma.Decimal;
}

export interface PricingInput {
  lines: PricingLineInput[];
  discount?: { type: 'FIXED' | 'PERCENTAGE'; value: string | number } | null;
  deliveryCharge?: string | number;
}

export interface PricingResult {
  lines: PricedLine[];
  subtotal: Prisma.Decimal;
  lineDiscountTotal: Prisma.Decimal;
  orderDiscountTotal: Prisma.Decimal;
  deliveryCharge: Prisma.Decimal;
  grandTotal: Prisma.Decimal;
}

export function priceOrder(input: PricingInput): PricingResult {
  if (!input.lines.length) throw AppError.validation('Add at least one product to the order.');

  const prelim = input.lines.map((line) => {
    const qty = roundQty(toDecimal(line.quantity));
    if (qty.lessThanOrEqualTo(0)) throw AppError.validation(`Quantity for ${line.sku} must be greater than zero.`);
    const pricing = resolveVariantPricing(
      { basePrice: line.basePrice, baseDiscountPrice: line.baseDiscountPrice },
      { priceOverride: line.priceOverride, discountPriceOverride: line.discountPriceOverride },
    );
    const manual = line.manualUnitPrice ? roundMoney(toDecimal(line.manualUnitPrice)) : null;
    if (manual && manual.isNegative()) throw AppError.validation('Manual unit price cannot be negative.');
    const effectiveUnitPrice = manual ?? pricing.effectivePrice;
    const listUnitPrice = manual ?? pricing.regularPrice;
    const lineDiscountTotal = roundMoney(listUnitPrice.minus(effectiveUnitPrice).times(qty));
    const grossLineTotal = roundMoney(effectiveUnitPrice.times(qty));
    return {
      line,
      qty,
      unitPrice: listUnitPrice,
      effectiveUnitPrice: roundMoney(effectiveUnitPrice),
      lineDiscountTotal,
      grossLineTotal,
    };
  });

  const subtotal = roundMoney(prelim.reduce<Prisma.Decimal>((a, l) => a.plus(l.grossLineTotal), new Decimal(0)));
  const lineDiscountTotal = roundMoney(prelim.reduce<Prisma.Decimal>((a, l) => a.plus(l.lineDiscountTotal), new Decimal(0)));

  // ---- order-level discount
  let orderDiscount = new Decimal(0);
  if (input.discount) {
    const value = toDecimal(input.discount.value);
    if (value.isNegative()) throw AppError.validation('Discount cannot be negative.');
    if (input.discount.type === 'PERCENTAGE') {
      if (value.greaterThan(100)) throw AppError.validation('Percentage discount cannot exceed 100%.');
      orderDiscount = roundMoney(subtotal.times(value).dividedBy(100));
    } else {
      orderDiscount = roundMoney(value);
    }
    if (orderDiscount.greaterThan(subtotal)) {
      throw AppError.validation('Discount cannot exceed the order subtotal.');
    }
  }

  const allocations = allocateOrderDiscount(
    orderDiscount,
    prelim.map((p) => p.grossLineTotal),
  );

  const lines: PricedLine[] = prelim.map((p, i) => ({
    variantId: p.line.variantId,
    productId: p.line.productId,
    productName: p.line.productName,
    variantName: p.line.variantName ?? null,
    sku: p.line.sku,
    attributes: p.line.attributes ?? null,
    imageUrl: p.line.imageUrl ?? null,
    quantity: p.qty,
    unitPrice: p.unitPrice,
    effectiveUnitPrice: p.effectiveUnitPrice,
    lineDiscountTotal: p.lineDiscountTotal,
    allocatedOrderDiscount: allocations[i],
    lineTotal: roundMoney(p.grossLineTotal.minus(allocations[i])),
  }));

  const deliveryCharge = roundMoney(toDecimal(input.deliveryCharge ?? 0));
  if (deliveryCharge.isNegative()) throw AppError.validation('Delivery charge cannot be negative.');

  const grandTotal = roundMoney(
    lines.reduce<Prisma.Decimal>((a, l) => a.plus(l.lineTotal), new Decimal(0)).plus(deliveryCharge),
  );

  return {
    lines,
    subtotal,
    lineDiscountTotal,
    orderDiscountTotal: orderDiscount,
    deliveryCharge,
    grandTotal,
  };
}

/**
 * COD charge estimate for a courier order. Kept as a pure calculation so the UI can show
 * the expected fee before submission while the authoritative value comes from settlement.
 */
export function estimateCodCharge(codAmount: string | number, percent: number): Prisma.Decimal {
  return roundMoney(toDecimal(codAmount).times(percent).dividedBy(100));
}
