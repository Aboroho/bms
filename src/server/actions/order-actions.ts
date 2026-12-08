'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { requirePermission, hasPermission, assertStoreAccess } from '@/lib/auth/context';
import type { ActiveSession } from '@/lib/auth/session';
import { AppError } from '@/lib/errors/app-error';
import { runAction, actionOk, actionFail, type ActionResult } from '@/lib/http/action-result';
import {
  createOrder,
  confirmOrder,
  markDelivered,
  markOrderPartiallyDelivered,
  cancelOrder,
  updateOrderStatus,
  dispatchOrder,
  createExchangeOrder,
  type CreateOrderInput,
} from '@/modules/orders/order-service';
import { submitOrder, cancelConsignment } from '@/modules/courier/courier-service';
import { prisma } from '@/lib/db/prisma';
import { setLineItemQuantityStatus } from '@/modules/orders/line-status-service';

/**
 * Order server actions.
 *
 * Each action re-checks permission and store access server-side; the client form is
 * treated as untrusted input. Irreversible operations require an explicit reason which
 * the services audit.
 */

const moneyString = z.union([z.string(), z.number()]).transform((value, ctx) => {
  const text = String(value).trim().replace(/,/g, '');
  if (!/^\d+(\.\d{1,2})?$/.test(text)) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'Enter a valid amount with at most 2 decimals.' });
    return z.NEVER;
  }
  if (Number(text) < 0) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'Amount cannot be negative.' });
    return z.NEVER;
  }
  return text;
});

const quantityString = z.union([z.string(), z.number()]).transform((value, ctx) => {
  const text = String(value).trim();
  if (!/^\d+(\.\d{1,3})?$/.test(text) || Number(text) <= 0) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'Quantity must be greater than zero.' });
    return z.NEVER;
  }
  return text;
});

export const orderFormSchema = z.object({
  storeId: z.string().min(1, 'Select a store'),
  orderType: z.enum(['ONLINE', 'IN_STORE', 'PREORDER', 'EXCHANGE']),
  salesChannelId: z.string().optional().nullable(),
  customerId: z.string().optional().nullable(),
  customerName: z.string().trim().min(2, 'Enter the customer name').max(160),
  customerPhone: z
    .string()
    .trim()
    .min(6, 'Enter a valid phone number')
    .max(40)
    .regex(/^[0-9+\-\s()]+$/, 'Phone may only contain digits and + - ( )'),
  customerEmail: z.string().trim().email('Enter a valid email').max(191).optional().or(z.literal('')).nullable(),
  shippingAddress: z.string().trim().max(500).optional().nullable(),
  shippingArea: z.string().trim().max(120).optional().nullable(),
  shippingCity: z.string().trim().max(80).optional().nullable(),
  shippingDistrict: z.string().trim().max(80).optional().nullable(),
  shippingPostcode: z.string().trim().max(20).optional().nullable(),
  items: z
    .array(
      z.object({
        variantId: z.string().min(1),
        quantity: quantityString,
        manualUnitPrice: moneyString.optional().nullable(),
      }),
    )
    .min(1, 'Add at least one product'),
  discountType: z.enum(['NONE', 'FIXED', 'PERCENTAGE']).default('NONE'),
  discountValue: moneyString.optional().nullable(),
  discountReason: z.string().trim().max(200).optional().nullable(),
  deliveryCharge: moneyString.default('0'),
  internalNotes: z.string().trim().max(2000).optional().nullable(),
  customerNotes: z.string().trim().max(2000).optional().nullable(),
  confirmImmediately: z.coerce.boolean().optional().default(false),
  saveAsDraft: z.coerce.boolean().optional().default(false),
});

export type OrderFormValues = z.input<typeof orderFormSchema>;

async function assertOrderAccess(session: ActiveSession, orderId: string) {
  const order = await prisma.order.findUnique({ where: { id: orderId }, select: { storeId: true } });
  if (!order) throw AppError.notFound('Order not found.');
  assertStoreAccess(session, order.storeId);
}

