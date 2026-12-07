import { NextResponse } from 'next/server';
import { requireAuth, hasPermission, storeScope } from '@/lib/auth/context';
import { prisma } from '@/lib/db/prisma';
import { fail } from '@/lib/http/api';

export const dynamic = 'force-dynamic';

interface SearchResult {
  id: string;
  category: string;
  title: string;
  subtitle: string;
  href: string;
}

/**
 * GET /api/search?q=
 *
 * Permission-aware global search. Each entity is queried independently and scoped before the
 * query; a role never learns whether a record exists in a module it cannot read.
 */
export async function GET(request: Request) {
  try {
    const session = await requireAuth();
    const query = (new URL(request.url).searchParams.get('q') ?? '').trim().slice(0, 100);
    if (query.length < 2) return NextResponse.json({ data: [] satisfies SearchResult[] });

    const contains = { contains: query };
    const searches: Array<Promise<SearchResult[]>> = [];

    if (hasPermission(session, 'orders.view')) {
      searches.push(prisma.order.findMany({
        where: {
          ...storeScope(session),
          OR: [
            { orderNumber: contains },
            { customerName: contains },
            { customerPhone: contains },
            { items: { some: { sku: contains } } },
          ],
        },
        select: { id: true, orderNumber: true, customerName: true, customerPhone: true, status: true },
        orderBy: { createdAt: 'desc' },
        take: 6,
      }).then((rows) => rows.map((row) => ({
        id: row.id,
        category: 'Orders',
        title: row.orderNumber,
        subtitle: `${row.customerName} · ${row.customerPhone} · ${row.status.replaceAll('_', ' ')}`,
        href: `/orders/${row.id}`,
      }))));
    }

    if (hasPermission(session, 'customers.view')) {
      searches.push(prisma.customer.findMany({
        where: { OR: [{ name: contains }, { phone: contains }, { code: contains }] },
        select: { id: true, name: true, phone: true, district: true, code: true },
        orderBy: [{ totalOrders: 'desc' }, { name: 'asc' }],
        take: 5,
      }).then((rows) => rows.map((row) => ({
        id: row.id,
        category: 'Customers',
        title: row.name,
        subtitle: `${row.phone}${row.district ? ` · ${row.district}` : ''} · ${row.code}`,
        href: `/customers/${row.id}`,
      }))));
    }

    if (hasPermission(session, 'products.view')) {
      searches.push(prisma.product.findMany({
        where: {
          OR: [
            { name: contains },
            { sku: contains },
            { slug: contains },
            { variants: { some: { OR: [{ sku: contains }, { barcode: contains }, { name: contains }] } } },
          ],
        },
        select: { id: true, name: true, sku: true, status: true },
        orderBy: { name: 'asc' },
        take: 5,
      }).then((rows) => rows.map((row) => ({
        id: row.id,
        category: 'Products',
        title: row.name,
        subtitle: `${row.sku} · ${row.status}`,
        href: `/products/${row.id}`,
      }))));

      searches.push(prisma.productVariant.findMany({
        where: { OR: [{ sku: contains }, { barcode: contains }, { name: contains }] },
        select: { id: true, sku: true, name: true, productId: true, product: { select: { name: true } } },
        orderBy: { sku: 'asc' },
        take: 5,
      }).then((rows) => rows.map((row) => ({
        id: row.id,
        category: 'Products',
        title: row.sku,
        subtitle: `${row.product.name}${row.name ? ` · ${row.name}` : ''}`,
        href: `/products/${row.productId}?variant=${row.id}`,
      }))));
    }

    if (hasPermission(session, 'suppliers.view')) {
      searches.push(prisma.supplier.findMany({
        where: { OR: [{ name: contains }, { code: contains }, { phone: contains }] },
        select: { id: true, name: true, code: true, phone: true },
        orderBy: { name: 'asc' },
        take: 4,
      }).then((rows) => rows.map((row) => ({
        id: row.id,
        category: 'Suppliers',
        title: row.name,
        subtitle: `${row.code}${row.phone ? ` · ${row.phone}` : ''}`,
        href: `/suppliers/${row.id}`,
      }))));
    }

    if (hasPermission(session, 'purchases.view')) {
      searches.push(prisma.purchase.findMany({
        where: { ...storeScope(session), OR: [{ reference: contains }, { supplierInvoiceNo: contains }] },
        select: { id: true, reference: true, supplier: { select: { name: true } }, status: true },
        orderBy: { createdAt: 'desc' },
        take: 4,
      }).then((rows) => rows.map((row) => ({
        id: row.id,
        category: 'Purchases',
        title: row.reference,
        subtitle: `${row.supplier.name} · ${row.status.replaceAll('_', ' ')}`,
        href: `/purchases/${row.id}`,
      }))));
    }

    if (hasPermission(session, 'payments.view')) {
      const accessiblePaymentOrders = session.canAccessAllStores ? undefined : { orderId: { in: session.accessibleStoreIds } };
      searches.push(prisma.courierPayment.findMany({
        where: {
          providerPaymentId: contains,
          ...(accessiblePaymentOrders ? { orders: { some: accessiblePaymentOrders } } : {}),
        },
        select: { id: true, providerPaymentId: true, status: true, grossAmount: true },
        orderBy: { syncedAt: 'desc' },
        take: 4,
      }).then((rows) => rows.map((row) => ({
        id: row.id,
        category: 'Payments',
        title: row.providerPaymentId,
        subtitle: `${row.status.replaceAll('_', ' ')} · BDT ${row.grossAmount.toString()}`,
        href: `/settlements/${row.id}`,
      }))));
    }

    if (hasPermission(session, 'courier.view')) {
      searches.push(prisma.courierConsignment.findMany({
        where: {
          order: storeScope(session),
          OR: [{ consignmentId: contains }, { trackingCode: contains }, { invoiceRef: contains }],
        },
        select: { id: true, consignmentId: true, trackingCode: true, orderId: true, order: { select: { orderNumber: true } } },
        orderBy: { updatedAt: 'desc' },
        take: 4,
      }).then((rows) => rows.map((row) => ({
        id: row.id,
        category: 'Courier',
        title: row.trackingCode ?? row.consignmentId ?? row.order.orderNumber,
        subtitle: `${row.order.orderNumber} · ${row.consignmentId ?? 'Consignment pending'}`,
        href: `/orders/${row.orderId}`,
      }))));
    }

    if (hasPermission(session, 'returns.view')) {
      searches.push(prisma.return.findMany({
        where: { order: storeScope(session), reference: contains },
        select: { id: true, reference: true, status: true, order: { select: { orderNumber: true } } },
        orderBy: { createdAt: 'desc' },
        take: 4,
      }).then((rows) => rows.map((row) => ({
        id: row.id,
        category: 'Returns',
        title: row.reference,
        subtitle: `${row.order.orderNumber} · ${row.status.replaceAll('_', ' ')}`,
        href: `/returns/${row.id}`,
      }))));
    }

    const grouped = await Promise.all(searches);
    return NextResponse.json({ data: grouped.flat() });
  } catch (error) {
    return fail(error, { route: 'GET /api/search' });
  }
}
