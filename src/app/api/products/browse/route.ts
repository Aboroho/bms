import { NextResponse } from 'next/server';
import { requireAuth, hasPermission, assertStoreAccess } from '@/lib/auth/context';
import { prisma } from '@/lib/db/prisma';
import { fail } from '@/lib/http/api';
import { AppError } from '@/lib/errors/app-error';

/** Grouped base-product catalogue for the e-commerce-style order product selector. */
export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  try {
    const session = await requireAuth();
    if (!hasPermission(session, 'orders.create') && !hasPermission(session, 'products.view')) throw AppError.forbidden('You do not have access to the catalogue.');
    const url = new URL(request.url);
    const query = (url.searchParams.get('q') ?? '').trim();
    const storeId = url.searchParams.get('storeId') ?? session.activeStoreId;
    if (storeId) assertStoreAccess(session, storeId);
    const products = await prisma.product.findMany({
      where: {
        isActive: true,
        status: 'ACTIVE',
        ...(query ? { OR: [
          { name: { contains: query } },
          { sku: { contains: query } },
          { variants: { some: { sku: { contains: query } } } },
          { variants: { some: { barcode: { contains: query } } } },
        ] } : {}),
      },
      take: 20,
      orderBy: [{ name: 'asc' }, { id: 'asc' }],
      include: {
        images: { orderBy: [{ isPrimary: 'desc' }, { sortOrder: 'asc' }], take: 1, select: { mediaFileId: true, externalUrl: true } },
        variants: {
          where: { isActive: true },
          orderBy: { sortOrder: 'asc' },
          include: {
            attributes: { include: { attribute: { select: { name: true } } }, orderBy: { sortOrder: 'asc' } },
            inventory: storeId ? { where: { storeId }, select: { quantityOnHand: true, quantityReserved: true } } : false,
          },
        },
      },
    });
    const data = products.map((product) => ({
      productId: product.id,
      productName: product.name,
      sku: product.sku,
      imageUrl: product.images[0] ? (product.images[0].externalUrl ?? (product.images[0].mediaFileId ? `/api/media/${product.images[0].mediaFileId}` : null)) : null,
      basePrice: product.basePrice.toString(),
      baseDiscountPrice: product.baseDiscountPrice?.toString() ?? null,
      variants: product.variants.map((variant) => {
        const balance = variant.inventory?.[0];
        return {
          variantId: variant.id,
          variantName: variant.name,
          sku: variant.sku,
          barcode: variant.barcode,
          attributes: variant.attributes.map((attribute) => `${attribute.attribute.name}: ${attribute.value}`).join(', '),
          price: (variant.priceOverride ?? product.basePrice).toString(),
          discountPrice: (variant.discountPriceOverride ?? product.baseDiscountPrice)?.toString() ?? null,
          available: Math.max(0, Number(balance?.quantityOnHand ?? 0) - Number(balance?.quantityReserved ?? 0)),
        };
      }),
    }));
    return NextResponse.json({ data });
  } catch (error) {
    return fail(error, { route: 'GET /api/products/browse' });
  }
}
