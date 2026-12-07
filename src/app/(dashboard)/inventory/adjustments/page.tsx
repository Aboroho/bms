import type { Metadata } from 'next';
import Link from 'next/link';
import { Plus, SlidersHorizontal } from 'lucide-react';
import { PageHeader } from '@/components/shared/page-header';
import { Pagination } from '@/components/shared/pagination';
import { Money, Qty } from '@/components/shared/money';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { EmptyState } from '@/components/ui/empty-state';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { hasPermission, requirePermission } from '@/lib/auth/context';
import { prisma } from '@/lib/db/prisma';
import { DEFAULT_PAGE_SIZE, getInt, pageToSkip } from '@/lib/http/params';
import { formatStamp } from '@/lib/formatting/date';

export const metadata: Metadata = { title: 'Stock adjustments' };
export const dynamic = 'force-dynamic';

export default async function AdjustmentsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const session = await requirePermission('inventory.adjust');
  const params = await searchParams;
  const page = getInt(params, 'page', 1, { min: 1 });
  const storeIds = session.canAccessAllStores ? undefined : session.accessibleStoreIds;

  const where = { ...(storeIds ? { storeId: { in: storeIds } } : {}) };

  const [total, adjustments] = await Promise.all([
    prisma.stockAdjustment.count({ where }),
    prisma.stockAdjustment.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      skip: pageToSkip(page, DEFAULT_PAGE_SIZE),
      take: DEFAULT_PAGE_SIZE,
      include: {
        store: { select: { name: true, code: true } },
        performedBy: { select: { name: true } },
        items: { select: { quantity: true, lineValue: true } },
      },
    }),
  ]);

  return (
    <div className="space-y-4">
      <PageHeader
        title="Stock adjustments"
        description="Every write-off and correction, with who posted it and why."
        breadcrumbs={[{ label: 'Inventory', href: '/inventory' }, { label: 'Adjustments' }]}
        actions={
          hasPermission(session, 'inventory.adjust') ? (
            <Button asChild size="sm">
              <Link href="/inventory/adjustments/new">
                <Plus className="size-4" /> New adjustment
              </Link>
            </Button>
          ) : null
        }
      />

      <Card>
        {adjustments.length === 0 ? (
          <EmptyState
            icon={SlidersHorizontal}
            title="No adjustments yet"
            description="Stock write-offs and corrections will be listed here with their reason and value."
          />
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Reference</TableHead>
                <TableHead>Store</TableHead>
                <TableHead>Reason</TableHead>
                <TableHead className="text-right">Lines</TableHead>
                <TableHead className="text-right">Units</TableHead>
                <TableHead className="text-right">Value</TableHead>
                <TableHead>By</TableHead>
                <TableHead>When</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {adjustments.map((adjustment) => {
                const units = adjustment.items.reduce((acc, item) => acc + Number(item.quantity), 0);
                const value = adjustment.items.reduce((acc, item) => acc + Number(item.lineValue ?? 0), 0);
                return (
                  <TableRow key={adjustment.id}>
                    <TableCell className="font-medium">{adjustment.reference}</TableCell>
                    <TableCell className="text-xs">{adjustment.store.code}</TableCell>
                    <TableCell>
                      <Badge variant={['FOUND', 'DATA_CORRECTION'].includes(adjustment.reason) ? 'success' : 'warning'}>
                        {adjustment.reason.replaceAll('_', ' ').toLowerCase()}
                      </Badge>
                    </TableCell>
                    <TableCell className="text-right tabular">{adjustment.items.length}</TableCell>
                    <TableCell className="text-right tabular">
                      <Qty value={units} />
                    </TableCell>
                    <TableCell className="text-right">
                      <Money value={value} />
                    </TableCell>
                    <TableCell className="text-xs text-muted-foreground">{adjustment.performedBy?.name ?? '—'}</TableCell>
                    <TableCell className="whitespace-nowrap text-2xs text-muted-foreground">
                      {formatStamp(adjustment.createdAt)}
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        )}
        {adjustments.length > 0 ? (
          <Pagination
            page={page}
            pageCount={Math.max(1, Math.ceil(total / DEFAULT_PAGE_SIZE))}
            total={total}
            pageSize={DEFAULT_PAGE_SIZE}
            basePath="/inventory/adjustments"
          />
        ) : null}
      </Card>
    </div>
  );
}
