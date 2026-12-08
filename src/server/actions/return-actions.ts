'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { requirePermission, hasPermission, assertStoreAccess } from '@/lib/auth/context';
import { runAction, actionOk, type ActionResult } from '@/lib/http/action-result';
import {
  createReturn,
  approveReturn,
  receiveReturnWithDisposition,
  createRefund,
  payRefund,
} from '@/modules/returns/return-service';
import { prisma } from '@/lib/db/prisma';
import { AppError } from '@/lib/errors/app-error';
import type { ActiveSession } from '@/lib/auth/session';

const qty = z.union([z.string(), z.number()]).transform((value, ctx) => {
  const text = String(value).trim();
  if (!/^\d+(\.\d{1,3})?$/.test(text) || Number(text) <= 0) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'Enter a quantity greater than zero.' });
    return z.NEVER;
  }
  return text;
});

async function assertReturnAccess(session: ActiveSession, returnId: string) {
  const record = await prisma.return.findUnique({ where: { id: returnId }, select: { order: { select: { storeId: true } } } });
  if (!record) throw AppError.notFound('Return not found.');
  assertStoreAccess(session, record.order.storeId);
}

export async function createReturnAction(raw: unknown): Promise<ActionResult<{ returnId: string; reference: string }>> {
  return runAction(async () => {
    const session = await requirePermission('returns.initiate');
    const input = z
      .object({
        orderId: z.string().min(1),
        requestKey: z.string().min(8).max(80),
        reason: z.string().trim().min(5, 'Describe the reason for the return').max(400),
        notes: z.string().trim().max(2000).optional().nullable(),
        items: z.array(z.object({ orderItemId: z.string().min(1), quantity: qty })).min(1, 'Select at least one item'),
      })
      .parse(raw);

    const order = await prisma.order.findUnique({ where: { id: input.orderId }, select: { storeId: true } });
    if (!order) throw AppError.notFound('Order not found.');
    assertStoreAccess(session, order.storeId);
    const result = await createReturn(session, {
      orderId: input.orderId,
      requestKey: input.requestKey,
      reason: input.reason,
      notes: input.notes ?? undefined,
      items: input.items,
    });
    revalidatePath('/returns');
    revalidatePath(`/orders/${input.orderId}`);
    revalidatePath(`/returns/${result.returnId}`);
    return actionOk({ returnId: result.returnId, reference: result.reference }, `Return ${result.reference} created — selected quantities are Return Processing.`);
  });
}

export async function approveReturnAction(returnId: string): Promise<ActionResult> {
  return runAction(async () => {
    const session = await requirePermission('returns.manage');
    await assertReturnAccess(session, returnId);
    await approveReturn(session, returnId);
    revalidatePath('/returns');
    revalidatePath(`/returns/${returnId}`);
    return actionOk(undefined, 'Return approved — awaiting the physical item.');
  });
}

