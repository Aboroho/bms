import type { Metadata } from 'next';
import Link from 'next/link';
import { Factory, Plus } from 'lucide-react';
import { PageHeader } from '@/components/shared/page-header';
import { Pagination } from '@/components/shared/pagination';
import { Money } from '@/components/shared/money';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { EmptyState } from '@/components/ui/empty-state';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Badge } from '@/components/ui/badge';
import { hasPermission, requirePermission } from '@/lib/auth/context';
import { prisma } from '@/lib/db/prisma';
import { DEFAULT_PAGE_SIZE, getInt, pageToSkip } from '@/lib/http/params';
import { formatStamp } from '@/lib/formatting/date';

export const metadata: Metadata = { title: 'Production' };
export const dynamic = 'force-dynamic';

export default async function ProductionPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const session = await requirePermission('production.manage');
  const params = await searchParams;
  const page = getInt(params, 'page', 1, { min: 1 });
  const where = session.canAccessAllStores ? {} : { storeId: { in: session.accessibleStoreIds } };

  const [total, batches] = await Promise.all([
    prisma.productionBatch.count({ where }),
    prisma.productionBatch.findMany({
      where,
      orderBy: { producedAt: 'desc' },
      skip: pageToSkip(page, DEFAULT_PAGE_SIZE),
      take: DEFAULT_PAGE_SIZE,
      include: {
        store: { select: { code: true } },
        _count: { select: { inputs: true, outputs: true } },
      },
    }),
  ]);

  return (
    <div className="space-y-4">
      <PageHeader
        title="Production & repacking"
        description="Assemble bundles or repack bulk stock. Component cost is carried into the finished goods, so total stock value is unchanged."
        breadcrumbs={[{ label: 'Inventory', href: '/inventory' }, { label: 'Production' }]}
        actions={
          hasPermission(session, 'production.manage') ? (
            <Button asChild size="sm">
              <Link href="/inventory/production/new">
                <Plus className="size-4" /> New batch
              </Link>
            </Button>
          ) : null
        }
      />

      <Card>
        {batches.length === 0 ? (
          <EmptyState
            icon={Factory}
            title="No production batches yet"
            description="A batch consumes components (at weighted-average cost) and produces finished goods at exactly the same total value."
            action={
              hasPermission(session, 'production.manage') ? (
                <Button asChild size="sm">
                  <Link href="/inventory/production/new">Create a batch</Link>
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
                <TableHead className="text-center">Components → Outputs</TableHead>
                <TableHead className="text-right">Input cost</TableHead>
                <TableHead>Produced</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {batches.map((batch) => (
                <TableRow key={batch.id}>
                  <TableCell className="font-medium">{batch.reference}</TableCell>
                  <TableCell className="text-xs">{batch.store.code}</TableCell>
                  <TableCell className="text-center">
                    <Badge variant="muted">
                      {batch._count.inputs} → {batch._count.outputs}
                    </Badge>
                  </TableCell>
                  <TableCell className="text-right">
                    <Money value={batch.totalInputCost} />
                  </TableCell>
                  <TableCell className="text-2xs text-muted-foreground">{formatStamp(batch.producedAt)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
        {batches.length > 0 ? (
          <Pagination
            page={page}
            pageCount={Math.max(1, Math.ceil(total / DEFAULT_PAGE_SIZE))}
            total={total}
            pageSize={DEFAULT_PAGE_SIZE}
            basePath="/inventory/production"
          />
        ) : null}
      </Card>
    </div>
  );
}
