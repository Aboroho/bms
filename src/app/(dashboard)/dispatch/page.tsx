import type { Metadata } from 'next';
import { PageHeader } from '@/components/shared/page-header';
import { SearchInput } from '@/components/shared/search-input';
import { Pagination } from '@/components/shared/pagination';
import { Card } from '@/components/ui/card';
import { EmptyState } from '@/components/ui/empty-state';
import { requirePermission, hasPermission } from '@/lib/auth/context';
import { prisma } from '@/lib/db/prisma';
import type { Prisma } from '@prisma/client';
import { DEFAULT_PAGE_SIZE, getInt, getString, pageToSkip } from '@/lib/http/params';
import { DispatchQueueTable, type DispatchOrder } from './dispatch-queue-table';
import { Truck } from 'lucide-react';

export const metadata: Metadata = { title: 'Dispatch queue' };
export const dynamic = 'force-dynamic';

export default async function DispatchQueuePage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const session = await requirePermission('orders.view');
  const params = await searchParams;
  const page = getInt(params, 'page', 1, { min: 1 });
  const query = getString(params, 'q');
  const storeScope = session.activeStoreId
    ? { storeId: session.activeStoreId }
    : session.canAccessAllStores
      ? {}
      : { storeId: { in: session.accessibleStoreIds } };
  const where: Prisma.OrderWhereInput = {
    ...storeScope,
    status: { in: ['CONFIRMED', 'PENDING_DISPATCH'] },
    inventoryStatus: 'RESERVED',
    consignment: { is: null },
    ...(query ? { OR: [{ orderNumber: { contains: query } }, { customerName: { contains: query } }, { customerPhone: { contains: query } }] } : {}),
  };
  const [total, orders] = await Promise.all([
    prisma.order.count({ where }),
    prisma.order.findMany({
      where,
      orderBy: [{ createdAt: 'asc' }, { orderNumber: 'asc' }],
      skip: pageToSkip(page, DEFAULT_PAGE_SIZE),
      take: DEFAULT_PAGE_SIZE,
      select: {
        id: true,
        orderNumber: true,
        customerName: true,
        customerPhone: true,
        shippingAddress: true,
        shippingArea: true,
        shippingCity: true,
        shippingDistrict: true,
        orderType: true,
        grandTotal: true,
        createdAt: true,
        store: { select: { name: true, code: true } },
        _count: { select: { items: true } },
      },
    }),
  ]);

  const rows: DispatchOrder[] = orders.map((order) => ({
    id: order.id,
    orderNumber: order.orderNumber,
    customerName: order.customerName,
    customerPhone: order.customerPhone,
    address: [order.shippingAddress, order.shippingArea, order.shippingCity, order.shippingDistrict].filter(Boolean).join(', ') || 'Address missing',
    orderType: order.orderType,
    amount: order.grandTotal.toString(),
    createdAt: order.createdAt.toISOString(),
    store: `${order.store.name} (${order.store.code})`,
    itemCount: order._count.items,
  }));

  return (
    <div className="space-y-4">
      <PageHeader title="Dispatch queue" description="Confirmed, fully reserved orders ready for courier submission. Orders are submitted independently; uncertain timeouts are not blindly retried." breadcrumbs={[{ label: 'Orders', href: '/orders' }, { label: 'Dispatch queue' }]} />
      <Card>
        <div className="border-b p-3"><SearchInput placeholder="Order, customer or phone" className="w-full sm:w-80" /></div>
        {rows.length ? (
          <DispatchQueueTable rows={rows} canSubmit={hasPermission(session, 'courier.submit')} />
        ) : (
          <EmptyState icon={Truck} title={query ? 'No eligible orders match' : 'Dispatch queue is clear'} description={query ? 'Try a different search.' : 'Orders appear here after confirmation and complete stock reservation.'} />
        )}
        {rows.length ? <Pagination page={page} pageCount={Math.max(1, Math.ceil(total / DEFAULT_PAGE_SIZE))} total={total} pageSize={DEFAULT_PAGE_SIZE} basePath="/dispatch" searchParams={{ q: query }} /> : null}
      </Card>
    </div>
  );
}
