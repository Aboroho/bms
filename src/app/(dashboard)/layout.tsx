import { redirect } from 'next/navigation';
import { getAuthContext, hasPermission } from '@/lib/auth/context';
import { prisma } from '@/lib/db/prisma';
import { NAV_GROUPS, toNavGroupSummaries } from '@/lib/navigation';
import { AppShell } from '@/components/layout/app-shell';

export const dynamic = 'force-dynamic';

export default async function DashboardLayout({ children }: { children: React.ReactNode }) {
  const session = await getAuthContext();
  if (!session) redirect('/login');

  const groups = NAV_GROUPS.map((group) => ({
    ...group,
    items: group.items.filter((item) => (item.permission ? hasPermission(session, item.permission) : true)),
  })).filter((group) => group.items.length > 0);

  const [stores, notifications, unreadCount] = await Promise.all([
    prisma.store.findMany({
      where: {
        isActive: true,
        ...(session.canAccessAllStores ? {} : { id: { in: session.accessibleStoreIds } }),
      },
      select: { id: true, name: true },
      orderBy: { name: 'asc' },
    }),
    prisma.notification.findMany({
      where: { userId: session.user.id },
      orderBy: { createdAt: 'desc' },
      take: 6,
      select: { id: true, title: true, message: true, link: true, type: true, createdAt: true },
    }),
    prisma.notification.count({ where: { userId: session.user.id, readAt: null } }),
  ]);

  return (
    <AppShell
      groups={toNavGroupSummaries(groups)}
      stores={stores}
      activeStoreId={session.activeStoreId}
      canChooseAll={session.canAccessAllStores}
      notifications={notifications.map((notification) => ({ ...notification, createdAt: notification.createdAt.toISOString() }))}
      unreadCount={unreadCount}
      user={{ name: session.user.name, email: session.user.email, roles: session.roles.map((role) => role.name) }}
    >
      {children}
    </AppShell>
  );
}
