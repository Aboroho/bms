import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ArrowLeft } from 'lucide-react';
import { PageHeader } from '@/components/shared/page-header';
import { Money, Qty } from '@/components/shared/money';
import { StatusBadge, Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Alert } from '@/components/ui/alert';
import { SettlementActions } from './settlement-actions';
import { hasPermission, requirePermission } from '@/lib/auth/context';
import { prisma } from '@/lib/db/prisma';
import { formatStamp } from '@/lib/formatting/date';

export const metadata: Metadata = { title: 'Settlement' };
export const dynamic = 'force-dynamic';

export default async function SettlementDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const session = await requirePermission('payments.view');
  const { id } = await params;

  const payment = await prisma.courierPayment.findUnique({
    where: { id },
    include: {
      orders: {
        orderBy: { createdAt: 'asc' },
        include: { consignment: { select: { trackingCode: true } } },
      },
      payment: { select: { reference: true, receivedAt: true, amount: true } },
      journals: { select: { id: true, entryNumber: true, status: true } },
    },
  });

  if (!payment) notFound();

  const matchedIds = payment.orders.map((line) => line.matchedOrderId).filter((value): value is string => !!value);
  const matchedOrders = matchedIds.length
    ? await prisma.order.findMany({
        where: { id: { in: matchedIds } },
        select: { id: true, orderNumber: true, customerName: true, paidTotal: true, paymentStatus: true },
      })
    : [];
  const orderMap = new Map(matchedOrders.map((order) => [order.id, order]));

  const unmatched = payment.orders.filter((line) => !line.matchedOrderId).length;
  const allocated = payment.orders.reduce((acc, line) => acc + (line.matchedOrderId ? Number(line.collectedAmount) : 0), 0);
  const deductions = Number(payment.codChargeTotal) + Number(payment.deliveryChargeTotal) + Number(payment.otherDeduction);

  return (
    <div className="space-y-4">
      <PageHeader
        title={`Settlement ${payment.providerPaymentId}`}
        description={`${payment.provider} · provider date ${payment.providerDate ? formatStamp(payment.providerDate) : 'unknown'} · ${payment.orders.length} line(s)`}
        breadcrumbs={[{ label: 'Settlements', href: '/settlements' }, { label: payment.providerPaymentId }]}
        actions={
          <>
            <StatusBadge status={payment.status} />
            <Button asChild variant="ghost" size="sm">
              <Link href="/settlements">
                <ArrowLeft className="size-4" /> Back
              </Link>
            </Button>
            <SettlementActions
              courierPaymentId={payment.id}
              status={payment.status}
              unmatched={unmatched}
              canReconcile={hasPermission(session, 'payments.reconcile')}
              lines={payment.orders.map((line) => ({
                id: line.id,
                trackingCode: line.trackingCode ?? line.consignment?.trackingCode ?? null,
                invoice: line.invoice ?? null,
                collectedAmount: line.collectedAmount.toString(),
                codCharge: line.codCharge.toString(),
                deliveryCharge: line.deliveryCharge.toString(),
                otherDeduction: line.otherDeduction.toString(),
                netAmount: line.netAmount.toString(),
                matchedOrderId: line.matchedOrderId,
                matchedOrderNumber: line.matchedOrderId ? (orderMap.get(line.matchedOrderId)?.orderNumber ?? null) : null,
                matchStatus: line.matchStatus,
              }))}
            />
          </>
        }
      />

      <div className="grid gap-3 sm:grid-cols-4">
        <Card>
          <CardContent className="p-4">
            <p className="text-xs text-muted-foreground">Gross COD collected</p>
            <p className="mt-1 text-lg font-semibold tabular">
              <Money value={payment.grossAmount} />
            </p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <p className="text-xs text-muted-foreground">Deductions</p>
            <p className="mt-1 text-lg font-semibold tabular text-destructive">
              <Money value={deductions} muted />
            </p>
            <p className="text-2xs text-muted-foreground">
              COD {Number(payment.codChargeTotal).toFixed(0)} · delivery {Number(payment.deliveryChargeTotal).toFixed(0)}
            </p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <p className="text-xs text-muted-foreground">Net received</p>
            <p className="mt-1 text-lg font-semibold tabular text-success">
              <Money value={payment.netAmount} />
            </p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <p className="text-xs text-muted-foreground">Unallocated</p>
            <p className={`mt-1 text-lg font-semibold tabular ${Number(payment.unallocatedAmount) > 0 ? 'text-warning' : ''}`}>
              <Money value={payment.unallocatedAmount} muted />
            </p>
            {unmatched > 0 ? <p className="text-2xs text-warning">{unmatched} line(s) to match</p> : null}
          </CardContent>
        </Card>
      </div>

      {unmatched > 0 && payment.status !== 'RECONCILED' ? (
        <Alert variant="warning" title="Reconciliation is blocked">
          {unmatched} provider line(s) are not matched to an order. Match each one — or confirm it belongs to no order — before posting the
          settlement. Guessing a match would put cash on the wrong customer.
        </Alert>
      ) : null}

      <Card>
        <CardHeader>
          <CardTitle>Provider lines</CardTitle>
          <CardDescription>
            {matchedIds.length} of {payment.orders.length} matched · {formatStamp(payment.syncedAt)}
          </CardDescription>
        </CardHeader>
        <CardContent className="px-0 pb-0">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Tracking / invoice</TableHead>
                <TableHead>Matched order</TableHead>
                <TableHead className="text-right">Collected</TableHead>
                <TableHead className="text-right">COD fee</TableHead>
                <TableHead className="text-right">Delivery</TableHead>
                <TableHead className="text-right">Other</TableHead>
                <TableHead className="text-right">Net</TableHead>
                <TableHead>Match</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {payment.orders.map((line) => (
                <TableRow key={line.id} className={!line.matchedOrderId ? 'bg-warning/5' : undefined}>
                  <TableCell className="text-xs">
                    <p className="tabular">{line.trackingCode ?? line.consignment?.trackingCode ?? '—'}</p>
                    <p className="text-2xs text-muted-foreground">{line.invoice ?? line.providerOrderRef ?? ''}</p>
                  </TableCell>
                  <TableCell>
                    {line.matchedOrderId ? (
                      <>
                        <Link href={`/orders/${line.matchedOrderId}`} className="text-xs font-medium text-primary hover:underline">
                          {orderMap.get(line.matchedOrderId)?.orderNumber ?? 'order'}
                        </Link>
                        <p className="text-2xs text-muted-foreground">{orderMap.get(line.matchedOrderId)?.customerName}</p>
                      </>
                    ) : (
                      <span className="text-xs text-warning">unmatched</span>
                    )}
                  </TableCell>
                  <TableCell className="text-right text-xs tabular">
                    <Money value={line.collectedAmount} muted />
                  </TableCell>
                  <TableCell className="text-right text-2xs text-muted-foreground tabular">
                    {Number(line.codCharge) > 0 ? <Money value={line.codCharge} muted /> : '—'}
                  </TableCell>
                  <TableCell className="text-right text-2xs text-muted-foreground tabular">
                    {Number(line.deliveryCharge) > 0 ? <Money value={line.deliveryCharge} muted /> : '—'}
                  </TableCell>
                  <TableCell className="text-right text-2xs text-muted-foreground tabular">
                    {Number(line.otherDeduction) > 0 ? <Money value={line.otherDeduction} muted /> : '—'}
                  </TableCell>
                  <TableCell className="text-right">
                    <Money value={line.netAmount} />
                  </TableCell>
                  <TableCell>
                    <Badge variant={line.matchedOrderId ? 'success' : 'warning'}>
                      {line.matchStatus.replaceAll('_', ' ').toLowerCase()}
                    </Badge>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          <div className="flex items-center justify-between border-t px-4 py-2 text-xs">
            <span className="text-muted-foreground">Allocated to orders</span>
            <span className="tabular font-medium">
              <Money value={allocated} /> of <Money value={payment.grossAmount} muted />
            </span>
          </div>
        </CardContent>
      </Card>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Cash receipt</CardTitle>
          </CardHeader>
          <CardContent className="space-y-2 text-xs">
            {payment.payment ? (
              <>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Reference</span>
                  <span className="font-medium">{payment.payment.reference}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Received</span>
                  <span>{formatStamp(payment.payment.receivedAt)}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Amount</span>
                  <Money value={payment.payment.amount} />
                </div>
              </>
            ) : (
              <p className="text-muted-foreground">No cash receipt yet — it is created when the settlement is reconciled.</p>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Journal entries</CardTitle>
          </CardHeader>
          <CardContent className="space-y-2 text-xs">
            {payment.journals.length === 0 ? (
              <p className="text-muted-foreground">Nothing posted yet.</p>
            ) : (
              payment.journals.map((journal) => (
                <div key={journal.id} className="flex items-center justify-between">
                  <span className="font-medium">{journal.entryNumber}</span>
                  <StatusBadge status={journal.status} />
                </div>
              ))
            )}
          </CardContent>
        </Card>
      </div>

      <p className="text-2xs text-muted-foreground">
        Imported {formatStamp(payment.syncedAt)}
        {payment.reconciledAt ? ` · reconciled ${formatStamp(payment.reconciledAt)}` : ''} · gross{" "}
        <Qty value={payment.orders.length} /> lines
      </p>
    </div>
  );
}
