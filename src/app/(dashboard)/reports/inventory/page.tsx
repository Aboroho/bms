import type { Metadata } from 'next';
import { Package } from 'lucide-react';
import { Money, Qty } from '@/components/shared/money';
import { Card, CardContent } from '@/components/ui/card';
import { Alert } from '@/components/ui/alert';
import { EmptyState } from '@/components/ui/empty-state';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { ReportPageHeader, prepareReport } from '@/components/reports/report-shell';
import { hasPermission } from '@/lib/auth/context';
import { inventoryValuation } from '@/modules/reports/report-service';

export const metadata: Metadata = { title: 'Inventory valuation' };
export const dynamic = 'force-dynamic';

export default async function InventoryReportPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const range = await prepareReport(params);
  const report = await inventoryValuation({ storeId: range.storeId });

  return (
    <div className="space-y-4">
      <ReportPageHeader
        title="Inventory valuation"
        description="Stock valued at the store's weighted-average cost, cross-checked against the 1200 Inventory ledger account."
        breadcrumbs={[{ label: 'Reports', href: '/reports' }, { label: 'Inventory' }]}
        range={{ from: range.fromValue, to: range.toValue, storeId: range.storeId, stores: range.stores, canAccessAllStores: range.session.canAccessAllStores }}
        exportHref="/api/export/inventory"
        canExport={hasPermission(range.session, 'reports.export')}
      />

      <div className="grid gap-3 sm:grid-cols-4">
        <Card>
          <CardContent className="p-4">
            <p className="text-xs text-muted-foreground">Stock value</p>
            <p className="mt-1 text-lg font-semibold tabular">
              <Money value={report.totalValue} />
            </p>
            <p className="text-2xs text-muted-foreground">{report.totalUnits} SKU/store rows</p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <p className="text-xs text-muted-foreground">Damaged stock</p>
            <p className="mt-1 text-lg font-semibold tabular text-destructive">
              <Money value={report.totalDamagedValue} muted />
            </p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <p className="text-xs text-muted-foreground">Ledger 1200</p>
            <p className="mt-1 text-lg font-semibold tabular">
              <Money value={report.ledgerInventoryValue} />
            </p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <p className="text-xs text-muted-foreground">Difference</p>
            <p className={`mt-1 text-lg font-semibold tabular ${report.reconciles ? 'text-success' : 'text-destructive'}`}>
              {report.reconciles ? 'reconciles' : <Money value={report.difference} />}
            </p>
          </CardContent>
        </Card>
      </div>

      <Alert
        variant={report.reconciles ? 'success' : 'destructive'}
        title={report.reconciles ? 'Stock and ledger agree' : 'Stock does not agree with the ledger'}
      >
        {report.reconciles
          ? 'Weighted-average valuation and the inventory control account match to within one taka.'
          : 'A difference means a movement was posted without its journal, or a journal without its movement. Do not adjust the books until you find which — post a stock count to correct quantity, and investigate the movement log.'}
      </Alert>

      <Card>
        {report.rows.length === 0 ? (
          <EmptyState icon={Package} title="No stock in scope" description="Nothing on hand for this store." />
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>SKU</TableHead>
                <TableHead>Product</TableHead>
                <TableHead>Store</TableHead>
                <TableHead>Category</TableHead>
                <TableHead className="text-right">On hand</TableHead>
                <TableHead className="text-right">Reserved</TableHead>
                <TableHead className="text-right">Damaged</TableHead>
                <TableHead className="text-right">Avg cost</TableHead>
                <TableHead className="text-right">Value</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {report.rows.map((row) => (
                <TableRow key={row.id}>
                  <TableCell className="font-mono text-2xs">{row.sku}</TableCell>
                  <TableCell className="max-w-[220px] truncate text-xs">
                    {row.product}
                    {row.variant ? <span className="text-muted-foreground"> · {row.variant}</span> : null}
                  </TableCell>
                  <TableCell className="text-xs">{row.storeCode}</TableCell>
                  <TableCell className="text-xs text-muted-foreground">{row.category}</TableCell>
                  <TableCell className="text-right tabular">
                    <Qty value={row.onHand} />
                  </TableCell>
                  <TableCell className="text-right text-xs text-muted-foreground tabular">{Number(row.reserved) > 0 ? <Qty value={row.reserved} /> : '—'}</TableCell>
                  <TableCell className="text-right text-xs text-destructive tabular">{Number(row.damaged) > 0 ? <Qty value={row.damaged} /> : '—'}</TableCell>
                  <TableCell className="text-right text-xs">
                    <Money value={row.unitCost} muted />
                  </TableCell>
                  <TableCell className="text-right">
                    <Money value={row.value} />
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
