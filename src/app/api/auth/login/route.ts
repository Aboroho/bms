import { NextResponse } from 'next/server';
import { z } from 'zod';
import { attemptLogin } from '@/lib/auth/login';
import { createSession } from '@/lib/auth/session';
import { prisma } from '@/lib/db/prisma';
import { logger } from '@/lib/logging/logger';
import { fail, getClientMeta } from '@/lib/http/api';

/**
 * POST /api/auth/login
 * Public. Rate limited per email and per IP (see lib/auth/login.ts).
 * Sets an HttpOnly session cookie on success.
 */
const schema = z.object({
  email: z.string().trim().toLowerCase().email().max(191),
  password: z.string().min(1).max(200),
});

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
  const meta = getClientMeta(request);
  try {
    const body = schema.parse(await request.json());
    const result = await attemptLogin(body.email, body.password, meta);

    if (!result.ok || !result.userId) {
      return NextResponse.json(
        { error: { code: 'UNAUTHENTICATED', message: result.reason ?? 'Invalid email or password.' } },
        { status: 401, headers: result.retryAfterSeconds ? { 'Retry-After': String(result.retryAfterSeconds) } : undefined },
      );
    }

    const user = await prisma.user.findUnique({
      where: { id: result.userId },
      include: { storeAccess: true, roles: true },
    });
    const storeId = user?.defaultStoreId ?? user?.storeAccess[0]?.storeId ?? null;
    await createSession(result.userId, meta);
    if (storeId) {
      await prisma.session.updateMany({
        where: { userId: result.userId, revokedAt: null },
        data: { activeStoreId: storeId },
      });
    }

    logger.info('auth.login', { userId: result.userId, ip: meta.ip });
    return NextResponse.json({
      redirectTo: user?.mustChangePass ? '/account/password' : '/dashboard',
    });
  } catch (error) {
    return fail(error, { route: 'POST /api/auth/login' });
  }
}
