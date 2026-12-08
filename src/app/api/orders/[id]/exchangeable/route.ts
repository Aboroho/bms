import { NextResponse } from 'next/server';
import { requireAuth, hasPermission, assertStoreAccess } from '@/lib/auth/context';
import { prisma } from '@/lib/db/prisma';
import { fail } from '@/lib/http/api';
import { AppError } from '@/lib/errors/app-error';
import { Prisma } from '@prisma/client';
import { Decimal } from '@/lib/formatting/money';

/**
 * GET /api/orders/:id/exchangeable
 *
 * The order as an exchange sees it: lines with a returnable quantity and the price the customer
 * actually paid for each, so the counter can see the returned value before choosing a
 * replacement. Deliberately a separate endpoint from `returnable`: an exchange also needs the
 * order's store (for availability) and the channel, and mixing the two invites one form to use
 * the other's assumptions.
 */
export const dynamic = 'force-dynamic';

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const session = await requireAuth();
    if (!hasPermission(session, ['returns.manage', 'exchanges.manage'])) throw AppError.forbidden('You do not have access to exchanges.');

    const { id } = await params;
    const order = await prisma.order.findUnique({
      where: { id },
      include: { items: true, returnRecords: { include: { items: true } }, exchanges: { include: { items: true } } },
    });
    if (!order) throw AppError.notFound('Order not found.');
    assertStoreAccess(session, order.storeId);

    if (!['DELIVERED', 'PARTIALLY_DELIVERED', 'RETURN_REQUESTED'].includes(order.status)) {
      throw AppError.validation('Only delivered orders with returnable quantities can be exchanged.');
    }

    const alreadyReturned = new Map<string, Prisma.Decimal>();
    for (const record of order.returnRecords) {
      if (['REJECTED', 'CANCELLED'].includes(record.status)) continue;
      for (const item of record.items) {
        alreadyReturned.set(item.orderItemId, (alreadyReturned.get(item.orderItemId) ?? new Decimal(0)).plus(item.quantity));
      }
    }
    for (const exchange of order.exchanges) {
      if (exchange.status === 'CANCELLED') continue;
      for (const item of exchange.items) {
        if (item.direction !== 'IN' || !item.orderItemId) continue;
        alreadyReturned.set(item.orderItemId, (alreadyReturned.get(item.orderItemId) ?? new Decimal(0)).plus(item.quantity));
      }
    }

    return NextResponse.json({
      data: {
        id: order.id,
        orderNumber: order.orderNumber,
        customerName: order.customerName,
        storeId: order.storeId,
        orderType: order.orderType,
        items: order.items
          .map((item) => {
            const returned = alreadyReturned.get(item.id) ?? new Decimal(0);
            const returnable = Decimal.max(item.deliveredQuantity.minus(returned), new Decimal(0));
            return {
              id: item.id,
              variantId: item.variantId,
              productName: item.productName,
              sku: item.sku,
              attributesSnapshot: item.attributesSnapshot,
              deliveredQuantity: item.deliveredQuantity.toString(),
              returnableQuantity: returnable.toString(),
              // What the customer paid per unit, including their share of any order discount.
              unitPrice: item.quantity.isZero()
                ? item.effectiveUnitPrice.toString()
                : Decimal.max(
                    item.effectiveUnitPrice.minus(item.allocatedOrderDiscount.dividedBy(item.quantity)),
                    new Decimal(0),
                  ).toFixed(2),
            };
          })
          .filter((item) => Number(item.returnableQuantity) > 0),
      },
    });
  } catch (error) {
    return fail(error, { route: 'GET /api/orders/:id/exchangeable' });
  }
}
