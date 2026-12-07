import type { Metadata } from 'next';
import { PageHeader } from '@/components/shared/page-header';
import { ManualJournalForm } from './manual-journal-form';
import { requirePermission } from '@/lib/auth/context';
import { prisma } from '@/lib/db/prisma';

export const metadata: Metadata = { title: 'Manual journal' };
export const dynamic = 'force-dynamic';

export default async function NewJournalPage() {
  await requirePermission('accounting.post');
  const accounts = await prisma.account.findMany({
    where: { isActive: true, isGroup: false },
    orderBy: { code: 'asc' },
    select: { code: true, name: true, type: true },
  });
  const stores = await prisma.store.findMany({ where: { isActive: true }, orderBy: { code: 'asc' }, select: { id: true, code: true, name: true } });

  return (
    <div className="space-y-4">
      <PageHeader
        title="Manual journal"
        description="For adjustments the operations cannot post themselves — depreciation, corrections, owner drawings."
        breadcrumbs={[{ label: 'Accounting', href: '/accounting' }, { label: 'Journals', href: '/accounting/journals' }, { label: 'New' }]}
      />
      <ManualJournalForm
        accounts={accounts.map((account) => ({ ...account, type: String(account.type) }))}
        stores={stores}
      />
    </div>
  );
}
