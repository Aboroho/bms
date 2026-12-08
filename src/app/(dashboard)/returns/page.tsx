import type { Metadata } from 'next';
import Link from 'next/link';
import { ArrowLeftRight, Plus, Undo2 } from 'lucide-react';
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

export const metadata: Metadata = { title: 'Returns & exchanges' };
export const dynamic = 'force-dynamic';

export default async function ReturnsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const session = await requirePermission('returns.view');
  const params = await searchParams;
  const page = getInt(params, 'page', 1, { min: 1 });
  const status = getEnum(params, 'status', ['REQUESTED', 'APPROVED', 'IN_TRANSIT', 'RECEIVED', 'INSPECTED', 'COMPLETED', 'REJECTED', 'CANCELLED'] as const);

  const storeIds = session.canAccessAllStores ? undefined : session.accessibleStoreIds;
  const where = {
    ...(status ? { status: status as never } : {}),
    ...(storeIds ? { storeId: { in: storeIds } } : {}),
  };

  const [total, returns, counts] = await Promise.all([
    prisma.return.count({ where }),
    prisma.return.findMany({
      where,
      orderBy: { requestedAt: 'desc' },
      skip: pageToSkip(page, DEFAULT_PAGE_SIZE),
      take: DEFAULT_PAGE_SIZE,
      include: {
        order: { select: { orderNumber: true, id: true } },
        customer: { select: { name: true, phone: true } },
        items: { select: { quantity: true, refundAmount: true, physicallyReceivedQuantity: true } },
        refunds: { select: { amount: true, status: true } },
      },
    }),
    prisma.return.groupBy({
      by: ['status'],
      ...(storeIds ? { where: { storeId: { in: storeIds } } } : {}),
      _count: { _all: true },
    }),
  ]);

  const countMap = new Map<string, number>(counts.map((c) => [c.status as string, c._count._all]));

  return (
    <div className="space-y-4">
      <PageHeader
        title="Returns & exchanges"
        description="Return Processing does not change stock. Physical receipt requires immediate Sellable, Damaged or Non-Sellable disposition."
        breadcrumbs={[{ label: 'Dashboard', href: '/dashboard' }, { label: 'Returns' }]}
        actions={
          hasPermission(session, 'returns.initiate') ? (
            <div className="flex gap-2">
              {hasPermission(session, 'orders.create') ? (
                <Button asChild size="sm" variant="outline">
                  <Link href="/returns/exchanges/new">
                    <ArrowLeftRight className="size-4" /> New exchange
                  </Link>
                </Button>
              ) : null}
              <Button asChild size="sm">
                <Link href="/returns/new">
                  <Plus className="size-4" /> New return
                </Link>
              </Button>
            </div>
          ) : null
        }
      />

      <div className="flex flex-wrap gap-1.5">
        {[
          { label: 'Awaiting approval', value: 'REQUESTED' },
          { label: 'Awaiting receipt', value: 'APPROVED' },
          { label: 'Partially received', value: 'RECEIVED' },
          { label: 'Completed', value: 'COMPLETED' },
        ].map((tab) => (
          <Link
            key={tab.value}
            href={`/returns?status=${tab.value}`}
            className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs ${
              status === tab.value ? 'border-primary bg-primary/10 font-medium text-primary' : 'bg-background text-muted-foreground hover:bg-muted'
            }`}
          >
            {tab.label}
            <span className="rounded bg-muted px-1 text-2xs">{countMap.get(tab.value) ?? 0}</span>
          </Link>
        ))}
        <Link
          href="/returns"
          className={`inline-flex items-center rounded-md border px-2.5 py-1 text-xs ${
            !status ? 'border-primary bg-primary/10 font-medium text-primary' : 'bg-background text-muted-foreground hover:bg-muted'
          }`}
        >
          All
        </Link>
      </div>

      <Card>
        <div className="flex flex-wrap items-center gap-2 border-b p-3">
          <FilterSelect
            paramName="status"
            placeholder="All statuses"
            options={['REQUESTED', 'APPROVED', 'IN_TRANSIT', 'RECEIVED', 'INSPECTED', 'COMPLETED', 'REJECTED', 'CANCELLED'].map((value) => ({
              value,
              label: value.replaceAll('_', ' ').toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase()),
            }))}
            className="w-[190px]"
          />
          <span className="ml-auto text-xs text-muted-foreground">{total.toLocaleString()} return(s)</span>
        </div>

        {returns.length === 0 ? (
          <EmptyState
            icon={Undo2}
            title={status ? 'No returns in this state' : 'No returns yet'}
            description="Start from the original delivered order. Nothing is restocked until physical receipt and disposition are recorded."
            action={
              hasPermission(session, 'returns.initiate') ? (
                <Button asChild size="sm">
                  <Link href="/returns/new">Record a return</Link>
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
                <TableHead className="text-right">Units</TableHead>
                <TableHead className="text-right">Refundable</TableHead>
                <TableHead className="text-right">Refunded</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>Requested</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {returns.map((record) => {
                const refunded = record.refunds
                  .filter((refund) => ['PAID', 'APPROVED', 'PENDING'].includes(refund.status))
                  .reduce((acc, refund) => acc + Number(refund.amount), 0);
                const units = record.items.reduce((acc, item) => acc + Number(item.quantity), 0);
                const outstanding = record.items.filter((item) => item.physicallyReceivedQuantity.lessThan(item.quantity)).length;
                return (
                  <TableRow key={record.id}>
                    <TableCell>
                      <Link href={`/returns/${record.id}`} className="font-medium text-primary hover:underline">
                        {record.reference}
                      </Link>
                      <span className="block text-2xs text-muted-foreground">{record.reason.slice(0, 40)}</span>
                    </TableCell>
                    <TableCell>
                      <Link href={`/orders/${record.order.id}`} className="text-xs hover:underline">
                        {record.order.orderNumber}
                      </Link>
                    </TableCell>
                    <TableCell className="max-w-[150px] truncate text-xs">{record.customer?.name ?? '—'}</TableCell>
                    <TableCell className="text-right tabular">{units}</TableCell>
                    <TableCell className="text-right">
                      <Money value={record.refundableAmount} />
                    </TableCell>
                    <TableCell className="text-right">
                      {refunded > 0 ? <Money value={refunded} /> : <span className="text-2xs text-muted-foreground">—</span>}
                    </TableCell>
                    <TableCell>
                      <div className="flex flex-col items-start gap-0.5">
                        <StatusBadge status={record.status} />
                        {record.status === 'RECEIVED' && outstanding > 0 ? (
                          <span className="text-2xs text-warning">{outstanding} line(s) awaiting receipt</span>
                        ) : null}
                      </div>
                    </TableCell>
                    <TableCell className="whitespace-nowrap text-2xs text-muted-foreground">
                      {formatStamp(record.requestedAt)}
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        )}

        {returns.length > 0 ? (
          <Pagination
            page={page}
            pageCount={Math.max(1, Math.ceil(total / DEFAULT_PAGE_SIZE))}
            total={total}
            pageSize={DEFAULT_PAGE_SIZE}
            basePath="/returns"
            searchParams={{ status }}
          />
        ) : null}
      </Card>
    </div>
  );
}
