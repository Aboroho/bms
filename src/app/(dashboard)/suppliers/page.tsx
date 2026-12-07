import type { Metadata } from 'next';
import Link from 'next/link';
import { Building2 } from 'lucide-react';
import { PageHeader } from '@/components/shared/page-header';
import { SearchInput } from '@/components/shared/search-input';
import { Pagination } from '@/components/shared/pagination';
import { Money } from '@/components/shared/money';
import { Badge } from '@/components/ui/badge';
import { Card } from '@/components/ui/card';
import { EmptyState } from '@/components/ui/empty-state';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { SupplierDialog } from './supplier-dialog';
import { hasPermission, requirePermission } from '@/lib/auth/context';
import { prisma } from '@/lib/db/prisma';
import { DEFAULT_PAGE_SIZE, getInt, getString, pageToSkip } from '@/lib/http/params';

export const metadata: Metadata = { title: 'Suppliers' };
export const dynamic = 'force-dynamic';

export default async function SuppliersPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const session = await requirePermission('suppliers.view');
  const params = await searchParams;
  const page = getInt(params, 'page', 1, { min: 1 });
  const query = getString(params, 'q');
  const where = query
    ? {
        OR: [
          { name: { contains: query } },
          { code: { contains: query } },
          { phone: { contains: query } },
          { contactPerson: { contains: query } },
        ],
      }
    : {};

  const [total, suppliers] = await Promise.all([
    prisma.supplier.count({ where }),
    prisma.supplier.findMany({
      where,
      orderBy: { name: 'asc' },
      skip: pageToSkip(page, DEFAULT_PAGE_SIZE),
      take: DEFAULT_PAGE_SIZE,
      include: {
        _count: { select: { purchases: true } },
        purchases: { where: { status: { not: 'CANCELLED' } }, select: { grandTotal: true, paidTotal: true } },
      },
    }),
  ]);

  return (
    <div className="space-y-4">
      <PageHeader
        title="Suppliers"
        description="Vendors you buy from, what you owe them, and their purchase history."
        breadcrumbs={[{ label: 'Dashboard', href: '/dashboard' }, { label: 'Suppliers' }]}
        actions={
          hasPermission(session, 'suppliers.manage') ? (
            <SupplierDialog
              triggerLabel="New supplier"
              categories={[]}
            />
          ) : null
        }
      />

      <Card>
        <div className="flex flex-wrap items-center gap-2 border-b p-3">
          <SearchInput placeholder="Name, code, contact or phone" className="w-full sm:w-72" />
          <span className="ml-auto text-xs text-muted-foreground">{total.toLocaleString()} supplier(s)</span>
        </div>

        {suppliers.length === 0 ? (
          <EmptyState
            icon={Building2}
            title={query ? 'No suppliers match this search' : 'No suppliers yet'}
            description="Add the vendors you purchase stock from to record purchase orders and payables."
            action={
              hasPermission(session, 'suppliers.manage') ? <SupplierDialog triggerLabel="Add a supplier" categories={[]} /> : undefined
            }
          />
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Supplier</TableHead>
                <TableHead>Contact</TableHead>
                <TableHead className="text-right">Purchases</TableHead>
                <TableHead className="text-right">Purchased</TableHead>
                <TableHead className="text-right">Outstanding</TableHead>
                <TableHead>Terms</TableHead>
                <TableHead>State</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {suppliers.map((supplier) => {
                const purchased = supplier.purchases.reduce((acc, p) => acc + Number(p.grandTotal), 0);
                const paid = supplier.purchases.reduce((acc, p) => acc + Number(p.paidTotal), 0);
                const outstanding = Number(supplier.openingBalance) + purchased - paid;
                return (
                  <TableRow key={supplier.id}>
                    <TableCell>
                      <Link href={`/suppliers/${supplier.id}`} className="text-sm font-medium hover:text-primary hover:underline">
                        {supplier.name}
                      </Link>
                      <span className="block text-2xs text-muted-foreground">
                        {supplier.code}
                        {supplier.city ? ` · ${supplier.city}` : ''}
                      </span>
                    </TableCell>
                    <TableCell className="text-xs">
                      {supplier.contactPerson ? <p>{supplier.contactPerson}</p> : null}
                      <p className="text-muted-foreground">{supplier.phone ?? '—'}</p>
                    </TableCell>
                    <TableCell className="text-right tabular">{supplier._count.purchases}</TableCell>
                    <TableCell className="text-right">
                      <Money value={purchased} />
                    </TableCell>
                    <TableCell className="text-right">
                      {outstanding > 0.004 ? (
                        <span className="font-medium text-warning">
                          <Money value={outstanding} />
                        </span>
                      ) : (
                        <span className="text-2xs text-success">Settled</span>
                      )}
                    </TableCell>
                    <TableCell className="text-xs text-muted-foreground">
                      {supplier.paymentTermsDays > 0 ? `${supplier.paymentTermsDays} days` : 'On delivery'}
                    </TableCell>
                    <TableCell>
                      <Badge variant={supplier.isActive ? 'success' : 'muted'}>{supplier.isActive ? 'Active' : 'Inactive'}</Badge>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        )}

        {suppliers.length > 0 ? (
          <Pagination
            page={page}
            pageCount={Math.max(1, Math.ceil(total / DEFAULT_PAGE_SIZE))}
            total={total}
            pageSize={DEFAULT_PAGE_SIZE}
            basePath="/suppliers"
            searchParams={{ q: query }}
          />
        ) : null}
      </Card>
    </div>
  );
}
