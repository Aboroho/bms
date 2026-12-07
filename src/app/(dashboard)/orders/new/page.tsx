import type { Metadata } from 'next';
import { PageHeader } from '@/components/shared/page-header';
import { NewOrderForm } from './new-order-form';
import { requirePermission } from '@/lib/auth/context';
import { prisma } from '@/lib/db/prisma';
import { Alert } from '@/components/ui/alert';

export const metadata: Metadata = { title: 'New order' };
export const dynamic = 'force-dynamic';

export default async function NewOrderPage() {
  const session = await requirePermission('orders.create');

  const [stores, channels, paymentMethods] = await Promise.all([
    prisma.store.findMany({
      where: {
        isActive: true,
        ...(session.canAccessAllStores ? {} : { id: { in: session.accessibleStoreIds } }),
      },
      select: { id: true, name: true, code: true },
      orderBy: { name: 'asc' },
    }),
    prisma.salesChannel.findMany({ where: { isActive: true }, select: { id: true, name: true }, orderBy: { name: 'asc' } }),
    prisma.paymentMethod.findMany({ where: { isActive: true }, select: { id: true, name: true, kind: true }, orderBy: { sortOrder: 'asc' } }),
  ]);

  if (stores.length === 0) {
    return (
      <div className="space-y-4">
        <PageHeader title="New order" breadcrumbs={[{ label: 'Orders', href: '/orders' }, { label: 'New' }]} />
        <Alert variant="warning" title="No store available">
          Your account has no access to an active store. Ask an administrator to assign a store before creating orders.
        </Alert>
      </div>
    );
  }

  const defaultStoreId = session.activeStoreId && stores.some((s) => s.id === session.activeStoreId)
    ? session.activeStoreId
    : stores[0].id;

  return (
    <div className="space-y-4">
      <PageHeader
        title="New order"
        description="Create an in-store, online or pre-order sale. Stock is reserved on confirmation."
        breadcrumbs={[{ label: 'Orders', href: '/orders' }, { label: 'New order' }]}
      />
      <NewOrderForm
        stores={stores}
        channels={channels}
        paymentMethods={paymentMethods}
        defaultStoreId={defaultStoreId}
        canDiscount={session.permissionCodes.includes('orders.discount') || session.roleCodes.includes('ADMIN')}
        canCreateCustomer={session.permissionCodes.includes('customers.manage') || session.roleCodes.includes('ADMIN')}
      />
    </div>
  );
}
