import { ZodError } from 'zod';
import { Prisma } from '@prisma/client';
import { isAppError } from '@/lib/errors/app-error';

/**
 * Result envelope returned by every server action.
 *
 * Server actions must never throw raw errors at the client (stack traces and SQL leak
 * through Next's error handling), so each action catches and converts failures into a
 * predictable union the forms can render.
 */
export type ActionResult<T = undefined> =
  | { ok: true; data: T; message?: string }
  | { ok: false; message: string; fieldErrors?: Record<string, string[]> };

export function actionOk(data?: undefined, message?: string): ActionResult<undefined>;
export function actionOk<T>(data: T, message?: string): ActionResult<T>;
export function actionOk<T>(data?: T, message?: string) {
  return { ok: true as const, data: data as T, message };
}

export function actionFail(message: string, fieldErrors?: Record<string, string[]>): ActionResult<never> {
  return { ok: false as const, message, fieldErrors };
}

/** Convert any thrown value into a user-safe action failure. */
export function toActionFailure(error: unknown): ActionResult<never> {
  if (error instanceof ZodError) {
    const fieldErrors: Record<string, string[]> = {};
    for (const issue of error.issues) {
      const key = issue.path.join('.') || '_form';
      fieldErrors[key] = [...(fieldErrors[key] ?? []), issue.message];
    }
    const first = error.issues[0];
    return actionFail(
      first ? `${first.path.join('.') || 'Input'}: ${first.message}` : 'Please check the highlighted fields.',
      fieldErrors,
    );
  }

  // Database unreachable / driver missing: be honest about it, and confirm nothing was saved.
  if (
    error instanceof Prisma.PrismaClientInitializationError ||
    (error instanceof Error && /PrismaClientInitializationError|Can't reach database server|ECONNREFUSED|ETIMEDOUT/.test(error.message))
  ) {
    return actionFail('The database is not reachable right now. Nothing was saved — please retry in a moment.');
  }

  if (error instanceof Prisma.PrismaClientKnownRequestError) {
    if (error.code === 'P2002') {
      const target = error.meta?.target;
      const field = Array.isArray(target) ? target.join(', ') : String(target ?? 'value');
      return actionFail(`A record with this ${field} already exists.`);
    }
    if (error.code === 'P2003') return actionFail('This record is linked to other data and cannot be changed.');
    if (error.code === 'P2025') return actionFail('The record no longer exists. Refresh and try again.');
    if (error.code === 'P2034') return actionFail('The operation collided with another change. Please retry.');
    return actionFail('A database error occurred. No changes were saved.');
  }

  if (isAppError(error)) {
    return actionFail(error.message, error.details as Record<string, string[]> | undefined);
  }

  return actionFail('Something went wrong. No changes were saved — please try again.');
}

/** Guard for `<form action={...}>`: Next requires void returns. */
export async function runAction<T>(fn: () => Promise<ActionResult<T>>): Promise<ActionResult<T>> {
  try {
    return await fn();
  } catch (error) {
    return toActionFailure(error);
  }
}
