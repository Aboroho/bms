import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ArrowLeft, ArrowRight } from 'lucide-react';
import { PageHeader } from '@/components/shared/page-header';
import { Money, Qty } from '@/components/shared/money';
import { StatusBadge, Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { TransferActions } from './transfer-actions';
import { hasPermission, requirePermission } from '@/lib/auth/context';
import { prisma } from '@/lib/db/prisma';
import { formatStamp } from '@/lib/formatting/date';

export const metadata: Metadata = { title: 'Transfer detail' };
export const dynamic = 'force-dynamic';

export default async function TransferDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const session = await requirePermission('inventory.transfer');
  const { id } = await params;

  const transfer = await prisma.storeTransfer.findUnique({
    where: { id },
    include: {
      fromStore: true,
      toStore: true,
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
      movements: { orderBy: { createdAt: 'asc' }, include: { store: { select: { code: true } } } },
    },
  });

  if (!transfer) notFound();
  const allowed =
    session.canAccessAllStores ||
    session.accessibleStoreIds.includes(transfer.fromStoreId) ||
    session.accessibleStoreIds.includes(transfer.toStoreId);
  if (!allowed) notFound();

  const totalDispatched = transfer.items.reduce((acc, item) => acc + Number(item.quantity), 0);
  const totalReceived = transfer.items.reduce((acc, item) => acc + Number(item.receivedQuantity), 0);

  return (
    <div className="space-y-4">
      <PageHeader
        title={`Transfer ${transfer.reference}`}
        description={`${transfer.fromStore.name} → ${transfer.toStore.name} · created ${formatStamp(transfer.createdAt)}`}
        breadcrumbs={[{ label: 'Transfers', href: '/inventory/transfers' }, { label: transfer.reference }]}
        actions={
          <>
            <Button asChild variant="ghost" size="sm">
              <Link href="/inventory/transfers">
                <ArrowLeft className="size-4" /> Back
              </Link>
            </Button>
            {hasPermission(session, 'inventory.transfer') ? (
              <TransferActions
                transferId={transfer.id}
                status={transfer.status}
                items={transfer.items.map((item) => ({
                  itemId: item.id,
                  label: `${item.variant.product.name} · ${item.variant.sku}`,
                  quantity: item.quantity.toString(),
                  receivedQuantity: item.receivedQuantity.toString(),
                  unitCost: item.unitCost.toString(),
                }))}
              />
            ) : null}
          </>
        }
      />

      <div className="grid gap-3 sm:grid-cols-4">
        <Card>
          <CardContent className="p-4">
            <p className="text-xs text-muted-foreground">Status</p>
            <div className="mt-1">
              <StatusBadge status={transfer.status} />
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <p className="text-xs text-muted-foreground">Value</p>
            <p className="mt-1 text-lg font-semibold tabular">
              <Money value={transfer.totalValue} />
            </p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <p className="text-xs text-muted-foreground">Dispatched units</p>
            <p className="mt-1 text-lg font-semibold tabular">
              <Qty value={totalDispatched} />
            </p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <p className="text-xs text-muted-foreground">Received units</p>
            <p className="mt-1 text-lg font-semibold tabular">
              <Qty value={totalReceived} />
            </p>
            {totalDispatched > 0 && totalReceived < totalDispatched ? (
              <p className="text-2xs text-warning">{totalDispatched - totalReceived} short</p>
            ) : null}
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Items</CardTitle>
          <CardDescription>
            <span className="inline-flex items-center gap-1">
              {transfer.fromStore.code} <ArrowRight className="size-3" /> {transfer.toStore.code}
            </span>
            {transfer.notes ? ` · ${transfer.notes}` : ''}
          </CardDescription>
        </CardHeader>
        <CardContent className="px-0 pb-0">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Product</TableHead>
                <TableHead className="text-right">Dispatched</TableHead>
                <TableHead className="text-right">Received</TableHead>
                <TableHead className="text-right">Unit cost</TableHead>
                <TableHead className="text-right">Line value</TableHead>
                <TableHead>Variance</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {transfer.items.map((item) => {
                const variance = Number(item.quantity) - Number(item.receivedQuantity);
                return (
                  <TableRow key={item.id}>
                    <TableCell>
                      <p className="text-sm font-medium">{item.variant.product.name}</p>
                      <p className="text-2xs text-muted-foreground">
                        {item.variant.sku}
                        {item.variant.attributes.length > 0
                          ? ` · ${item.variant.attributes.map((a) => `${a.attribute.name}: ${a.value}`).join(', ')}`
                          : ''}
                      </p>
                    </TableCell>
                    <TableCell className="text-right tabular">
                      <Qty value={item.quantity} />
                    </TableCell>
                    <TableCell className="text-right tabular">
                      <Qty value={item.receivedQuantity} muted={transfer.status !== 'RECEIVED'} />
                    </TableCell>
                    <TableCell className="text-right text-xs">
                      <Money value={item.unitCost} muted />
                    </TableCell>
                    <TableCell className="text-right">
                      <Money value={item.lineValue} />
                    </TableCell>
                    <TableCell>
                      {transfer.status === 'RECEIVED' && variance > 0 ? (
                        <Badge variant="destructive">{variance} lost</Badge>
                      ) : transfer.status === 'RECEIVED' ? (
                        <Badge variant="success">Complete</Badge>
                      ) : (
                        <span className="text-2xs text-muted-foreground">Pending</span>
                      )}
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      {transfer.movements.length > 0 ? (
        <Card>
          <CardHeader>
            <CardTitle>Ledger entries</CardTitle>
          </CardHeader>
          <CardContent className="px-0 pb-0">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>When</TableHead>
                  <TableHead>Store</TableHead>
                  <TableHead>Type</TableHead>
                  <TableHead className="text-right">Qty</TableHead>
                  <TableHead className="text-right">Unit cost</TableHead>
                  <TableHead className="text-right">Value</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {transfer.movements.map((movement) => (
                  <TableRow key={movement.id.toString()}>
                    <TableCell className="text-2xs text-muted-foreground">{formatStamp(movement.createdAt)}</TableCell>
                    <TableCell className="text-xs">{movement.store.code}</TableCell>
                    <TableCell>
                      <Badge variant="secondary">{movement.type.replaceAll('_', ' ').toLowerCase()}</Badge>
                    </TableCell>
                    <TableCell className="text-right tabular">{movement.quantity.toString()}</TableCell>
                    <TableCell className="text-right text-xs">{movement.unitCost ? <Money value={movement.unitCost} muted /> : '—'}</TableCell>
                    <TableCell className="text-right">{movement.totalCost ? <Money value={movement.totalCost} /> : '—'}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      ) : null}
    </div>
  );
}
