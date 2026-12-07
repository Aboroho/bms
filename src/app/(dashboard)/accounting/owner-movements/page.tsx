import type { Metadata } from 'next';
import { AlertTriangle, Landmark, PiggyBank } from 'lucide-react';
import { PageHeader } from '@/components/shared/page-header';
import { Money } from '@/components/shared/money';
import { Alert } from '@/components/ui/alert';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { StatusBadge } from '@/components/ui/badge';
import { OwnerMovementForm } from './owner-movement-form';
import { requirePermission, hasPermission } from '@/lib/auth/context';
import { prisma } from '@/lib/db/prisma';
import { ownerMovementSummary } from '@/modules/accounting/owner-movement-service';
import { formatDate } from '@/lib/formatting/date';

export const metadata: Metadata = { title: "Owner's capital" };
export const dynamic = 'force-dynamic';

export default async function OwnerMovementsPage() {
  const session = await requirePermission('accounting.view');
  const canRecord = hasPermission(session, 'accounting.post');

  const [movements, stores, summary] = await Promise.all([
    prisma.ownerMovement.findMany({
      orderBy: [{ movementDate: 'desc' }, { createdAt: 'desc' }],
      take: 200,
      include: {
        store: { select: { code: true, name: true } },
        createdBy: { select: { name: true } },
        journals: { select: { entryNumber: true, status: true } },
      },
    }),
    prisma.store.findMany({ where: { isActive: true }, orderBy: { code: 'asc' }, select: { id: true, code: true, name: true } }),
    ownerMovementSummary(),
  ]);

  return (
    <div className="space-y-4">
      <PageHeader
        title="Owner's capital"
        description="Money the owner puts in or takes out. This is capital, not income or expense — it never touches profit."
        breadcrumbs={[{ label: 'Accounting', href: '/accounting' }, { label: "Owner's capital" }]}
      />

      <div className="grid gap-3 sm:grid-cols-3">
        {[
          { label: 'Total invested', value: summary.totalIn, icon: PiggyBank, tone: '' },
          { label: 'Total withdrawn', value: summary.totalOut, icon: Landmark, tone: 'text-destructive' },
          { label: 'Net capital', value: summary.net, icon: Landmark, tone: '' },
        ].map((card) => (
          <Card key={card.label}>
            <CardContent className="flex items-center justify-between p-4">
              <div>
                <p className="text-xs text-muted-foreground">{card.label}</p>
                <p className={`mt-1 text-lg font-semibold tabular ${card.tone}`}>
                  <Money value={card.value} />
                </p>
              </div>
              <card.icon className="size-5 text-muted-foreground" />
            </CardContent>
          </Card>
        ))}
      </div>

      <Alert variant="info" title="Why withdrawals are not expenses">
        A withdrawal returns the owner’s own money; an expense is a cost of trading. Booking a
        withdrawal as an expense would understate profit and overstate the owner’s stake. Each
        movement here posts against 3010 Owner’s Capital (in) or 3020 Owner’s Drawings (out).
      </Alert>

      <Card>
        <CardHeader>
          <CardTitle>Record a movement</CardTitle>
          <CardDescription>Every movement is a permanent, audited journal entry. A mistake is corrected with a reversal, not an edit.</CardDescription>
        </CardHeader>
        <CardContent>
          <OwnerMovementForm canRecord={canRecord} stores={stores} />
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>History</CardTitle>
          <CardDescription>{movements.length === 0 ? 'No movements recorded' : `Most recent ${movements.length}`}</CardDescription>
        </CardHeader>
        <CardContent className="px-0 pb-0">
          {movements.length === 0 ? (
            <p className="px-4 pb-4 text-xs text-muted-foreground">
              Nothing yet. If the business started with the owner&apos;s money, record the investment that opened the cash account — or enter it
              as an opening balance if it predates any trading.
            </p>
          ) : (
            <div className="divide-y">
              {movements.map((movement) => (
                <div key={movement.id} className="flex flex-wrap items-start justify-between gap-3 px-4 py-3">
                  <div className="min-w-0">
                    <p className="flex flex-wrap items-center gap-2 text-sm font-medium">
                      {movement.reference}
                      <StatusBadge status={movement.kind} />
                      {movement.store ? (
                        <span className="text-xs text-muted-foreground">
                          {movement.store.code} — {movement.store.name}
                        </span>
                      ) : null}
                      {movement.journals[0] ? (
                        <span className="text-xs text-muted-foreground">journal {movement.journals[0].entryNumber}</span>
                      ) : (
                        <span className="inline-flex items-center gap-1 text-xs text-destructive">
                          <AlertTriangle className="size-3" /> no journal
                        </span>
                      )}
                    </p>
                    <p className="truncate text-xs text-muted-foreground">{movement.reason}</p>
                    <p className="text-2xs text-muted-foreground">
                      {formatDate(movement.movementDate)} · {movement.accountCode}
                      {movement.createdBy ? ` · recorded by ${movement.createdBy.name}` : ''}
                    </p>
                  </div>
                  <div className="text-right">
                    <p className={`text-sm font-semibold tabular ${movement.kind === 'WITHDRAWAL' ? 'text-destructive' : ''}`}>
                      {movement.kind === 'WITHDRAWAL' ? '−' : '+'}
                      <Money value={movement.amount} />
                    </p>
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
