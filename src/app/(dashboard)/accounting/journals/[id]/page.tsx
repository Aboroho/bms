import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ArrowLeft, CornerDownLeft } from 'lucide-react';
import { PageHeader } from '@/components/shared/page-header';
import { Money } from '@/components/shared/money';
import { StatusBadge, Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { ReverseJournalButton } from './reverse-journal-button';
import { requirePermission, hasPermission } from '@/lib/auth/context';
import { prisma } from '@/lib/db/prisma';
import { formatStamp } from '@/lib/formatting/date';

export const metadata: Metadata = { title: 'Journal entry' };
export const dynamic = 'force-dynamic';

export default async function JournalDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const session = await requirePermission('accounting.view');
  const { id } = await params;

  const entry = await prisma.journalEntry.findUnique({
    where: { id },
    include: {
      lines: { include: { account: { select: { code: true, name: true, type: true } } }, orderBy: { debit: 'desc' } },
      period: { select: { name: true, status: true } },
      store: { select: { code: true, name: true } },
      postedBy: { select: { name: true, email: true } },
      reversedBy: { select: { id: true, entryNumber: true } },
      reversalOf: { select: { id: true, entryNumber: true } },
      order: { select: { id: true, orderNumber: true } },
      purchase: { select: { id: true, reference: true } },
      returnRecord: { select: { id: true, reference: true } },
      refund: { select: { id: true, reference: true } },
      expense: { select: { id: true, reference: true } },
      courierPayment: { select: { id: true, providerPaymentId: true } },
    },
  });

  if (!entry) notFound();

  const linked = [
    entry.order ? { label: entry.order.orderNumber, href: `/orders/${entry.order.id}` } : null,
    entry.purchase ? { label: entry.purchase.reference, href: `/purchases/${entry.purchase.id}` } : null,
    entry.returnRecord ? { label: entry.returnRecord.reference, href: `/returns/${entry.returnRecord.id}` } : null,
    entry.courierPayment ? { label: `COD ${entry.courierPayment.providerPaymentId}`, href: `/settlements/${entry.courierPayment.id}` } : null,
    entry.expense ? { label: entry.expense.reference, href: '/expenses' } : null,
  ].filter((value): value is { label: string; href: string } => !!value);

  return (
    <div className="space-y-4">
      <PageHeader
        title={entry.entryNumber}
        description={entry.description}
        breadcrumbs={[{ label: 'Accounting', href: '/accounting' }, { label: 'Journals', href: '/accounting/journals' }, { label: entry.entryNumber }]}
        actions={
          <>
            <StatusBadge status={entry.status} />
            {entry.status === 'POSTED' && !entry.reversalOfId && hasPermission(session, 'accounting.reverse') ? (
              <ReverseJournalButton journalEntryId={entry.id} entryNumber={entry.entryNumber} />
            ) : null}
            <Button asChild variant="ghost" size="sm">
              <Link href="/accounting/journals">
                <ArrowLeft className="size-4" /> Back
              </Link>
            </Button>
          </>
        }
      />

      <div className="grid gap-3 sm:grid-cols-4">
        <Card>
          <CardContent className="p-4">
            <p className="text-xs text-muted-foreground">Entry date</p>
            <p className="mt-1 text-sm font-medium">{formatStamp(entry.entryDate)}</p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <p className="text-xs text-muted-foreground">Source</p>
            <p className="mt-1 text-sm font-medium">{entry.source.replaceAll('_', ' ').toLowerCase()}</p>
            {entry.sourceId ? <p className="truncate text-2xs text-muted-foreground">{entry.sourceId}</p> : null}
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <p className="text-xs text-muted-foreground">Period</p>
            <p className="mt-1 text-sm font-medium">{entry.period?.name ?? 'unassigned'}</p>
            {entry.period ? <StatusBadge status={entry.period.status} /> : null}
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <p className="text-xs text-muted-foreground">Posted by</p>
            <p className="mt-1 text-sm font-medium">{entry.postedBy?.name ?? 'system'}</p>
            <p className="text-2xs text-muted-foreground">{formatStamp(entry.postedAt)}</p>
          </CardContent>
        </Card>
      </div>

      {entry.reversedBy ? (
        <div className="rounded-md border border-warning/40 bg-warning/5 p-3 text-xs">
          This entry was reversed by{' '}
          <Link href={`/accounting/journals/${entry.reversedBy.id}`} className="font-medium text-primary hover:underline">
            {entry.reversedBy.entryNumber}
          </Link>
          . The original stays in the ledger; the reversal cancels it.
        </div>
      ) : null}
      {entry.reversalOf ? (
        <div className="flex items-center gap-1.5 rounded-md border p-3 text-xs">
          <CornerDownLeft className="size-3.5 text-muted-foreground" />
          This is a reversal of{' '}
          <Link href={`/accounting/journals/${entry.reversalOf.id}`} className="font-medium text-primary hover:underline">
            {entry.reversalOf.entryNumber}
          </Link>
        </div>
      ) : null}

      <Card>
        <CardHeader>
          <CardTitle>Lines</CardTitle>
          <CardDescription>
            {entry.store ? `Store ${entry.store.code} — ${entry.store.name}` : 'Company-wide posting'}
          </CardDescription>
        </CardHeader>
        <CardContent className="px-0 pb-0">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="w-20">Code</TableHead>
                <TableHead>Account</TableHead>
                <TableHead>Note</TableHead>
                <TableHead className="text-right">Debit</TableHead>
                <TableHead className="text-right">Credit</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {entry.lines.map((line) => (
                <TableRow key={line.id}>
                  <TableCell className="font-mono text-xs">{line.account.code}</TableCell>
                  <TableCell>
                    <p className="text-sm">{line.account.name}</p>
                    <p className="text-2xs uppercase text-muted-foreground">{line.account.type.replaceAll('_', ' ').toLowerCase()}</p>
                  </TableCell>
                  <TableCell className="max-w-[240px] truncate text-2xs text-muted-foreground">{line.description ?? ''}</TableCell>
                  <TableCell className="text-right tabular">{Number(line.debit) > 0 ? <Money value={line.debit} /> : '—'}</TableCell>
                  <TableCell className="text-right tabular">{Number(line.credit) > 0 ? <Money value={line.credit} /> : '—'}</TableCell>
                </TableRow>
              ))}
            </TableBody>
            <tfoot>
              <TableRow className="border-t font-semibold">
                <TableCell colSpan={3} className="text-xs font-medium">
                  Totals
                </TableCell>
                <TableCell className="text-right font-semibold tabular">
                  <Money value={entry.totalDebit} />
                </TableCell>
                <TableCell className="text-right font-semibold tabular">
                  <Money value={entry.totalCredit} />
                </TableCell>
              </TableRow>
            </tfoot>
          </Table>
        </CardContent>
      </Card>

      {linked.length > 0 ? (
        <Card>
          <CardContent className="flex flex-wrap items-center gap-2 p-3">
            <span className="text-xs text-muted-foreground">Linked documents</span>
            {linked.map((link) => (
              <Link key={link.href} href={link.href}>
                <Badge variant="muted">{link.label}</Badge>
              </Link>
            ))}
          </CardContent>
        </Card>
      ) : null}
    </div>
  );
}
