'use server';

import { createHash } from 'node:crypto';
import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { requirePermission, hasPermission } from '@/lib/auth/context';
import { runAction, actionOk, type ActionResult } from '@/lib/http/action-result';
import {
  createReturn,
  approveReturn,
  receiveReturn,
  inspectReturn,
  createExchange,
  createRefund,
  payRefund,
} from '@/modules/returns/return-service';
import { prisma } from '@/lib/db/prisma';
import { AppError } from '@/lib/errors/app-error';

const qty = z.union([z.string(), z.number()]).transform((value, ctx) => {
  const text = String(value).trim();
  if (!/^\d+(\.\d{1,3})?$/.test(text) || Number(text) <= 0) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'Enter a quantity greater than zero.' });
    return z.NEVER;
  }
  return text;
});

export async function createReturnAction(raw: unknown): Promise<ActionResult<{ returnId: string; reference: string }>> {
  return runAction(async () => {
    const session = await requirePermission('returns.manage');
    const input = z
      .object({
        orderId: z.string().min(1),
        idempotencyKey: z.string().uuid(),
        reason: z.string().trim().min(5, 'Describe the reason for the return').max(400),
        notes: z.string().trim().max(2000).optional().nullable(),
        items: z.array(z.object({ orderItemId: z.string().min(1), quantity: qty })).min(1, 'Select at least one item'),
      })
      .parse(raw);

    const result = await createReturn(session, {
      orderId: input.orderId,
      reason: input.reason,
      notes: input.notes ?? undefined,
      items: input.items,
    }, {
      key: `return-create:${session.user.id}:${input.idempotencyKey}`,
      scope: 'returns.create',
      requestHash: createHash('sha256').update(JSON.stringify(input)).digest('hex'),
    });
    revalidatePath('/returns');
    revalidatePath(`/orders/${input.orderId}`);
    return actionOk(
      { returnId: result.returnId, reference: result.reference },
      result.replayed ? `Duplicate submission ignored — return ${result.reference} already exists.` : `Return ${result.reference} created.`,
    );
  });
}

export async function approveReturnAction(returnId: string): Promise<ActionResult> {
  return runAction(async () => {
    const session = await requirePermission('returns.manage');
    await approveReturn(session, returnId);
    revalidatePath('/returns');
    revalidatePath(`/returns/${returnId}`);
    return actionOk(undefined, 'Return approved — awaiting the physical item.');
  });
}

export async function receiveReturnAction(returnId: string): Promise<ActionResult> {
  return runAction(async () => {
    const session = await requirePermission('returns.manage');
    await receiveReturn(session, returnId);
    revalidatePath('/returns');
    revalidatePath(`/returns/${returnId}`);
    return actionOk(undefined, 'Return received — inspect the items to restock them.');
  });
}

export async function inspectReturnAction(raw: unknown): Promise<ActionResult> {
  return runAction(async () => {
    const session = await requirePermission('returns.inspect');
    const input = z
      .object({
        returnId: z.string().min(1),
        items: z
          .array(
            z.object({
              returnItemId: z.string().min(1),
              result: z.enum(['GOOD', 'DAMAGED', 'UNSALEABLE', 'MISSING']),
              notes: z.string().trim().max(400).optional().nullable(),
              restockQuantity: z.union([z.string(), z.number()]).optional(),
              damagedQuantity: z.union([z.string(), z.number()]).optional(),
            }),
          )
          .min(1),
      })
      .parse(raw);

    await inspectReturn(session, {
      returnId: input.returnId,
      items: input.items.map((item) => ({
        returnItemId: item.returnItemId,
        result: item.result,
        notes: item.notes ?? undefined,
        restockQuantity: item.restockQuantity,
        damagedQuantity: item.damagedQuantity,
      })),
    });
    revalidatePath('/returns');
    revalidatePath(`/returns/${input.returnId}`);
    revalidatePath('/inventory');
    return actionOk(undefined, 'Inspection recorded — stock and the sales-return journal updated.');
  });
}

const money = z.union([z.string(), z.number()]).transform((value, ctx) => {
  const text = String(value).replace(/,/g, '').trim();
  if (!/^\d+(\.\d{1,2})?$/.test(text)) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'Enter a valid amount.' });
    return z.NEVER;
  }
  return text;
});

