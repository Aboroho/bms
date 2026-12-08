import type { Metadata } from 'next';
import Link from 'next/link';
import { Wallet } from 'lucide-react';
import { Money } from '@/components/shared/money';
import { Card, CardContent } from '@/components/ui/card';
import { Alert } from '@/components/ui/alert';
import { EmptyState } from '@/components/ui/empty-state';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { hasPermission } from '@/lib/auth/context';
import { ReportPageHeader, prepareReport } from '@/components/reports/report-shell';
import { formatDate } from '@/lib/formatting/date';
import { courierReceivables } from '@/modules/reports/report-service';

export const metadata: Metadata = { title: 'COD receivables' };
export const dynamic = 'force-dynamic';

export default async function CodReportPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const params = await searchParams;
  const range = await prepareReport(params);
  const today = new Date();
  const from = new Date('2000-01-01T00:00:00');
  const report = await courierReceivables({ from, to: today, storeId: range.storeId });
  const canOpenOrder = hasPermission(range.session, 'orders.view');
  const allTimeRange = { from: '2000-01-01', to: today.toISOString().slice(0, 10) };


  return (
    <div className="space-y-4">
      <ReportPageHeader
        title="COD with courier"
        description="All unsettled COD receivables. This is cash collected by the courier, not money already received by us."
        breadcrumbs={[{ label: 'Reports', href: '/reports' }, { label: 'COD receivables' }]}
        range={{ from: allTimeRange.from, to: allTimeRange.to, storeId: range.storeId, stores: range.stores, canAccessAllStores: range.session.canAccessAllStores }}
        exportHref="/api/export/cod"
        canExport={hasPermission(range.session, 'reports.export')}
        showDates={false}
      />

      <div className="grid gap-3 sm:grid-cols-3">
        <Card>
          <CardContent className="p-4">
            <p className="text-xs text-muted-foreground">Orders awaiting settlement</p>
            <p className="mt-1 text-lg font-semibold tabular">{report.rows.length}</p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <p className="text-xs text-muted-foreground">Gross COD held</p>
            <p className="mt-1 text-lg font-semibold tabular">
              <Money value={report.grossTotal} />
            </p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <p className="text-xs text-muted-foreground">Expected net after fees</p>
            <p className="mt-1 text-lg font-semibold tabular text-success">
              <Money value={report.expectedNet} />
            </p>
          </CardContent>
        </Card>
      </div>

      <Alert variant="info" title="Ageing matters">
        Couriers settle in batches. Anything over 14 days old should be chased — the money is real but it is with the courier, and an
        unreconciled settlement quietly becomes a loss.
      </Alert>

      <Card>
        {report.rows.length === 0 ? (
          <EmptyState icon={Wallet} title="Nothing outstanding" description="Every delivered COD order has been settled." />
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Order</TableHead>
                <TableHead>Customer</TableHead>
                <TableHead>Store</TableHead>
                <TableHead>Tracking</TableHead>
                <TableHead>Delivered</TableHead>
                <TableHead className="text-right">Age</TableHead>
                <TableHead className="text-right">COD</TableHead>
                <TableHead className="text-right">Fee</TableHead>
                <TableHead className="text-right">Expected net</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {report.rows.map((row) => {
                const days = row.deliveredAt ? Math.floor((today.getTime() - row.deliveredAt.getTime()) / 86_400_000) : 0;
                return (
                  <TableRow key={row.id}>
                    <TableCell>
                      {canOpenOrder ? (
                        <Link href={`/orders/${row.id}`} className="text-xs font-medium text-primary hover:underline">
                          {row.orderNumber}
                        </Link>
                      ) : (
                        <span className="text-xs">{row.orderNumber}</span>
                      )}
                    </TableCell>
                    <TableCell className="max-w-[140px] truncate text-xs">{row.customerName}</TableCell>
                    <TableCell className="text-xs">{row.store?.name ?? '—'}</TableCell>
                    <TableCell className="text-2xs tabular">{row.consignment?.trackingCode ?? '—'}</TableCell>
                    <TableCell className="whitespace-nowrap text-xs">{row.deliveredAt ? formatDate(row.deliveredAt) : '—'}</TableCell>
                    <TableCell className={`text-right text-xs tabular ${days > 14 ? 'font-semibold text-destructive' : days > 7 ? 'text-warning' : ''}`}>
                      {days}d
                    </TableCell>
                    <TableCell className="text-right text-xs">
                      <Money value={row.grandTotal} muted />
                    </TableCell>
                    <TableCell className="text-right text-2xs text-muted-foreground">
                      <Money value={row.codCharge} muted />
                    </TableCell>
                    <TableCell className="text-right">
                      <Money value={row.netExpected} />
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        )}
      </Card>
    </div>
  );
}
