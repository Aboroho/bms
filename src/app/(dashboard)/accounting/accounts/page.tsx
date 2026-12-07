import type { Metadata } from 'next';
import { PageHeader } from '@/components/shared/page-header';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Alert } from '@/components/ui/alert';
import { AccountsManager } from './accounts-manager';
import { hasPermission, requirePermission } from '@/lib/auth/context';
import { prisma } from '@/lib/db/prisma';

export const metadata: Metadata = { title: 'Chart of accounts' };
export const dynamic = 'force-dynamic';

const TYPE_ORDER = ['ASSET', 'CONTRA_ASSET', 'LIABILITY', 'EQUITY', 'INCOME', 'CONTRA_INCOME', 'EXPENSE'] as const;

export default async function AccountsPage() {
  const session = await requirePermission('accounting.view');

  const accounts = await prisma.account.findMany({
    orderBy: { code: 'asc' },
    select: {
      id: true,
      code: true,
      name: true,
      type: true,
      normalBalance: true,
      parentId: true,
      isGroup: true,
      isSystem: true,
      isActive: true,
      description: true,
      _count: { select: { lines: true, children: true } },
    },
  });

  return (
    <div className="space-y-4">
      <PageHeader
        title="Chart of accounts"
        description="Every posting rule refers to a code here. System accounts cannot be deactivated or retyped."
        breadcrumbs={[{ label: 'Accounting', href: '/accounting' }, { label: 'Chart of accounts' }]}
        actions={
          <AccountsManager.Toolbar
            canManage={hasPermission(session, 'accounting.manage')}
            accounts={accounts.map((account) => ({ id: account.id, code: account.code, name: account.name, isGroup: account.isGroup }))}
          />
        }
      />

      {accounts.length === 0 ? (
        <Card>
          <CardHeader>
            <CardTitle>The ledger has no accounts yet</CardTitle>
            <CardDescription>Install the standard Bangladesh retail chart of accounts, then adjust it as needed.</CardDescription>
          </CardHeader>
          <CardContent>
            <Alert variant="warning" title="Ordering and purchasing cannot post until this exists">
              Delivery recognition writes to 1010 Cash, 1200 Inventory, 4xxx Sales and 5xxx expenses. Install the standard chart to
              enable those postings, or build your own to match.
            </Alert>
            <div className="mt-3">
              <AccountsManager.InstallButton />
            </div>
          </CardContent>
        </Card>
      ) : (
        <div className="space-y-4">
          {TYPE_ORDER.map((type) => {
            const rows = accounts.filter((account) => account.type === type);
            if (rows.length === 0) return null;
            return (
              <Card key={type}>
                <CardHeader className="flex-row items-center justify-between space-y-0">
                  <div>
                    <CardTitle className="text-sm">{type.replaceAll('_', ' ').toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase())}</CardTitle>
                    <CardDescription>{rows.length} account(s)</CardDescription>
                  </div>
                </CardHeader>
                <CardContent className="px-0 pb-0">
                  <AccountsManager.Table
                    accounts={rows.map((account) => ({
                      id: account.id,
                      code: account.code,
                      name: account.name,
                      parentId: account.parentId,
                      isGroup: account.isGroup,
                      isSystem: account.isSystem,
                      isActive: account.isActive,
                      normalBalance: account.normalBalance,
                      description: account.description,
                      lineCount: account._count.lines,
                      childCount: account._count.children,
                    }))}
                    canManage={hasPermission(session, 'accounting.manage')}
                  />
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}
    </div>
  );
}
