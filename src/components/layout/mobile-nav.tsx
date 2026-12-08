'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Menu, X } from 'lucide-react';
import { useState } from 'react';
import { SidebarNav } from './sidebar-nav';
import { NAV_ICONS, type NavGroupView } from '@/lib/navigation';
import { cn } from '@/lib/utilities/cn';

export function MobileNav({ groups }: { groups: NavGroupView[] }) {
  const [open, setOpen] = useState(false);
  const pathname = usePathname();

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="rounded-md p-2 text-muted-foreground hover:bg-muted lg:hidden"
        aria-label="Open navigation"
      >
        <Menu className="size-5" />
      </button>

      {open ? (
        <div className="fixed inset-0 z-50 lg:hidden">
          <div className="absolute inset-0 bg-black/50" onClick={() => setOpen(false)} aria-hidden />
          <div className="absolute inset-y-0 left-0 flex w-72 flex-col bg-background shadow-xl">
            <div className="flex items-center justify-between border-b px-4 py-3">
              <span className="font-semibold">Menu</span>
              <button type="button" onClick={() => setOpen(false)} aria-label="Close navigation" className="rounded p-1 hover:bg-muted">
                <X className="size-5" />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto" onClick={() => setOpen(false)}>
              <SidebarNav groups={groups} />
            </div>
          </div>
        </div>
      ) : null}

      {/* Bottom tab bar for the four most-used operational screens */}
      <nav className="fixed inset-x-0 bottom-0 z-40 flex border-t bg-background pb-[env(safe-area-inset-bottom)] lg:hidden">
        {groups
          .flatMap((g) => g.items)
          .filter((item) => item.mobile)
          .slice(0, 5)
          .map((item) => {
            const Icon = NAV_ICONS.get(item.href);
            const active = pathname === item.href || (item.href !== '/dashboard' && pathname.startsWith(item.href + '/'));
            return (
              <Link
                key={item.href}
                href={item.href}
                className={cn(
                  'flex flex-1 flex-col items-center gap-0.5 py-2 text-2xs',
                  active ? 'text-primary' : 'text-muted-foreground',
                )}
              >
                {Icon ? <Icon className="size-5" /> : null}
                <span className="truncate px-1">{item.label.split(' ')[0]}</span>
              </Link>
            );
          })}
      </nav>
    </>
  );
}
