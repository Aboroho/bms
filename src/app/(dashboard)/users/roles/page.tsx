import type { Metadata } from 'next';
import Link from 'next/link';
import { ArrowLeft } from 'lucide-react';
import { PageHeader } from '@/components/shared/page-header';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Alert } from '@/components/ui/alert';
import { RolesManager } from './roles-manager';
import { requirePermission, hasPermission } from '@/lib/auth/context';
import { prisma } from '@/lib/db/prisma';
import { PERMISSIONS } from '@/lib/permissions/catalogue';

export const metadata: Metadata = { title: 'Roles & permissions' };
export const dynamic = 'force-dynamic';

export default async function RolesPage() {
  const session = await requirePermission('roles.view');

  const roles = await prisma.role.findMany({
    orderBy: [{ isSystem: 'desc' }, { code: 'asc' }],
    include: {
      permissions: { include: { permission: { select: { code: true } } } },
      _count: { select: { users: true } },
    },
  });

  const permissionList = Object.entries(PERMISSIONS).map(([code, meta]) => ({
    code,
    module: meta.module,
    description: meta.description,
  }));

  return (
    <div className="space-y-4">
      <PageHeader
        title="Roles & permissions"
        description="A role is a named set of permissions. Users inherit the union of their roles."
        breadcrumbs={[{ label: 'Staff & roles', href: '/users' }, { label: 'Roles' }]}
        actions={
          <>
            {hasPermission(session, 'roles.manage') ? <RolesManager.Toolbar permissions={permissionList} /> : null}
            <Button asChild variant="ghost" size="sm">
              <Link href="/users">
                <ArrowLeft className="size-4" /> Back
              </Link>
            </Button>
          </>
        }
      />

      <Alert variant="info" title="Administrators bypass role checks">
        The ADMIN role implicitly holds every permission so nobody can lock themselves out of the system. Edits to ADMIN are therefore
        disabled — create a narrower role instead.
      </Alert>

      <div className="space-y-4">
        {roles.map((role) => (
          <Card key={role.id}>
            <CardHeader className="flex-row items-center justify-between space-y-0">
              <div>
                <CardTitle className="flex items-center gap-2 text-sm">
                  {role.name}
                  <span className="rounded bg-muted px-1 font-mono text-2xs text-muted-foreground">{role.code}</span>
                  {role.isSystem ? <span className="text-2xs text-warning">system</span> : null}
                </CardTitle>
                <CardDescription>
                  {role.description ?? '—'} · {role._count.users} user(s) · {role.permissions.length} permission(s)
                </CardDescription>
              </div>
              {hasPermission(session, 'roles.manage') && !role.isSystem ? (
                <RolesManager.EditButton
                  role={{
                    id: role.id,
                    code: role.code,
                    name: role.name,
                    description: role.description,
                    permissions: role.permissions.map((entry) => entry.permission.code),
                    isSystem: role.isSystem,
                  }}
                  permissions={permissionList}
                />
              ) : null}
            </CardHeader>
            <CardContent>
              <div className="flex flex-wrap gap-1">
                {role.permissions.length === 0 ? (
                  <span className="text-2xs text-destructive">No permissions — this role does nothing.</span>
                ) : (
                  role.permissions
                    .map((entry) => entry.permission.code)
                    .sort()
                    .map((code) => (
                      <span key={code} className="rounded border bg-muted/50 px-1.5 py-0.5 font-mono text-2xs">
                        {code}
                      </span>
                    ))
                )}
              </div>
            </CardContent>
          </Card>
        ))}
      </div>
    </div>
  );
}
