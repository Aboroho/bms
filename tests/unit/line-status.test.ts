import { describe, expect, it, vi } from 'vitest';
import type { OrderItemStatusPortion } from '@prisma/client';
import type { TxClient } from '@/lib/db/prisma';
import {
  assertReturnEligibleOrder,
  eligibleDeliveredQuantity,
  lineStatusForOrder,
  syncInheritedLineStatuses,
} from '@/modules/orders/line-status-service';
import { toDecimal } from '@/lib/formatting/money';

function portion(status: OrderItemStatusPortion['status'], quantity: string): Pick<OrderItemStatusPortion, 'status' | 'quantity'> {
  return { status, quantity: toDecimal(quantity) };
}

describe('quantity-aware line statuses', () => {
  it('counts only delivered quantities as return eligible', () => {
    expect(eligibleDeliveredQuantity([
      portion('DELIVERED', '2'),
      portion('PARTIALLY_DELIVERED', '1'),
      portion('RETURN_PROCESSING', '3'),
      portion('RETURNED', '1'),
      portion('DAMAGED', '1'),
      portion('DISPATCHED', '4'),
    ]).toString()).toBe('3');
  });

  it('allows returns only for delivered or partially delivered orders', () => {
    expect(() => assertReturnEligibleOrder('DELIVERED')).not.toThrow();
    expect(() => assertReturnEligibleOrder('PARTIALLY_DELIVERED')).not.toThrow();
    for (const status of ['DRAFT', 'ON_HOLD', 'CONFIRMED', 'DISPATCHED', 'CANCELLED', 'RETURNED'] as const) {
      expect(() => assertReturnEligibleOrder(status)).toThrow();
    }
  });

  it('maps legacy return-requested orders to delivered quantity status', () => {
    expect(lineStatusForOrder('RETURN_REQUESTED')).toBe('DELIVERED');
    expect(lineStatusForOrder('PENDING_DISPATCH')).toBe('PENDING_DISPATCH');
  });

  it('synchronises inherited portions without overwriting a manual Return Processing portion', async () => {
    const inherited = { id: 'p1', orderItemId: 'line1', orderItem: { orderId: 'order1' }, quantity: toDecimal('2'), status: 'DISPATCHED' as const };
    const manual = { id: 'p2', orderItemId: 'line1', orderItem: { orderId: 'order1' }, quantity: toDecimal('1'), status: 'RETURN_PROCESSING' as const };
    const update = vi.fn().mockResolvedValue(inherited);
    const historyCreate = vi.fn().mockResolvedValue({ id: 1n });
    const tx = {
      orderItem: {
        findMany: vi.fn().mockResolvedValue([{ id: 'line1', quantity: toDecimal('3'), statusPortions: [inherited, manual] }]),
      },
      orderItemStatusPortion: {
        findMany: vi.fn().mockResolvedValue([inherited]),
        update,
      },
      orderItemStatusHistory: { create: historyCreate },
    } as unknown as TxClient;

    await syncInheritedLineStatuses(tx, { orderId: 'order1', status: 'DELIVERED', actorId: 'user1', reason: 'Delivered' });

    expect(update).toHaveBeenCalledTimes(1);
    expect(update).toHaveBeenCalledWith({ where: { id: 'p1' }, data: { status: 'DELIVERED' } });
    expect(historyCreate).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ portionId: 'p1', quantity: inherited.quantity, source: 'INHERITED', toStatus: 'DELIVERED' }),
    }));
    expect(tx.orderItemStatusPortion.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { orderItem: { orderId: 'order1' }, statusSource: 'INHERITED' },
    }));
  });
});
