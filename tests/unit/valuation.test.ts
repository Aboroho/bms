/**
 * Weighted-average costing and transfer valuation.
 *
 * These are the arithmetic rules that keep stock value and the inventory control account in
 * agreement: receipt re-averages the cost, an issue uses the current average, and a transfer
 * carries the *source* average cost so value is neither created nor destroyed in transit.
 */
import { describe, expect, it } from 'vitest';
import { roundCost, roundMoney, roundQty, toDecimal } from '@/lib/formatting/money';

/** Recompute the weighted average after receiving a quantity at a cost. */
function receive(onHand: string, currentCost: string, incomingQty: string, incomingUnitCost: string) {
  const qtyBefore = toDecimal(onHand);
  const qtyIn = toDecimal(incomingQty);
  const valueBefore = qtyBefore.times(toDecimal(currentCost));
  const valueIn = qtyIn.times(toDecimal(incomingUnitCost));
  const qtyAfter = qtyBefore.plus(qtyIn);
  return {
    qty: roundQty(qtyAfter),
    value: roundMoney(valueBefore.plus(valueIn)),
    cost: qtyAfter.isZero() ? toDecimal(0) : roundCost(valueBefore.plus(valueIn).dividedBy(qtyAfter)),
  };
}

/** Cost of issuing stock at the current weighted average. */
function issue(onHand: string, cost: string, quantity: string) {
  const remaining = toDecimal(onHand).minus(toDecimal(quantity));
  const issuedCost = roundCost(toDecimal(quantity).times(toDecimal(cost)));
  const remainingValue = toDecimal(onHand).times(toDecimal(cost)).minus(issuedCost);
  return {
    remainingQty: roundQty(remaining),
    issuedCost,
    remainingCost: remaining.isZero() ? toDecimal(0) : roundCost(remainingValue.dividedBy(remaining)),
  };
}

describe('weighted average cost', () => {
  it('averages two receipts weighted by quantity', () => {
    const result = receive('10', '100.0000', '10', '200.00');
    expect(result.qty.toFixed(0)).toBe('20');
    expect(result.cost.toFixed(4)).toBe('150.0000');
  });

  it('sets the average to the receipt cost when stock was empty', () => {
    const result = receive('0', '0', '12', '87.50');
    expect(result.cost.toFixed(4)).toBe('87.5000');
    expect(result.value.toFixed(2)).toBe('1050.00');
  });

  it('barely moves the average for a small receipt at a very different price', () => {
    const result = receive('100', '100.0000', '1', '1000.00');
    expect(result.cost.toFixed(4)).toBe('108.9109'); // 10,000 + 1,000 over 101 units
  });

  it('keeps four decimals so repeated averaging does not drift', () => {
    let state = { qty: toDecimal('0'), cost: toDecimal('0') };
    for (let i = 0; i < 50; i++) {
      const next = receive(state.qty.toFixed(3), state.cost.toFixed(4), '7', '33.3333');
      state = { qty: next.qty, cost: next.cost };
    }
    expect(state.qty.toFixed(0)).toBe('350');
    expect(state.cost.toFixed(4)).toBe('33.3333');
  });
});

describe('issuing stock', () => {
  it('issues at the current average and leaves the average unchanged', () => {
    const result = issue('20', '150.0000', '5');
    expect(result.remainingQty.toFixed(0)).toBe('15');
    expect(result.issuedCost.toFixed(4)).toBe('750.0000');
    expect(result.remainingCost.toFixed(4)).toBe('150.0000');
  });

  it('resets the average to zero when stock reaches zero', () => {
    const result = issue('5', '150.0000', '5');
    expect(result.remainingQty.toFixed(0)).toBe('0');
    expect(result.remainingCost.toFixed(4)).toBe('0.0000');
  });
});

describe('transfer valuation', () => {
  it('carries the source cost into the destination, conserving total value', () => {
    const source = { qty: '40', cost: '61.2500' };
    const transferQty = '15';
    const value = roundMoney(toDecimal(transferQty).times(toDecimal(source.cost)));
    const remaining = issue(source.qty, source.cost, transferQty);

    expect(value.toFixed(2)).toBe('918.75');
    // Source value after + destination value received == source value before.
    const sourceValueAfter = toDecimal(remaining.remainingQty).times(toDecimal(remaining.remainingCost));
    expect(roundMoney(sourceValueAfter.plus(value)).toFixed(2)).toBe(roundMoney(toDecimal('40').times(toDecimal('61.25'))).toFixed(2));
  });

  it('splits a transfer into equal-valued halves without losing a paisa', () => {
    const cost = '33.3333';
    const qty = '3';
    const total = roundMoney(toDecimal(qty).times(toDecimal(cost)));
    const half = roundMoney(total.dividedBy(2));
    // Two receipts of 1.5 units cannot be valued as 50/50 of the rounded total by naive math,
    // so the service values at unit cost — the test pins that the per-unit approach agrees.
    expect(roundMoney(toDecimal('1.5').times(toDecimal(cost))).times(2).minus(total).abs().lessThan('0.01')).toBe(true);
    expect(half.toFixed(2)).toBe('50.00');
  });
});
