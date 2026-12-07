import 'server-only';
import { prisma } from '@/lib/db/prisma';
import { Decimal, roundMoney, roundQty, toDecimal } from '@/lib/formatting/money';
import { AppError } from '@/lib/errors/app-error';
import { recordAudit } from '@/lib/utilities/audit';
import { nextDocumentNumber } from '@/lib/utilities/documents';
import type { ActiveSession } from '@/lib/auth/session';
import { allocateLandedCharges } from '@/modules/inventory/calculations';
import { receiveStock, adjustStock, withDeadlockRetry } from '@/modules/inventory/inventory-service';
import { postPurchaseReceipt, postStockAdjustment } from '@/modules/accounting/postings';
import { ACC } from '@/modules/accounting/chart-of-accounts';
import { getSetting } from '@/lib/settings/settings-service';

/**
 * Purchasing service.
 *
 * Purchases carry a "landed cost": line costs + inbound charges (transport, duty,
 * handling) allocated proportionally across lines. Receipts capitalise that landed value
 * into inventory (which drives the weighted average cost) and raise the supplier payable.
 *
 * Partial receipts are supported: each receipt posts its own journal for the value
 * received, and the purchase is closed when every line is fully received.
 */

export interface CreatePurchaseInput {
  supplierId: string;
  storeId: string;
  supplierInvoiceNo?: string;
  orderDate?: string;
  expectedDate?: string;
  notes?: string;
  items: Array<{ variantId: string; quantity: string | number; unitCost: string | number; discount?: string | number }>;
  charges?: Array<{ name: string; amount: string | number; accountCode?: string }>;
}

export async function createPurchase(session: ActiveSession, input: CreatePurchaseInput) {
  if (!input.items.length) throw AppError.validation('Add at least one item to the purchase.');
  return prisma.$transaction(async (tx) => {
    const supplier = await tx.supplier.findUnique({ where: { id: input.supplierId } });
    if (!supplier) throw AppError.validation('Supplier not found.');

    const variantIds = input.items.map((i) => i.variantId);
    const variants = await tx.productVariant.findMany({
      where: { id: { in: variantIds } },
      include: { product: true },
    });
    const map = new Map(variants.map((v) => [v.id, v]));

    const lines = input.items.map((line) => {
      const variant = map.get(line.variantId);
      if (!variant) throw AppError.validation('One of the selected products no longer exists.');
      const qty = roundQty(toDecimal(line.quantity));
      if (qty.lessThanOrEqualTo(0)) throw AppError.validation('Purchase quantity must be greater than zero.');
      return {
        variant,
        quantity: qty,
        unitCost: toDecimal(line.unitCost),
        discount: roundMoney(toDecimal(line.discount ?? 0)),
      };
    });

    const allocations = allocateLandedCharges(
      lines.map((l) => ({ quantity: l.quantity, unitCost: l.unitCost, discount: l.discount })),
      (input.charges ?? []).reduce((a, c) => a.plus(toDecimal(c.amount)), new Decimal(0)),
    );

    const subtotal = roundMoney(lines.reduce((a, l) => a.plus(roundMoney(l.quantity.times(l.unitCost))), new Decimal(0)));
    const discountTotal = roundMoney(lines.reduce((a, l) => a.plus(l.discount), new Decimal(0)));
    const chargeTotal = roundMoney((input.charges ?? []).reduce((a, c) => a.plus(toDecimal(c.amount)), new Decimal(0)));
    const grandTotal = roundMoney(subtotal.minus(discountTotal).plus(chargeTotal));

    const reference = await nextDocumentNumber(tx, 'PURCHASE');

    const purchase = await tx.purchase.create({
      data: {
        reference,
        supplierId: supplier.id,
        storeId: input.storeId,
        status: 'ORDERED',
        supplierInvoiceNo: input.supplierInvoiceNo ?? null,
        orderDate: input.orderDate ? new Date(input.orderDate) : new Date(),
        expectedDate: input.expectedDate ? new Date(input.expectedDate) : null,
        subtotal,
        discountTotal,
        otherChargesTotal: chargeTotal,
        grandTotal,
        notes: input.notes ?? null,
        createdById: session.user.id,
        items: {
          create: lines.map((l, i) => ({
            variantId: l.variant.id,
            description: `${l.variant.product.name}${l.variant.name ? ` — ${l.variant.name}` : ''}`,
            sku: l.variant.sku,
            quantity: l.quantity,
            unitCost: l.unitCost,
            lineSubtotal: roundMoney(l.quantity.times(l.unitCost)),
            discount: l.discount,
            allocatedCharge: allocations[i].allocatedCharge,
            landedUnitCost: allocations[i].landedUnitCost,
          })),
        },
        charges: (input.charges ?? []).length
          ? {
              create: input.charges!.map((c) => ({
                name: c.name,
                amount: roundMoney(toDecimal(c.amount)),
                accountCode: c.accountCode ?? ACC.FREIGHT_INBOUND,
              })),
            }
          : undefined,
      },
      include: { items: true },
    });

    await recordAudit(tx, session, {
      action: 'purchase.create',
      entityType: 'Purchase',
      entityId: purchase.id,
      storeId: purchase.storeId,
      summary: `Purchase ${reference} created for ${supplier.name} (${grandTotal.toFixed(2)})`,
    });

    return { purchaseId: purchase.id, reference, grandTotal };
  });
}

