import type { Metadata } from 'next';
import { PageHeader } from '@/components/shared/page-header';
import { requirePermission } from '@/lib/auth/context';
import { prisma } from '@/lib/db/prisma';
import { NewTransferForm } from './new-transfer-form';
import { Alert } from '@/components/ui/alert';

export const metadata: Metadata = { title: 'New transfer' };
export const dynamic = 'force-dynamic';

export default async function NewTransferPage() {
  const session = await requirePermission('inventory.transfer');
  const stores = await prisma.store.findMany({
    where: { isActive: true, ...(session.canAccessAllStores ? {} : { id: { in: session.accessibleStoreIds } }) },
    select: { id: true, name: true, code: true },
    orderBy: { name: 'asc' },
  });

  return (
    <div className="space-y-4">
      <PageHeader
        title="New store transfer"
        description="Stock leaves the source at its weighted-average cost and enters the destination at the same value."
        breadcrumbs={[
          { label: 'Inventory', href: '/inventory' },
          { label: 'Transfers', href: '/inventory/transfers' },
          { label: 'New' },
        ]}
      />
      {stores.length < 2 ? (
        <Alert variant="warning" title="At least two stores are required">
          A transfer needs a source and a destination store. Add another store or ask for access to one.
        </Alert>
      ) : (
        <NewTransferForm stores={stores} defaultFromId={session.activeStoreId ?? stores[0].id} />
      )}
    </div>
  );
}
