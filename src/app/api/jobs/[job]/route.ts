import { NextResponse } from 'next/server';
import { assertJobSecret } from '@/server/jobs/job-runner';
import { JOB_NAMES, JOB_REGISTRY, executeJob, type JobName } from '@/server/jobs/jobs';
import { logger } from '@/lib/logging/logger';

/**
 * Cron entry point: POST /api/jobs/:job
 *
 * Authentication is a shared secret (Authorization: Bearer <CRON_SECRET>, x-cron-secret, or
 * ?secret=) compared in constant time. Each job takes its own DB lock, so overlapping
 * invocations are skipped rather than double-run. The endpoint never reveals internals to an
 * unauthenticated caller — a bad secret is a flat 403.
 */
export const dynamic = 'force-dynamic';
export const maxDuration = 300;

function isJobName(value: string): value is JobName {
  return (JOB_NAMES as readonly string[]).includes(value);
}

export async function POST(request: Request, { params }: { params: Promise<{ job: string }> }) {
  const { job } = await params;

  try {
    assertJobSecret(request);
  } catch {
    logger.warn('job.unauthorised_attempt', { job });
    return NextResponse.json({ error: { code: 'FORBIDDEN', message: 'Invalid or missing job secret.' } }, { status: 403 });
  }

  if (!isJobName(job)) {
    return NextResponse.json(
      { error: { code: 'NOT_FOUND', message: `Unknown job "${job}". Known jobs: ${JOB_NAMES.join(', ')}.` } },
      { status: 404 },
    );
  }

  const startedAt = Date.now();
  try {
    const result = await executeJob(job, { triggeredBy: 'cron' });
    const durationMs = Date.now() - startedAt;
    logger.info('job.cron_run', { job, status: result.status, durationMs });

    return NextResponse.json(
      {
        job,
        label: JOB_REGISTRY[job].label,
        status: result.status,
        runId: result.runId ?? null,
        message: result.message ?? null,
        outcome: result.outcome ?? null,
        durationMs,
      },
      { status: result.status === 'FAILED' ? 500 : 200 },
    );
  } catch (error) {
    logger.exception('job.cron_failed', error, { job });
    return NextResponse.json(
      { error: { code: 'JOB_FAILED', message: 'The job failed. See the job history for details.' } },
      { status: 500 },
    );
  }
}

/** A human can confirm the endpoint is wired without triggering anything. */
export async function GET(request: Request, { params }: { params: Promise<{ job: string }> }) {
  const { job } = await params;
  try {
    assertJobSecret(request);
  } catch {
    return NextResponse.json({ error: { code: 'FORBIDDEN', message: 'Invalid or missing job secret.' } }, { status: 403 });
  }

  if (!isJobName(job)) {
    return NextResponse.json({ error: { code: 'NOT_FOUND', message: 'Unknown job.' } }, { status: 404 });
  }
  return NextResponse.json({ job, label: JOB_REGISTRY[job].label, schedule: JOB_REGISTRY[job].schedule, hint: 'POST to run.' });
}
