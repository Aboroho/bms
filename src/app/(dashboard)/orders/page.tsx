import type { Metadata } from 'next';
import Link from 'next/link';
import { Download, Plus, ShoppingCart } from 'lucide-react';
import { PageHeader } from '@/components/shared/page-header';
import { SearchInput } from '@/components/shared/search-input';
import { FilterSelect } from '@/components/shared/filter-select';
import { Pagination } from '@/components/shared/pagination';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { EmptyState } from '@/components/ui/empty-state';
import { hasPermission, requirePermission } from '@/lib/auth/context';
import { prisma } from '@/lib/db/prisma';
import { ORDER_STATUSES } from '@/modules/orders/status-machine';
import { DEFAULT_PAGE_SIZE, getEnum, getInt, getString, pageToSkip } from '@/lib/http/params';
import type { Prisma } from '@prisma/client';
import { OrderTable, type OrderListRow } from '@/components/orders/order-table';

export const metadata: Metadata = { title: 'Orders' };
export const dynamic = 'force-dynamic';

const PAYMENT_FILTERS = [
  'UNPAID',
  'PARTIALLY_PAID',
  'PAID',
  'COD_PENDING',
  'COD_COLLECTED_UNSETTLED',
  'COD_SETTLED',
  'REFUND_PENDING',
  'PARTIALLY_REFUNDED',
  'REFUNDED',
] as const;

const INVENTORY_FILTERS = ['NOT_ALLOCATED', 'PARTIALLY_RESERVED', 'RESERVED', 'DISPATCHED', 'RELEASED', 'RESTOCKED'] as const;

