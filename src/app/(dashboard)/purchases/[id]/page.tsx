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
import { ReceivePurchaseDialog } from './receive-purchase-dialog';
import { RecordSupplierPaymentDialog } from './record-payment-dialog';
import { hasPermission, requirePermission } from '@/lib/auth/context';
import { prisma } from '@/lib/db/prisma';
import { formatDate, formatStamp } from '@/lib/formatting/date';

export const metadata: Metadata = { title: 'Purchase order' };
export const dynamic = 'force-dynamic';

export default async function PurchaseDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const session = await requirePermission('purchases.view');
  const { id } = await params;

  const purchase = await prisma.purchase.findUnique({
    where: { id },
    include: {
      supplier: true,
      store: true,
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
      charges: true,
      receipts: { orderBy: { receivedAt: 'desc' }, include: { items: true } },
      payments: { orderBy: { paidAt: 'desc' } },
      journals: { select: { id: true, entryNumber: true, entryDate: true, source: true, status: true } },
    },
  });

  if (!purchase) notFound();
  if (!session.canAccessAllStores && !session.accessibleStoreIds.includes(purchase.storeId)) notFound();

  const due = Number(purchase.grandTotal) - Number(purchase.paidTotal);
  const canReceive = ['ORDERED', 'PARTIALLY_RECEIVED', 'DRAFT'].includes(purchase.status);
  const outstandingItems = purchase.items
    .map((item) => ({
      id: item.id,
      label: `${item.variant.product.name} · ${item.sku}`,
      ordered: item.quantity.toString(),
      received: item.receivedQuantity.toString(),
      remaining: item.quantity.minus(item.receivedQuantity).toString(),
      unitCost: item.landedUnitCost.toString(),
    }))
    .filter((item) => Number(item.remaining) > 0);

  return (
    <div className="space-y-4">
      <PageHeader
        title={`Purchase ${purchase.reference}`}
        description={`${purchase.supplier.name} · ${purchase.store.name} · ${formatDate(purchase.orderDate)}`}
        breadcrumbs={[{ label: 'Purchases', href: '/purchases' }, { label: purchase.reference }]}
        actions={
          <>
            <StatusBadge status={purchase.status} />
            <Button asChild variant="ghost" size="sm">
              <Link href="/purchases">
                <ArrowLeft className="size-4" /> Back
              </Link>
            </Button>
            {canReceive && outstandingItems.length > 0 && hasPermission(session, 'purchases.receive') ? (
              <ReceivePurchaseDialog purchaseId={purchase.id} items={outstandingItems} />
            ) : null}
            {due > 0.004 && hasPermission(session, 'supplier_payments.manage') ? (
              <RecordSupplierPaymentDialog
                supplierId={purchase.supplierId}
                purchaseId={purchase.id}
                reference={purchase.reference}
                maxAmount={due.toFixed(2)}
              />
            ) : null}
          </>
        }
      />

      <div className="grid gap-3 sm:grid-cols-4">
        <Card>
          <CardContent className="p-4">
            <p className="text-xs text-muted-foreground">Payable</p>
            <p className="mt-1 text-lg font-semibold tabular">
              <Money value={purchase.grandTotal} />
            </p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <p className="text-xs text-muted-foreground">Paid</p>
            <p className="mt-1 text-lg font-semibold tabular">
              <Money value={purchase.paidTotal} />
            </p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <p className="text-xs text-muted-foreground">Outstanding</p>
            <p className={`mt-1 text-lg font-semibold tabular ${due > 0.004 ? 'text-warning' : 'text-success'}`}>
              <Money value={due} />
            </p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <p className="text-xs text-muted-foreground">Receipts</p>
            <p className="mt-1 text-lg font-semibold tabular">{purchase.receipts.length}</p>
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Items</CardTitle>
          <CardDescription>
            Landed unit cost includes each line&apos;s share of charges — that is the cost used for stock valuation.
          </CardDescription>
        </CardHeader>
        <CardContent className="px-0 pb-0">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Product</TableHead>
                <TableHead className="text-right">Ordered</TableHead>
                <TableHead className="text-right">Received</TableHead>
                <TableHead className="text-right">Invoice cost</TableHead>
                <TableHead className="text-right">Landed cost</TableHead>
                <TableHead className="text-right">Line value</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {purchase.items.map((item) => (
                <TableRow key={item.id}>
                  <TableCell>
                    <p className="text-sm">{item.description}</p>
                    <p className="text-2xs text-muted-foreground">
                      {item.sku}
                      {item.variant.attributes.length > 0
                        ? ` · ${item.variant.attributes.map((a) => `${a.attribute.name}: ${a.value}`).join(', ')}`
                        : ''}
                    </p>
                  </TableCell>
                  <TableCell className="text-right tabular">
                    <Qty value={item.quantity} />
                  </TableCell>
                  <TableCell className="text-right tabular">
                    {Number(item.receivedQuantity) > 0 ? (
                      <Qty value={item.receivedQuantity} />
                    ) : (
                      <span className="text-muted-foreground">—</span>
                    )}
                  </TableCell>
                  <TableCell className="text-right text-xs">
                    <Money value={item.unitCost} muted />
                  </TableCell>
                  <TableCell className="text-right text-xs font-medium">
                    <Money value={item.landedUnitCost} />
                  </TableCell>
                  <TableCell className="text-right">
                    <Money value={Number(item.lineSubtotal) - Number(item.discount) + Number(item.allocatedCharge)} />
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
            <CardTitle>Charges allocation</CardTitle>
          </CardHeader>
          <CardContent className="px-0 pb-0">
            {purchase.charges.length === 0 ? (
              <p className="px-4 pb-3 text-xs text-muted-foreground">No additional charges were recorded.</p>
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Charge</TableHead>
                    <TableHead>Account</TableHead>
                    <TableHead className="text-right">Amount</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {purchase.charges.map((charge) => (
                    <TableRow key={charge.id}>
                      <TableCell className="text-sm">{charge.name}</TableCell>
                      <TableCell className="font-mono text-2xs">{charge.accountCode}</TableCell>
                      <TableCell className="text-right">
                        <Money value={charge.amount} />
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Receipts</CardTitle>
            <CardDescription>Each receipt posts its own inventory valuation journal.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-2">
            {purchase.receipts.length === 0 ? (
              <p className="text-xs text-muted-foreground">Nothing received yet.</p>
            ) : (
              purchase.receipts.map((receipt) => (
                <div key={receipt.id} className="rounded border p-2 text-xs">
                  <div className="flex items-center justify-between">
                    <span className="font-medium">{receipt.reference}</span>
                    <span className="text-muted-foreground">{formatStamp(receipt.receivedAt)}</span>
                  </div>
                  <p className="mt-0.5 text-muted-foreground">
                    {receipt.items.length} line(s), {receipt.items.reduce((acc, item) => acc + Number(item.quantity), 0)} unit(s)
                  </p>
                </div>
              ))
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Payments</CardTitle>
          </CardHeader>
          <CardContent className="space-y-2">
            {purchase.payments.length === 0 ? (
              <p className="text-xs text-muted-foreground">No payments recorded for this purchase.</p>
            ) : (
              purchase.payments.map((payment) => (
                <div key={payment.id} className="flex items-center justify-between text-xs">
                  <div>
                    <p className="font-medium">{payment.reference}</p>
                    <p className="text-2xs text-muted-foreground">
                      {payment.paymentMethod.replaceAll('_', ' ').toLowerCase()} · {formatDate(payment.paidAt)}
                    </p>
                  </div>
                  <Money value={payment.amount} />
                </div>
              ))
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Accounting</CardTitle>
          </CardHeader>
          <CardContent className="space-y-2">
            {purchase.journals.length === 0 ? (
              <p className="text-xs text-muted-foreground">Entries are posted when stock is received and paid.</p>
            ) : (
              purchase.journals.map((journal) => (
                <div key={journal.id} className="flex items-center justify-between text-xs">
                  <Link href={`/accounting/journals/${journal.id}`} className="font-medium text-primary hover:underline">
                    {journal.entryNumber}
                  </Link>
                  <div className="flex items-center gap-2">
                    <Badge variant="muted">{journal.source.replaceAll('_', ' ').toLowerCase()}</Badge>
                    <span className="text-muted-foreground">{formatDate(journal.entryDate)}</span>
                  </div>
                </div>
              ))
            )}
          </CardContent>
        </Card>
      </div>

      {purchase.notes ? (
        <Card>
          <CardContent className="p-3 text-xs text-muted-foreground">{purchase.notes}</CardContent>
        </Card>
      ) : null}
    </div>
  );
}
