'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { requirePermission } from '@/lib/auth/context';
import { runAction, actionOk, type ActionResult } from '@/lib/http/action-result';
import {
  createStockAdjustment,
  createStoreTransfer,
  dispatchTransfer,
  receiveTransfer,
} from '@/modules/purchasing/purchasing-service';
import { prisma } from '@/lib/db/prisma';
import { AppError } from '@/lib/errors/app-error';

const decimal = z
  .union([z.string(), z.number()])
  .transform((value, ctx) => {
    const text = String(value).replace(/,/g, '').trim();
    if (!/^\d+(\.\d{1,3})?$/.test(text) || Number(text) <= 0) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'Enter a quantity greater than zero.' });
      return z.NEVER;
    }
    return text;
  });

const adjustmentSchema = z.object({
  storeId: z.string().min(1, 'Select a store'),
  direction: z.enum(['IN', 'OUT']),
  reason: z.enum(['DAMAGE', 'LOSS', 'THEFT', 'EXPIRY', 'FOUND', 'DATA_CORRECTION', 'SUPPLIER_SHORTAGE', 'OTHER']),
  notes: z.string().trim().min(5, 'Explain the adjustment (at least 5 characters)').max(400),
  items: z
    .array(
      z.object({
        variantId: z.string().min(1),
        quantity: decimal,
        bin: z.enum(['ON_HAND', 'DAMAGED', 'AWAITING_INSPECTION']).optional().default('ON_HAND'),
      }),
    )
    .min(1, 'Add at least one product'),
});

export async function createAdjustmentAction(raw: unknown): Promise<ActionResult<{ reference: string }>> {
  return runAction(async () => {
    const session = await requirePermission('inventory.adjust');
    const input = adjustmentSchema.parse(raw);
    const result = await createStockAdjustment(session, input);
    revalidatePath('/inventory');
    revalidatePath('/inventory/adjustments');
    return actionOk({ reference: result.reference }, `Adjustment ${result.reference} posted.`);
  });
}

const transferSchema = z.object({
  fromStoreId: z.string().min(1, 'Select the source store'),
  toStoreId: z.string().min(1, 'Select the destination store'),
  notes: z.string().trim().max(500).optional().nullable(),
  items: z.array(z.object({ variantId: z.string().min(1), quantity: decimal })).min(1, 'Add at least one product'),
});

export async function createTransferAction(raw: unknown): Promise<ActionResult<{ reference: string; transferId: string }>> {
  return runAction(async () => {
    const session = await requirePermission('inventory.transfer');
    const input = transferSchema.parse(raw);
    const result = await createStoreTransfer(session, {
      fromStoreId: input.fromStoreId,
      toStoreId: input.toStoreId,
      notes: input.notes || undefined,
      items: input.items.map((item) => ({ variantId: item.variantId, quantity: item.quantity })),
    });
    revalidatePath('/inventory/transfers');
    return actionOk({ reference: result.reference, transferId: result.transferId }, `Transfer ${result.reference} created as a draft.`);
  });
}

export async function dispatchTransferAction(transferId: string): Promise<ActionResult> {
  return runAction(async () => {
    const session = await requirePermission('inventory.transfer');
    await dispatchTransfer(session, transferId);
    revalidatePath('/inventory/transfers');
    revalidatePath(`/inventory/transfers/${transferId}`);
    return actionOk(undefined, 'Transfer dispatched — stock is now in transit.');
  });
}

export async function receiveTransferAction(
  transferId: string,
  lines?: Array<{ itemId: string; receivedQuantity: string }>,
): Promise<ActionResult> {
  return runAction(async () => {
    const session = await requirePermission('inventory.transfer');
    await receiveTransfer(session, transferId, lines);
    revalidatePath('/inventory/transfers');
    revalidatePath(`/inventory/transfers/${transferId}`);
    return actionOk(undefined, 'Transfer received into the destination store.');
  });
}

/** Set (or clear) the reorder point for a variant's store balance. */
export async function setReorderPointAction(input: {
  storeId: string;
  variantId: string;
  lowStockAlert: string | null;
}): Promise<ActionResult> {
  return runAction(async () => {
    await requirePermission('inventory.adjust');
    const variant = await prisma.productVariant.findUnique({ where: { id: input.variantId }, select: { productId: true } });
    if (!variant) throw AppError.notFound('Product variant not found.');
    const trimmed = input.lowStockAlert?.trim();
    if (trimmed && !/^\d+(\.\d{1,3})?$/.test(trimmed)) throw AppError.validation('Enter a valid quantity.');
    await prisma.product.update({
      where: { id: variant.productId },
      data: { lowStockAlert: trimmed ? trimmed : null },
    });
    revalidatePath('/inventory');
    return actionOk(undefined, 'Reorder point updated.');
  });
}
