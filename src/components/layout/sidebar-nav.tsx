'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { NAV_GROUPS, NAV_ICONS, type NavGroupView } from '@/lib/navigation';
import { cn } from '@/lib/utilities/cn';

/** Sidebar navigation with groups; active group auto-expands. */
export function SidebarNav({ groups }: { groups: NavGroupView[] }) {
  const pathname = usePathname();
  const activeGroup = groups.find((group) => group.items.some((item) => pathname === item.href || pathname.startsWith(item.href + '/')))?.label;
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});

  return (
    <nav className="flex flex-col gap-1 px-2 py-3" aria-label="Main navigation">
      {groups.map((group) => {
        const isCollapsed = collapsed[group.label] ?? false;
        const hasActive = group.label === activeGroup;
        return (
          <div key={group.label} className="space-y-0.5">
            <button
              type="button"
              onClick={() => setCollapsed((prev) => ({ ...prev, [group.label]: !isCollapsed }))}
              className={cn(
                'flex w-full items-center justify-between px-2 py-1.5 text-2xs font-semibold uppercase tracking-wider transition-colors',
                hasActive ? 'text-primary' : 'text-muted-foreground hover:text-foreground',
              )}
              aria-expanded={!isCollapsed}
            >
              {group.label}
              <ChevronDown className={cn('size-3 transition-transform', isCollapsed && '-rotate-90')} />
            </button>
            {!isCollapsed
              ? group.items.map((item) => {
                  const active = pathname === item.href || (item.href !== '/dashboard' && pathname.startsWith(item.href + '/'));
                  const Icon = NAV_ICONS.get(item.href);
                  return (
                    <Link
                      key={item.href}
                      href={item.href}
                      aria-current={active ? 'page' : undefined}
                      className={cn(
                        'flex items-center gap-2.5 rounded-md px-2 py-1.5 text-sm transition-colors',
                        active
                          ? 'bg-primary/10 font-medium text-primary'
                          : 'text-muted-foreground hover:bg-muted hover:text-foreground',
                      )}
                    >
                      {Icon ? <Icon className="size-4 shrink-0" /> : null}
                      <span className="truncate">{item.label}</span>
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

export { NAV_GROUPS };
