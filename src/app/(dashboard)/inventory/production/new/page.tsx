import type { Metadata } from 'next';
import { PageHeader } from '@/components/shared/page-header';
import { requirePermission } from '@/lib/auth/context';
import { prisma } from '@/lib/db/prisma';
import { ProductionForm } from './production-form';
import { Alert } from '@/components/ui/alert';

export const metadata: Metadata = { title: 'New production batch' };
export const dynamic = 'force-dynamic';

export default async function NewProductionPage() {
  const session = await requirePermission('production.manage');
  const stores = await prisma.store.findMany({
    where: { isActive: true, ...(session.canAccessAllStores ? {} : { id: { in: session.accessibleStoreIds } }) },
    select: { id: true, name: true, code: true },
    orderBy: { name: 'asc' },
  });

  return (
    <div className="space-y-4">
      <PageHeader
        title="New production batch"
        description="Consume components and produce finished goods. Cost moves with the stock — it is never created or destroyed."
        breadcrumbs={[
          { label: 'Inventory', href: '/inventory' },
          { label: 'Production', href: '/inventory/production' },
          { label: 'New' },
        ]}
      />
      {stores.length === 0 ? (
        <Alert variant="warning" title="No store available">You need access to an active store to record production.</Alert>
      ) : (
        <ProductionForm stores={stores} defaultStoreId={session.activeStoreId ?? stores[0].id} />
      )}
    </div>
  );
}
