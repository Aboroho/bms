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
import { ReturnActions } from './return-actions';
import { PayRefundButton } from '@/components/returns/pay-refund-button';
import { hasPermission, requirePermission } from '@/lib/auth/context';
import { prisma } from '@/lib/db/prisma';
import { formatStamp } from '@/lib/formatting/date';

export const metadata: Metadata = { title: 'Return detail' };
export const dynamic = 'force-dynamic';

export default async function ReturnDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const session = await requirePermission('returns.view');
  const { id } = await params;

  const record = await prisma.return.findUnique({
    where: { id },
    include: {
      order: { select: { id: true, orderNumber: true, customerName: true, customerPhone: true, grandTotal: true, paidTotal: true, refundedTotal: true, status: true, paymentStatus: true, refunds: { select: { amount: true, status: true } } } },
      customer: { select: { id: true, name: true, phone: true } },
      items: {
        include: {
          variant: {
            include: {
              product: { select: { name: true } },
              attributes: { include: { attribute: { select: { name: true } } }, orderBy: { sortOrder: 'asc' } },
            },
          },
        },
      },
      refunds: { orderBy: { createdAt: 'desc' } },
      receipts: { orderBy: { createdAt: 'desc' }, include: { items: true, store: { select: { code: true } } } },
      journals: { select: { id: true, entryNumber: true, entryDate: true, source: true, status: true } },
      movements: { orderBy: { createdAt: 'asc' }, include: { store: { select: { code: true } } } },
    },
  });

  if (!record) notFound();
  if (record.storeId && !session.canAccessAllStores && !session.accessibleStoreIds.includes(record.storeId)) notFound();

  const totalUnits = record.items.reduce((acc, item) => acc + Number(item.quantity), 0);
  const refunded = record.refunds.filter((refund) => ['PAID', 'APPROVED', 'PENDING'].includes(refund.status)).reduce((acc, refund) => acc + Number(refund.amount), 0);
  const orderReservedRefunded = record.order.refunds.filter((refund) => ['PAID', 'APPROVED', 'PENDING'].includes(refund.status)).reduce((acc, refund) => acc + Number(refund.amount), 0);
  const receivedRefundable = record.items.reduce((total, item) => {
    const quantity = Number(item.quantity);
    return total + (quantity > 0 ? (Number(item.refundAmount) * Number(item.physicallyReceivedQuantity)) / quantity : 0);
  }, 0);

  const refundableBalance = Math.min(
    Math.max(0, receivedRefundable - refunded),
    Math.max(0, Number(record.order.paidTotal) - orderReservedRefunded),
  );
  const canRefund = hasPermission(session, 'returns.refund') && ['RECEIVED', 'INSPECTED', 'COMPLETED'].includes(record.status) && record.items.some((item) => item.physicallyReceivedQuantity.greaterThan(0));

  return (
    <div className="space-y-4">
      <PageHeader
        title={`Return ${record.reference}`}
        description={`Order ${record.order.orderNumber} · ${record.customer?.name ?? record.order.customerName} · requested ${formatStamp(record.requestedAt)}`}
        breadcrumbs={[{ label: 'Returns', href: '/returns' }, { label: record.reference }]}
        actions={
          <>
            <StatusBadge status={record.status} />
            <Button asChild variant="ghost" size="sm">
              <Link href="/returns">
                <ArrowLeft className="size-4" /> Back
              </Link>
            </Button>
            <ReturnActions
              returnId={record.id}
              orderId={record.order.id}
              remaining={refundableBalance}
              canRefund={canRefund}
              canException={hasPermission(session, 'returns.refund_exception')}
            />
          </>
        }
      />

      <div className="grid gap-3 sm:grid-cols-4">
        <Card>
          <CardContent className="p-4">
            <p className="text-xs text-muted-foreground">Units returned</p>
            <p className="mt-1 text-lg font-semibold tabular">
              <Qty value={totalUnits} />
            </p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <p className="text-xs text-muted-foreground">Refundable</p>
            <p className="mt-1 text-lg font-semibold tabular">
              <Money value={record.refundableAmount} />
            </p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <p className="text-xs text-muted-foreground">Refunded</p>
            <p className={`mt-1 text-lg font-semibold tabular ${refunded > 0 ? 'text-success' : ''}`}>
              <Money value={refunded} />
            </p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <p className="text-xs text-muted-foreground">Restock value</p>
            <p className="mt-1 text-lg font-semibold tabular">
              <Money value={record.restockAmount} muted />
            </p>
            {Number(record.damagedAmount) > 0 ? (
              <p className="text-2xs text-destructive">
                <Money value={record.damagedAmount} /> damaged
              </p>
            ) : null}
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Returned items</CardTitle>
          <CardDescription>{record.reason}</CardDescription>
        </CardHeader>
        <CardContent className="px-0 pb-0">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Product</TableHead>
                <TableHead className="text-right">Qty</TableHead>
                <TableHead className="text-right">Unit refund</TableHead>
                <TableHead className="text-right">Refund amount</TableHead>
                <TableHead>Receipt / disposition</TableHead>
                <TableHead className="text-right">Received</TableHead>
                <TableHead className="text-right">Sellable</TableHead>
                <TableHead className="text-right">Damaged</TableHead>
                <TableHead className="text-right">Non-sellable</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {record.items.map((item) => (
                <TableRow key={item.id}>
                  <TableCell>
                    <p className="text-sm">{item.variant.product.name}</p>
                    <p className="text-2xs text-muted-foreground">
                      {item.variant.attributes.length > 0
                        ? ` · ${item.variant.attributes.map((a) => `${a.attribute.name}: ${a.value}`).join(', ')}`
                        : ''}
                    </p>
                  </TableCell>
                  <TableCell className="text-right tabular">
                    <Qty value={item.quantity} />
                  </TableCell>
                  <TableCell className="text-right text-xs">
                    <Money value={item.unitRefund} muted />
                  </TableCell>
                  <TableCell className="text-right">
                    <Money value={item.refundAmount} />
                  </TableCell>
                  <TableCell>
                    <Badge variant={item.physicallyReceivedQuantity.greaterThan(0) ? 'success' : 'muted'}>
                      {item.physicallyReceivedQuantity.greaterThan(0) ? item.inspectionResult.replaceAll('_', ' ').toLowerCase() : 'awaiting receipt'}
                    </Badge>
                    {item.inspectionNotes ? <p className="mt-0.5 text-2xs text-muted-foreground">{item.inspectionNotes}</p> : null}
                  </TableCell>
                  <TableCell className="text-right tabular">
                    <Qty value={item.physicallyReceivedQuantity} muted={item.physicallyReceivedQuantity.isZero()} />
                  </TableCell>
                  <TableCell className="text-right tabular text-success">
                    {Number(item.restockedQuantity) > 0 ? <Qty value={item.restockedQuantity} /> : '—'}
                  </TableCell>
                  <TableCell className="text-right tabular text-destructive">
                    {Number(item.damagedQuantity) > 0 ? <Qty value={item.damagedQuantity} /> : '—'}
                  </TableCell>
                  <TableCell className="text-right tabular text-muted-foreground">
                    {Number(item.nonSellableQuantity) > 0 ? <Qty value={item.nonSellableQuantity} /> : '—'}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Timeline</CardTitle>
          </CardHeader>
          <CardContent className="space-y-2 text-xs">
            <Step label="Requested" at={record.requestedAt} done />
            <Step label="Approved" at={record.approvedAt} done={!!record.approvedAt} />
            <Step label="Received" at={record.receivedAt} done={!!record.receivedAt} />
            <Step label="Inspected" at={record.inspectedAt} done={!!record.inspectedAt} />
            <Step label="Completed" at={record.completedAt} done={!!record.completedAt} />
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Refunds</CardTitle>
          </CardHeader>
          <CardContent className="space-y-2">
            {record.refunds.length === 0 ? (
              <p className="text-xs text-muted-foreground">No refund recorded yet.</p>
            ) : (
              record.refunds.map((refund) => (
                <div key={refund.id} className="flex items-center justify-between text-xs">
                  <div>
                    <p className="font-medium">{refund.reference}</p>
                    <p className="text-2xs text-muted-foreground">
                      {refund.method.replaceAll('_', ' ').toLowerCase()} · {formatStamp(refund.createdAt)}
                      {refund.isException ? ' · exception' : ''}
                    </p>
                  </div>
                  <div className="text-right">
                    <Money value={refund.amount} />
                    <p className="text-2xs">
                      <StatusBadge status={refund.status} />
                    </p>
                    {hasPermission(session, 'returns.refund') && ['APPROVED', 'PENDING'].includes(refund.status) ? (
                      <PayRefundButton refundId={refund.id} amount={refund.amount.toFixed(2)} />
                    ) : null}
                  </div>
                </div>
              ))
            )}
          </CardContent>
        </Card>

        {record.journals.length > 0 ? (
          <Card>
            <CardHeader>
              <CardTitle>Accounting entries</CardTitle>
            </CardHeader>
            <CardContent className="space-y-2">
              {record.journals.map((journal) => (
                <div key={journal.id} className="flex items-center justify-between text-xs">
                  <Link href={`/accounting/journals/${journal.id}`} className="font-medium text-primary hover:underline">
                    {journal.entryNumber}
                  </Link>
                  <Badge variant="muted">{journal.source.replaceAll('_', ' ').toLowerCase()}</Badge>
                </div>
              ))}
            </CardContent>
          </Card>
        ) : null}

        {record.receipts.length > 0 ? (
          <Card>
            <CardHeader>
              <CardTitle>Physical receipts</CardTitle>
              <CardDescription>Each receipt records immediate stock disposition.</CardDescription>
            </CardHeader>
            <CardContent className="space-y-2">
              {record.receipts.map((receipt) => (
                <div key={receipt.id} className="rounded-md border p-2 text-xs">
                  <div className="flex items-center justify-between">
                    <span className="font-medium">{receipt.store.code}</span>
                    <span className="text-muted-foreground">{formatStamp(receipt.createdAt)}</span>
                  </div>
                  {receipt.notes ? <p className="mt-1 text-muted-foreground">{receipt.notes}</p> : null}
                  <ul className="mt-1 space-y-0.5 text-2xs text-muted-foreground">
                    {receipt.items.map((item) => (
                      <li key={item.id} className="flex justify-between gap-2">
                        <span>{item.disposition.replaceAll('_', ' ').toLowerCase()}</span>
                        <Qty value={item.quantity} />
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </CardContent>
          </Card>
        ) : null}

        {record.movements.length > 0 ? (
          <Card>
            <CardHeader>
              <CardTitle>Stock movements</CardTitle>
            </CardHeader>
            <CardContent className="space-y-2">
              {record.movements.map((movement) => (
                <div key={movement.id.toString()} className="flex items-center justify-between text-xs">
                  <div>
                    <p className="font-medium">{movement.type.replaceAll('_', ' ').toLowerCase()}</p>
                    <p className="text-2xs text-muted-foreground">
                      {movement.store.code} · {formatStamp(movement.createdAt)}
                    </p>
                  </div>
                  <Qty value={movement.quantity} />
                </div>
              ))}
            </CardContent>
          </Card>
        ) : null}
      </div>

      {record.notes ? (
        <Card>
          <CardContent className="p-3 text-xs text-muted-foreground">{record.notes}</CardContent>
        </Card>
      ) : null}
    </div>
  );
}

function Step({ label, at, done }: { label: string; at: Date | null; done: boolean }) {
  return (
    <div className="flex items-center justify-between">
      <span className="flex items-center gap-1.5">
        <span className={`size-1.5 rounded-full ${done ? 'bg-success' : 'bg-border'}`} />
        <span className={done ? 'text-foreground' : 'text-muted-foreground'}>{label}</span>
      </span>
      <span className="text-2xs text-muted-foreground">{at ? formatStamp(at) : 'pending'}</span>
    </div>
  );
}