export interface ReceivePurchaseInput {
  purchaseId: string;
  receivedAt?: string;
  notes?: string;
  items: Array<{ purchaseItemId: string; quantity: string | number }>;
}

/**
 * Receive stock against a purchase. Supports partial receipt; each receipt posts one
 * journal for the landed value actually received.
 */
export async function receivePurchase(session: ActiveSession, input: ReceivePurchaseInput) {
  if (!input.items.length) throw AppError.validation('Enter the quantities received.');

  return withDeadlockRetry(async () =>
    prisma.$transaction(
      async (tx) => {
        const purchase = await tx.purchase.findUnique({
          where: { id: input.purchaseId },
          include: { items: true, supplier: true },
        });
        if (!purchase) throw AppError.notFound('Purchase order not found.');
        if (purchase.status === 'CANCELLED') throw AppError.invalidTransition('Cancelled purchases cannot be received.');

        const reference = await nextDocumentNumber(tx, 'RECEIPT');
        const receipt = await tx.purchaseReceipt.create({
          data: {
            reference,
            purchaseId: purchase.id,
            receivedAt: input.receivedAt ? new Date(input.receivedAt) : new Date(),
            receivedById: session.user.id,
            notes: input.notes ?? null,
          },
        });

        let receivedValue = new Decimal(0);
        let chargedShare = new Decimal(0);
        let fullyReceived = true;

        for (const item of purchase.items) {
          const requested = input.items.find((i) => i.purchaseItemId === item.id);
          if (!requested) {
            if (item.receivedQuantity.lessThan(item.quantity)) fullyReceived = false;
            continue;
          }
          const qty = roundQty(toDecimal(requested.quantity));
          if (qty.lessThanOrEqualTo(0)) {
            if (item.receivedQuantity.lessThan(item.quantity)) fullyReceived = false;
            continue;
          }
          const outstanding = roundQty(item.quantity.minus(item.receivedQuantity));
          if (qty.greaterThan(outstanding)) {
            throw AppError.validation(`Cannot receive ${qty.toString()} of ${item.sku} — only ${outstanding.toString()} outstanding.`);
          }

          const lineValue = roundMoney(qty.times(item.landedUnitCost));
          receivedValue = receivedValue.plus(lineValue);
          const chargeShare = roundMoney(
            qty.times(item.quantity.isZero() ? new Decimal(0) : item.allocatedCharge.dividedBy(item.quantity)),
          );
          chargedShare = chargedShare.plus(chargeShare);

          await tx.purchaseReceiptItem.create({
            data: {
              receiptId: receipt.id,
              purchaseItemId: item.id,
              quantity: qty,
              unitCost: item.landedUnitCost,
            },
          });

          const newReceived = roundQty(item.receivedQuantity.plus(qty));
          await tx.purchaseItem.update({ where: { id: item.id }, data: { receivedQuantity: newReceived } });

          await receiveStock(tx, {
            storeId: purchase.storeId,
            variantId: item.variantId,
            quantity: qty,
            receivedValue: lineValue,
            type: 'PURCHASE_RECEIPT',
            referenceType: 'purchase_receipt',
            referenceId: receipt.id,
            purchaseId: purchase.id,
            notes: `Received against ${purchase.reference}`,
            performedById: session.user.id,
          });

          if (newReceived.lessThan(item.quantity)) fullyReceived = false;
        }

        // any line never mentioned in this receipt keeps the purchase open
        for (const item of purchase.items) {
          const updated = await tx.purchaseItem.findUnique({ where: { id: item.id } });
          if (updated && updated.receivedQuantity.lessThan(updated.quantity)) fullyReceived = false;
        }

        const newStatus = fullyReceived ? 'RECEIVED' : 'PARTIALLY_RECEIVED';
        await tx.purchase.update({
          where: { id: purchase.id },
          data: {
            status: newStatus,
            receivedAt: fullyReceived ? new Date() : purchase.receivedAt,
          },
        });

        await postPurchaseReceipt(tx, {
          purchaseId: purchase.id,
          reference: purchase.reference,
          storeId: purchase.storeId,
          entryDate: receipt.receivedAt,
          inventoryValue: receivedValue,
          supplierPayable: receivedValue,
          chargeTotal: chargedShare,
          receiptId: receipt.id,
          postedById: session.user.id,
        });

        await recordAudit(tx, session, {
          action: 'purchase.receive',
          entityType: 'PurchaseReceipt',
          entityId: receipt.id,
          storeId: purchase.storeId,
          summary: `Received ${receivedValue.toFixed(2)} of stock against ${purchase.reference} (${newStatus.toLowerCase()})`,
          metadata: { purchaseId: purchase.id, chargedShare: chargedShare.toFixed(2) },
        });

        return { receiptId: receipt.id, reference, value: receivedValue, status: newStatus };
      },
      { timeout: 30000 },
    ),
  );
}

