import 'server-only';
import { PageHeader } from '@/components/shared/page-header';
import { ReportRange } from '@/components/reports/report-range';
import { requirePermission } from '@/lib/auth/context';
import { prisma } from '@/lib/db/prisma';
import { getString } from '@/lib/http/params';

/**
 * Shared server helper: resolves the date range and store filter for a report page,
 * enforcing store access. Reports are read-only, so the range is the only input.
 *
 * The permission check lives here rather than in each page: every financial report goes through
 * this function, so a new report cannot be published without the gate. Being signed in is not
 * the same as being allowed to read the profit and loss.
 */
export async function prepareReport(params: Record<string, string | string[] | undefined>) {
  const session = await requirePermission('reports.view');
  const now = new Date();
  const fromParam = getString(params, 'from');
  const toParam = getString(params, 'to');
  const requestedStore = getString(params, 'storeId');

  const from = fromParam ? new Date(`${fromParam}T00:00:00`) : new Date(now.getFullYear(), now.getMonth(), 1);
  const to = toParam ? new Date(`${toParam}T23:59:59.999`) : now;

  let storeId: string | null = requestedStore || null;
  if (!session.canAccessAllStores) {
    storeId = requestedStore && session.accessibleStoreIds.includes(requestedStore) ? requestedStore : (session.accessibleStoreIds[0] ?? null);
  }

  const stores = await prisma.store.findMany({
    where: session.canAccessAllStores ? { isActive: true } : { id: { in: session.accessibleStoreIds } },
    orderBy: { code: 'asc' },
    select: { id: true, code: true, name: true },
  });

  return {
    session,
    from,
    to,
    storeId,
    stores,
    fromValue: fromParam || from.toISOString().slice(0, 10),
    toValue: toParam || to.toISOString().slice(0, 10),
  };
}

export function ReportPageHeader({
  title,
  description,
  breadcrumbs,
  range,
  exportHref,
  canExport,
}: {
  title: string;
  description: string;
  breadcrumbs: Array<{ label: string; href?: string }>;
  range: { from: string; to: string; storeId: string | null; stores: Array<{ id: string; code: string; name: string }> };
  exportHref?: string;
  canExport?: boolean;
}) {
  return (
    <>
      <PageHeader title={title} description={description} breadcrumbs={breadcrumbs} />
      <ReportRange
        from={range.from}
        to={range.to}
        storeId={range.storeId ?? ''}
        stores={range.stores}
        exportHref={exportHref}
        canExport={canExport}
      />
    </>
  );
}
