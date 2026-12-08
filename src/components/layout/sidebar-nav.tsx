'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useMemo, useState } from 'react';
import { ChevronDown, ChevronRight } from 'lucide-react';
import { flattenNavigation, NAV_GROUPS, type NavGroup, type NavItem } from '@/lib/navigation';
import { cn } from '@/lib/utilities/cn';

const NAV_STORAGE_KEY = 'roms:navigation-expanded';

function itemMatchesPath(item: NavItem, pathname: string) {
  return pathname === item.href || (item.href !== '/dashboard' && pathname.startsWith(`${item.href}/`));
}

function containsActive(item: NavItem, pathname: string): boolean {
  return itemMatchesPath(item, pathname) || (item.children ?? []).some((child) => containsActive(child, pathname));
}

export function SidebarNav({
  groups,
  compact = false,
  onNavigate,
}: {
  groups: NavGroup[];
  compact?: boolean;
  onNavigate?: () => void;
}) {
  const pathname = usePathname();
  const currentItems = useMemo(() => flattenNavigation(groups), [groups]);
  const activeGroup = groups.find((group) => group.items.some((item) => containsActive(item, pathname)))?.label;
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
  const [childCollapsed, setChildCollapsed] = useState<Record<string, boolean>>({});

  useEffect(() => {
    try {
      const raw = localStorage.getItem(NAV_STORAGE_KEY);
      if (raw) {
        const stored = JSON.parse(raw) as { groups?: Record<string, boolean>; children?: Record<string, boolean> };
        setCollapsed(stored.groups ?? {});
        setChildCollapsed(stored.children ?? {});
      }
    } catch {
      // If browser storage is unavailable, default to the active group being expanded.
    }
  }, []);

  const persist = (nextGroups: Record<string, boolean>, nextChildren: Record<string, boolean>) => {
    try {
      localStorage.setItem(NAV_STORAGE_KEY, JSON.stringify({ groups: nextGroups, children: nextChildren }));
    } catch {
      // Navigation remains usable when storage is disabled.
    }
  };

  const toggleGroup = (label: string) => {
    setCollapsed((previous) => {
      const next = { ...previous, [label]: !(previous[label] ?? false) };
      persist(next, childCollapsed);
      return next;
    });
  };

  const toggleChildren = (key: string) => {
    setChildCollapsed((previous) => {
      const next = { ...previous, [key]: !(previous[key] ?? false) };
      persist(collapsed, next);
      return next;
    });
  };

  const renderItem = (item: NavItem, depth = 0) => {
    const active = itemMatchesPath(item, pathname);
    const hasChildren = !!item.children?.length;
    const childrenOpen = !(childCollapsed[item.href] ?? false);
    const Icon = item.icon;

    return (
      <div key={item.href}>
        <div className="flex items-center">
          <Link
            href={item.href}
            onClick={onNavigate}
            aria-current={active ? 'page' : undefined}
            title={compact ? item.label : undefined}
            className={cn(
              'flex min-w-0 flex-1 items-center gap-2.5 rounded-md py-2 text-sm transition-colors',
              compact ? 'justify-center px-2' : depth ? 'pl-8 pr-2' : 'px-2.5',
              active
                ? 'bg-primary/10 font-medium text-primary'
                : 'text-muted-foreground hover:bg-muted hover:text-foreground',
            )}
          >
            <Icon className="size-4 shrink-0" />
            {!compact ? <span className="truncate">{item.label}</span> : <span className="sr-only">{item.label}</span>}
          </Link>
          {!compact && hasChildren ? (
            <button
              type="button"
              aria-label={`${childrenOpen ? 'Collapse' : 'Expand'} ${item.label}`}
              aria-expanded={childrenOpen}
              onClick={() => toggleChildren(item.href)}
              className="mr-1 rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground"
            >
              {childrenOpen ? <ChevronDown className="size-3.5" /> : <ChevronRight className="size-3.5" />}
            </button>
          ) : null}
        </div>
        {!compact && hasChildren && childrenOpen ? (
          <div className="mt-0.5 space-y-0.5 border-l border-border/70">{item.children?.map((child) => renderItem(child, depth + 1))}</div>
        ) : null}
      </div>
    );
  };

  return (
    <nav className={cn('flex flex-col gap-2 py-3', compact ? 'px-1.5' : 'px-2.5')} aria-label="Main navigation">
      {groups.map((group) => {
        const isCollapsed = collapsed[group.label] ?? false;
        const hasActive = group.label === activeGroup;
        return (
          <section key={group.label} className="space-y-0.5">
            {!compact ? (
              <button
                type="button"
                onClick={() => toggleGroup(group.label)}
                className={cn(
                  'flex w-full items-center justify-between rounded px-2 py-1.5 text-2xs font-semibold uppercase tracking-wider transition-colors',
                  hasActive ? 'text-primary' : 'text-muted-foreground hover:text-foreground',
                )}
                aria-expanded={!isCollapsed}
              >
                <span>{group.label}</span>
                <ChevronDown className={cn('size-3 transition-transform', isCollapsed && '-rotate-90')} />
              </button>
            ) : (
              <div className="my-1 border-t" aria-hidden />
            )}
            {!isCollapsed || compact ? <div className="space-y-0.5">{group.items.map((item) => renderItem(item))}</div> : null}
          </section>
        );
      })}
      <span className="sr-only">{currentItems.length} navigation destinations</span>
    </nav>
  );
}

export { NAV_GROUPS };
