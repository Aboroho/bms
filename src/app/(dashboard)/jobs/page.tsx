import type { Metadata } from 'next';
import { Workflow } from 'lucide-react';
import { PageHeader } from '@/components/shared/page-header';
import { Pagination } from '@/components/shared/pagination';
import { StatusBadge, Badge } from '@/components/ui/badge';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { EmptyState } from '@/components/ui/empty-state';
import { Alert } from '@/components/ui/alert';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { JobsRunner } from './jobs-runner';
import { requirePermission, hasPermission } from '@/lib/auth/context';
import { prisma } from '@/lib/db/prisma';
import { DEFAULT_PAGE_SIZE, getInt, pageToSkip } from '@/lib/http/params';
import { formatStamp } from '@/lib/formatting/date';
import { JOB_NAMES, JOB_REGISTRY } from '@/server/jobs/jobs';

export const metadata: Metadata = { title: 'Background jobs' };
export const dynamic = 'force-dynamic';

export default async function JobsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const session = await requirePermission('jobs.view');
  const params = await searchParams;
  const page = getInt(params, 'page', 1, { min: 1 });

  const [total, runs, locks] = await Promise.all([
    prisma.jobRun.count(),
    prisma.jobRun.findMany({
      orderBy: { startedAt: 'desc' },
      skip: pageToSkip(page, DEFAULT_PAGE_SIZE),
      take: DEFAULT_PAGE_SIZE,
      include: { actor: { select: { name: true } } },
    }),
    prisma.jobLock.findMany({ where: { lockedUntil: { gt: new Date() } } }),
  ]);

  const lockedNames = new Set(locks.map((lock) => lock.name));

  return (
    <div className="space-y-4">
      <PageHeader
        title="Background jobs"
        description="Courier sync, payment import, held-order allocation and housekeeping. Each job takes a database lock so overlapping runs are skipped."
        breadcrumbs={[{ label: 'Dashboard', href: '/dashboard' }, { label: 'Jobs' }]}
      />

      <Alert variant="info" title="Scheduled by cron, guarded by a lock">
        The scheduler calls <code className="rounded bg-muted px-1 font-mono text-2xs">POST /api/jobs/&lt;job&gt;</code> with the CRON_SECRET. A manual run
        below uses the same path, so it can never double-process alongside a scheduled run.
      </Alert>

      <Card>
        <CardHeader>
          <CardTitle>Registered jobs</CardTitle>
          <CardDescription>{JOB_NAMES.length} jobs</CardDescription>
        </CardHeader>
        <CardContent className="space-y-2">
          {JOB_NAMES.map((name) => (
            <div key={name} className="flex flex-wrap items-center justify-between gap-2 rounded border p-2.5">
              <div>
                <p className="text-sm font-medium">{JOB_REGISTRY[name].label}</p>
                <p className="font-mono text-2xs text-muted-foreground">
                  {name} · {JOB_REGISTRY[name].schedule}
                </p>
              </div>
              {lockedNames.has(name) ? <Badge variant="warning">running now</Badge> : null}
              {hasPermission(session, 'jobs.run') ? <JobsRunner jobName={name} /> : null}
            </div>
          ))}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Run history</CardTitle>
          <CardDescription>{total.toLocaleString()} run(s) recorded</CardDescription>
        </CardHeader>
        <CardContent className="px-0 pb-0">
          {runs.length === 0 ? (
            <EmptyState icon={Workflow} title="No runs yet" description="History appears once the scheduler or a user triggers a job." />
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Started</TableHead>
                  <TableHead>Job</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead>Trigger</TableHead>
                  <TableHead className="text-right">Processed</TableHead>
                  <TableHead className="text-right">OK</TableHead>
                  <TableHead className="text-right">Failed</TableHead>
                  <TableHead className="text-right">Duration</TableHead>
                  <TableHead>Summary</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {runs.map((run) => (
                  <TableRow key={run.id}>
                    <TableCell className="whitespace-nowrap text-2xs text-muted-foreground">{formatStamp(run.startedAt)}</TableCell>
                    <TableCell className="text-xs">{run.jobName}</TableCell>
                    <TableCell>
                      <StatusBadge status={run.status} />
                    </TableCell>
                    <TableCell className="text-2xs text-muted-foreground">
                      {run.triggeredBy}
                      {run.actor ? ` · ${run.actor.name}` : ''}
                    </TableCell>
                    <TableCell className="text-right text-xs tabular">{run.processed}</TableCell>
                    <TableCell className="text-right text-xs tabular text-success">{run.succeeded}</TableCell>
                    <TableCell className="text-right text-xs tabular">
                      {run.failed > 0 ? <span className="font-medium text-destructive">{run.failed}</span> : 0}
                    </TableCell>
                    <TableCell className="text-right text-2xs tabular">{run.durationMs ? `${(run.durationMs / 1000).toFixed(1)}s` : '—'}</TableCell>
                    <TableCell className="max-w-[280px] truncate text-2xs text-muted-foreground">{run.errorMessage ?? run.summary ?? '—'}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
        {runs.length > 0 ? (
          <Pagination page={page} pageCount={Math.max(1, Math.ceil(total / DEFAULT_PAGE_SIZE))} total={total} pageSize={DEFAULT_PAGE_SIZE} basePath="/jobs" />
        ) : null}
      </Card>
    </div>
  );
}
