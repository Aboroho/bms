import 'server-only';
import { PageHeader } from '@/components/shared/page-header';
import { ReportRange } from '@/components/reports/report-range';
import { requirePermission, resolveReportStoreId } from '@/lib/auth/context';
import { AppError } from '@/lib/errors/app-error';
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

  const parseDate = (value: string | undefined, key: string, endOfDay: boolean, fallback: Date) => {
    if (!value) return fallback;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) throw AppError.validation(`"${key}" must be a date in YYYY-MM-DD form.`);
    const parsed = new Date(`${value}T${endOfDay ? '23:59:59.999' : '00:00:00.000'}`);
    if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== value) {
      throw AppError.validation(`"${key}" is not a valid date.`);
    }
    return parsed;
  };
  const from = parseDate(fromParam, 'from', false, new Date(now.getFullYear(), now.getMonth(), 1));
  const to = parseDate(toParam, 'to', true, now);
  if (to < from) throw AppError.validation('The end date must not be before the start date.');

  const storeId = resolveReportStoreId(session, requestedStore);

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
    canAccessAllStores: session.canAccessAllStores,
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
  showDates = true,
}: {
  title: string;
  description: string;
  breadcrumbs: Array<{ label: string; href?: string }>;
  range: { from: string; to: string; storeId: string | null; stores: Array<{ id: string; code: string; name: string }>; canAccessAllStores: boolean };
  exportHref?: string;
  canExport?: boolean;
  showDates?: boolean;
}) {
  return (
    <>
      <PageHeader title={title} description={description} breadcrumbs={breadcrumbs} />
      <ReportRange
        from={range.from}
        to={range.to}
        storeId={range.storeId ?? ''}
        stores={range.stores}
        allowAllStores={range.canAccessAllStores}
        showDates={showDates}
        exportHref={exportHref}
        canExport={canExport}
      />
    </>
  );
}
