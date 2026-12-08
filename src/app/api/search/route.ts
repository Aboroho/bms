import { NextResponse } from 'next/server';
import { requireAuth, hasPermission } from '@/lib/auth/context';
import { prisma } from '@/lib/db/prisma';
import { AppError } from '@/lib/errors/app-error';
import { fail } from '@/lib/http/api';

export const dynamic = 'force-dynamic';

/** Permission- and store-scoped global search for operational records. */
export async function GET(request: Request) {
  try {
    const session = await requireAuth();
    const query = new URL(request.url).searchParams.get('q')?.trim() ?? '';
    if (query.length < 2) return NextResponse.json({ data: [] });

    const storeScope = session.activeStoreId
      ? { storeId: session.activeStoreId }
      : session.canAccessAllStores
        ? {}
        : { storeId: { in: session.accessibleStoreIds } };
    const data: Array<{ id: string; label: string; detail: string; type: string; href: string }> = [];
    const add = (rows: Array<{ id: string; label: string; detail: string; type: string; href: string }>) => data.push(...rows);

    if (hasPermission(session, 'orders.view')) {
      const orders = await prisma.order.findMany({
        where: {
          ...storeScope,
          OR: [
            { orderNumber: { contains: query } },
            { customerName: { contains: query } },
            { customerPhone: { contains: query } },
            { consignment: { trackingCode: { contains: query } } },
          ],
        },
        take: 5,
        orderBy: { createdAt: 'desc' },
        select: { id: true, orderNumber: true, customerName: true, customerPhone: true, status: true },
      });
      add(orders.map((order) => ({
        id: order.id,
        label: order.orderNumber,
        detail: `${order.customerName} · ${order.customerPhone} · ${order.status.replaceAll('_', ' ').toLowerCase()}`,
        type: 'Order',
        href: `/orders/${order.id}`,
      })));
    }

    if (hasPermission(session, 'products.view')) {
      const products = await prisma.product.findMany({
        where: {
          OR: [
            { name: { contains: query } },
            { sku: { contains: query } },
            { variants: { some: { sku: { contains: query } } } },
            { variants: { some: { barcode: { contains: query } } } },
          ],
        },
        take: 5,
        orderBy: { name: 'asc' },
        select: { id: true, name: true, sku: true },
      });
      add(products.map((product) => ({ id: product.id, label: product.name, detail: `Base SKU ${product.sku}`, type: 'Product', href: `/products/${product.id}` })));
    }

    if (hasPermission(session, 'customers.view')) {
      const customers = await prisma.customer.findMany({
        where: { OR: [{ name: { contains: query } }, { phone: { contains: query } }, { altPhone: { contains: query } }] },
        take: 5,
        orderBy: { updatedAt: 'desc' },
        select: { id: true, name: true, phone: true, district: true },
      });
      add(customers.map((customer) => ({ id: customer.id, label: customer.name, detail: `${customer.phone}${customer.district ? ` · ${customer.district}` : ''}`, type: 'Customer', href: `/customers/${customer.id}` })));
    }

    if (hasPermission(session, 'suppliers.view')) {
      const suppliers = await prisma.supplier.findMany({
        where: { OR: [{ name: { contains: query } }, { phone: { contains: query } }, { contactPerson: { contains: query } }] },
        take: 4,
        orderBy: { name: 'asc' },
        select: { id: true, name: true, phone: true },
      });
      add(suppliers.map((supplier) => ({ id: supplier.id, label: supplier.name, detail: supplier.phone ?? 'Supplier', type: 'Supplier', href: `/suppliers/${supplier.id}` })));
    }

    if (hasPermission(session, 'purchases.view')) {
      const purchases = await prisma.purchase.findMany({
        where: { ...storeScope, reference: { contains: query } },
        take: 4,
        orderBy: { createdAt: 'desc' },
        select: { id: true, reference: true, supplier: { select: { name: true } } },
      });
      add(purchases.map((purchase) => ({ id: purchase.id, label: purchase.reference, detail: purchase.supplier.name, type: 'Purchase', href: `/purchases/${purchase.id}` })));
    }

    if (hasPermission(session, 'payments.view')) {
      const accessibleOrders = session.canAccessAllStores
        ? undefined
        : await prisma.order.findMany({ where: storeScope, select: { id: true } }).then((orders) => orders.map((order) => order.id));
      const payments = await prisma.courierPayment.findMany({
        where: {
          providerPaymentId: { contains: query },
          ...(accessibleOrders ? { orders: { some: { OR: [{ orderId: { in: accessibleOrders } }, { matchedOrderId: { in: accessibleOrders } }] } } } : {}),
        },
        take: 4,
        orderBy: { createdAt: 'desc' },
        select: { id: true, providerPaymentId: true, status: true, netAmount: true },
      });
      add(payments.map((payment) => ({ id: payment.id, label: payment.providerPaymentId, detail: `${payment.status.replaceAll('_', ' ').toLowerCase()} · BDT ${payment.netAmount.toFixed(2)}`, type: 'Payment', href: `/settlements/${payment.id}` })));
    }

    if (hasPermission(session, 'returns.view')) {
      const returns = await prisma.return.findMany({
        where: { ...storeScope, reference: { contains: query } },
        take: 3,
        orderBy: { createdAt: 'desc' },
        select: { id: true, orderId: true, reference: true, status: true, order: { select: { orderNumber: true } } },
      });
      add(returns.map((record) => ({ id: record.id, label: record.reference, detail: `${record.order.orderNumber} · ${record.status.toLowerCase()}`, type: 'Return', href: `/orders/${record.orderId}` })));
    }

    return NextResponse.json({ data: data.slice(0, 20) });
  } catch (error) {
    if (error instanceof AppError && error.code === 'FORBIDDEN') return fail(error, { route: 'GET /api/search' });
    return fail(error, { route: 'GET /api/search' });
  }
}
