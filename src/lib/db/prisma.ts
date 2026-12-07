import { PrismaClient } from '@prisma/client';

/**
 * Single PrismaClient instance per Node process.
 *
 * In development Next.js hot-reloads modules, so the client is cached on globalThis to
 * avoid exhausting MySQL connections. In production the module is evaluated once.
 */
const globalForPrisma = globalThis as unknown as { prisma?: PrismaClient };

export const prisma =
  globalForPrisma.prisma ??
  new PrismaClient({
    log: process.env.NODE_ENV === 'development' ? ['warn', 'error'] : ['error'],
  });

if (process.env.NODE_ENV !== 'production') globalForPrisma.prisma = prisma;

export type TxClient = Omit<PrismaClient, '$connect' | '$disconnect' | '$on' | '$transaction' | '$extends'>;

/** Run a callback inside an interactive transaction with a sensible timeout. */
export async function withTransaction<T>(
  fn: (tx: TxClient) => Promise<T>,
  options: { timeoutMs?: number; maxWaitMs?: number } = {},
): Promise<T> {
  return prisma.$transaction(fn, {
    timeout: options.timeoutMs ?? 20000,
    maxWait: options.maxWaitMs ?? 10000,
  });
}
