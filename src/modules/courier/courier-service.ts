import 'server-only';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/db/prisma';
import { roundMoney } from '@/lib/formatting/money';
import { getSetting } from '@/lib/settings/settings-service';
import { AppError } from '@/lib/errors/app-error';
import { logger } from '@/lib/logging/logger';
import { recordAudit } from '@/lib/utilities/audit';
import { notifyRole } from '@/lib/utilities/notifications';
import type { ActiveSession } from '@/lib/auth/session';
import { markDelivered } from '@/modules/orders/order-service';
import { getSteadfastClient, isSteadfastConfigured, normalizeCourierStatus, pick, type CreateOrderPayload } from '@/server/integrations/steadfast/adapter';
import { receiveCourierReturn } from '@/modules/inventory/inventory-service';

/**
 * Courier orchestration.
 *
 * Key guarantees:
 *  - Each order is submitted independently: one failure never aborts the batch.
 *  - A consignment row is created BEFORE the network call (state SUBMITTING) so a crash
 *    or timeout leaves a durable record that can be reconciled.
 *  - Duplicate prevention: an order that already has a consignment with a provider id is
 *    never re-submitted; an uncertain (TIMEOUT/UNKNOWN) attempt must be reconciled first.
 *  - Provider status is stored verbatim; administrator overrides live in separate columns
 *    and never trigger inventory or accounting effects.
 */

export interface SubmissionResult {
  orderId: string;
  orderNumber: string;
  ok: boolean;
  state: 'SUBMITTED' | 'FAILED' | 'NEEDS_REVIEW' | 'SKIPPED';
  consignmentId?: string;
  trackingCode?: string;
  message: string;
}

/** Build the provider payload from a fully loaded order. */
export function buildSubmissionPayload(order: {
  orderNumber: string;
  customerName: string;
  customerPhone: string;
  shippingAddress: string | null;
  shippingArea: string | null;
  shippingCity: string | null;
  shippingDistrict: string | null;
  grandTotal: Prisma.Decimal;
  items: Array<{ productName: string; variantName: string | null; quantity: Prisma.Decimal }>;
  customerNotes: string | null;
  orderType: 'ONLINE' | 'IN_STORE' | 'PREORDER' | 'EXCHANGE';
}): CreateOrderPayload {
  const addressParts = [order.shippingAddress, order.shippingArea, order.shippingCity, order.shippingDistrict].filter(
    (p): p is string => !!p && p.trim().length > 0,
  );
  if (!addressParts.length) throw AppError.validation('A delivery address is required before submitting to the courier.');
  const lots = order.items.reduce((a, i) => a + Math.max(1, Math.round(Number(i.quantity))), 0);
  return {
    invoice: order.orderNumber,
    recipient_name: order.customerName.slice(0, 100),
    recipient_phone: order.customerPhone,
    recipient_address: addressParts.join(', ').slice(0, 250),
    cod_amount: roundMoney(order.grandTotal).toNumber(),
    note: (order.customerNotes ?? '').slice(0, 200) || undefined,
    item_description: order.items
      .map((i) => `${i.productName}${i.variantName ? ` (${i.variantName})` : ''} x${Number(i.quantity)}`)
      .join(', ')
      .slice(0, 250),
    total_lot: lots,
    delivery_type: order.orderType === 'IN_STORE' ? 0 : 1,
  };
}

/**
 * Submit a single order to the courier.
 * Returns a result object instead of throwing so batches continue.
 */
