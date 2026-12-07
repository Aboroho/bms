import type { Metadata } from 'next';
import Link from 'next/link';
import { Users } from 'lucide-react';
import { PageHeader } from '@/components/shared/page-header';
import { SearchInput } from '@/components/shared/search-input';
import { Pagination } from '@/components/shared/pagination';
import { Money } from '@/components/shared/money';
import { Badge } from '@/components/ui/badge';
import { Card } from '@/components/ui/card';
import { EmptyState } from '@/components/ui/empty-state';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { hasPermission, requirePermission } from '@/lib/auth/context';
import { prisma } from '@/lib/db/prisma';
import { DEFAULT_PAGE_SIZE, getInt, getString, pageToSkip } from '@/lib/http/params';
import { formatDate } from '@/lib/formatting/date';

export const metadata: Metadata = { title: 'Customers' };
export const dynamic = 'force-dynamic';

export default async function CustomersPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const session = await requirePermission('customers.view');
  const params = await searchParams;
  const page = getInt(params, 'page', 1, { min: 1 });
  const query = getString(params, 'q');
  const where = query
    ? { OR: [{ name: { contains: query } }, { phone: { contains: query } }, { code: { contains: query } }, { email: { contains: query } }] }
    : {};

  const [total, customers] = await Promise.all([
    prisma.customer.count({ where }),
    prisma.customer.findMany({
      where,
      orderBy: [{ totalSpent: 'desc' }, { name: 'asc' }],
      skip: pageToSkip(page, DEFAULT_PAGE_SIZE),
      take: DEFAULT_PAGE_SIZE,
      include: { _count: { select: { orders: true, returns: true } } },
    }),
  ]);

  const canCreate = hasPermission(session, 'customers.manage');

  return (
    <div className="space-y-4">
      <PageHeader
        title="Customers"
        description="Purchase history and contact details captured from orders."
        breadcrumbs={[{ label: 'Dashboard', href: '/dashboard' }, { label: 'Customers' }]}
        actions={
          canCreate ? (
            <Link href="/customers/new" className="inline-flex h-9 items-center gap-1.5 rounded-md bg-primary px-4 text-sm font-medium text-primary-foreground hover:bg-primary/90">
              New customer
            </Link>
          ) : null
        }
      />

      <Card>
        <div className="flex flex-wrap items-center gap-2 border-b p-3">
          <SearchInput placeholder="Name, phone, email or code" className="w-full sm:w-72" />
          <span className="ml-auto text-xs text-muted-foreground">{total.toLocaleString()} customer(s)</span>
        </div>

        {customers.length === 0 ? (
          <EmptyState
            icon={Users}
            title={query ? 'No customers match this search' : 'No customers yet'}
            description="Customers are created automatically when an order is placed with a phone number."
          />
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Customer</TableHead>
                <TableHead>Phone</TableHead>
                <TableHead>Location</TableHead>
                <TableHead className="text-right">Orders</TableHead>
                <TableHead className="text-right">Lifetime value</TableHead>
                <TableHead>Joined</TableHead>
                <TableHead>State</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {customers.map((customer) => (
                <TableRow key={customer.id}>
                  <TableCell>
                    <Link href={`/customers/${customer.id}`} className="text-sm font-medium hover:text-primary hover:underline">
                      {customer.name}
                    </Link>
                    <span className="block text-2xs text-muted-foreground">{customer.code}</span>
                  </TableCell>
                  <TableCell className="text-xs tabular">{customer.phone}</TableCell>
                  <TableCell className="text-xs text-muted-foreground">
                    {[customer.area, customer.city, customer.district].filter(Boolean).join(', ') || '—'}
                  </TableCell>
                  <TableCell className="text-right tabular">{customer._count.orders}</TableCell>
                  <TableCell className="text-right">
                    <Money value={customer.totalSpent} />
                  </TableCell>
                  <TableCell className="text-xs text-muted-foreground">{formatDate(customer.createdAt)}</TableCell>
                  <TableCell>
                    {customer.isBlocked ? (
                      <Badge variant="destructive">Blocked</Badge>
                    ) : (
                      <Badge variant={customer.isActive ? 'success' : 'muted'}>{customer.isActive ? 'Active' : 'Inactive'}</Badge>
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}

        {customers.length > 0 ? (
          <Pagination
            page={page}
            pageCount={Math.max(1, Math.ceil(total / DEFAULT_PAGE_SIZE))}
            total={total}
            pageSize={DEFAULT_PAGE_SIZE}
            basePath="/customers"
            searchParams={{ q: query }}
          />
        ) : null}
      </Card>
    </div>
  );
}
