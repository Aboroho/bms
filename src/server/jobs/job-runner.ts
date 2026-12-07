import 'server-only';
import crypto from 'node:crypto';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/db/prisma';
import { logger } from '@/lib/logging/logger';
import { AppError } from '@/lib/errors/app-error';

/**
 * Background job infrastructure for a shared-hosting (no persistent worker) environment.
 *
 * Hostinger cron calls a protected HTTPS endpoint; this module provides:
 *  - a database mutex so two overlapping invocations cannot process the same work twice,
 *  - an execution history row (JobRun) for observability,
 *  - idempotent, batched processing with per-item error isolation,
 *  - a wall-clock budget so a job never runs past the platform's request timeout.
 */

const LOCK_TTL_MS = 10 * 60 * 1000; // safety net if a run dies without releasing
const DEFAULT_TIME_BUDGET_MS = 45_000; // stay well under shared-hosting limits
const OWNER_ID = crypto.randomUUID();

export interface JobContext {
  runId: string;
  triggeredBy: 'cron' | 'manual' | 'system';
  actorId: string | null;
  batchSize: number;
  /** True when the wall-clock budget is exhausted — stop starting new work. */
  timeBudgetExhausted: () => boolean;
  elapsedMs: () => number;
}

export interface JobOutcome {
  processed: number;
  succeeded: number;
  failed: number;
  summary: string;
  details?: Record<string, unknown>;
}

export type JobFn = (ctx: JobContext) => Promise<JobOutcome>;

/** Acquire the named lock or return false when another run holds it. */
export async function acquireJobLock(name: string): Promise<boolean> {
  const now = new Date();
  const lockedUntil = new Date(now.getTime() + LOCK_TTL_MS);
  try {
    await prisma.$executeRaw`
      INSERT INTO job_locks (name, lockedAt, lockedUntil, owner)
      VALUES (${name}, ${now}, ${lockedUntil}, ${OWNER_ID})
      ON DUPLICATE KEY UPDATE
        lockedAt = IF(lockedUntil < ${now}, VALUES(lockedAt), lockedAt),
        lockedUntil = IF(lockedUntil < ${now}, VALUES(lockedUntil), lockedUntil),
        owner = IF(lockedUntil < ${now}, VALUES(owner), owner)`;
    const row = await prisma.jobLock.findUnique({ where: { name } });
    return row?.owner === OWNER_ID;
  } catch (error) {
    logger.exception('job.lock_acquire_failed', error, { name });
    return false;
  }
}

export async function releaseJobLock(name: string): Promise<void> {
  await prisma.jobLock
    .updateMany({ where: { name, owner: OWNER_ID }, data: { lockedUntil: new Date(0) } })
    .catch((error) => logger.exception('job.lock_release_failed', error, { name }));
}

/** Run a job under its lock, with history, timing and error isolation. */
export async function runJob(
  name: string,
  fn: JobFn,
  options: {
    triggeredBy?: 'cron' | 'manual' | 'system';
    actorId?: string | null;
    batchSize?: number;
    timeBudgetMs?: number;
  } = {},
): Promise<{ status: 'SUCCESS' | 'PARTIAL' | 'FAILED' | 'SKIPPED'; runId?: string; outcome?: JobOutcome; message?: string }> {
  const startedAt = Date.now();
  const acquired = await acquireJobLock(name);

  if (!acquired) {
    logger.warn('job.skipped_locked', { name });
    const run = await prisma.jobRun.create({
      data: {
        jobName: name,
        status: 'SKIPPED',
        triggeredBy: options.triggeredBy ?? 'cron',
        actorId: options.actorId ?? null,
        finishedAt: new Date(),
        summary: 'Another run of this job is still in progress',
      },
    });
    return { status: 'SKIPPED', runId: run.id, message: 'Another run of this job is still in progress.' };
  }

  const run = await prisma.jobRun.create({
    data: {
      jobName: name,
      status: 'RUNNING',
      triggeredBy: options.triggeredBy ?? 'cron',
      actorId: options.actorId ?? null,
    },
  });

  const budget = options.timeBudgetMs ?? DEFAULT_TIME_BUDGET_MS;
  const ctx: JobContext = {
    runId: run.id,
    triggeredBy: options.triggeredBy ?? 'cron',
    actorId: options.actorId ?? null,
    batchSize: options.batchSize ?? 25,
    timeBudgetExhausted: () => Date.now() - startedAt > budget,
    elapsedMs: () => Date.now() - startedAt,
  };

  try {
    const outcome = await fn(ctx);
    const status = outcome.failed > 0 ? (outcome.succeeded > 0 ? 'PARTIAL' : 'FAILED') : 'SUCCESS';
    await prisma.jobRun.update({
      where: { id: run.id },
      data: {
        status,
        finishedAt: new Date(),
        durationMs: Date.now() - startedAt,
        processed: outcome.processed,
        succeeded: outcome.succeeded,
        failed: outcome.failed,
        summary: outcome.summary.slice(0, 1000),
        details: (outcome.details ?? undefined) as Prisma.InputJsonValue | undefined,
      },
    });
    logger.info('job.completed', { name, status, processed: outcome.processed, durationMs: Date.now() - startedAt });
    return { status, runId: run.id, outcome };
  } catch (error) {
    logger.exception('job.failed', error, { name });
    await prisma.jobRun.update({
      where: { id: run.id },
      data: {
        status: 'FAILED',
        finishedAt: new Date(),
        durationMs: Date.now() - startedAt,
        errorMessage: (error instanceof Error ? error.message : String(error)).slice(0, 1000),
      },
    });
    return { status: 'FAILED', runId: run.id, message: error instanceof Error ? error.message : 'Job failed' };
  } finally {
    await releaseJobLock(name);
  }
}

/**
 * Constant-time comparison for the cron secret. Prevents timing attacks on the job
 * endpoint and keeps the secret out of any frontend bundle.
 */
export function verifyCronSecret(provided: string | null | undefined): boolean {
  const expected = process.env.CRON_SECRET;
  if (!expected) {
    logger.error('job.cron_secret_missing', { hint: 'Set CRON_SECRET in the environment' });
    return false;
  }
  if (!provided) return false;
  const a = Buffer.from(provided);
  const b = Buffer.from(expected);
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

/** Read the cron secret from an Authorization header or ?secret= query parameter. */
export function extractCronSecret(request: Request): string | null {
  const auth = request.headers.get('authorization');
  if (auth?.toLowerCase().startsWith('bearer ')) return auth.slice(7).trim();
  const header = request.headers.get('x-cron-secret');
  if (header) return header;
  try {
    return new URL(request.url).searchParams.get('secret');
  } catch {
    return null;
  }
}

export function assertJobSecret(request: Request): void {
  if (!verifyCronSecret(extractCronSecret(request))) {
    throw AppError.forbidden('Invalid or missing job secret.');
  }
}
