import type { Metadata } from 'next';
import Link from 'next/link';
import { HandCoins } from 'lucide-react';
import { Money } from '@/components/shared/money';
import { Card, CardContent } from '@/components/ui/card';
import { EmptyState } from '@/components/ui/empty-state';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { hasPermission } from '@/lib/auth/context';
import { ReportPageHeader, prepareReport } from '@/components/reports/report-shell';
import { supplierPayables } from '@/modules/reports/report-service';

export const metadata: Metadata = { title: 'Supplier payables' };
export const dynamic = 'force-dynamic';

export default async function PayablesPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const params = await searchParams;
  const range = await prepareReport(params);
  const storeIds = range.storeId ? [range.storeId] : undefined;
  const report = await supplierPayables({ storeIds, includeOpeningBalances: !storeIds });
  const canOpenSupplier = hasPermission(range.session, 'suppliers.view') && range.session.canAccessAllStores && !range.storeId;

  return (
    <div className="space-y-4">
      <ReportPageHeader
        title="Supplier payables"
        description={storeIds ? 'Current purchase balances for the selected store. Unallocated supplier opening balances are excluded because they cannot be attributed to a store.' : 'Current outstanding supplier balances including opening balances carried into the system.'}
        breadcrumbs={[{ label: 'Reports', href: '/reports' }, { label: 'Payables' }]}
        range={{ from: range.fromValue, to: range.toValue, storeId: range.storeId, stores: range.stores, canAccessAllStores: range.session.canAccessAllStores }}
        exportHref="/api/export/payables"
        canExport={hasPermission(range.session, 'reports.export')}
        showDates={false}
      />

      <Card>
        <CardContent className="flex items-center justify-between p-4">
          <div>
            <p className="text-xs text-muted-foreground">Total outstanding</p>
            <p className="mt-1 text-xl font-semibold tabular">
              <Money value={report.total} />
            </p>
          </div>
          <p className="text-xs text-muted-foreground">{report.rows.length} supplier(s) with a balance</p>
        </CardContent>
      </Card>

      <Card>
        {report.rows.length === 0 ? (
          <EmptyState icon={HandCoins} title="Everything is paid" description="No supplier has an open balance." />
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Supplier</TableHead>
                <TableHead>Phone</TableHead>
                <TableHead className="text-right">Opening</TableHead>
                <TableHead className="text-right">Billed</TableHead>
                <TableHead className="text-right">Paid</TableHead>
                <TableHead className="text-right">Outstanding</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {report.rows.map((row) => (
                <TableRow key={row.supplierId}>
                  <TableCell>
                    {canOpenSupplier ? (
                      <Link href={`/suppliers/${row.supplierId}`} className="text-sm font-medium text-primary hover:underline">
                        {row.supplier}
                      </Link>
                    ) : (
                      <span className="text-sm font-medium">{row.supplier}</span>
                    )}
                  </TableCell>
                  <TableCell className="text-xs tabular">{row.phone ?? '—'}</TableCell>
                  <TableCell className="text-right text-xs">
                    <Money value={row.opening} muted />
                  </TableCell>
                  <TableCell className="text-right text-xs">
                    <Money value={row.billed} muted />
                  </TableCell>
                  <TableCell className="text-right text-xs text-success">
                    <Money value={row.paid} muted />
                  </TableCell>
                  <TableCell className="text-right font-medium">
                    <Money value={row.totalOutstanding} />
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </Card>
    </div>
  );
}
