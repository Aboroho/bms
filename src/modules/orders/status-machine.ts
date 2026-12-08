import type { CourierStatusValue, InventoryStatus, OrderStatus, PaymentStatus } from '@prisma/client';
import { AppError } from '@/lib/errors/app-error';

/**
 * Order lifecycle state machine.
 *
 * The four status dimensions are independent and each has its own legal transitions.
 * Normal transitions must be used by the UI; `override` transitions require the
 * `orders.override_status` permission and a recorded reason.
 */

export const ORDER_STATUSES = [
  'DRAFT',
  'PENDING',
  'ON_HOLD',
  'CONFIRMED',
  'PENDING_DISPATCH',
  'DISPATCHED',
  'DELIVERED',
  'PARTIALLY_DELIVERED',
  'RETURN_REQUESTED',
  'RETURNED',
  'CANCELLED',
] as const satisfies readonly OrderStatus[];

export const ORDER_STATUS_TRANSITIONS: Record<OrderStatus, OrderStatus[]> = {
  DRAFT: ['PENDING', 'ON_HOLD', 'CONFIRMED', 'CANCELLED'],
  PENDING: ['ON_HOLD', 'CONFIRMED', 'CANCELLED'],
  ON_HOLD: ['CONFIRMED', 'CANCELLED'],
  CONFIRMED: ['PENDING_DISPATCH', 'DISPATCHED', 'CANCELLED'],
  PENDING_DISPATCH: ['DISPATCHED', 'CANCELLED'],
  DISPATCHED: ['DELIVERED', 'PARTIALLY_DELIVERED', 'RETURN_REQUESTED', 'RETURNED', 'CANCELLED'],
  DELIVERED: ['RETURN_REQUESTED', 'RETURNED', 'PARTIALLY_DELIVERED'],
  PARTIALLY_DELIVERED: ['DELIVERED', 'RETURN_REQUESTED', 'RETURNED'],
  RETURN_REQUESTED: ['RETURNED', 'DELIVERED'],
  RETURNED: [],
  CANCELLED: [],
};

export const COURIER_STATUS_TRANSITIONS: Record<CourierStatusValue, CourierStatusValue[]> = {
  NOT_SUBMITTED: ['SUBMITTING', 'SUBMITTED', 'SUBMISSION_FAILED', 'UNKNOWN'],
  SUBMITTING: ['SUBMITTED', 'SUBMISSION_FAILED', 'UNKNOWN'],
  SUBMISSION_FAILED: ['SUBMITTING', 'SUBMITTED', 'NOT_SUBMITTED', 'UNKNOWN'],
  SUBMITTED: ['PENDING', 'IN_REVIEW', 'DELIVERED', 'PARTIAL_DELIVERED', 'CANCELLED', 'HOLD', 'RETURNED', 'UNKNOWN'],
  IN_REVIEW: ['PENDING', 'SUBMITTED', 'HOLD', 'DELIVERED', 'CANCELLED', 'UNKNOWN'],
  PENDING: ['IN_REVIEW', 'DELIVERED', 'PARTIAL_DELIVERED', 'CANCELLED', 'HOLD', 'RETURNED', 'UNKNOWN'],
  HOLD: ['PENDING', 'IN_REVIEW', 'DELIVERED', 'CANCELLED', 'RETURNED', 'UNKNOWN'],
  DELIVERED: ['RETURNED'],
  PARTIAL_DELIVERED: ['DELIVERED', 'RETURNED'],
  CANCELLED: [],
  RETURNED: [],
  UNKNOWN: ['PENDING', 'IN_REVIEW', 'SUBMITTED', 'DELIVERED', 'CANCELLED', 'HOLD', 'RETURNED', 'PARTIAL_DELIVERED'],
};

