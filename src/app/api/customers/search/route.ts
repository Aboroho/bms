import { NextResponse } from 'next/server';
import { requireAuth, hasPermission } from '@/lib/auth/context';
import { prisma } from '@/lib/db/prisma';
import { fail } from '@/lib/http/api';
import { AppError } from '@/lib/errors/app-error';

/** GET /api/customers/search?q= — typeahead for the order builder. */
export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  try {
    const session = await requireAuth();
    if (!hasPermission(session, 'orders.create') && !hasPermission(session, 'customers.view')) {
      throw AppError.forbidden('You do not have access to customer records.');
    }
    const query = (new URL(request.url).searchParams.get('q') ?? '').trim();
    if (query.length < 2) return NextResponse.json({ data: [] });

    const customers = await prisma.customer.findMany({
      where: {
        isActive: true,
        OR: [{ phone: { contains: query } }, { name: { contains: query } }, { code: { contains: query } }],
      },
      take: 12,
      orderBy: [{ totalOrders: 'desc' }, { name: 'asc' }],
      select: {
        id: true,
        name: true,
        phone: true,
        email: true,
        addressLine: true,
        area: true,
        city: true,
        district: true,
        postcode: true,
        totalOrders: true,
        totalSpent: true,
      },
    });

    return NextResponse.json({ data: customers.map((c) => ({ ...c, totalSpent: String(c.totalSpent) })) });
  } catch (error) {
    return fail(error, { route: 'GET /api/customers/search' });
  }
}
