import type { Metadata } from 'next';
import { ChartNoAxesCombined } from 'lucide-react';
import { ReportPageHeader, prepareReport } from '@/components/reports/report-shell';
import { Money } from '@/components/shared/money';
import { storeProfitability } from '@/modules/reports/report-service';
import { Card } from '@/components/ui/card';
import { EmptyState } from '@/components/ui/empty-state';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';

export const metadata: Metadata = { title: 'Store profitability' };
export const dynamic = 'force-dynamic';

export default async function StoreProfitabilityPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const params = await searchParams;
  const range = await prepareReport(params);
  const report = await storeProfitability({ from: range.from, to: range.to, storeId: range.storeId });

  return (
    <div className="space-y-4">
      <ReportPageHeader
        title="Store-wise profitability"
        description="Revenue, cost of goods and expenses from posted accounting entries, allocated by journal-line store."
        breadcrumbs={[{ label: 'Reports', href: '/reports' }, { label: 'Profitability' }]}
        range={{ from: range.fromValue, to: range.toValue, storeId: range.storeId, stores: range.stores, canAccessAllStores: range.session.canAccessAllStores }}
      />

      <Card>
        {report.rows.length === 0 ? (
          <EmptyState icon={ChartNoAxesCombined} title="No active stores in scope" description="Adjust the store filter or check store access." />
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Store</TableHead>
                <TableHead className="text-right">Revenue</TableHead>
                <TableHead className="text-right">COGS</TableHead>
                <TableHead className="text-right">Expenses</TableHead>
                <TableHead className="text-right">Net profit</TableHead>
                <TableHead className="text-right">Net margin</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {report.rows.map((row) => (
                <TableRow key={row.storeId}>
                  <TableCell className="font-medium">{row.store}</TableCell>
                  <TableCell className="text-right"><Money value={row.revenue} /></TableCell>
                  <TableCell className="text-right text-xs"><Money value={row.cogs} muted /></TableCell>
                  <TableCell className="text-right text-xs"><Money value={row.expenses} muted /></TableCell>
                  <TableCell className={`text-right font-medium ${Number(row.netProfit) >= 0 ? 'text-success' : 'text-destructive'}`}><Money value={row.netProfit} /></TableCell>
                  <TableCell className="text-right text-xs tabular">{Number(row.margin).toFixed(1)}%</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </Card>
    </div>
  );
}
