'use server';

import { createHash } from 'node:crypto';
import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { requirePermission, hasPermission } from '@/lib/auth/context';
import { AppError } from '@/lib/errors/app-error';
import { runAction, actionOk, actionFail, type ActionResult } from '@/lib/http/action-result';
import {
  createOrder,
  confirmOrder,
  markDelivered,
  cancelOrder,
  updateOrderStatus,
  dispatchOrder,
  type CreateOrderInput,
} from '@/modules/orders/order-service';
import { submitOrder, cancelConsignment } from '@/modules/courier/courier-service';
import { prisma } from '@/lib/db/prisma';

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
  idempotencyKey: z.string().uuid('Refresh this form before submitting.'),
  orderType: z.enum(['ONLINE', 'IN_STORE', 'PREORDER']),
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
  confirmImmediately: z.coerce.boolean().optional().default(true),
});

export type OrderFormValues = z.input<typeof orderFormSchema>;

export async function createOrderAction(raw: unknown): Promise<ActionResult<{ orderId: string; orderNumber: string; onHold: boolean }>> {
  return runAction(async () => {
    const session = await requirePermission('orders.create');
    const input = orderFormSchema.parse(raw);

    if (!session.canAccessAllStores && !session.accessibleStoreIds.includes(input.storeId)) {
      throw AppError.forbidden('You do not have access to that store.');
    }
    if (input.discountType !== 'NONE' && !hasPermission(session, 'orders.discount')) {
      throw AppError.forbidden('Your role cannot apply order discounts.');
    }
    if (input.items.some((item) => item.manualUnitPrice !== undefined && item.manualUnitPrice !== null) && !hasPermission(session, 'orders.discount')) {
      throw AppError.forbidden('Your role cannot override product prices.');
    }
    if (input.discountType !== 'NONE' && input.discountValue && !input.discountReason && Number(input.discountValue) > 0) {
      throw AppError.validation('A reason is required when applying a discount.');
    }

    const payload: CreateOrderInput = {
      storeId: input.storeId,
      orderType: input.orderType,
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

    const order = await createOrder(session, payload, {
      key: `order-create:${session.user.id}:${input.idempotencyKey}`,
      requestHash: createHash('sha256').update(JSON.stringify(input)).digest('hex'),
    });

    let onHold = order.status === 'ON_HOLD';
    if (!order.replayed && input.confirmImmediately) {
      const result = await confirmOrder(session, order.orderId);
      onHold = result.onHold;
    }

    revalidatePath('/orders');
    revalidatePath('/dashboard');
    return actionOk(
      { orderId: order.orderId, orderNumber: order.orderNumber, onHold },
      order.replayed
        ? `Duplicate submission ignored — order ${order.orderNumber} already exists${order.status === 'DRAFT' ? ' and remains pending confirmation' : ''}.`
        : onHold
          ? `Order ${order.orderNumber} created but placed ON HOLD — stock was not available for every line.`
          : input.confirmImmediately
            ? `Order ${order.orderNumber} created and confirmed.`
            : `Draft order ${order.orderNumber} created.`,
    );
  });
}

export async function confirmOrderAction(orderId: string): Promise<ActionResult<{ onHold: boolean; status: string }>> {
  return runAction(async () => {
    const session = await requirePermission('orders.confirm');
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
    await cancelOrder(session, orderId, reason);
    revalidatePath('/orders');
    revalidatePath(`/orders/${orderId}`);
    return actionOk(undefined, 'Order cancelled and reservations released.');
  });
}

export async function markDeliveredAction(orderId: string, deliveredAt?: string): Promise<ActionResult> {
  return runAction(async () => {
    const session = await requirePermission('orders.update_status');
    const when = deliveredAt ? new Date(deliveredAt) : undefined;
    if (when && Number.isNaN(when.getTime())) throw AppError.validation('Invalid delivery date.');
    await markDelivered(session, orderId, { deliveredAt: when, actorId: session.user.id });
    revalidatePath('/orders');
    revalidatePath(`/orders/${orderId}`);
    revalidatePath('/dashboard');
    return actionOk(undefined, 'Delivery recorded — sales, COGS and courier receivable posted.');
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
    await updateOrderStatus(session, input);
    revalidatePath(`/orders/${input.orderId}`);
    revalidatePath('/orders');
    return actionOk(undefined, input.override ? 'Status overridden and recorded in the audit trail.' : 'Status updated.');
  });
}

/** Create the Steadfast consignment and move stock into courier custody. */
export async function submitToCourierAction(orderId: string): Promise<ActionResult<{ trackingCode: string | null }>> {
  return runAction(async () => {
    const session = await requirePermission('courier.submit');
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
      await dispatchOrder(session, orderId, consignment.id);
    });
    revalidatePath('/orders');
    revalidatePath(`/orders/${orderId}`);
    return actionOk(undefined, 'Order dispatched for in-house delivery.');
  });
}
