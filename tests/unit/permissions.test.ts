/**
 * Authorization is the security boundary; every route re-checks on the server. These tests pin
 * the two rules that matter: ADMIN is never locked out, and a permission is granted only when
 * a role actually carries it.
 */
import { describe, expect, it } from 'vitest';
import { hasAnyPermission, hasPermission, resolveReportStoreId } from '@/lib/auth/context';
import type { ActiveSession } from '@/lib/auth/session';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { PERMISSIONS } from '@/lib/permissions/catalogue';

/** Every `.ts`/`.tsx` file under `root`, so the check cannot be fooled by a new folder. */
function readSourceTree(root: string): Array<{ path: string; text: string }> {
  const out: Array<{ path: string; text: string }> = [];
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir)) {
      const full = join(dir, entry);
      if (statSync(full).isDirectory()) walk(full);
      else if (/\.tsx?$/.test(entry)) out.push({ path: full, text: readFileSync(full, 'utf8') });
    }
  };
  walk(root);
  return out;
}
import { DEFAULT_ROLES } from '@/lib/permissions/roles';

function session(overrides: Partial<ActiveSession> = {}): ActiveSession {
  return {
    sessionId: 'session-1',
    expiresAt: new Date(Date.now() + 3_600_000),
    activeStoreId: 'store-1',
    user: { id: 'user-1', email: 'staff@example.com', name: 'Staff', mustChangePass: false },
    roleCodes: ['STORE_STAFF'],
    roles: [{ code: 'STORE_STAFF', name: 'Store Staff' }],
    permissionCodes: ['orders.view', 'orders.create'],
    accessibleStoreIds: ['store-1'],
    canAccessAllStores: false,
    ...overrides,
  };
}

describe('resolveReportStoreId', () => {
  it('keeps all-store access unfiltered unless a store was explicitly selected', () => {
    const allStores = session({ canAccessAllStores: true, accessibleStoreIds: [] });
    expect(resolveReportStoreId(allStores)).toBeNull();
    expect(resolveReportStoreId(allStores, 'store-2')).toBe('store-2');
  });

  it('defaults a restricted user to their active accessible store, then the first assigned store', () => {
    expect(resolveReportStoreId(session({ accessibleStoreIds: ['store-1', 'store-2'], activeStoreId: 'store-2' }))).toBe('store-2');
    expect(resolveReportStoreId(session({ accessibleStoreIds: ['store-1', 'store-2'], activeStoreId: null }))).toBe('store-1');
  });

  it('rejects a requested store outside the user scope', () => {
    expect(() => resolveReportStoreId(session(), 'store-2')).toThrow(/access/i);
  });

  it('does not interpret an empty store assignment as access to every store', () => {
    expect(() => resolveReportStoreId(session({ accessibleStoreIds: [] }))).toThrow(/not assigned/i);
  });
});

describe('hasPermission', () => {
  it('grants a permission the session actually carries', () => {
    expect(hasPermission(session(), 'orders.create')).toBe(true);
  });

  it('denies a permission the session does not carry', () => {
    expect(hasPermission(session(), 'accounting.post')).toBe(false);
    expect(hasPermission(session(), 'users.manage')).toBe(false);
  });

  it('grants everything to ADMIN, including permissions added after the session was built', () => {
    const admin = session({ roleCodes: ['ADMIN'], permissionCodes: [] });
    for (const code of Object.keys(PERMISSIONS)) {
      expect(hasPermission(admin, code as keyof typeof PERMISSIONS)).toBe(true);
    }
  });

  it('treats a list as "all of" — one missing permission denies the action', () => {
    expect(hasPermission(session(), ['orders.view', 'orders.create'])).toBe(true);
    expect(hasPermission(session(), ['orders.view', 'accounting.post'])).toBe(false);
  });

  it('hasAnyPermission is the "any of" variant', () => {
    expect(hasAnyPermission(session(), ['orders.view', 'accounting.post'])).toBe(true);
    expect(hasAnyPermission(session(), ['accounting.post', 'users.manage'])).toBe(false);
  });

  it('a store manager cannot post journals, but the accountant can', () => {
    const manager = session({ roleCodes: ['MANAGER'], permissionCodes: DEFAULT_ROLES.find((role) => role.code === 'MANAGER')!.permissions as string[] });
    const accountant = session({
      roleCodes: ['ACCOUNTANT'],
      permissionCodes: DEFAULT_ROLES.find((role) => role.code === 'ACCOUNTANT')!.permissions as string[],
    });
    expect(hasPermission(manager, 'orders.cancel')).toBe(true);
    expect(hasPermission(manager, 'accounting.post')).toBe(false);
    expect(hasPermission(accountant, 'accounting.post')).toBe(true);
    expect(hasPermission(accountant, 'users.manage')).toBe(false);
  });

  it('store staff cannot inspect returns or refund — that needs a supervisor', () => {
    const staff = session({ permissionCodes: DEFAULT_ROLES.find((role) => role.code === 'STORE_STAFF')!.permissions as string[] });
    expect(hasPermission(staff, 'returns.manage')).toBe(true);
    expect(hasPermission(staff, 'returns.refund')).toBe(false);
    expect(hasPermission(staff, 'returns.inspect')).toBe(false);
  });

  it('read-only really is read-only', () => {
    const viewer = session({ roleCodes: ['VIEWER'], permissionCodes: DEFAULT_ROLES.find((role) => role.code === 'VIEWER')!.permissions as string[] });
    expect(hasPermission(viewer, 'reports.view')).toBe(true);
    expect(hasPermission(viewer, 'orders.create')).toBe(false);
    expect(hasPermission(viewer, 'products.manage')).toBe(false);
  });

  it('every permission in the catalogue gates something — no decorative permissions', () => {
    // A permission nobody checks is worse than a missing one: the roles screen implies control
    // that does not exist. `settings.channels`, `settings.expense_categories` and
    // `integrations.manage` are intentionally not here yet; when those screens are built they
    // must start enforcing their code, and this list shrinks.
    const notYetEnforced = new Set(['settings.channels', 'settings.expense_categories', 'integrations.manage']);
    const files = readSourceTree(resolve(__dirname, '../../src'));
    const unused = Object.keys(PERMISSIONS).filter(
      (code) => !notYetEnforced.has(code) && !files.some((file) => file.text.includes(`'${code}'`) && !file.path.endsWith('catalogue.ts')),
    );
    expect(unused, `declared but never checked: ${unused.join(', ')}`).toEqual([]);
  });

  it('every role permission is a real catalogue code', () => {
    const catalogue = new Set(Object.keys(PERMISSIONS));
    for (const role of DEFAULT_ROLES) {
      if (role.permissions === '*') continue;
      for (const code of role.permissions) {
        expect(catalogue.has(code), `${role.code} references unknown permission ${code}`).toBe(true);
      }
    }
  });
});
