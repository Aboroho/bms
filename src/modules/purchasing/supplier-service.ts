import 'server-only';
import { prisma } from '@/lib/db/prisma';
import { AppError } from '@/lib/errors/app-error';
import { recordAudit } from '@/lib/utilities/audit';
import type { ActiveSession } from '@/lib/auth/session';

/**
 * Suppliers.
 *
 * Codes are derived from the name (SUP-<initials><sequence>) so operators never have to
 * invent one, while remaining stable and human-recognisable in reports.
 */
export async function uniqueSupplierCode(name: string): Promise<string> {
  const initials = name
    .replace(/[^A-Za-z0-9 ]/g, '')
    .split(/\s+/)
    .filter(Boolean)
    .map((word) => word[0].toUpperCase())
    .join('')
    .slice(0, 4) || 'SUP';

  for (let suffix = 0; suffix < 500; suffix++) {
    const candidate = `SUP-${initials}${suffix === 0 ? '' : suffix.toString().padStart(2, '0')}`;
    const exists = await prisma.supplier.count({ where: { code: candidate } });
    if (exists === 0) return candidate;
  }
  return `SUP-${Date.now().toString(36).toUpperCase()}`;
}

/** Supplier ledger summary: purchases, payments, and what is still owed. */
export async function supplierLedger(supplierId: string) {
  const supplier = await prisma.supplier.findUnique({ where: { id: supplierId } });
  if (!supplier) throw AppError.notFound('Supplier not found.');

  const [purchases, payments] = await Promise.all([
    prisma.purchase.findMany({
      where: { supplierId, status: { not: 'CANCELLED' } },
      orderBy: { orderDate: 'desc' },
      include: { store: { select: { code: true } } },
      take: 100,
    }),
    prisma.supplierPayment.findMany({
      where: { supplierId },
      orderBy: { paidAt: 'desc' },
      take: 100,
      include: { purchase: { select: { reference: true } } },
    }),
  ]);

  const purchased = purchases.reduce((acc, purchase) => acc + Number(purchase.grandTotal), 0);
  const paid = payments.reduce((acc, payment) => acc + Number(payment.amount), 0);
  const opening = Number(supplier.openingBalance);

  return {
    supplier,
    purchases,
    payments,
    totals: {
      purchased,
      paid,
      opening,
      // Positive = we owe the supplier.
      outstanding: opening + purchased - paid,
    },
  };
}

export async function setSupplierActive(session: ActiveSession, supplierId: string, isActive: boolean) {
  return prisma.$transaction(async (tx) => {
    const supplier = await tx.supplier.update({ where: { id: supplierId }, data: { isActive } });
    await recordAudit(tx, session, {
      action: isActive ? 'supplier.activate' : 'supplier.deactivate',
      entityType: 'Supplier',
      entityId: supplierId,
      summary: `${isActive ? 'Activated' : 'Deactivated'} supplier ${supplier.name}`,
    });
    return supplier;
  });
}
