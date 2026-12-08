/**
 * Every item in the sidebar must point at a page that exists, and must declare a permission
 * that is actually in the catalogue. A dead link or a typo'd permission is invisible until a
 * user hits it — these tests make it a build failure instead.
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { filterNavigationByHrefs, flattenNavigation, NAV_GROUPS } from '@/lib/navigation';
import { PERMISSIONS } from '@/lib/permissions/catalogue';

const APP_DIR = path.resolve(__dirname, '../../src/app/(dashboard)');

describe('navigation', () => {
  const items = NAV_GROUPS.flatMap((group) => group.items.map((item) => ({ group: group.label, ...item })));

  it('has items', () => {
    expect(items.length).toBeGreaterThan(20);
  });

  it('every href resolves to a page on disk', () => {
    for (const item of items) {
      const relative = item.href.replace(/^\//, '');
      const file = path.join(APP_DIR, relative, 'page.tsx');
      expect(existsSync(file), `No page for nav item "${item.label}" (${item.href})`).toBe(true);
    }
  });

  it('every declared permission exists in the catalogue', () => {
    for (const item of items) {
      if (!item.permission) continue;
      expect(Object.keys(PERMISSIONS), `${item.label} uses unknown permission ${item.permission}`).toContain(item.permission);
    }
  });

  it('has no duplicate hrefs', () => {
    const hrefs = items.map((item) => item.href);
    expect(new Set(hrefs).size).toBe(hrefs.length);
  });

  it('groups are non-empty and labelled', () => {
    for (const group of NAV_GROUPS) {
      expect(group.label.length).toBeGreaterThan(2);
      expect(group.items.length).toBeGreaterThan(0);
    }
  });

  it('filters navigation by serializable hrefs while retaining parents of visible children', () => {
    const filtered = filterNavigationByHrefs(NAV_GROUPS, ['/products/categories']);
    const visibleHrefs = flattenNavigation(filtered).map((item) => item.href);

    expect(visibleHrefs).toContain('/catalog-settings');
    expect(visibleHrefs).toContain('/products/categories');
    expect(visibleHrefs).not.toContain('/products/brands');
    expect(visibleHrefs).not.toContain('/products/attributes');
    expect(filtered.every((group) => group.items.length > 0)).toBe(true);
  });

  it('keeps a small mobile tab bar rather than dumping the whole menu', () => {
    const mobile = items.filter((item) => item.mobile);
    expect(mobile.length).toBeGreaterThan(2);
    expect(mobile.length).toBeLessThanOrEqual(6);
  });
});


/**
 * `revalidatePath` with a path that does not exist silently does nothing — the screen the action
 * was supposed to refresh keeps showing stale data, and nothing errors to tell you. This caught a
 * `revalidatePath('/refunds')` left behind by a route that was never built.
 */
describe('revalidation targets', () => {
  it('every revalidatePath target is a route that exists', () => {
    const actionsDir = path.resolve(__dirname, '../../src');
    const files: string[] = [];
    const walk = (dir: string) => {
      for (const entry of readdirSync(dir)) {
        const full = path.join(dir, entry);
        if (statSync(full).isDirectory()) walk(full);
        else if (/\.tsx?$/.test(entry)) files.push(full);
      }
    };
    walk(actionsDir);

    const missing: string[] = [];
    for (const file of files) {
      const source = readFileSync(file, 'utf8');
      for (const match of source.matchAll(/revalidatePath\('([^'`$]+)'\)/g)) {
        const target = match[1];
        if (target === '/') continue;
        const page = path.join(APP_DIR, target.replace(/^\//, ''), 'page.tsx');
        if (!existsSync(page)) missing.push(`${path.relative(actionsDir, file)} → ${target}`);
      }
    }
    expect(missing, `revalidatePath targets with no page: ${missing.join(', ')}`).toEqual([]);
  });
});