export async function createOrderAction(raw: unknown): Promise<ActionResult<{ orderId: string; orderNumber: string; onHold: boolean }>> {
  return runAction(async () => {
    const session = await requirePermission('orders.create');
    const input = orderFormSchema.parse(raw);
    if (input.orderType === 'EXCHANGE') throw AppError.validation('Use the exchange-order workflow for exchange sales.');

    if (!session.canAccessAllStores && !session.accessibleStoreIds.includes(input.storeId)) {
      throw AppError.forbidden('You do not have access to that store.');
    }
    if (input.discountType !== 'NONE' && !hasPermission(session, 'orders.discount')) {
      throw AppError.forbidden('Your role cannot apply order discounts.');
    }
    if (input.discountType !== 'NONE' && input.discountValue && !input.discountReason && Number(input.discountValue) > 0) {
      throw AppError.validation('A reason is required when applying a discount.');
    }

    const payload: CreateOrderInput = {
      storeId: input.storeId,
      orderType: input.orderType,
      status: input.saveAsDraft ? 'DRAFT' : 'PENDING',
      salesChannelId: input.salesChannelId || null,
      customerId: input.customerId || null,
      customerName: input.customerName,
      customerPhone: input.customerPhone,
      customerEmail: input.customerEmail || null,
      shippingAddress: input.shippingAddress || null,
      shippingArea: input.shippingArea || null,
      shippingCity: input.shippingCity || null,
      shippingDistrict: input.shippingDistrict || null,
      shippingPostcode: input.shippingPostcode || null,
      // Product pricing fields are resolved server-side from the catalogue inside
      // createOrder(); the client only supplies variant + quantity (+ manual price).
      lines: input.items.map((item) => ({ variantId: item.variantId, quantity: item.quantity, manualUnitPrice: item.manualUnitPrice ?? null })),
      discount:
        input.discountType !== 'NONE' && input.discountValue
          ? { type: input.discountType, value: input.discountValue, reason: input.discountReason ?? undefined }
          : null,
      deliveryCharge: input.deliveryCharge ?? '0',
      internalNotes: input.internalNotes || null,
      customerNotes: input.customerNotes || null,
    };

    const order = await createOrder(session, payload);

    let onHold = false;
    if (input.confirmImmediately) {
      const result = await confirmOrder(session, order.orderId);
      onHold = result.onHold;
    }

    revalidatePath('/orders');
    revalidatePath('/dashboard');
    return actionOk(
      { orderId: order.orderId, orderNumber: order.orderNumber, onHold },
      onHold
        ? `Order ${order.orderNumber} created but placed ON HOLD — stock was not available for every line.`
        : input.confirmImmediately
          ? `Order ${order.orderNumber} created and confirmed.`
          : input.saveAsDraft
            ? `Order ${order.orderNumber} saved as draft.`
            : `Order ${order.orderNumber} created in Pending. Confirm it when ready to reserve stock.`,
    );
  });
}

const exchangeOrderFormSchema = orderFormSchema.extend({
  requestKey: z.string().min(8).max(80),
  originalOrderId: z.string().min(1),
  reason: z.string().trim().min(5, 'Explain why the customer is exchanging the item').max(400),
  returnedItems: z.array(z.object({ orderItemId: z.string().min(1), quantity: quantityString })).min(1, 'Select at least one original quantity'),
});

