import type { Metadata } from 'next';
import { Money } from '@/components/shared/money';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Alert } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { ReportPageHeader, prepareReport } from '@/components/reports/report-shell';
import { hasPermission } from '@/lib/auth/context';
import { profitAndLoss, balanceSheet, trialBalance } from '@/modules/reports/report-service';

export const metadata: Metadata = { title: 'Financial statements' };
export const dynamic = 'force-dynamic';

export default async function FinancialsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const range = await prepareReport(params);
  const [pl, bs, tb] = await Promise.all([
    profitAndLoss({ from: range.from, to: range.to, storeId: range.storeId }),
    balanceSheet({ from: range.from, to: range.to, storeId: range.storeId }),
    trialBalance({ from: range.from, to: range.to, storeId: range.storeId }),
  ]);

  return (
    <div className="space-y-4">
      <ReportPageHeader
        title="Profit & loss and balance sheet"
        description="Both statements are computed from the same posted journal lines — they cannot disagree with the ledger."
        breadcrumbs={[{ label: 'Reports', href: '/reports' }, { label: 'Financials' }]}
        range={{ from: range.fromValue, to: range.toValue, storeId: range.storeId, stores: range.stores, canAccessAllStores: range.session.canAccessAllStores }}
        exportHref="/api/export/financials"
        canExport={hasPermission(range.session, 'reports.export')}
      />

      <div className="grid gap-3 sm:grid-cols-4">
        <Stat label="Net revenue" value={<Money value={pl.netRevenue} />} />
        <Stat label="Gross profit" value={<Money value={pl.grossProfit} />} />
        <Stat label="Net profit" value={<Money value={pl.netProfit} />} tone={Number(pl.netProfit) >= 0 ? 'success' : 'destructive'} />
        <Stat label="Trial balance" value={tb.balanced ? 'Balanced' : 'Error'} tone={tb.balanced ? 'success' : 'destructive'} />
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Profit &amp; loss</CardTitle>
            <CardDescription>Income less contra-income less expenses</CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            <Section title="Revenue">
              {pl.income.filter((row) => !row.isGroup).map((row) => (
                <Line key={row.id} label={`${row.code} — ${row.name}`} value={row.balance} />
              ))}
              {pl.income.length === 0 ? <Empty text="No income posted in this range." /> : null}
              <Line label="Total income" value={pl.totalIncome} strong />
              {pl.contraIncome.length > 0 ? <Line label="Returns / discounts" value={pl.totalContra.negated()} strong /> : null}
              <Line label="Net revenue" value={pl.netRevenue} strong />
            </Section>
            <Section title="Expenses">
              {pl.expenses.filter((row) => !row.isGroup).map((row) => (
                <Line key={row.id} label={`${row.code} — ${row.name}`} value={row.balance} />
              ))}
              {pl.expenses.length === 0 ? <Empty text="No expenses posted in this range." /> : null}
              <Line label="Total expenses" value={pl.totalExpenses} strong />
            </Section>
            <div className="flex items-center justify-between border-t pt-2 text-sm font-semibold">
              <span>Net profit</span>
              <span className={`tabular ${Number(pl.netProfit) >= 0 ? 'text-success' : 'text-destructive'}`}>
                <Money value={pl.netProfit} />
              </span>
            </div>
          </CardContent>
        </Card>

        <div className="space-y-4">
          <Card>
            <CardHeader>
              <CardTitle>Balance sheet</CardTitle>
              <CardDescription>As at {range.toValue}</CardDescription>
            </CardHeader>
            <CardContent className="space-y-3">
              <Section title="Assets">
                {bs.assets.map((row) => (
                  <Line key={row.id} label={`${row.code} — ${row.name}`} value={row.closingBalance} />
                ))}
                <Line label="Total assets" value={bs.totalAssets} strong />
              </Section>
              <Section title="Liabilities">
                {bs.liabilities.map((row) => (
                  <Line key={row.id} label={`${row.code} — ${row.name}`} value={row.closingBalance} muted />
                ))}
                <Line label="Total liabilities" value={bs.totalLiabilities} strong />
              </Section>
              <Section title="Equity">
                {bs.equity.map((row) => (
                  <Line key={row.id} label={`${row.code} — ${row.name}`} value={row.closingBalance} />
                ))}
                <Line label="Retained earnings (P&L)" value={bs.retainedEarnings} />
                <Line label="Total equity" value={bs.totalEquity} strong />
              </Section>
            </CardContent>
          </Card>

          <Alert variant={bs.balanced ? 'success' : 'destructive'} title={bs.balanced ? 'Balance sheet balances' : 'Balance sheet does not balance'}>
            {bs.balanced
              ? 'Assets = liabilities + equity, derived from the ledger rather than forced to fit.'
              : 'Assets differ from liabilities + equity. Check for unbalanced journals or postings outside the reporting period.'}
          </Alert>
        </div>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Trial balance</CardTitle>
          <CardDescription>Every account with movement in the period</CardDescription>
        </CardHeader>
        <CardContent className="space-y-1">
          {tb.rows.length === 0 ? (
            <Empty text="No postings in this range." />
          ) : (
            <>
              {tb.rows.map((row) => (
                <div key={row.id} className="flex items-center justify-between text-xs">
                  <span>
                    <span className="font-mono text-2xs text-muted-foreground">{row.code}</span> {row.name}
                    <Badge variant="muted" className="ml-1.5">
                      {row.type.replaceAll('_', ' ').toLowerCase()}
                    </Badge>
                  </span>
                  <span className="flex gap-4 tabular">
                    <span className="w-24 text-right">
                      {Number(row.debit) > 0 ? <Money value={row.debit} muted /> : '—'}
                    </span>
                    <span className="w-24 text-right">
                      {Number(row.credit) > 0 ? <Money value={row.credit} muted /> : '—'}
                    </span>
                  </span>
                </div>
              ))}
              <div className="flex items-center justify-between border-t pt-2 text-xs font-semibold">
                <span>Totals</span>
                <span className="flex gap-4 tabular">
                  <span className="w-24 text-right">
                    <Money value={tb.totalDebit} />
                  </span>
                  <span className="w-24 text-right">
                    <Money value={tb.totalCredit} />
                  </span>
                </span>
              </div>
            </>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

function Stat({ label, value, tone }: { label: string; value: React.ReactNode; tone?: 'success' | 'destructive' }) {
  return (
    <Card>
      <CardContent className="p-4">
        <p className="text-xs text-muted-foreground">{label}</p>
        <p className={`mt-1 text-lg font-semibold tabular ${tone === 'success' ? 'text-success' : tone === 'destructive' ? 'text-destructive' : ''}`}>
          {value}
        </p>
      </CardContent>
    </Card>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="space-y-1">
      <p className="text-2xs font-semibold uppercase tracking-wide text-muted-foreground">{title}</p>
      {children}
    </div>
  );
}

function Line({ label, value, strong, muted }: { label: string; value: unknown; strong?: boolean; muted?: boolean }) {
  return (
    <div className={`flex items-center justify-between text-xs ${strong ? 'font-semibold' : ''}`}>
      <span className={muted ? 'text-muted-foreground' : ''}>{label}</span>
      <span className="tabular">
        <Money value={value as never} muted={muted} />
      </span>
    </div>
  );
}

function Empty({ text }: { text: string }) {
  return <p className="text-2xs text-muted-foreground">{text}</p>;
}
