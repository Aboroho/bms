import { requirePermission } from '@/lib/auth/context';
import { fail } from '@/lib/http/api';
import { recordExportAudit } from '@/lib/export/audit';
import { csvResponse, exportFilename } from '@/lib/export/csv';
import { supplierPayables } from '@/modules/reports/report-service';

/**
 * GET /api/export/payables
 *
 * What the shop owes each supplier: billed minus paid, plus the supplier's opening balance.
 * Draft and cancelled purchases are excluded by the service — a draft is not a debt.
 */
export const dynamic = 'force-dynamic';

export async function GET() {
  let route = 'GET /api/export/payables';
  try {
    const session = await requirePermission('reports.export');
    const report = await supplierPayables();
    route = `GET /api/export/payables (${report.rows.length} rows)`;

    const rows: Array<Array<string | number | null>> = [
      ['Supplier', 'Phone', 'Billed (non-draft)', 'Paid', 'Purchase outstanding', 'Opening balance', 'Total outstanding'],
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
    await recordExportAudit(session, { report: 'payables', rowCount: report.rows.length, from: now, to: now, storeId: null });

    return csvResponse(exportFilename('payables', now, now), rows);
  } catch (error) {
    return fail(error, { route, userId: null });
  }
}
