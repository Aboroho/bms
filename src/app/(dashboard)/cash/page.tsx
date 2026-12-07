import type { Metadata } from 'next';
import { AlertTriangle, DoorOpen, Wallet } from 'lucide-react';
import { PageHeader } from '@/components/shared/page-header';
import { Money } from '@/components/shared/money';
import { Alert } from '@/components/ui/alert';
import { Card, CardContent } from '@/components/ui/card';
import { CashSessionManager } from './cash-session-manager';
import { requirePermission, hasPermission, storeScope } from '@/lib/auth/context';
import { prisma } from '@/lib/db/prisma';
import { formatStamp } from '@/lib/formatting/date';
import { cashSessionSummary, summariseSession } from '@/modules/cash/cash-session-service';

export const metadata: Metadata = { title: 'Cash sessions' };
export const dynamic = 'force-dynamic';

export default async function CashPage() {
  const session = await requirePermission('cash.view');
  const canManage = hasPermission(session, 'cash.manage');
  const scope = storeScope(session);

  const [stores, openSessions, closedSessions, summary] = await Promise.all([
    prisma.store.findMany({
      where: { isActive: true, ...scope },
      orderBy: { code: 'asc' },
      select: { id: true, code: true, name: true },
    }),
    prisma.cashSession.findMany({
      where: { closedAt: null, ...scope },
      orderBy: { openedAt: 'asc' },
      include: {
        store: { select: { code: true, name: true } },
        movements: { orderBy: { createdAt: 'asc' } },
      },
    }),
    prisma.cashSession.findMany({
      where: { closedAt: { not: null }, ...scope },
      orderBy: { closedAt: 'desc' },
      take: 25,
      include: { store: { select: { code: true } } },
    }),
    cashSessionSummary(session.canAccessAllStores ? undefined : session.accessibleStoreIds),
  ]);

  // CashSession stores the op/close user as a bare id (no FK), so names are resolved in one query.
  const userIds = Array.from(
    new Set(
      [
        ...openSessions.map((row) => row.openedById),
        ...closedSessions.flatMap((row) => [row.openedById, row.closedById]),
      ].filter((id): id is string => Boolean(id)),
    ),
  );
  const users = userIds.length
    ? await prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, name: true } })
    : [];
  const nameOf = new Map(users.map((user) => [user.id, user.name]));

  return (
    <div className="space-y-4">
      <PageHeader
        title="Cash sessions"
        description="Count the drawer at the end of a shift. Expected cash is derived from recorded movements — it is never typed in."
        breadcrumbs={[{ label: 'Operations', href: '/dashboard' }, { label: 'Cash sessions' }]}
      />

      <div className="grid gap-3 sm:grid-cols-3">
        <Card>
          <CardContent className="flex items-center justify-between p-4">
            <div>
              <p className="text-xs text-muted-foreground">Drawers open now</p>
              <p className="mt-1 text-lg font-semibold tabular">{summary.openCount}</p>
            </div>
            <Wallet className="size-5 text-muted-foreground" />
          </CardContent>
        </Card>
        <Card>
          <CardContent className="flex items-center justify-between p-4">
            <div>
              <p className="text-xs text-muted-foreground">Sessions reconciled</p>
              <p className="mt-1 text-lg font-semibold tabular">{summary.closedCount}</p>
            </div>
            <DoorOpen className="size-5 text-muted-foreground" />
          </CardContent>
        </Card>
        <Card>
          <CardContent className="flex items-center justify-between p-4">
            <div>
              <p className="text-xs text-muted-foreground">Net till variance</p>
              <p
                className={`mt-1 text-lg font-semibold tabular ${summary.netVariance.isNegative() ? 'text-destructive' : ''}`}
              >
                <Money value={summary.netVariance} muted={summary.netVariance.isZero()} />
              </p>
            </div>
            <AlertTriangle className="size-5 text-muted-foreground" />
          </CardContent>
        </Card>
      </div>

      <Alert variant="info" title="A variance is recorded, never smoothed away">
        Expected cash is opening float plus cash in minus cash out, computed at the moment you close. A difference above 1.00 must be
        explained and posts to 5320 Cash Over / Short. Writing a balancing entry to force the drawer to agree would destroy the only
        evidence of a shortage.
      </Alert>

      <CashSessionManager
        canManage={canManage}
        stores={stores}
        openSessions={openSessions.map((openSession) => {
          const totals = summariseSession({ openingFloat: openSession.openingFloat, movements: openSession.movements });
          return {
            id: openSession.id,
            storeId: openSession.storeId,
            store: `${openSession.store.code} — ${openSession.store.name}`,
            openedAt: formatStamp(openSession.openedAt),
            openedBy: openSession.openedById ? (nameOf.get(openSession.openedById) ?? null) : null,
            openingFloat: totals.openingFloat.toFixed(2),
            cashIn: totals.cashIn.toFixed(2),
            cashOut: totals.cashOut.toFixed(2),
            expected: totals.expected.toFixed(2),
            movements: openSession.movements.map((movement) => ({
              id: movement.id,
              direction: movement.direction,
              amount: movement.amount.toFixed(2),
              notes: movement.notes,
              at: formatStamp(movement.createdAt),
            })),
          };
        })}
        closedSessions={closedSessions.map((closed) => ({
          id: closed.id,
          store: closed.store.code,
          closedAt: closed.closedAt ? formatStamp(closed.closedAt) : '—',
          closedBy: closed.closedById ? (nameOf.get(closed.closedById) ?? null) : null,
          expected: closed.expectedCash ? closed.expectedCash.toFixed(2) : null,
          counted: closed.countedCash ? closed.countedCash.toFixed(2) : null,
          variance: closed.variance ? closed.variance.toFixed(2) : null,
          material: closed.variance ? closed.variance.abs().greaterThan(1) : false,
        }))}
      />
    </div>
  );
}
