import { NextResponse } from 'next/server';
import { requireAuth, hasPermission, assertStoreAccess } from '@/lib/auth/context';
import { prisma } from '@/lib/db/prisma';
import { fail } from '@/lib/http/api';
import { AppError } from '@/lib/errors/app-error';
import { Prisma } from '@prisma/client';
import { Decimal } from '@/lib/formatting/money';

/**
 * GET /api/orders/:id/returnable
 *
 * Returns the lines of an order with their *returnable* quantity — delivered minus
 * everything already returned on any non-rejected return. The client uses this to build
 * the return form; the server re-validates the same arithmetic when the return is saved.
 */
export const dynamic = 'force-dynamic';

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const session = await requireAuth();
    if (!hasPermission(session, 'returns.manage')) throw AppError.forbidden('You do not have access to returns.');

    const { id } = await params;
    const order = await prisma.order.findUnique({
      where: { id },
      include: {
        items: true,
        returnRecords: { include: { items: true } },
        exchanges: { include: { items: true } },
      },
    });
    if (!order) throw AppError.notFound('Order not found.');
    assertStoreAccess(session, order.storeId);

    if (!['DELIVERED', 'PARTIALLY_DELIVERED', 'DISPATCHED', 'RETURN_REQUESTED'].includes(order.status)) {
      throw AppError.validation('Only dispatched or delivered orders can be returned.');
    }

    const returned = new Map<string, Prisma.Decimal>();
    for (const record of order.returnRecords) {
      if (['REJECTED', 'CANCELLED'].includes(record.status)) continue;
      for (const item of record.items) {
        returned.set(item.orderItemId, (returned.get(item.orderItemId) ?? new Decimal(0)).plus(item.quantity));
      }
    }
    for (const exchange of order.exchanges) {
      if (exchange.status === 'CANCELLED') continue;
      for (const item of exchange.items) {
        if (item.direction !== 'IN' || !item.orderItemId) continue;
        returned.set(item.orderItemId, (returned.get(item.orderItemId) ?? new Decimal(0)).plus(item.quantity));
      }
    }

    const data = {
      id: order.id,
      orderNumber: order.orderNumber,
      customerName: order.customerName,
      items: order.items
        .map((item) => {
          const alreadyReturned = returned.get(item.id) ?? new Decimal(0);
          const returnable = Decimal.max(item.deliveredQuantity.minus(alreadyReturned), new Decimal(0));
          return {
            id: item.id,
            productName: item.productName,
            sku: item.sku,
            attributesSnapshot: item.attributesSnapshot,
            deliveredQuantity: item.deliveredQuantity.toString(),
            alreadyReturned: alreadyReturned.toString(),
            returnableQuantity: returnable.toString(),
            unitPrice: item.effectiveUnitPrice.toString(),
            lineTotal: item.lineTotal.toString(),
          };
        })
        .filter((item) => Number(item.returnableQuantity) > 0),
    };

    return NextResponse.json({ data });
  } catch (error) {
    return fail(error, { route: 'GET /api/orders/:id/returnable' });
  }
}
