'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { requirePermission } from '@/lib/auth/context';
import { runAction, actionOk, type ActionResult } from '@/lib/http/action-result';
import {
  closeCashSession,
  openCashSession,
  recordCashMovement,
} from '@/modules/cash/cash-session-service';

/**
 * Cash session actions. `cash.view` reads, `cash.manage` writes. The variance rule lives in the
 * service so a second caller cannot bypass it.
 */

export async function openCashSessionAction(
  raw: unknown,
): Promise<ActionResult<{ sessionId: string }>> {
  return runAction(async () => {
    const session = await requirePermission('cash.manage');
    const input = z
      .object({
        storeId: z.string().min(1, 'Choose a store'),
        openingFloat: z.string().trim().optional().nullable(),
        notes: z.string().trim().max(2000).optional().nullable(),
      })
      .parse(raw);

    const result = await openCashSession(session, {
      storeId: input.storeId,
      openingFloat: input.openingFloat || 0,
      notes: input.notes || null,
    });

    revalidatePath('/cash');
    return actionOk({ sessionId: result.id }, 'Cash session opened.');
  });
}

export async function recordCashMovementAction(
  sessionId: string,
  raw: unknown,
): Promise<ActionResult> {
  return runAction(async () => {
    const session = await requirePermission('cash.manage');
    const input = z
      .object({
        direction: z.enum(['IN', 'OUT']),
        amount: z.string().trim().min(1, 'Enter an amount'),
        notes: z.string().trim().min(3, 'Describe the movement').max(400),
      })
      .parse(raw);

    await recordCashMovement(session, sessionId, input);
    revalidatePath('/cash');
    return actionOk(undefined, 'Cash movement recorded.');
  });
}

export async function closeCashSessionAction(
  sessionId: string,
  raw: unknown,
): Promise<ActionResult<{ variance: string; posted: boolean }>> {
  return runAction(async () => {
    const session = await requirePermission('cash.manage');
    const input = z
      .object({
        countedCash: z.string().trim().min(1, 'Enter the counted amount'),
        notes: z.string().trim().max(2000).optional().nullable(),
      })
      .parse(raw);

    const result = await closeCashSession(session, sessionId, {
      countedCash: input.countedCash,
      notes: input.notes || null,
    });

    revalidatePath('/cash');
    revalidatePath('/accounting');
    const message = result.material
      ? `Session closed. Drawer was ${result.variance.isNegative() ? 'short' : 'over'} by ${result.variance.abs().toFixed(2)} — posted${
          result.journalNumber ? ` as ${result.journalNumber}` : ''
        }.`
      : 'Session closed and the drawer agreed within tolerance.';
    return actionOk({ variance: result.variance.toFixed(2), posted: result.material }, message);
  });
}
