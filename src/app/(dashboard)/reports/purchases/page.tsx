import type { Metadata } from 'next';
import Link from 'next/link';
import { ShoppingCart } from 'lucide-react';
import { ReportPageHeader, prepareReport } from '@/components/reports/report-shell';
import { Money } from '@/components/shared/money';
import { formatDate } from '@/lib/formatting/date';
import { hasPermission } from '@/lib/auth/context';
import { purchaseReport } from '@/modules/reports/report-service';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { EmptyState } from '@/components/ui/empty-state';
import { StatusBadge } from '@/components/ui/badge';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';

export const metadata: Metadata = { title: 'Purchase reports' };
export const dynamic = 'force-dynamic';

export default async function PurchaseReportsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const params = await searchParams;
  const range = await prepareReport(params);
  const report = await purchaseReport({ from: range.from, to: range.to, storeId: range.storeId });
  const canOpenPurchase = hasPermission(range.session, 'purchases.view');

  return (
    <div className="space-y-4">
      <ReportPageHeader
        title="Purchase reports"
        description="Supplier purchases in the selected period. Draft and cancelled documents are listed but excluded from committed payable totals."
        breadcrumbs={[{ label: 'Reports', href: '/reports' }, { label: 'Purchases' }]}
        range={{ from: range.fromValue, to: range.toValue, storeId: range.storeId, stores: range.stores, canAccessAllStores: range.session.canAccessAllStores }}
      />

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Metric label="Purchases in period" value={report.totalCount.toLocaleString()} />
        <Metric label="Committed documents" value={report.committedCount.toLocaleString()} />
        <Metric label="Committed purchase value" value={<Money value={report.grandTotal} />} />
        <Metric label="Outstanding" value={<Money value={report.outstanding} />} />
      </div>

      <Card>
        <CardHeader><CardTitle>Status breakdown</CardTitle></CardHeader>
        <CardContent className="flex flex-wrap gap-2">
          {report.statusCounts.length === 0 ? <p className="text-sm text-muted-foreground">No purchase documents in this period.</p> : null}
          {report.statusCounts.map((group) => (
            <div key={group.status} className="flex items-center gap-2 rounded border px-2 py-1 text-xs">
              <StatusBadge status={group.status} /> <span className="tabular text-muted-foreground">{group.count.toLocaleString()}</span>
            </div>
          ))}
        </CardContent>
      </Card>

      <Card>
        {report.purchases.length === 0 ? (
          <EmptyState icon={ShoppingCart} title="No purchases in this range" description="Adjust the dates or store filter." />
        ) : (
          <>
            <div className="border-b px-4 py-2 text-xs text-muted-foreground">
              Showing the latest {report.purchases.length.toLocaleString()} of {report.totalCount.toLocaleString()} purchase(s).
            </div>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Reference</TableHead>
                  <TableHead>Date</TableHead>
                  <TableHead>Supplier</TableHead>
                  <TableHead>Store</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead className="text-right">Lines</TableHead>
                  <TableHead className="text-right">Total</TableHead>
                  <TableHead className="text-right">Paid</TableHead>
                  <TableHead className="text-right">Outstanding</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {report.purchases.map((purchase) => {
                  const committed = purchase.status !== 'DRAFT' && purchase.status !== 'CANCELLED';
                  const reference = canOpenPurchase ? (
                    <Link href={`/purchases/${purchase.id}`} className="font-medium text-primary hover:underline">{purchase.reference}</Link>
                  ) : <span className="font-medium">{purchase.reference}</span>;
                  return (
                    <TableRow key={purchase.id}>
                      <TableCell>{reference}</TableCell>
                      <TableCell className="whitespace-nowrap text-xs">{formatDate(purchase.orderDate)}</TableCell>
                      <TableCell className="text-xs">{purchase.supplier.name}</TableCell>
                      <TableCell className="text-xs">{purchase.store.code}</TableCell>
                      <TableCell><StatusBadge status={purchase.status} /></TableCell>
                      <TableCell className="text-right text-xs tabular">{purchase._count.items}</TableCell>
                      <TableCell className="text-right"><Money value={purchase.grandTotal} /></TableCell>
                      <TableCell className="text-right text-xs"><Money value={purchase.paidTotal} muted /></TableCell>
                      <TableCell className="text-right">{committed ? <Money value={purchase.grandTotal.minus(purchase.paidTotal)} /> : '—'}</TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </>
        )}
      </Card>
    </div>
  );
}

function Metric({ label, value }: { label: string; value: React.ReactNode }) {
  return <Card><CardContent className="p-4"><p className="text-xs text-muted-foreground">{label}</p><p className="mt-1 text-lg font-semibold tabular">{value}</p></CardContent></Card>;
}
