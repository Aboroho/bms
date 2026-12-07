'use client';

import Link from 'next/link';
import { Bell } from 'lucide-react';
import { useState } from 'react';
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger, DropdownMenuItem } from '@/components/ui/dropdown-menu';
import { formatRelative } from '@/lib/formatting/date';
import { cn } from '@/lib/utilities/cn';

export interface NotificationItem {
  id: string;
  title: string;
  message: string | null;
  link: string | null;
  type: string;
  createdAt: string;
}

export function NotificationBell({ initial, unreadCount }: { initial: NotificationItem[]; unreadCount: number }) {
  const [count, setCount] = useState(unreadCount);

  const markAllRead = async () => {
    await fetch('/api/notifications/read-all', { method: 'POST' });
    setCount(0);
  };

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          className="relative rounded-md p-2 text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          aria-label={`Notifications${count > 0 ? `, ${count} unread` : ''}`}
        >
          <Bell className="size-4" />
          {count > 0 ? (
            <span className="absolute right-1 top-1 grid size-4 place-items-center rounded-full bg-destructive text-[9px] font-bold text-destructive-foreground">
              {count > 9 ? '9+' : count}
            </span>
          ) : null}
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-80 p-0">
        <div className="flex items-center justify-between border-b px-3 py-2">
          <span className="text-xs font-semibold">Notifications</span>
          {count > 0 ? (
            <button type="button" onClick={markAllRead} className="text-2xs text-primary hover:underline">
              Mark all read
            </button>
          ) : null}
        </div>
        <div className="max-h-80 overflow-y-auto">
          {initial.length === 0 ? (
            <p className="px-3 py-8 text-center text-xs text-muted-foreground">Nothing needs your attention.</p>
          ) : (
            initial.map((notification) => (
              <DropdownMenuItem key={notification.id} asChild className="items-start gap-2 px-3 py-2">
                <Link href={notification.link ?? '/notifications'} className="flex flex-col gap-0.5">
                  <span className="flex items-center gap-1.5">
                    <span
                      className={cn(
                        'size-1.5 rounded-full',
                        notification.type === 'ERROR' || notification.type === 'ACTION_REQUIRED'
                          ? 'bg-destructive'
                          : notification.type === 'WARNING'
                            ? 'bg-warning'
                            : notification.type === 'SUCCESS'
                              ? 'bg-success'
                              : 'bg-primary',
                      )}
                    />
                    <span className="text-xs font-medium">{notification.title}</span>
                  </span>
                  {notification.message ? (
                    <span className="line-clamp-2 text-2xs text-muted-foreground">{notification.message}</span>
                  ) : null}
                  <span className="text-2xs text-muted-foreground">{formatRelative(notification.createdAt)}</span>
                </Link>
              </DropdownMenuItem>
            ))
          )}
        </div>
        <div className="border-t p-2">
          <Link href="/notifications" className="block rounded px-2 py-1 text-center text-2xs text-primary hover:bg-muted">
            View all notifications
          </Link>
        </div>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
