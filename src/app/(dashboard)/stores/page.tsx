import type { Metadata } from 'next';
import Link from 'next/link';
import { Building2 } from 'lucide-react';
import { PageHeader } from '@/components/shared/page-header';
import { Money } from '@/components/shared/money';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { EmptyState } from '@/components/ui/empty-state';
import { StoresManager } from './stores-manager';
import { requirePermission, hasPermission } from '@/lib/auth/context';
import { prisma } from '@/lib/db/prisma';

export const metadata: Metadata = { title: 'Stores' };
export const dynamic = 'force-dynamic';

export default async function StoresPage() {
  const session = await requirePermission('stores.view');
  const canManage = hasPermission(session, 'stores.manage');

  const [stores, users] = await Promise.all([
    prisma.store.findMany({
      orderBy: [{ isActive: 'desc' }, { code: 'asc' }],
      include: {
        _count: {
          select: {
            inventory: true,
            orders: true,
            purchases: true,
            userAccess: true,
            employees: true,
          },
        },
      },
    }),
    prisma.user.findMany({
      where: { status: 'ACTIVE' },
      orderBy: { name: 'asc' },
      select: { id: true, name: true, email: true, storeAccess: { select: { storeId: true } } },
    }),
  ]);

  const values = await prisma.inventoryBalance.groupBy({
    by: ['storeId'],
    _sum: { inventoryValue: true },
  });
  const valueMap = new Map(values.map((row) => [row.storeId, row._sum.inventoryValue ?? 0]));

  return (
    <div className="space-y-4">
      <PageHeader
        title="Stores"
        description="Each store keeps its own stock, its own weighted-average cost and its own orders."
        breadcrumbs={[{ label: 'Dashboard', href: '/dashboard' }, { label: 'Stores' }]}
        actions={
          <StoresManager.Toolbar
            canManage={canManage}
            stores={stores.map((store) => ({
              id: store.id,
              code: store.code,
              name: store.name,
              type: store.type,
              isActive: store.isActive,
              addressLine: store.addressLine,
              city: store.city,
              phone: store.phone,
              email: store.email,
              openedAt: store.openedAt ? store.openedAt.toISOString().slice(0, 10) : null,
            }))}
          />
        }
      />

      {stores.length === 0 ? (
        <Card>
          <EmptyState icon={Building2} title="No stores yet" description="Create your first store to start taking orders and stock." />
        </Card>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {stores.map((store) => (
            <Card key={store.id} className={store.isActive ? undefined : 'opacity-70'}>
              <CardHeader className="flex-row items-start justify-between space-y-0">
                <div>
                  <CardTitle className="flex items-center gap-1.5 text-sm">
                    {store.name}
                    <span className="rounded bg-muted px-1 font-mono text-2xs text-muted-foreground">{store.code}</span>
                  </CardTitle>
                  <CardDescription>
                    {store.type.replaceAll('_', ' ').toLowerCase()}
                    {store.city ? ` · ${store.city}` : ''}
                  </CardDescription>
                </div>
                <Badge variant={store.isActive ? 'success' : 'muted'}>{store.isActive ? 'Active' : 'Inactive'}</Badge>
              </CardHeader>
              <CardContent className="space-y-2 text-xs">
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Stock value</span>
                  <Money value={valueMap.get(store.id) ?? 0} />
                </div>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Stock lines</span>
                  <span className="tabular">{store._count.inventory}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Orders</span>
                  <span className="tabular">{store._count.orders}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Purchases</span>
                  <span className="tabular">{store._count.purchases}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Staff with access</span>
                  <span className="tabular">{store._count.userAccess}</span>
                </div>
                <div className="flex gap-1.5 pt-1 text-2xs">
                  <Link href={`/inventory?storeId=${store.id}`} className="text-primary hover:underline">
                    Stock
                  </Link>
                  <span className="text-border">·</span>
                  <Link href={`/reports?storeId=${store.id}`} className="text-primary hover:underline">
                    Reports
                  </Link>
                </div>
                {canManage ? (
                  <div className="space-y-1 border-t pt-2">
                    <StoresManager.EditButton
                      store={{
                        id: store.id,
                        code: store.code,
                        name: store.name,
                        type: String(store.type),
                        isActive: store.isActive,
                        addressLine: store.addressLine,
                        city: store.city,
                        phone: store.phone,
                        email: store.email,
                        openedAt: store.openedAt ? store.openedAt.toISOString().slice(0, 10) : null,
                      }}
                    />
                    <StoresManager.AccessList
                      storeId={store.id}
                      storeCode={store.code}
                      users={users.map((user) => ({
                        id: user.id,
                        name: user.name,
                        email: user.email,
                        hasAccess: user.storeAccess.some((access) => access.storeId === store.id),
                      }))}
                    />
                  </div>
                ) : null}
              </CardContent>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}
