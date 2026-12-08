import { redirect } from 'next/navigation';
import { getAuthContext } from '@/lib/auth/context';
import { prisma } from '@/lib/db/prisma';
import { toNavGroupsView } from '@/lib/navigation';
import { SidebarNav } from '@/components/layout/sidebar-nav';
import { MobileNav } from '@/components/layout/mobile-nav';
import { UserMenu } from '@/components/layout/user-menu';
import { StoreSwitcher } from '@/components/layout/store-switcher';
import { NotificationBell } from '@/components/layout/notification-bell';
import { hasPermission } from '@/lib/auth/context';

export const dynamic = 'force-dynamic';

export default async function DashboardLayout({ children }: { children: React.ReactNode }) {
  const session = await getAuthContext();
  if (!session) redirect('/login');

  // Permission-filtered nav skeleton with `icon` stripped: lucide icons are
  // functions and React cannot serialize function values to client components
  // ("Functions cannot be passed directly to Client Components"). The client
  // re-attaches icons via NAV_ICONS (keyed by href).
  const groups = toNavGroupsView((permission) => (permission ? hasPermission(session, permission) : true));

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
    <div className="flex min-h-screen flex-col bg-background">
      <header className="sticky top-0 z-30 flex h-14 items-center gap-3 border-b bg-background/95 px-3 backdrop-blur supports-[backdrop-filter]:bg-background/80 sm:px-4">
        <MobileNav groups={groups} />
        <a href="/dashboard" className="flex items-center gap-2">
          <span className="grid size-7 place-items-center rounded-md bg-primary text-xs font-bold text-primary-foreground">R</span>
          <span className="hidden text-sm font-semibold tracking-tight sm:block">ROMS</span>
        </a>
        <div className="ml-auto flex items-center gap-2">
          <StoreSwitcher
            stores={stores}
            activeStoreId={session.activeStoreId}
            canChooseAll={session.canAccessAllStores}
          />
          <NotificationBell
            initial={notifications.map((n) => ({ ...n, createdAt: n.createdAt.toISOString() }))}
            unreadCount={unreadCount}
          />
          <UserMenu
            name={session.user.name}
            email={session.user.email}
            roles={session.roles.map((role) => role.name)}
          />
        </div>
      </header>

      <div className="flex flex-1">
        <aside className="sticky top-14 hidden h-[calc(100vh-3.5rem)] w-56 shrink-0 overflow-y-auto border-r bg-background lg:block scrollbar-thin">
          <SidebarNav groups={groups} />
        </aside>
        <main className="min-w-0 flex-1 pb-16 lg:pb-0">
          <div className="mx-auto w-full max-w-[1400px] px-3 py-4 sm:px-5 sm:py-6">{children}</div>
        </main>
      </div>
    </div>
  );
}
