'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { requirePermission } from '@/lib/auth/context';
import { runAction, actionOk, type ActionResult } from '@/lib/http/action-result';
import {
  createPurchase,
  receivePurchase,
  createSupplierPayment,
  createExpense,
} from '@/modules/purchasing/purchasing-service';
import { prisma } from '@/lib/db/prisma';
import { AppError } from '@/lib/errors/app-error';
import { uniqueSupplierCode } from '@/modules/purchasing/supplier-service';

const quantity = z.union([z.string(), z.number()]).transform((value, ctx) => {
  const text = String(value).replace(/,/g, '').trim();
  if (!/^\d+(\.\d{1,3})?$/.test(text) || Number(text) <= 0) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'Enter a quantity greater than zero.' });
    return z.NEVER;
  }
  return text;
});

const amount = z.union([z.string(), z.number()]).transform((value, ctx) => {
  const text = String(value).replace(/,/g, '').trim();
  if (!/^\d+(\.\d{1,2})?$/.test(text)) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'Enter a valid amount.' });
    return z.NEVER;
  }
  return text;
});

const purchaseSchema = z.object({
  supplierId: z.string().min(1, 'Select a supplier'),
  storeId: z.string().min(1, 'Select a store'),
  supplierInvoiceNo: z.string().trim().max(80).optional().nullable(),
  orderDate: z.string().optional().nullable(),
  expectedDate: z.string().optional().nullable(),
  notes: z.string().trim().max(1000).optional().nullable(),
  items: z
    .array(z.object({ variantId: z.string().min(1), quantity, unitCost: amount }))
    .min(1, 'Add at least one product'),
  charges: z
    .array(z.object({ name: z.string().trim().min(1).max(120), amount, accountCode: z.string().optional() }))
    .optional()
    .default([]),
});

export async function createPurchaseAction(raw: unknown): Promise<ActionResult<{ purchaseId: string; reference: string }>> {
  return runAction(async () => {
    const session = await requirePermission('purchases.manage');
    const input = purchaseSchema.parse(raw);

    if (!session.canAccessAllStores && !session.accessibleStoreIds.includes(input.storeId)) {
      throw AppError.forbidden('You do not have access to that store.');
    }

    const result = await createPurchase(session, {
      supplierId: input.supplierId,
      storeId: input.storeId,
      supplierInvoiceNo: input.supplierInvoiceNo ?? undefined,
      orderDate: input.orderDate ?? undefined,
      expectedDate: input.expectedDate ?? undefined,
      notes: input.notes ?? undefined,
      items: input.items,
      charges: input.charges.length ? input.charges : undefined,
    });
    revalidatePath('/purchases');
    return actionOk({ purchaseId: result.purchaseId, reference: result.reference }, `Purchase ${result.reference} created.`);
  });
}

export async function receivePurchaseAction(raw: unknown): Promise<ActionResult<{ reference: string }>> {
  return runAction(async () => {
    const session = await requirePermission('purchases.receive');
    const input = z
      .object({
        purchaseId: z.string().min(1),
        receivedAt: z.string().optional().nullable(),
        notes: z.string().trim().max(500).optional().nullable(),
        items: z.array(z.object({ purchaseItemId: z.string().min(1), quantity: z.union([z.string(), z.number()]) })).min(1),
      })
      .parse(raw);

    const result = await receivePurchase(session, {
      purchaseId: input.purchaseId,
      receivedAt: input.receivedAt ?? undefined,
      notes: input.notes ?? undefined,
      items: input.items,
    });
    revalidatePath('/purchases');
    revalidatePath(`/purchases/${input.purchaseId}`);
    revalidatePath('/inventory');
    return actionOk({ reference: result.reference }, `Receipt ${result.reference} posted — stock updated.`);
  });
}

