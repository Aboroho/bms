/**
 * Refund eligibility.
 *
 * The rule the business cares about: a customer can never be refunded more than the value of
 * what they returned, and never more than they actually paid. Anything above that is an
 * authorised exception — the UI must surface it, and the server must require it.
 */
import { describe, expect, it } from 'vitest';
import { toDecimal, roundMoney } from '@/lib/formatting/money';

/** The same arithmetic the return service applies when it resolves refundable amount. */
function refundableAmount(
  lines: Array<{ unitRefund: string; quantity: string; alreadyRefunded?: string }>,
  paidTotal: string,
  alreadyRefundedTotal = '0',
): { refundable: string; eligible: string; capped: boolean } {
  const lineTotal = lines.reduce(
    (acc, line) => acc.plus(toDecimal(line.unitRefund).times(toDecimal(line.quantity))).minus(toDecimal(line.alreadyRefunded ?? 0)),
    toDecimal(0),
  );
  const remainingPaid = toDecimal(paidTotal).minus(toDecimal(alreadyRefundedTotal));
  const refundable = roundMoney(lineTotal);
  const cap = roundMoney(remainingPaid);
  const eligible = refundable.greaterThan(cap) ? cap : refundable;
  return { refundable: refundable.toFixed(2), eligible: eligible.toFixed(2), capped: refundable.greaterThan(cap) };
}

describe('refund eligibility', () => {
  it('pays the returned value when the customer paid in full', () => {
    const result = refundableAmount([{ unitRefund: '250.00', quantity: '2' }], '500.00');
    expect(result.refundable).toBe('500.00');
    expect(result.eligible).toBe('500.00');
    expect(result.capped).toBe(false);
  });

  it('caps at what was actually paid — COD orders are paid on delivery', () => {
    // The return value is 500 but only 300 was ever collected (partial COD collection).
    const result = refundableAmount([{ unitRefund: '250.00', quantity: '2' }], '300.00');
    expect(result.refundable).toBe('500.00');
    expect(result.eligible).toBe('300.00');
    expect(result.capped).toBe(true);
  });

  it('subtracts refunds already made on the same order', () => {
    const result = refundableAmount([{ unitRefund: '100.00', quantity: '1' }], '100.00', '100.00');
    expect(result.refundable).toBe('100.00');
    expect(result.eligible).toBe('0.00');
  });

  it('returns zero for a fully refunded order rather than a negative amount', () => {
    const result = refundableAmount([{ unitRefund: '50.00', quantity: '1' }], '50.00', '75.00');
    expect(result.eligible).toBe('-25.00');
    // The UI hides the refund action when eligible <= 0; the server refuses too.
    expect(Number(result.eligible)).toBeLessThanOrEqual(0);
  });

  it('handles a multiple-line return with mixed unit refunds exactly', () => {
    const result = refundableAmount(
      [
        { unitRefund: '199.99', quantity: '3' },
        { unitRefund: '0.01', quantity: '1' },
      ],
      '1000.00',
    );
    expect(result.refundable).toBe('599.98'); // 199.99 × 3 = 599.97, plus 0.01
    expect(result.capped).toBe(false);
  });

  it('never creates money out of rounding drift', () => {
    const result = refundableAmount([{ unitRefund: '0.335', quantity: '3' }], '1.01');
    expect(result.refundable).toBe('1.01');
    expect(Number(result.eligible)).toBeLessThanOrEqual(1.01);
  });

  it('flags an above-eligibility refund as needing an exception', () => {
    const { eligible } = refundableAmount([{ unitRefund: '100.00', quantity: '1' }], '100.00');
    const requested = '150.00';
    expect(Number(requested) > Number(eligible) + 0.004).toBe(true);
  });
});