export async function submitOrder(
  session: ActiveSession,
  orderId: string,
  options: { forceResubmitAfterReview?: boolean } = {},
): Promise<SubmissionResult> {
  const order = await prisma.order.findUnique({
    where: { id: orderId },
    include: { items: true, consignment: true, store: true },
  });
  if (!order) throw AppError.notFound('Order not found.');

  if (order.status === 'ON_HOLD') {
    return {
      orderId,
      orderNumber: order.orderNumber,
      ok: false,
      state: 'SKIPPED',
      message: 'Order is on hold (insufficient stock) and cannot be submitted.',
    };
  }
  if (['CANCELLED', 'DELIVERED', 'RETURNED'].includes(order.status)) {
    return { orderId, orderNumber: order.orderNumber, ok: false, state: 'SKIPPED', message: `Order is ${order.status.toLowerCase()}.` };
  }
  if (order.consignment?.consignmentId && order.consignment.state === 'SUBMITTED') {
    return {
      orderId,
      orderNumber: order.orderNumber,
      ok: true,
      state: 'SKIPPED',
      consignmentId: String(order.consignment.consignmentId),
      message: 'Already submitted — duplicate prevented.',
    };
  }
  if (order.consignment?.state === 'SUBMITTING' || order.consignment?.state === 'FAILED') {
    const lastAttempt = await prisma.courierSubmissionAttempt.findFirst({
      where: { consignmentId: order.consignment.id },
      orderBy: { attemptNo: 'desc' },
    });
    if (lastAttempt?.outcome === 'TIMEOUT' && !options.forceResubmitAfterReview) {
      return {
        orderId,
        orderNumber: order.orderNumber,
        ok: false,
        state: 'NEEDS_REVIEW',
        message: 'A previous attempt timed out. Reconcile the consignment with the courier before retrying.',
      };
    }
  }

  // The installed adapter speaks exactly one protocol (Steadfast). If the owner has configured a
  // different default courier, sending the order to Steadfast anyway would be a silent lie, so
  // submission stops here with the reason.
  const defaultCourier = await getSetting<string>('fulfilment.default_courier');
  if (defaultCourier && defaultCourier !== 'steadfast') {
    return {
      orderId,
      orderNumber: order.orderNumber,
      ok: false,
      state: 'SKIPPED',
      message: `Settings name "${defaultCourier}" as the default courier, but only the Steadfast adapter is installed. Choose Steadfast in Settings or dispatch in-house.`,
    };
  }

  const client = getSteadfastClient();
  if (!client) {
    return {
      orderId,
      orderNumber: order.orderNumber,
      ok: false,
      state: 'SKIPPED',
      message: 'Steadfast credentials are not configured. Set STEADFAST_API_KEY / STEADFAST_SECRET_KEY.',
    };
  }

  const payload = buildSubmissionPayload(order);

  // Durable attempt record BEFORE the network call.
  const consignment =
    order.consignment ??
    (await prisma.courierConsignment.create({
      data: {
        orderId: order.id,
        provider: 'steadfast',
        invoiceRef: order.orderNumber,
        recipientName: order.customerName,
        recipientPhone: order.customerPhone,
        recipientAddress: payload.recipient_address,
        codAmount: order.grandTotal,
        state: 'PENDING_SUBMIT',
      },
    }));

  const attemptNo =
    (await prisma.courierSubmissionAttempt.count({ where: { consignmentId: consignment.id } })) + 1;

  await prisma.courierConsignment.update({
    where: { id: consignment.id },
    data: { state: 'SUBMITTING', invoiceRef: order.orderNumber },
  });

  const result = await client.createOrder(payload);

  const attempt = await prisma.courierSubmissionAttempt.create({
    data: {
      consignmentId: consignment.id,
      attemptNo,
      requestPayload: payload as unknown as Prisma.InputJsonValue,
      responsePayload: (result.data ?? { raw: result.raw }) as unknown as Prisma.InputJsonValue,
      httpStatus: result.httpStatus ?? null,
      success: result.outcome === 'SUCCESS',
      outcome: result.outcome,
      errorMessage: result.errorMessage?.slice(0, 1000) ?? null,
      durationMs: result.durationMs,
      actorId: session.user.id,
    },
  });

  if (result.outcome !== 'SUCCESS') {
    const needsReview = result.outcome === 'TIMEOUT' || result.outcome === 'UNAVAILABLE';
    await prisma.courierConsignment.update({
      where: { id: consignment.id },
      data: {
        state: needsReview ? 'SUBMITTING' : 'FAILED',
        providerStatusRaw: { lastError: result.errorMessage ?? null } as Prisma.InputJsonValue,
      },
    });
    await prisma.order.update({
      where: { id: order.id },
      data: { courierStatus: needsReview ? 'UNKNOWN' : 'SUBMISSION_FAILED' },
    });
    await prisma.courierSyncLog.create({
      data: {
        kind: 'SUBMIT',
        consignmentId: consignment.id,
        orderId: order.id,
        success: false,
        message: (result.errorMessage ?? 'Submission failed').slice(0, 1000),
        payload: { attemptId: attempt.id, outcome: result.outcome } as Prisma.InputJsonValue,
      },
    });
    if (needsReview) {
      await notifyRole(prisma, 'MANAGER', {
        type: 'ACTION_REQUIRED',
        title: `Courier outcome unknown for ${order.orderNumber}`,
        message: 'The request timed out. Check the courier portal, then reconcile before retrying to avoid a duplicate consignment.',
        link: `/orders/${order.id}`,
        orderId: order.id,
      });
    }
    await recordAudit(prisma, session, {
      action: 'courier.submit_failed',
      entityType: 'CourierConsignment',
      entityId: consignment.id,
      storeId: order.storeId,
      summary: `Courier submission failed for ${order.orderNumber}: ${result.errorMessage ?? result.outcome}`,
      metadata: { outcome: result.outcome, httpStatus: result.httpStatus ?? null },
    });
    logger.warn('courier.submit_failed', { orderId: order.id, outcome: result.outcome });
    return {
      orderId,
      orderNumber: order.orderNumber,
      ok: false,
      state: needsReview ? 'NEEDS_REVIEW' : 'FAILED',
      message: result.errorMessage ?? 'The courier rejected the request.',
    };
  }

  const data = (result.data ?? {}) as Record<string, unknown>;
  const providerConsignmentId = pick<string | number>(data, 'consignment_id', 'consignmentId');
  const trackingCode = pick<string>(data, 'tracking_code', 'trackingCode');
  const providerStatus = pick<string>(data, 'status', 'delivery_status') ?? 'submitted';

  if (!providerConsignmentId) {
    // A 200 with no identifier is ambiguous → treat as needing review, never as success.
    await prisma.courierConsignment.update({ where: { id: consignment.id }, data: { state: 'SUBMITTING' } });
    await prisma.order.update({ where: { id: order.id }, data: { courierStatus: 'UNKNOWN' } });
    await recordAudit(prisma, session, {
      action: 'courier.submit_ambiguous',
      entityType: 'CourierConsignment',
      entityId: consignment.id,
      storeId: order.storeId,
      summary: `Courier response for ${order.orderNumber} contained no consignment id — reconciliation required.`,
    });
    return {
      orderId,
      orderNumber: order.orderNumber,
      ok: false,
      state: 'NEEDS_REVIEW',
      message: 'The courier accepted the request but returned no consignment id. Reconcile with the courier portal.',
    };
  }

  await prisma.courierConsignment.update({
    where: { id: consignment.id },
    data: {
      state: 'SUBMITTED',
      consignmentId: String(providerConsignmentId),
      trackingCode: trackingCode ?? null,
      providerStatus,
      providerStatusRaw: data as Prisma.InputJsonValue,
      providerStatusAt: new Date(),
      submittedAt: new Date(),
      lastSyncedAt: new Date(),
    },
  });
  await prisma.order.update({
    where: { id: order.id },
    data: { courierStatus: 'SUBMITTED' },
  });
  await prisma.courierSyncLog.create({
    data: {
      kind: 'SUBMIT',
      consignmentId: consignment.id,
      orderId: order.id,
      success: true,
      message: `Consignment ${String(providerConsignmentId)} created`,
      payload: data as Prisma.InputJsonValue,
    },
  });
  await recordAudit(prisma, session, {
    action: 'courier.submit',
    entityType: 'CourierConsignment',
    entityId: consignment.id,
    storeId: order.storeId,
    summary: `Order ${order.orderNumber} submitted to Steadfast (consignment ${String(providerConsignmentId)})`,
    metadata: { trackingCode: trackingCode ?? null },
  });

  return {
    orderId,
    orderNumber: order.orderNumber,
    ok: true,
    state: 'SUBMITTED',
    consignmentId: String(providerConsignmentId),
    trackingCode: trackingCode ?? undefined,
    message: 'Submitted to Steadfast.',
  };
}

