import { NextResponse } from 'next/server';
import { requireAuth } from '@/lib/auth/context';
import { prisma } from '@/lib/db/prisma';
import { fail } from '@/lib/http/api';

export async function POST() {
  try {
    const session = await requireAuth();
    const result = await prisma.notification.updateMany({
      where: { userId: session.user.id, readAt: null },
      data: { readAt: new Date() },
    });
    return NextResponse.json({ data: { updated: result.count } });
  } catch (error) {
    return fail(error, { route: 'POST /api/notifications/read-all' });
  }
}
