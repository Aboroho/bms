import 'server-only';
import { z } from 'zod';
import { prisma, type TxClient } from '@/lib/db/prisma';
import { AppError } from '@/lib/errors/app-error';
import { recordAudit } from '@/lib/utilities/audit';
import { slugify, uniqueSlug } from '@/lib/utilities/slug';
import type { ActiveSession } from '@/lib/auth/session';
import { money, optionalCuid, optionalTrimmed, trimmedString, positiveDecimal } from '@/lib/validation/common';

/**
 * Product catalogue service.
 *
 * A product always has at least one variant (the "base variant") because inventory, costs
 * and order lines are all keyed by variant. A product with `hasVariants = false` simply has
 * one variant that inherits every price from the product, which keeps the data model
 * uniform and avoids two parallel code paths.
 */

const variantInput = z.object({
  id: optionalCuid,
  sku: trimmedString(1, 64),
  name: optionalTrimmed(160),
  priceOverride: money.optional().nullable(),
  discountPriceOverride: money.optional().nullable(),
  costOverride: money.optional().nullable(),
  barcode: optionalTrimmed(80),
  isActive: z.boolean().optional().default(true),
  attributes: z
    .array(z.object({ attributeId: z.string().min(1), value: trimmedString(1, 120) }))
    .optional()
    .default([]),
});

export const productInputSchema = z.object({
  name: trimmedString(2, 200),
  sku: trimmedString(1, 64),
  categoryId: optionalCuid,
  brandId: optionalCuid,
  description: z.string().max(5000).optional().nullable(),
  basePrice: money,
  baseDiscountPrice: money.optional().nullable(),
  baseCost: money.optional().default('0'),
  unitOfMeasure: z.string().max(20).optional().default('pcs'),
  lowStockAlert: positiveDecimal.optional().nullable(),
  status: z.enum(['DRAFT', 'ACTIVE', 'ARCHIVED']).optional().default('ACTIVE'),
  isActive: z.boolean().optional().default(true),
  hasVariants: z.boolean().optional().default(false),
  variants: z.array(variantInput).min(1, 'A product needs at least one variant'),
  images: z
    .array(z.object({ mediaId: optionalCuid, externalUrl: z.string().url().optional().nullable(), altText: optionalTrimmed(200) }))
    .optional()
    .default([]),
});

export type ProductInput = z.input<typeof productInputSchema>;

export async function createProduct(session: ActiveSession, raw: ProductInput) {
  const input = productInputSchema.parse(raw);
  validateVariantUniqueness(input);

  return prisma.$transaction(async (tx) => {
    await assertSkusAvailable(tx, input.sku, input.variants.map((v) => v.sku));

    const product = await tx.product.create({
      data: {
        sku: input.sku,
        name: input.name,
        slug: uniqueSlug(input.name, Date.now().toString(36)),
        categoryId: input.categoryId ?? null,
        brandId: input.brandId ?? null,
        description: input.description ?? null,
        basePrice: input.basePrice,
        baseDiscountPrice: input.baseDiscountPrice ?? null,
        baseCost: input.baseCost ?? '0',
        unitOfMeasure: input.unitOfMeasure,
        lowStockAlert: input.lowStockAlert ?? null,
        status: input.status,
        isActive: input.isActive,
        hasVariants: input.hasVariants,
        createdById: session.user.id,
        variants: { create: input.variants.map((v, index) => variantCreateData(v, index)) },
        images: input.images.length
          ? {
              create: input.images.map((image, index) => ({
                mediaFileId: image.mediaId ?? null,
                externalUrl: image.externalUrl ?? null,
                altText: image.altText ?? null,
                sortOrder: index,
                isPrimary: index === 0,
              })),
            }
          : undefined,
      },
      include: { variants: true },
    });

    await recordAudit(tx, session, {
      action: 'product.create',
      entityType: 'Product',
      entityId: product.id,
      summary: `Created product ${product.name} (${product.sku}) with ${product.variants.length} variant(s)`,
    });

    return product;
  });
}

