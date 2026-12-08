import type { Metadata } from 'next';
import { PageHeader } from '@/components/shared/page-header';
import { requirePermission } from '@/lib/auth/context';
import { getString } from '@/lib/http/params';
import { NewReturnFlow } from './new-return-flow';

export const metadata: Metadata = { title: 'New return' };
export const dynamic = 'force-dynamic';

export default async function NewReturnPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requirePermission('returns.manage');
  const params = await searchParams;
  const initialOrderId = getString(params, 'orderId');
  return (
    <div className="space-y-4">
      <PageHeader
        title="New return"
        description="Find the delivered order, choose the items coming back and record why."
        breadcrumbs={[{ label: 'Returns', href: '/returns' }, { label: 'New' }]}
      />
      <NewReturnFlow initialOrderId={initialOrderId} />
    </div>
  );
}
