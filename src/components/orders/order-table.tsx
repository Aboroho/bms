'use client';

import Link from 'next/link';
import { Fragment, useState } from 'react';
import { ChevronDown, ChevronRight, Package } from 'lucide-react';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { StatusBadge } from '@/components/ui/badge';
import { Money, Qty } from '@/components/shared/money';
import { formatStamp } from '@/lib/formatting/date';

export interface OrderListRow {
  id: string;
  orderNumber: string;
  customerName: string;
  customerPhone: string;
  status: string;
  paymentStatus: string;
  inventoryStatus: string;
  orderType: string;
  grandTotal: string;
  paidTotal: string;
  expectedCod: string;
  actualCodCollected: string;
  createdAt: string;
  deliveredAt: string | null;
  shippingAddress: string | null;
  shippingArea: string | null;
  shippingCity: string | null;
  store: { name: string; code: string } | null;
  itemCount: number;
  returnCount: number;
  referenceOrder: { id: string; orderNumber: string } | null;
  consignment: { trackingCode: string | null; provider: string; state: string } | null;
  items: Array<{ id: string; productName: string; sku: string; attributesSnapshot: string | null; quantity: string; lineTotal: string; statusPortions: Array<{ quantity: string; status: string; statusSource: string }> }>;
}

export function OrderTable({ orders }: { orders: OrderListRow[] }) {
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const toggle = (id: string) => setExpanded((current) => { const next = new Set(current); if (next.has(id)) next.delete(id); else next.add(id); return next; });
  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead className="w-8" />
          <TableHead>Order</TableHead><TableHead>Customer</TableHead><TableHead>Store</TableHead><TableHead>Status</TableHead>
          <TableHead>Payment</TableHead><TableHead>Allocation</TableHead><TableHead>Courier</TableHead>
          <TableHead className="text-right">Total</TableHead><TableHead className="text-right">Due</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {orders.map((order) => {
          const due = Number(order.grandTotal) - Number(order.paidTotal);
          const isOpen = expanded.has(order.id);
          return (
            <Fragment key={order.id}>
              <TableRow className={isOpen ? 'bg-muted/40' : undefined}>
                <TableCell>
                  <button type="button" onClick={() => toggle(order.id)} aria-expanded={isOpen} aria-label={isOpen ? `Collapse ${order.orderNumber}` : `Expand ${order.orderNumber}`} className="text-muted-foreground hover:text-foreground">
                    {isOpen ? <ChevronDown className="size-4" /> : <ChevronRight className="size-4" />}
                  </button>
                </TableCell>
                <TableCell>
                  <Link href={`/orders/${order.id}`} className="font-medium text-primary hover:underline">{order.orderNumber}</Link>
                  <span className="block text-2xs text-muted-foreground">{formatStamp(order.createdAt)}{order.orderType !== 'ONLINE' ? ` · ${order.orderType === 'IN_STORE' ? 'In store' : order.orderType === 'EXCHANGE' ? 'Exchange' : 'Pre-order'}` : ''}</span>
                </TableCell>
                <TableCell className="max-w-[180px]"><span className="block truncate">{order.customerName}</span><span className="block text-2xs text-muted-foreground">{order.customerPhone}</span></TableCell>
                <TableCell className="text-xs text-muted-foreground">{order.store?.code ?? '—'}</TableCell>
                <TableCell><StatusBadge status={order.status} /></TableCell>
                <TableCell><StatusBadge status={order.paymentStatus} /></TableCell>
                <TableCell><StatusBadge status={order.inventoryStatus} /></TableCell>
                <TableCell>{order.consignment ? <div className="space-y-0.5"><StatusBadge status={order.consignment.state} />{order.consignment.trackingCode ? <span className="block font-mono text-2xs text-muted-foreground">{order.consignment.trackingCode}</span> : null}</div> : <span className="text-2xs text-muted-foreground">—</span>}</TableCell>
                <TableCell className="text-right"><Money value={order.grandTotal} /><span className="block text-2xs text-muted-foreground">{order.itemCount} line(s)</span></TableCell>
                <TableCell className="text-right">{due > 0.004 ? <span className="tabular font-medium text-warning"><Money value={due} /></span> : <span className="text-2xs text-muted-foreground">Settled</span>}</TableCell>
              </TableRow>
              {isOpen ? (
                <TableRow className="bg-muted/20 hover:bg-muted/20">
                  <TableCell />
                  <TableCell colSpan={9} className="p-0">
                    <div className="grid gap-4 border-l-2 border-primary/30 px-4 py-3 lg:grid-cols-3">
                      <div className="lg:col-span-2">
                        <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Items</p>
                        {order.items.length === 0 ? <p className="text-xs text-muted-foreground">No items.</p> : (
                          <div className="divide-y rounded-md border bg-background">
                            {order.items.map((item) => (
                              <div key={item.id} className="flex items-start justify-between gap-3 p-2 text-xs">
                                <div className="min-w-0"><p className="truncate font-medium">{item.productName}</p><p className="text-2xs text-muted-foreground">{item.sku}{item.attributesSnapshot ? ` · ${item.attributesSnapshot}` : ''}</p><div className="mt-1 flex flex-wrap gap-1">{item.statusPortions.map((portion, index) => <span key={index} className="inline-flex items-center gap-1 rounded border px-1 py-0.5 text-2xs"><Qty value={portion.quantity} /><StatusBadge status={portion.status} /><span className="text-muted-foreground">{portion.statusSource === 'MANUAL' ? 'manual' : 'inherited'}</span></span>)}</div></div>
                                <div className="shrink-0 text-right"><Qty value={item.quantity} /><span className="block text-muted-foreground"><Money value={item.lineTotal} /></span></div>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                      <div className="space-y-2 text-xs">
                        <div><p className="font-semibold">Delivery</p><p className="text-muted-foreground">{order.shippingAddress ?? 'No address'}{order.shippingArea ? `, ${order.shippingArea}` : ''}{order.shippingCity ? `, ${order.shippingCity}` : ''}</p></div>
                        {order.referenceOrder ? <div><p className="font-semibold">Reference order</p><Link href={`/orders/${order.referenceOrder.id}`} className="text-primary hover:underline">{order.referenceOrder.orderNumber}</Link></div> : null}
                        {(order.orderType === 'ONLINE' || order.orderType === 'EXCHANGE') ? <div className="grid grid-cols-2 gap-2"><div><p className="font-semibold">Expected COD</p><Money value={order.expectedCod} /></div><div><p className="font-semibold">Actual COD</p><Money value={order.actualCodCollected} muted={Number(order.actualCodCollected) === 0} /></div></div> : null}
                        <div><p className="font-semibold">Returns</p><p className="text-muted-foreground">{order.returnCount} record(s)</p></div>
                        <Link href={`/orders/${order.id}`} className="inline-flex items-center gap-1 font-medium text-primary hover:underline"><Package className="size-3.5" /> Open full order workspace</Link>
                      </div>
                    </div>
                  </TableCell>
                </TableRow>
              ) : null}
            </Fragment>
          );
        })}
      </TableBody>
    </Table>
  );
}