/** Bulk submission with independent per-order success/failure. */
export async function submitOrdersBulk(session: ActiveSession, orderIds: string[]): Promise<SubmissionResult[]> {
  if (!isSteadfastConfigured()) {
    throw AppError.validation('Steadfast is not configured. Add STEADFAST_API_KEY and STEADFAST_SECRET_KEY to the environment.');
  }
  const results: SubmissionResult[] = [];
  for (const orderId of orderIds) {
    try {
      results.push(await submitOrder(session, orderId));
    } catch (error) {
      const message = error instanceof AppError ? error.message : 'Unexpected error during submission.';
      logger.exception('courier.bulk_item_failed', error, { orderId });
      results.push({ orderId, orderNumber: orderId, ok: false, state: 'FAILED', message });
    }
  }
  return results;
}

/**
 * Reconcile an uncertain submission: ask the provider whether a consignment already
 * exists for this invoice, and adopt it instead of creating a duplicate.
 */
export async function reconcileConsignment(session: ActiveSession, orderId: string) {
  const client = getSteadfastClient();
  if (!client) throw AppError.validation('Steadfast is not configured.');
  const order = await prisma.order.findUnique({ where: { id: orderId }, include: { consignment: true } });
  if (!order) throw AppError.notFound('Order not found.');
  if (!order.consignment) throw AppError.notFound('This order has no consignment record to reconcile.');

  const result = await client.statusByInvoice(order.orderNumber);
  if (result.outcome !== 'SUCCESS' || !result.data) {
    await prisma.courierSyncLog.create({
      data: {
        kind: 'RECONCILE',
        consignmentId: order.consignment.id,
        orderId: order.id,
        success: false,
        message: result.errorMessage ?? 'No consignment found for this invoice yet.',
        payload: (result.data ?? null) as Prisma.InputJsonValue,
      },
    });
    return { found: false, message: result.errorMessage ?? 'The courier has no record of this invoice yet.' };
  }

  const data = result.data as unknown as Record<string, unknown>;
  const providerConsignmentId = pick<string | number>(data, 'consignment_id', 'consignmentId');
  const trackingCode = pick<string>(data, 'tracking_code', 'trackingCode');
  const status = pick<string>(data, 'delivery_status', 'status');

  if (!providerConsignmentId) return { found: false, message: 'The courier has no consignment for this invoice yet.' };

  await prisma.courierConsignment.update({
    where: { id: order.consignment.id },
    data: {
      state: 'SUBMITTED',
      consignmentId: String(providerConsignmentId),
      trackingCode: trackingCode ?? order.consignment.trackingCode,
      providerStatus: status ?? null,
      providerStatusRaw: data as Prisma.InputJsonValue,
      providerStatusAt: new Date(),
      submittedAt: order.consignment.submittedAt ?? new Date(),
      lastSyncedAt: new Date(),
    },
  });
  await prisma.order.update({ where: { id: order.id }, data: { courierStatus: normalizeCourierStatus(status) } });
  await prisma.courierSyncLog.create({
    data: {
      kind: 'RECONCILE',
      consignmentId: order.consignment.id,
      orderId: order.id,
      success: true,
      message: `Reconciled to existing consignment ${String(providerConsignmentId)}`,
      payload: data as Prisma.InputJsonValue,
    },
  });
  await recordAudit(prisma, session, {
    action: 'courier.reconciled',
    entityType: 'CourierConsignment',
    entityId: order.consignment.id,
    storeId: order.storeId,
    summary: `Reconciled ${order.orderNumber} to existing consignment ${String(providerConsignmentId)}`,
  });
  return { found: true, consignmentId: String(providerConsignmentId), trackingCode: trackingCode ?? null, status: status ?? null };
}

