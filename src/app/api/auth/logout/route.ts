import { NextResponse } from 'next/server';
import { destroySession, getSession } from '@/lib/auth/session';
import { logger } from '@/lib/logging/logger';

/** POST /api/auth/logout — revokes the session row and clears the cookie. */
export async function POST() {
  const session = await getSession();
  await destroySession();
  if (session) logger.info('auth.logout', { userId: session.user.id });
  return NextResponse.json({ data: { ok: true } });
}
