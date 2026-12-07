'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { requirePermission } from '@/lib/auth/context';
import { runAction, actionOk, type ActionResult } from '@/lib/http/action-result';
import { prisma } from '@/lib/db/prisma';
import { adjustStock, withDeadlockRetry } from '@/modules/inventory/inventory-service';
import { nextDocumentNumber } from '@/lib/utilities/documents';
import { recordAudit } from '@/lib/utilities/audit';
import { postStockAdjustment } from '@/modules/accounting/postings';
import { AppError } from '@/lib/errors/app-error';
import { Prisma } from '@prisma/client';
import { roundMoney, roundQty, toDecimal } from '@/lib/formatting/money';
import { getSetting } from '@/lib/settings/settings-service';

const startSchema = z.object({
  storeId: z.string().min(1),
  notes: z.string().trim().max(500).optional().nullable(),
  categoryId: z.string().optional().nullable(),
});

/**
 * Start a stock count for a store.
 *
 * Snapshotting the *system* quantity at creation time means the variance is measured
 * against the book stock when counting began — later sales during the count do not
 * corrupt the comparison. Posting applies the variance as an adjustment.
 */
export async function startStockCountAction(raw: unknown): Promise<ActionResult<{ countId: string; reference: string; itemCount: number }>> {
  return runAction(async () => {
    const session = await requirePermission('inventory.count');
    const input = startSchema.parse(raw);

    if (!session.canAccessAllStores && !session.accessibleStoreIds.includes(input.storeId)) {
      throw AppError.forbidden('You do not have access to that store.');
    }

    const balances = await prisma.inventoryBalance.findMany({
      where: {
        storeId: input.storeId,
        ...(input.categoryId ? { variant: { product: { categoryId: input.categoryId } } } : {}),
      },
      include: { variant: { select: { id: true } } },
    });

    if (balances.length === 0) {
      throw AppError.validation('There is no stock recorded at this store to count.');
    }

    return prisma.$transaction(async (tx) => {
      const reference = await nextDocumentNumber(tx, 'STOCK_COUNT');
      const count = await tx.stockCount.create({
        data: {
          reference,
          storeId: input.storeId,
          notes: input.notes ?? null,
          createdById: session.user.id,
          status: 'DRAFT',
          items: {
            create: balances.map((balance) => ({
              variantId: balance.variantId,
              systemQty: balance.quantityOnHand,
              countedQty: balance.quantityOnHand,
              variance: new Prisma.Decimal(0),
            })),
          },
        },
      });
      await recordAudit(tx, session, {
        action: 'stock_count.start',
        entityType: 'StockCount',
        entityId: count.id,
        storeId: input.storeId,
        summary: `Started stock count ${reference} with ${balances.length} line(s)`,
      });
      return actionOk({ countId: count.id, reference, itemCount: balances.length }, `Count ${reference} started with ${balances.length} line(s).`);
    });
  });
}

const saveSchema = z.object({
  countId: z.string().min(1),
  items: z.array(z.object({ itemId: z.string().min(1), countedQty: z.union([z.string(), z.number()]) })),
});

export async function saveStockCountAction(raw: unknown): Promise<ActionResult> {
  return runAction(async () => {
    const session = await requirePermission('inventory.count');
    const input = saveSchema.parse(raw);

    const count = await prisma.stockCount.findUnique({ where: { id: input.countId }, include: { items: true } });
    if (!count) throw AppError.notFound('Stock count not found.');
    if (count.status !== 'DRAFT') throw AppError.invalidTransition('Only draft counts can be edited.');
    if (!session.canAccessAllStores && !session.accessibleStoreIds.includes(count.storeId)) {
      throw AppError.forbidden('You do not have access to that store.');
    }

    const itemMap = new Map(count.items.map((item) => [item.id, item]));
    const updates = input.items.map((line) => {
      const existing = itemMap.get(line.itemId);
      if (!existing) throw AppError.validation('A count line does not belong to this count.');
      const counted = roundQty(toDecimal(line.countedQty));
      if (counted.lessThan(0)) throw AppError.validation('Counted quantity cannot be negative.');
      return { itemId: line.itemId, countedQty: counted, variance: counted.minus(existing.systemQty) };
    });

    await prisma.$transaction(async (tx) => {
      for (const update of updates) {
        await tx.stockCountItem.update({
          where: { id: update.itemId },
          data: { countedQty: update.countedQty, variance: update.variance },
        });
      }
      await recordAudit(tx, session, {
        action: 'stock_count.save',
        entityType: 'StockCount',
        entityId: count.id,
        storeId: count.storeId,
        summary: `Saved ${updates.length} counted line(s) on ${count.reference}`,
        metadata: { variancedLines: updates.filter((u) => !u.variance.isZero()).length },
      });
    });

    revalidatePath(`/inventory/counts/${count.id}`);
    return actionOk(undefined, 'Count saved.');
  });
}

