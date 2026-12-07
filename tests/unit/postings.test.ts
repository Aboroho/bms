/**
 * The posting engine, tested against the real functions.
 *
 * Every posting is mocked at exactly one seam — `postJournal` — so the lines each business event
 * produces are asserted directly. That covers the part where a mistake balances perfectly and is
 * still wrong: the wrong account, the wrong direction, or revenue recognised at the wrong moment.
 *
 * What is asserted for every entry:
 *   - debits equal credits (the ledger's own precondition, checked independently here)
 *   - no negative amount on either side
 *   - the specific accounts and directions the business rule requires
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Decimal } from '@/lib/formatting/money';
import { ACC } from '@/modules/accounting/chart-of-accounts';

interface Captured {
  source: string;
  sourceId?: string | null;
  description?: string;
  orderId?: string | null;
  purchaseId?: string | null;
  courierPaymentId?: string | null;
  lines: Array<{ accountCode: string; debit?: unknown; credit?: unknown }>;
}

const captured: Captured[] = [];

vi.mock('@/modules/accounting/journal-service', () => ({
  postJournal: vi.fn(async (_tx: unknown, input: Captured) => {
    captured.push(input);
    return { id: `j-${captured.length}`, entryNumber: `JV-${captured.length}`, totalDebit: new Decimal(0), totalCredit: new Decimal(0), alreadyExisted: false };
  }),
}));

const postings = await import('@/modules/accounting/postings');
const tx = {} as never;
const amountOf = (value: unknown) => (value === undefined || value === null ? new Decimal(0) : new Decimal(value as never));

/** Independent balance check — not the service's own guard. */
function assertBalanced(entry: Captured) {
  const debit = entry.lines.reduce((sum, line) => sum.plus(amountOf(line.debit)), new Decimal(0));
  const credit = entry.lines.reduce((sum, line) => sum.plus(amountOf(line.credit)), new Decimal(0));
  expect(debit.toFixed(2), `entry ${entry.source} is not balanced`).toBe(credit.toFixed(2));
  for (const line of entry.lines) {
    expect(amountOf(line.debit).isNegative(), `${line.accountCode} negative debit`).toBe(false);
    expect(amountOf(line.credit).isNegative(), `${line.accountCode} negative credit`).toBe(false);
  }
}

const lineOf = (entry: Captured, code: string) => {
  const line = entry.lines.find((row) => row.accountCode === code);
  expect(line, `no line for account ${code} in ${entry.source}`).toBeDefined();
  return line!;
};

beforeEach(() => {
  captured.length = 0;
});

describe('delivery recognition', () => {
  const base = {
    orderId: 'o1',
    orderNumber: 'ORD-0001',
    orderType: 'ONLINE' as const,
    storeId: 's1',
    entryDate: new Date('2026-12-05'),
    salesAmount: '1000',
    deliveryIncome: '80',
    cogsAmount: '600',
  };

  it('recognises revenue, delivery income, COGS and the COD receivable', async () => {
    await postings.postDeliveryRecognition(tx, { ...base, isCod: true });
    const [entry] = captured;

    expect(entry.source).toBe('ORDER_DELIVERY');
    assertBalanced(entry);
    expect(amountOf(lineOf(entry, ACC.SALES_ONLINE).credit).toFixed(2)).toBe('1000.00');
    expect(amountOf(lineOf(entry, ACC.DELIVERY_INCOME).credit).toFixed(2)).toBe('80.00');
    expect(amountOf(lineOf(entry, ACC.COURIER_RECEIVABLE).debit).toFixed(2)).toBe('1080.00');
    expect(amountOf(lineOf(entry, ACC.COGS).debit).toFixed(2)).toBe('600.00');
    expect(amountOf(lineOf(entry, ACC.INVENTORY).credit).toFixed(2)).toBe('600.00');
  });

  it('debits cash instead of a receivable for a prepaid order', async () => {
    await postings.postDeliveryRecognition(tx, { ...base, isCod: false });
    const [entry] = captured;
    assertBalanced(entry);
    expect(entry.lines.some((line) => line.accountCode === ACC.COURIER_RECEIVABLE)).toBe(false);
  });

  it('posts nothing when there is nothing to recognise', async () => {
    const result = await postings.postDeliveryRecognition(tx, {
      ...base,
      salesAmount: '0',
      deliveryIncome: '0',
      cogsAmount: '0',
      isCod: true,
    });
    expect(result).toBeNull();
    expect(captured).toHaveLength(0);
  });

  it('keeps COGS off the entry when the order carried no cost (e.g. a service)', async () => {
    await postings.postDeliveryRecognition(tx, { ...base, cogsAmount: '0', isCod: true });
    const [entry] = captured;
    assertBalanced(entry);
    expect(entry.lines.some((line) => line.accountCode === ACC.COGS)).toBe(false);
  });
});

