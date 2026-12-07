import type { Metadata } from 'next';
import Link from 'next/link';
import { PackageCheck, Plus, Receipt } from 'lucide-react';
import { PageHeader } from '@/components/shared/page-header';
import { FilterSelect } from '@/components/shared/filter-select';
import { Pagination } from '@/components/shared/pagination';
import { Money } from '@/components/shared/money';
import { StatusBadge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { EmptyState } from '@/components/ui/empty-state';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { hasPermission, requirePermission } from '@/lib/auth/context';
import { prisma } from '@/lib/db/prisma';
import { DEFAULT_PAGE_SIZE, getEnum, getInt, pageToSkip } from '@/lib/http/params';
import { formatDate } from '@/lib/formatting/date';

export const metadata: Metadata = { title: 'Purchases' };
export const dynamic = 'force-dynamic';

export default async function PurchasesPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const session = await requirePermission('purchases.view');
  const params = await searchParams;
  const page = getInt(params, 'page', 1, { min: 1 });
  const status = getEnum(params, 'status', ['DRAFT', 'ORDERED', 'PARTIALLY_RECEIVED', 'RECEIVED', 'CANCELLED'] as const);

  const storeIds = session.canAccessAllStores ? undefined : session.accessibleStoreIds;
  const where = {
    ...(status ? { status } : {}),
    ...(storeIds ? { storeId: { in: storeIds } } : {}),
  };

  const [total, purchases] = await Promise.all([
    prisma.purchase.count({ where }),
    prisma.purchase.findMany({
      where,
      orderBy: { orderDate: 'desc' },
      skip: pageToSkip(page, DEFAULT_PAGE_SIZE),
      take: DEFAULT_PAGE_SIZE,
      include: {
        supplier: { select: { name: true, code: true } },
        store: { select: { code: true } },
        _count: { select: { items: true } },
      },
    }),
  ]);

  return (
    <div className="space-y-4">
      <PageHeader
        title="Purchases"
        description="Purchase orders, receiving and supplier invoices with landed-cost allocation."
        breadcrumbs={[{ label: 'Dashboard', href: '/dashboard' }, { label: 'Purchases' }]}
        actions={
          hasPermission(session, 'purchases.manage') ? (
            <Button asChild size="sm">
              <Link href="/purchases/new">
                <Plus className="size-4" /> New purchase
              </Link>
            </Button>
          ) : null
        }
      />

      <Card>
        <div className="flex flex-wrap items-center gap-2 border-b p-3">
          <FilterSelect
            paramName="status"
            placeholder="All statuses"
            options={[
              { value: 'DRAFT', label: 'Draft' },
              { value: 'ORDERED', label: 'Ordered' },
              { value: 'PARTIALLY_RECEIVED', label: 'Partially received' },
              { value: 'RECEIVED', label: 'Received' },
              { value: 'CANCELLED', label: 'Cancelled' },
            ]}
            className="w-[190px]"
          />
          <span className="ml-auto text-xs text-muted-foreground">{total.toLocaleString()} purchase(s)</span>
        </div>

        {purchases.length === 0 ? (
          <EmptyState
            icon={Receipt}
            title="No purchases yet"
            description="Record a purchase to bring stock in with its landed cost (freight, duty, handling) allocated per line."
            action={
              hasPermission(session, 'purchases.manage') ? (
                <Button asChild size="sm">
                  <Link href="/purchases/new">Record a purchase</Link>
                </Button>
              ) : undefined
            }
          />
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Reference</TableHead>
                <TableHead>Supplier</TableHead>
                <TableHead>Store</TableHead>
                <TableHead>Date</TableHead>
                <TableHead className="text-right">Items</TableHead>
                <TableHead className="text-right">Total</TableHead>
                <TableHead className="text-right">Paid</TableHead>
                <TableHead>Status</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {purchases.map((purchase) => (
                <TableRow key={purchase.id}>
                  <TableCell>
                    <Link href={`/purchases/${purchase.id}`} className="font-medium text-primary hover:underline">
                      {purchase.reference}
                    </Link>
                    {purchase.supplierInvoiceNo ? (
                      <span className="block text-2xs text-muted-foreground">Inv {purchase.supplierInvoiceNo}</span>
                    ) : null}
                  </TableCell>
                  <TableCell className="text-sm">{purchase.supplier.name}</TableCell>
                  <TableCell className="text-xs">{purchase.store.code}</TableCell>
                  <TableCell className="text-xs">{formatDate(purchase.orderDate)}</TableCell>
                  <TableCell className="text-right tabular">{purchase._count.items}</TableCell>
                  <TableCell className="text-right">
                    <Money value={purchase.grandTotal} />
                  </TableCell>
                  <TableCell className="text-right text-xs">
                    {Number(purchase.paidTotal) > 0 ? <Money value={purchase.paidTotal} muted /> : '—'}
                  </TableCell>
                  <TableCell>
                    <div className="flex items-center gap-1">
                      <StatusBadge status={purchase.status} />
                      {purchase.status === 'ORDERED' || purchase.status === 'PARTIALLY_RECEIVED' ? (
                        <PackageCheck className="size-3 text-warning" aria-label="Awaiting receipt" />
                      ) : null}
                    </div>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}

        {purchases.length > 0 ? (
          <Pagination
            page={page}
            pageCount={Math.max(1, Math.ceil(total / DEFAULT_PAGE_SIZE))}
            total={total}
            pageSize={DEFAULT_PAGE_SIZE}
            basePath="/purchases"
            searchParams={{ status }}
          />
        ) : null}
      </Card>
    </div>
  );
}
