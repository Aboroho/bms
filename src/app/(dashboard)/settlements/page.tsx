import type { Metadata } from 'next';
import Link from 'next/link';
import { Banknote } from 'lucide-react';
import { PageHeader } from '@/components/shared/page-header';
import { Pagination } from '@/components/shared/pagination';
import { Money } from '@/components/shared/money';
import { StatusBadge } from '@/components/ui/badge';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { EmptyState } from '@/components/ui/empty-state';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Alert } from '@/components/ui/alert';
import { SettlementToolbar } from './settlement-toolbar';
import { hasPermission, requirePermission } from '@/lib/auth/context';
import { prisma } from '@/lib/db/prisma';
import { DEFAULT_PAGE_SIZE, getEnum, getInt, pageToSkip } from '@/lib/http/params';
import { formatDate } from '@/lib/formatting/date';
import { isSteadfastConfigured } from '@/server/integrations/steadfast/adapter';

export const metadata: Metadata = { title: 'Courier settlements' };
export const dynamic = 'force-dynamic';

export default async function SettlementsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const session = await requirePermission('payments.view');
  const params = await searchParams;
  const page = getInt(params, 'page', 1, { min: 1 });
  const status = getEnum(params, 'status', ['RECEIVED_FROM_PROVIDER', 'PARTIALLY_MATCHED', 'MATCHED', 'RECONCILED', 'ON_HOLD'] as const);

  const where = status ? { status: status as never } : {};
  const [total, payments, openCount, pending, reconciled] = await Promise.all([
    prisma.courierPayment.count({ where }),
    prisma.courierPayment.findMany({
      where,
      orderBy: [{ providerDate: 'desc' }, { createdAt: 'desc' }],
      skip: pageToSkip(page, DEFAULT_PAGE_SIZE),
      take: DEFAULT_PAGE_SIZE,
      include: { _count: { select: { orders: true } } },
    }),
    prisma.courierPayment.count({ where: { status: { in: ['RECEIVED_FROM_PROVIDER', 'PARTIALLY_MATCHED'] } } }),
    prisma.courierPayment.aggregate({
      where: { status: { in: ['RECEIVED_FROM_PROVIDER', 'PARTIALLY_MATCHED', 'MATCHED'] } },
      _sum: { netAmount: true },
    }),
    prisma.courierPayment.aggregate({ where: { status: 'RECONCILED' }, _sum: { netAmount: true } }),
  ]);

  return (
    <div className="space-y-4">
      <PageHeader
        title="Courier settlements"
        description="Provider COD statements, matched line by line to orders, then reconciled into cash and journals."
        breadcrumbs={[{ label: 'Dashboard', href: '/dashboard' }, { label: 'Settlements' }]}
        actions={
          <SettlementToolbar
            configured={isSteadfastConfigured()}
            canSync={hasPermission(session, 'payments.sync')}
            canReconcile={hasPermission(session, 'payments.reconcile')}
          />
        }
      />

      <Alert variant="info" title="How settlement works">
        A settlement is only posted when every line is matched to an order. The gross COD is allocated to each order, the courier fees become an
        expense, and any remainder is held in the unallocated account instead of being forced onto an order.
      </Alert>

      <div className="grid gap-3 sm:grid-cols-3">
        <Card>
          <CardContent className="p-4">
            <p className="text-xs text-muted-foreground">Awaiting reconciliation</p>
            <p className="mt-1 text-lg font-semibold tabular">{openCount}</p>
            <p className="text-2xs text-muted-foreground">payment(s)</p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <p className="text-xs text-muted-foreground">Pending COD value</p>
            <p className="mt-1 text-lg font-semibold tabular">
              <Money value={pending._sum.netAmount ?? 0} />
            </p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <p className="text-xs text-muted-foreground">Reconciled to date</p>
            <p className="mt-1 text-lg font-semibold tabular text-success">
              <Money value={reconciled._sum.netAmount ?? 0} />
            </p>
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Provider payments</CardTitle>
          <CardDescription>Imported from Steadfast by provider payment id — duplicates are impossible.</CardDescription>
        </CardHeader>
        <CardContent className="px-0 pb-0">
          {payments.length === 0 ? (
            <EmptyState
              icon={Banknote}
              title="No settlements imported"
              description="Sync from the courier once a payout has been made, or pull a specific payment by its id."
            />
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Payment</TableHead>
                  <TableHead>Provider date</TableHead>
                  <TableHead className="text-right">Gross COD</TableHead>
                  <TableHead className="text-right">Deductions</TableHead>
                  <TableHead className="text-right">Net</TableHead>
                  <TableHead className="text-right">Lines</TableHead>
                  <TableHead>Status</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {payments.map((payment) => (
                  <TableRow key={payment.id}>
                    <TableCell>
                      <Link href={`/settlements/${payment.id}`} className="font-medium text-primary hover:underline">
                        {payment.providerPaymentId}
                      </Link>
                      <span className="block text-2xs text-muted-foreground">{payment.provider}</span>
                    </TableCell>
                    <TableCell className="text-xs">{payment.providerDate ? formatDate(payment.providerDate) : '—'}</TableCell>
                    <TableCell className="text-right text-xs">
                      <Money value={payment.grossAmount} muted />
                    </TableCell>
                    <TableCell className="text-right text-xs text-destructive">
                      <Money value={Number(payment.codChargeTotal) + Number(payment.deliveryChargeTotal) + Number(payment.otherDeduction)} muted />
                    </TableCell>
                    <TableCell className="text-right">
                      <Money value={payment.netAmount} />
                    </TableCell>
                    <TableCell className="text-right text-xs tabular">{payment._count.orders}</TableCell>
                    <TableCell>
                      <StatusBadge status={payment.status} />
                      {Number(payment.unallocatedAmount) > 0 ? (
                        <span className="mt-0.5 block text-2xs text-warning">
                          <Money value={payment.unallocatedAmount} muted /> unallocated
                        </span>
                      ) : null}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
        {payments.length > 0 ? (
          <Pagination
            page={page}
            pageCount={Math.max(1, Math.ceil(total / DEFAULT_PAGE_SIZE))}
            total={total}
            pageSize={DEFAULT_PAGE_SIZE}
            basePath="/settlements"
            searchParams={{ status }}
          />
        ) : null}
      </Card>
    </div>
  );
}
