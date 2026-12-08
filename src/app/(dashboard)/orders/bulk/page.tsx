import type { Metadata } from 'next';
import { PageHeader } from '@/components/shared/page-header';
import { Alert } from '@/components/ui/alert';
import { requirePermission } from '@/lib/auth/context';
import { prisma } from '@/lib/db/prisma';
import { BulkOrderForm } from './bulk-order-form';

export const metadata: Metadata = { title: 'Bulk order entry' };
export const dynamic = 'force-dynamic';

export default async function BulkOrderEntryPage() {
  const session = await requirePermission('orders.create');
  const [stores, channels] = await Promise.all([
    prisma.store.findMany({ where: { isActive: true, ...(session.canAccessAllStores ? {} : { id: { in: session.accessibleStoreIds } }) }, select: { id: true, name: true, code: true }, orderBy: { name: 'asc' } }),
    prisma.salesChannel.findMany({ where: { isActive: true }, select: { id: true, name: true }, orderBy: { name: 'asc' } }),
  ]);
  const defaultStoreId = session.activeStoreId && stores.some((store) => store.id === session.activeStoreId) ? session.activeStoreId : stores[0]?.id ?? '';

  return (
    <div className="space-y-4">
      <PageHeader title="Bulk order entry" description="Enter several customer orders in one keyboard-friendly workspace. Valid rows are created as pending orders; invalid rows remain editable." breadcrumbs={[{ label: 'Orders', href: '/orders' }, { label: 'Bulk order entry' }]} />
      {stores.length ? <BulkOrderForm stores={stores} channels={channels} defaultStoreId={defaultStoreId} canOverridePrice={session.permissionCodes.includes('orders.discount') || session.roleCodes.includes('ADMIN')} /> : <Alert variant="warning" title="No store available">Ask an administrator to grant access to an active store.</Alert>}
    </div>
  );
}
