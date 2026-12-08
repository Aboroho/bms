import type { Metadata } from 'next';
import Link from 'next/link';
import { Receipt } from 'lucide-react';
import { ReportPageHeader, prepareReport } from '@/components/reports/report-shell';
import { Money } from '@/components/shared/money';
import { formatDate } from '@/lib/formatting/date';
import { getEnum } from '@/lib/http/params';
import { hasPermission } from '@/lib/auth/context';
import { expenseReport } from '@/modules/reports/report-service';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { EmptyState } from '@/components/ui/empty-state';
import { Badge } from '@/components/ui/badge';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';

export const metadata: Metadata = { title: 'Expense reports' };
export const dynamic = 'force-dynamic';

export default async function ExpenseReportsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const params = await searchParams;
  const range = await prepareReport(params);
  const groupBy = getEnum(params, 'groupBy', ['category', 'month'] as const) ?? 'category';
  const report = await expenseReport({ from: range.from, to: range.to, storeId: range.storeId, groupBy });
  const canExport = hasPermission(range.session, 'reports.export');
  const scopedQuery = new URLSearchParams({ from: range.fromValue, to: range.toValue });
  if (range.storeId) scopedQuery.set('storeId', range.storeId);

  return (
    <div className="space-y-4">
      <ReportPageHeader
        title="Expense reports"
        description="Recorded operating expenses by expense date. The grouped summary and transaction detail are derived from the same expense records."
        breadcrumbs={[{ label: 'Reports', href: '/reports' }, { label: 'Expenses' }]}
        range={{ from: range.fromValue, to: range.toValue, storeId: range.storeId, stores: range.stores, canAccessAllStores: range.session.canAccessAllStores }}
        exportHref="/api/export/expenses"
        canExport={canExport}
      />

      <div className="grid gap-3 sm:grid-cols-3">
        <Metric label="Expense total" value={<Money value={report.total} />} />
        <Metric label="Entries" value={report.expenses.length.toLocaleString()} />
        <Metric label={groupBy === 'category' ? 'Categories' : 'Months'} value={report.rows.length.toLocaleString()} />
      </div>

      <Card>
        <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2">
          <CardTitle>Grouped by {groupBy}</CardTitle>
          <div className="flex gap-1 text-xs">
            <GroupLink href={`/reports/expenses?${scopedQuery.toString()}&groupBy=category`} active={groupBy === 'category'}>Category</GroupLink>
            <GroupLink href={`/reports/expenses?${scopedQuery.toString()}&groupBy=month`} active={groupBy === 'month'}>Month</GroupLink>
          </div>
        </CardHeader>
        <CardContent className="px-0 pb-0">
          {report.rows.length === 0 ? (
            <EmptyState icon={Receipt} title="No expenses in this range" description="Adjust the dates or store filter." />
          ) : (
            <Table>
              <TableHeader><TableRow><TableHead>{groupBy === 'category' ? 'Category' : 'Month'}</TableHead><TableHead className="text-right">Entries</TableHead><TableHead className="text-right">Amount</TableHead></TableRow></TableHeader>
              <TableBody>
                {report.rows.map((row) => (
                  <TableRow key={row.label}>
                    <TableCell>{row.label}</TableCell>
                    <TableCell className="text-right text-xs tabular">{row.count}</TableCell>
                    <TableCell className="text-right"><Money value={row.amount} /></TableCell>
                  </TableRow>
                ))}
                <TableRow className="border-t font-semibold"><TableCell>Total</TableCell><TableCell className="text-right text-xs tabular">{report.expenses.length}</TableCell><TableCell className="text-right"><Money value={report.total} /></TableCell></TableRow>
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle>Expense transactions</CardTitle></CardHeader>
        <CardContent className="px-0 pb-0">
          {report.expenses.length === 0 ? <p className="p-5 text-center text-sm text-muted-foreground">No expense entries to display.</p> : (
            <Table>
              <TableHeader><TableRow><TableHead>Date</TableHead><TableHead>Reference</TableHead><TableHead>Category</TableHead><TableHead>Description</TableHead><TableHead>Store</TableHead><TableHead>Method</TableHead><TableHead className="text-right">Amount</TableHead></TableRow></TableHeader>
              <TableBody>
                {report.expenses.map((expense) => (
                  <TableRow key={expense.id}>
                    <TableCell className="whitespace-nowrap text-xs">{formatDate(expense.expenseDate)}</TableCell>
                    <TableCell className="font-mono text-2xs">{expense.reference}</TableCell>
                    <TableCell><Badge variant="muted">{expense.category?.name ?? 'Uncategorised'}</Badge></TableCell>
                    <TableCell className="max-w-[300px] truncate text-xs">{expense.description}</TableCell>
                    <TableCell className="text-xs">{expense.store?.name ?? 'Business-wide'}</TableCell>
                    <TableCell className="text-xs capitalize">{expense.paymentMethod.replaceAll('_', ' ').toLowerCase()}</TableCell>
                    <TableCell className="text-right"><Money value={expense.amount} /></TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

function Metric({ label, value }: { label: string; value: React.ReactNode }) {
  return <Card><CardContent className="p-4"><p className="text-xs text-muted-foreground">{label}</p><p className="mt-1 text-lg font-semibold tabular">{value}</p></CardContent></Card>;
}

function GroupLink({ href, active, children }: { href: string; active: boolean; children: React.ReactNode }) {
  return <Link href={href} className={`rounded border px-2 py-1 ${active ? 'border-primary bg-primary/10 font-medium text-primary' : 'text-muted-foreground hover:bg-muted'}`}>{children}</Link>;
}
