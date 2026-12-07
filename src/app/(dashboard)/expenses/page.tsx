import type { Metadata } from 'next';
import { BadgeDollarSign } from 'lucide-react';
import { PageHeader } from '@/components/shared/page-header';
import { ExportButton } from '@/components/reports/export-button';
import { FilterSelect } from '@/components/shared/filter-select';
import { Pagination } from '@/components/shared/pagination';
import { Money } from '@/components/shared/money';
import { StatCard } from '@/components/shared/stat-card';
import { Badge } from '@/components/ui/badge';
import { Card } from '@/components/ui/card';
import { EmptyState } from '@/components/ui/empty-state';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { ExpenseDialog } from './expense-dialog';
import { hasPermission, requirePermission } from '@/lib/auth/context';
import { prisma } from '@/lib/db/prisma';
import { DEFAULT_PAGE_SIZE, getInt, getString, pageToSkip } from '@/lib/http/params';
import { formatDate } from '@/lib/formatting/date';
import { startOfDay, endOfDay } from '@/lib/formatting/date';

export const metadata: Metadata = { title: 'Expenses' };
export const dynamic = 'force-dynamic';

export default async function ExpensesPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const session = await requirePermission('expenses.view');
  const params = await searchParams;
  const page = getInt(params, 'page', 1, { min: 1 });
  const categoryId = getString(params, 'category');
  const storeIds = session.canAccessAllStores ? undefined : session.accessibleStoreIds;

  const where = {
    ...(categoryId ? { categoryId } : {}),
    ...(storeIds ? { OR: [{ storeId: { in: storeIds } }, { storeId: null }] } : {}),
  };

  const [total, expenses, categories, monthTotal, todayTotal] = await Promise.all([
    prisma.expense.count({ where }),
    prisma.expense.findMany({
      where,
      orderBy: { expenseDate: 'desc' },
      skip: pageToSkip(page, DEFAULT_PAGE_SIZE),
      take: DEFAULT_PAGE_SIZE,
      include: {
        category: { select: { name: true } },
        store: { select: { code: true } },
        supplier: { select: { name: true } },
      },
    }),
    prisma.expenseCategory.findMany({ where: { isActive: true }, select: { id: true, name: true }, orderBy: { name: 'asc' } }),
    prisma.expense.aggregate({
      where: { ...where, expenseDate: { gte: new Date(new Date().getFullYear(), new Date().getMonth(), 1) } },
      _sum: { amount: true },
    }),
    prisma.expense.aggregate({
      where: { ...where, expenseDate: { gte: startOfDay(), lte: endOfDay() } },
      _sum: { amount: true },
    }),
  ]);

  const canManage = hasPermission(session, 'expenses.manage');
  const stores = await prisma.store.findMany({
    where: { isActive: true, ...(session.canAccessAllStores ? {} : { id: { in: session.accessibleStoreIds } }) },
    select: { id: true, name: true, code: true },
    orderBy: { name: 'asc' },
  });

  return (
    <div className="space-y-4">
      <PageHeader
        title="Expenses"
        description="Operating costs outside of stock purchases. Each expense posts to the ledger."
        breadcrumbs={[{ label: 'Dashboard', href: '/dashboard' }, { label: 'Expenses' }]}
        actions={
          <div className="flex items-center gap-2">
            {hasPermission(session, 'reports.export') ? <ExportButton href="/api/export/expenses" label="Export CSV" /> : null}
            {canManage ? <ExpenseDialog categories={categories} stores={stores} canPickStore={session.canAccessAllStores} /> : null}
          </div>
        }
      />

      <div className="grid gap-3 sm:grid-cols-3">
        <StatCard label="Today" value={<Money value={todayTotal._sum.amount ?? 0} />} icon={BadgeDollarSign} />
        <StatCard label="This month" value={<Money value={monthTotal._sum.amount ?? 0} />} icon={BadgeDollarSign} tone="primary" />
        <StatCard label="Entries" value={total.toLocaleString()} hint="All recorded expenses" />
      </div>

      <Card>
        <div className="flex flex-wrap items-center gap-2 border-b p-3">
          <FilterSelect
            paramName="category"
            placeholder="All categories"
            options={categories.map((category) => ({ value: category.id, label: category.name }))}
            className="w-[190px]"
          />
          <span className="ml-auto text-xs text-muted-foreground">{total.toLocaleString()} expense(s)</span>
        </div>

        {expenses.length === 0 ? (
          <EmptyState
            icon={BadgeDollarSign}
            title="No expenses recorded"
            description="Record rent, salaries, utilities and other operating costs so the P&L reflects reality."
          />
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Reference</TableHead>
                <TableHead>Date</TableHead>
                <TableHead>Category</TableHead>
                <TableHead>Description</TableHead>
                <TableHead>Store</TableHead>
                <TableHead>Paid from</TableHead>
                <TableHead className="text-right">Amount</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {expenses.map((expense) => (
                <TableRow key={expense.id}>
                  <TableCell className="font-mono text-2xs">{expense.reference}</TableCell>
                  <TableCell className="text-xs">{formatDate(expense.expenseDate)}</TableCell>
                  <TableCell>
                    <Badge variant="muted">{expense.category?.name ?? 'Uncategorised'}</Badge>
                  </TableCell>
                  <TableCell className="max-w-[280px] truncate text-sm">{expense.description}</TableCell>
                  <TableCell className="text-xs">{expense.store?.code ?? 'Business-wide'}</TableCell>
                  <TableCell className="text-xs capitalize">{expense.paymentMethod.replaceAll('_', ' ').toLowerCase()}</TableCell>
                  <TableCell className="text-right">
                    <Money value={expense.amount} />
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}

        {expenses.length > 0 ? (
          <Pagination
            page={page}
            pageCount={Math.max(1, Math.ceil(total / DEFAULT_PAGE_SIZE))}
            total={total}
            pageSize={DEFAULT_PAGE_SIZE}
            basePath="/expenses"
            searchParams={{ category: categoryId }}
          />
        ) : null}
      </Card>
    </div>
  );
}
