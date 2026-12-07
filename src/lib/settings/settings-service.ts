import 'server-only';

import { prisma } from '@/lib/db/prisma';
import { SETTING_DEFINITIONS } from '@/lib/settings/catalogue';

export interface ResolvedSetting {
  key: string;
  value: string;
  isDefault: boolean;
}

/**
 * Read settings with their defaults applied. Missing rows are not an error — the declared
 * default is the policy until an owner changes it.
 */
export async function getSettings(): Promise<Map<string, string>> {
  const rows = await prisma.businessSetting.findMany();
  const stored = new Map(rows.map((row) => [row.key, row.value]));
  return new Map(SETTING_DEFINITIONS.map((definition) => [definition.key, stored.get(definition.key) ?? definition.defaultValue]));
}

export async function getSetting<V extends string | number | boolean>(key: string): Promise<V> {
  const settings = await getSettings();
  const definition = SETTING_DEFINITIONS.find((entry) => entry.key === key);
  const raw = settings.get(key) ?? definition?.defaultValue ?? '';
  if (definition?.dataType === 'boolean') return (raw === 'true') as V;
  if (definition?.dataType === 'number') return Number(raw) as V;
  return raw as V;
}

/** Insert any missing setting rows so the settings screen can show and edit them. */
export async function ensureSettingRows(updatedBy: string | null): Promise<number> {
  const existing = await prisma.businessSetting.findMany({ select: { key: true } });
  const known = new Set(existing.map((row) => row.key));
  const missing = SETTING_DEFINITIONS.filter((definition) => !known.has(definition.key));
  if (missing.length === 0) return 0;

  await prisma.businessSetting.createMany({
    data: missing.map((definition) => ({
      key: definition.key,
      value: definition.defaultValue,
      dataType: definition.dataType,
      group: definition.group,
      label: definition.label,
      updatedBy,
    })),
  });
  return missing.length;
}

export async function resolveAllSettings(): Promise<ResolvedSetting[]> {
  const rows = await prisma.businessSetting.findMany({ select: { key: true, value: true } });
  const stored = new Map(rows.map((row) => [row.key, row.value]));
  return SETTING_DEFINITIONS.map((definition) => ({
    key: definition.key,
    value: stored.get(definition.key) ?? definition.defaultValue,
    isDefault: !stored.has(definition.key),
  }));
}
