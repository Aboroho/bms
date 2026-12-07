import type { Metadata } from 'next';
import Link from 'next/link';
import { ShieldCheck, UserCog } from 'lucide-react';
import { PageHeader } from '@/components/shared/page-header';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { EmptyState } from '@/components/ui/empty-state';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { UsersManager } from './users-manager';
import { requirePermission, hasPermission } from '@/lib/auth/context';
import { prisma } from '@/lib/db/prisma';
import { formatStamp } from '@/lib/formatting/date';

export const metadata: Metadata = { title: 'Staff & roles' };
export const dynamic = 'force-dynamic';

export default async function UsersPage() {
  const session = await requirePermission('users.view');
  const canManage = hasPermission(session, 'users.manage');

  const [users, roles, stores] = await Promise.all([
    prisma.user.findMany({
      orderBy: [{ status: 'asc' }, { name: 'asc' }],
      include: {
        roles: { include: { role: { select: { id: true, code: true, name: true } } } },
        storeAccess: { include: { store: { select: { id: true, code: true, name: true } } } },
      },
    }),
    prisma.role.findMany({ orderBy: { code: 'asc' }, select: { id: true, code: true, name: true, isSystem: true } }),
    prisma.store.findMany({ orderBy: { code: 'asc' }, select: { id: true, code: true, name: true } }),
  ]);

  return (
    <div className="space-y-4">
      <PageHeader
        title="Staff & roles"
        description="Access is the intersection of role permissions and store access. A user with no store sees no stock."
        breadcrumbs={[{ label: 'Dashboard', href: '/dashboard' }, { label: 'Staff & roles' }]}
        actions={
          <>
            <Button asChild variant="outline" size="sm">
              <Link href="/users/roles">
                <ShieldCheck className="size-4" /> Roles & permissions
              </Link>
            </Button>
            {canManage ? (
              <UsersManager.Toolbar
                roles={roles.map((role) => ({ id: role.id, code: role.code, name: role.name, isSystem: role.isSystem }))}
                stores={stores}
                canResetPassword={hasPermission(session, 'users.reset_password')}
                currentUserId={session.user.id}
              />
            ) : null}
          </>
        }
      />

      <Card>
        {users.length === 0 ? (
          <EmptyState icon={UserCog} title="No users" description="Create a user and assign a role to give them access." />
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>User</TableHead>
                <TableHead>Roles</TableHead>
                <TableHead>Store access</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>Last login</TableHead>
                <TableHead className="text-right">Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {users.map((user) => (
                <TableRow key={user.id}>
                  <TableCell>
                    <p className="text-sm font-medium">
                      {user.name}
                      {user.id === session.user.id ? <span className="ml-1 text-2xs text-muted-foreground">(you)</span> : null}
                    </p>
                    <p className="text-2xs text-muted-foreground">{user.email}</p>
                    {user.mustChangePass ? <Badge variant="warning" className="mt-0.5">must change password</Badge> : null}
                  </TableCell>
                  <TableCell className="space-x-1">
                    {user.roles.map((entry) => (
                      <Badge key={entry.role.id} variant="muted">
                        {entry.role.name}
                      </Badge>
                    ))}
                    {user.roles.length === 0 ? <span className="text-2xs text-destructive">no role — no access</span> : null}
                  </TableCell>
                  <TableCell className="text-2xs text-muted-foreground">
                    {user.storeAccess.length === 0
                      ? '—'
                      : user.storeAccess.map((access) => access.store.code).join(', ')}
                  </TableCell>
                  <TableCell>
                    <Badge variant={user.status === 'ACTIVE' ? 'success' : user.status === 'SUSPENDED' ? 'warning' : 'destructive'}>
                      {user.status.toLowerCase()}
                    </Badge>
                    {user.lockedUntil && user.lockedUntil > new Date() ? (
                      <p className="text-2xs text-destructive">locked until {formatStamp(user.lockedUntil)}</p>
                    ) : null}
                  </TableCell>
                  <TableCell className="whitespace-nowrap text-2xs text-muted-foreground">
                    {user.lastLoginAt ? formatStamp(user.lastLoginAt) : 'never'}
                  </TableCell>
                  <TableCell className="text-right">
                    {canManage ? (
                      <UsersManager.RowActions
                        user={{
                          id: user.id,
                          name: user.name,
                          email: user.email,
                          phone: user.phone,
                          status: user.status,
                          roleIds: user.roles.map((entry) => entry.role.id),
                          storeIds: user.storeAccess.map((access) => access.store.id),
                          defaultStoreId: user.defaultStoreId,
                          isSelf: user.id === session.user.id,
                        }}
                        roles={roles.map((role) => ({ id: role.id, code: role.code, name: role.name, isSystem: role.isSystem }))}
                        stores={stores}
                        canResetPassword={hasPermission(session, 'users.reset_password')}
                      />
                    ) : null}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </Card>
    </div>
  );
}
