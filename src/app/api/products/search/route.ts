import { NextResponse } from 'next/server';
import { requireAuth, hasPermission } from '@/lib/auth/context';
import { prisma } from '@/lib/db/prisma';
import { fail } from '@/lib/http/api';
import { AppError } from '@/lib/errors/app-error';

/**
 * GET /api/products/search?q=&storeId=
 *
 * Lightweight catalogue search for the order builder. Returns availability for the
 * selected store so the operator sees what can actually be sold before confirming.
 * Capped at 20 results — this is a typeahead, not a browsing endpoint.
 */
export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  try {
    const session = await requireAuth();
    if (!hasPermission(session, 'orders.create') && !hasPermission(session, 'products.view')) {
      throw AppError.forbidden('You do not have access to the catalogue.');
    }

    const url = new URL(request.url);
    const query = (url.searchParams.get('q') ?? '').trim();
    const storeId = url.searchParams.get('storeId') ?? session.activeStoreId;

    if (query.length < 2) return NextResponse.json({ data: [] });

    const variants = await prisma.productVariant.findMany({
      where: {
        isActive: true,
        product: { isActive: true, status: 'ACTIVE' },
        OR: [
          { sku: { contains: query } },
          { barcode: { contains: query } },
          { name: { contains: query } },
          { product: { name: { contains: query } } },
          { product: { sku: { contains: query } } },
        ],
      },
      take: 20,
      include: {
        product: {
          select: {
            id: true,
            name: true,
            basePrice: true,
            baseDiscountPrice: true,
            baseCost: true,
            images: { orderBy: [{ isPrimary: 'desc' }, { sortOrder: 'asc' }], take: 1, select: { mediaFileId: true, externalUrl: true } },
          },
        },
        attributes: { include: { attribute: { select: { name: true } } }, orderBy: { sortOrder: 'asc' } },
        inventory: storeId ? { where: { storeId }, select: { quantityOnHand: true, quantityReserved: true } } : false,
      },
      orderBy: [{ product: { name: 'asc' } }, { sortOrder: 'asc' }],
    });

    const data = variants.map((variant) => {
      const price = variant.priceOverride ?? variant.product.basePrice;
      const discountPrice = variant.discountPriceOverride ?? variant.product.baseDiscountPrice;
      const balance = variant.inventory?.[0];
      const onHand = balance ? Number(balance.quantityOnHand) : 0;
      const reserved = balance ? Number(balance.quantityReserved) : 0;
      return {
        variantId: variant.id,
        productId: variant.product.id,
        productName: variant.product.name,
        variantName: variant.name,
        sku: variant.sku,
        barcode: variant.barcode,
        attributes: variant.attributes.map((a) => `${a.attribute.name}: ${a.value}`).join(', '),
        price: String(price),
        cost: String(variant.costOverride ?? variant.product.baseCost),
        discountPrice: discountPrice ? String(discountPrice) : null,
        imageUrl: variant.product.images[0]
          ? (variant.product.images[0].externalUrl ?? (variant.product.images[0].mediaFileId ? `/api/media/${variant.product.images[0].mediaFileId}` : null))
          : null,
        available: Math.max(0, onHand - reserved),
      };
    });

    return NextResponse.json({ data });
  } catch (error) {
    return fail(error, { route: 'GET /api/products/search' });
  }
}
