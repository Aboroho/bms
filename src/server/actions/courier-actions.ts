'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { requirePermission } from '@/lib/auth/context';
import { runAction, actionOk, type ActionResult } from '@/lib/http/action-result';
import { submitOrdersBulk, syncCourierStatuses, reconcileConsignment, overrideCourierStatus, cancelConsignment } from '@/modules/courier/courier-service';
import { syncCourierPayments, reconcileCourierPayment, matchPaymentLine, fetchCourierPaymentById } from '@/modules/payments/settlement-service';
import { prisma } from '@/lib/db/prisma';
import { AppError } from '@/lib/errors/app-error';

/** Submit orders to Steadfast. Each order is isolated so one failure cannot block the batch. */
export async function submitOrdersAction(orderIds: string[]): Promise<ActionResult<{ submitted: number; needsReview: number; failed: number; results: Array<{ orderNumber: string; ok: boolean; message: string }> }>> {
  return runAction(async () => {
    const session = await requirePermission('courier.submit');
    const ids = z.array(z.string().min(1)).min(1, 'Select at least one order').max(50, 'Submit at most 50 orders at a time').parse(orderIds);

    const results = await submitOrdersBulk(session, ids);
    const submitted = results.filter((result) => result.ok && result.state === 'SUBMITTED').length;
    const needsReview = results.filter((result) => result.state === 'NEEDS_REVIEW').length;
    const failed = results.length - submitted - needsReview;

    revalidatePath('/courier');
    revalidatePath('/orders');
    return actionOk(
      {
        submitted,
        needsReview,
        failed,
        results: results.map((result) => ({ orderNumber: result.orderNumber, ok: result.ok, message: result.message })),
      },
      `${submitted} submitted${needsReview ? `, ${needsReview} need review` : ''}${failed ? `, ${failed} failed` : ''}.`,
    );
  });
}

export async function syncCourierStatusesAction(): Promise<ActionResult<{ processed: number; updated: number; failed: number }>> {
  return runAction(async () => {
    const session = await requirePermission('courier.sync');
    const result = await syncCourierStatuses(session, { limit: 25 });
    revalidatePath('/courier');
    revalidatePath('/orders');
    return actionOk(
      { processed: result.processed, updated: result.updated, failed: result.failed },
      `Checked ${result.processed} consignment(s): ${result.updated} updated${result.failed ? `, ${result.failed} failed` : ''}.`,
    );
  });
}

export async function reconcileConsignmentAction(orderId: string): Promise<ActionResult<{ state: string; trackingCode: string | null }>> {
  return runAction(async () => {
    const session = await requirePermission('courier.sync');
    const result = await reconcileConsignment(session, orderId);
    revalidatePath('/courier');
    revalidatePath(`/orders/${orderId}`);
    return actionOk(
      { state: result.found ? 'FOUND' : 'NOT_FOUND', trackingCode: 'trackingCode' in result ? (result.trackingCode ?? null) : null },
      result.message ?? 'Reconciliation finished.',
    );
  });
}

export async function overrideCourierStatusAction(input: {
  orderId: string;
  status: string;
  reason: string;
}): Promise<ActionResult> {
  return runAction(async () => {
    const session = await requirePermission('courier.override');
    if (input.reason.trim().length < 10) throw AppError.validation('Overrides require a reason of at least 10 characters.');
    await overrideCourierStatus(session, input);
    revalidatePath('/courier');
    revalidatePath(`/orders/${input.orderId}`);
    return actionOk(undefined, 'Courier status overridden — the provider status was preserved.');
  });
}

export async function cancelCourierConsignmentAction(orderId: string, reason: string): Promise<ActionResult> {
  return runAction(async () => {
    const session = await requirePermission('courier.cancel');
    await cancelConsignment(session, orderId, reason);
    revalidatePath('/courier');
    revalidatePath(`/orders/${orderId}`);
    return actionOk(undefined, 'Consignment cancelled.');
  });
}

