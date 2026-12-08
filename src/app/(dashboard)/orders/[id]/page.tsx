import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ArrowLeft, CreditCard, Package, Phone, MapPin, Truck, User, History, Undo2 } from 'lucide-react';
import { PageHeader } from '@/components/shared/page-header';
import { Money, Qty } from '@/components/shared/money';
import { StatusBadge, Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Alert } from '@/components/ui/alert';
import { OrderActions, type OrderActionState } from '@/components/orders/order-actions';
import { hasPermission, assertStoreAccess, requirePermission } from '@/lib/auth/context';
import { prisma } from '@/lib/db/prisma';
import { formatStamp, formatDate } from '@/lib/formatting/date';
import { nextOrderStatuses } from '@/modules/orders/status-machine';
import { eligibleDeliveredQuantity } from '@/modules/orders/line-status-service';
import { OrderReturnActions, type OrderReturnRecordView } from '@/components/returns/order-return-actions';
import { LineReturnButton } from '@/components/returns/line-return-button';
import { LineStatusManager } from '@/components/orders/line-status-manager';
import type { ReturnableLine } from '@/components/returns/return-quantity-dialog';

export const metadata: Metadata = { title: 'Order detail' };
export const dynamic = 'force-dynamic';

export default async function OrderDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const session = await requirePermission('orders.view');
  const { id } = await params;

  const order = await prisma.order.findUnique({
    where: { id },
    include: {
      items: { orderBy: { id: 'asc' }, include: { statusPortions: { orderBy: { createdAt: 'asc' } } } },
      itemStatusHistory: { orderBy: { createdAt: 'desc' }, take: 100, include: { actor: { select: { name: true } } } },
      store: true,
      customer: { select: { id: true, code: true, name: true, phone: true } },
      salesChannel: { select: { name: true } },
      consignment: { include: { attempts: { orderBy: { attemptNo: 'desc' }, take: 3 } } },
      statusHistory: { orderBy: { createdAt: 'desc' }, include: { actor: { select: { name: true } } } },
      payments: {
        include: { payment: { select: { reference: true, amount: true, receivedAt: true, source: true, paymentMethod: { select: { name: true } } } } },
      },
      journals: { select: { id: true, entryNumber: true, entryDate: true, source: true, description: true, status: true } },
      returnRecords: {
        orderBy: { createdAt: 'desc' },
        include: { items: { include: { orderItem: { select: { productName: true, sku: true } } } }, receipts: { select: { id: true, createdAt: true } }, refunds: { select: { amount: true, status: true } } },
      },
      refunds: { select: { id: true, reference: true, amount: true, status: true, createdAt: true } },
      discounts: true,
      referenceOrder: { select: { id: true, orderNumber: true } },
      exchangeOrders: { select: { id: true, orderNumber: true, status: true }, orderBy: { createdAt: 'desc' } },
    },
  });

  if (!order) notFound();
  assertStoreAccess(session, order.storeId);

  const stores = await prisma.store.findMany({
    where: { isActive: true, ...(session.canAccessAllStores ? {} : { id: { in: session.accessibleStoreIds } }) },
    select: { id: true, name: true },
    orderBy: { name: 'asc' },
  });
  const returnableLines: ReturnableLine[] = order.items.map((item) => ({
    orderItemId: item.id,
    productName: item.productName,
    sku: item.sku,
    attributes: item.attributesSnapshot,
    orderedQuantity: item.quantity.toFixed(3),
    eligibleQuantity: eligibleDeliveredQuantity(item.statusPortions).toFixed(3),
  })).filter((line) => Number(line.eligibleQuantity) > 0);
  const orderReservedRefunded = order.refunds.reduce((total, refund) => total + (['APPROVED', 'PAID', 'PENDING'].includes(refund.status) ? Number(refund.amount) : 0), 0);
  const returnRecords: OrderReturnRecordView[] = order.returnRecords.map((record) => ({
    id: record.id,
    reference: record.reference,
    status: record.status,
    reason: record.reason,
    refundableAmount: record.refundableAmount.toFixed(2),
    receivedRefundableAmount: record.items.reduce((total, item) => {
      const quantity = Number(item.quantity);
      return total + (quantity > 0 ? (Number(item.refundAmount) * Number(item.physicallyReceivedQuantity)) / quantity : 0);
    }, 0).toFixed(2),
    refundedAmount: record.refunds.reduce((total, refund) => total + (['APPROVED', 'PAID', 'PENDING'].includes(refund.status) ? Number(refund.amount) : 0), 0).toFixed(2),
    hasReceivedItems: record.items.some((item) => item.physicallyReceivedQuantity.greaterThan(0)),
    items: record.items.map((item) => ({
      id: item.id,
      productName: item.orderItem.productName,
      sku: item.orderItem.sku,
      quantity: item.quantity.toFixed(3),
      physicallyReceivedQuantity: item.physicallyReceivedQuantity.toFixed(3),
      outstandingQuantity: item.quantity.minus(item.physicallyReceivedQuantity).toFixed(3),
    })),
  }));

  const actionState: OrderActionState = {
    orderId: order.id,
    status: order.status,
    inventoryStatus: order.inventoryStatus,
    paymentStatus: order.paymentStatus,
    courierStatus: order.courierStatus,
    hasConsignment: !!order.consignment,
    consignmentState: order.consignment?.state ?? null,
    trackingCode: order.consignment?.trackingCode ?? null,
    canConfirm: (order.status === 'PENDING' || order.status === 'DRAFT' || order.status === 'ON_HOLD') && hasPermission(session, 'orders.confirm'),
    canCancel: !['CANCELLED', 'DELIVERED', 'PARTIALLY_DELIVERED', 'RETURNED'].includes(order.status) && hasPermission(session, 'orders.cancel'),
    canDeliver: ['DISPATCHED', 'PENDING_DISPATCH', 'CONFIRMED', 'PARTIALLY_DELIVERED'].includes(order.status) && hasPermission(session, 'orders.update_status'),
    canPartialDeliver: ['DISPATCHED', 'PARTIALLY_DELIVERED'].includes(order.status) && hasPermission(session, 'orders.update_status'),
    deliverableLines: order.items.map((item) => ({ orderItemId: item.id, label: `${item.productName} · ${item.sku}`, outstandingQuantity: item.quantity.minus(item.deliveredQuantity).toFixed(3) })).filter((line) => Number(line.outstandingQuantity) > 0),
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
                    <TableHead className="text-right">Actions</TableHead>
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
                            <div className="mt-2 flex flex-wrap gap-1">
                              {item.statusPortions.map((portion) => (
                                <span key={portion.id} className="inline-flex items-center gap-1 rounded border bg-muted/40 px-1.5 py-0.5 text-2xs">
                                  <span className="tabular">{portion.quantity.toFixed(3)}</span>
                                  <StatusBadge status={portion.status} />
                                  <span className="text-muted-foreground">{portion.statusSource === 'MANUAL' ? 'Manual' : 'Inherited'}</span>
                                  {portion.disposition ? <StatusBadge status={portion.disposition} /> : null}
                                </span>
                              ))}
                            </div>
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
                      <TableCell className="text-right">
                        <div className="flex flex-col items-end gap-1">
                          {hasPermission(session, 'returns.initiate') && eligibleDeliveredQuantity(item.statusPortions).greaterThan(0) ? (
                            <LineReturnButton
                              orderId={order.id}
                              line={{
                                orderItemId: item.id,
                                productName: item.productName,
                                sku: item.sku,
                                attributes: item.attributesSnapshot,
                                orderedQuantity: item.quantity.toFixed(3),
                                eligibleQuantity: eligibleDeliveredQuantity(item.statusPortions).toFixed(3),
                              }}
                            />
                          ) : null}
                          {hasPermission(session, 'orders.line_item_status_override') ? (
                            <LineStatusManager
                              orderId={order.id}
                              portions={item.statusPortions.map((portion) => ({
                                id: portion.id,
                                quantity: portion.quantity.toFixed(3),
                                status: portion.status,
                                statusSource: portion.statusSource,
                                disposition: portion.disposition,
                                returnId: portion.returnId,
                              }))}
                            />
                          ) : null}
                        </div>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Returns, exchanges & refunds</CardTitle>
              <CardDescription>Quantity-level operations remain linked to this original order.</CardDescription>
            </CardHeader>
            <CardContent>
              <div className="mb-3 flex justify-end">
                {hasPermission(session, 'orders.create') && hasPermission(session, 'returns.initiate') && returnableLines.length > 0 && ['DELIVERED', 'PARTIALLY_DELIVERED'].includes(order.status) ? (
                  <Button asChild size="sm" variant="outline">
                    <Link href={`/orders/new?exchangeFrom=${order.id}`}>
                      <Undo2 className="size-4" /> Create exchange order
                    </Link>
                  </Button>
                ) : null}
              </div>
              <OrderReturnActions
                orderId={order.id}
                orderStatus={order.status}
                lines={returnableLines}
                records={returnRecords}
                stores={stores}
                defaultStoreId={order.storeId}
                canInitiate={hasPermission(session, 'returns.initiate')}
                canReceive={hasPermission(session, 'returns.receive')}
                canRefund={hasPermission(session, 'returns.refund')}
                canRefundException={hasPermission(session, 'returns.refund_exception')}
                paidTotal={Number(order.paidTotal)}
                orderRefundedTotal={orderReservedRefunded}
              />
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Quantity status history</CardTitle>
              <CardDescription>Inherited transitions and manual overrides for each quantity portion.</CardDescription>
            </CardHeader>
            <CardContent>
              {order.itemStatusHistory.length === 0 ? (
                <p className="text-sm text-muted-foreground">No quantity-level transitions recorded yet.</p>
              ) : (
                <ol className="space-y-3">
                  {order.itemStatusHistory.map((entry) => (
                    <li key={entry.id.toString()} className="border-l-2 border-border pl-3 text-sm">
                        <p>
                          <span className="font-medium tabular">{entry.quantity.toFixed(3)} unit(s)</span>{' '}
                          {entry.fromStatus ? <span className="text-muted-foreground">{entry.fromStatus.replaceAll('_', ' ').toLowerCase()} → </span> : null}
                          <StatusBadge status={entry.toStatus} />
                          <Badge variant={entry.source === 'MANUAL' ? 'warning' : 'muted'} className="ml-1">{entry.source === 'MANUAL' ? 'Manual' : 'Inherited'}</Badge>
                        </p>
                        {entry.reason ? <p className="text-xs text-muted-foreground">{entry.reason}</p> : null}
                        <p className="text-2xs text-muted-foreground">{formatStamp(entry.createdAt)} · {entry.actor?.name ?? 'System'}</p>
                    </li>
                  ))}
                </ol>
              )}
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
              {order.referenceOrder ? (
                <Row label="Reference order">
                  <Link href={`/orders/${order.referenceOrder.id}`} className="font-medium text-primary hover:underline">{order.referenceOrder.orderNumber}</Link>
                </Row>
              ) : null}
              {order.exchangeOrders.length > 0 ? (
                <Row label="Exchange orders">
                  <span className="flex flex-wrap justify-end gap-1">
                    {order.exchangeOrders.map((exchangeOrder) => (
                      <Link key={exchangeOrder.id} href={`/orders/${exchangeOrder.id}`} className="text-primary hover:underline">{exchangeOrder.orderNumber}</Link>
                    ))}
                  </span>
                </Row>
              ) : null}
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
              {(order.orderType === 'ONLINE' || order.orderType === 'EXCHANGE') ? (
                <>
                  <Row label="Expected COD">
                    <Money value={order.expectedCod} />
                  </Row>
                  <Row label="Actual COD collected">
                    <Money value={order.actualCodCollected} muted={Number(order.actualCodCollected) === 0} />
                  </Row>
                </>
              ) : null}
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
