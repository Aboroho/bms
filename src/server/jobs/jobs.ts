import 'server-only';
import { prisma } from '@/lib/db/prisma';
import { env } from '@/lib/config/env';
import { logger } from '@/lib/logging/logger';
import type { ActiveSession } from '@/lib/auth/session';
import { syncCourierStatuses } from '@/modules/courier/courier-service';
import { syncCourierPayments } from '@/modules/payments/settlement-service';
import { allocateHeldOrders } from '@/modules/orders/order-service';
import { runJob, type JobContext, type JobFn } from './job-runner';

/**
 * Registered jobs. Each is idempotent and batched; the cron endpoint may be called as
 * often as Hostinger allows because a second concurrent call is skipped by the lock.
 */

export const JOB_NAMES = ['courier-status-sync', 'courier-payment-sync', 'held-order-allocation', 'maintenance'] as const;
export type JobName = (typeof JOB_NAMES)[number];

/** A session-like actor for jobs that need an audit trail but run without a user. */
const systemSession = (actorId: string | null): ActiveSession | null =>
  actorId
    ? {
        sessionId: 'job',
        expiresAt: new Date(Date.now() + 60_000),
        activeStoreId: null,
        user: { id: actorId, email: 'system@jobs', name: 'Scheduled job', mustChangePass: false },
        roleCodes: ['ADMIN'],
        roles: [{ code: 'ADMIN', name: 'Administrator' }],
        permissionCodes: [],
        accessibleStoreIds: [],
        canAccessAllStores: true,
      }
    : null;

async function courierStatusJob(ctx: JobContext) {
  if (!env.steadfast.enabled || !env.steadfast.apiKey) {
    return { processed: 0, succeeded: 0, failed: 0, summary: 'Steadfast is disabled or not configured — nothing to synchronise.' };
  }
  const result = await syncCourierStatuses(systemSession(ctx.actorId), {
    limit: ctx.batchSize,
  });
  return {
    processed: result.processed,
    succeeded: result.processed - result.failed,
    failed: result.failed,
    summary: `Courier status sync: ${result.processed} checked, ${result.updated} changed, ${result.failed} failed`,
    details: { results: result.results.slice(0, 25) },
  };
}

async function courierPaymentJob(ctx: JobContext) {
  if (!env.steadfast.enabled || !env.steadfast.apiKey) {
    return { processed: 0, succeeded: 0, failed: 0, summary: 'Steadfast is disabled or not configured — nothing to synchronise.' };
  }
  const dateTo = new Date().toISOString().slice(0, 10);
  const dateFrom = new Date(Date.now() - 14 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
  const result = await syncCourierPayments(systemSession(ctx.actorId), {
    dateFrom,
    dateTo,
    perPage: 50,
  });
  return {
    processed: result.fetched,
    succeeded: result.created,
    failed: result.errors.length,
    summary: `Courier payments: ${result.created} new, ${result.skippedExisting} existing, ${result.needsReview} needing review`,
    details: { errors: result.errors.slice(0, 10) },
  };
}

async function heldOrderJob(ctx: JobContext) {
  const results = await allocateHeldOrders({ limit: ctx.batchSize });
  const released = results.filter((r) => r.status === 'CONFIRMED').length;
  return {
    processed: results.length,
    succeeded: released,
    failed: results.length - released,
    summary: `Held-order allocation: ${results.length} examined, ${released} released from hold`,
    details: { results: results.slice(0, 25) },
  };
}

/** Housekeeping: expire sessions, idempotency keys and stale job locks. */
async function maintenanceJob(_ctx: JobContext) {
  const now = new Date();
  const [sessions, keys, locks] = await Promise.all([
    prisma.session.updateMany({
      where: { expiresAt: { lt: now }, revokedAt: null },
      data: { revokedAt: now },
    }),
    prisma.idempotencyKey.deleteMany({ where: { expiresAt: { lt: now } } }),
    prisma.$executeRaw`DELETE FROM job_locks WHERE lockedUntil < ${now} AND name <> 'maintenance'`,
  ]);
  logger.info('job.maintenance', { sessions: sessions.count, keys: keys.count, staleLocks: locks });
  return {
    processed: sessions.count + keys.count,
    succeeded: sessions.count + keys.count,
    failed: 0,
    summary: `Maintenance: ${sessions.count} expired sessions revoked, ${keys.count} idempotency keys purged`,
  };
}

export const JOB_REGISTRY: Record<JobName, { label: string; schedule: string; fn: JobFn }> = {
  'courier-status-sync': { label: 'Courier status sync', schedule: '*/30 * * * *', fn: courierStatusJob },
  'courier-payment-sync': { label: 'Courier payment sync', schedule: '15 */2 * * *', fn: courierPaymentJob },
  'held-order-allocation': { label: 'On-hold order allocation', schedule: '*/15 * * * *', fn: heldOrderJob },
  maintenance: { label: 'Maintenance / housekeeping', schedule: '0 3 * * *', fn: maintenanceJob },
};

export async function executeJob(
  name: JobName,
  options: { triggeredBy?: 'cron' | 'manual' | 'system'; actorId?: string | null } = {},
) {
  const job = JOB_REGISTRY[name];
  if (!job) throw new Error(`Unknown job: ${name}`);
  return runJob(name, job.fn, {
    triggeredBy: options.triggeredBy ?? 'cron',
    actorId: options.actorId ?? null,
    batchSize: env.jobBatchSize,
  });
}