export const PAYMENT_STATUS_TRANSITIONS: Record<PaymentStatus, PaymentStatus[]> = {
  UNPAID: ['PARTIALLY_PAID', 'PAID', 'COD_PENDING', 'REFUND_PENDING'],
  PARTIALLY_PAID: ['PAID', 'COD_PENDING', 'COD_COLLECTED_UNSETTLED', 'REFUND_PENDING'],
  COD_PENDING: ['COD_COLLECTED_UNSETTLED', 'UNPAID', 'REFUND_PENDING'],
  COD_COLLECTED_UNSETTLED: ['COD_SETTLED', 'REFUND_PENDING', 'PARTIALLY_REFUNDED'],
  COD_SETTLED: ['REFUND_PENDING', 'PARTIALLY_REFUNDED', 'REFUNDED'],
  PAID: ['REFUND_PENDING', 'PARTIALLY_REFUNDED', 'REFUNDED'],
  REFUND_PENDING: ['PARTIALLY_REFUNDED', 'REFUNDED', 'PAID'],
  PARTIALLY_REFUNDED: ['REFUNDED', 'REFUND_PENDING'],
  REFUNDED: [],
};

export const INVENTORY_STATUS_TRANSITIONS: Record<InventoryStatus, InventoryStatus[]> = {
  NOT_ALLOCATED: ['PARTIALLY_RESERVED', 'RESERVED', 'RELEASED'],
  PARTIALLY_RESERVED: ['RESERVED', 'PARTIALLY_RESERVED', 'DISPATCHED', 'RELEASED', 'NOT_ALLOCATED'],
  RESERVED: ['DISPATCHED', 'RELEASED', 'PARTIALLY_RESERVED'],
  DISPATCHED: ['DELIVERED', 'RETURNED', 'RESTOCKED'],
  DELIVERED: ['RETURNED', 'RESTOCKED'],
  RETURNED: ['RESTOCKED'],
  RESTOCKED: [],
  RELEASED: ['NOT_ALLOCATED', 'PARTIALLY_RESERVED', 'RESERVED'],
};

export type StatusDimension = 'order' | 'courier' | 'payment' | 'inventory';

const TABLES: Record<StatusDimension, Record<string, string[]>> = {
  order: ORDER_STATUS_TRANSITIONS as unknown as Record<string, string[]>,
  courier: COURIER_STATUS_TRANSITIONS as unknown as Record<string, string[]>,
  payment: PAYMENT_STATUS_TRANSITIONS as unknown as Record<string, string[]>,
  inventory: INVENTORY_STATUS_TRANSITIONS as unknown as Record<string, string[]>,
};

export function assertTransition(
  dimension: StatusDimension,
  from: string,
  to: string,
  options: { override?: boolean; reason?: string } = {},
): void {
  if (from === to) return;
  const allowed = TABLES[dimension][from] ?? [];
  if (allowed.includes(to)) return;
  if (options.override) {
    if (!options.reason || options.reason.trim().length < 10) {
      throw new AppError(
        'INVALID_TRANSITION',
        'Administrator overrides require a reason of at least 10 characters.',
        { from, to, dimension },
      );
    }
    return;
  }
  throw AppError.invalidTransition(
    `Cannot move ${dimension} status from ${from.replaceAll('_', ' ').toLowerCase()} to ${to.replaceAll('_', ' ').toLowerCase()}.`,
    { from, to, dimension, allowed },
  );
}

export function nextOrderStatuses(status: OrderStatus): OrderStatus[] {
  return ORDER_STATUS_TRANSITIONS[status] ?? [];
}

/** True when the order may be created for submission to the courier. */
export function isDispatchable(order: {
  status: OrderStatus;
  inventoryStatus: InventoryStatus;
  courierStatus: CourierStatusValue;
}): boolean {
  if (order.status === 'CANCELLED' || order.status === 'ON_HOLD' || order.status === 'DRAFT' || order.status === 'PENDING') return false;
  if (order.inventoryStatus === 'NOT_ALLOCATED' || order.inventoryStatus === 'RELEASED') return false;
  return !['SUBMITTED', 'SUBMITTING', 'DELIVERED', 'CANCELLED', 'RETURNED'].includes(order.courierStatus);
}

/** Terminal order states (no further workflow changes except returns). */
export function isTerminal(status: OrderStatus): boolean {
  return status === 'CANCELLED' || status === 'RETURNED';
}