export async function createRefundAction(raw: unknown): Promise<ActionResult<{ reference: string; isException: boolean }>> {
  return runAction(async () => {
    const session = await requirePermission('returns.refund');
    const input = z
      .object({
        orderId: z.string().min(1),
        returnId: z.string().optional().nullable(),
        idempotencyKey: z.string().uuid(),
        amount: money,
        method: z.enum(['CASH', 'BKASH', 'NAGAD', 'BANK_TRANSFER', 'STORE_CREDIT', 'MANUAL']),
        reason: z.string().trim().max(400).optional().nullable(),
        transactionRef: z.string().trim().max(120).optional().nullable(),
        payImmediately: z.boolean().optional().default(true),
        exceptionReason: z.string().trim().optional().nullable(),
      })
      .parse(raw);

    const canException = hasPermission(session, 'returns.refund_exception');
    if (input.exceptionReason && !canException) {
      throw AppError.forbidden('Your role cannot authorise refunds above the eligible amount.');
    }

    const result = await createRefund(
      session,
      {
        orderId: input.orderId,
        returnId: input.returnId ?? undefined,
        amount: input.amount,
        method: input.method,
        reason: input.reason ?? undefined,
        transactionRef: input.transactionRef ?? undefined,
        exception: input.exceptionReason ? { reason: input.exceptionReason } : undefined,
      },
      { canException, payImmediately: input.payImmediately },
      {
        key: `refund-create:${session.user.id}:${input.idempotencyKey}`,
        scope: 'refunds.create',
        requestHash: createHash('sha256').update(JSON.stringify(input)).digest('hex'),
      },
    );
    revalidatePath('/returns');
    revalidatePath(`/orders/${input.orderId}`);
    return actionOk(
      { reference: result.reference, isException: !!input.exceptionReason },
      input.payImmediately ? `Refund ${result.reference} paid.` : `Refund ${result.reference} approved and pending payment.`,
    );
  });
}

export async function payRefundAction(refundId: string): Promise<ActionResult> {
  return runAction(async () => {
    const session = await requirePermission('returns.refund');
    await payRefund(session, refundId);
    revalidatePath('/returns');
    revalidatePath('/returns');
    return actionOk(undefined, 'Refund marked paid.');
  });
}

/** Order search used by the "new return" flow. */
export async function searchOrderForReturn(query: string): Promise<ActionResult<Array<{ id: string; orderNumber: string; customerName: string; status: string; grandTotal: string }>>> {
  return runAction(async () => {
    const session = await requirePermission('returns.manage');
    if (query.trim().length < 2) return actionOk([]);
    const orders = await prisma.order.findMany({
      where: {
        ...(session.canAccessAllStores ? {} : { storeId: { in: session.accessibleStoreIds } }),
        status: { in: ['DELIVERED', 'PARTIALLY_DELIVERED', 'DISPATCHED'] },
        OR: [{ orderNumber: { contains: query } }, { customerPhone: { contains: query } }, { customerName: { contains: query } }],
      },
      take: 10,
      orderBy: { createdAt: 'desc' },
      select: { id: true, orderNumber: true, customerName: true, status: true, grandTotal: true },
    });
    return actionOk(orders.map((order) => ({ ...order, grandTotal: String(order.grandTotal), status: order.status as string })));
  });
}

/**
 * Exchange: the customer hands back item(s) and takes different item(s) in the same visit.
 *
 * Both halves move through the inventory service inside one transaction, so a failure cannot
 * leave the returned unit back in stock while the replacement never left. The charge and the
 * price difference are computed by the service — the form only previews them.
 */
export async function createExchangeAction(
  raw: unknown,
): Promise<ActionResult<{ exchangeId: string; reference: string; priceDifference: string }>> {
  return runAction(async () => {
    // An exchange writes off the returned unit's cost and hands out new stock, so it needs the
    // exchange permission on top of being allowed to work returns at all.
    const session = await requirePermission(['returns.manage', 'exchanges.manage']);
    const input = z
      .object({
        orderId: z.string().min(1),
        idempotencyKey: z.string().uuid(),
        reason: z.string().trim().min(5, 'Describe the reason for the exchange').max(400),
        notes: z.string().trim().max(2000).optional().nullable(),
        returnedItems: z.array(z.object({ orderItemId: z.string().min(1), quantity: qty })).min(1, 'Choose what is coming back'),
        newItems: z.array(z.object({ variantId: z.string().min(1), quantity: qty })).min(1, 'Choose what is going out'),
        exchangeCharge: z
          .union([z.string(), z.number()])
          .optional()
          .nullable()
          .transform((value) => (value === null || value === undefined || value === '' ? '0' : String(value))),
        chargeReason: z.string().trim().max(200).optional().nullable(),
      })
      .parse(raw);

    const result = await createExchange(session, {
      orderId: input.orderId,
      reason: input.reason,
      notes: input.notes ?? undefined,
      returnedItems: input.returnedItems,
      newItems: input.newItems,
      exchangeCharge: input.exchangeCharge,
      chargeReason: input.chargeReason ?? undefined,
    }, {
      key: `exchange-create:${session.user.id}:${input.idempotencyKey}`,
      scope: 'exchanges.create',
      requestHash: createHash('sha256').update(JSON.stringify(input)).digest('hex'),
    });

    revalidatePath('/returns');
    revalidatePath('/returns/exchanges');
    revalidatePath(`/orders/${input.orderId}`);
    return actionOk(
      { exchangeId: result.exchangeId, reference: result.reference, priceDifference: result.priceDifference.toFixed(2) },
      result.replayed
        ? `Duplicate submission ignored — exchange ${result.reference} was already completed.`
        : `Exchange ${result.reference} completed — ${
            result.priceDifference.isNegative()
              ? `refund ${result.priceDifference.abs().toFixed(2)} to the customer`
              : `collect ${result.priceDifference.toFixed(2)} from the customer`
          }.`,
    );
  });
}