export async function syncCourierPaymentsAction(input?: { dateFrom?: string; dateTo?: string }): Promise<ActionResult<{ created: number; updated: number; needsReview: number }>> {
  return runAction(async () => {
    const session = await requirePermission('payments.sync');
    const result = await syncCourierPayments(session, { dateFrom: input?.dateFrom, dateTo: input?.dateTo, perPage: 50 });
    revalidatePath('/settlements');
    return actionOk(
      { created: result.created, updated: result.skippedExisting, needsReview: result.needsReview },
      `Payments synced: ${result.created} new, ${result.skippedExisting} already known${result.needsReview ? `, ${result.needsReview} need review` : ''}.`,
    );
  });
}

export async function fetchCourierPaymentAction(providerPaymentId: string): Promise<ActionResult> {
  return runAction(async () => {
    const session = await requirePermission('payments.sync');
    const id = z.string().trim().min(1, 'Enter the provider payment id').parse(providerPaymentId);
    const result = await fetchCourierPaymentById(session, id);
    revalidatePath('/settlements');
    return actionOk(undefined, result.created ? 'Payment pulled from the courier.' : 'That payment was already imported.');
  });
}

export async function reconcileCourierPaymentAction(courierPaymentId: string): Promise<ActionResult> {
  return runAction(async () => {
    const session = await requirePermission('payments.reconcile');
    const result = await reconcileCourierPayment(session, courierPaymentId);
    revalidatePath('/settlements');
    revalidatePath('/orders');
    if (result.alreadyReconciled) return actionOk(undefined, 'This payment was already reconciled — nothing was posted twice.');
    const allocated = 'allocated' in result ? result.allocated : null;
    const unallocated = 'unallocated' in result ? result.unallocated : null;
    return actionOk(
      undefined,
      `Reconciled: ${allocated?.toFixed(2)} allocated${unallocated && unallocated.greaterThan(0) ? `, ${unallocated.toFixed(2)} held for review` : ''}.`,
    );
  });
}

export async function matchPaymentLineAction(raw: unknown): Promise<ActionResult> {
  return runAction(async () => {
    const session = await requirePermission('payments.reconcile');
    const input = z
      .object({ courierPaymentOrderId: z.string().min(1), orderId: z.string().min(1), note: z.string().trim().max(400).optional().nullable() })
      .parse(raw);
    const result = await matchPaymentLine(session, {
      courierPaymentOrderId: input.courierPaymentOrderId,
      orderId: input.orderId,
      note: input.note ?? undefined,
    });
    revalidatePath('/settlements');
    return actionOk(undefined, result.remaining === 0 ? 'All lines matched — the payment is ready to reconcile.' : `Matched. ${result.remaining} line(s) still unmatched.`);
  });
}

/** Search orders by tracking code / invoice / order number for manual matching. */
export async function findOrdersForMatching(term: string): Promise<ActionResult<Array<{ id: string; orderNumber: string; customerName: string; grandTotal: string; trackingCode: string | null; paymentStatus: string }>>> {
  return runAction(async () => {
    await requirePermission('payments.reconcile');
    if (term.trim().length < 2) return actionOk([]);
    const orders = await prisma.order.findMany({
      where: {
        OR: [
          { orderNumber: { contains: term } },
          { consignment: { trackingCode: { contains: term } } },
          { consignment: { consignmentId: { contains: term } } },
          { customerPhone: { contains: term } },
        ],
      },
      take: 10,
      orderBy: { createdAt: 'desc' },
      select: {
        id: true,
        orderNumber: true,
        customerName: true,
        grandTotal: true,
        paymentStatus: true,
        consignment: { select: { trackingCode: true } },
      },
    });
    return actionOk(
      orders.map((order) => ({
        id: order.id,
        orderNumber: order.orderNumber,
        customerName: order.customerName,
        grandTotal: String(order.grandTotal),
        paymentStatus: order.paymentStatus as string,
        trackingCode: order.consignment?.trackingCode ?? null,
      })),
    );
  });
}
