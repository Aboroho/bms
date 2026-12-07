import type { Metadata } from 'next';
import { PageHeader } from '@/components/shared/page-header';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { AccountForms } from './account-forms';
import { requireAuth } from '@/lib/auth/context';
import { prisma } from '@/lib/db/prisma';
import { formatStamp } from '@/lib/formatting/date';

export const metadata: Metadata = { title: 'Your account' };
export const dynamic = 'force-dynamic';

export default async function AccountPage() {
  const session = await requireAuth();

  const [user, stores, sessions] = await Promise.all([
    prisma.user.findUnique({
      where: { id: session.user.id },
      select: { id: true, name: true, email: true, phone: true, defaultStoreId: true, mustChangePass: true, lastLoginAt: true, createdAt: true },
    }),
    prisma.store.findMany({
      where: session.canAccessAllStores ? { isActive: true } : { id: { in: session.accessibleStoreIds } },
      orderBy: { code: 'asc' },
      select: { id: true, code: true, name: true },
    }),
    prisma.session.findMany({
      where: { userId: session.user.id },
      orderBy: { createdAt: 'desc' },
      select: { id: true, createdAt: true, expiresAt: true, ipAddress: true, userAgent: true },
    }),
  ]);

  if (!user) return null;

  return (
    <div className="space-y-4">
      <PageHeader
        title="Your account"
        description={`${user.email} · joined ${formatStamp(user.createdAt)}`}
        breadcrumbs={[{ label: 'Dashboard', href: '/dashboard' }, { label: 'Account' }]}
      />

      {user.mustChangePass ? (
        <div className="rounded-md border border-warning/40 bg-warning/5 p-3 text-xs">
          You are using a temporary password. Choose a new one below — you will be asked again at your next login until you do.
        </div>
      ) : null}

      <AccountForms
        profile={{ name: user.name, phone: user.phone, defaultStoreId: user.defaultStoreId }}
        stores={stores}
        roles={session.roles}
        lastLoginAt={user.lastLoginAt ? formatStamp(user.lastLoginAt) : null}
      />

      <Card>
        <CardHeader>
          <CardTitle>Active sessions</CardTitle>
          <CardDescription>
            {sessions.length} session(s). Changing your password or suspending the account signs everything out.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-2">
          {sessions.map((entry) => (
            <div key={entry.id} className="flex items-center justify-between gap-2 text-xs">
              <div className="min-w-0">
                <p className="truncate">
                  {entry.id === session.sessionId ? (
                    <Badge variant="success">this device</Badge>
                  ) : (
                    <span className="text-muted-foreground">{entry.ipAddress ?? 'unknown ip'}</span>
                  )}
                </p>
                <p className="truncate text-2xs text-muted-foreground">{entry.userAgent?.slice(0, 80) ?? 'unknown device'}</p>
              </div>
              <div className="shrink-0 text-right text-2xs text-muted-foreground">
                <p>started {formatStamp(entry.createdAt)}</p>
                <p>expires {formatStamp(entry.expiresAt)}</p>
              </div>
            </div>
          ))}
        </CardContent>
      </Card>
    </div>
  );
}
