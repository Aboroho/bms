import { NextResponse } from 'next/server';
import { requireAuth, hasPermission, assertStoreAccess } from '@/lib/auth/context';
import { prisma } from '@/lib/db/prisma';
import { fail } from '@/lib/http/api';
import { AppError } from '@/lib/errors/app-error';
import { eligibleDeliveredQuantity } from '@/modules/orders/line-status-service';

/** GET /api/orders/:id/returnable — eligible delivered quantity portions for the return dialog. */
export const dynamic = 'force-dynamic';

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const session = await requireAuth();
    if (!hasPermission(session, 'returns.initiate')) throw AppError.forbidden('You do not have access to returns.');
    const { id } = await params;
    const order = await prisma.order.findUnique({
      where: { id },
      include: { items: { include: { statusPortions: true } } },
    });
    if (!order) throw AppError.notFound('Order not found.');
    assertStoreAccess(session, order.storeId);
    if (!['DELIVERED', 'PARTIALLY_DELIVERED'].includes(order.status)) {
      throw AppError.validation('Only delivered or partially delivered orders can be returned.');
    }
    const data = {
      id: order.id,
      orderNumber: order.orderNumber,
      customerName: order.customerName,
      items: order.items.map((item) => ({
        id: item.id,
        productName: item.productName,
        sku: item.sku,
        attributesSnapshot: item.attributesSnapshot,
        deliveredQuantity: item.deliveredQuantity.toString(),
        returnableQuantity: eligibleDeliveredQuantity(item.statusPortions).toString(),
        unitPrice: item.effectiveUnitPrice.toString(),
        lineTotal: item.lineTotal.toString(),
      })).filter((item) => Number(item.returnableQuantity) > 0),
    };
    return NextResponse.json({ data });
  } catch (error) {
    return fail(error, { route: 'GET /api/orders/:id/returnable' });
  }
}
