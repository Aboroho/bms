import { requirePermission, assertStoreAccess } from '@/lib/auth/context';
import { fail } from '@/lib/http/api';
import { AppError } from '@/lib/errors/app-error';
import { recordExportAudit } from '@/lib/export/audit';
import { csvResponse, exportFilename } from '@/lib/export/csv';
import { getDateParam, getStringParam } from '@/lib/export/params';
import { salesReportOrders } from '@/modules/reports/report-service';

/**
 * GET /api/export/sales?from=YYYY-MM-DD&to=YYYY-MM-DD&storeId=&groupBy=
 *
 * Downloads the sales report as CSV. Rows are the same order set the screen renders, at
 * order-level detail (the screen groups them). Amounts are the ledger's own decimal strings.
 *
 * Permission: `reports.export`. Every export is audited — a spreadsheet of customer names and
 * phone numbers leaving the system is an event an owner should be able to see later.
 */
export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  let route = 'GET /api/export/sales';
  try {
    const session = await requirePermission('reports.export');
    const url = new URL(request.url);

    const from = getDateParam(url, 'from', new Date(new Date().getFullYear(), new Date().getMonth(), 1));
    const to = getDateParam(url, 'to', new Date(), { endOfDay: true });
    const storeId = getStringParam(url, 'storeId');
    if (storeId) assertStoreAccess(session, storeId);
    if (to < from) throw AppError.validation('The end date must not be before the start date.');

    // Defensive cap: an unbounded export is how a shared-hosting account runs out of memory.
    const MAX_ROWS = 20_000;
    const orders = await salesReportOrders({ from, to, storeId: storeId ?? null });
    route = `GET /api/export/sales (${orders.length} rows)`;
    if (orders.length > MAX_ROWS) {
      throw AppError.validation(
        `This range covers ${orders.length.toLocaleString()} orders, above the ${MAX_ROWS.toLocaleString()}-row export limit. Narrow the date range or the store filter.`,
      );
    }

    const rows: Array<Array<string | number | null>> = [
      [
        'Order number',
        'Delivered at',
        'Store',
        'Channel',
        'Customer',
        'Order type',
        'Payment status',
        'Recognised sales',
        'COGS',
        'Gross profit',
        'Delivery charge',
        'Refunded',
        'Grand total',
      ],
    ];

    for (const order of orders) {
      rows.push([
        order.orderNumber,
        order.deliveredAt ? order.deliveredAt.toISOString() : '',
        order.store?.name ?? '',
        order.salesChannel?.name ?? '',
        order.customerName,
        order.orderType,
        order.paymentStatus,
        order.recognisedSales.toFixed(2),
        order.cogsTotal.toFixed(2),
        order.recognisedSales.minus(order.cogsTotal).toFixed(2),
        order.deliveryCharge.toFixed(2),
        order.refundedTotal.toFixed(2),
        order.grandTotal.toFixed(2),
      ]);
    }

    await recordExportAudit(session, {
      report: 'sales',
      rowCount: orders.length,
      from,
      to,
      storeId: storeId ?? null,
    });

    return csvResponse(exportFilename('sales', from, to, storeId ? storeId.slice(-6) : undefined), rows);
  } catch (error) {
    return fail(error, { route, userId: null });
  }
}