export async function createExchangeOrderAction(raw: unknown): Promise<ActionResult<{ orderId: string; orderNumber: string; onHold: boolean }>> {
  return runAction(async () => {
    const session = await requirePermission('orders.create');
    if (!hasPermission(session, 'returns.initiate')) throw AppError.forbidden('Your role cannot initiate an exchange return.');
    const input = exchangeOrderFormSchema.parse(raw);
    const original = await prisma.order.findUnique({ where: { id: input.originalOrderId }, select: { storeId: true } });
    if (!original) throw AppError.notFound('Original order not found.');
    if (!session.canAccessAllStores && !session.accessibleStoreIds.includes(original.storeId)) throw AppError.forbidden('You do not have access to the original order store.');
    if (!session.canAccessAllStores && !session.accessibleStoreIds.includes(input.storeId)) throw AppError.forbidden('You do not have access to that store.');
    if (input.discountType !== 'NONE' && !hasPermission(session, 'orders.discount')) throw AppError.forbidden('Your role cannot apply order discounts.');
    if (input.discountType !== 'NONE' && input.discountValue && !input.discountReason && Number(input.discountValue) > 0) {
      throw AppError.validation('A reason is required when applying a discount.');
    }

    const order = await createExchangeOrder(session, {
      requestKey: input.requestKey,
      originalOrderId: input.originalOrderId,
      reason: input.reason,
      returnedItems: input.returnedItems,
      storeId: input.storeId,
      orderType: 'EXCHANGE',
      status: input.saveAsDraft ? 'DRAFT' : 'PENDING',
      salesChannelId: input.salesChannelId || null,
      customerId: input.customerId || null,
      customerName: input.customerName,
      customerPhone: input.customerPhone,
      customerEmail: input.customerEmail || null,
      shippingAddress: input.shippingAddress || null,
      shippingArea: input.shippingArea || null,
      shippingCity: input.shippingCity || null,
      shippingDistrict: input.shippingDistrict || null,
      shippingPostcode: input.shippingPostcode || null,
      lines: input.items.map((item) => ({ variantId: item.variantId, quantity: item.quantity, manualUnitPrice: item.manualUnitPrice ?? null })),
      discount: input.discountType !== 'NONE' && input.discountValue ? { type: input.discountType, value: input.discountValue, reason: input.discountReason ?? undefined } : null,
      deliveryCharge: input.deliveryCharge ?? '0',
      internalNotes: input.internalNotes || null,
      customerNotes: input.customerNotes || null,
    });
    let onHold = false;
    if (input.confirmImmediately) onHold = (await confirmOrder(session, order.orderId)).onHold;
    revalidatePath('/orders');
    revalidatePath(`/orders/${input.originalOrderId}`);
    revalidatePath(`/orders/${order.orderId}`);
    return actionOk(
      { orderId: order.orderId, orderNumber: order.orderNumber, onHold },
      onHold
        ? `Exchange ${order.orderNumber} created and placed On Hold.`
        : input.confirmImmediately
          ? `Exchange order ${order.orderNumber} created and confirmed.`
          : input.saveAsDraft
            ? `Exchange order ${order.orderNumber} saved as draft.`
            : `Exchange order ${order.orderNumber} created in Pending.`,
    );
  });
}

export async function confirmOrderAction(orderId: string): Promise<ActionResult<{ onHold: boolean; status: string }>> {
  return runAction(async () => {
    const session = await requirePermission('orders.confirm');
    await assertOrderAccess(session, orderId);
    const result = await confirmOrder(session, orderId);
    revalidatePath('/orders');
    revalidatePath(`/orders/${orderId}`);
    revalidatePath('/dashboard');
    return actionOk(
      { onHold: result.onHold, status: result.status as string },
      result.onHold
        ? 'Some lines could not be reserved — the order is on hold and will be allocated automatically.'
        : 'Order confirmed and stock reserved.',
    );
  });
}

export async function cancelOrderAction(orderId: string, reason: string): Promise<ActionResult> {
  return runAction(async () => {
    const session = await requirePermission('orders.cancel');
    await assertOrderAccess(session, orderId);
    await cancelOrder(session, orderId, reason);
    revalidatePath('/orders');
    revalidatePath(`/orders/${orderId}`);
    return actionOk(undefined, 'Order cancelled and reservations released.');
  });
}

export async function markDeliveredAction(orderId: string, deliveredAt?: string): Promise<ActionResult> {
  return runAction(async () => {
    const session = await requirePermission('orders.update_status');
    await assertOrderAccess(session, orderId);
    const when = deliveredAt ? new Date(deliveredAt) : undefined;
    if (when && Number.isNaN(when.getTime())) throw AppError.validation('Invalid delivery date.');
    await markDelivered(session, orderId, { deliveredAt: when, actorId: session.user.id });
    revalidatePath('/orders');
    revalidatePath(`/orders/${orderId}`);
    revalidatePath('/dashboard');
    return actionOk(undefined, 'Delivery recorded — sales, COGS and courier receivable posted.');
  });
}

export async function markPartiallyDeliveredAction(raw: unknown): Promise<ActionResult> {
  return runAction(async () => {
    const session = await requirePermission('orders.update_status');
    const input = z.object({
      orderId: z.string().min(1),
      reason: z.string().trim().max(400).optional(),
      items: z.array(z.object({ orderItemId: z.string().min(1), quantity: quantityString })).min(1, 'Enter at least one delivered quantity'),
    }).parse(raw);
    await assertOrderAccess(session, input.orderId);
    await markOrderPartiallyDelivered(session, input.orderId, input.items, { reason: input.reason });
    revalidatePath('/orders');
    revalidatePath(`/orders/${input.orderId}`);
    revalidatePath('/dashboard');
    return actionOk(undefined, 'Partial delivery recorded. Remaining quantities are still awaiting delivery.');
  });
}

