import 'server-only';
import { prisma } from '@/lib/db/prisma';
import { logger } from '@/lib/logging/logger';
import { recordAudit } from '@/lib/utilities/audit';
import type { ActiveSession } from '@/lib/auth/session';

/**
 * Record that data left the system in a file.
 *
 * Exporting is a read, but it is not harmless: a CSV of customers is a copy outside the access
 * controls. The audit entry names the report, the range and the operator. A failure to write the
 * audit must NOT block the download (the user has permission; the log is best-effort evidence),
 * so it is logged and swallowed rather than thrown.
 */
export async function recordExportAudit(
  session: ActiveSession,
  input: { report: string; rowCount: number; from: Date; to: Date; storeId: string | null },
): Promise<void> {
  const summary = `Exported ${input.report} report: ${input.rowCount} row(s), ${input.from.toISOString().slice(0, 10)} to ${input.to.toISOString().slice(0, 10)}${
    input.storeId ? `, store ${input.storeId}` : ', all stores'
  }`;
  try {
    await prisma.$transaction(async (tx) => {
      await recordAudit(tx, session, {
        action: `report.export.${input.report}`,
        entityType: 'Report',
        entityId: null,
        storeId: input.storeId,
        summary,
        metadata: { rowCount: input.rowCount, from: input.from.toISOString(), to: input.to.toISOString() },
      });
    });
    logger.info('report.exported', { report: input.report, rowCount: input.rowCount, userId: session.user.id });
  } catch (error) {
    logger.exception('report.export_audit_failed', error, { report: input.report, userId: session.user.id });
  }
}
