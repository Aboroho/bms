import type { Metadata } from 'next';
import Link from 'next/link';
import { History } from 'lucide-react';
import { PageHeader } from '@/components/shared/page-header';
import { SearchInput } from '@/components/shared/search-input';
import { FilterSelect } from '@/components/shared/filter-select';
import { Pagination } from '@/components/shared/pagination';
import { Badge } from '@/components/ui/badge';
import { Card } from '@/components/ui/card';
import { EmptyState } from '@/components/ui/empty-state';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { requirePermission } from '@/lib/auth/context';
import { prisma } from '@/lib/db/prisma';
import { DEFAULT_PAGE_SIZE, getInt, getString, pageToSkip } from '@/lib/http/params';
import { formatStamp } from '@/lib/formatting/date';

export const metadata: Metadata = { title: 'Audit trail' };
export const dynamic = 'force-dynamic';

export default async function AuditPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await requirePermission('audit.view');
  const params = await searchParams;
  const page = getInt(params, 'page', 1, { min: 1 });
  const query = getString(params, 'q');
  const action = getString(params, 'action');

  const where = {
    ...(action ? { action: { startsWith: action } } : {}),
    ...(query
      ? {
          OR: [
            { summary: { contains: query } },
            { userEmail: { contains: query } },
            { entityType: { contains: query } },
            { entityId: { contains: query } },
          ],
        }
      : {}),
  };

  const [total, entries, actionGroups] = await Promise.all([
    prisma.auditLog.count({ where }),
    prisma.auditLog.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      skip: pageToSkip(page, DEFAULT_PAGE_SIZE),
      take: DEFAULT_PAGE_SIZE,
      include: { user: { select: { name: true } } },
    }),
    prisma.auditLog.groupBy({ by: ['action'], _count: { _all: true }, orderBy: { _count: { action: 'desc' } }, take: 30 }),
  ]);

  return (
    <div className="space-y-4">
      <PageHeader
        title="Audit trail"
        description="Every consequential change is recorded with who, when and why. Entries cannot be edited or deleted from the app."
        breadcrumbs={[{ label: 'Dashboard', href: '/dashboard' }, { label: 'Audit trail' }]}
      />

      <Card>
        <div className="flex flex-wrap items-center gap-2 border-b p-3">
          <SearchInput placeholder="Summary, user, entity…" className="w-full sm:w-64" />
          <FilterSelect
            paramName="action"
            placeholder="All actions"
            options={actionGroups.map((group) => ({ value: group.action, label: `${group.action} (${group._count._all})` }))}
            className="w-[220px]"
          />
          <span className="ml-auto text-xs text-muted-foreground">{total.toLocaleString()} entries</span>
        </div>

        {entries.length === 0 ? (
          <EmptyState icon={History} title="No audit entries" description="Actions appear here as staff make changes." />
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>When</TableHead>
                <TableHead>Who</TableHead>
                <TableHead>Action</TableHead>
                <TableHead>Summary</TableHead>
                <TableHead>Entity</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {entries.map((entry) => (
                <TableRow key={entry.id.toString()}>
                  <TableCell className="whitespace-nowrap text-2xs text-muted-foreground">{formatStamp(entry.createdAt)}</TableCell>
                  <TableCell className="max-w-[140px]">
                    <p className="truncate text-xs">{entry.user?.name ?? entry.userEmail ?? 'system'}</p>
                    {entry.ipAddress ? <p className="text-2xs text-muted-foreground">{entry.ipAddress}</p> : null}
                  </TableCell>
                  <TableCell>
                    <Badge variant="muted" className="font-mono text-2xs">
                      {entry.action}
                    </Badge>
                  </TableCell>
                  <TableCell className="max-w-[420px] text-xs">{entry.summary}</TableCell>
                  <TableCell className="text-2xs text-muted-foreground">
                    {entry.entityType}
                    {entry.entityId ? <span className="block truncate font-mono">{entry.entityId.slice(0, 12)}</span> : null}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}

        {entries.length > 0 ? (
          <Pagination
            page={page}
            pageCount={Math.max(1, Math.ceil(total / DEFAULT_PAGE_SIZE))}
            total={total}
            pageSize={DEFAULT_PAGE_SIZE}
            basePath="/audit"
            searchParams={{ q: query, action }}
          />
        ) : null}
      </Card>
      <p className="text-2xs text-muted-foreground">
        Looking for a specific order? Its status history is on the{' '}
        <Link href="/orders" className="text-primary hover:underline">
          order page
        </Link>
        , not here — the audit trail records administrative actions.
      </p>
    </div>
  );
}
