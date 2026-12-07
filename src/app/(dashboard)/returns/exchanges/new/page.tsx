import type { Metadata } from 'next';
import Link from 'next/link';
import { ArrowLeft } from 'lucide-react';
import { PageHeader } from '@/components/shared/page-header';
import { Button } from '@/components/ui/button';
import { requirePermission } from '@/lib/auth/context';
import { NewExchangeFlow } from './new-exchange-flow';

export const metadata: Metadata = { title: 'New exchange' };
export const dynamic = 'force-dynamic';

export default async function NewExchangePage() {
  await requirePermission(['returns.manage', 'exchanges.manage']);
  return (
    <div className="space-y-4">
      <PageHeader
        title="New exchange"
        description="The customer hands back one item and takes another. Both halves are recorded at once."
        breadcrumbs={[
          { label: 'Returns', href: '/returns' },
          { label: 'Exchanges', href: '/returns/exchanges' },
          { label: 'New' },
        ]}
        actions={
          <Button asChild variant="outline" size="sm">
            <Link href="/returns/exchanges">
              <ArrowLeft className="size-4" /> Back to exchanges
            </Link>
          </Button>
        }
      />
      <NewExchangeFlow />
    </div>
  );
}
