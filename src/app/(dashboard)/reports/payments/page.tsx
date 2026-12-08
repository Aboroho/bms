import type { Metadata } from 'next';
import { Banknote } from 'lucide-react';
import { ReportPageHeader, prepareReport } from '@/components/reports/report-shell';
import { Money } from '@/components/shared/money';
import { formatStamp } from '@/lib/formatting/date';
import { paymentReport } from '@/modules/reports/report-service';
import { Card, CardContent } from '@/components/ui/card';
import { Alert } from '@/components/ui/alert';
import { EmptyState } from '@/components/ui/empty-state';
import { StatusBadge } from '@/components/ui/badge';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';

export const metadata: Metadata = { title: 'Payment reports' };
export const dynamic = 'force-dynamic';

export default async function PaymentReportsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const params = await searchParams;
  const range = await prepareReport(params);
  const storeIds = range.storeId ? [range.storeId] : range.session.canAccessAllStores ? undefined : range.session.accessibleStoreIds;
  const report = await paymentReport({ from: range.from, to: range.to, storeId: range.storeId, storeIds });

  return (
    <div className="space-y-4">
      <ReportPageHeader
        title="Courier payment reports"
        description="Courier payout batches and their matched order lines. These are settlement records, not direct customer payment receipts."
        breadcrumbs={[{ label: 'Reports', href: '/reports' }, { label: 'Payments' }]}
        range={{ from: range.fromValue, to: range.toValue, storeId: range.storeId, stores: range.stores, canAccessAllStores: range.session.canAccessAllStores }}
      />

      <Alert variant="info" title="Scope and totals">
        Totals are calculated over the latest {report.rows.length.toLocaleString()} batch(es) shown, out of {report.total.toLocaleString()} in the selected range. A store-filtered view includes only lines matched to orders in that store; unallocated batch money cannot be assigned to one store.
      </Alert>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
        <Metric label="Batches in range" value={report.total.toLocaleString()} />
        <Metric label="Displayed gross" value={<Money value={report.totals.gross} />} />
        <Metric label="Displayed deductions" value={<Money value={report.totals.charges} muted />} />
        <Metric label="Displayed net" value={<Money value={report.totals.net} />} />
        <Metric label="Unallocated" value={report.scopedToStore ? '—' : <Money value={report.totals.unallocated} muted />} />
      </div>

      <Card>
        {report.rows.length === 0 ? (
          <EmptyState icon={Banknote} title="No courier payments in this range" description="Adjust the dates or store filter, or wait for the next provider payout sync." />
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Provider / batch</TableHead>
                <TableHead>Date</TableHead>
                <TableHead>Status</TableHead>
                <TableHead className="text-right">Lines</TableHead>
                <TableHead className="text-right">Matched</TableHead>
                <TableHead className="text-right">Gross</TableHead>
                <TableHead className="text-right">Deductions</TableHead>
                <TableHead className="text-right">Net</TableHead>
                <TableHead className="text-right">Unallocated</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {report.rows.map((row) => (
                <TableRow key={row.id}>
                  <TableCell>
                    <p className="text-xs capitalize">{row.provider}</p>
                    <p className="font-mono text-2xs text-muted-foreground">{row.providerPaymentId}</p>
                  </TableCell>
                  <TableCell className="whitespace-nowrap text-xs">{row.providerDate ? formatStamp(row.providerDate) : '—'}</TableCell>
                  <TableCell><StatusBadge status={row.status} /></TableCell>
                  <TableCell className="text-right text-xs tabular">{row.lineCount}</TableCell>
                  <TableCell className="text-right text-xs tabular">{row.matchedCount}</TableCell>
                  <TableCell className="text-right"><Money value={row.gross} /></TableCell>
                  <TableCell className="text-right text-xs"><Money value={row.codCharges.plus(row.deliveryCharges).plus(row.otherDeductions)} muted /></TableCell>
                  <TableCell className="text-right"><Money value={row.net} /></TableCell>
                  <TableCell className="text-right text-xs">{report.scopedToStore ? '—' : <Money value={row.unallocated} muted />}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </Card>
    </div>
  );
}

function Metric({ label, value }: { label: string; value: React.ReactNode }) {
  return <Card><CardContent className="p-4"><p className="text-xs text-muted-foreground">{label}</p><p className="mt-1 text-lg font-semibold tabular">{value}</p></CardContent></Card>;
}