export async function updateProduct(session: ActiveSession, productId: string, raw: ProductInput) {
  const input = productInputSchema.parse(raw);
  validateVariantUniqueness(input);

  return prisma.$transaction(async (tx) => {
    const existing = await tx.product.findUnique({ where: { id: productId }, include: { variants: true } });
    if (!existing) throw AppError.notFound('Product not found.');
    await assertSkusAvailable(tx, input.sku, input.variants.map((v) => v.sku), productId);

    const keepVariantIds = new Set(input.variants.map((v) => v.id).filter((id): id is string => !!id));
    const removedVariants = existing.variants.filter((v) => !keepVariantIds.has(v.id));

    // Variants that already have history cannot be deleted — deactivate instead so that
    // historical orders/movements keep their references.
    for (const variant of removedVariants) {
      const [orderCount, movementCount, purchaseCount] = await Promise.all([
        tx.orderItem.count({ where: { variantId: variant.id } }),
        tx.inventoryMovement.count({ where: { variantId: variant.id } }),
        tx.purchaseItem.count({ where: { variantId: variant.id } }),
      ]);
      if (orderCount + movementCount + purchaseCount > 0) {
        await tx.productVariant.update({ where: { id: variant.id }, data: { isActive: false } });
      } else {
        await tx.productVariant.delete({ where: { id: variant.id } });
      }
    }

    const product = await tx.product.update({
      where: { id: productId },
      data: {
        sku: input.sku,
        name: input.name,
        categoryId: input.categoryId ?? null,
        brandId: input.brandId ?? null,
        description: input.description ?? null,
        basePrice: input.basePrice,
        baseDiscountPrice: input.baseDiscountPrice ?? null,
        baseCost: input.baseCost ?? '0',
        unitOfMeasure: input.unitOfMeasure,
        lowStockAlert: input.lowStockAlert ?? null,
        status: input.status,
        isActive: input.isActive,
        hasVariants: input.hasVariants,
      },
    });

    for (const [index, variant] of input.variants.entries()) {
      if (variant.id) {
        await tx.productVariant.update({
          where: { id: variant.id },
          data: {
            sku: variant.sku,
            name: variant.name ?? null,
            priceOverride: variant.priceOverride ?? null,
            discountPriceOverride: variant.discountPriceOverride ?? null,
            costOverride: variant.costOverride ?? null,
            barcode: variant.barcode ?? null,
            isActive: variant.isActive ?? true,
            sortOrder: index,
            attributes: {
              deleteMany: {},
              create: variant.attributes?.map((a, i) => ({ attributeId: a.attributeId, value: a.value, sortOrder: i })) ?? [],
            },
          },
        });
      } else {
        await tx.productVariant.create({
          data: { ...variantCreateData(variant, index), productId },
        });
      }
    }

    // Replace the image set (order + primary flag are positional)
    await tx.productImage.deleteMany({ where: { productId } });
    if (input.images.length) {
      await tx.productImage.createMany({
        data: input.images.map((image, index) => ({
          productId,
          mediaFileId: image.mediaId ?? null,
          externalUrl: image.externalUrl ?? null,
          altText: image.altText ?? null,
          sortOrder: index,
          isPrimary: index === 0,
        })),
      });
    }

    await recordAudit(tx, session, {
      action: 'product.update',
      entityType: 'Product',
      entityId: productId,
      summary: `Updated product ${product.name} (${product.sku})`,
      changes: {
        price: { from: existing.basePrice.toString(), to: input.basePrice },
        status: { from: existing.status, to: input.status },
      },
    });

    return product;
  });
}

function variantCreateData(variant: z.infer<typeof variantInput>, index: number) {
  return {
    sku: variant.sku,
    name: variant.name ?? null,
    priceOverride: variant.priceOverride ?? null,
    discountPriceOverride: variant.discountPriceOverride ?? null,
    costOverride: variant.costOverride ?? null,
    barcode: variant.barcode ?? null,
    isActive: variant.isActive ?? true,
    sortOrder: index,
    attributes: {
      create: variant.attributes?.map((a, i) => ({ attributeId: a.attributeId, value: a.value, sortOrder: i })) ?? [],
    },
  };
}

function validateVariantUniqueness(input: z.infer<typeof productInputSchema>) {
  const seen = new Set<string>();
  let baseVariantCount = 0;
  for (const variant of input.variants) {
    if (seen.has(variant.sku)) throw AppError.validation(`Duplicate variant SKU "${variant.sku}".`);
    seen.add(variant.sku);
    if (variant.sku === input.sku) baseVariantCount++;
  }
  if (seen.has(input.sku) && input.variants.length > 1) {
    // Allowed only when a single variant mirrors the product SKU.
    if (!(input.variants.length === 1)) {
      throw AppError.validation('A variant cannot reuse the product SKU when the product has multiple variants.');
    }
  }
  if (!input.variants.length) throw AppError.validation('A product needs at least one variant.');
}

