import { NextResponse } from 'next/server';
import { requireAuth, hasPermission, assertStoreAccess } from '@/lib/auth/context';
import { prisma } from '@/lib/db/prisma';
import { fail } from '@/lib/http/api';
import { AppError } from '@/lib/errors/app-error';
import { eligibleDeliveredQuantity } from '@/modules/orders/line-status-service';

/** GET /api/orders/:id/exchangeable — eligible original quantities for a normal exchange order. */
export const dynamic = 'force-dynamic';

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const session = await requireAuth();
    if (!hasPermission(session, 'orders.create') || !hasPermission(session, 'returns.initiate')) throw AppError.forbidden('You do not have access to exchanges.');
    const { id } = await params;
    const order = await prisma.order.findUnique({ where: { id }, include: { items: { include: { statusPortions: true } } } });
    if (!order) throw AppError.notFound('Order not found.');
    assertStoreAccess(session, order.storeId);
    if (!['DELIVERED', 'PARTIALLY_DELIVERED'].includes(order.status)) throw AppError.validation('Only delivered or partially delivered orders can be exchanged.');
    return NextResponse.json({
      data: {
        id: order.id,
        orderNumber: order.orderNumber,
        customerName: order.customerName,
        storeId: order.storeId,
        orderType: order.orderType,
        items: order.items.map((item) => ({
          id: item.id,
          variantId: item.variantId,
          productName: item.productName,
          sku: item.sku,
          attributesSnapshot: item.attributesSnapshot,
          deliveredQuantity: item.deliveredQuantity.toString(),
          returnableQuantity: eligibleDeliveredQuantity(item.statusPortions).toString(),
          unitPrice: item.effectiveUnitPrice.toString(),
        })).filter((item) => Number(item.returnableQuantity) > 0),
      },
    });
  } catch (error) {
    return fail(error, { route: 'GET /api/orders/:id/exchangeable' });
  }
}
