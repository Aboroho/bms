import type { Metadata } from 'next';
import { Money } from '@/components/shared/money';
import { Card, CardContent } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { ReportPageHeader, prepareReport } from '@/components/reports/report-shell';
import { hasPermission } from '@/lib/auth/context';
import { EmptyState } from '@/components/ui/empty-state';
import { formatDate } from '@/lib/formatting/date';
import { salesReport } from '@/modules/reports/report-service';
import { getString } from '@/lib/http/params';
import { TrendingUp } from 'lucide-react';

export const metadata: Metadata = { title: 'Sales report' };
export const dynamic = 'force-dynamic';

export default async function SalesReportPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const range = await prepareReport(params);
  const groupBy = (getString(params, 'groupBy') as 'day' | 'store' | 'channel') || 'day';
  const report = await salesReport({ from: range.from, to: range.to, storeId: range.storeId, groupBy });

  return (
    <div className="space-y-4">
      <ReportPageHeader
        title="Sales & gross profit"
        description="Recognised at delivery. A returned parcel is excluded until it is re-inspected and sold again."
        breadcrumbs={[{ label: 'Reports', href: '/reports' }, { label: 'Sales' }]}
        range={{ from: range.fromValue, to: range.toValue, storeId: range.storeId, stores: range.stores, canAccessAllStores: range.session.canAccessAllStores }}
        exportHref="/api/export/sales"
        canExport={hasPermission(range.session, 'reports.export')}
      />

      <div className="grid gap-3 sm:grid-cols-5">
        {[
          { label: 'Orders', value: String(report.totals.orders) },
          { label: 'Revenue', value: <Money value={report.totals.revenue} /> },
          { label: 'COGS', value: <Money value={report.totals.cogs} muted /> },
          { label: 'Refunds', value: <Money value={report.totals.refunds} muted /> },
          { label: 'Gross profit', value: <Money value={report.totals.grossProfit} /> },
        ].map((card) => (
          <Card key={card.label}>
            <CardContent className="p-4">
              <p className="text-xs text-muted-foreground">{card.label}</p>
              <p className="mt-1 text-lg font-semibold tabular">{card.value}</p>
            </CardContent>
          </Card>
        ))}
      </div>

      <Card>
        {report.rows.length === 0 ? (
          <EmptyState icon={TrendingUp} title="No delivered orders in this range" description="Adjust the dates or store filter." />
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{groupBy === 'day' ? 'Date' : groupBy === 'store' ? 'Store' : 'Channel'}</TableHead>
                <TableHead className="text-right">Orders</TableHead>
                <TableHead className="text-right">Revenue</TableHead>
                <TableHead className="text-right">COGS</TableHead>
                <TableHead className="text-right">Delivery</TableHead>
                <TableHead className="text-right">Refunds</TableHead>
                <TableHead className="text-right">Gross profit</TableHead>
                <TableHead className="text-right">Margin</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {report.rows.map((row) => {
                const margin = Number(row.revenue) > 0 ? (Number(row.grossProfit) / Number(row.revenue)) * 100 : 0;
                return (
                  <TableRow key={row.key}>
                    <TableCell className="text-xs">{groupBy === 'day' ? formatDate(new Date(row.key)) : row.label}</TableCell>
                    <TableCell className="text-right text-xs tabular">{row.orders}</TableCell>
                    <TableCell className="text-right">
                      <Money value={row.revenue} />
                    </TableCell>
                    <TableCell className="text-right text-xs">
                      <Money value={row.cogs} muted />
                    </TableCell>
                    <TableCell className="text-right text-xs">
                      <Money value={row.delivery} muted />
                    </TableCell>
                    <TableCell className="text-right text-xs text-destructive">
                      {Number(row.refunds) > 0 ? <Money value={row.refunds} muted /> : '—'}
                    </TableCell>
                    <TableCell className="text-right">
                      <Money value={row.grossProfit} />
                    </TableCell>
                    <TableCell className={`text-right text-xs tabular ${margin >= 0 ? 'text-success' : 'text-destructive'}`}>
                      {margin.toFixed(1)}%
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