export interface SyncResult {
  processed: number;
  updated: number;
  failed: number;
  results: Array<{ orderNumber: string; from?: string; to?: string; ok: boolean; message?: string }>;
}

/**
 * Synchronise courier status for open consignments.
 *
 * Provider statuses never mutate inventory or accounting directly: physical and financial
 * effects are applied only through the workflow transitions below (delivery confirmation
 * and return processing), which are themselves idempotent.
 */
export async function syncCourierStatuses(
  session: ActiveSession | null,
  options: { limit?: number; orderIds?: string[] } = {},
): Promise<SyncResult> {
  const client = getSteadfastClient();
  if (!client) throw AppError.validation('Steadfast is not configured.');

  const consignments = await prisma.courierConsignment.findMany({
    where: {
      state: 'SUBMITTED',
      consignmentId: { not: null },
      ...(options.orderIds ? { orderId: { in: options.orderIds } } : {}),
      order: { status: { notIn: ['DELIVERED', 'CANCELLED', 'RETURNED'] } },
    },
    orderBy: { lastSyncedAt: 'asc' },
    take: options.limit ?? 25,
    include: { order: { include: { items: true } } },
  });

  const results: SyncResult['results'] = [];
  let updated = 0;
  let failed = 0;

  for (const consignment of consignments) {
    const response = await client.statusByConsignmentId(consignment.consignmentId!);
    if (response.outcome !== 'SUCCESS' || !response.data) {
      failed++;
      results.push({ orderNumber: consignment.order.orderNumber, ok: false, message: response.errorMessage ?? 'No status returned' });
      await prisma.courierSyncLog.create({
        data: {
          kind: 'STATUS_SYNC',
          consignmentId: consignment.id,
          orderId: consignment.orderId,
          success: false,
          message: (response.errorMessage ?? 'Status sync failed').slice(0, 1000),
        },
      });
      continue;
    }

    const data = response.data as unknown as Record<string, unknown>;
    const rawStatus = pick<string>(data, 'delivery_status', 'status') ?? null;
    const mapped = normalizeCourierStatus(rawStatus);
    const previous = consignment.providerStatus ?? null;

    await prisma.courierConsignment.update({
      where: { id: consignment.id },
      data: {
        providerStatus: rawStatus,
        providerStatusRaw: data as Prisma.InputJsonValue,
        providerStatusAt: new Date(),
        lastSyncedAt: new Date(),
      },
    });

    if (mapped !== 'UNKNOWN') {
      await prisma.order.update({ where: { id: consignment.orderId }, data: { courierStatus: mapped } });
    }

    if (previous !== rawStatus) {
      updated++;
      await prisma.orderStatusHistory.create({
        data: {
          orderId: consignment.orderId,
          dimension: 'courier',
          fromStatus: previous,
          toStatus: mapped,
          reason: 'Synchronised from courier',
        },
      });
    }

    // Apply the business workflow implied by the provider status.
    if (mapped === 'DELIVERED' && consignment.order.status !== 'DELIVERED') {
      try {
        await markDelivered(session, consignment.orderId, {
          reason: `Courier reported ${rawStatus}`,
          actorId: session?.user.id ?? null,
        });
      } catch (error) {
        logger.exception('courier.delivery_apply_failed', error, { orderId: consignment.orderId });
        results.push({ orderNumber: consignment.order.orderNumber, ok: false, message: 'Status updated but delivery recognition failed.' });
        continue;
      }
    }

    if (mapped === 'RETURNED' && !['RETURNED', 'CANCELLED'].includes(consignment.order.status)) {
      await applyCourierReturn(consignment.id, consignment.orderId, session);
    }

    await prisma.courierSyncLog.create({
      data: {
        kind: 'STATUS_SYNC',
        consignmentId: consignment.id,
        orderId: consignment.orderId,
        success: true,
        message: `${previous ?? 'unknown'} → ${mapped}`,
        payload: data as Prisma.InputJsonValue,
      },
    });
    results.push({ orderNumber: consignment.order.orderNumber, from: previous ?? undefined, to: mapped, ok: true });
  }

  logger.info('courier.sync_complete', { processed: consignments.length, updated, failed });
  return { processed: consignments.length, updated, failed, results };
}

