import { requirePermission } from '@/lib/auth/context';
import { fail } from '@/lib/http/api';
import { AppError } from '@/lib/errors/app-error';
import { recordExportAudit } from '@/lib/export/audit';
import { csvResponse, exportFilename } from '@/lib/export/csv';
import { courierReceivables } from '@/modules/reports/report-service';

/**
 * GET /api/export/cod
 *
 * Cash the courier has collected from customers and not yet settled to us, one row per order,
 * oldest first. This is the statement an owner matches against the courier's own payout advice,
 * so the columns mirror that document: order, tracking code, delivery date, gross collected, the
 * COD fee, and the net we expect.
 */
export const dynamic = 'force-dynamic';

const MAX_ROWS = 20_000;

export async function GET() {
  let route = 'GET /api/export/cod';
  try {
    const session = await requirePermission('reports.export');
    const report = await courierReceivables();
    route = `GET /api/export/cod (${report.rows.length} rows)`;
    if (report.rows.length > MAX_ROWS) {
      throw AppError.validation(
        `This export covers ${report.rows.length.toLocaleString()} orders, above the ${MAX_ROWS.toLocaleString()}-row limit. Settle some of them first.`,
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

    const now = new Date();
    await recordExportAudit(session, { report: 'cod', rowCount: report.rows.length, from: now, to: now, storeId: null });

    return csvResponse(exportFilename('cod-receivable', now, now), rows);
  } catch (error) {
    return fail(error, { route, userId: null });
  }
}
