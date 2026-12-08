import { redirect } from 'next/navigation';
import { getAuthContext } from '@/lib/auth/context';
import { prisma } from '@/lib/db/prisma';
import { NAV_GROUPS, type NavItem } from '@/lib/navigation';
import { DashboardShell } from '@/components/layout/dashboard-shell';
import { hasPermission } from '@/lib/auth/context';

export const dynamic = 'force-dynamic';

export default async function DashboardLayout({ children }: { children: React.ReactNode }) {
  const session = await getAuthContext();
  if (!session) redirect('/login');

  const visibleHrefsForItem = (item: NavItem): string[] => {
    const children = item.children?.flatMap(visibleHrefsForItem) ?? [];
    const allowed = item.permission ? hasPermission(session, item.permission) : true;
    return allowed || children.length > 0 ? [item.href, ...children] : [];
  };
  // Only strings cross into DashboardShell. NavItem.icon is a React component function and
  // cannot be serialized through the Server Component → Client Component boundary.
  const visibleNavHrefs = NAV_GROUPS.flatMap((group) => group.items.flatMap(visibleHrefsForItem));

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
    <DashboardShell
      visibleNavHrefs={visibleNavHrefs}
      stores={stores}
      activeStoreId={session.activeStoreId}
      canChooseAllStores={session.canAccessAllStores}
      notifications={notifications.map((notification) => ({
        ...notification,
        createdAt: notification.createdAt.toISOString(),
      }))}
      unreadCount={unreadCount}
      user={{
        name: session.user.name,
        email: session.user.email,
        roles: session.roles.map((role) => role.name),
      }}
    >
      {children}
    </DashboardShell>
  );
}