/**
 * Apply a courier return: stock comes back into the returned-awaiting-inspection bin so a
 * store user must inspect it before it can be sold again.
 */
export async function applyCourierReturn(consignmentId: string, orderId: string, session: ActiveSession | null) {
  await prisma.$transaction(async (tx) => {
    const consignment = await tx.courierConsignment.findUnique({
      where: { id: consignmentId },
      include: { order: { include: { items: true } } },
    });
    if (!consignment) throw AppError.notFound('Consignment not found.');

    for (const item of consignment.order.items) {
      await receiveCourierReturn(tx, {
        consignmentId,
        variantId: item.variantId,
        quantity: item.quantity,
        outcome: 'GOOD',
        orderId,
        performedById: session?.user.id,
      });
    }

    await tx.order.update({
      where: { id: orderId },
      data: { status: 'RETURNED', inventoryStatus: 'RETURNED', courierStatus: 'RETURNED' },
    });
    await tx.orderStatusHistory.create({
      data: {
        orderId,
        dimension: 'order',
        fromStatus: consignment.order.status,
        toStatus: 'RETURNED',
        reason: 'Courier returned the consignment',
        actorId: session?.user.id ?? null,
      },
    });
    await notifyRole(tx, 'INVENTORY', {
      type: 'ACTION_REQUIRED',
      title: `Returned parcel for ${consignment.order.orderNumber}`,
      message: 'Inspect the returned items before restocking them.',
      link: `/returns/new?orderId=${orderId}`,
      orderId,
    });
  });
}

