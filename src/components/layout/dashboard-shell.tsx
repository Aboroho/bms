'use client';

import { useEffect, useMemo, useState } from 'react';
import { PanelLeftClose, PanelLeftOpen } from 'lucide-react';
import { MobileNav } from '@/components/layout/mobile-nav';
import { SidebarNav } from '@/components/layout/sidebar-nav';
import { StoreSwitcher } from '@/components/layout/store-switcher';
import { NotificationBell, type NotificationItem } from '@/components/layout/notification-bell';
import { UserMenu } from '@/components/layout/user-menu';
import { GlobalSearch } from '@/components/layout/global-search';
import { usePathname } from 'next/navigation';
import { filterNavigationByHrefs, labelForPath, NAV_GROUPS } from '@/lib/navigation';

const SIDEBAR_STORAGE_KEY = 'roms:sidebar-collapsed';

export function DashboardShell({
  children,
  visibleNavHrefs,
  stores,
  activeStoreId,
  canChooseAllStores,
  notifications,
  unreadCount,
  user,
}: {
  children: React.ReactNode;
  visibleNavHrefs: string[];
  stores: Array<{ id: string; name: string }>;
  activeStoreId: string | null;
  canChooseAllStores: boolean;
  notifications: NotificationItem[];
  unreadCount: number;
  user: { name: string; email: string; roles: string[] };
}) {
  const pathname = usePathname();
  const groups = useMemo(() => filterNavigationByHrefs(NAV_GROUPS, visibleNavHrefs), [visibleNavHrefs]);
  const [collapsed, setCollapsed] = useState(false);

  useEffect(() => {
    try {
      setCollapsed(localStorage.getItem(SIDEBAR_STORAGE_KEY) === 'true');
    } catch {
      // Use the expanded navigation if browser storage is unavailable.
    }
  }, []);

  const toggleSidebar = () => {
    setCollapsed((value) => {
      const next = !value;
      try {
        localStorage.setItem(SIDEBAR_STORAGE_KEY, String(next));
      } catch {
        // The toggle still works for the current view.
      }
      return next;
    });
  };

  return (
    <div className="flex min-h-screen flex-col bg-background">
      <header className="sticky top-0 z-30 flex h-14 items-center gap-2 border-b bg-background/95 px-2.5 backdrop-blur supports-[backdrop-filter]:bg-background/80 sm:gap-3 sm:px-4">
        <MobileNav groups={groups} />
        <button
          type="button"
          onClick={toggleSidebar}
          aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
          title={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
          className="hidden rounded-md p-2 text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring lg:inline-flex"
        >
          {collapsed ? <PanelLeftOpen className="size-4" /> : <PanelLeftClose className="size-4" />}
        </button>
        <a href="/dashboard" className="flex shrink-0 items-center gap-2">
          <span className="grid size-7 place-items-center rounded-md bg-primary text-xs font-bold text-primary-foreground">R</span>
          <span className="hidden text-sm font-semibold tracking-tight sm:block">ROMS</span>
        </a>
        <div className="hidden min-w-0 items-center gap-2 text-xs md:flex">
          <span className="text-muted-foreground">/</span>
          <span className="truncate font-medium" aria-current="page">{labelForPath(pathname)}</span>
        </div>
        <div className="ml-auto flex min-w-0 items-center gap-1.5 sm:gap-2">
          <GlobalSearch />
          <StoreSwitcher stores={stores} activeStoreId={activeStoreId} canChooseAll={canChooseAllStores} />
          <NotificationBell initial={notifications} unreadCount={unreadCount} />
          <UserMenu name={user.name} email={user.email} roles={user.roles} />
        </div>
      </header>

      <div className="flex flex-1">
        <aside
          className={`sticky top-14 hidden h-[calc(100vh-3.5rem)] shrink-0 overflow-y-auto border-r bg-background lg:block scrollbar-thin transition-[width] duration-200 ${
            collapsed ? 'w-[4.25rem]' : 'w-60'
          }`}
        >
          <SidebarNav groups={groups} compact={collapsed} />
        </aside>
        <main className="min-w-0 flex-1 pb-[calc(4.25rem+env(safe-area-inset-bottom))] lg:pb-0">
          <div className="mx-auto w-full max-w-[1500px] px-3 py-4 sm:px-5 sm:py-6">{children}</div>
        </main>
      </div>
    </div>
  );
}
