import type { Metadata } from 'next';
import Link from 'next/link';
import { BookOpen, CalendarClock, Layers, ShieldCheck } from 'lucide-react';
import { PageHeader } from '@/components/shared/page-header';
import { Money } from '@/components/shared/money';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { StatusBadge } from '@/components/ui/badge';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { requirePermission } from '@/lib/auth/context';
import { prisma } from '@/lib/db/prisma';
import { journalTotals, verifyLedgerIntegrity, accountActivity } from '@/modules/accounting/journal-service';
import { startOfDay, endOfDay, formatStamp } from '@/lib/formatting/date';

export const metadata: Metadata = { title: 'Accounting' };
export const dynamic = 'force-dynamic';

export default async function AccountingPage() {
  await requirePermission('accounting.view');

  const now = new Date();
  const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);
  const [accounts, jeCount, monthTotals, integrity, activity, periods, latest] = await Promise.all([
    prisma.account.count(),
    prisma.journalEntry.count(),
    journalTotals(startOfDay(monthStart), endOfDay(now)),
    verifyLedgerIntegrity(),
    accountActivity({ from: monthStart, to: now, accountTypes: ['INCOME', 'CONTRA_INCOME', 'EXPENSE'] }),
    prisma.accountingPeriod.findMany({ orderBy: { startDate: 'desc' }, take: 4 }),
    prisma.journalEntry.findMany({ orderBy: { postedAt: 'desc' }, take: 8, include: { postedBy: { select: { name: true } } } }),
  ]);

  const income = activity.filter((row) => row.type === 'INCOME').reduce((acc, row) => acc + Number(row.balance), 0);
  const expense = activity.filter((row) => row.type === 'EXPENSE').reduce((acc, row) => acc + Number(row.balance), 0);

  return (
    <div className="space-y-4">
      <PageHeader
        title="Accounting"
        description="Double-entry ledger fed by operations. Reports read journal lines — never ad-hoc order sums."
        breadcrumbs={[{ label: 'Dashboard', href: '/dashboard' }, { label: 'Accounting' }]}
        actions={
          <>
            <Button asChild variant="outline" size="sm">
              <Link href="/accounting/accounts">
                <Layers className="size-4" /> Chart of accounts
              </Link>
            </Button>
            <Button asChild size="sm">
              <Link href="/accounting/journals/new">
                <BookOpen className="size-4" /> Manual journal
              </Link>
            </Button>
          </>
        }
      />

      <Alert
        variant={integrity.ok ? 'success' : 'destructive'}
        title={integrity.ok ? 'Ledger integrity verified' : 'Ledger integrity problem'}
      >
        {integrity.ok
          ? `All ${jeCount} journal(s) balance — debits ${integrity.ledgerDebit} = credits ${integrity.ledgerCredit}.`
          : `${integrity.unbalanced.length} journal(s) are out of balance. Investigate before closing a period.`}
      </Alert>

      <div className="grid gap-3 sm:grid-cols-4">
        <Card>
          <CardContent className="p-4">
            <p className="text-xs text-muted-foreground">This month — income</p>
            <p className="mt-1 text-lg font-semibold tabular text-success">
              <Money value={income} />
            </p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <p className="text-xs text-muted-foreground">This month — expenses</p>
            <p className="mt-1 text-lg font-semibold tabular text-destructive">
              <Money value={expense} muted />
            </p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <p className="text-xs text-muted-foreground">Month gross profit</p>
            <p className="mt-1 text-lg font-semibold tabular">
              <Money value={income - expense} />
            </p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <p className="text-xs text-muted-foreground">Accounts / journals</p>
            <p className="mt-1 text-lg font-semibold tabular">
              {accounts} / {jeCount}
            </p>
            <p className="text-2xs text-muted-foreground">
              debits {monthTotals.debit.toFixed(0)} · credits {monthTotals.credit.toFixed(0)}
            </p>
          </CardContent>
        </Card>
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader className="flex-row items-center justify-between space-y-0">
            <div>
              <CardTitle>Recent postings</CardTitle>
              <CardDescription>Automatic postings are immutable; corrections are reversals.</CardDescription>
            </div>
            <Button asChild variant="ghost" size="sm">
              <Link href="/accounting/journals">All journals</Link>
            </Button>
          </CardHeader>
          <CardContent className="space-y-2">
            {latest.length === 0 ? (
              <p className="text-xs text-muted-foreground">Nothing posted yet — deliver an order or receive a purchase to populate the ledger.</p>
            ) : (
              latest.map((entry) => (
                <Link
                  key={entry.id}
                  href={`/accounting/journals/${entry.id}`}
                  className="flex items-center justify-between gap-2 rounded border px-2.5 py-1.5 text-xs hover:bg-accent"
                >
                  <div className="min-w-0">
                    <p className="truncate font-medium">{entry.description}</p>
                    <p className="text-2xs text-muted-foreground">
                      {entry.entryNumber} · {formatStamp(entry.entryDate)} · {entry.source.replaceAll('_', ' ').toLowerCase()}
                    </p>
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    <span className="tabular">
                      <Money value={entry.totalDebit} muted />
                    </span>
                    <StatusBadge status={entry.status} />
                  </div>
                </Link>
              ))
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-1.5">
              <CalendarClock className="size-4" /> Periods
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-2">
            {periods.length === 0 ? (
              <p className="text-xs text-muted-foreground">No periods defined — journals post unrestricted.</p>
            ) : (
              periods.map((period) => (
                <div key={period.id} className="flex items-center justify-between text-xs">
                  <div>
                    <p className="font-medium">{period.name}</p>
                    <p className="text-2xs text-muted-foreground">
                      {formatStamp(period.startDate)} – {formatStamp(period.endDate)}
                    </p>
                  </div>
                  <StatusBadge status={period.status} />
                </div>
              ))
            )}
            <Button asChild variant="outline" size="sm" className="w-full">
              <Link href="/accounting/periods">
                <ShieldCheck className="size-4" /> Manage periods
              </Link>
            </Button>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
