import 'server-only';
import { NextResponse } from 'next/server';
import { ZodError } from 'zod';
import { Prisma } from '@prisma/client';
import { AppError, isAppError, toErrorResponse } from '@/lib/errors/app-error';
import { logger } from '@/lib/logging/logger';

/**
 * Shared route-handler plumbing so every API returns the same envelope and no handler
 * accidentally leaks internals:
 *   success → { data: ... }  (or the handler's payload)
 *   failure → { error: { code, message, details? } }
 */
export function ok<T>(data: T, init?: ResponseInit) {
  return NextResponse.json({ data }, init);
}

export function created<T>(data: T) {
  return NextResponse.json({ data }, { status: 201 });
}

export function noContent() {
  return new NextResponse(null, { status: 204 });
}

export function fail(error: unknown, context?: { route?: string; userId?: string | null }) {
  if (error instanceof ZodError) {
    return NextResponse.json(
      {
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Some fields need attention.',
          details: error.issues.map((issue) => ({ path: issue.path.join('.'), message: issue.message })),
        },
      },
      { status: 422 },
    );
  }

  // The database is unreachable or its driver cannot load. That is not the caller's fault and
  // it is not a code bug to hide behind "unexpected": say so, and log it for the operator.
  if (
    error instanceof Prisma.PrismaClientInitializationError ||
    (error instanceof Error && /PrismaClientInitializationError|Can't reach database server|ECONNREFUSED|ETIMEDOUT/.test(error.message))
  ) {
    logger.error('api.database_unavailable', {
      route: context?.route,
      message: error instanceof Error ? error.message.slice(0, 300) : 'unknown',
    });
    return NextResponse.json(
      {
        error: {
          code: 'DATABASE_UNAVAILABLE',
          message: 'The database is not reachable right now. Nothing was saved — please retry in a moment.',
        },
      },
      { status: 503 },
    );
  }

  if (error instanceof Prisma.PrismaClientKnownRequestError) {
    if (error.code === 'P2002') {
      const target = (error.meta?.target as string[] | string | undefined) ?? 'value';
      return NextResponse.json(
        {
          error: {
            code: 'CONFLICT',
            message: `That ${Array.isArray(target) ? target.join(', ') : target} is already in use.`,
          },
        },
        { status: 409 },
      );
    }
    if (error.code === 'P2003') {
      return NextResponse.json(
        { error: { code: 'CONFLICT', message: 'This record is still referenced by other data and cannot be changed.' } },
        { status: 409 },
      );
    }
    if (error.code === 'P2025') {
      return NextResponse.json({ error: { code: 'NOT_FOUND', message: 'The record no longer exists.' } }, { status: 404 });
    }
    logger.exception('api.prisma_error', error, { route: context?.route, code: error.code });
    return NextResponse.json(
      { error: { code: 'INTERNAL_ERROR', message: 'A database error occurred. The team has been notified.' } },
      { status: 500 },
    );
  }

  if (isAppError(error)) {
    if (error.status >= 500) {
      logger.error('api.app_error', { route: context?.route, code: error.code, message: error.message });
    }
    const { status, body } = toErrorResponse(error);
    return NextResponse.json(body, { status });
  }

  logger.exception('api.unhandled_error', error, { route: context?.route, userId: context?.userId });
  return NextResponse.json(
    { error: { code: 'INTERNAL_ERROR', message: 'An unexpected error occurred. Please try again.' } },
    { status: 500 },
  );
}

/** Parse and validate a JSON body, throwing a ZodError on failure. */
export async function readJson<T>(request: Request, schema: { parse: (value: unknown) => T }): Promise<T> {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    throw AppError.validation('The request body must be valid JSON.');
  }
  return schema.parse(body);
}

export function getClientMeta(request: Request) {
  const forwarded = request.headers.get('x-forwarded-for');
  const ip = forwarded?.split(',')[0]?.trim() ?? request.headers.get('x-real-ip') ?? undefined;
  return { ip, userAgent: request.headers.get('user-agent') ?? undefined };
}
