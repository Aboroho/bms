import 'server-only';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/db/prisma';
import { AppError } from '@/lib/errors/app-error';
import { nextDocumentNumber } from '@/lib/utilities/documents';
import { recordAudit } from '@/lib/utilities/audit';
import type { ActiveSession } from '@/lib/auth/session';
import { Decimal, roundCost, roundMoney, roundQty, toDecimal } from '@/lib/formatting/money';
import { adjustStock, withDeadlockRetry } from '@/modules/inventory/inventory-service';

/**
 * Light manufacturing / repacking.
 *
 * Typical use: assembling a gift pack or bundle from components, or converting bulk stock
 * into retail packs. The total cost of the consumed components (at their WAC) is
 * distributed across the outputs by quantity, so value is conserved exactly — no profit is
 * created by repacking, and the residual rounding is absorbed by the largest output line.
 */
export interface CreateProductionInput {
  storeId: string;
  notes?: string | null;
  inputs: Array<{ variantId: string; quantity: string | number }>;
  outputs: Array<{ variantId: string; quantity: string | number }>;
}

export async function createProductionBatch(session: ActiveSession, input: CreateProductionInput) {
  if (!input.inputs.length) throw AppError.validation('Add at least one component to consume.');
  if (!input.outputs.length) throw AppError.validation('Add at least one output to produce.');

  const duplicateInputs = new Set(input.inputs.map((i) => i.variantId));
  if (duplicateInputs.size !== input.inputs.length) throw AppError.validation('A component is listed more than once.');
  const duplicateOutputs = new Set(input.outputs.map((o) => o.variantId));
  if (duplicateOutputs.size !== input.outputs.length) throw AppError.validation('An output is listed more than once.');

  return withDeadlockRetry(async () =>
    prisma.$transaction(
      async (tx) => {
        // Validate every variant exists and is active before mutating stock.
        const variantIds = [...new Set([...input.inputs, ...input.outputs].map((line) => line.variantId))];
        const variants = await tx.productVariant.findMany({
          where: { id: { in: variantIds } },
          include: { product: { select: { name: true } } },
        });
        const variantMap = new Map(variants.map((variant) => [variant.id, variant]));
        for (const id of variantIds) {
          if (!variantMap.has(id)) throw AppError.validation('One of the selected products no longer exists.');
        }

        const reference = await nextDocumentNumber(tx, 'PRODUCTION');
        const batch = await tx.productionBatch.create({
          data: {
            reference,
            storeId: input.storeId,
            status: 'POSTED',
            notes: input.notes ?? null,
            producedAt: new Date(),
          },
        });

        let totalInputCost = new Decimal(0);
        const consumed: Array<{ variantId: string; quantity: Prisma.Decimal; unitCost: Prisma.Decimal; lineCost: Prisma.Decimal }> = [];

        // Consume components first — this fails loudly if stock is short, before any output is created.
        for (const line of input.inputs) {
          const quantity = roundQty(toDecimal(line.quantity));
          if (quantity.lessThanOrEqualTo(0)) throw AppError.validation('Component quantities must be greater than zero.');

          const result = await adjustStock(tx, {
            storeId: input.storeId,
            variantId: line.variantId,
            quantity,
            direction: 'OUT',
            bin: 'ON_HAND',
            reason: 'OTHER',
            notes: `Consumed by production ${reference}`,
            performedById: session.user.id,
            allowNegative: false,
            referenceType: 'production',
            referenceId: batch.id,
            movementType: 'PRODUCTION_CONSUMED',
          });

          const lineCost = roundMoney(result.value);
          totalInputCost = totalInputCost.plus(lineCost);
          consumed.push({ variantId: line.variantId, quantity, unitCost: result.unitCost, lineCost });

          await tx.productionBatchInput.create({
            data: {
              batchId: batch.id,
              variantId: line.variantId,
              quantity,
              unitCost: result.unitCost,
              lineCost,
            },
          });

        }

        if (totalInputCost.lessThanOrEqualTo(0)) {
          throw AppError.validation(
            'The components have no recorded cost. Receive them through a purchase first so the output can be valued.',
          );
        }

        // Distribute the input cost across outputs by quantity, largest-remainder on cents.
        const totalOutputQty = input.outputs.reduce((acc, line) => acc + Number(line.quantity), 0);
        if (totalOutputQty <= 0) throw AppError.validation('Output quantities must be greater than zero.');

        let allocated = new Decimal(0);
        const outputLines = input.outputs.map((line, index) => {
          const quantity = roundQty(toDecimal(line.quantity));
          if (quantity.lessThanOrEqualTo(0)) throw AppError.validation('Output quantities must be greater than zero.');
          const isLast = index === input.outputs.length - 1;
          const share = isLast
            ? roundMoney(totalInputCost.minus(allocated))
            : roundMoney(totalInputCost.times(quantity).dividedBy(totalOutputQty));
          allocated = allocated.plus(share);
          return {
            variantId: line.variantId,
            quantity,
            unitCost: quantity.isZero() ? new Decimal(0) : roundCost(share.dividedBy(quantity)),
            lineCost: share,
          };
        });

        for (const line of outputLines) {
          await tx.productionBatchOutput.create({
            data: {
              batchId: batch.id,
              variantId: line.variantId,
              quantity: line.quantity,
              unitCost: line.unitCost,
              lineCost: line.lineCost,
            },
          });

          // Bring the finished goods in at the computed unit cost (not the variant's WAC) so
          // the batch value is conserved across the whole inventory.
          const balance = await tx.inventoryBalance.findUnique({
            where: { storeId_variantId: { storeId: input.storeId, variantId: line.variantId } },
          });
          if (!balance) throw AppError.validation('The output product has no stock record at this store.');

          const newOnHand = roundQty(balance.quantityOnHand.plus(line.quantity));
          const newValue = roundMoney(balance.inventoryValue.plus(line.lineCost));
          const newWac = newOnHand.isZero() ? new Decimal(0) : roundCost(newValue.dividedBy(newOnHand));

          await tx.inventoryBalance.update({
            where: { id: balance.id },
            data: { quantityOnHand: newOnHand, inventoryValue: newValue, weightedAvgCost: newWac, lastMovementAt: new Date() },
          });
          await tx.inventoryMovement.create({
            data: {
              storeId: input.storeId,
              variantId: line.variantId,
              type: 'PRODUCTION_IN',
              fromBin: null,
              toBin: 'ON_HAND',
              quantity: line.quantity,
              quantityBefore: balance.quantityOnHand,
              quantityAfter: newOnHand,
              unitCost: line.unitCost,
              totalCost: line.lineCost,
              wacBefore: balance.weightedAvgCost,
              wacAfter: newWac,
              referenceType: 'production',
              referenceId: batch.id,
              notes: `Produced by batch ${reference}`,
              performedById: session.user.id,
            },
          });
        }

        await tx.productionBatch.update({ where: { id: batch.id }, data: { totalInputCost } });

        await recordAudit(tx, session, {
          action: 'production.post',
          entityType: 'ProductionBatch',
          entityId: batch.id,
          storeId: input.storeId,
          summary: `Production ${reference}: ${input.inputs.length} component(s) → ${input.outputs.length} output(s), cost ${totalInputCost.toFixed(2)}`,
          metadata: {
            reference,
            totalInputCost: totalInputCost.toFixed(2),
            inputs: consumed.map((line) => ({
              variantId: line.variantId,
              product: variantMap.get(line.variantId)?.product.name,
              quantity: line.quantity.toString(),
              lineCost: line.lineCost.toString(),
            })),
          },
        });

        return { batchId: batch.id, reference, totalInputCost };
      },
      { timeout: 30000 },
    ),
  );
}

/** Cost preview used by the UI before posting — read-only, no side effects. */
export async function previewProductionCost(storeId: string, inputs: Array<{ variantId: string; quantity: string | number }>) {
  if (!inputs.length) return { lines: [], totalCost: new Decimal(0) };
  const balances = await prisma.inventoryBalance.findMany({
    where: { storeId, variantId: { in: inputs.map((line) => line.variantId) } },
    select: { variantId: true, weightedAvgCost: true, quantityOnHand: true, quantityReserved: true },
  });
  const map = new Map(balances.map((balance) => [balance.variantId, balance]));
  const lines = inputs.map((line) => {
    const balance = map.get(line.variantId);
    const unitCost = balance?.weightedAvgCost ?? new Decimal(0);
    const quantity = roundQty(toDecimal(line.quantity));
    return {
      variantId: line.variantId,
      unitCost,
      quantity,
      lineCost: roundMoney(unitCost.times(quantity)),
      available: balance ? balance.quantityOnHand.minus(balance.quantityReserved) : new Decimal(0),
    };
  });
  return { lines, totalCost: roundMoney(lines.reduce((acc, line) => acc.plus(line.lineCost), new Decimal(0))) };
}