export interface CreateSupplierPaymentInput {
  supplierId: string;
  purchaseId?: string | null;
  amount: string | number;
  paymentMethod?: 'CASH' | 'BKASH' | 'NAGAD' | 'BANK_TRANSFER';
  paidAt?: string;
  externalRef?: string;
  notes?: string;
}

export async function createSupplierPayment(session: ActiveSession, input: CreateSupplierPaymentInput) {
  return prisma.$transaction(async (tx) => {
    const supplier = await tx.supplier.findUnique({ where: { id: input.supplierId } });
    if (!supplier) throw AppError.validation('Supplier not found.');
    const amount = roundMoney(toDecimal(input.amount));
    if (amount.lessThanOrEqualTo(0)) throw AppError.validation('Payment amount must be greater than zero.');

    let purchaseStatus: string | null = null;
    if (input.purchaseId) {
      const purchase = await tx.purchase.findUnique({ where: { id: input.purchaseId } });
      if (!purchase) throw AppError.validation('Purchase not found.');
      const newPaid = roundMoney(purchase.paidTotal.plus(amount));
      purchaseStatus = newPaid.greaterThanOrEqualTo(purchase.grandTotal) ? 'PAID' : 'PARTIAL';
      await tx.purchase.update({ where: { id: purchase.id }, data: { paidTotal: newPaid } });
    }

    const reference = await nextDocumentNumber(tx, 'SUPPLIER_PAYMENT');
    const accountCode =
      input.paymentMethod === 'BKASH' ? ACC.BKASH : input.paymentMethod === 'BANK_TRANSFER' ? ACC.BANK : ACC.CASH;

    const payment = await tx.supplierPayment.create({
      data: {
        reference,
        supplierId: supplier.id,
        purchaseId: input.purchaseId ?? null,
        amount,
        paymentMethod: input.paymentMethod ?? 'CASH',
        paidAt: input.paidAt ? new Date(input.paidAt) : new Date(),
        accountCode,
        externalRef: input.externalRef ?? null,
        notes: input.notes ?? null,
      },
    });

    const { postSupplierPayment } = await import('@/modules/accounting/postings');
    await postSupplierPayment(tx, {
      supplierPaymentId: payment.id,
      reference,
      storeId: null,
      entryDate: payment.paidAt,
      amount,
      accountCode,
      postedById: session.user.id,
    });

    await recordAudit(tx, session, {
      action: 'supplier.payment',
      entityType: 'SupplierPayment',
      entityId: payment.id,
      summary: `Supplier payment ${reference} of ${amount.toFixed(2)} to ${supplier.name}${purchaseStatus ? ` (${purchaseStatus})` : ''}`,
      metadata: { purchaseId: input.purchaseId ?? null },
    });

    return { paymentId: payment.id, reference, amount };
  });
}

