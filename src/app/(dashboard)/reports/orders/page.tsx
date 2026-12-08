import type { Metadata } from 'next';
import Link from 'next/link';
import { ReportPageHeader, prepareReport } from '@/components/reports/report-shell';
import { Money } from '@/components/shared/money';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { formatStamp } from '@/lib/formatting/date';
import { hasPermission } from '@/lib/auth/context';
import { prisma } from '@/lib/db/prisma';

export const metadata: Metadata = { title: 'Order reports' };
export const dynamic = 'force-dynamic';

export default async function OrderReportsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const params = await searchParams;
  const range = await prepareReport(params);
  const scope = range.storeId ? { storeId: range.storeId } : {};
  const date = { createdAt: { gte: range.from, lte: range.to } };
  const canOpenOrder = hasPermission(range.session, 'orders.view');
  const [groups, total, recent] = await Promise.all([
    prisma.order.groupBy({ by: ['status'], where: { ...scope, ...date }, _count: { _all: true } }),
    prisma.order.count({ where: { ...scope, ...date } }),
    prisma.order.findMany({ where: { ...scope, ...date }, orderBy: { createdAt: 'desc' }, take: 20, select: { id: true, orderNumber: true, customerName: true, orderType: true, status: true, grandTotal: true, createdAt: true } }),
  ]);
  return (
    <div className="space-y-4">
      <ReportPageHeader
        title="Order reports"
        description="Order volumes and lifecycle status for the selected period. Financial statements use the accounting reports."
        breadcrumbs={[{ label: 'Reports', href: '/reports' }, { label: 'Orders' }]}
        range={{ from: range.fromValue, to: range.toValue, storeId: range.storeId, stores: range.stores, canAccessAllStores: range.session.canAccessAllStores }}
        canExport={range.session.permissionCodes.includes('reports.export') || range.session.roleCodes.includes('ADMIN')}
      />
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Metric label="Orders in period" value={total} />
        {groups.map((group) => <Metric key={group.status} label={group.status.replaceAll('_', ' ').toLowerCase()} value={group._count._all} />)}
      </div>
      <Card>
        <CardHeader><CardTitle>Recent orders</CardTitle></CardHeader>
        <CardContent className="px-0 pb-0">
          <Table>
            <TableHeader><TableRow><TableHead>Order</TableHead><TableHead>Customer</TableHead><TableHead>Type</TableHead><TableHead>Status</TableHead><TableHead>Date</TableHead><TableHead className="text-right">Total</TableHead></TableRow></TableHeader>
            <TableBody>
              {recent.map((order) => (
                <TableRow key={order.id}>
                  <TableCell>{canOpenOrder ? <Link href={`/orders/${order.id}`} className="text-primary hover:underline">{order.orderNumber}</Link> : order.orderNumber}</TableCell>
                  <TableCell>{order.customerName}</TableCell>
                  <TableCell>{order.orderType.replaceAll('_', ' ').toLowerCase()}</TableCell>
                  <TableCell>{order.status.replaceAll('_', ' ').toLowerCase()}</TableCell>
                  <TableCell>{formatStamp(order.createdAt)}</TableCell>
                  <TableCell className="text-right"><Money value={order.grandTotal} /></TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          {recent.length === 0 ? <p className="p-6 text-center text-sm text-muted-foreground">No orders match this date and store filter.</p> : null}
        </CardContent>
      </Card>
    </div>
  );
}

function Metric({ label, value }: { label: string; value: number }) {
  return <Card><CardContent className="p-4"><p className="text-xs capitalize text-muted-foreground">{label}</p><p className="mt-1 text-xl font-semibold tabular">{value.toLocaleString()}</p></CardContent></Card>;
}
