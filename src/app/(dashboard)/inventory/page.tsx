import type { Metadata } from 'next';
import Link from 'next/link';
import { AlertTriangle, ArrowLeftRight, Boxes, ClipboardList, PackageSearch, SlidersHorizontal } from 'lucide-react';
import { PageHeader } from '@/components/shared/page-header';
import { SearchInput } from '@/components/shared/search-input';
import { FilterSelect } from '@/components/shared/filter-select';
import { Pagination } from '@/components/shared/pagination';
import { Money, Qty } from '@/components/shared/money';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { EmptyState } from '@/components/ui/empty-state';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Badge } from '@/components/ui/badge';
import { StatCard } from '@/components/shared/stat-card';
import { hasPermission, requirePermission } from '@/lib/auth/context';
import { prisma } from '@/lib/db/prisma';
import { DEFAULT_PAGE_SIZE, getEnum, getInt, getString, pageToSkip } from '@/lib/http/params';
import { formatStamp } from '@/lib/formatting/date';
import type { Prisma } from '@prisma/client';

export const metadata: Metadata = { title: 'Inventory' };
export const dynamic = 'force-dynamic';

export default async function InventoryPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const session = await requirePermission('inventory.view');
  const params = await searchParams;
  const page = getInt(params, 'page', 1, { min: 1 });
  const query = getString(params, 'q');
  const storeFilter = getString(params, 'store');
  const view = getEnum(params, 'view', ['all', 'low', 'out', 'in'] as const) ?? 'all';
  const ledgerVariantId = getString(params, 'variant');

  const storeId =
    storeFilter ?? session.activeStoreId ?? (session.canAccessAllStores ? null : session.accessibleStoreIds[0] ?? null);
  const scopedStoreIds = storeId ? [storeId] : session.accessibleStoreIds;

  const accessibleStores = await prisma.store.findMany({
    where: session.canAccessAllStores ? { isActive: true } : { id: { in: session.accessibleStoreIds } },
    select: { id: true, name: true, code: true },
    orderBy: { name: 'asc' },
  });

  const baseWhere: Prisma.InventoryBalanceWhereInput = {
    storeId: { in: scopedStoreIds },
    ...(query
      ? {
          variant: {
            OR: [
              { sku: { contains: query } },
              { name: { contains: query } },
              { product: { name: { contains: query } } },
              { product: { sku: { contains: query } } },
            ],
          },
        }
      : {}),
  };

  const where: Prisma.InventoryBalanceWhereInput = {
    ...baseWhere,
    ...(view === 'out' ? { quantityOnHand: { lte: 0 } } : view === 'in' ? { quantityOnHand: { gt: 0 } } : {}),
    ...(view === 'low' ? { variant: { ...(baseWhere.variant as object), product: { lowStockAlert: { not: null } } } } : {}),
  };

  const [total, balances, totals, movements] = await Promise.all([
    prisma.inventoryBalance.count({ where }),
    prisma.inventoryBalance.findMany({
      where,
      orderBy: [{ variant: { product: { name: 'asc' } } }, { variant: { sortOrder: 'asc' } }],
      skip: pageToSkip(page, DEFAULT_PAGE_SIZE),
      take: DEFAULT_PAGE_SIZE,
      include: {
        store: { select: { name: true, code: true } },
        variant: {
          include: {
            product: { select: { id: true, name: true, sku: true, lowStockAlert: true } },
            attributes: { include: { attribute: { select: { name: true } } }, orderBy: { sortOrder: 'asc' } },
          },
        },
      },
    }),
    prisma.inventoryBalance.aggregate({
      where: baseWhere,
      _sum: {
        quantityOnHand: true,
        quantityReserved: true,
        quantityInTransit: true,
        quantityDamaged: true,
        quantityNonSellable: true,
        quantityAwaitingInspection: true,
        inventoryValue: true,
      },
    }),
    ledgerVariantId
      ? prisma.inventoryMovement.findMany({
          where: { variantId: ledgerVariantId, storeId: { in: scopedStoreIds } },
          orderBy: { createdAt: 'desc' },
          take: 40,
          include: { store: { select: { code: true } } },
        })
      : Promise.resolve([]),
  ]);

  // Reorder-point comparison is column-to-column, which Prisma cannot express in a where
  // clause; the low-stock view filters the fetched slice instead (and the dashboard/job
  // use a raw SQL query for the authoritative list).
  const rows =
    view === 'low'
      ? balances.filter(
          (balance) =>
            balance.variant.product.lowStockAlert !== null &&
            Number(balance.quantityOnHand) <= Number(balance.variant.product.lowStockAlert),
        )
      : balances;

  const pageCount = Math.max(1, Math.ceil(total / DEFAULT_PAGE_SIZE));
  const available = Number(totals._sum.quantityOnHand ?? 0) - Number(totals._sum.quantityReserved ?? 0);

  return (
    <div className="space-y-4">
      <PageHeader
        title="Inventory"
        description={storeId ? 'Live balances for the selected store.' : 'Balances across every store you can access.'}
        breadcrumbs={[{ label: 'Dashboard', href: '/dashboard' }, { label: 'Inventory' }]}
        actions={
          <>
            {hasPermission(session, 'inventory.count') ? (
              <Button asChild variant="outline" size="sm">
                <Link href="/inventory/counts">
                  <ClipboardList className="size-4" /> Counts
                </Link>
              </Button>
            ) : null}
            {hasPermission(session, 'inventory.transfer') ? (
              <Button asChild variant="outline" size="sm">
                <Link href="/inventory/transfers">
                  <ArrowLeftRight className="size-4" /> Transfers
                </Link>
              </Button>
            ) : null}
            {hasPermission(session, 'inventory.adjust') ? (
              <Button asChild size="sm">
                <Link href="/inventory/adjustments/new">
                  <SlidersHorizontal className="size-4" /> Adjust stock
                </Link>
              </Button>
            ) : null}
          </>
        }
      />

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard
          label="Units on hand"
          value={<Qty value={totals._sum.quantityOnHand ?? 0} />}
          hint={`${available.toFixed(0)} available after reservations`}
          icon={Boxes}
          tone="primary"
        />
        <StatCard
          label="Reserved for orders"
          value={<Qty value={totals._sum.quantityReserved ?? 0} />}
          hint="Committed but not yet dispatched"
          icon={PackageSearch}
        />
        <StatCard
          label="In transit"
          value={<Qty value={totals._sum.quantityInTransit ?? 0} />}
          hint="Transfers dispatched, not yet received"
          icon={ArrowLeftRight}
          tone={Number(totals._sum.quantityInTransit ?? 0) > 0 ? 'warning' : 'default'}
        />
        <StatCard
          label="Stock value (WAC)"
          value={<Money value={totals._sum.inventoryValue ?? 0} />}
          hint={
            Number(totals._sum.quantityDamaged ?? 0) > 0 || Number(totals._sum.quantityNonSellable ?? 0) > 0 || Number(totals._sum.quantityAwaitingInspection ?? 0) > 0
              ? `${Number(totals._sum.quantityDamaged ?? 0)} damaged · ${Number(totals._sum.quantityNonSellable ?? 0)} non-sellable · ${Number(totals._sum.quantityAwaitingInspection ?? 0)} awaiting inspection`
              : 'Valued at weighted-average cost'
          }
          icon={AlertTriangle}
          tone="success"
        />
      </div>

      {ledgerVariantId ? (
        <Card>
          <div className="flex items-center justify-between border-b p-3">
            <h2 className="text-sm font-semibold">Movement ledger</h2>
            <Button asChild variant="ghost" size="sm">
              <Link href={`/inventory?${new URLSearchParams(Object.entries(params).filter(([k, v]) => k !== 'variant' && typeof v === 'string') as [string, string][]).toString()}`}>
                Close ledger
              </Link>
            </Button>
          </div>
          {movements.length === 0 ? (
            <p className="px-4 py-6 text-center text-sm text-muted-foreground">No movements recorded for this variant.</p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>When</TableHead>
                  <TableHead>Type</TableHead>
                  <TableHead>Store</TableHead>
                  <TableHead className="text-right">Qty</TableHead>
                  <TableHead className="text-right">Before</TableHead>
                  <TableHead className="text-right">After</TableHead>
                  <TableHead className="text-right">Unit cost</TableHead>
                  <TableHead>Reference</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {movements.map((movement) => (
                  <TableRow key={movement.id.toString()}>
                    <TableCell className="whitespace-nowrap text-2xs text-muted-foreground">
                      {formatStamp(movement.createdAt)}
                    </TableCell>
                    <TableCell>
                      <Badge variant={Number(movement.quantity) >= 0 ? 'success' : 'secondary'}>
                        {movement.type.replaceAll('_', ' ').toLowerCase()}
                      </Badge>
                    </TableCell>
                    <TableCell className="text-2xs">{movement.store.code}</TableCell>
                    <TableCell className="text-right tabular font-medium">
                      {Number(movement.quantity) > 0 ? '+' : ''}
                      {movement.quantity.toString()}
                    </TableCell>
                    <TableCell className="text-right tabular text-muted-foreground">{movement.quantityBefore.toString()}</TableCell>
                    <TableCell className="text-right tabular">{movement.quantityAfter.toString()}</TableCell>
                    <TableCell className="text-right text-xs">
                      {movement.unitCost ? <Money value={movement.unitCost} muted /> : '—'}
                    </TableCell>
                    <TableCell className="max-w-[180px] truncate text-2xs text-muted-foreground">
                      {movement.referenceType ? `${movement.referenceType}:${movement.referenceId ?? ''}` : '—'}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </Card>
      ) : null}

      <Card>
        <div className="flex flex-wrap items-center gap-2 border-b p-3">
          <SearchInput placeholder="Product name, SKU or variant" className="w-full sm:w-72" />
          {session.canAccessAllStores ? (
            <FilterSelect
              paramName="store"
              placeholder="All stores"
              options={accessibleStores.map((store) => ({ value: store.id, label: `${store.name} (${store.code})` }))}
              className="w-[170px]"
            />
          ) : null}
          <FilterSelect
            paramName="view"
            placeholder="All stock"
            options={[
              { value: 'in', label: 'In stock' },
              { value: 'low', label: 'Below reorder point' },
              { value: 'out', label: 'Out of stock' },
            ]}
            className="w-[180px]"
          />
          <span className="ml-auto text-xs text-muted-foreground">{total.toLocaleString()} balance(s)</span>
        </div>

        {rows.length === 0 ? (
          <EmptyState
            icon={Boxes}
            title={query ? 'No stock matches this search' : 'No stock recorded yet'}
            description={
              query
                ? 'Try a different product name or SKU.'
                : 'Stock appears once a purchase is received, a transfer arrives, or an opening balance is entered.'
            }
            action={
              hasPermission(session, 'purchases.manage') ? (
                <Button asChild size="sm">
                  <Link href="/purchases/new">Record a purchase</Link>
                </Button>
              ) : undefined
            }
          />
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Product</TableHead>
                {!storeId ? <TableHead>Store</TableHead> : null}
                <TableHead className="text-right">On hand</TableHead>
                <TableHead className="text-right">Reserved</TableHead>
                <TableHead className="text-right">Available</TableHead>
                <TableHead className="text-right">Transit</TableHead>
                <TableHead className="text-right">Damaged</TableHead>
                <TableHead className="text-right">Non-sellable</TableHead>
                <TableHead className="text-right">Avg cost</TableHead>
                <TableHead className="text-right">Value</TableHead>
                <TableHead>Updated</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((balance) => {
                const lowAlert = balance.variant.product.lowStockAlert
                  ? Number(balance.quantityOnHand) <= Number(balance.variant.product.lowStockAlert)
                  : false;
                const isOut = Number(balance.quantityOnHand) <= 0;
                const ledgerParams = new URLSearchParams(
                  Object.entries(params).filter(([, v]) => typeof v === 'string') as [string, string][],
                );
                ledgerParams.set('variant', balance.variantId);
                return (
                  <TableRow key={balance.id}>
                    <TableCell>
                      <div className="min-w-0">
                        <Link
                          href={`/products/${balance.variant.product.id}`}
                          className="block truncate text-sm font-medium hover:text-primary hover:underline"
                        >
                          {balance.variant.product.name}
                        </Link>
                        <p className="text-2xs text-muted-foreground">
                          {balance.variant.sku}
                          {balance.variant.attributes.length > 0
                            ? ` · ${balance.variant.attributes.map((a) => `${a.attribute.name}: ${a.value}`).join(', ')}`
                            : balance.variant.name
                              ? ` · ${balance.variant.name}`
                              : ''}
                        </p>
                      </div>
                    </TableCell>
                    {!storeId ? (
                      <TableCell className="text-xs">
                        <Badge variant="muted">{balance.store.code}</Badge>
                      </TableCell>
                    ) : null}
                    <TableCell className="text-right">
                      <Link
                        href={`/inventory?${ledgerParams.toString()}`}
                        className={isOut ? 'text-destructive' : lowAlert ? 'font-medium text-warning' : 'hover:underline'}
                        title="View movement ledger"
                      >
                        <Qty value={balance.quantityOnHand} />
                      </Link>
                      {lowAlert && !isOut ? <span className="block text-2xs text-warning">reorder</span> : null}
                    </TableCell>
                    <TableCell className="text-right text-muted-foreground">
                      <Qty value={balance.quantityReserved} />
                    </TableCell>
                    <TableCell className="text-right font-medium">
                      <Qty value={Math.max(0, Number(balance.quantityOnHand) - Number(balance.quantityReserved))} />
                    </TableCell>
                    <TableCell className="text-right text-muted-foreground">
                      {Number(balance.quantityInTransit) > 0 ? <Qty value={balance.quantityInTransit} /> : '—'}
                    </TableCell>
                    <TableCell className="text-right text-muted-foreground">
                      {Number(balance.quantityDamaged) > 0 ? <Qty value={balance.quantityDamaged} /> : '—'}
                    </TableCell>
                    <TableCell className="text-right text-muted-foreground">
                      {Number(balance.quantityNonSellable) > 0 ? <Qty value={balance.quantityNonSellable} /> : '—'}
                    </TableCell>
                    <TableCell className="text-right text-xs">
                      <Money value={balance.weightedAvgCost} muted />
                    </TableCell>
                    <TableCell className="text-right">
                      <Money value={balance.inventoryValue} />
                    </TableCell>
                    <TableCell className="whitespace-nowrap text-2xs text-muted-foreground">
                      {balance.lastMovementAt ? formatStamp(balance.lastMovementAt) : '—'}
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        )}

        {rows.length > 0 ? (
          <Pagination
            page={page}
            pageCount={pageCount}
            total={total}
            pageSize={DEFAULT_PAGE_SIZE}
            basePath="/inventory"
            searchParams={Object.fromEntries(
              Object.entries(params).map(([key, value]) => [key, Array.isArray(value) ? value[0] : value]),
            )}
          />
        ) : null}
      </Card>
    </div>
  );
}
