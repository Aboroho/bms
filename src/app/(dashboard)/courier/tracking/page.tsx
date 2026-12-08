import { redirect } from 'next/navigation';
import { requirePermission } from '@/lib/auth/context';

export const dynamic = 'force-dynamic';
export default async function CourierTrackingPage() {
  await requirePermission('courier.view');
  redirect('/courier');
}
