import { describe, expect, it, vi } from 'vitest';
import type { TxClient } from '@/lib/db/prisma';
import { toDecimal } from '@/lib/formatting/money';
import { refundableReturnBalance } from '@/modules/returns/return-service';
import { markQuantityDelivered, restoreExchangeReturnPortions } from '@/modules/orders/line-status-service';

describe('physical return refund balance', () => {
  it('earns refundable value only for physically received quantities and subtracts cumulative refunds', async () => {
    const tx = {
      return: {
        findMany: vi.fn().mockResolvedValue([{
          items: [
            { quantity: toDecimal('2'), refundAmount: toDecimal('100'), physicallyReceivedQuantity: toDecimal('1') },
            { quantity: toDecimal('4'), refundAmount: toDecimal('80'), physicallyReceivedQuantity: toDecimal('0') },
          ],
          refunds: [{ amount: toDecimal('20') }, { amount: toDecimal('10') }],
        }]),
      },
    } as unknown as TxClient;
    const balance = await refundableReturnBalance(tx, { orderId: 'order1' });
    expect(balance.toString()).toBe('20');
  });

  it('rejects a return that does not belong to the order', async () => {
    const tx = { return: { findMany: vi.fn().mockResolvedValue([]) } } as unknown as TxClient;
    await expect(refundableReturnBalance(tx, { orderId: 'order1', returnId: 'other' })).rejects.toThrow(/does not belong/);
  });
});

describe('quantity delivery and exchange restoration', () => {
  it('splits a dispatched portion and records only the handed-over quantity as delivered', async () => {
    const portion = { id: 'p1', orderItemId: 'line1', quantity: toDecimal('5'), status: 'DISPATCHED', statusSource: 'INHERITED' };
    const update = vi.fn().mockResolvedValue(portion);
    const create = vi.fn().mockResolvedValue({ ...portion, id: 'p2', quantity: toDecimal('2'), status: 'DELIVERED' });
    const historyCreate = vi.fn().mockResolvedValue({ id: 1n });
    const tx = {
      orderItemStatusPortion: { findMany: vi.fn().mockResolvedValue([portion]), update, create },
      orderItemStatusHistory: { create: historyCreate },
      orderItem: { findUniqueOrThrow: vi.fn().mockResolvedValue({ orderId: 'order1' }) },
    } as unknown as TxClient;
    await markQuantityDelivered(tx, { orderItemId: 'line1', quantity: toDecimal('2'), actorId: 'user1', reason: 'Partial delivery' });
    expect(update).toHaveBeenCalledWith({ where: { id: 'p1' }, data: { quantity: toDecimal('3') } });
    expect(create).toHaveBeenCalledWith({ data: expect.objectContaining({ quantity: toDecimal('2'), status: 'DELIVERED', statusSource: 'INHERITED' }) });
    expect(historyCreate).toHaveBeenCalledWith({ data: expect.objectContaining({ quantity: toDecimal('2'), fromStatus: 'DISPATCHED', toStatus: 'DELIVERED' }) });
  });

  it('restores each exchange quantity to its saved prior status and source', async () => {
    const portions = [
      { id: 'p1', orderItemId: 'line1', orderItem: { orderId: 'order1' }, quantity: toDecimal('1'), status: 'RETURN_PROCESSING', restoreStatus: 'PARTIALLY_DELIVERED', restoreStatusSource: 'MANUAL' },
      { id: 'p2', orderItemId: 'line1', orderItem: { orderId: 'order1' }, quantity: toDecimal('2'), status: 'RETURN_PROCESSING', restoreStatus: 'DELIVERED', restoreStatusSource: 'INHERITED' },
    ];
    const update = vi.fn().mockResolvedValue(portions[0]);
    const historyCreate = vi.fn().mockResolvedValue({ id: 1n });
    const tx = {
      orderItemStatusPortion: { findMany: vi.fn().mockResolvedValue(portions), update },
      orderItemStatusHistory: { create: historyCreate },
    } as unknown as TxClient;
    await expect(restoreExchangeReturnPortions(tx, { returnId: 'return1', actorId: 'user1', reason: 'Exchange cancelled', reference: 'EX-1' })).resolves.toBe(2);
    expect(update).toHaveBeenNthCalledWith(1, { where: { id: 'p1' }, data: expect.objectContaining({ status: 'PARTIALLY_DELIVERED', statusSource: 'MANUAL', returnId: null }) });
    expect(update).toHaveBeenNthCalledWith(2, { where: { id: 'p2' }, data: expect.objectContaining({ status: 'DELIVERED', statusSource: 'INHERITED', returnId: null }) });
    expect(historyCreate).toHaveBeenCalledTimes(2);
  });
});
