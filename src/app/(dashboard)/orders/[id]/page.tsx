import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ArrowLeft, ArrowLeftRight, CreditCard, Package, Phone, MapPin, Truck, User, History, Undo2 } from 'lucide-react';
import { PageHeader } from '@/components/shared/page-header';
import { Money, Qty } from '@/components/shared/money';
import { StatusBadge, Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Alert } from '@/components/ui/alert';
import { OrderActions, type OrderActionState } from '@/components/orders/order-actions';
import { OrderRefundAction } from '@/components/returns/order-refund-action';
import { hasPermission, assertStoreAccess, requirePermission } from '@/lib/auth/context';
import { prisma } from '@/lib/db/prisma';
import { formatStamp, formatDate } from '@/lib/formatting/date';
import { nextOrderStatuses } from '@/modules/orders/status-machine';

export const metadata: Metadata = { title: 'Order detail' };
export const dynamic = 'force-dynamic';

export default async function OrderDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const session = await requirePermission('orders.view');
  const { id } = await params;

  const order = await prisma.order.findUnique({
    where: { id },
    include: {
      items: { orderBy: { id: 'asc' } },
      store: true,
      customer: { select: { id: true, code: true, name: true, phone: true } },
      salesChannel: { select: { name: true } },
      consignment: { include: { attempts: { orderBy: { attemptNo: 'desc' }, take: 3 } } },
      statusHistory: { orderBy: { createdAt: 'desc' }, include: { actor: { select: { name: true } } } },
      payments: {
        include: { payment: { select: { reference: true, amount: true, receivedAt: true, source: true, paymentMethod: { select: { name: true } } } } },
      },
      journals: { select: { id: true, entryNumber: true, entryDate: true, source: true, description: true, status: true } },
      returnRecords: { select: { id: true, reference: true, status: true, refundableAmount: true, createdAt: true, items: { select: { orderItemId: true, quantity: true } } } },
      exchanges: { select: { id: true, reference: true, status: true, priceDifference: true, createdAt: true, items: { select: { direction: true, orderItemId: true, quantity: true, unitPrice: true, lineTotal: true, variant: { select: { sku: true, product: { select: { name: true } } } } } } } },
      refunds: { select: { id: true, reference: true, amount: true, status: true, createdAt: true } },
      discounts: true,
    },
  });

  if (!order) notFound();
  assertStoreAccess(session, order.storeId);

  const actionState: OrderActionState = {
    orderId: order.id,
    status: order.status,
    inventoryStatus: order.inventoryStatus,
    paymentStatus: order.paymentStatus,
    courierStatus: order.courierStatus,
    hasConsignment: !!order.consignment,
    consignmentState: order.consignment?.state ?? null,
    trackingCode: order.consignment?.trackingCode ?? null,
    canConfirm: (order.status === 'DRAFT' || order.status === 'ON_HOLD') && hasPermission(session, 'orders.confirm'),
    canCancel: !['CANCELLED', 'DELIVERED', 'RETURNED'].includes(order.status) && hasPermission(session, 'orders.cancel'),
    canDeliver: ['DISPATCHED', 'PENDING_DISPATCH', 'CONFIRMED'].includes(order.status) && hasPermission(session, 'orders.update_status'),
    canDispatch:
      ['CONFIRMED', 'PENDING_DISPATCH'].includes(order.status) &&
      ['RESERVED', 'PARTIALLY_RESERVED'].includes(order.inventoryStatus) &&
      !order.consignment &&
      hasPermission(session, 'orders.update_status'),
    canSubmitCourier:
      ['CONFIRMED', 'PENDING_DISPATCH'].includes(order.status) &&
      ['RESERVED', 'PARTIALLY_RESERVED'].includes(order.inventoryStatus) &&
      (!order.consignment || (order.consignment.state as string) === 'PENDING_SUBMIT' || (order.consignment.state as string) === 'FAILED' || (order.consignment.state as string) === 'NEEDS_REVIEW') &&
      hasPermission(session, 'courier.submit'),
    canOverride: hasPermission(session, 'orders.override_status'),
    nextStatuses: nextOrderStatuses(order.status),
  };

  const returnedByItem = new Map<string, number>();
  for (const record of order.returnRecords) {
    if (['REJECTED', 'CANCELLED'].includes(record.status)) continue;
    for (const item of record.items) returnedByItem.set(item.orderItemId, (returnedByItem.get(item.orderItemId) ?? 0) + Number(item.quantity));
  }
  for (const exchange of order.exchanges) {
    if (exchange.status === 'CANCELLED') continue;
    for (const item of exchange.items) {
      if (item.direction !== 'IN' || !item.orderItemId) continue;
      returnedByItem.set(item.orderItemId, (returnedByItem.get(item.orderItemId) ?? 0) + Number(item.quantity));
    }
  }
  const hasReturnableUnits = order.items.some((item) => Number(item.deliveredQuantity) > (returnedByItem.get(item.id) ?? 0));
  const canStartAfterSales = ['DELIVERED', 'PARTIALLY_DELIVERED', 'RETURN_REQUESTED'].includes(order.status) && hasReturnableUnits;
  const canStartReturn = canStartAfterSales && hasPermission(session, 'returns.manage');
  const canStartExchange = canStartAfterSales && hasPermission(session, ['returns.manage', 'exchanges.manage']);
  const canViewReturns = hasPermission(session, 'returns.view');
  const countedRefunds = order.refunds
    .filter((refund) => ['APPROVED', 'PAID', 'PENDING'].includes(refund.status))
    .reduce((total, refund) => total + Number(refund.amount), 0);
  const refundLimit = Number(order.paidTotal) > 0 ? Number(order.paidTotal) : Number(order.grandTotal);
  const remainingOrderRefund = Math.max(0, refundLimit - countedRefunds);
  const canRecordRefund = hasPermission(session, 'returns.refund') && remainingOrderRefund > 0.004;

  const balanceDue = Number(order.grandTotal) - Number(order.paidTotal) + Number(order.refundedTotal);
  const deliveredQty = order.items.reduce((acc, item) => acc + Number(item.deliveredQuantity), 0);
  const totalQty = order.items.reduce((acc, item) => acc + Number(item.quantity), 0);

  return (
    <div className="space-y-4">
      <PageHeader
        title={`Order ${order.orderNumber}`}
        description={`${order.store.name} · created ${formatStamp(order.createdAt)}`}
        breadcrumbs={[{ label: 'Orders', href: '/orders' }, { label: order.orderNumber }]}
        actions={
          <>
            <Button asChild variant="ghost" size="sm">
              <Link href="/orders">
                <ArrowLeft className="size-4" /> Back
              </Link>
            </Button>
            <OrderActions state={actionState} />
            {canRecordRefund ? (
              <OrderRefundAction
                orderId={order.id}
                remaining={remainingOrderRefund.toFixed(2)}
                canException={hasPermission(session, 'returns.refund_exception')}
              />
            ) : null}
            {canStartReturn ? <Button asChild size="sm" variant="outline"><Link href={`/returns/new?orderId=${encodeURIComponent(order.id)}`}><Undo2 className="size-4" /> Return items</Link></Button> : null}
            {canStartExchange ? <Button asChild size="sm" variant="outline"><Link href={`/returns/exchanges/new?orderId=${encodeURIComponent(order.id)}`}><ArrowLeftRight className="size-4" /> Exchange items</Link></Button> : null}
          </>
        }
      />

      {order.status === 'ON_HOLD' ? (
        <Alert variant="warning" title="Order on hold">
          Stock was not available for every line at confirmation. Reserved quantities are retained and the remainder is
          allocated automatically (oldest order first) when stock is received. Confirm again to retry immediately.
        </Alert>
      ) : null}
      {order.consignment?.state === 'NEEDS_REVIEW' ? (
        <Alert variant="destructive" title="Courier submission needs review">
          The last submission attempt did not return a confirmed consignment. Verify in the Steadfast portal before
          resubmitting to avoid a duplicate parcel.
        </Alert>
      ) : null}
      {order.paymentStatus === 'COD_COLLECTED_UNSETTLED' ? (
        <Alert variant="info" title="Awaiting COD settlement">
          The courier has collected payment. The amount is recorded as a receivable until the settlement is reconciled —
          see <Link href="/settlements" className="font-medium underline">settlements</Link>.
        </Alert>
      ) : null}

      <div className="grid gap-4 lg:grid-cols-3">
        <div className="space-y-4 lg:col-span-2">
          <Card>
            <CardHeader>
              <CardTitle>Items</CardTitle>
              <CardDescription>
                {order.items.length} line(s) · <Qty value={deliveredQty} /> of <Qty value={totalQty} /> delivered
              </CardDescription>
            </CardHeader>
            <CardContent className="px-0 pb-0">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Product</TableHead>
                    <TableHead className="text-right">Qty</TableHead>
                    <TableHead className="text-right">Unit price</TableHead>
                    <TableHead className="text-right">Discount</TableHead>
                    <TableHead className="text-right">Line total</TableHead>
                    <TableHead className="text-right">Delivered</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {order.items.map((item) => (
                    <TableRow key={item.id}>
                      <TableCell>
                        <div className="flex items-start gap-2">
                          {item.imageUrl ? (
                            // eslint-disable-next-line @next/next/no-img-element
                            <img src={item.imageUrl} alt="" className="size-9 rounded border object-cover" />
                          ) : (
                            <div className="grid size-9 place-items-center rounded border bg-muted">
                              <Package className="size-4 text-muted-foreground" />
                            </div>
                          )}
                          <div className="min-w-0">
                            <p className="truncate text-sm font-medium">{item.productName}</p>
                            <p className="text-2xs text-muted-foreground">
                              {item.sku}
                              {item.attributesSnapshot ? ` · ${item.attributesSnapshot}` : ''}
                            </p>
                            {Number(item.returnedQuantity) > 0 ? (
                              <Badge variant="secondary" className="mt-1">
                                <Undo2 className="size-3" /> {Number(item.returnedQuantity)} returned
                              </Badge>
                            ) : null}
                          </div>
                        </div>
                      </TableCell>
                      <TableCell className="text-right">
                        <Qty value={item.quantity} />
                      </TableCell>
                      <TableCell className="text-right">
                        <Money
                          value={item.effectiveUnitPrice}
                          className={Number(item.effectiveUnitPrice) !== Number(item.unitPrice) ? 'text-warning' : undefined}
                        />
                        {Number(item.effectiveUnitPrice) !== Number(item.unitPrice) ? (
                          <span className="block text-2xs text-muted-foreground line-through">
                            <Money value={item.unitPrice} muted />
                          </span>
                        ) : null}
                      </TableCell>
                      <TableCell className="text-right">
                        {Number(item.lineDiscountTotal) + Number(item.allocatedOrderDiscount) > 0.004 ? (
                          <span className="text-warning">
                            −<Money value={Number(item.lineDiscountTotal) + Number(item.allocatedOrderDiscount)} />
                          </span>
                        ) : (
                          <span className="text-2xs text-muted-foreground">—</span>
                        )}
                      </TableCell>
                      <TableCell className="text-right">
                        <Money value={item.lineTotal} />
                      </TableCell>
                      <TableCell className="text-right">
                        <Qty value={item.deliveredQuantity} muted={Number(item.deliveredQuantity) === 0} />
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Status history</CardTitle>
              <CardDescription>Every transition, who made it and why</CardDescription>
            </CardHeader>
            <CardContent>
              {order.statusHistory.length === 0 ? (
                <p className="text-sm text-muted-foreground">No transitions recorded yet.</p>
              ) : (
                <ol className="space-y-3">
                  {order.statusHistory.map((entry) => (
                    <li key={entry.id.toString()} className="flex gap-3">
                      <div className="mt-1">
                        <History className="size-3.5 text-muted-foreground" />
                      </div>
                      <div className="min-w-0 flex-1 text-sm">
                        <p>
                          <span className="font-medium capitalize">{entry.dimension}</span>{' '}
                          {entry.fromStatus ? (
                            <span className="text-muted-foreground">
                              {entry.fromStatus.replaceAll('_', ' ').toLowerCase()} →{' '}
                            </span>
                          ) : null}
                          <span className="font-medium">{entry.toStatus.replaceAll('_', ' ').toLowerCase()}</span>
                          {entry.isOverride ? (
                            <Badge variant="warning" className="ml-1.5 align-middle">
                              Override
                            </Badge>
                          ) : null}
                        </p>
                        {entry.reason ? <p className="text-xs text-muted-foreground">{entry.reason}</p> : null}
                        <p className="text-2xs text-muted-foreground">
                          {formatStamp(entry.createdAt)} · {entry.actor?.name ?? 'System'}
                        </p>
                      </div>
                    </li>
                  ))}
                </ol>
              )}
            </CardContent>
          </Card>

          {order.journals.length > 0 ? (
            <Card>
              <CardHeader>
                <CardTitle>Accounting entries</CardTitle>
                <CardDescription>Posted journals for this order</CardDescription>
              </CardHeader>
              <CardContent className="px-0 pb-0">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Entry</TableHead>
                      <TableHead>Source</TableHead>
                      <TableHead>Description</TableHead>
                      <TableHead>Status</TableHead>
                      <TableHead>Date</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {order.journals.map((journal) => (
                      <TableRow key={journal.id}>
                        <TableCell>
                          <Link href={`/accounting/journals/${journal.id}`} className="font-medium text-primary hover:underline">
                            {journal.entryNumber}
                          </Link>
                        </TableCell>
                        <TableCell className="text-xs text-muted-foreground">{journal.source.replaceAll('_', ' ').toLowerCase()}</TableCell>
                        <TableCell className="max-w-[240px] truncate text-xs">{journal.description}</TableCell>
                        <TableCell>
                          <StatusBadge status={journal.status} />
                        </TableCell>
                        <TableCell className="text-xs">{formatDate(journal.entryDate)}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </CardContent>
            </Card>
          ) : null}
        </div>

        <div className="space-y-4">
          <Card>
            <CardHeader>
              <CardTitle>Summary</CardTitle>
            </CardHeader>
            <CardContent className="space-y-1.5 text-sm">
              <Row label="Order status">
                <StatusBadge status={order.status} />
              </Row>
              <Row label="Payment">
                <StatusBadge status={order.paymentStatus} />
              </Row>
              <Row label="Stock">
                <StatusBadge status={order.inventoryStatus} />
              </Row>
              <Row label="Courier">
                <StatusBadge status={order.courierStatus} />
              </Row>
              <div className="my-2 border-t" />
              <Row label="Subtotal">
                <Money value={order.subtotal} />
              </Row>
              {Number(order.discountTotal) > 0 ? (
                <Row label="Discount">
                  <span className="text-warning">
                    −<Money value={order.discountTotal} />
                  </span>
                </Row>
              ) : null}
              <Row label="Delivery charge">
                <Money value={order.deliveryCharge} />
              </Row>
              {Number(order.codCharge) > 0 ? (
                <Row label="COD fee (cost)">
                  <Money value={order.codCharge} muted />
                </Row>
              ) : null}
              <div className="my-2 border-t" />
              <Row label={<span className="font-semibold">Grand total</span>}>
                <span className="text-base font-semibold">
                  <Money value={order.grandTotal} />
                </span>
              </Row>
              <Row label="Paid">
                <Money value={order.paidTotal} />
              </Row>
              {Number(order.refundedTotal) > 0 ? (
                <Row label="Refunded">
                  <Money value={order.refundedTotal} />
                </Row>
              ) : null}
              <Row label={balanceDue > 0.004 ? 'Balance due' : 'Balance'}>
                {balanceDue > 0.004 ? (
                  <span className="font-semibold text-warning">
                    <Money value={balanceDue} />
                  </span>
                ) : (
                  <span className="text-success">Settled</span>
                )}
              </Row>
              {order.discounts.length > 0 ? (
                <div className="mt-2 rounded-md bg-muted/50 p-2 text-2xs text-muted-foreground">
                  {order.discounts.map((discount) => (
                    <p key={discount.id}>
                      {discount.type === 'PERCENTAGE' ? `${discount.value}%` : `৳${discount.value}`} discount
                      {discount.reason ? ` — ${discount.reason}` : ''}
                    </p>
                  ))}
                </div>
              ) : null}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-1.5">
                <User className="size-4" /> Customer
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-1.5 text-sm">
              <p className="font-medium">{order.customerName}</p>
              <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
                <Phone className="size-3" /> {order.customerPhone}
              </p>
              {order.customerEmail ? <p className="text-xs text-muted-foreground">{order.customerEmail}</p> : null}
              {order.shippingAddress ? (
                <p className="flex items-start gap-1.5 text-xs text-muted-foreground">
                  <MapPin className="mt-0.5 size-3 shrink-0" />
                  <span>
                    {order.shippingAddress}
                    {order.shippingArea ? `, ${order.shippingArea}` : ''}
                    {order.shippingCity ? `, ${order.shippingCity}` : ''}
                  </span>
                </p>
              ) : null}
              {order.customer ? (
                <Button asChild variant="outline" size="sm" className="mt-1 w-full">
                  <Link href={`/customers/${order.customer.id}`}>View customer profile</Link>
                </Button>
              ) : (
                <p className="text-2xs text-muted-foreground">Walk-in customer (no profile linked)</p>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-1.5">
                <Truck className="size-4" /> Courier
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-1.5 text-sm">
              {order.consignment ? (
                <>
                  <Row label="Provider">
                    <span className="capitalize">{order.consignment.provider}</span>
                  </Row>
                  <Row label="State">
                    <StatusBadge status={order.consignment.state} />
                  </Row>
                  {order.consignment.consignmentId ? (
                    <Row label="Consignment ID">
                      <span className="font-mono text-xs">{order.consignment.consignmentId}</span>
                    </Row>
                  ) : null}
                  {order.consignment.trackingCode ? (
                    <Row label="Tracking">
                      <span className="font-mono text-xs">{order.consignment.trackingCode}</span>
                    </Row>
                  ) : null}
                  {order.consignment.providerStatus ? (
                    <Row label="Provider status">
                      <span className="text-xs">{order.consignment.providerStatus}</span>
                    </Row>
                  ) : null}
                  {order.consignment.submittedAt ? (
                    <Row label="Submitted">
                      <span className="text-xs">{formatStamp(order.consignment.submittedAt)}</span>
                    </Row>
                  ) : null}
                  {order.consignment.manualStatusOverride ? (
                    <div className="rounded-md bg-warning/10 p-2 text-2xs text-warning">
                      Manual override: {order.consignment.manualStatusOverride}
                      {order.consignment.manualOverrideReason ? ` — ${order.consignment.manualOverrideReason}` : ''}
                    </div>
                  ) : null}
                  {order.consignment.attempts.length > 0 ? (
                    <details className="mt-1 text-2xs text-muted-foreground">
                      <summary className="cursor-pointer">Submission attempts ({order.consignment.attempts.length})</summary>
                      <ul className="mt-1 space-y-1">
                        {order.consignment.attempts.map((attempt) => (
                          <li key={attempt.id}>
                            #{attempt.attemptNo} · {attempt.outcome} · {formatStamp(attempt.createdAt)}
                          </li>
                        ))}
                      </ul>
                    </details>
                  ) : null}
                </>
              ) : (
                <p className="text-xs text-muted-foreground">Not submitted to a courier yet.</p>
              )}
            </CardContent>
          </Card>

          {order.payments.length > 0 ? (
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-1.5">
                  <CreditCard className="size-4" /> Payments
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-2 text-sm">
                {order.payments.map((allocation) => (
                  <div key={allocation.id} className="flex items-center justify-between gap-2 border-b pb-1.5 last:border-0">
                    <div>
                      <p className="font-medium">{(allocation.payment.paymentMethod?.name ?? allocation.payment.source).replaceAll('_', ' ').toLowerCase()}</p>
                      <p className="text-2xs text-muted-foreground">
                        {allocation.payment.reference} · {formatDate(allocation.payment.receivedAt)}
                      </p>
                    </div>
                    <Money value={allocation.amount} />
                  </div>
                ))}
              </CardContent>
            </Card>
          ) : null}

          {order.returnRecords.length > 0 || order.refunds.length > 0 ? (
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-1.5">
                  <Undo2 className="size-4" /> Returns & refunds
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-2 text-sm">
                {order.returnRecords.map((record) => (
                  <div key={record.id} className="flex items-center justify-between gap-2">
                    <div>
                      {canViewReturns ? (
                        <Link href={`/returns/${record.id}`} className="font-medium text-primary hover:underline">{record.reference}</Link>
                      ) : (
                        <span className="font-medium">{record.reference}</span>
                      )}
                      <p className="text-2xs text-muted-foreground">{formatDate(record.createdAt)}</p>
                    </div>
                    <div className="text-right">
                      <StatusBadge status={record.status} />
                      <p className="mt-0.5 text-2xs text-muted-foreground">
                        <Money value={record.refundableAmount} muted />
                      </p>
                    </div>
                  </div>
                ))}
                {order.refunds.map((refund) => (
                  <div key={refund.id} className="flex items-center justify-between gap-2">
                    <div>
                      <p className="font-medium">{refund.reference}</p>
                      <p className="text-2xs text-muted-foreground">Refund · {formatDate(refund.createdAt)}</p>
                    </div>
                    <div className="text-right">
                      <StatusBadge status={refund.status} />
                      <p className="mt-0.5 text-2xs">
                        <Money value={refund.amount} />
                      </p>
                    </div>
                  </div>
                ))}
              </CardContent>
            </Card>
          ) : null}

          {order.exchanges.length > 0 ? (
            <Card>
              <CardHeader><CardTitle className="flex items-center gap-1.5"><ArrowLeftRight className="size-4" /> Exchanges</CardTitle><CardDescription>All exchanges tied to this original order.</CardDescription></CardHeader>
              <CardContent className="space-y-2 text-sm">
                {order.exchanges.map((exchange) => {
                  const difference = Number(exchange.priceDifference);
                  return (
                    <div key={exchange.id} className="flex items-center justify-between gap-3 border-b pb-2 last:border-0 last:pb-0">
                      <div className="min-w-0">
                        <p className="font-medium">{exchange.reference} · {formatDate(exchange.createdAt)}</p>
                        <p className="line-clamp-2 text-2xs text-muted-foreground">{exchange.items.map((item) => `${item.direction === 'IN' ? 'Returned' : 'Replacement'}: ${item.variant.product.name} × ${item.quantity.toString()}`).join(' · ')}</p>
                      </div>
                      <div className="shrink-0 text-right">
                        <StatusBadge status={exchange.status} />
                        <p className="mt-0.5 text-2xs">{difference === 0 ? 'Even swap' : difference > 0 ? 'Collected' : 'Refunded'}{difference !== 0 ? <> · <Money value={Math.abs(difference)} /></> : null}</p>
                      </div>
                    </div>
                  );
                })}
              </CardContent>
            </Card>
          ) : null}

          {order.internalNotes || order.customerNotes ? (
            <Card>
              <CardHeader>
                <CardTitle>Notes</CardTitle>
              </CardHeader>
              <CardContent className="space-y-2 text-xs">
                {order.internalNotes ? (
                  <div>
                    <p className="font-medium text-muted-foreground">Internal</p>
                    <p className="whitespace-pre-wrap">{order.internalNotes}</p>
                  </div>
                ) : null}
                {order.customerNotes ? (
                  <div>
                    <p className="font-medium text-muted-foreground">Customer</p>
                    <p className="whitespace-pre-wrap">{order.customerNotes}</p>
                  </div>
                ) : null}
              </CardContent>
            </Card>
          ) : null}
        </div>
      </div>
    </div>
  );
}

function Row({ label, children }: { label: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-2">
      <span className="text-xs text-muted-foreground">{label}</span>
      {children}
    </div>
  );
}
