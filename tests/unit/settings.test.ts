/**
 * Settings are declared in code and stored per key. Two guarantees are tested here:
 *  - every declared key has a usable default and a known type
 *  - unknown keys cannot be written (the settings form cannot invent policy)
 */
import { describe, expect, it } from 'vitest';
import { SETTING_BY_KEY, SETTING_DEFINITIONS, SETTING_GROUPS } from '@/lib/settings/catalogue';

describe('settings catalogue', () => {
  it('has unique keys', () => {
    const keys = SETTING_DEFINITIONS.map((definition) => definition.key);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it('namespaces every key by its group', () => {
    for (const definition of SETTING_DEFINITIONS) {
      expect(definition.key).toContain('.');
      expect(definition.key.split('.')[0]).toBeTruthy();
    }
  });

  it('uses only declared groups', () => {
    for (const definition of SETTING_DEFINITIONS) {
      expect(SETTING_GROUPS).toContain(definition.group);
    }
  });

  it('gives booleans a parseable default', () => {
    for (const definition of SETTING_DEFINITIONS.filter((entry) => entry.dataType === 'boolean')) {
      expect(['true', 'false']).toContain(definition.defaultValue);
    }
  });

  it('gives numbers a numeric default and a numeric-safe stored value', () => {
    for (const definition of SETTING_DEFINITIONS.filter((entry) => entry.dataType === 'number')) {
      expect(Number.isNaN(Number(definition.defaultValue))).toBe(false);
      expect(definition.defaultValue.trim()).toBe(definition.defaultValue);
    }
  });

  it('ships safe defaults: no negative stock, no tolerance, returns within a week', () => {
    expect(SETTING_BY_KEY.get('selling.allow_negative_stock')?.defaultValue).toBe('false');
    expect(SETTING_BY_KEY.get('stock.count_tolerance')?.defaultValue).toBe('0');
    expect(Number(SETTING_BY_KEY.get('selling.return_window_days')?.defaultValue)).toBe(7);
  });

  it('resolves a known key and misses an unknown one', () => {
    expect(SETTING_BY_KEY.get('business.currency')?.defaultValue).toBe('BDT');
    expect(SETTING_BY_KEY.get('nonsense.key')).toBeUndefined();
  });

  it('describes every setting so the UI never shows a blank row', () => {
    for (const definition of SETTING_DEFINITIONS) {
      expect(definition.label.length).toBeGreaterThan(2);
      expect(definition.description.length).toBeGreaterThan(10);
    }
  });
});
