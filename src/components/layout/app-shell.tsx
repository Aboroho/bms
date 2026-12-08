'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useState } from 'react';
import { ChevronRight, PanelLeftClose, PanelLeftOpen } from 'lucide-react';
import type { NavGroupSummary } from '@/lib/navigation';
import { navigationBreadcrumbs } from '@/lib/navigation';
import { cn } from '@/lib/utilities/cn';
import { MobileNav } from './mobile-nav';
import { SidebarNav } from './sidebar-nav';
import { UserMenu } from './user-menu';
import { StoreSwitcher } from './store-switcher';
import { NotificationBell } from './notification-bell';
import { GlobalSearch } from './global-search';

export interface ShellNotification {
  id: string;
  title: string;
  message: string | null;
  link: string | null;
  type: string;
  createdAt: string;
}

interface AppShellProps {
  children: React.ReactNode;
  groups: NavGroupSummary[];
  stores: Array<{ id: string; name: string }>;
  activeStoreId: string | null;
  canChooseAll: boolean;
  notifications: ShellNotification[];
  unreadCount: number;
  user: { name: string; email: string; roles: string[] };
}

/** Responsive application frame. Desktop collapse state survives navigation and reloads. */
export function AppShell({
  children,
  groups,
  stores,
  activeStoreId,
  canChooseAll,
  notifications,
  unreadCount,
  user,
}: AppShellProps) {
  const pathname = usePathname();
  const [collapsed, setCollapsed] = useState(false);

  useEffect(() => {
    setCollapsed(window.localStorage.getItem('roms.sidebar.collapsed') === '1');
  }, []);

  function toggleSidebar() {
    setCollapsed((current) => {
      window.localStorage.setItem('roms.sidebar.collapsed', current ? '0' : '1');
      return !current;
    });
  }

  const breadcrumbs = navigationBreadcrumbs(pathname);

  return (
    <div className="flex min-h-screen flex-col bg-background">
      <header className="sticky top-0 z-30 flex h-14 items-center gap-2 border-b bg-background/95 px-3 backdrop-blur supports-[backdrop-filter]:bg-background/80 sm:gap-3 sm:px-4">
        <MobileNav groups={groups} />
        <button
          type="button"
          onClick={toggleSidebar}
          className="hidden rounded-md p-2 text-muted-foreground hover:bg-muted lg:inline-flex"
          aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
          aria-expanded={!collapsed}
        >
          {collapsed ? <PanelLeftOpen className="size-5" /> : <PanelLeftClose className="size-5" />}
        </button>
        <Link href="/dashboard" className="flex shrink-0 items-center gap-2" aria-label="ROMS dashboard">
          <span className="grid size-7 place-items-center rounded-md bg-primary text-xs font-bold text-primary-foreground">R</span>
          <span className="hidden text-sm font-semibold tracking-tight sm:block">ROMS</span>
        </Link>

        <nav aria-label="Breadcrumb" className="hidden min-w-0 items-center gap-1 text-xs md:flex">
          {breadcrumbs.map((crumb, index) => (
            <span key={`${crumb.label}-${index}`} className="flex min-w-0 items-center gap-1">
              {index > 0 ? <ChevronRight className="size-3 shrink-0 text-muted-foreground" /> : null}
              {crumb.href ? (
                <Link href={crumb.href} className="truncate text-muted-foreground hover:text-foreground">
                  {crumb.label}
                </Link>
              ) : (
                <span className="truncate font-medium text-foreground" aria-current="page">{crumb.label}</span>
              )}
            </span>
          ))}
        </nav>

        <div className="ml-auto flex min-w-0 items-center gap-1 sm:gap-2">
          <GlobalSearch />
          <StoreSwitcher stores={stores} activeStoreId={activeStoreId} canChooseAll={canChooseAll} />
          <NotificationBell
            initial={notifications.map((notification) => ({ ...notification, createdAt: notification.createdAt }))}
            unreadCount={unreadCount}
          />
          <UserMenu name={user.name} email={user.email} roles={user.roles} />
        </div>
      </header>

      <div className="flex flex-1">
        <aside
          className={cn(
            'sticky top-14 hidden h-[calc(100vh-3.5rem)] shrink-0 overflow-y-auto border-r bg-background transition-[width] duration-200 motion-reduce:transition-none lg:block scrollbar-thin',
            collapsed ? 'w-16' : 'w-60',
          )}
        >
          <SidebarNav groups={groups} collapsed={collapsed} />
        </aside>
        <main className="min-w-0 flex-1 pb-16 lg:pb-0">
          <div className="mx-auto w-full max-w-[1500px] px-3 py-4 sm:px-5 sm:py-6">{children}</div>
        </main>
      </div>
    </div>
  );
}
