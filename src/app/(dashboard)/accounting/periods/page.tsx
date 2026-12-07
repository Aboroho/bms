import type { Metadata } from 'next';
import { PageHeader } from '@/components/shared/page-header';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Alert } from '@/components/ui/alert';
import { PeriodsManager } from './periods-manager';
import { requirePermission, hasPermission } from '@/lib/auth/context';
import { prisma } from '@/lib/db/prisma';
import { formatDate, formatStamp } from '@/lib/formatting/date';

export const metadata: Metadata = { title: 'Accounting periods' };
export const dynamic = 'force-dynamic';

export default async function PeriodsPage() {
  const session = await requirePermission('accounting.view');

  const periods = await prisma.accountingPeriod.findMany({
    orderBy: { startDate: 'desc' },
    include: { _count: { select: { journals: true } } },
  });

  return (
    <div className="space-y-4">
      <PageHeader
        title="Accounting periods"
        description="Lock a period once it is reported on. Locked periods reject new postings dated inside them."
        breadcrumbs={[{ label: 'Accounting', href: '/accounting' }, { label: 'Periods' }]}
        actions={<PeriodsManager.Toolbar canManage={hasPermission(session, 'accounting.periods')} />}
      />

      <Alert variant="info" title="Closing is one-way">
        A closed period cannot be reopened. If something was missed, create the next period and post an adjusting entry there — that is what
        auditors expect to see.
      </Alert>

      <Card>
        <CardHeader>
          <CardTitle>Periods</CardTitle>
          <CardDescription>{periods.length} defined</CardDescription>
        </CardHeader>
        <CardContent className="px-0 pb-0">
          {periods.length === 0 ? (
            <p className="px-4 pb-4 text-xs text-muted-foreground">
              No periods yet — postings are accepted for any date. Create a period per month once you start closing.
            </p>
          ) : (
            <PeriodsManager.Table
              canManage={hasPermission(session, 'accounting.periods')}
              periods={periods.map((period) => ({
                id: period.id,
                name: period.name,
                startDate: formatDate(period.startDate),
                endDate: formatDate(period.endDate),
                status: period.status,
                journalCount: period._count.journals,
                lockedAt: period.lockedAt ? formatStamp(period.lockedAt) : null,
                reopenReason: period.reopenReason,
              }))}
            />
          )}
        </CardContent>
      </Card>
    </div>
  );
}
