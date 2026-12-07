import type { Metadata } from 'next';
import Link from 'next/link';
import { Bell, CheckCheck } from 'lucide-react';
import { PageHeader } from '@/components/shared/page-header';
import { Badge } from '@/components/ui/badge';
import { Card } from '@/components/ui/card';
import { EmptyState } from '@/components/ui/empty-state';
import { NotificationsActions } from './notifications-actions';
import { requireAuth } from '@/lib/auth/context';
import { prisma } from '@/lib/db/prisma';
import { formatStamp } from '@/lib/formatting/date';

export const metadata: Metadata = { title: 'Notifications' };
export const dynamic = 'force-dynamic';

export default async function NotificationsPage() {
  const session = await requireAuth();

  const notifications = await prisma.notification.findMany({
    where: {
      OR: [{ userId: session.user.id }, { userId: null, roleCode: { in: session.roles.map((role) => role.code) } }],
    },
    orderBy: { createdAt: 'desc' },
    take: 100,
  });

  const unread = notifications.filter((notification) => !notification.isRead).length;

  return (
    <div className="space-y-4">
      <PageHeader
        title="Notifications"
        description={`${unread} unread · these are addressed to you personally or to one of your roles (${session.roles.map((role) => role.code).join(', ') || 'no roles'}).`}
        breadcrumbs={[{ label: 'Dashboard', href: '/dashboard' }, { label: 'Notifications' }]}
        actions={<NotificationsActions hasUnread={unread > 0} />}
      />

      <Card>
        {notifications.length === 0 ? (
          <EmptyState icon={Bell} title="Nothing to read" description="Operational alerts appear here — failed deliveries, returns awaiting inspection, low stock." />
        ) : (
          <div className="divide-y">
            {notifications.map((notification) => {
              const content = (
                <div className="flex items-start gap-3 px-4 py-3">
                  <span
                    className={`mt-1 size-1.5 shrink-0 rounded-full ${
                      notification.isRead
                        ? 'bg-transparent'
                        : notification.type === 'ACTION_REQUIRED' || notification.type === 'WARNING'
                          ? 'bg-warning'
                          : notification.type === 'ERROR'
                            ? 'bg-destructive'
                            : 'bg-primary'
                    }`}
                  />
                  <div className="min-w-0 flex-1">
                    <p className={`text-sm ${notification.isRead ? 'text-muted-foreground' : 'font-medium'}`}>{notification.title}</p>
                    {notification.message ? <p className="mt-0.5 text-xs text-muted-foreground">{notification.message}</p> : null}
                    <p className="mt-1 flex items-center gap-2 text-2xs text-muted-foreground">
                      <span>{formatStamp(notification.createdAt)}</span>
                      {notification.roleCode ? <Badge variant="muted">{notification.roleCode}</Badge> : null}
                      <Badge
                        variant={
                          notification.type === 'ERROR'
                            ? 'destructive'
                            : notification.type === 'WARNING' || notification.type === 'ACTION_REQUIRED'
                              ? 'warning'
                              : 'muted'
                        }
                      >
                        {notification.type.replaceAll('_', ' ').toLowerCase()}
                      </Badge>
                    </p>
                  </div>
                  {notification.orderId ? <CheckCheck className="mt-1 hidden size-3.5 text-muted-foreground sm:block" /> : null}
                </div>
              );

              return (
                <div key={notification.id} className={notification.isRead ? 'opacity-70' : 'bg-primary/[0.02]'}>
                  {notification.link ? (
                    <Link href={notification.link} className="block hover:bg-accent">
                      {content}
                    </Link>
                  ) : (
                    content
                  )}
                </div>
              );
            })}
          </div>
        )}
      </Card>
    </div>
  );
}
