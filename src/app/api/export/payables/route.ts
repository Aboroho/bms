import { requirePermission, resolveReportStoreId } from '@/lib/auth/context';
import { fail } from '@/lib/http/api';
import { recordExportAudit } from '@/lib/export/audit';
import { csvResponse, exportFilename } from '@/lib/export/csv';
import { getStringParam } from '@/lib/export/params';
import { supplierPayables } from '@/modules/reports/report-service';

/**
 * GET /api/export/payables?storeId=
 *
 * What the business owes suppliers: committed purchases less payments, plus opening balances
 * only in an all-store view. Supplier opening balances are not assigned to individual stores.
 */
export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  let route = 'GET /api/export/payables';
  try {
    const session = await requirePermission('reports.export');
    const url = new URL(request.url);
    const storeId = resolveReportStoreId(session, getStringParam(url, 'storeId'));
    const storeIds = storeId ? [storeId] : undefined;
    const report = await supplierPayables({ storeIds, includeOpeningBalances: !storeIds });
    route = `GET /api/export/payables (${report.rows.length} rows)`;

    const rows: Array<Array<string | number | null>> = [
      ['Supplier', 'Phone', 'Billed (committed purchases)', 'Paid', 'Purchase outstanding', 'Opening balance', 'Total outstanding'],
    ];
    for (const row of report.rows) {
      rows.push([
        row.supplier,
        row.phone,
        row.billed.toFixed(2),
        row.paid.toFixed(2),
        row.outstanding.toFixed(2),
        row.opening.toFixed(2),
        row.totalOutstanding.toFixed(2),
      ]);
    }
    rows.push([]);
    rows.push(['Total payable', '', '', '', '', '', report.total.toFixed(2)]);

    const now = new Date();
    await recordExportAudit(session, { report: 'payables', rowCount: report.rows.length, from: now, to: now, storeId });

    return csvResponse(exportFilename('payables', now, now, storeId ? storeId.slice(-6) : undefined), rows);
  } catch (error) {
    return fail(error, { route, userId: null });
  }
}
