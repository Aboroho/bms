import type { Metadata } from 'next';
import Link from 'next/link';
import { ArrowLeft } from 'lucide-react';
import { PageHeader } from '@/components/shared/page-header';
import { Button } from '@/components/ui/button';
import { requirePermission } from '@/lib/auth/context';
import { PaymentLookup } from './payment-lookup';

export const metadata: Metadata = { title: 'Add payment' };
export const dynamic = 'force-dynamic';

export default async function AddPaymentPage() {
  await requirePermission('payments.sync');
  return (
    <div className="space-y-4">
      <PageHeader
        title="Add courier payment"
        description="Enter only the Steadfast payment ID. Amounts and settlement fields are populated from the provider response."
        breadcrumbs={[{ label: 'Payments', href: '/settlements' }, { label: 'Add payment' }]}
        actions={<Button asChild variant="ghost" size="sm"><Link href="/settlements"><ArrowLeft className="size-4" /> Back to payments</Link></Button>}
      />
      <PaymentLookup />
    </div>
  );
}