export interface StockAdjustmentInput {
  storeId: string;
  reason: 'DAMAGE' | 'LOSS' | 'THEFT' | 'EXPIRY' | 'FOUND' | 'DATA_CORRECTION' | 'SUPPLIER_SHORTAGE' | 'OTHER';
  notes?: string;
  items: Array<{ variantId: string; quantity: string | number; bin?: 'ON_HAND' | 'DAMAGED' | 'AWAITING_INSPECTION' }>;
  direction: 'IN' | 'OUT';
}

export async function createStockAdjustment(session: ActiveSession, input: StockAdjustmentInput) {
  if (!input.items.length) throw AppError.validation('Add at least one item to the adjustment.');

  return withDeadlockRetry(async () =>
    prisma.$transaction(async (tx) => {
      const reference = await nextDocumentNumber(tx, 'ADJUSTMENT');
      const adjustment = await tx.stockAdjustment.create({
        data: {
          reference,
          storeId: input.storeId,
          reason: input.reason,
          notes: input.notes ?? null,
          status: 'POSTED',
          performedById: session.user.id,
        },
      });

      let totalValue = new Decimal(0);
      for (const item of input.items) {
        const result = await adjustStock(tx, {
          storeId: input.storeId,
          variantId: item.variantId,
          quantity: item.quantity,
          bin: item.bin ?? 'ON_HAND',
          reason: input.reason,
          adjustmentId: adjustment.id,
          notes: input.notes,
          performedById: session.user.id,
          direction: input.direction,
        });
        totalValue = totalValue.plus(result.value);
        await tx.stockAdjustmentItem.create({
          data: {
            adjustmentId: adjustment.id,
            variantId: item.variantId,
            bin: item.bin ?? 'ON_HAND',
            quantity: roundQty(toDecimal(item.quantity)),
            unitCost: result.unitCost,
            lineValue: result.value,
          },
        });
      }

      await tx.stockAdjustment.update({
        where: { id: adjustment.id },
        data: {
          totalValue: roundMoney(
            (input.direction === 'IN' ? totalValue : totalValue.negated()),
          ),
        },
      });

      await postStockAdjustment(tx, {
        adjustmentId: adjustment.id,
        reference,
        storeId: input.storeId,
        entryDate: adjustment.postedAt,
        value: totalValue,
        direction: input.direction,
        reason: input.reason,
        damaged: input.reason === 'DAMAGE',
        postedById: session.user.id,
      });

      await recordAudit(tx, session, {
        action: 'inventory.adjust',
        entityType: 'StockAdjustment',
        entityId: adjustment.id,
        storeId: input.storeId,
        summary: `Stock adjustment ${reference} (${input.reason}, ${input.direction}) valued ${totalValue.toFixed(2)}`,
        metadata: { items: input.items.length },
      });

      return { adjustmentId: adjustment.id, reference, totalValue };
    }),
  );
}

export interface CreateTransferInput {
  fromStoreId: string;
  toStoreId: string;
  notes?: string;
  items: Array<{ variantId: string; quantity: string | number }>;
}

/**
 * Store transfers preserve business-wide valuation: stock leaves the source at its WAC
 * and enters the destination at exactly the same unit cost (no value created or lost).
 */
