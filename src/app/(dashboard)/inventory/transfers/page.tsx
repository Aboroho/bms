import type { Metadata } from 'next';
import Link from 'next/link';
import { ArrowLeftRight, Plus } from 'lucide-react';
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
import { formatStamp } from '@/lib/formatting/date';

export const metadata: Metadata = { title: 'Store transfers' };
export const dynamic = 'force-dynamic';

export default async function TransfersPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const session = await requirePermission('inventory.transfer');
  const params = await searchParams;
  const page = getInt(params, 'page', 1, { min: 1 });
  const status = getEnum(params, 'status', ['DRAFT', 'DISPATCHED', 'RECEIVED', 'CANCELLED'] as const);

  const storeIds = session.canAccessAllStores ? undefined : session.accessibleStoreIds;
  const where = {
    ...(status ? { status } : {}),
    ...(storeIds ? { OR: [{ fromStoreId: { in: storeIds } }, { toStoreId: { in: storeIds } }] } : {}),
  };

  const [total, transfers] = await Promise.all([
    prisma.storeTransfer.count({ where }),
    prisma.storeTransfer.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      skip: pageToSkip(page, DEFAULT_PAGE_SIZE),
      take: DEFAULT_PAGE_SIZE,
      include: {
        fromStore: { select: { code: true, name: true } },
        toStore: { select: { code: true, name: true } },
        _count: { select: { items: true } },
      },
    }),
  ]);

  return (
    <div className="space-y-4">
      <PageHeader
        title="Store transfers"
        description="Move stock between stores at cost. In-transit stock is tracked separately until received."
        breadcrumbs={[{ label: 'Inventory', href: '/inventory' }, { label: 'Transfers' }]}
        actions={
          hasPermission(session, 'inventory.transfer') ? (
            <Button asChild size="sm">
              <Link href="/inventory/transfers/new">
                <Plus className="size-4" /> New transfer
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
              { value: 'DISPATCHED', label: 'Dispatched (in transit)' },
              { value: 'RECEIVED', label: 'Received' },
              { value: 'CANCELLED', label: 'Cancelled' },
            ]}
            className="w-[200px]"
          />
          <span className="ml-auto text-xs text-muted-foreground">{total.toLocaleString()} transfer(s)</span>
        </div>

        {transfers.length === 0 ? (
          <EmptyState
            icon={ArrowLeftRight}
            title="No transfers yet"
            description="Create a transfer to move stock from one store to another; the value travels at the source store's weighted-average cost."
          />
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Reference</TableHead>
                <TableHead>Route</TableHead>
                <TableHead className="text-right">Items</TableHead>
                <TableHead className="text-right">Value</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>Dispatched</TableHead>
                <TableHead>Received</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {transfers.map((transfer) => (
                <TableRow key={transfer.id}>
                  <TableCell>
                    <Link href={`/inventory/transfers/${transfer.id}`} className="font-medium text-primary hover:underline">
                      {transfer.reference}
                    </Link>
                    <span className="block text-2xs text-muted-foreground">{formatStamp(transfer.createdAt)}</span>
                  </TableCell>
                  <TableCell className="text-xs">
                    <span className="font-medium">{transfer.fromStore.code}</span>
                    <span className="mx-1 text-muted-foreground">→</span>
                    <span className="font-medium">{transfer.toStore.code}</span>
                  </TableCell>
                  <TableCell className="text-right tabular">{transfer._count.items}</TableCell>
                  <TableCell className="text-right">
                    <Money value={transfer.totalValue} />
                  </TableCell>
                  <TableCell>
                    <StatusBadge status={transfer.status} />
                  </TableCell>
                  <TableCell className="text-2xs text-muted-foreground">
                    {transfer.dispatchedAt ? formatStamp(transfer.dispatchedAt) : '—'}
                  </TableCell>
                  <TableCell className="text-2xs text-muted-foreground">
                    {transfer.receivedAt ? formatStamp(transfer.receivedAt) : '—'}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}

        {transfers.length > 0 ? (
          <Pagination
            page={page}
            pageCount={Math.max(1, Math.ceil(total / DEFAULT_PAGE_SIZE))}
            total={total}
            pageSize={DEFAULT_PAGE_SIZE}
            basePath="/inventory/transfers"
            searchParams={{ status }}
          />
        ) : null}
      </Card>
    </div>
  );
}