export async function updateOrderStatusAction(input: {
  orderId: string;
  dimension: 'order' | 'courier' | 'payment' | 'inventory';
  toStatus: string;
  reason?: string;
  override?: boolean;
}): Promise<ActionResult> {
  return runAction(async () => {
    const session = await requirePermission('orders.update_status');
    if (input.override && !hasPermission(session, 'orders.override_status')) {
      throw AppError.forbidden('Your role cannot override order statuses.');
    }
    await assertOrderAccess(session, input.orderId);
    await updateOrderStatus(session, input);
    revalidatePath(`/orders/${input.orderId}`);
    revalidatePath('/orders');
    return actionOk(undefined, input.override ? 'Status overridden and recorded in the audit trail.' : 'Status updated.');
  });
}

export async function setLineItemQuantityStatusAction(raw: unknown): Promise<ActionResult> {
  return runAction(async () => {
    const session = await requirePermission('orders.line_item_status_override');
    const input = z.object({
      orderId: z.string().min(1),
      portionId: z.string().min(1),
      quantity: quantityString,
      status: z.enum(['DRAFT', 'PENDING', 'ON_HOLD', 'CONFIRMED', 'PENDING_DISPATCH', 'DISPATCHED', 'DELIVERED', 'PARTIALLY_DELIVERED', 'RETURN_PROCESSING', 'RETURNED', 'DAMAGED', 'CANCELLED']).optional(),
      resumeInherited: z.boolean().optional(),
      reason: z.string().trim().min(5).max(400),
    }).parse(raw);
    await assertOrderAccess(session, input.orderId);
    await setLineItemQuantityStatus(session, input);
    revalidatePath(`/orders/${input.orderId}`);
    revalidatePath('/orders');
    return actionOk(undefined, input.resumeInherited ? 'Quantity is following the order status again.' : 'Quantity-level status override recorded.');
  });
}

/** Create the Steadfast consignment and move stock into courier custody. */
export async function submitToCourierAction(orderId: string): Promise<ActionResult<{ trackingCode: string | null }>> {
  return runAction(async () => {
    const session = await requirePermission('courier.submit');
    await assertOrderAccess(session, orderId);
    const result = await submitOrder(session, orderId);
    revalidatePath('/orders');
    revalidatePath('/courier');
    revalidatePath(`/orders/${orderId}`);
    if (!result.ok) {
      // Ambiguous/failed submissions are recorded for review; surface the provider message.
      return actionFail(result.message, result.state === 'NEEDS_REVIEW' ? { _form: ['Marked for review — check the courier dashboard.'] } : undefined);
    }
    return actionOk({ trackingCode: result.trackingCode ?? null }, result.message || 'Consignment submitted to Steadfast.');
  });
}

export async function cancelConsignmentAction(orderId: string, reason: string): Promise<ActionResult> {
  return runAction(async () => {
    const session = await requirePermission('courier.cancel');
    await assertOrderAccess(session, orderId);
    await cancelConsignment(session, orderId, reason);
    revalidatePath('/orders');
    revalidatePath('/courier');
    revalidatePath(`/orders/${orderId}`);
    return actionOk(undefined, 'Consignment cancelled with the courier.');
  });
}

/** Dispatch without a courier (store pickup / own delivery). */
export async function dispatchInHouseAction(orderId: string): Promise<ActionResult> {
  return runAction(async () => {
    const session = await requirePermission('orders.update_status');
    await assertOrderAccess(session, orderId);
    const order = await prisma.order.findUnique({ where: { id: orderId }, select: { consignment: { select: { id: true } } } });
    if (order?.consignment) throw AppError.conflict('This order already has a courier consignment.');
    await prisma.$transaction(async (tx) => {
      const consignment = await tx.courierConsignment.create({
        data: {
          orderId,
          provider: 'in-house',
          state: 'SUBMITTED',
          submittedAt: new Date(),
          providerStatus: 'In-house delivery',
        },
      });
      await dispatchOrder(session, orderId, consignment.id, tx);
    });
    revalidatePath('/orders');
    revalidatePath(`/orders/${orderId}`);
    return actionOk(undefined, 'Order dispatched for in-house delivery.');
  });
}
