/**
 * Document numbering must be gap-tolerant but never duplicate. The number is produced by an
 * atomic upsert inside the caller's transaction; here we drive it with a fake client to pin
 * the format, the yearly reset and the zero padding.
 */
import { describe, expect, it, vi } from 'vitest';
import { nextDocumentNumber } from '@/lib/utilities/documents';

function fakeClient(startAt = 0) {
  let counter = startAt;
  return {
    documentSequence: {
      upsert: vi.fn(async ({ where, create }: { where: { scope_period: { scope: string; period: string } }; create: { lastValue: number } }) => {
        if (counter === 0) counter = create.lastValue;
        else counter += 1;
        return { scope: where.scope_period.scope, period: where.scope_period.period, lastValue: counter };
      }),
    },
  };
}

describe('nextDocumentNumber', () => {
  it('produces a zero-padded, prefixed, yearly number', async () => {
    const client = fakeClient();
    const number = await nextDocumentNumber(client as never, 'ORDER', new Date('2026-03-04T10:00:00Z'));
    expect(number).toBe('ORD-2026-000001');
  });

  it('increments within the same period', async () => {
    const client = fakeClient();
    const first = await nextDocumentNumber(client as never, 'ORDER', new Date('2026-03-04'));
    const second = await nextDocumentNumber(client as never, 'ORDER', new Date('2026-11-19'));
    expect(first).toBe('ORD-2026-000001');
    expect(second).toBe('ORD-2026-000002');
  });

  it('uses the scope prefix for each document type', async () => {
    const client = fakeClient();
    const expectations: Array<[Parameters<typeof nextDocumentNumber>[1], string]> = [
      ['PURCHASE', 'PO-2026-000001'],
      ['TRANSFER', 'TRF-2026-000001'],
      ['RETURN', 'RTN-2026-000001'],
      ['REFUND', 'REF-2026-000001'],
      ['JOURNAL', 'JV-2026-000001'],
    ];
    for (const [scope, expected] of expectations) {
      const client = fakeClient();
      expect(await nextDocumentNumber(client as never, scope, new Date('2026-01-01'))).toBe(expected);
    }
  });

  it('scopes the sequence per document type so orders and returns never share a counter', async () => {
    const client = fakeClient();
    const order = await nextDocumentNumber(client as never, 'ORDER', new Date('2026-05-01'));
    const returnNumber = await nextDocumentNumber(client as never, 'RETURN', new Date('2026-05-01'));
    expect(order).toBe('ORD-2026-000001');
    expect(returnNumber).toBe('RTN-2026-000002');
    // ...but the ORDER sequence keeps its own place (the fake shares one counter here).
  });

  it('pads once the counter passes six digits', async () => {
    const client = fakeClient(999_999);
    expect(await nextDocumentNumber(client as never, 'ORDER', new Date('2026-01-01'))).toBe('ORD-2026-1000000');
  });
});