export async function createSupplierPaymentAction(raw: unknown): Promise<ActionResult<{ reference: string }>> {
  return runAction(async () => {
    const session = await requirePermission('supplier_payments.manage');
    const input = z
      .object({
        supplierId: z.string().min(1),
        purchaseId: z.string().optional().nullable(),
        amount,
        paymentMethod: z.enum(['CASH', 'BKASH', 'NAGAD', 'BANK_TRANSFER']).default('CASH'),
        paidAt: z.string().optional().nullable(),
        externalRef: z.string().trim().max(120).optional().nullable(),
        notes: z.string().trim().max(500).optional().nullable(),
      })
      .parse(raw);

    const result = await createSupplierPayment(session, {
      supplierId: input.supplierId,
      purchaseId: input.purchaseId ?? null,
      amount: input.amount,
      paymentMethod: input.paymentMethod,
      paidAt: input.paidAt ?? undefined,
      externalRef: input.externalRef ?? undefined,
      notes: input.notes ?? undefined,
    });
    revalidatePath('/suppliers');
    revalidatePath(`/suppliers/${input.supplierId}`);
    if (input.purchaseId) revalidatePath(`/purchases/${input.purchaseId}`);
    return actionOk({ reference: result.reference }, `Supplier payment ${result.reference} recorded.`);
  });
}

export async function createExpenseAction(raw: unknown): Promise<ActionResult<{ reference: string }>> {
  return runAction(async () => {
    const session = await requirePermission('expenses.manage');
    const input = z
      .object({
        categoryId: z.string().optional().nullable(),
        storeId: z.string().optional().nullable(),
        supplierId: z.string().optional().nullable(),
        amount,
        expenseDate: z.string().optional().nullable(),
        paymentMethod: z.enum(['CASH', 'BKASH', 'NAGAD', 'BANK_TRANSFER']).default('CASH'),
        description: z.string().trim().min(3, 'Describe the expense').max(400),
      })
      .parse(raw);

    const result = await createExpense(session, {
      categoryId: input.categoryId ?? null,
      storeId: input.storeId ?? null,
      supplierId: input.supplierId ?? null,
      amount: input.amount,
      expenseDate: input.expenseDate ?? undefined,
      paymentMethod: input.paymentMethod,
      description: input.description,
    });
    revalidatePath('/expenses');
    return actionOk({ reference: result.reference }, `Expense ${result.reference} recorded.`);
  });
}

const supplierSchema = z.object({
  id: z.string().optional().nullable(),
  name: z.string().trim().min(2, 'Enter the supplier name').max(160),
  contactPerson: z.string().trim().max(120).optional().nullable(),
  phone: z.string().trim().max(40).optional().nullable(),
  email: z.string().trim().email('Enter a valid email').max(191).optional().or(z.literal('')).nullable(),
  addressLine: z.string().trim().max(255).optional().nullable(),
  city: z.string().trim().max(80).optional().nullable(),
  paymentTermsDays: z.coerce.number().int().min(0).max(365).optional().default(0),
  openingBalance: z.string().trim().optional().nullable(),
  notes: z.string().trim().max(2000).optional().nullable(),
  isActive: z.boolean().optional().default(true),
});

export async function saveSupplierAction(raw: unknown): Promise<ActionResult<{ supplierId: string }>> {
  return runAction(async () => {
    const session = await requirePermission('suppliers.manage');
    const input = supplierSchema.parse(raw);
    const data = {
      name: input.name,
      contactPerson: input.contactPerson || null,
      phone: input.phone || null,
      email: input.email || null,
      addressLine: input.addressLine || null,
      city: input.city || null,
      paymentTermsDays: input.paymentTermsDays ?? 0,
      openingBalance: (input.openingBalance || '0').replace(/,/g, ''),
      notes: input.notes || null,
      isActive: input.isActive ?? true,
    };

    const supplier = input.id
      ? await prisma.supplier.update({ where: { id: input.id }, data })
      : await prisma.supplier.create({ data: { ...data, code: await uniqueSupplierCode(input.name) } });

    revalidatePath('/suppliers');
    return actionOk({ supplierId: supplier.id }, input.id ? 'Supplier updated.' : 'Supplier created.');
  });
}
