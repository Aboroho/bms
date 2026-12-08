import { redirect } from 'next/navigation';
import { requirePermission } from '@/lib/auth/context';

export const dynamic = 'force-dynamic';
export default async function PaymentReconciliationPage() {
  await requirePermission('payments.reconcile');
  redirect('/settlements?status=RECEIVED_FROM_PROVIDER');
}