export default async function OrdersPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const session = await requirePermission('orders.view');
  const params = await searchParams;

  const page = getInt(params, 'page', 1, { min: 1 });
  const pageSize = DEFAULT_PAGE_SIZE;
  const query = getString(params, 'q');
  const status = getEnum(params, 'status', ORDER_STATUSES as readonly string[]);
  const paymentStatus = getEnum(params, 'payment', PAYMENT_FILTERS);
  const inventoryStatus = getEnum(params, 'inventory', INVENTORY_FILTERS);
  const orderType = getEnum(params, 'type', ['ONLINE', 'IN_STORE', 'PREORDER', 'EXCHANGE'] as const);
  const storeFilter = getString(params, 'store');
  const from = getString(params, 'from');
  const to = getString(params, 'to');
  const sort = getEnum(params, 'sort', ['newest', 'oldest', 'total_desc', 'total_asc'] as const) ?? 'newest';

  const storeIds = session.canAccessAllStores
    ? undefined
    : session.accessibleStoreIds;

  const where: Prisma.OrderWhereInput = {
    ...(storeFilter ? { storeId: storeFilter } : session.activeStoreId ? { storeId: session.activeStoreId } : {}),
    ...(storeIds && !storeFilter ? { storeId: { in: storeIds } } : {}),
    ...(status ? { status: status as never } : {}),
    ...(paymentStatus ? { paymentStatus: paymentStatus as never } : {}),
    ...(inventoryStatus ? { inventoryStatus: inventoryStatus as never } : {}),
    ...(orderType ? { orderType } : {}),
    ...(from || to
      ? {
          createdAt: {
            ...(from ? { gte: new Date(from) } : {}),
            ...(to ? { lte: new Date(`${to}T23:59:59.999Z`) } : {}),
          },
        }
      : {}),
    ...(query
      ? {
          OR: [
            { orderNumber: { contains: query } },
            { customerName: { contains: query } },
            { customerPhone: { contains: query } },
            { consignment: { trackingCode: { contains: query } } },
          ],
        }
      : {}),
  };

  const [total, orders, counts] = await Promise.all([
    prisma.order.count({ where }),
    prisma.order.findMany({
      where,
      orderBy: sort === 'oldest' ? { createdAt: 'asc' } : sort === 'total_desc' ? { grandTotal: 'desc' } : sort === 'total_asc' ? { grandTotal: 'asc' } : { createdAt: 'desc' },
      skip: pageToSkip(page, pageSize),
      take: pageSize,
      select: {
        id: true,
        orderNumber: true,
        customerName: true,
        customerPhone: true,
        status: true,
        paymentStatus: true,
        inventoryStatus: true,
        courierStatus: true,
        orderType: true,
        grandTotal: true,
        paidTotal: true,
        expectedCod: true,
        actualCodCollected: true,
        shippingAddress: true,
        shippingArea: true,
        shippingCity: true,
        createdAt: true,
        deliveredAt: true,
        store: { select: { name: true, code: true } },
        _count: { select: { items: true, returnRecords: true } },
        items: { select: { id: true, productName: true, sku: true, attributesSnapshot: true, quantity: true, lineTotal: true, statusPortions: { select: { quantity: true, status: true, statusSource: true } } } },
        referenceOrder: { select: { id: true, orderNumber: true } },
        consignment: { select: { trackingCode: true, provider: true, state: true } },
      },
    }),
    prisma.order.groupBy({
      by: ['status'],
      where: session.activeStoreId ? { storeId: session.activeStoreId } : storeIds ? { storeId: { in: storeIds } } : {},
      _count: { _all: true },
    }),
  ]);

  const countMap = new Map(counts.map((c) => [c.status, c._count._all]));
  const pageCount = Math.max(1, Math.ceil(total / pageSize));

  const statusOptions = ORDER_STATUSES.filter((value) => !['DRAFT', 'PENDING'].includes(value) || countMap.has(value)).map((value) => ({
    value,
    label: `${value.replaceAll('_', ' ').toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase())} (${countMap.get(value) ?? 0})`,
  }));

  const orderRows: OrderListRow[] = orders.map((order) => ({
    id: order.id,
    orderNumber: order.orderNumber,
    customerName: order.customerName,
    customerPhone: order.customerPhone,
    status: order.status,
    paymentStatus: order.paymentStatus,
    inventoryStatus: order.inventoryStatus,
    orderType: order.orderType,
    grandTotal: order.grandTotal.toString(),
    paidTotal: order.paidTotal.toString(),
    expectedCod: order.expectedCod.toString(),
    actualCodCollected: order.actualCodCollected.toString(),
    createdAt: order.createdAt.toISOString(),
    deliveredAt: order.deliveredAt?.toISOString() ?? null,
    shippingAddress: order.shippingAddress,
    shippingArea: order.shippingArea,
    shippingCity: order.shippingCity,
    store: order.store,
    itemCount: order._count.items,
    returnCount: order._count.returnRecords,
    referenceOrder: order.referenceOrder,
    consignment: order.consignment,
    items: order.items.map((item) => ({
      id: item.id,
      productName: item.productName,
      sku: item.sku,
      attributesSnapshot: item.attributesSnapshot,
      quantity: item.quantity.toString(),
      lineTotal: item.lineTotal.toString(),
      statusPortions: item.statusPortions.map((portion) => ({ quantity: portion.quantity.toString(), status: portion.status, statusSource: portion.statusSource })),
    })),
  }));

  return (
    <div className="space-y-4">
      <PageHeader
        title="Orders"
        description="Every sale, its stock allocation and courier state in one place."
        breadcrumbs={[{ label: 'Dashboard', href: '/dashboard' }, { label: 'Orders' }]}
        actions={
          <>
            {hasPermission(session, 'reports.export') ? (
              <Button asChild variant="outline" size="sm">
                <a href={`/api/orders/export?${new URLSearchParams(Object.entries(params).filter(([, v]) => typeof v === 'string') as [string, string][]).toString()}`}>
                  <Download className="size-4" /> Export
                </a>
              </Button>
            ) : null}
            {hasPermission(session, 'orders.create') ? (
              <Button asChild size="sm">
                <Link href="/orders/new">
                  <Plus className="size-4" /> New order
                </Link>
              </Button>
            ) : null}
          </>
        }
      />

      <div className="flex flex-wrap items-center gap-2">
        {[
          { label: 'All', value: undefined, count: Array.from(countMap.values()).reduce((a, b) => a + b, 0) },
          { label: 'Pending', value: 'PENDING', count: countMap.get('PENDING') ?? 0 },
          { label: 'On hold', value: 'ON_HOLD', count: countMap.get('ON_HOLD') ?? 0 },
          { label: 'Confirmed', value: 'CONFIRMED', count: countMap.get('CONFIRMED') ?? 0 },
          { label: 'Dispatched', value: 'DISPATCHED', count: countMap.get('DISPATCHED') ?? 0 },
          { label: 'Partially delivered', value: 'PARTIALLY_DELIVERED', count: countMap.get('PARTIALLY_DELIVERED') ?? 0 },
          { label: 'Delivered', value: 'DELIVERED', count: countMap.get('DELIVERED') ?? 0 },
          { label: 'Cancelled', value: 'CANCELLED', count: countMap.get('CANCELLED') ?? 0 },
        ].map((tab) => {
          const active = (tab.value ?? undefined) === (status ?? undefined);
          const href = tab.value ? `/orders?status=${tab.value}` : '/orders';
          return (
            <Link
              key={tab.label}
              href={href}
              className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs transition-colors ${
                active ? 'border-primary bg-primary/10 font-medium text-primary' : 'bg-background text-muted-foreground hover:bg-muted'
              }`}
            >
              {tab.label}
              <span className={`rounded px-1 text-2xs ${active ? 'bg-primary/15' : 'bg-muted'}`}>{tab.count}</span>
            </Link>
          );
        })}
      </div>

      <Card>
        <div className="flex flex-wrap items-center gap-2 border-b p-3">
          <SearchInput placeholder="Order #, customer, phone or tracking code" className="w-full sm:w-72" />
          <FilterSelect paramName="status" placeholder="All statuses" options={statusOptions} className="w-[190px]" />
          <FilterSelect
            paramName="payment"
            placeholder="All payments"
            options={PAYMENT_FILTERS.map((value) => ({
              value,
              label: value.replaceAll('_', ' ').toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase()),
            }))}
            className="w-[180px]"
          />
          <FilterSelect
            paramName="inventory"
            placeholder="All allocation"
            options={INVENTORY_FILTERS.map((value) => ({
              value,
              label: value.replaceAll('_', ' ').toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase()),
            }))}
            className="w-[170px]"
          />
          <FilterSelect
            paramName="type"
            placeholder="All types"
            options={[
              { value: 'ONLINE', label: 'Online' },
              { value: 'IN_STORE', label: 'In store' },
              { value: 'PREORDER', label: 'Pre-order' },
              { value: 'EXCHANGE', label: 'Exchange' },
            ]}
            className="w-[130px]"
          />
          <FilterSelect
            paramName="sort"
            placeholder="Newest first"
            options={[
              { value: 'newest', label: 'Newest first' },
              { value: 'oldest', label: 'Oldest first' },
              { value: 'total_desc', label: 'Highest total' },
              { value: 'total_asc', label: 'Lowest total' },
            ]}
            className="w-[150px]"
          />
        </div>

        {orders.length === 0 ? (
          <EmptyState
            icon={ShoppingCart}
            title={query || status || paymentStatus ? 'No orders match these filters' : 'No orders yet'}
            description={
              query || status || paymentStatus
                ? 'Try clearing the search or choosing a different status.'
                : 'Create the first order, or wait for website orders to sync in.'
            }
            action={
              hasPermission(session, 'orders.create') ? (
                <Button asChild size="sm">
                  <Link href="/orders/new">Create an order</Link>
                </Button>
              ) : undefined
            }
          />
        ) : (
          <OrderTable orders={orderRows} />
        )}

        {orders.length > 0 ? (
          <Pagination
            page={page}
            pageCount={pageCount}
            total={total}
            pageSize={pageSize}
            basePath="/orders"
            searchParams={Object.fromEntries(
              Object.entries(params).map(([key, value]) => [key, Array.isArray(value) ? value[0] : value]),
            )}
          />
        ) : null}
      </Card>
    </div>
  );
}
