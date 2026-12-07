import type { Metadata } from 'next';
import Link from 'next/link';
import { BookOpen } from 'lucide-react';
import { PageHeader } from '@/components/shared/page-header';
import { Pagination } from '@/components/shared/pagination';
import { Money } from '@/components/shared/money';
import { StatusBadge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { EmptyState } from '@/components/ui/empty-state';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { requirePermission, hasPermission } from '@/lib/auth/context';
import { prisma } from '@/lib/db/prisma';
import { DEFAULT_PAGE_SIZE, getEnum, getInt, pageToSkip } from '@/lib/http/params';
import { formatDate } from '@/lib/formatting/date';
import { verifyLedgerIntegrity } from '@/modules/accounting/journal-service';

export const metadata: Metadata = { title: 'Journals' };
export const dynamic = 'force-dynamic';

const SOURCES = ['ORDER_DELIVERY', 'ORDER_RECEIPT', 'SALES_RETURN', 'REFUND', 'PURCHASE_RECEIPT', 'SUPPLIER_PAYMENT', 'EXPENSE', 'COURIER_SETTLEMENT', 'STOCK_ADJUSTMENT', 'TRANSFER_LOSS', 'PRODUCTION', 'OWNER_MOVEMENT', 'PAYROLL', 'MANUAL'] as const;

export default async function JournalsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const session = await requirePermission('accounting.view');
  const params = await searchParams;
  const page = getInt(params, 'page', 1, { min: 1 });
  const source = getEnum(params, 'source', SOURCES);
  const status = getEnum(params, 'status', ['POSTED', 'REVERSED'] as const);

  const where = {
    ...(source ? { source: source as never } : {}),
    ...(status ? { status: status as never } : {}),
  };

  const [total, entries, integrity] = await Promise.all([
    prisma.journalEntry.count({ where }),
    prisma.journalEntry.findMany({
      where,
      orderBy: [{ entryDate: 'desc' }, { postedAt: 'desc' }],
      skip: pageToSkip(page, DEFAULT_PAGE_SIZE),
      take: DEFAULT_PAGE_SIZE,
      include: {
        postedBy: { select: { name: true } },
        store: { select: { code: true } },
        _count: { select: { lines: true } },
      },
    }),
    verifyLedgerIntegrity(),
  ]);

  return (
    <div className="space-y-4">
      <PageHeader
        title="Journal entries"
        description="Immutable double-entry postings. A mistake is corrected by reversing and re-posting, never by editing."
        breadcrumbs={[{ label: 'Accounting', href: '/accounting' }, { label: 'Journals' }]}
        actions={
          <Button asChild size="sm">
            <Link href="/accounting/journals/new">
              <BookOpen className="size-4" /> Manual journal
            </Link>
          </Button>
        }
      />

      <Card>
        <div className="flex flex-wrap items-center gap-2 border-b p-3 text-xs">
          <span className={integrity.ok ? 'text-success' : 'text-destructive'}>
            {integrity.ok ? '✓ ledger balanced' : `✗ ${integrity.unbalanced.length} unbalanced`}
          </span>
          <span className="text-muted-foreground">
            debits {integrity.ledgerDebit} · credits {integrity.ledgerCredit}
          </span>
          <span className="ml-auto text-muted-foreground">{total.toLocaleString()} entries</span>
        </div>

        {entries.length === 0 ? (
          <EmptyState icon={BookOpen} title="No journals" description="Postings appear here automatically as operations complete." />
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Entry</TableHead>
                <TableHead>Date</TableHead>
                <TableHead>Description</TableHead>
                <TableHead>Source</TableHead>
                <TableHead>Store</TableHead>
                <TableHead className="text-right">Lines</TableHead>
                <TableHead className="text-right">Amount</TableHead>
                <TableHead>Status</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {entries.map((entry) => (
                <TableRow key={entry.id}>
                  <TableCell>
                    <Link href={`/accounting/journals/${entry.id}`} className="font-medium text-primary hover:underline">
                      {entry.entryNumber}
                    </Link>
                    <span className="block text-2xs text-muted-foreground">{entry.postedBy?.name ?? 'system'}</span>
                  </TableCell>
                  <TableCell className="whitespace-nowrap text-xs">{formatDate(entry.entryDate)}</TableCell>
                  <TableCell className="max-w-[320px] truncate text-xs">{entry.description}</TableCell>
                  <TableCell className="text-2xs text-muted-foreground">{entry.source.replaceAll('_', ' ').toLowerCase()}</TableCell>
                  <TableCell className="text-xs">{entry.store?.code ?? '—'}</TableCell>
                  <TableCell className="text-right text-xs tabular">{entry._count.lines}</TableCell>
                  <TableCell className="text-right">
                    <Money value={entry.totalDebit} />
                  </TableCell>
                  <TableCell>
                    <StatusBadge status={entry.status} />
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}

        {entries.length > 0 ? (
          <Pagination
            page={page}
            pageCount={Math.max(1, Math.ceil(total / DEFAULT_PAGE_SIZE))}
            total={total}
            pageSize={DEFAULT_PAGE_SIZE}
            basePath="/accounting/journals"
            searchParams={{ source, status }}
          />
        ) : null}
      </Card>
      {hasPermission(session, 'accounting.post') ? null : (
        <p className="text-2xs text-muted-foreground">Your role can view journals but not post manual entries.</p>
      )}
    </div>
  );
}