/**
 * Audited administrator override of the courier status. Deliberately does NOT change
 * inventory or accounting: the raw provider status is preserved alongside the override.
 */
export async function overrideCourierStatus(
  session: ActiveSession,
  input: { orderId: string; status: string; reason: string },
) {
  // Settings decide whether an override must be justified in writing. The override itself is
  // always audited; the setting only raises the bar from "audited" to "justified".
  const requireReason = await getSetting<boolean>('fulfilment.require_override_reason');
  if (requireReason && input.reason.trim().length < 10) {
    throw AppError.validation(
      'An override reason of at least 10 characters is required — Settings require a written justification for courier overrides.',
    );
  }
  if (!requireReason && input.reason.trim().length === 0) {
    input = { ...input, reason: 'Override recorded without a written reason (Settings do not require one).' };
  }
  return prisma.$transaction(async (tx) => {
    const order = await tx.order.findUnique({ where: { id: input.orderId }, include: { consignment: true } });
    if (!order) throw AppError.notFound('Order not found.');
    if (order.consignment) {
      await tx.courierConsignment.update({
        where: { id: order.consignment.id },
        data: {
          manualStatusOverride: input.status,
          manualOverrideReason: input.reason,
          manualOverrideAt: new Date(),
          manualOverrideById: session.user.id,
        },
      });
    }
    await tx.order.update({
      where: { id: order.id },
      data: { courierStatus: input.status as never, overrideReason: input.reason },
    });
    await tx.orderStatusHistory.create({
      data: {
        orderId: order.id,
        dimension: 'courier',
        fromStatus: order.courierStatus,
        toStatus: input.status,
        reason: input.reason,
        isOverride: true,
        actorId: session.user.id,
      },
    });
    await recordAudit(tx, session, {
      action: 'courier.status_override',
      entityType: 'Order',
      entityId: order.id,
      storeId: order.storeId,
      summary: `Courier status overridden to ${input.status}: ${input.reason}`,
      changes: { courierStatus: { from: order.courierStatus, to: input.status } },
      metadata: {
        providerStatus: order.consignment?.providerStatus ?? null,
        reason: input.reason,
      },
    });
    return { ok: true };
  });
}

/**
 * Cancel a consignment. Steadfast has no documented cancel endpoint for all account
 * tiers, so this records the intent, logs it, and leaves the operational decision to the
 * provider portal while keeping our records accurate.
 */
export async function cancelConsignment(session: ActiveSession, orderId: string, reason: string) {
  const order = await prisma.order.findUnique({ where: { id: orderId }, include: { consignment: true } });
  if (!order) throw AppError.notFound('Order not found.');
  if (!order.consignment) throw AppError.notFound('This order has no consignment.');
  await prisma.$transaction(async (tx) => {
    await tx.courierConsignment.update({
      where: { id: order.consignment!.id },
      data: { state: 'CANCELLED', notes: `Cancellation requested: ${reason}` },
    });
    await tx.courierSyncLog.create({
      data: {
        kind: 'CANCEL',
        consignmentId: order.consignment!.id,
        orderId: order.id,
        success: true,
        message: `Cancellation recorded locally: ${reason}`,
      },
    });
    await recordAudit(tx, session, {
      action: 'courier.cancel',
      entityType: 'CourierConsignment',
      entityId: order.consignment!.id,
      storeId: order.storeId,
      summary: `Consignment cancellation recorded for ${order.orderNumber}: ${reason}`,
    });
  });
  return { ok: true, note: 'Cancellation recorded. Confirm the cancellation in the Steadfast portal.' };
}