describe('purchase receipt', () => {
  it('capitalises stock and raises the supplier liability', async () => {
    await postings.postPurchaseReceipt(tx, {
      purchaseId: 'p1',
      reference: 'PO-0001',
      storeId: 's1',
      entryDate: new Date('2026-12-02'),
      inventoryValue: '10500',
      supplierPayable: '10000',
      chargeTotal: '500',
      receiptId: 'grn1',
    });
    const [entry] = captured;
    assertBalanced(entry);
    expect(amountOf(lineOf(entry, ACC.INVENTORY).debit).toFixed(2)).toBe('10500.00');
    expect(amountOf(lineOf(entry, ACC.ACCOUNTS_PAYABLE).credit).toFixed(2)).toBe('10000.00');
    // Freight is credited out of the clearing account, not expensed.
    expect(amountOf(lineOf(entry, ACC.FREIGHT_INBOUND).credit).toFixed(2)).toBe('500.00');
  });

  it('omits the freight line when there were no charges', async () => {
    await postings.postPurchaseReceipt(tx, {
      purchaseId: 'p1',
      reference: 'PO-0001',
      storeId: 's1',
      entryDate: new Date(),
      inventoryValue: '5000',
      supplierPayable: '5000',
      receiptId: 'grn1',
    });
    assertBalanced(captured[0]);
    expect(captured[0].lines).toHaveLength(2);
  });
});

describe('courier settlement', () => {
  const settlement = {
    courierPaymentId: 'cp1',
    providerPaymentId: 'PAY-77',
    entryDate: new Date('2026-12-06'),
    storeId: 's1',
    lines: [
      { orderId: 'o1', collectedAmount: '1000', codCharge: '10', deliveryCharge: '60', otherDeduction: '0' },
      { orderId: 'o2', collectedAmount: '500', codCharge: '5', deliveryCharge: '60', otherDeduction: '5' },
    ],
    // gross 1500 − (cod 15 + delivery 120 + other 5) = 1360
    netAmount: '1360',
  };

  it('clears the COD receivable and books the courier deductions as expenses', async () => {
    await postings.postCourierSettlement(tx, settlement);
    const [entry] = captured;
    assertBalanced(entry);
    expect(amountOf(lineOf(entry, ACC.CASH_IN_TRANSIT).debit).toFixed(2)).toBe('1360.00');
    expect(amountOf(lineOf(entry, ACC.COD_FEES).debit).toFixed(2)).toBe('15.00');
    expect(amountOf(lineOf(entry, ACC.COURIER_CHARGES).debit).toFixed(2)).toBe('120.00');
    expect(amountOf(lineOf(entry, ACC.COURIER_OTHER).debit).toFixed(2)).toBe('5.00');
    expect(amountOf(lineOf(entry, ACC.COURIER_RECEIVABLE).credit).toFixed(2)).toBe('1500.00');
  });

  it('refuses a statement whose arithmetic does not reconcile', async () => {
    await expect(
      postings.postCourierSettlement(tx, { ...settlement, netAmount: '1500' }),
    ).rejects.toThrow(/does not reconcile/);
    expect(captured).toHaveLength(0);
  });

  it('holds an unmatched receipt in a liability account instead of inventing income', async () => {
    await postings.postCourierSettlement(tx, {
      ...settlement,
      lines: [{ orderId: null, collectedAmount: '300', codCharge: '0', deliveryCharge: '0', otherDeduction: '0' }],
      netAmount: '300',
      unallocatedAmount: '300',
    });
    const [entry] = captured;
    assertBalanced(entry);
    expect(amountOf(lineOf(entry, ACC.COURIER_HELD).credit).toFixed(2)).toBe('300.00');
    expect(entry.lines.some((line) => line.accountCode === ACC.COURIER_RECEIVABLE)).toBe(false);
  });
});

