import type { Metadata } from 'next';
import Link from 'next/link';
import { HandCoins } from 'lucide-react';
import { Money } from '@/components/shared/money';
import { Card, CardContent } from '@/components/ui/card';
import { EmptyState } from '@/components/ui/empty-state';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { PageHeader } from '@/components/shared/page-header';
import { hasPermission, requirePermission } from '@/lib/auth/context';
import { ExportButton } from '@/components/reports/export-button';
import { supplierPayables } from '@/modules/reports/report-service';

export const metadata: Metadata = { title: 'Supplier payables' };
export const dynamic = 'force-dynamic';

export default async function PayablesPage() {
  const session = await requirePermission('reports.view');
  const report = await supplierPayables();
  const canExport = hasPermission(session, 'reports.export');

  return (
    <div className="space-y-4">
      <PageHeader
        title="Supplier payables"
        description="Outstanding balances including opening balances carried into the system."
        breadcrumbs={[{ label: 'Reports', href: '/reports' }, { label: 'Payables' }]}
        actions={canExport ? <ExportButton href="/api/export/payables" /> : undefined}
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
                    <Link href={`/suppliers/${row.supplierId}`} className="text-sm font-medium text-primary hover:underline">
                      {row.supplier}
                    </Link>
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
