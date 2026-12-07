'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { requirePermission } from '@/lib/auth/context';
import { runAction, actionOk, type ActionResult } from '@/lib/http/action-result';
import { createProductionBatch } from '@/modules/production/production-service';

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

const schema = z.object({
  storeId: z.string().min(1, 'Select a store'),
  notes: z.string().trim().max(500).optional().nullable(),
  inputs: z.array(z.object({ variantId: z.string().min(1), quantity: decimal })).min(1, 'Add at least one component'),
  outputs: z.array(z.object({ variantId: z.string().min(1), quantity: decimal })).min(1, 'Add at least one output'),
});

export async function createProductionAction(raw: unknown): Promise<ActionResult<{ reference: string; batchId: string }>> {
  return runAction(async () => {
    const session = await requirePermission('production.manage');
    const input = schema.parse(raw);
    const result = await createProductionBatch(session, input);
    revalidatePath('/inventory/production');
    revalidatePath('/inventory');
    return actionOk({ reference: result.reference, batchId: result.batchId }, `Production ${result.reference} posted.`);
  });
}
