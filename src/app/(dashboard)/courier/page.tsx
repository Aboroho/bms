import type { Metadata } from 'next';
import Link from 'next/link';
import { Truck } from 'lucide-react';
import { PageHeader } from '@/components/shared/page-header';
import { Pagination } from '@/components/shared/pagination';
import { StatusBadge } from '@/components/ui/badge';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { EmptyState } from '@/components/ui/empty-state';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Alert } from '@/components/ui/alert';
import { CourierToolbar } from './courier-toolbar';
import { hasPermission, requirePermission } from '@/lib/auth/context';
import { prisma } from '@/lib/db/prisma';
import { DEFAULT_PAGE_SIZE, getInt, pageToSkip } from '@/lib/http/params';
import { formatStamp } from '@/lib/formatting/date';
import { formatMoney } from '@/lib/formatting/money';
import { isSteadfastConfigured } from '@/server/integrations/steadfast/adapter';

export const metadata: Metadata = { title: 'Courier consignments' };
export const dynamic = 'force-dynamic';

export default async function CourierPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const session = await requirePermission('courier.view');
  const params = await searchParams;
  const page = getInt(params, 'page', 1, { min: 1 });
  const configured = isSteadfastConfigured();

  const [consignments, total, syncLog] = await Promise.all([
    prisma.courierConsignment.findMany({
      orderBy: [{ lastSyncedAt: 'desc' }, { createdAt: 'desc' }],
      skip: pageToSkip(page, DEFAULT_PAGE_SIZE),
      take: DEFAULT_PAGE_SIZE,
      include: {
        order: {
          select: {
            id: true,
            orderNumber: true,
            customerName: true,
            customerPhone: true,
            status: true,
            courierStatus: true,
            grandTotal: true,
            paymentStatus: true,
            storeId: true,
          },
        },
      },
    }),
    prisma.courierConsignment.count(),
    prisma.courierSyncLog.findFirst({ orderBy: { createdAt: 'desc' } }),
  ]);

  const visible = session.canAccessAllStores
    ? consignments
    : consignments.filter((row) => session.accessibleStoreIds.includes(row.order.storeId));

  const inFlight = consignments.filter((row) => row.state === 'SUBMITTED').length;
  const awaitingBooking = consignments.filter((row) => row.state === 'PENDING_SUBMIT' || row.state === 'NEEDS_REVIEW').length;

  return (
    <div className="space-y-4">
      <PageHeader
        title="Courier consignments"
        description="Every parcel that has left the store, its provider status, and what still needs to be booked."
        breadcrumbs={[{ label: 'Dashboard', href: '/dashboard' }, { label: 'Courier' }]}
        actions={
          <CourierToolbar
            configured={configured}
            canSubmit={hasPermission(session, 'courier.submit')}
            canSync={hasPermission(session, 'courier.sync')}
          />
        }
      />

      {!configured ? (
        <Alert variant="warning" title="Steadfast is not configured">
          Submitting parcels and syncing statuses stay disabled until credentials are added in Settings → Integrations. Orders can still be
          dispatched in-house.
        </Alert>
      ) : null}

      <div className="grid gap-3 sm:grid-cols-4">
        <Card>
          <CardContent className="p-4">
            <p className="text-xs text-muted-foreground">In flight</p>
            <p className="mt-1 text-lg font-semibold tabular">{inFlight}</p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <p className="text-xs text-muted-foreground">Awaiting booking</p>
            <p className="mt-1 text-lg font-semibold tabular">{awaitingBooking}</p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <p className="text-xs text-muted-foreground">Total consignments</p>
            <p className="mt-1 text-lg font-semibold tabular">{total}</p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <p className="text-xs text-muted-foreground">Last sync</p>
            <p className="mt-1 text-sm font-medium">{syncLog ? formatStamp(syncLog.createdAt) : 'never'}</p>
            {syncLog ? (
              <p className="truncate text-2xs text-muted-foreground">{syncLog.success ? syncLog.message ?? 'ok' : 'failed'}</p>
            ) : null}
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader className="flex-row items-center justify-between space-y-0">
          <div>
            <CardTitle>Consignments</CardTitle>
            <CardDescription>The provider status is preserved verbatim; overrides never rewrite it.</CardDescription>
          </div>
        </CardHeader>
        <CardContent className="px-0 pb-0">
          {visible.length === 0 ? (
            <EmptyState
              icon={Truck}
              title="No consignments yet"
              description="Submit a confirmed order from the orders table to create a consignment."
            />
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Order</TableHead>
                  <TableHead>Customer</TableHead>
                  <TableHead>Tracking</TableHead>
                  <TableHead>Provider status</TableHead>
                  <TableHead>State</TableHead>
                  <TableHead>Payment</TableHead>
                  <TableHead className="text-right">COD</TableHead>
                  <TableHead>Synced</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {visible.map((row) => (
                  <TableRow key={row.id}>
                    <TableCell>
                      <Link href={`/orders/${row.order.id}`} className="font-medium text-primary hover:underline">
                        {row.order.orderNumber}
                      </Link>
                      <span className="block text-2xs text-muted-foreground">{row.order.status.replaceAll('_', ' ').toLowerCase()}</span>
                    </TableCell>
                    <TableCell className="max-w-[140px]">
                      <p className="truncate text-xs">{row.order.customerName}</p>
                      <p className="text-2xs tabular text-muted-foreground">{row.order.customerPhone}</p>
                    </TableCell>
                    <TableCell className="text-xs tabular">
                      {row.trackingCode ?? row.consignmentId ?? <span className="text-muted-foreground">—</span>}
                    </TableCell>
                    <TableCell className="text-xs">{row.providerStatus ?? <span className="text-muted-foreground">—</span>}</TableCell>
                    <TableCell>
                      <StatusBadge status={row.state} />
                      {row.manualStatusOverride ? (
                        <span className="mt-0.5 block text-2xs text-warning" title={row.manualOverrideReason ?? undefined}>
                          overridden
                        </span>
                      ) : null}
                    </TableCell>
                    <TableCell>
                      <StatusBadge status={row.order.paymentStatus} />
                    </TableCell>
                    <TableCell className="text-right text-xs tabular">{formatMoney(row.codAmount)}</TableCell>
                    <TableCell className="whitespace-nowrap text-2xs text-muted-foreground">
                      {row.lastSyncedAt ? formatStamp(row.lastSyncedAt) : '—'}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
        {visible.length > 0 ? (
          <Pagination page={page} pageCount={Math.max(1, Math.ceil(total / DEFAULT_PAGE_SIZE))} total={total} pageSize={DEFAULT_PAGE_SIZE} basePath="/courier" />
        ) : null}
      </Card>
    </div>
  );
}