describe('stock adjustment', () => {
  it('writes off shrinkage from inventory into the adjustment expense', async () => {
    await postings.postStockAdjustment(tx, {
      adjustmentId: 'adj1',
      reference: 'ADJ-0001',
      storeId: 's1',
      entryDate: new Date(),
      value: '250',
      direction: 'OUT',
      reason: 'DAMAGED',
      damaged: true,
    });
    const [entry] = captured;
    assertBalanced(entry);
    expect(amountOf(lineOf(entry, ACC.INVENTORY).credit).toFixed(2)).toBe('250.00');
    // Damage has its own expense account; ordinary shrinkage uses the adjustment-loss account.
    expect(amountOf(lineOf(entry, ACC.COGS_DAMAGED).debit).toFixed(2)).toBe('250.00');
  });

  it('books found stock as an adjustment gain, never as sales', async () => {
    await postings.postStockAdjustment(tx, {
      adjustmentId: 'adj2',
      reference: 'ADJ-0002',
      storeId: 's1',
      entryDate: new Date(),
      value: '120',
      direction: 'IN',
      reason: 'FOUND',
    });
    const [entry] = captured;
    assertBalanced(entry);
    expect(amountOf(lineOf(entry, ACC.INVENTORY).debit).toFixed(2)).toBe('120.00');
    expect(amountOf(lineOf(entry, ACC.ADJUSTMENT_GAIN).credit).toFixed(2)).toBe('120.00');
  });

  it('posts nothing for a zero-value adjustment', async () => {
    const result = await postings.postStockAdjustment(tx, {
      adjustmentId: 'adj3',
      reference: 'ADJ-0003',
      storeId: 's1',
      entryDate: new Date(),
      value: '0',
      direction: 'OUT',
      reason: 'DATA_CORRECTION',
    });
    expect(result).toBeNull();
  });
});

describe('every posting stays balanced', () => {
  it('holds for a matrix of amounts, including paisa values', async () => {
    for (const amount of ['0.01', '1.00', '9999.99', '123456.78']) {
      captured.length = 0;
      await postings.postDeliveryRecognition(tx, {
        orderId: `o-${amount}`,
        orderNumber: 'ORD',
        orderType: 'IN_STORE',
        storeId: 's1',
        entryDate: new Date(),
        salesAmount: amount,
        deliveryIncome: '0',
        cogsAmount: amount,
        isCod: false,
      });
      assertBalanced(captured[0]);
    }
  });
});

