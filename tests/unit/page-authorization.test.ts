/**
 * Every dashboard page must gate on the permission its sidebar entry advertises.
 *
 * The sidebar hides links a role cannot use, but hiding a link is not authorization: the URL is
 * still typeable. A page that only calls `requireAuth()` proves the visitor is signed in, not that
 * they may read the data — which is how a store-staff account could open `/reports/financials`
 * and read the profit and loss.
 *
 * These assertions read the page files themselves, so a new page without a gate fails the build
 * instead of shipping quietly. This is the same shape as `navigation.test.ts`: it turns a
 * convention nobody re-reads into a test that runs on every commit.
 */
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { NAV_GROUPS } from '@/lib/navigation';
import { PERMISSIONS } from '@/lib/permissions/catalogue';

const APP_DIR = path.resolve(__dirname, '../../src/app/(dashboard)');

/**
 * Pages deliberately gated by session only, with the reason. `account` and `notifications` are
 * personal: every signed-in user must reach their own profile and inbox regardless of role.
 */
const SESSION_ONLY = new Set(['account', 'account/password', 'notifications']);

function pageSource(href: string): string | null {
  const file = path.join(APP_DIR, href.replace(/^\//, ''), 'page.tsx');
  return existsSync(file) ? readFileSync(file, 'utf8') : null;
}

const navItems = NAV_GROUPS.flatMap((group) => group.items);

/**
 * Pages whose *view* gate is deliberately looser than the nav entry, because the nav permission
 * governs the write actions rather than opening the screen. Each entry states why.
 */
const VIEW_GATE_OVERRIDES: Record<string, { permission: string; because: string }> = {
  '/accounting/periods': {
    permission: 'accounting.view',
    because: 'anyone who may read accounting may see period status; locking and closing needs accounting.periods',
  },
};

describe('page authorization', () => {
  it('every sidebar page requires the permission its nav entry advertises', () => {
    for (const item of navItems) {
      const source = pageSource(item.href);
      expect(source, `no page for ${item.href}`).not.toBeNull();
      const key = item.href.replace(/^\//, '');
      if (SESSION_ONLY.has(key)) {
        expect(source!.includes('requireAuth') || source!.includes('requirePermission'), `${key} has no session check`).toBe(true);
        continue;
      }
      const expected = VIEW_GATE_OVERRIDES[item.href]?.permission ?? item.permission;
      const sharedReportGate = item.href.startsWith('/reports') && source!.includes('prepareReport');
      expect(
        source!.includes(`requirePermission('${expected}')`) || (expected === 'reports.view' && sharedReportGate),
        `${item.href} must enforce ${expected} directly or through the shared report shell — requireAuth() alone lets any signed-in user open it`,
      ).toBe(true);
      // Even with a looser view gate, the nav permission must still be checked for the actions.
      if (expected !== item.permission) {
        expect(source, `${item.href} must still check ${item.permission} for its write actions`).toContain(item.permission);
      }
    }
  });

  it('no dashboard page relies on requireAuth alone, unless it is personal', () => {
    const offenders: string[] = [];
    for (const item of navItems) {
      const source = pageSource(item.href);
      if (!source) continue;
      const key = item.href.replace(/^\//, '');
      if (item.href.startsWith('/reports') && source.includes('prepareReport')) continue;
      if (SESSION_ONLY.has(key)) {
        expect(source.includes('requireAuth') || source.includes('requirePermission'), `${key} has no session check`).toBe(true);
        continue;
      }
      if (!source.includes('requirePermission')) offenders.push(item.href);
    }
    expect(offenders).toEqual([]);
  });

  it('dynamic routes are gated too — a link is not the only way in', () => {
    // Detail pages ([id]) are reachable by URL and must gate on the list's permission.
    const dynamicPages = [
      { file: 'orders/[id]', permission: 'orders.view' },
      { file: 'purchases/[id]', permission: 'purchases.view' },
      { file: 'returns/[id]', permission: 'returns.view' },
      { file: 'settlements/[id]', permission: 'payments.view' },
      { file: 'suppliers/[id]', permission: 'suppliers.view' },
      { file: 'inventory/transfers/[id]', permission: 'inventory.transfer' },
      { file: 'inventory/counts/[id]', permission: 'inventory.count' },
    ];
    for (const page of dynamicPages) {
      const file = path.join(APP_DIR, page.file, 'page.tsx');
      expect(existsSync(file), `${page.file} is missing`).toBe(true);
      const source = readFileSync(file, 'utf8');
      expect(
        source.includes(`requirePermission('${page.permission}')`),
        `${page.file} must call requirePermission('${page.permission}')`,
      ).toBe(true);
    }
  });

  it('every report page uses the shared reports.view gate', () => {
    const shell = readFileSync(path.resolve(__dirname, '../../src/components/reports/report-shell.tsx'), 'utf8');
    expect(shell).toContain("requirePermission('reports.view')");
    for (const report of ['page', 'sales', 'orders', 'financials', 'inventory', 'ledger', 'payables', 'cod', 'purchases', 'courier', 'payments', 'expenses', 'profitability']) {
      const file = report === 'page' ? path.join(APP_DIR, 'reports/page.tsx') : path.join(APP_DIR, 'reports', report, 'page.tsx');
      const source = readFileSync(file, 'utf8');
      expect(source, `${file} must use prepareReport`).toContain('prepareReport');
    }
  });

  it('every CSV export enforces permission and a safe report-store default', () => {
    const exportDir = path.resolve(__dirname, '../../src/app/api/export');
    const routes = readdirSync(exportDir).map((name) => path.join(exportDir, name, 'route.ts'));
    expect(routes.length).toBeGreaterThan(0);
    for (const route of routes) {
      const source = readFileSync(route, 'utf8');
      expect(source, `${route} must require reports.export`).toContain("requirePermission('reports.export')");
      expect(source, `${route} must resolve a store scope for restricted users`).toContain('resolveReportStoreId');
    }
  });

  it('COD settlement report limits batches, line items and totals to the selected stores', () => {
    const reportSource = readFileSync(path.resolve(__dirname, '../../src/modules/reports/report-service.ts'), 'utf8');
    const start = reportSource.indexOf('export async function codSettlementReport(');
    const end = reportSource.indexOf('/** Stock integrity:', start);
    expect(start).toBeGreaterThanOrEqual(0);
    expect(end).toBeGreaterThan(start);
    const source = reportSource.slice(start, end);

    expect(source).toContain('storeIds?: string[]');
    expect(source).toContain('const requestedStoreIds = storeId ? [storeId] : range.storeIds');
    expect(source).toContain('orders: { some: { matchedOrderId: { in: scopedOrderIds } } }');
    expect(source).toContain('where: { matchedOrderId: { in: scopedOrderIds } }');
    expect(source).toContain('line.collectedAmount');
    expect(source).toContain('unallocatedAmount: roundMoney(0)');
  });

  it('order detail offers refunds through the returns.refund-gated server action', () => {
    const orderSource = readFileSync(path.join(APP_DIR, 'orders/[id]/page.tsx'), 'utf8');
    const refundDialog = readFileSync(path.resolve(__dirname, '../../src/components/returns/refund-dialog.tsx'), 'utf8');
    const actions = readFileSync(path.resolve(__dirname, '../../src/server/actions/return-actions.ts'), 'utf8');

    expect(orderSource).toContain("hasPermission(session, 'returns.refund')");
    expect(orderSource).toContain('<OrderRefundAction');
    expect(orderSource).toContain('remainingOrderRefund.toFixed(2)');
    expect(refundDialog).toContain('createRefundAction');
    expect(actions).toContain("requirePermission('returns.refund')");
  });

  it('passes only serializable navigation hrefs to the client dashboard shell', () => {
    const layout = readFileSync(path.join(APP_DIR, 'layout.tsx'), 'utf8');
    const shell = readFileSync(path.resolve(__dirname, '../../src/components/layout/dashboard-shell.tsx'), 'utf8');

    expect(layout).toContain('visibleNavHrefs={visibleNavHrefs}');
    expect(layout).not.toContain('groups={groups}');
    expect(shell).toContain('visibleNavHrefs: string[]');
    expect(shell).toContain('filterNavigationByHrefs(NAV_GROUPS, visibleNavHrefs)');
  });

  it('every permission a page checks is a real catalogue code', () => {
    const catalogue = new Set(Object.keys(PERMISSIONS));
    for (const item of navItems) {
      expect(catalogue.has(item.permission!), `${item.label} uses unknown permission ${item.permission}`).toBe(true);
    }
  });
});
