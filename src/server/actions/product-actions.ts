'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { requirePermission } from '@/lib/auth/context';
import { runAction, actionOk, type ActionResult } from '@/lib/http/action-result';
import { createProduct, updateProduct, archiveProduct, upsertCategory, upsertBrand, createAttribute, productInputSchema, brandInputSchema } from '@/modules/products/product-service';
import { uploadImage, registerExternalImage } from '@/modules/media/storage';
import { prisma } from '@/lib/db/prisma';
import { AppError } from '@/lib/errors/app-error';
import { recordAudit } from '@/lib/utilities/audit';

const optionalId = z.string().trim().min(1).optional().nullable();

const variantSchema = z.object({
  id: optionalId,
  sku: z.string().trim().min(1, 'SKU is required').max(64),
  name: z.string().trim().max(160).optional().nullable(),
  priceOverride: z.string().trim().optional().nullable(),
  discountPriceOverride: z.string().trim().optional().nullable(),
  costOverride: z.string().trim().optional().nullable(),
  barcode: z.string().trim().max(80).optional().nullable(),
  isActive: z.boolean().optional().default(true),
  attributes: z
    .array(z.object({ attributeId: z.string().min(1), value: z.string().trim().min(1).max(120) }))
    .optional()
    .default([]),
});

const submitSchema = z.object({
  id: optionalId,
  name: z.string().trim().min(2, 'Product name is required').max(200),
  sku: z.string().trim().min(1, 'SKU is required').max(64),
  categoryId: optionalId,
  brandId: optionalId,
  description: z.string().trim().max(5000).optional().nullable(),
  basePrice: z.string().trim().min(1, 'Price is required'),
  baseDiscountPrice: z.string().trim().optional().nullable(),
  baseCost: z.string().trim().optional().default('0'),
  unitOfMeasure: z.string().trim().max(20).optional().default('pcs'),
  lowStockAlert: z.string().trim().optional().nullable(),
  status: z.enum(['DRAFT', 'ACTIVE', 'ARCHIVED']).default('ACTIVE'),
  isActive: z.boolean().default(true),
  hasVariants: z.boolean().default(false),
  variants: z.array(variantSchema).min(1),
  images: z
    .array(z.object({ mediaId: optionalId, externalUrl: z.string().trim().url().optional().nullable(), altText: z.string().trim().max(200).optional().nullable() }))
    .optional()
    .default([]),
});

/** Accept "1,250.50" from the UI and return a clean decimal string, or null. */
function normalise(value: string | null | undefined): string | null {
  if (value === null || value === undefined) return null;
  const text = String(value).replace(/,/g, '').trim();
  return text === '' ? null : text;
}

export async function saveProductAction(raw: unknown): Promise<ActionResult<{ productId: string }>> {
  return runAction(async () => {
    const session = await requirePermission('products.manage');
    const parsed = submitSchema.parse(raw);

    const payload = {
      ...parsed,
      basePrice: normalise(parsed.basePrice) ?? '0',
      baseDiscountPrice: normalise(parsed.baseDiscountPrice),
      baseCost: normalise(parsed.baseCost) ?? '0',
      lowStockAlert: normalise(parsed.lowStockAlert),
      variants: parsed.variants.map((variant) => ({
        ...variant,
        name: variant.name || undefined,
        barcode: variant.barcode || undefined,
        priceOverride: normalise(variant.priceOverride),
        discountPriceOverride: normalise(variant.discountPriceOverride),
        costOverride: normalise(variant.costOverride),
      })),
      images: parsed.images.map((image) => ({
        mediaId: image.mediaId ?? null,
        externalUrl: image.externalUrl || null,
        altText: image.altText || undefined,
      })),
    };

    productInputSchema.parse(payload);

    if (parsed.id) {
      await updateProduct(session, parsed.id, payload);
      revalidatePath('/products');
      revalidatePath(`/products/${parsed.id}`);
      return actionOk({ productId: parsed.id }, 'Product updated.');
    }

    const product = await createProduct(session, payload);
    revalidatePath('/products');
    return actionOk({ productId: product.id }, `Product ${product.name} created.`);
  });
}

