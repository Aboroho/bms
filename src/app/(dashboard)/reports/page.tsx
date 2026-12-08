import type { Metadata } from 'next';
import Link from 'next/link';
import { FileBarChart, TrendingUp, Scale, Wallet, Package, Receipt, Users } from 'lucide-react';
import { Money } from '@/components/shared/money';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { ReportPageHeader, prepareReport } from '@/components/reports/report-shell';
import {
  salesReport,
  profitAndLoss,
  trialBalance,
  inventoryValuation,
  supplierPayables,
  courierReceivables,
  storeProfitability,
} from '@/modules/reports/report-service';

export const metadata: Metadata = { title: 'Reports' };
export const dynamic = 'force-dynamic';

export default async function ReportsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const range = await prepareReport(params);
  const { from, to, storeId } = range;
  const storeIds = storeId ? [storeId] : undefined;

  const [sales, pl, tb, valuation, payables, receivables, stores_pl] = await Promise.all([
    salesReport({ from, to, storeId, groupBy: 'day' }),
    profitAndLoss({ from, to, storeId }),
    trialBalance({ from, to, storeId }),
    inventoryValuation({ storeId }),
    supplierPayables({ storeIds, includeOpeningBalances: !storeIds }),
    courierReceivables({ from, to, storeId, storeIds }),
    storeProfitability({ from, to, storeId }),
  ]);

  const reportHref = (path: string) => {
    const query = new URLSearchParams({ from: range.fromValue, to: range.toValue });
    if (storeId) query.set('storeId', storeId);
    return `${path}?${query.toString()}`;
  };

  return (
    <div className="space-y-4">
      <ReportPageHeader
        title="Reports"
        description="Management information derived from posted journal entries and operational records."
        breadcrumbs={[{ label: 'Dashboard', href: '/dashboard' }, { label: 'Reports' }]}
        range={{ from: range.fromValue, to: range.toValue, storeId, stores: range.stores, canAccessAllStores: range.session.canAccessAllStores }}
      />

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Card>
          <CardContent className="p-4">
            <p className="text-xs text-muted-foreground">Revenue (recognised)</p>
            <p className="mt-1 text-lg font-semibold tabular">
              <Money value={pl.netRevenue} />
            </p>
            <p className="text-2xs text-muted-foreground">{sales ? `${sales.orderCount} delivered order(s)` : 'summary'}</p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <p className="text-xs text-muted-foreground">Gross profit</p>
            <p className="mt-1 text-lg font-semibold tabular">
              <Money value={pl.grossProfit} />
            </p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <p className="text-xs text-muted-foreground">Net profit</p>
            <p className={`mt-1 text-lg font-semibold tabular ${Number(pl.netProfit) >= 0 ? 'text-success' : 'text-destructive'}`}>
              <Money value={pl.netProfit} />
            </p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <p className="text-xs text-muted-foreground">Trial balance</p>
            <p className={`mt-1 text-lg font-semibold ${tb.balanced ? 'text-success' : 'text-destructive'}`}>
              {tb.balanced ? 'Balanced' : 'OUT OF BALANCE'}
            </p>
            <p className="text-2xs text-muted-foreground tabular">
              {tb.totalDebit.toFixed(0)} / {tb.totalCredit.toFixed(0)}
            </p>
          </CardContent>
        </Card>
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-1.5">
              <TrendingUp className="size-4" /> Sales & profitability
            </CardTitle>
            <CardDescription>Revenue, COGS and gross profit by day</CardDescription>
          </CardHeader>
          <CardContent>
            {sales ? (
              <div className="space-y-1 text-xs">
                <Row label="Orders" value={String(sales.totals.orders)} />
                <Row label="Revenue" value={<Money value={sales.totals.revenue} />} />
                <Row label="COGS" value={<Money value={sales.totals.cogs} muted />} />
                <Row label="Delivery charged" value={<Money value={sales.totals.delivery} />} />
                <Row label="Refunds" value={<Money value={sales.totals.refunds} muted />} />
                <Row label="Gross profit" value={<Money value={sales.totals.grossProfit} />} strong />
              </div>
            ) : null}
            <Button link={reportHref("/reports/sales")} label="Open sales report" />
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-1.5">
              <Scale className="size-4" /> Balance sheet & P&L
            </CardTitle>
            <CardDescription>Financial statements from journal lines</CardDescription>
          </CardHeader>
          <CardContent>
            <div className="space-y-1 text-xs">
              <Row label="Net revenue" value={<Money value={pl.netRevenue} />} />
              <Row label="Total expenses" value={<Money value={pl.totalExpenses} muted />} />
              <Row label="Net profit" value={<Money value={pl.netProfit} />} strong />
              <Row label="Trial balance" value={tb.balanced ? 'balanced' : 'error'} />
            </div>
            <div className="mt-2 flex flex-wrap gap-1">
              <Button link={reportHref("/reports/financials")} label="Statements" />
              <Button link={reportHref("/reports/ledger")} label="Ledger" />
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-1.5">
              <Package className="size-4" /> Inventory
            </CardTitle>
            <CardDescription>Stock at weighted-average cost</CardDescription>
          </CardHeader>
          <CardContent>
            <div className="space-y-1 text-xs">
              <Row label="Inventory value" value={<Money value={valuation.totalValue} />} strong />
              <Row label="Damaged value" value={<Money value={valuation.totalDamagedValue} muted />} />
              <Row label="Ledger inventory" value={<Money value={valuation.ledgerInventoryValue} muted />} />
              <Row
                label="Difference"
                value={valuation.reconciles ? 'reconciles' : <Money value={valuation.difference} />}
                strong={!valuation.reconciles}
              />
            </div>
            <Button link={reportHref("/reports/inventory")} label="Valuation detail" />
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-1.5">
              <Receipt className="size-4" /> Payables
            </CardTitle>
            <CardDescription>What we owe suppliers</CardDescription>
          </CardHeader>
          <CardContent>
            <div className="space-y-1 text-xs">
              <Row label="Suppliers owing" value={String(payables.rows.length)} />
              <Row label="Outstanding" value={<Money value={payables.total} />} strong />
            </div>
            <Button link={reportHref("/reports/payables")} label="Payables detail" />
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-1.5">
              <Wallet className="size-4" /> COD with courier
            </CardTitle>
            <CardDescription>Collected but not settled</CardDescription>
          </CardHeader>
          <CardContent>
            <div className="space-y-1 text-xs">
              <Row label="Orders awaiting settlement" value={String(receivables.rows.length)} />
              <Row label="Gross COD" value={<Money value={receivables.grossTotal} />} />
              <Row label="Expected net" value={<Money value={receivables.expectedNet} />} strong />
            </div>
            <Button link={reportHref("/reports/cod")} label="COD ageing" />
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-1.5">
              <Users className="size-4" /> Store profitability
            </CardTitle>
            <CardDescription>Net profit per store</CardDescription>
          </CardHeader>
          <CardContent>
            <div className="space-y-1 text-xs">
              {stores_pl.rows.length === 0 ? <p className="text-muted-foreground">No stores.</p> : null}
              {stores_pl.rows.slice(0, 4).map((row) => (
                <Row key={row.storeId} label={row.store} value={<Money value={row.netProfit} />} />
              ))}
            </div>
            <Button link={reportHref('/reports/profitability')} label="Open store detail" />
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Operational reports</CardTitle>
            <CardDescription>Purchases, courier activity, payouts, expenses and order lifecycle.</CardDescription>
          </CardHeader>
          <CardContent className="flex flex-wrap gap-x-3 gap-y-1">
            <Button link={reportHref('/reports/purchases')} label="Purchases" />
            <Button link={reportHref('/reports/courier')} label="Courier" />
            <Button link={reportHref('/reports/payments')} label="Courier payments" />
            <Button link={reportHref('/reports/expenses')} label="Expenses" />
            <Button link={reportHref('/reports/orders')} label="Orders" />
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardContent className="flex flex-wrap items-center gap-2 p-3 text-xs text-muted-foreground">
          <FileBarChart className="size-4" />
          Every figure on this page is computed from posted journal lines or reconciled operational records — nothing is typed in by hand.
        </CardContent>
      </Card>
    </div>
  );
}

function Row({ label, value, strong }: { label: string; value: React.ReactNode; strong?: boolean }) {
  return (
    <div className="flex items-center justify-between gap-2">
      <span className="text-muted-foreground">{label}</span>
      <span className={`tabular ${strong ? 'font-semibold' : ''}`}>{value}</span>
    </div>
  );
}

function Button({ link, label }: { link: string; label: string }) {
  return (
    <Link href={link} className="mt-2 inline-flex text-2xs font-medium text-primary hover:underline">
      {label} →
    </Link>
  );
}