export async function createStoreTransfer(session: ActiveSession, input: CreateTransferInput) {
  if (input.fromStoreId === input.toStoreId) throw AppError.validation('Source and destination stores must differ.');
  if (!input.items.length) throw AppError.validation('Add at least one item to the transfer.');

  return withDeadlockRetry(async () =>
    prisma.$transaction(async (tx) => {
      const reference = await nextDocumentNumber(tx, 'TRANSFER');
      const transfer = await tx.storeTransfer.create({
        data: {
          reference,
          fromStoreId: input.fromStoreId,
          toStoreId: input.toStoreId,
          status: 'DRAFT',
          notes: input.notes ?? null,
        },
      });

      let totalValue = new Decimal(0);
      for (const item of input.items) {
        const balance = await tx.inventoryBalance.findUnique({
          where: { storeId_variantId: { storeId: input.fromStoreId, variantId: item.variantId } },
        });
        const unitCost = balance ? toDecimal(balance.weightedAvgCost) : new Decimal(0);
        const qty = roundQty(toDecimal(item.quantity));
        const lineValue = roundMoney(qty.times(unitCost));
        totalValue = totalValue.plus(lineValue);
        await tx.storeTransferItem.create({
          data: {
            transferId: transfer.id,
            variantId: item.variantId,
            quantity: qty,
            unitCost,
            lineValue,
          },
        });
      }

      await tx.storeTransfer.update({ where: { id: transfer.id }, data: { totalValue: roundMoney(totalValue) } });
      await recordAudit(tx, session, {
        action: 'transfer.create',
        entityType: 'StoreTransfer',
        entityId: transfer.id,
        storeId: input.fromStoreId,
        summary: `Transfer ${reference} prepared (${totalValue.toFixed(2)})`,
      });
      return { transferId: transfer.id, reference, totalValue };
    }),
  );
}

export async function dispatchTransfer(session: ActiveSession, transferId: string) {
  return withDeadlockRetry(async () =>
    prisma.$transaction(async (tx) => {
      const transfer = await tx.storeTransfer.findUnique({ where: { id: transferId }, include: { items: true } });
      if (!transfer) throw AppError.notFound('Transfer not found.');
      if (transfer.status !== 'DRAFT') throw AppError.invalidTransition('Only draft transfers can be dispatched.');

      for (const item of transfer.items) {
        await adjustStock(tx, {
          storeId: transfer.fromStoreId,
          variantId: item.variantId,
          quantity: item.quantity,
          bin: 'ON_HAND',
          reason: 'DATA_CORRECTION',
          notes: `Transfer out ${transfer.reference}`,
          performedById: session.user.id,
          direction: 'OUT',
        });
        await tx.inventoryMovement.create({
          data: {
            storeId: transfer.fromStoreId,
            variantId: item.variantId,
            type: 'TRANSFER_OUT',
            fromBin: 'ON_HAND',
            toBin: 'IN_TRANSIT',
            quantity: item.quantity,
            unitCost: item.unitCost,
            totalCost: item.lineValue,
            quantityBefore: 0,
            quantityAfter: 0,
            transferId: transfer.id,
            referenceType: 'transfer',
            referenceId: transfer.id,
            notes: `Transfer ${transfer.reference} dispatched`,
            performedById: session.user.id,
          },
        });
        // track in-transit at the destination so receiving users can see it coming
        await tx.inventoryBalance.upsert({
          where: { storeId_variantId: { storeId: transfer.toStoreId, variantId: item.variantId } },
          create: { storeId: transfer.toStoreId, variantId: item.variantId, quantityInTransit: item.quantity },
          update: { quantityInTransit: { increment: item.quantity } },
        });
      }

      await tx.storeTransfer.update({
        where: { id: transfer.id },
        data: { status: 'DISPATCHED', dispatchedAt: new Date(), dispatchedById: session.user.id },
      });
      await recordAudit(tx, session, {
        action: 'transfer.dispatch',
        entityType: 'StoreTransfer',
        entityId: transfer.id,
        storeId: transfer.fromStoreId,
        summary: `Transfer ${transfer.reference} dispatched`,
      });
      return { ok: true };
    }),
  );
}

