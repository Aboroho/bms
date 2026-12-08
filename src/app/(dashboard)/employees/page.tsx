import { redirect } from 'next/navigation';
import { requirePermission } from '@/lib/auth/context';

export const dynamic = 'force-dynamic';
export default async function EmployeesPage() {
  await requirePermission('payroll.manage');
  redirect('/payroll');
}