export async function postStockCountAction(countId: string, reason: string): Promise<ActionResult<{ adjustments: number }>> {
  return runAction(async () => {
    const session = await requirePermission('inventory.count');
    if (reason.trim().length < 5) throw AppError.validation('Give a reason for posting the count (at least 5 characters).');

    // Count tolerance is an owner-controlled setting: anything within it is treated as noise
    // and left alone, so a warehouse does not see a write-off for every half unit of dust.
    const tolerance = toDecimal(await getSetting<number>('stock.count_tolerance'));

    const result = await withDeadlockRetry(async () =>
      prisma.$transaction(
        async (tx) => {
          const count = await tx.stockCount.findUnique({ where: { id: countId }, include: { items: true } });
          if (!count) throw AppError.notFound('Stock count not found.');
          if (count.status !== 'DRAFT') throw AppError.invalidTransition('This count has already been posted.');

          const variances = count.items.filter((item) =>
            tolerance.greaterThan(0) ? item.variance.abs().greaterThan(tolerance) : !item.variance.isZero(),
          );
          const adjustmentReference = `${count.reference}-ADJ`;
          const adjustment = await tx.stockAdjustment.create({
            data: {
              reference: adjustmentReference,
              storeId: count.storeId,
              reason: 'DATA_CORRECTION',
              notes: `Posted from stock count ${count.reference}: ${reason}`,
              status: 'POSTED',
              performedById: session.user.id,
            },
          });

          let totalVarianceValue = new Prisma.Decimal(0);
          let posted = 0;

          for (const item of variances) {
            const direction = item.variance.greaterThan(0) ? 'IN' : 'OUT';
            const quantity = item.variance.abs();
            const adjustmentResult = await adjustStock(tx, {
              storeId: count.storeId,
              variantId: item.variantId,
              quantity,
              direction,
              bin: 'ON_HAND',
              reason: 'DATA_CORRECTION',
              adjustmentId: adjustment.id,
              performedById: session.user.id,
              notes: `Stock count ${count.reference}`,
              countLineId: item.id,
              allowNegative: direction === 'OUT',
            });
            // Signed contribution: shrinkage reduces value, found stock increases it.
            totalVarianceValue = totalVarianceValue.plus(
              direction === 'OUT' ? adjustmentResult.value.negated() : adjustmentResult.value,
            );
            posted += 1;
          }

          if (posted > 0) {
            await postStockAdjustment(tx, {
              adjustmentId: adjustment.id,
              reference: adjustmentReference,
              storeId: count.storeId,
              entryDate: new Date(),
              value: totalVarianceValue,
              direction: totalVarianceValue.greaterThanOrEqualTo(0) ? 'IN' : 'OUT',
              reason: 'STOCK_COUNT',
              postedById: session.user.id,
            });
          }

          await tx.stockCount.update({
            where: { id: count.id },
            data: { status: 'POSTED', postedAt: new Date() },
          });
          await recordAudit(tx, session, {
            action: 'stock_count.post',
            entityType: 'StockCount',
            entityId: count.id,
            storeId: count.storeId,
            summary: `Posted stock count ${count.reference}: ${posted} variance line(s), value ${roundMoney(totalVarianceValue).toFixed(2)}`,
            metadata: { reason, posted },
          });

          return { adjustments: posted, varianceValue: roundMoney(totalVarianceValue) };
        },
        { timeout: 30000 },
      ),
    );

    revalidatePath('/inventory');
    revalidatePath('/inventory/counts');
    revalidatePath(`/inventory/counts/${countId}`);
    return actionOk(
      { adjustments: result.adjustments },
      result.adjustments === 0
        ? 'Count posted with no variances — book stock already matched.'
        : `Count posted: ${result.adjustments} variance line(s) adjusted${result.varianceValue.lessThan(0) ? ` (shrinkage ${Math.abs(Number(result.varianceValue)).toFixed(2)})` : ''}.`,
    );
  });
}