/**
 * Receive a transfer at the destination store.
 *
 * `lines` allows a partial receipt (goods lost or damaged in transit). Whatever was
 * dispatched but not received is removed from in-transit and written off as transfer loss
 * at the destination store, so the in-transit balance always returns to zero and the loss
 * is visible instead of silently absorbed.
 */
export async function receiveTransfer(
  session: ActiveSession,
  transferId: string,
  lines?: Array<{ itemId: string; receivedQuantity: string | number }>,
) {
  return withDeadlockRetry(async () =>
    prisma.$transaction(async (tx) => {
      const transfer = await tx.storeTransfer.findUnique({
        where: { id: transferId },
        include: { items: { include: { variant: { select: { sku: true } } } } },
      });
      if (!transfer) throw AppError.notFound('Transfer not found.');
      if (transfer.status !== 'DISPATCHED') throw AppError.invalidTransition('Only dispatched transfers can be received.');

      const receivedMap = new Map((lines ?? []).map((line) => [line.itemId, roundQty(toDecimal(line.receivedQuantity))]));
      // Shortfall policy: operators who reconcile with the carrier may write off the difference
      // here; a stricter owner can require the discrepancy to be resolved upstream first, so a
      // missing carton is never quietly booked as a loss.
      const allowShortfall = await getSetting<boolean>('stock.allow_transfer_shortfall');
      if (lines?.length) {
        const validIds = new Set(transfer.items.map((item) => item.id));
        for (const line of lines) {
          if (!validIds.has(line.itemId)) throw AppError.validation('A receipt line does not belong to this transfer.');
          if (receivedMap.get(line.itemId)!.greaterThan(0) === false) {
            // zero is allowed (nothing arrived) but not negative — validated by roundQty/decimal parse
          }
        }
      }

      let receivedValue = new Decimal(0);
      let shortfallValue = new Decimal(0);

      for (const item of transfer.items) {
        const receivedQty = lines?.length ? (receivedMap.get(item.id) ?? new Decimal(0)) : item.quantity;
        if (receivedQty.greaterThan(item.quantity)) {
          throw AppError.validation('Received quantity cannot exceed the dispatched quantity.');
        }
        const shortfallQty = item.quantity.minus(receivedQty);
        const unitValue = item.quantity.isZero() ? new Decimal(0) : item.lineValue.dividedBy(item.quantity);

        // Clear the destination's in-transit balance for the full dispatched quantity.
        await tx.inventoryBalance.updateMany({
          where: { storeId: transfer.toStoreId, variantId: item.variantId, quantityInTransit: { gte: item.quantity } },
          data: { quantityInTransit: { decrement: item.quantity } },
        });

        if (receivedQty.greaterThan(0)) {
          const lineReceivedValue = roundMoney(unitValue.times(receivedQty));
          await receiveStock(tx, {
            storeId: transfer.toStoreId,
            variantId: item.variantId,
            quantity: receivedQty,
            receivedValue: lineReceivedValue,
            type: 'TRANSFER_IN',
            referenceType: 'transfer',
            referenceId: transfer.id,
            transferId: transfer.id,
            notes: `Transfer ${transfer.reference} received`,
            performedById: session.user.id,
          });
          receivedValue = receivedValue.plus(lineReceivedValue);
        }

        if (shortfallQty.greaterThan(0) && !allowShortfall) {
          throw AppError.validation(
            `Transfer ${transfer.reference} is short by ${shortfallQty.toString()} of ${item.variant.sku}: received ${receivedQty.toString()} of ${item.quantity.toString()}. Settings require transfers to be received in full — correct the dispatch or enable shortfall write-off in Settings.`,
          );
        }

        if (shortfallQty.greaterThan(0)) {
          // Loss is recorded against the destination store at the transfer's own unit cost,
          // so inventory value matches the ledger and the shortfall is auditable.
          const lossValue = roundMoney(unitValue.times(shortfallQty));
          await tx.inventoryMovement.create({
            data: {
              storeId: transfer.toStoreId,
              variantId: item.variantId,
              type: 'TRANSFER_LOSS',
              fromBin: 'IN_TRANSIT',
              toBin: null,
              quantity: shortfallQty,
              quantityBefore: new Decimal(0),
              quantityAfter: new Decimal(0),
              unitCost: item.unitCost,
              totalCost: lossValue,
              referenceType: 'transfer',
              referenceId: transfer.id,
              transferId: transfer.id,
              notes: `Shortfall on transfer ${transfer.reference} (dispatched ${item.quantity}, received ${receivedQty})`,
              performedById: session.user.id,
            },
          });
          const { postTransferLoss } = await import('@/modules/accounting/postings');
          await postTransferLoss(tx, {
            reference: `${transfer.reference}-LOSS-${item.id.slice(-6)}`,
            storeId: transfer.toStoreId,
            entryDate: new Date(),
            amount: lossValue,
            postedById: session.user.id,
          });
          shortfallValue = shortfallValue.plus(lossValue);
        }

        await tx.storeTransferItem.update({
          where: { id: item.id },
          data: { receivedQuantity: receivedQty },
        });
      }

      await tx.storeTransfer.update({
        where: { id: transfer.id },
        data: { status: 'RECEIVED', receivedAt: new Date(), receivedById: session.user.id },
      });
      await recordAudit(tx, session, {
        action: 'transfer.receive',
        entityType: 'StoreTransfer',
        entityId: transfer.id,
        storeId: transfer.toStoreId,
        summary: `Transfer ${transfer.reference} received (${receivedValue.toFixed(2)}${shortfallValue.isZero() ? '' : `, loss ${shortfallValue.toFixed(2)}`})`,
        metadata: { receivedValue: receivedValue.toFixed(2), shortfallValue: shortfallValue.toFixed(2) },
      });
      return { ok: true, receivedValue, shortfallValue };
    }),
  );
}

