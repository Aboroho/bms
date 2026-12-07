import { requirePermission, assertStoreAccess } from '@/lib/auth/context';
import { fail } from '@/lib/http/api';
import { AppError } from '@/lib/errors/app-error';
import { recordExportAudit } from '@/lib/export/audit';
import { csvResponse, exportFilename } from '@/lib/export/csv';
import { getDateParam, getStringParam } from '@/lib/export/params';
import { profitAndLoss, trialBalance } from '@/modules/reports/report-service';

/**
 * GET /api/export/financials?from=&to=&storeId=
 *
 * A workbook-shaped file in three blocks, separated by blank rows so a spreadsheet opens it as
 * one sheet with clear sections:
 *
 *   1. Trial balance — every account with its debit and credit movement in the range.
 *   2. Profit & loss — income, contra-income, expenses and the two profit figures.
 *   3. Control totals — the check an accountant runs first: debits must equal credits.
 *
 * The trial-balance block is written even when the books do not balance: a file that omits the
 * imbalance hides the only fact worth acting on. The final row states it plainly.
 */
export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  let route = 'GET /api/export/financials';
  try {
    const session = await requirePermission('reports.export');
    const url = new URL(request.url);

    const from = getDateParam(url, 'from', new Date(new Date().getFullYear(), new Date().getMonth(), 1));
    const to = getDateParam(url, 'to', new Date(), { endOfDay: true });
    const storeId = getStringParam(url, 'storeId');
    if (storeId) assertStoreAccess(session, storeId);
    if (to < from) throw AppError.validation('The end date must not be before the start date.');

    const [pl, tb] = await Promise.all([
      profitAndLoss({ from, to, storeId: storeId ?? null }),
      trialBalance({ from, to, storeId: storeId ?? null }),
    ]);
    route = `GET /api/export/financials (${tb.rows.length} accounts)`;

    const rows: Array<Array<string | number | null>> = [
      ['Trial balance', from.toISOString().slice(0, 10), 'to', to.toISOString().slice(0, 10), storeId ? 'one store' : 'all stores'],
      ['Code', 'Account', 'Type', 'Debit', 'Credit'],
    ];
    for (const row of tb.rows) {
      rows.push([row.code, row.name, row.type, row.debit.toFixed(2), row.credit.toFixed(2)]);
    }
    rows.push(['', 'Total', '', tb.totalDebit.toFixed(2), tb.totalCredit.toFixed(2)]);
    rows.push([]);

    rows.push(['Profit & loss', '', '', '', '']);
    rows.push(['', 'Income', '', pl.totalIncome.toFixed(2), '']);
    for (const row of pl.income.filter((account) => !account.isGroup)) {
      rows.push([row.code, row.name, 'INCOME', row.balance.toFixed(2), '']);
    }
    if (pl.contraIncome.length > 0) {
      rows.push(['', 'Less returns and discounts', '', pl.totalContra.toFixed(2), '']);
      for (const row of pl.contraIncome) {
        rows.push([row.code, row.name, row.type, row.balance.negated().toFixed(2), '']);
      }
    }
    rows.push(['', 'Net revenue', '', pl.netRevenue.toFixed(2), '']);
    for (const row of pl.expenses.filter((account) => !account.isGroup)) {
      rows.push([row.code, row.name, 'EXPENSE', row.balance.toFixed(2), '']);
    }
    rows.push(['', 'Total expenses', '', pl.totalExpenses.toFixed(2), '']);
    rows.push(['', 'Gross profit', '', pl.grossProfit.toFixed(2), '']);
    rows.push(['', 'Net profit', '', pl.netProfit.toFixed(2), '']);
    rows.push([]);

    rows.push(['Control', '', '', '', '']);
    rows.push(['Debits equal credits', tb.balanced ? 'YES' : 'NO — investigate before filing', '', '', '']);
    rows.push(['Difference', '', '', tb.totalDebit.minus(tb.totalCredit).toFixed(2), '']);

    await recordExportAudit(session, { report: 'financials', rowCount: tb.rows.length, from, to, storeId: storeId ?? null });

    return csvResponse(exportFilename('financials', from, to), rows);
  } catch (error) {
    return fail(error, { route, userId: null });
  }
}
