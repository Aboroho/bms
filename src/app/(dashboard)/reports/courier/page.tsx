import type { Metadata } from 'next';
import Link from 'next/link';
import { Truck } from 'lucide-react';
import { ReportPageHeader, prepareReport } from '@/components/reports/report-shell';
import { hasPermission } from '@/lib/auth/context';
import { courierPerformanceReport } from '@/modules/reports/report-service';
import { formatStamp } from '@/lib/formatting/date';
import { Card, CardContent } from '@/components/ui/card';
import { EmptyState } from '@/components/ui/empty-state';
import { StatusBadge } from '@/components/ui/badge';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';

export const metadata: Metadata = { title: 'Courier reports' };
export const dynamic = 'force-dynamic';

export default async function CourierReportsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const params = await searchParams;
  const range = await prepareReport(params);
  const report = await courierPerformanceReport({ from: range.from, to: range.to, storeId: range.storeId });
  const canOpenOrder = hasPermission(range.session, 'orders.view');

  return (
    <div className="space-y-4">
      <ReportPageHeader
        title="Courier performance"
        description="Consignment submission lifecycle by record creation date. Provider status is displayed as supplied; it is not treated as an accounting settlement."
        breadcrumbs={[{ label: 'Reports', href: '/reports' }, { label: 'Courier' }]}
        range={{ from: range.fromValue, to: range.toValue, storeId: range.storeId, stores: range.stores, canAccessAllStores: range.session.canAccessAllStores }}
      />

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Metric label="Consignments in period" value={report.total.toLocaleString()} />
        {report.states.slice(0, 3).map((state) => <Metric key={state.state} label={state.state.replaceAll('_', ' ').toLowerCase()} value={state.count.toLocaleString()} />)}
      </div>

      <Card>
        {report.consignments.length === 0 ? (
          <EmptyState icon={Truck} title="No consignments in this period" description="Adjust the dates or store filter." />
        ) : (
          <>
            <div className="border-b px-4 py-2 text-xs text-muted-foreground">
              Showing the latest {report.consignments.length.toLocaleString()} of {report.total.toLocaleString()} consignment(s).
            </div>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Created</TableHead>
                  <TableHead>Order</TableHead>
                  <TableHead>Customer</TableHead>
                  <TableHead>Store</TableHead>
                  <TableHead>Courier</TableHead>
                  <TableHead>Submission state</TableHead>
                  <TableHead>Provider status</TableHead>
                  <TableHead>Tracking</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {report.consignments.map((consignment) => (
                  <TableRow key={consignment.id}>
                    <TableCell className="whitespace-nowrap text-xs">{formatStamp(consignment.createdAt)}</TableCell>
                    <TableCell>
                      {canOpenOrder ? <Link href={`/orders/${consignment.order.id}`} className="text-xs font-medium text-primary hover:underline">{consignment.order.orderNumber}</Link> : <span className="text-xs">{consignment.order.orderNumber}</span>}
                    </TableCell>
                    <TableCell className="max-w-[160px] truncate text-xs">{consignment.order.customerName}</TableCell>
                    <TableCell className="text-xs">{consignment.order.store.code}</TableCell>
                    <TableCell className="text-xs capitalize">{consignment.provider}</TableCell>
                    <TableCell><StatusBadge status={consignment.state} /></TableCell>
                    <TableCell className="max-w-[180px] truncate text-xs">{consignment.providerStatus ?? '—'}</TableCell>
                    <TableCell className="font-mono text-2xs">{consignment.trackingCode ?? '—'}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </>
        )}
      </Card>
    </div>
  );
}

function Metric({ label, value }: { label: string; value: string }) {
  return <Card><CardContent className="p-4"><p className="text-xs capitalize text-muted-foreground">{label}</p><p className="mt-1 text-lg font-semibold tabular">{value}</p></CardContent></Card>;
}
