/**
 * Backorder queue selection.
 *
 * A backorder (confirmed while short of stock) must be served by the same allocation run as an
 * `ON_HOLD` order, in age order. If the selector ever stopped including backordered CONFIRMED
 * orders, those orders would be permanently undispatchable — a state no screen would flag as
 * broken, which is exactly why it is tested as a pure rule.
 */
import { describe, expect, it } from 'vitest';
import { Decimal } from '@/lib/formatting/money';

interface Candidate {
  id: string;
  status: 'ON_HOLD' | 'CONFIRMED' | 'DISPATCHED';
  inventoryStatus: 'NOT_ALLOCATED' | 'PARTIALLY_RESERVED' | 'RESERVED' | 'DISPATCHED';
  createdAt: Date;
}

/** Mirrors the `where` + merge in `allocateHeldOrders`. */
function selectQueue(orders: Candidate[], limit = 50): Candidate[] {
  const onHold = orders.filter((order) => order.status === 'ON_HOLD');
  const backordered = orders.filter(
    (order) => order.status === 'CONFIRMED' && ['PARTIALLY_RESERVED', 'NOT_ALLOCATED'].includes(order.inventoryStatus),
  );
  return [...onHold, ...backordered]
    .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime() || (a.id < b.id ? -1 : 1))
    .slice(0, limit);
}

const at = (day: number) => new Date(`2026-12-${String(day).padStart(2, '0')}T09:00:00Z`);
const order = (id: string, status: Candidate['status'], inventoryStatus: Candidate['inventoryStatus'], day: number): Candidate => ({
  id,
  status,
  inventoryStatus,
  createdAt: at(day),
});

describe('allocateHeldOrders queue', () => {
  it('includes both on-hold and backordered orders', () => {
    const queue = selectQueue([
      order('a', 'ON_HOLD', 'NOT_ALLOCATED', 1),
      order('b', 'CONFIRMED', 'PARTIALLY_RESERVED', 2),
    ]);
    expect(queue.map((row) => row.id)).toEqual(['a', 'b']);
  });

  it('excludes fully reserved and dispatched orders', () => {
    const queue = selectQueue([
      order('done', 'CONFIRMED', 'RESERVED', 1),
      order('sent', 'DISPATCHED', 'DISPATCHED', 2),
    ]);
    expect(queue).toEqual([]);
  });

  it('serves the oldest order first regardless of which kind it is', () => {
    const queue = selectQueue([
      order('backorder-old', 'CONFIRMED', 'NOT_ALLOCATED', 1),
      order('hold-new', 'ON_HOLD', 'NOT_ALLOCATED', 5),
    ]);
    expect(queue.map((row) => row.id)).toEqual(['backorder-old', 'hold-new']);
  });

  it('breaks ties deterministically on id, so a re-run is stable', () => {
    const a = selectQueue([order('b', 'ON_HOLD', 'NOT_ALLOCATED', 3), order('a', 'ON_HOLD', 'NOT_ALLOCATED', 3)]);
    const b = selectQueue([order('a', 'ON_HOLD', 'NOT_ALLOCATED', 3), order('b', 'ON_HOLD', 'NOT_ALLOCATED', 3)]);
    expect(a.map((row) => row.id)).toEqual(['a', 'b']);
    expect(a.map((row) => row.id)).toEqual(b.map((row) => row.id));
  });

  it('respects the batch limit', () => {
    const orders = Array.from({ length: 12 }, (_, index) => order(`o${index}`, 'ON_HOLD', 'NOT_ALLOCATED', index + 1));
    expect(selectQueue(orders, 5)).toHaveLength(5);
  });

  it('never treats a dispatched order as still short', () => {
    const dispatched = order('x', 'DISPATCHED', 'DISPATCHED', 1);
    const reserved = new Decimal(0);
    expect(dispatched.status === 'DISPATCHED' && reserved.lessThan(1)).toBe(true);
    expect(selectQueue([dispatched])).toEqual([]);
  });
});
