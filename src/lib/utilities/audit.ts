import 'server-only';
import { prisma } from '@/lib/db/prisma';
import { logger } from '@/lib/logging/logger';
import type { ActiveSession } from '@/lib/auth/session';

/**
 * Central audit service.
 *
 * Business services call `recordAudit()` inside their transaction so the audit row
 * commits atomically with the change. Failures to write audit are logged but never
 * silently swallowed in a way that hides a broken workflow: when an *override* is
 * audited we pass `required: true`.
 */
export interface AuditInput {
  action: string;
  entityType: string;
  entityId?: string | null;
  storeId?: string | null;
  summary: string;
  changes?: Record<string, { from?: unknown; to?: unknown }> | Record<string, unknown> | null;
  metadata?: Record<string, unknown> | null;
  requestId?: string | null;
  ipAddress?: string | null;
  userAgent?: string | null;
  /** Abort the enclosing transaction if this audit record cannot be written. */
  required?: boolean;
}

type Db = typeof prisma | Parameters<Parameters<typeof prisma.$transaction>[0]>[0];

export async function recordAudit(
  db: Db,
  session: Pick<ActiveSession, 'user'> | null,
  input: AuditInput,
): Promise<void> {
  try {
    await (db as typeof prisma).auditLog.create({
      data: {
        userId: session?.user.id ?? null,
        userEmail: session?.user.email ?? null,
        action: input.action.slice(0, 80),
        entityType: input.entityType.slice(0, 60),
        entityId: input.entityId ?? null,
        storeId: input.storeId ?? null,
        summary: input.summary.slice(0, 400),
        changes: (input.changes ?? undefined) as never,
        metadata: (input.metadata ?? undefined) as never,
        ipAddress: input.ipAddress?.slice(0, 64) ?? null,
        userAgent: input.userAgent?.slice(0, 400) ?? null,
        requestId: input.requestId?.slice(0, 60) ?? null,
      },
    });
  } catch (error) {
    logger.exception('audit.write_failed', error, { action: input.action, entityType: input.entityType });
    if (input.required) throw error;
  }
}

/** Diff helper producing { field: { from, to } } for change tracking. */
export function diffChanges(
  before: Record<string, unknown>,
  after: Record<string, unknown>,
  fields?: string[],
): Record<string, { from: unknown; to: unknown }> {
  const keys = fields ?? Array.from(new Set([...Object.keys(before), ...Object.keys(after)]));
  const out: Record<string, { from: unknown; to: unknown }> = {};
  for (const key of keys) {
    const from = before[key];
    const to = after[key];
    const normalize = (v: unknown) => (v && typeof v === 'object' && 'toString' in v ? String(v) : v);
    if (String(normalize(from) ?? '') !== String(normalize(to) ?? '')) {
      out[key] = { from: normalize(from) ?? null, to: normalize(to) ?? null };
    }
  }
  return out;
}
