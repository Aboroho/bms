import type { Metadata } from 'next';
import { PageHeader } from '@/components/shared/page-header';
import { requirePermission } from '@/lib/auth/context';
import { prisma } from '@/lib/db/prisma';
import { StartCountForm } from './start-count-form';

export const metadata: Metadata = { title: 'Start stock count' };
export const dynamic = 'force-dynamic';

export default async function NewStockCountPage() {
  const session = await requirePermission('inventory.count');
  const [stores, categories] = await Promise.all([
    prisma.store.findMany({
      where: { isActive: true, ...(session.canAccessAllStores ? {} : { id: { in: session.accessibleStoreIds } }) },
      select: { id: true, name: true, code: true },
      orderBy: { name: 'asc' },
    }),
    prisma.category.findMany({ where: { isActive: true }, select: { id: true, name: true }, orderBy: { name: 'asc' } }),
  ]);

  return (
    <div className="space-y-4">
      <PageHeader
        title="Start stock count"
        description="Book quantities are snapshotted now. Later sales during the count will not distort the variance."
        breadcrumbs={[
          { label: 'Inventory', href: '/inventory' },
          { label: 'Counts', href: '/inventory/counts' },
          { label: 'New' },
        ]}
      />
      <StartCountForm
        stores={stores}
        categories={categories}
        defaultStoreId={session.activeStoreId ?? stores[0]?.id ?? ''}
      />
    </div>
  );
}