export async function receiveReturnWithDispositionAction(raw: unknown): Promise<ActionResult<{ receiptId: string }>> {
  return runAction(async () => {
    const session = await requirePermission('returns.receive');
    const input = z.object({
      returnId: z.string().min(1),
      idempotencyKey: z.string().min(8).max(80),
      storeId: z.string().min(1),
      notes: z.string().trim().max(2000).optional().nullable(),
      items: z.array(z.object({
        returnItemId: z.string().min(1),
        quantity: qty,
        disposition: z.enum(['SELLABLE', 'DAMAGED', 'NON_SELLABLE']),
      })).min(1),
    }).parse(raw);
    assertStoreAccess(session, input.storeId);
    const record = await prisma.return.findUnique({ where: { id: input.returnId }, select: { order: { select: { storeId: true } } } });
    if (!record) throw AppError.notFound('Return not found.');
    assertStoreAccess(session, record.order.storeId);
    const result = await receiveReturnWithDisposition(session, {
      returnId: input.returnId,
      idempotencyKey: input.idempotencyKey,
      storeId: input.storeId,
      notes: input.notes ?? undefined,
      items: input.items,
    });
    revalidatePath('/returns');
    revalidatePath('/inventory');
    revalidatePath('/orders');
    revalidatePath(`/orders/${result.orderId}`);
    revalidatePath(`/returns/${input.returnId}`);
    return actionOk({ receiptId: result.receiptId }, 'Physical return received and stock disposition recorded.');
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
        requestKey: z.string().min(8).max(80),
        returnId: z.string().optional().nullable(),
        amount: money,
        method: z.enum(['CASH', 'BKASH', 'NAGAD', 'BANK_TRANSFER', 'STORE_CREDIT', 'MANUAL']),
        reason: z.string().trim().max(400).optional().nullable(),
        transactionRef: z.string().trim().max(120).optional().nullable(),
        payImmediately: z.boolean().optional().default(true),
        exceptionReason: z.string().trim().optional().nullable(),
      })
      .parse(raw);

    const order = await prisma.order.findUnique({ where: { id: input.orderId }, select: { storeId: true } });
    if (!order) throw AppError.notFound('Order not found.');
    assertStoreAccess(session, order.storeId);
    const canException = hasPermission(session, 'returns.refund_exception');
    if (input.exceptionReason && !canException) {
      throw AppError.forbidden('Your role cannot authorise refunds above the eligible amount.');
    }

    const result = await createRefund(
      session,
      {
        orderId: input.orderId,
        requestKey: input.requestKey,
        returnId: input.returnId ?? undefined,
        amount: input.amount,
        method: input.method,
        reason: input.reason ?? undefined,
        transactionRef: input.transactionRef ?? undefined,
        exception: input.exceptionReason ? { reason: input.exceptionReason } : undefined,
      },
      { canException, payImmediately: input.payImmediately },
    );
    revalidatePath('/returns');
    revalidatePath(`/orders/${input.orderId}`);
    if (input.returnId) revalidatePath(`/returns/${input.returnId}`);
    return actionOk(
      { reference: result.reference, isException: result.isException },
      input.payImmediately ? `Refund ${result.reference} paid.` : `Refund ${result.reference} approved and pending payment.`,
    );
  });
}

export async function payRefundAction(refundId: string): Promise<ActionResult> {
  return runAction(async () => {
    const session = await requirePermission('returns.refund');
    const refund = await prisma.refund.findUnique({ where: { id: refundId }, select: { orderId: true, returnId: true } });
    if (!refund) throw AppError.notFound('Refund not found.');
    const order = await prisma.order.findUnique({ where: { id: refund.orderId }, select: { storeId: true } });
    if (!order) throw AppError.notFound('Order not found.');
    assertStoreAccess(session, order.storeId);
    await payRefund(session, refundId);
    revalidatePath('/returns');
    revalidatePath(`/orders/${refund.orderId}`);
    if (refund.returnId) revalidatePath(`/returns/${refund.returnId}`);
    return actionOk(undefined, 'Refund marked paid.');
  });
}

/** Order search used by the "new return" flow. */
export async function searchOrderForReturn(query: string): Promise<ActionResult<Array<{ id: string; orderNumber: string; customerName: string; status: string; grandTotal: string }>>> {
  return runAction(async () => {
    const session = await requirePermission('returns.initiate');
    if (query.trim().length < 2) return actionOk([]);
    const orders = await prisma.order.findMany({
      where: {
        status: { in: ['DELIVERED', 'PARTIALLY_DELIVERED'] },
        ...(session.canAccessAllStores ? {} : { storeId: { in: session.accessibleStoreIds } }),
        OR: [{ orderNumber: { contains: query } }, { customerPhone: { contains: query } }, { customerName: { contains: query } }],
      },
      take: 10,
      orderBy: { createdAt: 'desc' },
      select: { id: true, orderNumber: true, customerName: true, status: true, grandTotal: true },
    });
    return actionOk(orders.map((order) => ({ ...order, grandTotal: String(order.grandTotal), status: order.status as string })));
  });
}