describe('sales returns and refunds', () => {
  const base = {
    returnId: 'r1',
    reference: 'RTN-0001',
    orderNumber: 'ORD-0001',
    storeId: 's1',
    entryDate: new Date('2026-12-06'),
  };

  it('reverses revenue and restores saleable stock at cost', async () => {
    await postings.postSalesReturn(tx, { ...base, refundableAmount: '1000', restockCost: '600', damagedCost: '0', alreadyPaid: false });
    const [entry] = captured;
    assertBalanced(entry);
    expect(amountOf(lineOf(entry, ACC.SALES_RETURNS).debit).toFixed(2)).toBe('1000.00');
    // Not yet disbursed → a liability, never cash.
    expect(amountOf(lineOf(entry, ACC.REFUNDS_PAYABLE).credit).toFixed(2)).toBe('1000.00');
    expect(entry.lines.some((line) => line.accountCode === ACC.CASH)).toBe(false);
    expect(amountOf(lineOf(entry, ACC.INVENTORY).debit).toFixed(2)).toBe('600.00');
    expect(amountOf(lineOf(entry, ACC.COGS).credit).toFixed(2)).toBe('600.00');
  });

  it('puts a damaged return into the damaged-cost account, not back into saleable stock', async () => {
    await postings.postSalesReturn(tx, { ...base, refundableAmount: '1000', restockCost: '0', damagedCost: '600', alreadyPaid: true });
    const [entry] = captured;
    assertBalanced(entry);
    expect(amountOf(lineOf(entry, ACC.COGS_DAMAGED).debit).toFixed(2)).toBe('600.00');
    expect(entry.lines.some((line) => line.accountCode === ACC.INVENTORY)).toBe(false);
    expect(amountOf(lineOf(entry, ACC.CASH).credit).toFixed(2)).toBe('1000.00');
  });

  it('splits restocked and damaged value in one entry without losing a paisa', async () => {
    await postings.postSalesReturn(tx, { ...base, refundableAmount: '1500', restockCost: '400', damagedCost: '200', alreadyPaid: false });
    assertBalanced(captured[0]);
    const cogsCredits = captured[0].lines
      .filter((line) => line.accountCode === ACC.COGS)
      .reduce((sum, line) => sum.plus(amountOf(line.credit)), new Decimal(0));
    expect(cogsCredits.toFixed(2)).toBe('600.00');
  });

  it('posts nothing for a return with no value and no stock', async () => {
    const result = await postings.postSalesReturn(tx, { ...base, refundableAmount: '0', restockCost: '0', damagedCost: '0', alreadyPaid: false });
    expect(result).toBeNull();
  });

  it('a refund clears the payable and credits the method the customer was paid by', async () => {
    await postings.postRefund(tx, { refundId: 'rf1', reference: 'REF-0001', storeId: 's1', entryDate: new Date(), amount: '1000', method: 'BKASH' });
    const [entry] = captured;
    assertBalanced(entry);
    expect(amountOf(lineOf(entry, ACC.REFUNDS_PAYABLE).debit).toFixed(2)).toBe('1000.00');
    expect(amountOf(lineOf(entry, ACC.BKASH).credit).toFixed(2)).toBe('1000.00');
  });

  it('refunding cash never credits the bKash wallet account', async () => {
    await postings.postRefund(tx, { refundId: 'rf2', reference: 'REF-0002', storeId: 's1', entryDate: new Date(), amount: '500', method: 'CASH' });
    const [entry] = captured;
    expect(amountOf(lineOf(entry, ACC.CASH).credit).toFixed(2)).toBe('500.00');
    expect(entry.lines.some((line) => line.accountCode === ACC.BKASH)).toBe(false);
  });
});

