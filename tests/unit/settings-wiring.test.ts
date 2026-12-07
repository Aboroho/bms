/**
 * Settings wiring.
 *
 * A declared setting that nothing reads is a lie in the UI: the owner changes it and behaviour
 * does not move. This test reads the source tree and asserts that every declared key is
 * referenced by the code that enforces it, with an explicit, reviewable allow-list for keys
 * that are deliberately descriptive-only (the inventory method, for example, has exactly one
 * supported value).
 *
 * It fails when someone adds a setting to the catalogue and forgets the enforcement point.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { SETTING_DEFINITIONS } from '@/lib/settings/catalogue';

const ROOT = join(process.cwd(), 'src');

/** Keys whose value is informational (or asserted rather than gated) and needs no reader. */
const DESCRIPTIVE_ONLY = new Set<string>([
  // Weighted average is the only costing method the engine implements; the setting records the
  // fact for the auditor and is validated on write, not branched on at runtime.
  'accounting.inventory_method',
  // Business identity, rendered directly from the settings screen.
  'business.name',
  'business.address',
  'business.phone',
  'business.email',
  'business.currency',
  'business.timezone',
]);

/** Fallbacks are read by the settings screen itself, not by policy code. */
const UI_ONLY_PREFIXES = ['business.', 'invoice.', 'notification.'];

function walk(dir: string, files: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) {
      if (entry === 'node_modules' || entry === '.next') continue;
      walk(full, files);
    } else if (/\.(ts|tsx)$/.test(entry) && !full.includes('/lib/settings/')) {
      files.push(full);
    }
  }
  return files;
}

function sourceCorpus(): string {
  return walk(ROOT)
    .map((file) => readFileSync(file, 'utf8'))
    .join('\n');
}

describe('settings wiring', () => {
  const corpus = sourceCorpus();

  it('reads every policy setting somewhere outside the settings module', () => {
    const unwired = SETTING_DEFINITIONS.filter((definition) => {
      if (DESCRIPTIVE_ONLY.has(definition.key)) return false;
      if (UI_ONLY_PREFIXES.some((prefix) => definition.key.startsWith(prefix))) return false;
      return !corpus.includes(`'${definition.key}'`) && !corpus.includes(`"${definition.key}"`);
    }).map((definition) => definition.key);

    expect(unwired).toEqual([]);
  });

  it('names the enforcement module each setting is read by', () => {
    // Anchors that would break silently if the policy code were removed in a refactor.
    const anchors: Array<[string, string]> = [
      ['stock.count_tolerance', 'count-actions'],
      ['selling.return_window_days', 'return-service'],
      ['selling.allow_negative_stock', 'order-service'],
      ['selling.low_stock_threshold', 'report-service'],
      ['stock.allow_transfer_shortfall', 'purchasing-service'],
      ['accounting.require_period_for_postings', 'journal-service'],
      ['fulfilment.require_override_reason', 'courier-service'],
      ['fulfilment.default_courier', 'courier-service'],
    ];
    for (const [key, moduleName] of anchors) {
      const moduleFiles = walk(ROOT).filter((file) => file.includes(moduleName));
      expect(moduleFiles.length, `no module file matching ${moduleName}`).toBeGreaterThan(0);
      const text = moduleFiles.map((file) => readFileSync(file, 'utf8')).join('\n');
      expect(text, `${key} is not read by ${moduleName}`).toContain(`'${key}'`);
    }
  });
});
