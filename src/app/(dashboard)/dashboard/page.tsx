import type { Metadata } from 'next';
import Link from 'next/link';
import {
  AlertTriangle,
  ArrowRight,
  Boxes,
  CheckCircle2,
  Clock,
  PackageSearch,
  ShoppingCart,
  Truck,
  Undo2,
  Wallet,
} from 'lucide-react';
import { PageHeader } from '@/components/shared/page-header';
import { StatCard } from '@/components/shared/stat-card';
import { Money, Qty } from '@/components/shared/money';
import { SalesTrendChart } from '@/components/charts/sales-trend-chart';
import { OrderStatusChart } from '@/components/charts/order-status-chart';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge, StatusBadge } from '@/components/ui/badge';
import { EmptyState } from '@/components/ui/empty-state';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { hasPermission, requirePermission } from '@/lib/auth/context';
import { prisma } from '@/lib/db/prisma';
import { dashboardMetrics } from '@/modules/reports/report-service';
import { formatDayShort, formatLongDate, formatStamp, startOfDay, subDays } from '@/lib/formatting/date';

export const metadata: Metadata = { title: 'Dashboard' };
export const dynamic = 'force-dynamic';

export default async function DashboardPage() {
  const session = await requirePermission('dashboard.view');
  const storeId = session.activeStoreId ?? (session.canAccessAllStores ? null : session.accessibleStoreIds[0] ?? null);
  const scope = storeId ? { storeId } : {};

  const today = startOfDay(new Date());
  const tomorrow = new Date(today.getTime() + 24 * 60 * 60 * 1000);
  const trendStart = subDays(today, 13);

  const metrics = await dashboardMetrics({ from: today, to: tomorrow, storeId });
  const topLowStock = metrics.lowStock;

  const [trendOrders, statusGroups, recentOrders, heldOrders, settlementsPending] = await Promise.all([
    prisma.order.findMany({
      where: {
        ...scope,
        status: { in: ['DELIVERED', 'PARTIALLY_DELIVERED'] },
        deliveredAt: { gte: trendStart, lte: tomorrow },
      },
      select: { deliveredAt: true, recognisedSales: true },
    }),
    prisma.order.groupBy({
      by: ['status'],
      where: { ...scope, createdAt: { gte: subDays(today, 30) } },
      _count: { _all: true },
    }),
    prisma.order.findMany({
      where: scope,
      orderBy: { createdAt: 'desc' },
      take: 8,
      select: {
        id: true,
        orderNumber: true,
        customerName: true,
        status: true,
        paymentStatus: true,
        grandTotal: true,
        createdAt: true,
        store: { select: { name: true } },
      },
    }),
    prisma.order.findMany({
      where: { ...scope, status: 'ON_HOLD' },
      orderBy: { createdAt: 'asc' },
      take: 5,
      select: { id: true, orderNumber: true, customerName: true, createdAt: true, inventoryStatus: true },
    }),
    prisma.courierPayment.count({ where: { status: { in: ['NEEDS_REVIEW', 'PARTIALLY_MATCHED'] } } }),
  ]);

  // Build a dense 14-day series so gaps show as zero rather than missing points.
  const trendMap = new Map<string, { revenue: number; orders: number }>();
  for (const order of trendOrders) {
    if (!order.deliveredAt) continue;
    const key = order.deliveredAt.toISOString().slice(0, 10);
    const bucket = trendMap.get(key) ?? { revenue: 0, orders: 0 };
    bucket.revenue += Number(order.recognisedSales ?? 0);
    bucket.orders += 1;
    trendMap.set(key, bucket);
  }
  const trend = Array.from({ length: 14 }).map((_, index) => {
    const date = subDays(today, 13 - index);
    const key = date.toISOString().slice(0, 10);
    const bucket = trendMap.get(key) ?? { revenue: 0, orders: 0 };
    return { date: key, label: formatDayShort(date), revenue: bucket.revenue, orders: bucket.orders };
  });

  const statusData = statusGroups
    .map((group) => ({ status: group.status, count: group._count._all }))
    .sort((a, b) => b.count - a.count);

  const canSeeFinance = hasPermission(session, 'reports.view');

  return (
    <div className="space-y-6">
      <PageHeader
        title="Dashboard"
        description={`${formatLongDate()} · ${
          storeId ? 'single store view' : 'all stores'
        }`}
        actions={
          <>
            {hasPermission(session, 'orders.create') ? (
              <Button asChild size="sm">
                <Link href="/orders/new">
                  <ShoppingCart className="size-4" /> New order
                </Link>
              </Button>
            ) : null}
            {hasPermission(session, 'reports.view') ? (
              <Button asChild variant="outline" size="sm">
                <Link href="/reports">
                  Reports <ArrowRight className="size-4" />
                </Link>
              </Button>
            ) : null}
          </>
        }
      />

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard
          label={canSeeFinance ? "Today's recognised sales" : 'Delivered today'}
          value={canSeeFinance ? <Money value={metrics.revenueToday} /> : metrics.deliveredToday}
          hint={`${metrics.deliveredToday} delivered · ${metrics.ordersToday} orders created`}
          icon={CheckCircle2}
          tone="success"
          href="/orders?status=DELIVERED"
        />
        <StatCard
          label="Awaiting dispatch"
          value={metrics.pendingDispatch}
          hint="Confirmed orders not yet handed to courier"
          icon={Truck}
          tone="primary"
          href="/orders?status=CONFIRMED"
        />
        <StatCard
          label="On hold"
          value={metrics.onHold}
          hint={metrics.onHold > 0 ? 'Stock shortfall — needs allocation' : 'All orders allocated'}
          icon={Clock}
          tone={metrics.onHold > 0 ? 'warning' : 'default'}
          href="/orders?status=ON_HOLD"
        />
        <StatCard
          label="Settlements needing review"
          value={settlementsPending}
          hint="Unmatched or partially matched COD payments"
          icon={Wallet}
          tone={settlementsPending > 0 ? 'destructive' : 'default'}
          href="/settlements?status=NEEDS_REVIEW"
        />
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader className="flex-row items-center justify-between space-y-0">
            <div className="space-y-1">
              <CardTitle>Sales trend</CardTitle>
              <CardDescription>Recognised revenue from delivered orders, last 14 days</CardDescription>
            </div>
            <Button asChild variant="ghost" size="sm">
              <Link href="/reports/sales">
                Details <ArrowRight className="size-3.5" />
              </Link>
            </Button>
          </CardHeader>
          <CardContent>
            <SalesTrendChart data={trend} />
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Orders by status</CardTitle>
            <CardDescription>Last 30 days</CardDescription>
          </CardHeader>
          <CardContent>
            <OrderStatusChart data={statusData} />
          </CardContent>
        </Card>
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader className="flex-row items-center justify-between space-y-0">
            <div className="space-y-1">
              <CardTitle>Recent orders</CardTitle>
              <CardDescription>Newest orders across the selected scope</CardDescription>
            </div>
            <Button asChild variant="ghost" size="sm">
              <Link href="/orders">
                All orders <ArrowRight className="size-3.5" />
              </Link>
            </Button>
          </CardHeader>
          <CardContent className="px-0 pb-0">
            {recentOrders.length === 0 ? (
              <EmptyState
                icon={ShoppingCart}
                title="No orders yet"
                description="Orders created in the console or received from the website will appear here."
                action={
                  hasPermission(session, 'orders.create') ? (
                    <Button asChild size="sm">
                      <Link href="/orders/new">Create the first order</Link>
                    </Button>
                  ) : undefined
                }
              />
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Order</TableHead>
                    <TableHead>Customer</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead>Payment</TableHead>
                    <TableHead className="text-right">Total</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {recentOrders.map((order) => (
                    <TableRow key={order.id}>
                      <TableCell>
                        <Link href={`/orders/${order.id}`} className="font-medium text-primary hover:underline">
                          {order.orderNumber}
                        </Link>
                        <span className="block text-2xs text-muted-foreground">
                          {order.store?.name ?? '—'} · {formatStamp(order.createdAt)}
                        </span>
                      </TableCell>
                      <TableCell className="max-w-[160px] truncate">{order.customerName ?? 'Walk-in'}</TableCell>
                      <TableCell>
                        <StatusBadge status={order.status} />
                      </TableCell>
                      <TableCell>
                        <StatusBadge status={order.paymentStatus} />
                      </TableCell>
                      <TableCell className="text-right">
                        <Money value={order.grandTotal} />
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </CardContent>
        </Card>

        <div className="space-y-4">
          <Card>
            <CardHeader className="flex-row items-center justify-between space-y-0">
              <div className="space-y-1">
                <CardTitle>Low stock</CardTitle>
                <CardDescription>At or below reorder point</CardDescription>
              </div>
              <Badge variant={topLowStock.length ? 'warning' : 'success'}>{topLowStock.length}</Badge>
            </CardHeader>
            <CardContent className="space-y-2 px-0 pb-2">
              {topLowStock.length === 0 ? (
                <EmptyState icon={Boxes} title="Stock levels healthy" description="No variant is at its alert threshold." className="py-6" />
              ) : (
                <ul className="divide-y">
                  {topLowStock.slice(0, 6).map((row) => (
                    <li key={row.sku} className="flex items-center justify-between gap-2 px-5 py-2">
                      <div className="min-w-0">
                        <p className="truncate text-sm">{row.product}</p>
                        <p className="text-2xs text-muted-foreground">{row.sku}</p>
                      </div>
                      <div className="text-right text-xs">
                        <p className="font-medium text-warning">
                          <Qty value={row.onHand} /> left
                        </p>
                        <p className="text-2xs text-muted-foreground">alert at {row.threshold.toString()}</p>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
              {topLowStock.length > 0 ? (
                <div className="px-5 pt-1">
                  <Button asChild variant="outline" size="sm" className="w-full">
                    <Link href="/inventory?filter=low">
                      <PackageSearch className="size-3.5" /> Review stock
                    </Link>
                  </Button>
                </div>
              ) : null}
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="flex-row items-center justify-between space-y-0">
              <div className="space-y-1">
                <CardTitle>Held orders</CardTitle>
                <CardDescription>Oldest waiting first</CardDescription>
              </div>
              <Badge variant={heldOrders.length ? 'warning' : 'success'}>{metrics.onHold}</Badge>
            </CardHeader>
            <CardContent className="px-0 pb-2">
              {heldOrders.length === 0 ? (
                <EmptyState icon={CheckCircle2} title="Nothing on hold" description="Every confirmed order has stock allocated." className="py-6" />
              ) : (
                <ul className="divide-y">
                  {heldOrders.map((order) => (
                    <li key={order.id} className="flex items-center justify-between gap-2 px-5 py-2">
                      <div className="min-w-0">
                        <Link href={`/orders/${order.id}`} className="truncate text-sm font-medium text-primary hover:underline">
                          {order.orderNumber}
                        </Link>
                        <p className="truncate text-2xs text-muted-foreground">{order.customerName ?? 'Walk-in'}</p>
                      </div>
                      <div className="text-right">
                        <StatusBadge status={order.inventoryStatus} />
                        <p className="mt-0.5 text-2xs text-muted-foreground">{formatDayShort(order.createdAt)}</p>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </CardContent>
          </Card>
        </div>
      </div>

      {metrics.returnsPending > 0 || metrics.awaitingSettlement > 0 ? (
        <div className="grid gap-3 sm:grid-cols-2">
          {metrics.returnsPending > 0 ? (
            <Link
              href="/returns?status=REQUESTED"
              className="card-surface flex items-center gap-3 p-4 transition-shadow hover:shadow-md"
            >
              <div className="rounded-md bg-warning/10 p-2">
                <Undo2 className="size-4 text-warning" />
              </div>
              <div className="flex-1">
                <p className="text-sm font-medium">{metrics.returnsPending} return(s) in progress</p>
                <p className="text-xs text-muted-foreground">Awaiting approval, receipt or inspection</p>
              </div>
              <ArrowRight className="size-4 text-muted-foreground" />
            </Link>
          ) : null}
          {metrics.awaitingSettlement > 0 ? (
            <Link
              href="/settlements?status=PENDING"
              className="card-surface flex items-center gap-3 p-4 transition-shadow hover:shadow-md"
            >
              <div className="rounded-md bg-primary/10 p-2">
                <Wallet className="size-4 text-primary" />
              </div>
              <div className="flex-1">
                <p className="text-sm font-medium">{metrics.awaitingSettlement} COD order(s) awaiting settlement</p>
                <p className="text-xs text-muted-foreground">Collected by the courier, not yet reconciled</p>
              </div>
              <ArrowRight className="size-4 text-muted-foreground" />
            </Link>
          ) : null}
        </div>
      ) : null}

      {metrics.onHold > 0 ? (
        <div className="flex items-start gap-2 rounded-md border border-warning/30 bg-warning/5 px-4 py-3 text-sm text-warning">
          <AlertTriangle className="mt-0.5 size-4 shrink-0" />
          <p>
            <span className="font-medium">{metrics.onHold} order(s) are on hold</span> because stock was unavailable at
            confirmation. The allocation job retries every 15 minutes; you can also allocate manually from the order page.
          </p>
        </div>
      ) : null}
    </div>
  );
}
