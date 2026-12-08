import type { Metadata } from 'next';
import { PageHeader } from '@/components/shared/page-header';
import { requirePermission } from '@/lib/auth/context';
import { NewReturnFlow } from './new-return-flow';

export const metadata: Metadata = { title: 'New return' };
export const dynamic = 'force-dynamic';

export default async function NewReturnPage() {
  await requirePermission('returns.initiate');
  return (
    <div className="space-y-4">
      <PageHeader
        title="New return"
        description="Find the delivered order, choose the items coming back and record why."
        breadcrumbs={[{ label: 'Returns', href: '/returns' }, { label: 'New' }]}
      />
      <NewReturnFlow />
    </div>
  );
}