export interface CreateExpenseInput {
  categoryId?: string | null;
  storeId?: string | null;
  supplierId?: string | null;
  employeeId?: string | null;
  amount: string | number;
  expenseDate?: string;
  paymentMethod?: 'CASH' | 'BKASH' | 'NAGAD' | 'BANK_TRANSFER';
  description: string;
}

export async function createExpense(session: ActiveSession, input: CreateExpenseInput) {
  return prisma.$transaction(async (tx) => {
    const amount = roundMoney(toDecimal(input.amount));
    if (amount.lessThanOrEqualTo(0)) throw AppError.validation('Expense amount must be greater than zero.');

    let accountCode: string = ACC.MISCELLANEOUS;
    if (input.categoryId) {
      const category = await tx.expenseCategory.findUnique({ where: { id: input.categoryId } });
      if (!category) throw AppError.validation('Expense category not found.');
      accountCode = category.accountCode;
    }

    const reference = await nextDocumentNumber(tx, 'EXPENSE');
    const expense = await tx.expense.create({
      data: {
        reference,
        categoryId: input.categoryId ?? null,
        storeId: input.storeId ?? null,
        supplierId: input.supplierId ?? null,
        employeeId: input.employeeId ?? null,
        amount,
        expenseDate: input.expenseDate ? new Date(input.expenseDate) : new Date(),
        paymentMethod: input.paymentMethod ?? 'CASH',
        accountCode,
        description: input.description,
        status: 'POSTED',
        createdById: session.user.id,
      },
    });

    const { postExpense } = await import('@/modules/accounting/postings');
    await postExpense(tx, {
      expenseId: expense.id,
      reference,
      storeId: input.storeId ?? null,
      entryDate: expense.expenseDate,
      amount,
      expenseAccountCode: accountCode,
      paidFromAccountCode:
        input.paymentMethod === 'BKASH' ? ACC.BKASH : input.paymentMethod === 'BANK_TRANSFER' ? ACC.BANK : ACC.CASH,
      postedById: session.user.id,
    });

    await recordAudit(tx, session, {
      action: 'expense.create',
      entityType: 'Expense',
      entityId: expense.id,
      storeId: input.storeId ?? null,
      summary: `Expense ${reference}: ${input.description} (${amount.toFixed(2)})`,
      metadata: { accountCode },
    });

    return { expenseId: expense.id, reference, amount };
  });
}
