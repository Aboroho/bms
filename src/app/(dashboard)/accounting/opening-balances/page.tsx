import type { Metadata } from 'next';
import Link from 'next/link';
import { AlertTriangle, BookOpen, Scale } from 'lucide-react';
import { PageHeader } from '@/components/shared/page-header';
import { Money } from '@/components/shared/money';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { StatusBadge } from '@/components/ui/badge';
import { OpeningBalancesForm } from './opening-balances-form';
import { requirePermission, hasPermission } from '@/lib/auth/context';
import { prisma } from '@/lib/db/prisma';
import { formatDate } from '@/lib/formatting/date';
import { ACC } from '@/modules/accounting/chart-of-accounts';

export const metadata: Metadata = { title: 'Opening balances' };
export const dynamic = 'force-dynamic';

const BALANCE_SHEET_TYPES = ['ASSET', 'CONTRA_ASSET', 'LIABILITY', 'EQUITY'] as const;

export default async function OpeningBalancesPage() {
  const session = await requirePermission('accounting.view');
  const canPost = hasPermission(session, 'accounting.post');

  const [accounts, posted, earlierActivity, storeRows] = await Promise.all([
    prisma.account.findMany({
      where: { type: { in: [...BALANCE_SHEET_TYPES] }, isGroup: false, isActive: true },
      orderBy: { code: 'asc' },
      select: { code: true, name: true, type: true, normalBalance: true },
    }),
    prisma.journalEntry.findMany({
      where: { source: 'OPENING_BALANCE' },
      orderBy: { entryDate: 'desc' },
      select: {
        id: true,
        entryNumber: true,
        entryDate: true,
        description: true,
        totalDebit: true,
        totalCredit: true,
        status: true,
        reversedBy: { select: { entryNumber: true } },
        postedBy: { select: { name: true } },
      },
    }),
    prisma.journalEntry.findFirst({
      where: { source: { not: 'OPENING_BALANCE' } },
      orderBy: { entryDate: 'asc' },
      select: { entryNumber: true, entryDate: true },
    }),
    prisma.store.findMany({ where: { isActive: true }, orderBy: { name: 'asc' }, select: { id: true, name: true, code: true } }),
  ]);

  const openingAccount = accounts.find((account) => account.code === ACC.OPENING_BALANCE_EQUITY);
  const blocking = earlierActivity !== null && posted.length === 0;

  return (
    <div className="space-y-4">
      <PageHeader
        title="Opening balances"
        description="Enter what the business already owns and owes on day one. The set is posted as one balanced journal against Opening Balance Equity."
        breadcrumbs={[{ label: 'Accounting', href: '/accounting' }, { label: 'Opening balances' }]}
        actions={
          <Button asChild variant="outline" size="sm">
            <Link href="/accounting/journals">
              <BookOpen className="size-4" /> Journals
            </Link>
          </Button>
        }
      />

      <Alert variant="info" title="Why this exists">
        A shop that has been trading before it had this system still has stock, cash, dues and an owner stake. Recording them here puts
        those figures in the ledger exactly once, dated before any trading activity — so every report that follows is complete rather than
        starting from zero. {openingAccount ? `The balancing side is ${ACC.OPENING_BALANCE_EQUITY} ${openingAccount.name}.` : 'Install the standard chart of accounts first — the balancing account is part of it.'}
      </Alert>

      {blocking ? (
        <Alert variant="warning" title="The books already contain activity">
          Journal {earlierActivity?.entryNumber} is dated {earlierActivity ? formatDate(earlierActivity.entryDate) : ''}, before any opening
          balance has been posted. An opening dated after that would double-count it. Post a manual adjusting journal instead, or restore a
          database backup taken before trading began.
        </Alert>
      ) : null}

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Scale className="size-4" /> Post opening balances
          </CardTitle>
          <CardDescription>
            Assets and liabilities only. Whatever the entered set does not balance is posted to Opening Balance Equity — that figure is shown
            before you commit, and it is what the owner is owed (or owes) on day one.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <OpeningBalancesForm
            canPost={canPost}
            accounts={accounts.map((account) => ({
              code: account.code,
              name: account.name,
              type: account.type,
              normalBalance: account.normalBalance,
            }))}
            stores={storeRows.map((store) => ({ id: store.id, name: store.name, code: store.code }))}
          />
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Posted openings</CardTitle>
          <CardDescription>{posted.length} opening journal(s) in the ledger</CardDescription>
        </CardHeader>
        <CardContent className="px-0 pb-0">
          {posted.length === 0 ? (
            <p className="px-4 pb-4 text-xs text-muted-foreground">
              Nothing posted yet. If this is a brand-new business with no prior stock, cash or dues, there is nothing to record — start
              trading and the ledger builds itself from real documents.
            </p>
          ) : (
            <div className="divide-y">
              {posted.map((entry) => (
                <div key={entry.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
                  <div className="min-w-0">
                    <p className="flex items-center gap-2 text-sm font-medium">
                      {entry.entryNumber}
                      <StatusBadge status={entry.status} />
                      {entry.reversedBy ? (
                        <span className="inline-flex items-center gap-1 text-xs text-destructive">
                          <AlertTriangle className="size-3" /> reversed by {entry.reversedBy.entryNumber}
                        </span>
                      ) : null}
                    </p>
                    <p className="truncate text-xs text-muted-foreground">{entry.description}</p>
                  </div>
                  <div className="text-right text-xs text-muted-foreground">
                    <p>Dated {formatDate(entry.entryDate)}</p>
                    <p>
                      Dr <Money value={entry.totalDebit} /> / Cr <Money value={entry.totalCredit} />
                    </p>
                    {entry.postedBy ? <p>by {entry.postedBy.name}</p> : null}
                  </div>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