describe('exchange of goods', () => {
  const base = {
    exchangeId: 'ex1',
    reference: 'EXC-2026-000001',
    orderNumber: 'ORD-2026-000042',
    storeId: 's1',
    entryDate: new Date('2026-12-02'),
  };

  it('an even swap reverses the return and records the replacement sale without touching cash', async () => {
    await postings.postExchange(tx, {
      ...base,
      returnedValue: '1000',
      newValue: '1000',
      exchangeCharge: '0',
      priceDifference: '0',
    });

    const [entry] = captured;
    assertBalanced(entry);
    expect(amountOf(lineOf(entry, ACC.SALES_RETURNS).debit).toFixed(2)).toBe('1000.00');
    expect(amountOf(lineOf(entry, ACC.SALES_IN_STORE).credit).toFixed(2)).toBe('1000.00');
    expect(entry.lines.some((line) => line.accountCode === ACC.CASH)).toBe(false);
  });

  it('charges the customer the price difference and keeps the handling fee as income', async () => {
    // returned 1000, new 1300, fee 50 => customer pays 350
    await postings.postExchange(tx, {
      ...base,
      returnedValue: '1000',
      newValue: '1300',
      exchangeCharge: '50',
      priceDifference: '350',
    });

    const [entry] = captured;
    assertBalanced(entry);
    expect(amountOf(lineOf(entry, ACC.CASH).debit).toFixed(2)).toBe('350.00');
    expect(amountOf(lineOf(entry, ACC.EXCHANGE_INCOME).credit).toFixed(2)).toBe('50.00');
    expect(amountOf(lineOf(entry, ACC.SALES_IN_STORE).credit).toFixed(2)).toBe('1300.00');
  });

  it('refunds the customer when the replacement is cheaper — cash leaves the drawer', async () => {
    // returned 1000, new 800, fee 20 => we hand back 180
    await postings.postExchange(tx, {
      ...base,
      returnedValue: '1000',
      newValue: '800',
      exchangeCharge: '20',
      priceDifference: '-180',
    });

    const [entry] = captured;
    assertBalanced(entry);
    expect(amountOf(lineOf(entry, ACC.CASH).credit).toFixed(2)).toBe('180.00');
    expect(entry.lines.some((line) => line.credit !== undefined && line.accountCode === ACC.CASH)).toBe(true);
  });

  it('puts the replacement on the revenue account the order actually belongs to', async () => {
    await postings.postExchange(tx, {
      ...base,
      returnedValue: '500',
      newValue: '500',
      exchangeCharge: '0',
      priceDifference: '0',
      revenueAccountCode: ACC.SALES_ONLINE,
    });
    expect(captured[0].lines.some((line) => line.accountCode === ACC.SALES_ONLINE)).toBe(true);
    expect(captured[0].lines.some((line) => line.accountCode === ACC.SALES_IN_STORE)).toBe(false);
  });

  it('refuses a negative handling fee', async () => {
    await expect(
      postings.postExchange(tx, {
        ...base,
        returnedValue: '100',
        newValue: '100',
        exchangeCharge: '-10',
        priceDifference: '-10',
      }),
    ).rejects.toThrow(/cannot be negative/i);
  });

  it('posts the stock legs separately so a stock failure cannot post cash', async () => {
    await postings.postExchangeStock(tx, {
      exchangeId: 'ex1',
      reference: 'EXC-2026-000001',
      storeId: 's1',
      entryDate: new Date('2026-12-02'),
      returnedCost: '600',
      outgoingCost: '750',
    });

    const [entry] = captured;
    assertBalanced(entry);
    expect(entry.sourceId).toBe('STOCK:ex1');
    expect(amountOf(lineOf(entry, ACC.INVENTORY).debit).toFixed(2)).toBe('600.00');
    const cogsDebit = entry.lines
      .filter((line) => line.accountCode === ACC.COGS)
      .reduce((sum, line) => sum.plus(amountOf(line.debit)), new Decimal(0));
    const cogsCredit = entry.lines
      .filter((line) => line.accountCode === ACC.COGS)
      .reduce((sum, line) => sum.plus(amountOf(line.credit)), new Decimal(0));
    expect(cogsDebit.toFixed(2)).toBe('750.00');
    expect(cogsCredit.toFixed(2)).toBe('600.00');
    expect(entry.lines.some((line) => line.accountCode === ACC.CASH)).toBe(false);
  });

  it('skips an exchange with nothing to post', async () => {
    const result = await postings.postExchange(tx, {
      ...base,
      returnedValue: '0',
      newValue: '0',
      exchangeCharge: '0',
      priceDifference: '0',
    });
    expect(result).toBeNull();
    expect(captured).toHaveLength(0);
  });
});