async function assertSkusAvailable(tx: TxClient, productSku: string, variantSkus: string[], excludeProductId?: string) {
  const clash = await tx.product.findFirst({
    where: { sku: productSku, ...(excludeProductId ? { id: { not: excludeProductId } } : {}) },
    select: { id: true },
  });
  if (clash) throw AppError.conflict(`The SKU "${productSku}" is already used by another product.`);

  const variantClash = await tx.productVariant.findFirst({
    where: {
      sku: { in: variantSkus },
      ...(excludeProductId ? { productId: { not: excludeProductId } } : {}),
    },
    select: { sku: true },
  });
  if (variantClash) throw AppError.conflict(`The variant SKU "${variantClash.sku}" is already in use.`);
}

export async function archiveProduct(session: ActiveSession, productId: string) {
  return prisma.$transaction(async (tx) => {
    const product = await tx.product.findUnique({ where: { id: productId } });
    if (!product) throw AppError.notFound('Product not found.');
    await tx.product.update({ where: { id: productId }, data: { status: 'ARCHIVED', isActive: false } });
    await recordAudit(tx, session, {
      action: 'product.archive',
      entityType: 'Product',
      entityId: productId,
      summary: `Archived product ${product.name} (${product.sku})`,
    });
    return { ok: true };
  });
}

export const categoryInputSchema = z.object({
  name: trimmedString(2, 120),
  parentId: optionalCuid,
  description: optionalTrimmed(500),
  isActive: z.boolean().optional().default(true),
});

export async function upsertCategory(session: ActiveSession, input: z.input<typeof categoryInputSchema>, id?: string) {
  const data = categoryInputSchema.parse(input);
  return prisma.$transaction(async (tx) => {
    if (id) {
      const category = await tx.category.update({
        where: { id },
        data: { name: data.name, parentId: data.parentId ?? null, description: data.description ?? null, isActive: data.isActive },
      });
      await recordAudit(tx, session, { action: 'category.update', entityType: 'Category', entityId: id, summary: `Updated category ${category.name}` });
      return category;
    }
    const category = await tx.category.create({
      data: {
        name: data.name,
        slug: uniqueSlug(data.name, Date.now().toString(36)),
        parentId: data.parentId ?? null,
        description: data.description ?? null,
        isActive: data.isActive,
      },
    });
    await recordAudit(tx, session, { action: 'category.create', entityType: 'Category', entityId: category.id, summary: `Created category ${category.name}` });
    return category;
  });
}

export const brandInputSchema = z.object({ name: trimmedString(2, 120), isActive: z.boolean().optional().default(true) });

export async function upsertBrand(session: ActiveSession, input: z.input<typeof brandInputSchema>, id?: string) {
  const data = brandInputSchema.parse(input);
  return prisma.$transaction(async (tx) => {
    if (id) {
      const brand = await tx.brand.update({ where: { id }, data: { name: data.name, isActive: data.isActive } });
      await recordAudit(tx, session, { action: 'brand.update', entityType: 'Brand', entityId: id, summary: `Updated brand ${brand.name}` });
      return brand;
    }
    const brand = await tx.brand.create({
      data: { name: data.name, slug: uniqueSlug(data.name, Date.now().toString(36)), isActive: data.isActive },
    });
    await recordAudit(tx, session, { action: 'brand.create', entityType: 'Brand', entityId: brand.id, summary: `Created brand ${brand.name}` });
    return brand;
  });
}

export const attributeInputSchema = z.object({
  name: trimmedString(1, 60),
  values: z.array(trimmedString(1, 120)).optional().default([]),
});

/** Attributes are global definitions; suggesting values is a UI concern, not a constraint. */
export async function createAttribute(session: ActiveSession, input: z.input<typeof attributeInputSchema>) {
  const data = attributeInputSchema.parse(input);
  return prisma.$transaction(async (tx) => {
    const existing = await tx.attribute.findUnique({ where: { name: data.name } });
    if (existing) return existing;
    const attribute = await tx.attribute.create({ data: { name: data.name } });
    await recordAudit(tx, session, {
      action: 'attribute.create',
      entityType: 'Attribute',
      entityId: attribute.id,
      summary: `Created attribute ${attribute.name}`,
    });
    return attribute;
  });
}

export { slugify };
