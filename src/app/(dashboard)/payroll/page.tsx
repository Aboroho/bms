import type { Metadata } from 'next';
import { AlertTriangle, Users, Wallet } from 'lucide-react';
import { PageHeader } from '@/components/shared/page-header';
import { Money } from '@/components/shared/money';
import { Alert } from '@/components/ui/alert';
import { Card, CardContent } from '@/components/ui/card';
import { PayrollManager } from './payroll-manager';
import { requirePermission, hasPermission } from '@/lib/auth/context';
import { prisma } from '@/lib/db/prisma';
import { formatDate } from '@/lib/formatting/date';
import { payrollSummary } from '@/modules/payroll/payroll-service';

export const metadata: Metadata = { title: 'Payroll' };
export const dynamic = 'force-dynamic';

export default async function PayrollPage() {
  const session = await requirePermission('payroll.manage');
  const now = new Date();
  const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);

  const [employees, runs, stores, summary] = await Promise.all([
    prisma.employee.findMany({
      orderBy: [{ isActive: 'desc' }, { fullName: 'asc' }],
      include: { store: { select: { code: true, name: true } } },
    }),
    prisma.employeePayroll.findMany({
      orderBy: [{ periodEnd: 'desc' }, { createdAt: 'desc' }],
      take: 100,
      include: { employee: { select: { code: true, fullName: true } }, store: { select: { code: true } } },
    }),
    prisma.store.findMany({ where: { isActive: true }, orderBy: { code: 'asc' }, select: { id: true, code: true, name: true } }),
    payrollSummary({ from: monthStart, to: now }),
  ]);

  return (
    <div className="space-y-4">
      <PageHeader
        title="Payroll"
        description="Salaries are accrued when earned and cleared when paid. Both halves post to the ledger."
        breadcrumbs={[{ label: 'Accounting', href: '/accounting' }, { label: 'Payroll' }]}
      />

      <div className="grid gap-3 sm:grid-cols-4">
        {[
          { label: 'Active employees', value: String(summary.employeesActive), icon: Users },
          { label: 'Unpaid payrolls', value: String(summary.unpaidCount), icon: AlertTriangle },
          { label: 'Owed to staff (2100)', value: <Money value={summary.unpaidTotal} />, icon: Wallet },
          { label: 'Paid this month', value: <Money value={summary.paidTotal} />, icon: Wallet },
        ].map((card) => (
          <Card key={card.label}>
            <CardContent className="flex items-center justify-between p-4">
              <div>
                <p className="text-xs text-muted-foreground">{card.label}</p>
                <p className="mt-1 text-lg font-semibold tabular">{card.value}</p>
              </div>
              <card.icon className="size-5 text-muted-foreground" />
            </CardContent>
          </Card>
        ))}
      </div>

      <Alert variant="info" title="Why two postings">
        Accruing a salary debits 5230 Salaries and credits 2100 Payroll Payable. Paying it debits 2100 and credits cash. If both were
        one posting, unpaid wages would be invisible in the balance sheet — and that is precisely the liability an owner must see.
      </Alert>

      <PayrollManager
        canManage={hasPermission(session, 'payroll.manage')}
        employees={employees.map((employee) => ({
          id: employee.id,
          code: employee.code,
          fullName: employee.fullName,
          designation: employee.designation,
          employmentType: employee.employmentType,
          monthlySalary: employee.monthlySalary ? employee.monthlySalary.toFixed(2) : null,
          isActive: employee.isActive,
          phone: employee.phone,
          store: employee.store ? `${employee.store.code} — ${employee.store.name}` : null,
        }))}
        runs={runs.map((run) => ({
          id: run.id,
          employee: `${run.employee.code} — ${run.employee.fullName}`,
          store: run.store?.code ?? null,
          periodStart: formatDate(run.periodStart),
          periodEnd: formatDate(run.periodEnd),
          gross: run.grossAmount.toFixed(2),
          deduction: run.deduction.toFixed(2),
          net: run.netAmount.toFixed(2),
          paidAt: run.paidAt ? formatDate(run.paidAt) : null,
          paymentMethod: run.paymentMethod,
        }))}
        stores={stores}
      />
    </div>
  );
}
