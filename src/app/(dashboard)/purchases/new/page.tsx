import type { Metadata } from 'next';
import { PageHeader } from '@/components/shared/page-header';
import { requirePermission } from '@/lib/auth/context';
import { prisma } from '@/lib/db/prisma';
import { NewPurchaseForm } from './new-purchase-form';
import { Alert } from '@/components/ui/alert';

export const metadata: Metadata = { title: 'New purchase' };
export const dynamic = 'force-dynamic';

export default async function NewPurchasePage() {
  const session = await requirePermission('purchases.manage');
  const [stores, suppliers] = await Promise.all([
    prisma.store.findMany({
      where: { isActive: true, ...(session.canAccessAllStores ? {} : { id: { in: session.accessibleStoreIds } }) },
      select: { id: true, name: true, code: true },
      orderBy: { name: 'asc' },
    }),
    prisma.supplier.findMany({ where: { isActive: true }, select: { id: true, name: true, code: true }, orderBy: { name: 'asc' } }),
  ]);

  return (
    <div className="space-y-4">
      <PageHeader
        title="New purchase"
        description="Enter the supplier invoice. Freight and other charges are capitalised into the stock's landed cost."
        breadcrumbs={[{ label: 'Purchases', href: '/purchases' }, { label: 'New' }]}
      />
      {suppliers.length === 0 ? (
        <Alert variant="warning" title="Add a supplier first">
          Create a supplier under Suppliers before recording a purchase.
        </Alert>
      ) : (
        <NewPurchaseForm
          stores={stores}
          suppliers={suppliers}
          defaultStoreId={session.activeStoreId ?? stores[0]?.id ?? ''}
          canSeeCost={true}
        />
      )}
    </div>
  );
}
