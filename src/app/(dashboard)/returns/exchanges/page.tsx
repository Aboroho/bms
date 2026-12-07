import type { Metadata } from 'next';
import Link from 'next/link';
import { ArrowLeftRight, Plus } from 'lucide-react';
import { PageHeader } from '@/components/shared/page-header';
import { Pagination } from '@/components/shared/pagination';
import { Money } from '@/components/shared/money';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { EmptyState } from '@/components/ui/empty-state';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { requirePermission, hasPermission } from '@/lib/auth/context';
import { prisma } from '@/lib/db/prisma';
import { DEFAULT_PAGE_SIZE, getInt, pageToSkip } from '@/lib/http/params';
import { formatStamp } from '@/lib/formatting/date';

export const metadata: Metadata = { title: 'Exchanges' };
export const dynamic = 'force-dynamic';

export default async function ExchangesPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const session = await requirePermission('returns.view');
  const params = await searchParams;
  const page = getInt(params, 'page', 1, { min: 1 });
  // Exchange carries no storeId of its own; scope through the order it belongs to.
  const scope = session.canAccessAllStores ? {} : { order: { storeId: { in: session.accessibleStoreIds } } };

  const [total, exchanges] = await Promise.all([
    prisma.exchange.count({ where: scope }),
    prisma.exchange.findMany({
      where: scope,
      orderBy: { createdAt: 'desc' },
      skip: pageToSkip(page, DEFAULT_PAGE_SIZE),
      take: DEFAULT_PAGE_SIZE,
      include: {
        order: { select: { id: true, orderNumber: true, customerName: true } },
        items: { select: { direction: true, quantity: true, lineTotal: true } },
      },
    }),
  ]);

  return (
    <div className="space-y-4">
      <PageHeader
        title="Exchanges"
        description="A swap of goods: the returned item is reversed at the price paid, the replacement is a counter sale, and only the difference moves cash."
        breadcrumbs={[
          { label: 'Returns', href: '/returns' },
          { label: 'Exchanges' },
        ]}
        actions={
          hasPermission(session, ['returns.manage', 'exchanges.manage']) ? (
            <Button asChild size="sm">
              <Link href="/returns/exchanges/new">
                <Plus className="size-4" /> New exchange
              </Link>
            </Button>
          ) : null
        }
      />

      <Card>
        {exchanges.length === 0 ? (
          <EmptyState
            icon={ArrowLeftRight}
            title="No exchanges yet"
            description="An exchange records both halves in one transaction: the returned units come back into stock and the replacement leaves it."
            action={
              hasPermission(session, ['returns.manage', 'exchanges.manage']) ? (
                <Button asChild size="sm">
                  <Link href="/returns/exchanges/new">Record an exchange</Link>
                </Button>
              ) : undefined
            }
          />
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Reference</TableHead>
                <TableHead>Order</TableHead>
                <TableHead>Customer</TableHead>
                <TableHead className="text-right">Returned</TableHead>
                <TableHead className="text-right">Replacement</TableHead>
                <TableHead className="text-right">Fee</TableHead>
                <TableHead className="text-right">Difference</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>When</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {exchanges.map((exchange) => {
                const returned = exchange.items
                  .filter((item) => item.direction === 'IN')
                  .reduce((total, item) => total + Number(item.lineTotal), 0);
                const replacement = exchange.items
                  .filter((item) => item.direction === 'OUT')
                  .reduce((total, item) => total + Number(item.lineTotal), 0);
                const difference = Number(exchange.priceDifference);
                return (
                  <TableRow key={exchange.id}>
                    <TableCell>
                      <span className="font-medium">{exchange.reference}</span>
                      <span className="block text-2xs text-muted-foreground">{exchange.reason.slice(0, 40)}</span>
                    </TableCell>
                    <TableCell>
                      <Link href={`/orders/${exchange.order.id}`} className="text-xs hover:underline">
                        {exchange.order.orderNumber}
                      </Link>
                    </TableCell>
                    <TableCell className="max-w-[150px] truncate text-xs">{exchange.order.customerName}</TableCell>
                    <TableCell className="text-right text-xs tabular">
                      <Money value={returned} muted />
                    </TableCell>
                    <TableCell className="text-right text-xs tabular">
                      <Money value={replacement} />
                    </TableCell>
                    <TableCell className="text-right text-xs tabular">
                      <Money value={exchange.exchangeCharge} muted />
                    </TableCell>
                    <TableCell className="text-right text-xs tabular">
                      {difference === 0 ? (
                        <span className="text-muted-foreground">even swap</span>
                      ) : (
                        <span className={difference > 0 ? 'text-success' : 'text-warning'}>
                          {difference > 0 ? 'collect ' : 'refund '}
                          <Money value={Math.abs(difference)} />
                        </span>
                      )}
                    </TableCell>
                    <TableCell className="text-xs text-muted-foreground">
                      {exchange.status.replaceAll('_', ' ').toLowerCase()}
                    </TableCell>
                    <TableCell className="whitespace-nowrap text-2xs text-muted-foreground">
                      {formatStamp(exchange.completedAt ?? exchange.createdAt)}
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        )}

        {exchanges.length > 0 ? (
          <Pagination
            page={page}
            pageCount={Math.max(1, Math.ceil(total / DEFAULT_PAGE_SIZE))}
            total={total}
            pageSize={DEFAULT_PAGE_SIZE}
            basePath="/returns/exchanges"
            searchParams={{}}
          />
        ) : null}
      </Card>
    </div>
  );
}
