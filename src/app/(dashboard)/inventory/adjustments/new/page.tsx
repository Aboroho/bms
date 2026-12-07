import type { Metadata } from 'next';
import { PageHeader } from '@/components/shared/page-header';
import { requirePermission } from '@/lib/auth/context';
import { prisma } from '@/lib/db/prisma';
import { AdjustmentForm } from './adjustment-form';

export const metadata: Metadata = { title: 'Stock adjustment' };
export const dynamic = 'force-dynamic';

export default async function NewAdjustmentPage() {
  const session = await requirePermission('inventory.adjust');
  const stores = await prisma.store.findMany({
    where: { isActive: true, ...(session.canAccessAllStores ? {} : { id: { in: session.accessibleStoreIds } }) },
    select: { id: true, name: true, code: true },
    orderBy: { name: 'asc' },
  });

  return (
    <div className="space-y-4">
      <PageHeader
        title="Stock adjustment"
        description="Write stock off (damage, loss, theft, expiry) or write stock in (found, correction). Every adjustment posts to the ledger."
        breadcrumbs={[
          { label: 'Inventory', href: '/inventory' },
          { label: 'Adjustments', href: '/inventory/adjustments' },
          { label: 'New' },
        ]}
      />
      <AdjustmentForm
        stores={stores}
        defaultStoreId={session.activeStoreId ?? stores[0]?.id ?? ''}
        canSeeCost={session.permissionCodes.includes('inventory.cost') || session.roleCodes.includes('ADMIN')}
      />
    </div>
  );
}
