/**
 * Test setup.
 *
 * Two production-only dependencies are neutralised here:
 *  1. `server-only` — a bundler guard that does not exist in plain Node.
 *  2. The Prisma client — this environment ships stub engines, so a module-level
 *     PrismaClient must never be constructed or connected from a unit test.
 *
 * Nothing under test touches a database: the units are validation, arithmetic and policy.
 */
import { vi } from 'vitest';

vi.mock('server-only', () => ({}));

vi.mock('@/lib/db/prisma', () => {
  const notConnected = () => {
    throw new Error('Unit tests must not hit the database.');
  };
  const stub = {
    $transaction: vi.fn(notConnected),
    $queryRaw: vi.fn(notConnected),
    $executeRaw: vi.fn(notConnected),
    $connect: vi.fn(),
    $disconnect: vi.fn(),
  };
  return {
    prisma: stub,
    withTransaction: notConnected,
    withDeadlockRetry: notConnected,
  };
});

export {};
