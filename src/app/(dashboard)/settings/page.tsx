import type { Metadata } from 'next';
import Link from 'next/link';
import { Bell, KeyRound, Settings as SettingsIcon } from 'lucide-react';
import { PageHeader } from '@/components/shared/page-header';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Alert } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { SettingsForm } from './settings-form';
import { requirePermission, hasPermission } from '@/lib/auth/context';
import { resolveAllSettings } from '@/lib/settings/settings-service';
import { SETTING_DEFINITIONS, SETTING_GROUPS } from '@/lib/settings/catalogue';
import { env } from '@/lib/config/env';
import { prisma } from '@/lib/db/prisma';

export const metadata: Metadata = { title: 'Settings' };
export const dynamic = 'force-dynamic';

export default async function SettingsPage() {
  const session = await requirePermission('settings.business');

  const [resolved, counts] = await Promise.all([
    resolveAllSettings(),
    Promise.all([
      prisma.store.count(),
      prisma.role.count(),
      prisma.user.count(),
      prisma.account.count(),
      prisma.businessSetting.count(),
    ]),
  ]);

  const valueMap = new Map(resolved.map((setting) => [setting.key, setting]));
  const groups = SETTING_GROUPS.map((group) => ({
    group,
    settings: SETTING_DEFINITIONS.filter((definition) => definition.group === group).map((definition) => ({
      ...definition,
      value: valueMap.get(definition.key)?.value ?? definition.defaultValue,
      isDefault: valueMap.get(definition.key)?.isDefault ?? true,
    })),
  }));

  const [stores, roles, users, accounts, settingsRows] = counts;

  return (
    <div className="space-y-4">
      <PageHeader
        title="Settings"
        description="Operational policy that does not need a deploy. Every change is written to the audit trail with the previous value."
        breadcrumbs={[{ label: 'Dashboard', href: '/dashboard' }, { label: 'Settings' }]}
      />

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Card>
          <CardContent className="p-4">
            <p className="text-xs text-muted-foreground">Stores</p>
            <p className="mt-1 text-lg font-semibold tabular">{stores}</p>
            <Link href="/stores" className="text-2xs text-primary hover:underline">
              Manage stores →
            </Link>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <p className="text-xs text-muted-foreground">Users / roles</p>
            <p className="mt-1 text-lg font-semibold tabular">
              {users} / {roles}
            </p>
            <Link href="/users" className="text-2xs text-primary hover:underline">
              Staff & roles →
            </Link>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <p className="text-xs text-muted-foreground">Chart of accounts</p>
            <p className="mt-1 text-lg font-semibold tabular">{accounts}</p>
            <Link href="/accounting/accounts" className="text-2xs text-primary hover:underline">
              Accounts →
            </Link>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <p className="text-xs text-muted-foreground">Settings stored</p>
            <p className="mt-1 text-lg font-semibold tabular">
              {settingsRows} / {SETTING_DEFINITIONS.length}
            </p>
            <p className="text-2xs text-muted-foreground">unset keys use the shipped default</p>
          </CardContent>
        </Card>
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        <div className="space-y-4 lg:col-span-2">
          <SettingsForm groups={groups} canEdit={hasPermission(session, 'settings.business')} />
        </div>

        <div className="space-y-4">
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-1.5 text-sm">
                <KeyRound className="size-4" /> Environment
              </CardTitle>
              <CardDescription>Read-only — set in the host environment, never in the database.</CardDescription>
            </CardHeader>
            <CardContent className="space-y-1.5 text-xs">
              <Row label="Node env" value={env.nodeEnv} />
              <Row label="App URL" value={env.appUrl} />
              <Row label="Currency" value={env.currency} />
              <Row label="Timezone" value={env.timezone} />
              <Row
                label="Steadfast"
                value={
                  <Badge variant={env.steadfast.enabled && env.steadfast.apiKey ? 'success' : 'muted'}>
                    {env.steadfast.enabled && env.steadfast.apiKey ? 'configured' : 'not configured'}
                  </Badge>
                }
              />
              <Row label="Media driver" value={env.media.driver} />
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-1.5 text-sm">
                <Bell className="size-4" /> Your account
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-2 text-xs">
              <p className="text-muted-foreground">{session.user.email}</p>
              <Button asChild variant="outline" size="sm" className="w-full">
                <Link href="/account/password">Change password</Link>
              </Button>
              <Button asChild variant="ghost" size="sm" className="w-full">
                <Link href="/notifications">Notifications</Link>
              </Button>
            </CardContent>
          </Card>

          <Alert variant="warning" title="Changing policy is not retroactive">
            Turning off negative stock or shortening the return window affects new operations only. Historic documents are never rewritten.
          </Alert>
        </div>
      </div>

      <Card>
        <CardContent className="flex items-center gap-2 p-3 text-2xs text-muted-foreground">
          <SettingsIcon className="size-4 shrink-0" />
          Settings are declared in code and stored per key — an attacker cannot invent a setting, and an unfamiliar key is rejected on save.
        </CardContent>
      </Card>
    </div>
  );
}

function Row({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-2">
      <span className="text-muted-foreground">{label}</span>
      <span className="truncate font-medium">{value}</span>
    </div>
  );
}
