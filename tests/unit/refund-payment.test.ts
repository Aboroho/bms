import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { TxClient } from '@/lib/db/prisma';
import { prisma } from '@/lib/db/prisma';
import type { ActiveSession } from '@/lib/auth/session';
import { toDecimal } from '@/lib/formatting/money';
import { payRefund } from '@/modules/returns/return-service';
import { postRefund } from '@/modules/accounting/postings';

vi.mock('@/modules/accounting/postings', () => ({ postRefund: vi.fn(), postSalesReturn: vi.fn() }));
vi.mock('@/lib/utilities/audit', () => ({ recordAudit: vi.fn() }));
vi.mock('@/lib/utilities/notifications', () => ({ notify: vi.fn(), notifyRole: vi.fn() }));

const session = { user: { id: 'user1', email: 'staff@example.com' } } as ActiveSession;

function useTransaction(tx: Record<string, unknown>) {
  vi.mocked(prisma.$transaction).mockImplementation((async (callback: (client: TxClient) => Promise<unknown>) => callback(tx as unknown as TxClient)) as never);
}

describe('refund payment integrity', () => {
  beforeEach(() => vi.clearAllMocks());

  it('re-reads an approved refund after locking the order and does not pay it twice', async () => {
    const tx = {
      $queryRaw: vi.fn().mockResolvedValue([{ id: 'order1' }]),
      refund: {
        findUnique: vi.fn()
          .mockResolvedValueOnce({ orderId: 'order1' })
          .mockResolvedValueOnce({ id: 'refund1', orderId: 'order1', status: 'PAID', order: { storeId: 'store1' } }),
        update: vi.fn(),
      },
      order: { update: vi.fn() },
    };
    useTransaction(tx);

    await expect(payRefund(session, 'refund1')).resolves.toEqual({ alreadyPaid: true });
    expect(tx.$queryRaw).toHaveBeenCalledOnce();
    expect(tx.refund.findUnique).toHaveBeenCalledTimes(2);
    expect(postRefund).not.toHaveBeenCalled();
    expect(tx.refund.update).not.toHaveBeenCalled();
    expect(tx.order.update).not.toHaveBeenCalled();
  });

  it('uses the locked order total and completes a return only when paid refunds reach its refundable amount', async () => {
    const tx = {
      $queryRaw: vi.fn().mockResolvedValue([{ id: 'order1' }]),
      refund: {
        findUnique: vi.fn()
          .mockResolvedValueOnce({ orderId: 'order1' })
          .mockResolvedValueOnce({
            id: 'refund1', orderId: 'order1', returnId: 'return1', reference: 'REF-1', status: 'APPROVED',
            amount: toDecimal('60'), payableAmount: toDecimal('60'), method: 'CASH',
            order: { storeId: 'store1', paidTotal: toDecimal('100'), refundedTotal: toDecimal('20') },
          }),
        update: vi.fn().mockResolvedValue({}),
      },
      order: { update: vi.fn().mockResolvedValue({}) },
      return: {
        findUnique: vi.fn().mockResolvedValue({ id: 'return1', orderId: 'order1', refundTotal: toDecimal('40'), refundableAmount: toDecimal('100'), status: 'INSPECTED', completedAt: null }),
        update: vi.fn().mockResolvedValue({}),
      },
    };
    useTransaction(tx);

    await expect(payRefund(session, 'refund1')).resolves.toEqual({ alreadyPaid: false });
    expect(postRefund).toHaveBeenCalledWith(tx, expect.objectContaining({ refundId: 'refund1', amount: toDecimal('60') }));
    expect(tx.order.update).toHaveBeenCalledWith({
      where: { id: 'order1' },
      data: { refundedTotal: toDecimal('80'), paymentStatus: 'PARTIALLY_REFUNDED' },
    });
    expect(tx.return.update).toHaveBeenCalledWith({
      where: { id: 'return1' },
      data: expect.objectContaining({ refundTotal: toDecimal('100'), status: 'COMPLETED' }),
    });
  });
});
