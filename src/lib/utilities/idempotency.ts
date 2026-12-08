import 'server-only';
import type { TxClient } from '@/lib/db/prisma';
import { prisma } from '@/lib/db/prisma';
import { AppError } from '@/lib/errors/app-error';

export interface IdempotencyRequest {
  key: string;
  scope: string;
  requestHash: string;
}

const TTL_MS = 30 * 24 * 60 * 60 * 1000;

/**
 * Reserve a write key inside the same transaction as the business mutation.
 * Returns the original response reference on a replay, or null for a new request.
 */
export async function beginIdempotency(tx: TxClient, request: IdempotencyRequest): Promise<string | null> {
  const existing = await tx.idempotencyKey.findUnique({ where: { key: request.key } });
  if (existing && existing.expiresAt && existing.expiresAt <= new Date()) {
    await tx.idempotencyKey.delete({ where: { key: request.key } });
  } else if (existing) {
    assertSameRequest(existing.scope, existing.requestHash, request);
    if (!existing.responseRef) throw AppError.conflict('This request is still being processed. Please retry shortly.');
    return existing.responseRef;
  }

  await tx.idempotencyKey.create({
    data: {
      key: request.key,
      scope: request.scope,
      requestHash: request.requestHash,
      expiresAt: new Date(Date.now() + TTL_MS),
    },
  });
  return null;
}

export async function completeIdempotency(tx: TxClient, request: IdempotencyRequest, responseRef: string): Promise<void> {
  await tx.idempotencyKey.update({
    where: { key: request.key },
    data: { responseRef },
  });
}

/** Resolve a winner after a concurrent request lost the unique-key insert race. */
export async function resolveIdempotency(request: IdempotencyRequest): Promise<string | null> {
  const existing = await prisma.idempotencyKey.findUnique({ where: { key: request.key } });
  if (!existing) return null;
  if (existing.expiresAt && existing.expiresAt <= new Date()) {
    await prisma.idempotencyKey.deleteMany({ where: { key: request.key, expiresAt: { lte: new Date() } } });
    return null;
  }
  assertSameRequest(existing.scope, existing.requestHash, request);
  if (!existing.responseRef) throw AppError.conflict('This request is still being processed. Please retry shortly.');
  return existing.responseRef;
}

function assertSameRequest(scope: string, hash: string | null, request: IdempotencyRequest) {
  if (scope !== request.scope || hash !== request.requestHash) {
    throw AppError.conflict('This submission key was already used for different details. Start a fresh request.');
  }
}