export async function archiveProductAction(productId: string): Promise<ActionResult> {
  return runAction(async () => {
    const session = await requirePermission('products.manage');
    await archiveProduct(session, productId);
    revalidatePath('/products');
    revalidatePath(`/products/${productId}`);
    return actionOk(undefined, 'Product archived. Historical orders keep their snapshots.');
  });
}

export async function saveCategoryAction(input: { id?: string; name: string; parentId?: string | null; description?: string | null }): Promise<ActionResult<{ id: string }>> {
  return runAction(async () => {
    const session = await requirePermission('categories.manage');
    const category = await upsertCategory(
      session,
      { name: input.name, parentId: input.parentId ?? null, description: input.description || undefined },
      input.id,
    );
    revalidatePath('/products/categories');
    return actionOk({ id: category.id }, input.id ? 'Category updated.' : 'Category created.');
  });
}

export async function saveBrandAction(input: { id?: string; name: string }): Promise<ActionResult<{ id: string }>> {
  return runAction(async () => {
    const session = await requirePermission('categories.manage');
    const brand = await upsertBrand(session, brandInputSchema.parse(input), input.id);
    revalidatePath('/products/brands');
    return actionOk({ id: brand.id }, input.id ? 'Brand updated.' : 'Brand created.');
  });
}

export async function createAttributeAction(name: string): Promise<ActionResult<{ id: string }>> {
  return runAction(async () => {
    const session = await requirePermission('categories.manage');
    const input = z.string().trim().min(1, 'Enter an attribute name').max(60).parse(name);
    const attribute = await createAttribute(session, { name: input });
    revalidatePath('/products/attributes');
    revalidatePath('/catalog-settings');
    return actionOk({ id: attribute.id }, `Attribute ${attribute.name} is available for product variants.`);
  });
}

export async function setAttributeActiveAction(attributeId: string, isActive: boolean): Promise<ActionResult> {
  return runAction(async () => {
    const session = await requirePermission('categories.manage');
    const updated = await prisma.$transaction(async (tx) => {
      const attribute = await tx.attribute.findUnique({ where: { id: attributeId } });
      if (!attribute) throw AppError.notFound('Attribute not found.');
      const saved = await tx.attribute.update({ where: { id: attribute.id }, data: { isActive } });
      await recordAudit(tx, session, {
        action: isActive ? 'attribute.activate' : 'attribute.deactivate',
        entityType: 'Attribute',
        entityId: attribute.id,
        summary: `${isActive ? 'Activated' : 'Deactivated'} attribute ${attribute.name}`,
      });
      return saved;
    });
    revalidatePath('/products/attributes');
    revalidatePath('/catalog-settings');
    return actionOk(undefined, `${updated.name} ${isActive ? 'activated' : 'deactivated'}.`);
  });
}

/**
 * Upload product media. The browser sends a multipart form; we validate the real image
 * content server-side and store bytes outside the repository (see modules/media/storage).
 */
export async function uploadProductImageAction(formData: FormData): Promise<ActionResult<{ mediaId: string; url: string }>> {
  return runAction(async () => {
    const session = await requirePermission('products.media');
    const file = formData.get('file');
    if (!(file instanceof File)) throw AppError.validation('Select an image to upload.');
    const result = await uploadImage({ file, kind: 'PRODUCT', uploadedById: session.user.id });
    return actionOk(result, 'Image uploaded.');
  });
}

export async function registerExternalImageAction(url: string): Promise<ActionResult<{ mediaId: string; url: string }>> {
  return runAction(async () => {
    await requirePermission('products.media');
    const result = await registerExternalImage({ url });
    return actionOk({ mediaId: result.mediaId, url: result.url }, 'Image linked.');
  });
}

export async function deleteProductImageAction(mediaId: string): Promise<ActionResult> {
  return runAction(async () => {
    await requirePermission('products.media');
    const used = await prisma.productImage.count({ where: { mediaFileId: mediaId } });
    if (used > 0) throw AppError.conflict('This image is attached to a product. Remove it from the product first.');
    await prisma.productImage.deleteMany({ where: { mediaFileId: mediaId } });
    revalidatePath('/products');
    return actionOk(undefined, 'Image removed.');
  });
}
