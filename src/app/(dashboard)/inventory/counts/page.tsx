import type { Metadata } from 'next';
import Link from 'next/link';
import { ClipboardList, Plus } from 'lucide-react';
import { PageHeader } from '@/components/shared/page-header';
import { Pagination } from '@/components/shared/pagination';
import { StatusBadge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { EmptyState } from '@/components/ui/empty-state';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { hasPermission, requirePermission } from '@/lib/auth/context';
import { prisma } from '@/lib/db/prisma';
import { DEFAULT_PAGE_SIZE, getInt, pageToSkip } from '@/lib/http/params';
import { formatStamp } from '@/lib/formatting/date';

export const metadata: Metadata = { title: 'Stock counts' };
export const dynamic = 'force-dynamic';

export default async function StockCountsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const session = await requirePermission('inventory.count');
  const params = await searchParams;
  const page = getInt(params, 'page', 1, { min: 1 });
  const where = session.canAccessAllStores ? {} : { storeId: { in: session.accessibleStoreIds } };

  const [total, counts] = await Promise.all([
    prisma.stockCount.count({ where }),
    prisma.stockCount.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      skip: pageToSkip(page, DEFAULT_PAGE_SIZE),
      take: DEFAULT_PAGE_SIZE,
      include: {
        store: { select: { name: true, code: true } },
        items: { select: { variance: true } },
      },
    }),
  ]);

  return (
    <div className="space-y-4">
      <PageHeader
        title="Stock counts"
        description="Count the shelf, compare with the books, and post the difference as an auditable adjustment."
        breadcrumbs={[{ label: 'Inventory', href: '/inventory' }, { label: 'Counts' }]}
        actions={
          hasPermission(session, 'inventory.count') ? (
            <Button asChild size="sm">
              <Link href="/inventory/counts/new">
                <Plus className="size-4" /> New count
              </Link>
            </Button>
          ) : null
        }
      />

      <Card>
        {counts.length === 0 ? (
          <EmptyState
            icon={ClipboardList}
            title="No stock counts yet"
            description="A count snapshots the book stock, records what you physically counted, and posts the variance."
            action={
              hasPermission(session, 'inventory.count') ? (
                <Button asChild size="sm">
                  <Link href="/inventory/counts/new">Start a count</Link>
                </Button>
              ) : undefined
            }
          />
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Reference</TableHead>
                <TableHead>Store</TableHead>
                <TableHead className="text-right">Lines</TableHead>
                <TableHead className="text-right">Variance lines</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>Started</TableHead>
                <TableHead>Posted</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {counts.map((count) => {
                const varianceLines = count.items.filter((item) => Number(item.variance) !== 0).length;
                return (
                  <TableRow key={count.id}>
                    <TableCell>
                      <Link href={`/inventory/counts/${count.id}`} className="font-medium text-primary hover:underline">
                        {count.reference}
                      </Link>
                    </TableCell>
                    <TableCell className="text-xs">{count.store.code}</TableCell>
                    <TableCell className="text-right tabular">{count.items.length}</TableCell>
                    <TableCell className="text-right tabular">
                      {count.status === 'DRAFT' ? (
                        <span className="text-muted-foreground">—</span>
                      ) : varianceLines > 0 ? (
                        <span className="font-medium text-warning">{varianceLines}</span>
                      ) : (
                        <span className="text-success">0</span>
                      )}
                    </TableCell>
                    <TableCell>
                      <StatusBadge status={count.status} />
                    </TableCell>
                    <TableCell className="text-2xs text-muted-foreground">{formatStamp(count.createdAt)}</TableCell>
                    <TableCell className="text-2xs text-muted-foreground">
                      {count.postedAt ? formatStamp(count.postedAt) : '—'}
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        )}
        {counts.length > 0 ? (
          <Pagination
            page={page}
            pageCount={Math.max(1, Math.ceil(total / DEFAULT_PAGE_SIZE))}
            total={total}
            pageSize={DEFAULT_PAGE_SIZE}
            basePath="/inventory/counts"
          />
        ) : null}
      </Card>
    </div>
  );
}
