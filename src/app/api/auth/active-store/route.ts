import { NextResponse } from 'next/server';
import { z } from 'zod';
import { requireAuth } from '@/lib/auth/context';
import { prisma } from '@/lib/db/prisma';
import { fail } from '@/lib/http/api';
import { AppError } from '@/lib/errors/app-error';

const schema = z.object({ storeId: z.string().min(1).nullable() });

/** POST /api/auth/active-store — persists the acting store for all server queries. */
export async function POST(request: Request) {
  try {
    const session = await requireAuth();
    const { storeId } = schema.parse(await request.json());

    if (storeId) {
      if (!session.canAccessAllStores && !session.accessibleStoreIds.includes(storeId)) {
        throw AppError.forbidden('You do not have access to that store.');
      }
      const store = await prisma.store.findFirst({ where: { id: storeId, isActive: true }, select: { id: true } });
      if (!store) throw AppError.notFound('Store not found.');
    } else if (!session.canAccessAllStores) {
      throw AppError.forbidden('You can only view a single store.');
    }

    await prisma.session.update({ where: { id: session.sessionId }, data: { activeStoreId: storeId } });
    return NextResponse.json({ data: { storeId } });
  } catch (error) {
    return fail(error, { route: 'POST /api/auth/active-store' });
  }
}
