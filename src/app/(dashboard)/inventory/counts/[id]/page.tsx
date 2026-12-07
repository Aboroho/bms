import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ArrowLeft } from 'lucide-react';
import { PageHeader } from '@/components/shared/page-header';
import { StatusBadge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { CountWorksheet } from './count-worksheet';
import { hasPermission, requirePermission } from '@/lib/auth/context';
import { prisma } from '@/lib/db/prisma';
import { formatStamp } from '@/lib/formatting/date';

export const metadata: Metadata = { title: 'Stock count' };
export const dynamic = 'force-dynamic';

export default async function StockCountDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const session = await requirePermission('inventory.count');
  const { id } = await params;

  const count = await prisma.stockCount.findUnique({
    where: { id },
    include: {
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
    },
  });

  if (!count) notFound();
  if (!session.canAccessAllStores && !session.accessibleStoreIds.includes(count.storeId)) notFound();

  // Current WAC per variant lets the worksheet show the money value of each variance.
  const balances = await prisma.inventoryBalance.findMany({
    where: { storeId: count.storeId, variantId: { in: count.items.map((item) => item.variantId) } },
    select: { variantId: true, weightedAvgCost: true },
  });
  const costMap = new Map(balances.map((balance) => [balance.variantId, balance.weightedAvgCost.toString()]));

  const items = count.items
    .map((item) => ({
      itemId: item.id,
      variantId: item.variantId,
      productName: item.variant.product.name,
      sku: item.variant.sku,
      variantLabel:
        item.variant.attributes.length > 0
          ? item.variant.attributes.map((a) => `${a.attribute.name}: ${a.value}`).join(', ')
          : (item.variant.name ?? ''),
      systemQty: item.systemQty.toString(),
      countedQty: item.countedQty.toString(),
      unitCost: costMap.get(item.variantId) ?? '0',
    }))
    .sort((a, b) => a.productName.localeCompare(b.productName));

  return (
    <div className="space-y-4">
      <PageHeader
        title={`Stock count ${count.reference}`}
        description={`${count.store.name} · started ${formatStamp(count.createdAt)}`}
        breadcrumbs={[{ label: 'Counts', href: '/inventory/counts' }, { label: count.reference }]}
        actions={
          <>
            <StatusBadge status={count.status} />
            <Button asChild variant="ghost" size="sm">
              <Link href="/inventory/counts">
                <ArrowLeft className="size-4" /> Back
              </Link>
            </Button>
          </>
        }
      />

      {count.notes ? (
        <Card>
          <CardContent className="p-3 text-xs text-muted-foreground">{count.notes}</CardContent>
        </Card>
      ) : null}

      <CountWorksheet
        countId={count.id}
        reference={count.reference}
        status={count.status}
        items={items}
        canPost={hasPermission(session, 'inventory.count') && count.status === 'DRAFT'}
      />
    </div>
  );
}
