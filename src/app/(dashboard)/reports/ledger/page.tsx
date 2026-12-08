import type { Metadata } from 'next';
import Link from 'next/link';
import { BookOpen } from 'lucide-react';
import { Money } from '@/components/shared/money';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { EmptyState } from '@/components/ui/empty-state';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Pagination } from '@/components/shared/pagination';
import { ReportPageHeader, prepareReport } from '@/components/reports/report-shell';
import { generalLedger } from '@/modules/reports/report-service';
import { prisma } from '@/lib/db/prisma';
import { getInt, getString } from '@/lib/http/params';

export const metadata: Metadata = { title: 'General ledger' };
export const dynamic = 'force-dynamic';

export default async function LedgerPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const range = await prepareReport(params);
  const accountId = getString(params, 'accountId');
  const page = getInt(params, 'page', 1, { min: 1 });

  const accounts = await prisma.account.findMany({
    where: { isGroup: false, isActive: true },
    orderBy: { code: 'asc' },
    select: { id: true, code: true, name: true },
  });

  const ledger = accountId && accounts.some((account) => account.id === accountId)
    ? await generalLedger({ from: range.from, to: range.to, storeId: range.storeId, accountId, page, pageSize: 100 })
    : null;

  return (
    <div className="space-y-4">
      <ReportPageHeader
        title="General ledger"
        description="Every line posted to one account, in date order, with the running balance opened from all prior activity."
        breadcrumbs={[{ label: 'Reports', href: '/reports' }, { label: 'Ledger' }]}
        range={{ from: range.fromValue, to: range.toValue, storeId: range.storeId, stores: range.stores, canAccessAllStores: range.session.canAccessAllStores }}
      />

      <Card>
        <CardHeader>
          <CardTitle>Choose an account</CardTitle>
          <CardDescription>{accounts.length} postable account(s)</CardDescription>
        </CardHeader>
        <CardContent>
          <div className="flex flex-wrap gap-1">
            {accounts.map((account) => (
              <Link
                key={account.id}
                href={`/reports/ledger?accountId=${account.id}&from=${range.fromValue}&to=${range.toValue}${range.storeId ? `&storeId=${range.storeId}` : ''}`}
                className={`rounded border px-2 py-1 text-2xs ${
                  accountId === account.id ? 'border-primary bg-primary/10 font-medium text-primary' : 'hover:bg-muted'
                }`}
              >
                <span className="font-mono">{account.code}</span> {account.name}
              </Link>
            ))}
          </div>
        </CardContent>
      </Card>

      {!ledger ? (
        <Card>
          <EmptyState icon={BookOpen} title="Pick an account" description="The ledger shows one account at a time so the running balance stays meaningful." />
        </Card>
      ) : (
        <Card>
          <CardHeader>
            <CardTitle>
              {ledger.account.code} — {ledger.account.name}
            </CardTitle>
            <CardDescription>
              Opening balance {ledger.openingBalance.toFixed(2)} · {ledger.total} line(s) in range
            </CardDescription>
          </CardHeader>
          <CardContent className="px-0 pb-0">
            {ledger.lines.length === 0 ? (
              <EmptyState icon={BookOpen} title="No movement" description="This account had no postings in the selected range." />
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Date</TableHead>
                    <TableHead>Entry</TableHead>
                    <TableHead>Description</TableHead>
                    <TableHead>Source</TableHead>
                    <TableHead className="text-right">Debit</TableHead>
                    <TableHead className="text-right">Credit</TableHead>
                    <TableHead className="text-right">Running</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {(() => {
                    let running = Number(ledger.openingBalance);
                    const debitNormal = ledger.account.normalBalance === 'DEBIT';
                    return ledger.lines.map((line) => {
                      running += debitNormal
                        ? Number(line.debit) - Number(line.credit)
                        : Number(line.credit) - Number(line.debit);
                      return (
                        <TableRow key={line.id}>
                          <TableCell className="whitespace-nowrap text-xs">{line.journalEntry.entryDate.toISOString().slice(0, 10)}</TableCell>
                          <TableCell>
                            <Link href={`/accounting/journals/${line.journalEntryId}`} className="text-2xs font-medium text-primary hover:underline">
                              {line.journalEntry.entryNumber}
                            </Link>
                          </TableCell>
                          <TableCell className="max-w-[260px] truncate text-xs">{line.journalEntry.description}</TableCell>
                          <TableCell className="text-2xs text-muted-foreground">{line.journalEntry.source.replaceAll('_', ' ').toLowerCase()}</TableCell>
                          <TableCell className="text-right tabular">{Number(line.debit) > 0 ? <Money value={line.debit} /> : '—'}</TableCell>
                          <TableCell className="text-right tabular">{Number(line.credit) > 0 ? <Money value={line.credit} /> : '—'}</TableCell>
                          <TableCell className="text-right text-xs tabular font-medium">{running.toFixed(2)}</TableCell>
                        </TableRow>
                      );
                    });
                  })()}
                </TableBody>
              </Table>
            )}
            {ledger.total > 0 ? (
              <Pagination
                page={page}
                pageCount={Math.max(1, Math.ceil(ledger.total / 100))}
                total={ledger.total}
                pageSize={100}
                basePath="/reports/ledger"
                searchParams={{ accountId, from: range.fromValue, to: range.toValue, storeId: range.storeId ?? undefined }}
              />
            ) : null}
          </CardContent>
        </Card>
      )}
    </div>
  );
}
