import type { Metadata } from 'next';
import { Activity, CheckCircle2, CircleAlert, Database, Truck, Workflow } from 'lucide-react';
import { PageHeader } from '@/components/shared/page-header';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { requirePermission } from '@/lib/auth/context';
import { prisma } from '@/lib/db/prisma';
import { isSteadfastConfigured } from '@/server/integrations/steadfast/adapter';
import { formatStamp } from '@/lib/formatting/date';

export const metadata: Metadata = { title: 'System health' };
export const dynamic = 'force-dynamic';

export default async function SystemHealthPage() {
  await requirePermission('jobs.view');
  let databaseOk = false;
  try {
    await prisma.$queryRaw`SELECT 1`;
    databaseOk = true;
  } catch {
    databaseOk = false;
  }

  const [lastCourierSync, failedJobs] = databaseOk
    ? await Promise.all([
        prisma.jobRun.findFirst({ where: { jobName: { contains: 'courier' }, status: 'SUCCESS' }, orderBy: { finishedAt: 'desc' }, select: { finishedAt: true, jobName: true } }),
        prisma.jobRun.count({ where: { status: 'FAILED', startedAt: { gte: new Date(Date.now() - 7 * 86_400_000) } } }),
      ])
    : [null, 0];

  const checks = [
    { title: 'Application', value: 'Available', ok: true, icon: Activity, note: 'Dashboard request is being served.' },
    { title: 'Database', value: databaseOk ? 'Connected' : 'Unavailable', ok: databaseOk, icon: Database, note: databaseOk ? 'Read-only connectivity check completed.' : 'Database connectivity check failed.' },
    { title: 'Steadfast', value: isSteadfastConfigured() ? 'Configured' : 'Not configured', ok: isSteadfastConfigured(), icon: Truck, note: 'Credentials are never displayed here.' },
    { title: 'Failed jobs (7 days)', value: String(failedJobs), ok: failedJobs === 0, icon: Workflow, note: lastCourierSync?.finishedAt ? `Last successful courier sync: ${formatStamp(lastCourierSync.finishedAt)}.` : 'No successful courier status sync recorded yet.' },
  ];

  return (
    <div className="space-y-4">
      <PageHeader title="System health" description="Operational checks without exposing credentials or internal secrets." breadcrumbs={[{ label: 'Administration', href: '/settings' }, { label: 'System health' }]} />
      <div className="grid gap-3 md:grid-cols-2">
        {checks.map(({ title, value, ok, icon: Icon, note }) => (
          <Card key={title}>
            <CardHeader className="flex-row items-center justify-between space-y-0">
              <div className="space-y-1"><CardTitle className="text-sm">{title}</CardTitle><CardDescription>{note}</CardDescription></div>
              <Icon className="size-4 text-muted-foreground" />
            </CardHeader>
            <CardContent className="flex items-center gap-2">
              {ok ? <CheckCircle2 className="size-4 text-success" /> : <CircleAlert className="size-4 text-warning" />}
              <span className="font-semibold">{value}</span>
              <Badge variant={ok ? 'success' : 'warning'}>{ok ? 'OK' : 'Review'}</Badge>
            </CardContent>
          </Card>
        ))}
      </div>
    </div>
  );
}
