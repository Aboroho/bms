import { requirePermission, assertStoreAccess } from '@/lib/auth/context';
import { fail } from '@/lib/http/api';
import { recordExportAudit } from '@/lib/export/audit';
import { csvResponse, exportFilename } from '@/lib/export/csv';
import { getStringParam } from '@/lib/export/params';
import { inventoryValuation } from '@/modules/reports/report-service';

/**
 * GET /api/export/inventory?storeId=
 *
 * Stock on hand valued at weighted-average cost, with the damaged bin called out separately so
 * a write-off cannot hide inside the same "value" column as saleable goods.
 *
 * The final rows carry the ledger cross-check: physical value vs account 1200. If those two
 * disagree, the spreadsheet says so — an export that quietly omitted the difference would let
 * an owner reconcile against a number that is wrong.
 */
export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  let route = 'GET /api/export/inventory';
  try {
    const session = await requirePermission('reports.export');
    const url = new URL(request.url);
    const storeId = getStringParam(url, 'storeId');
    if (storeId) assertStoreAccess(session, storeId);

    const report = await inventoryValuation({ storeId: storeId ?? null });
    route = `GET /api/export/inventory (${report.rows.length} rows)`;

    const asOf = new Date();
    const rows: Array<Array<string | number | null>> = [
      ['Store code', 'Store', 'SKU', 'Product', 'Variant', 'Category', 'On hand', 'Reserved', 'Damaged', 'Unit cost (WAC)', 'Inventory value', 'Damaged value'],
    ];
    for (const row of report.rows) {
      rows.push([
        row.storeCode,
        row.store,
        row.sku,
        row.product,
        row.variant,
        row.category,
        row.onHand.toFixed(3),
        row.reserved.toFixed(3),
        row.damaged.toFixed(3),
        row.unitCost.toFixed(4),
        row.value.toFixed(2),
        row.damagedValue.toFixed(2),
      ]);
    }

    rows.push([]);
    rows.push(['Total inventory value', '', '', '', '', '', report.totalUnits, '', '', '', report.totalValue.toFixed(2), report.totalDamagedValue.toFixed(2)]);
    rows.push(['Ledger balance (account 1200)', '', '', '', '', '', '', '', '', '', report.ledgerInventoryValue.toFixed(2), '']);
    rows.push([
      'Difference',
      '',
      '',
      '',
      '',
      '',
      '',
      '',
      '',
      '',
      report.difference.toFixed(2),
      report.reconciles ? 'reconciled' : 'DOES NOT RECONCILE — investigate',
    ]);

    await recordExportAudit(session, { report: 'inventory', rowCount: report.rows.length, from: asOf, to: asOf, storeId: storeId ?? null });

    return csvResponse(exportFilename('inventory', asOf, asOf, storeId ? storeId.slice(-6) : undefined), rows);
  } catch (error) {
    return fail(error, { route, userId: null });
  }
}
