import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { requirePermission } from '@/lib/auth/context';

export const metadata: Metadata = { title: 'New customer' };

/**
 * Customers are normally created inline while taking an order (name + phone is all that is
 * needed). This route simply opens the order builder, which is the single place a customer
 * record is created — avoiding two divergent creation paths.
 */
export default async function NewCustomerPage() {
  await requirePermission('customers.manage');
  redirect('/orders/new');
}
