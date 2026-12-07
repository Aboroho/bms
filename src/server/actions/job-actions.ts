'use server';

import { revalidatePath } from 'next/cache';
import { requirePermission } from '@/lib/auth/context';
import { runAction, actionOk, type ActionResult } from '@/lib/http/action-result';
import { executeJob, JOB_NAMES, type JobName } from '@/server/jobs/jobs';
import { AppError } from '@/lib/errors/app-error';

/**
 * Manual job run. Deliberately the same code path as cron — a manual trigger gets the same
 * lock, the same history row and the same idempotency, so it cannot corrupt a scheduled run.
 */
export async function runJobNowAction(jobName: string): Promise<ActionResult<{ status: string }>> {
  return runAction(async () => {
    const session = await requirePermission('jobs.run');
    if (!(JOB_NAMES as readonly string[]).includes(jobName)) {
      throw AppError.validation(`Unknown job "${jobName}".`);
    }

    const result = await executeJob(jobName as JobName, { triggeredBy: 'manual', actorId: session.user.id });
    const status: string = result.status;
    revalidatePath('/jobs');

    if (result.status === 'FAILED') {
      return actionOk({ status }, result.message ?? 'The job failed — check the run history.');
    }
    if (result.status === 'SKIPPED') {
      return actionOk({ status }, 'Skipped: another run of this job is still in progress.');
    }
    return actionOk(
      { status },
      result.status === 'PARTIAL' ? 'Finished with some errors — see the run history.' : 'Job finished successfully.',
    );
  });
}
