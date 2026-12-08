import { requirePermission, resolveReportStoreId } from '@/lib/auth/context';
import { fail } from '@/lib/http/api';
import { AppError } from '@/lib/errors/app-error';
import { recordExportAudit } from '@/lib/export/audit';
import { csvResponse, exportFilename } from '@/lib/export/csv';
import { getDateParam, getStringParam } from '@/lib/export/params';
import { courierReceivables } from '@/modules/reports/report-service';

/**
 * GET /api/export/cod?from=&to=&storeId=
 *
 * Cash the courier has collected from customers and not yet settled to us, one row per order,
 * oldest first. Store scope is resolved server-side and every export is audited.
 */
export const dynamic = 'force-dynamic';

const MAX_ROWS = 20_000;

export async function GET(request: Request) {
  let route = 'GET /api/export/cod';
  try {
    const session = await requirePermission('reports.export');
    const url = new URL(request.url);
    const from = getDateParam(url, 'from', new Date('2000-01-01T00:00:00'));
    const to = getDateParam(url, 'to', new Date(), { endOfDay: true });
    const storeId = resolveReportStoreId(session, getStringParam(url, 'storeId'));
    if (to < from) throw AppError.validation('The end date must not be before the start date.');

    const report = await courierReceivables({ from, to, storeId });
    route = `GET /api/export/cod (${report.rows.length} rows)`;
    if (report.rows.length > MAX_ROWS) {
      throw AppError.validation(
        `This export covers ${report.rows.length.toLocaleString()} orders, above the ${MAX_ROWS.toLocaleString()}-row limit. Settle some of them first or narrow the date range.`,
      );
    }

    const rows: Array<Array<string | number | null>> = [
      ['Order number', 'Delivered', 'Customer', 'Store', 'Tracking code', 'Courier status', 'Gross collected', 'COD fee', 'Net expected'],
    ];
    for (const order of report.rows) {
      rows.push([
        order.orderNumber,
        order.deliveredAt ? order.deliveredAt.toISOString().slice(0, 10) : '',
        order.customerName,
        order.store?.name ?? '',
        order.consignment?.trackingCode ?? '',
        order.consignment?.providerStatus ?? '',
        order.grandTotal.toFixed(2),
        order.codCharge.toFixed(2),
        order.netExpected.toFixed(2),
      ]);
    }
    rows.push([]);
    rows.push(['Total', '', '', '', '', '', report.grossTotal.toFixed(2), '', report.expectedNet.toFixed(2)]);

    await recordExportAudit(session, { report: 'cod', rowCount: report.rows.length, from, to, storeId });

    return csvResponse(exportFilename('cod-receivable', from, to, storeId ? storeId.slice(-6) : undefined), rows);
  } catch (error) {
    return fail(error, { route, userId: null });
  }
}
