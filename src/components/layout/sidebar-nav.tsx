'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { navigationIcon, type NavGroupSummary } from '@/lib/navigation';
import { cn } from '@/lib/utilities/cn';

/** Sidebar navigation with persistent group expansion and a compact desktop mode. */
export function SidebarNav({ groups, collapsed = false }: { groups: NavGroupSummary[]; collapsed?: boolean }) {
  const pathname = usePathname();
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const [ready, setReady] = useState(false);

  useEffect(() => {
    try {
      const saved = JSON.parse(window.localStorage.getItem('roms.navigation.expanded') ?? '{}') as Record<string, boolean>;
      setExpanded(saved);
    } catch {
      setExpanded({});
    }
    setReady(true);
  }, []);

  const activeGroup = groups.find((group) => group.items.some((item) => pathname === item.href || pathname.startsWith(item.href + '/')))?.label;

  function toggleGroup(label: string) {
    setExpanded((current) => {
      const next = { ...current, [label]: current[label] === false };
      window.localStorage.setItem('roms.navigation.expanded', JSON.stringify(next));
      return next;
    });
  }

  return (
    <nav className="flex flex-col gap-1 px-2 py-3" aria-label="Main navigation">
      {groups.map((group) => {
        const isExpanded = expanded[group.label] ?? true;
        const hasActive = group.label === activeGroup;
        return (
          <div key={group.label} className="space-y-0.5">
            <button
              type="button"
              onClick={() => toggleGroup(group.label)}
              className={cn(
                'flex w-full items-center gap-2 rounded px-2 py-1.5 text-2xs font-semibold uppercase tracking-wider transition-colors',
                hasActive ? 'text-primary' : 'text-muted-foreground hover:text-foreground',
                collapsed && 'justify-center',
              )}
              aria-expanded={isExpanded}
              title={collapsed ? group.label : undefined}
            >
              <span className={cn('truncate', collapsed && 'sr-only')}>{group.label}</span>
              {!collapsed ? <ChevronDown className={cn('ml-auto size-3 transition-transform', !isExpanded && '-rotate-90')} /> : null}
            </button>
            {(!collapsed || ready) && isExpanded
              ? group.items.map((item) => {
                  const active = pathname === item.href || pathname.startsWith(item.href + '/');
                  const Icon = navigationIcon(item.href);
                  return (
                    <Link
                      key={item.href}
                      href={item.href}
                      title={collapsed ? item.label : undefined}
                      aria-current={active ? 'page' : undefined}
                      className={cn(
                        'flex items-center gap-2.5 rounded-md px-2 py-1.5 text-sm transition-colors',
                        collapsed && 'justify-center',
                        active
                          ? 'bg-primary/10 font-medium text-primary'
                          : 'text-muted-foreground hover:bg-muted hover:text-foreground',
                      )}
                    >
                      <Icon className="size-4 shrink-0" />
                      <span className={cn('truncate', collapsed && 'sr-only')}>{item.label}</span>
                    </Link>
                  );
                })
              : null}
          </div>
        );
      })}
    </nav>
  );
}
