import { requirePermission, assertStoreAccess } from '@/lib/auth/context';
import { fail } from '@/lib/http/api';
import { AppError } from '@/lib/errors/app-error';
import { recordExportAudit } from '@/lib/export/audit';
import { csvResponse, exportFilename } from '@/lib/export/csv';
import { getDateParam, getStringParam } from '@/lib/export/params';
import { expenseReport } from '@/modules/reports/report-service';

/**
 * GET /api/export/expenses?from=&to=&storeId=
 *
 * One row per expense, plus a total footer — not the grouped summary the screen shows. The point
 * of an expense export is to hand it to an accountant who will re-group it themselves; giving them
 * only our grouping would hide the individual receipts.
 *
 * Amounts are written as the ledger's own decimal strings so nothing is re-rounded by a
 * spreadsheet.
 */
export const dynamic = 'force-dynamic';

const MAX_ROWS = 20_000;

export async function GET(request: Request) {
  let route = 'GET /api/export/expenses';
  try {
    const session = await requirePermission('reports.export');
    const url = new URL(request.url);

    const from = getDateParam(url, 'from', new Date(new Date().getFullYear(), new Date().getMonth(), 1));
    const to = getDateParam(url, 'to', new Date(), { endOfDay: true });
    const storeId = getStringParam(url, 'storeId');
    if (storeId) assertStoreAccess(session, storeId);
    if (to < from) throw AppError.validation('The end date must not be before the start date.');

    const report = await expenseReport({ from, to, storeId: storeId ?? null });
    route = `GET /api/export/expenses (${report.expenses.length} rows)`;
    if (report.expenses.length > MAX_ROWS) {
      throw AppError.validation(
        `This range covers ${report.expenses.length.toLocaleString()} expenses, above the ${MAX_ROWS.toLocaleString()}-row export limit. Narrow the date range or the store filter.`,
      );
    }

    const rows: Array<Array<string | number | null>> = [
      ['Date', 'Reference', 'Category', 'Account', 'Store', 'Supplier', 'Employee', 'Method', 'Amount', 'Description'],
    ];
    for (const expense of report.expenses) {
      rows.push([
        expense.expenseDate.toISOString().slice(0, 10),
        expense.reference,
        expense.category?.name ?? 'Uncategorised',
        expense.accountCode,
        expense.store?.name ?? '',
        expense.supplierId ?? '',
        expense.employeeId ?? '',
        expense.paymentMethod,
        expense.amount.toFixed(2),
        expense.description,
      ]);
    }
    rows.push([]);
    rows.push(['Total', '', '', '', '', '', '', '', report.total.toFixed(2), '']);

    await recordExportAudit(session, {
      report: 'expenses',
      rowCount: report.expenses.length,
      from,
      to,
      storeId: storeId ?? null,
    });

    return csvResponse(exportFilename('expenses', from, to), rows);
  } catch (error) {
    return fail(error, { route, userId: null });
  }
}
