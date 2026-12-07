import 'server-only';

import { prisma, type TxClient } from '@/lib/db/prisma';
import { roundMoney, toDecimal } from '@/lib/formatting/money';
import { AppError } from '@/lib/errors/app-error';
import { recordAudit } from '@/lib/utilities/audit';
import { nextDocumentNumber } from '@/lib/utilities/documents';
import { postPayroll } from '@/modules/accounting/postings';
import type { ActiveSession } from '@/lib/auth/session';

/**
 * Payroll.
 *
 * Three rules keep salaries out of trouble:
 *
 *  1. **A period is a fact, not a form field.** Payroll is keyed on (employee, periodStart,
 *     periodEnd). Running the same month twice is refused by a unique index, not by a screen
 *     guard that a second tab can bypass.
 *  2. **Accrue, then pay — two postings, not one.** Accrual debits 5230 Salaries and credits
 *     2100 Payroll Payable; payment debits 2100 and credits cash. Collapsing them would hide
 *     unpaid wages — the exact liability an owner needs to see — from the balance sheet.
 *  3. **Net is computed here, never trusted from the client.** gross − deduction is re-derived and
 *     a mismatch is rejected rather than posted.
 */

export type EmploymentType = 'FULL_TIME' | 'PART_TIME' | 'CONTRACT' | 'DAILY';

export interface EmployeeInput {
  fullName: string;
  phone?: string | null;
  email?: string | null;
  designation?: string | null;
  employmentType?: EmploymentType;
  monthlySalary?: string | number | null;
  joinedAt?: Date | null;
  storeId?: string | null;
  notes?: string | null;
}

export interface PayrollRunInput {
  employeeId: string;
  periodStart: Date;
  periodEnd: Date;
  grossAmount: string | number;
  deduction?: string | number;
  notes?: string | null;
  storeId?: string | null;
}

export interface PayInput {
  payrollId: string;
  paidAt: Date;
  paymentMethod: string;
}

export async function createEmployee(session: ActiveSession, input: EmployeeInput) {
  const fullName = input.fullName?.trim();
  if (!fullName || fullName.length < 2) throw AppError.validation('Enter the employee’s full name.');

  const phone = input.phone?.replace(/[\s-]/g, '') || null;
  if (phone && !/^01[3-9]\d{8}$/.test(phone)) {
    throw AppError.validation('Enter a valid Bangladeshi mobile number (01XXXXXXXXX), or leave it blank.');
  }

  return prisma.$transaction(async (tx) => {
    const code = await nextDocumentNumber(tx, 'EMPLOYEE');
    const employee = await tx.employee.create({
      data: {
        code,
        fullName,
        phone,
        email: input.email?.trim() || null,
        designation: input.designation?.trim() || null,
        employmentType: input.employmentType ?? 'FULL_TIME',
        monthlySalary:
          input.monthlySalary === null || input.monthlySalary === undefined || input.monthlySalary === ''
            ? null
            : roundMoney(toDecimal(input.monthlySalary)),
        joinedAt: input.joinedAt ?? null,
        storeId: input.storeId || null,
        notes: input.notes?.trim() || null,
      },
    });
    await recordAudit(tx, session, {
      action: 'payroll.employee_create',
      entityType: 'Employee',
      entityId: employee.id,
      storeId: employee.storeId,
      summary: `Added employee ${employee.code} — ${employee.fullName}`,
    });
    return { id: employee.id, code: employee.code };
  });
}

export async function setEmployeeActive(session: ActiveSession, employeeId: string, isActive: boolean, reason?: string) {
  return prisma.$transaction(async (tx) => {
    const employee = await tx.employee.findUnique({ where: { id: employeeId } });
    if (!employee) throw AppError.notFound('Employee not found.');

    if (!isActive && employee.isActive) {
      const unpaid = await tx.employeePayroll.count({ where: { employeeId, paidAt: null } });
      if (unpaid > 0) {
        throw AppError.conflict(
          `${employee.fullName} has ${unpaid} unpaid payroll record(s). Settle them before marking the employee inactive — otherwise 2100 Payroll Payable will reference someone who is no longer on staff.`,
        );
      }
      if (reason === undefined || reason.trim().length < 5) {
        throw AppError.validation('Say why the employee is leaving (at least 5 characters) — it is kept on their record.');
      }
    }

    await tx.employee.update({
      where: { id: employeeId },
      data: { isActive, leftAt: isActive ? null : new Date() },
    });
    await recordAudit(tx, session, {
      action: isActive ? 'payroll.employee_reactivate' : 'payroll.employee_deactivate',
      entityType: 'Employee',
      entityId: employeeId,
      storeId: employee.storeId,
      summary: `${isActive ? 'Reactivated' : 'Deactivated'} employee ${employee.code} — ${employee.fullName}`,
      metadata: reason ? { reason } : null,
    });
    return { ok: true };
  });
}

/**
 * Record one employee's pay for one period and post the accrual.
 * Deliberately does not pay it — see `payPayroll`.
 */
export async function createPayrollRun(session: ActiveSession, input: PayrollRunInput) {
  const gross = roundMoney(toDecimal(input.grossAmount));
  const deduction = roundMoney(toDecimal(input.deduction ?? 0));
  if (gross.lessThanOrEqualTo(0)) throw AppError.validation('Gross amount must be greater than zero.');
  if (deduction.isNegative()) throw AppError.validation('Deduction cannot be negative.');
  if (deduction.greaterThan(gross)) throw AppError.validation('Deduction cannot exceed the gross amount.');

  const periodStart = startOfDay(input.periodStart);
  const periodEnd = startOfDay(input.periodEnd);
  if (Number.isNaN(periodStart.getTime()) || Number.isNaN(periodEnd.getTime())) {
    throw AppError.validation('Enter valid period dates.');
  }
  if (periodEnd < periodStart) throw AppError.validation('The period end cannot be before the period start.');

  const net = roundMoney(gross.minus(deduction));
  if (net.lessThanOrEqualTo(0)) throw AppError.validation('Net pay must be greater than zero.');

  return prisma.$transaction(async (tx: TxClient) => {
    const employee = await tx.employee.findUnique({ where: { id: input.employeeId } });
    if (!employee) throw AppError.notFound('Employee not found.');
    if (!employee.isActive) {
      throw AppError.conflict(`${employee.fullName} is inactive — reactivate them before running payroll.`);
    }

    const existing = await tx.employeePayroll.findUnique({
      where: { employeeId_periodStart_periodEnd: { employeeId: employee.id, periodStart, periodEnd } },
      select: { id: true },
    });
    if (existing) {
      throw AppError.conflict(
        `Payroll for ${employee.fullName} covering this period already exists. Correct an underpayment with an extra run in the next period, not a second run of the same one.`,
      );
    }

    const payroll = await tx.employeePayroll.create({
      data: {
        employeeId: employee.id,
        storeId: input.storeId || employee.storeId || null,
        periodStart,
        periodEnd,
        grossAmount: gross,
        deduction,
        netAmount: net,
        notes: input.notes?.trim() || null,
      },
    });

    // Accrual: expense now, liability until paid.
    const journal = await postPayroll(tx, {
      payrollId: payroll.id,
      storeId: payroll.storeId,
      entryDate: periodEnd,
      amount: net,
      paid: false,
      postedById: session.user.id,
    });

    await recordAudit(tx, session, {
      action: 'payroll.accrue',
      entityType: 'EmployeePayroll',
      entityId: payroll.id,
      storeId: payroll.storeId,
      summary: `Accrued payroll for ${employee.fullName}: gross ${gross.toFixed(2)}, deduction ${deduction.toFixed(
        2,
      )}, net ${net.toFixed(2)}`,
      metadata: { journal: journal?.entryNumber ?? null },
    });

    return { id: payroll.id, net, journalNumber: journal?.entryNumber ?? null };
  });
}

/** Pay an accrued payroll: clears the liability and records the cash movement. */
export async function payPayroll(session: ActiveSession, input: PayInput) {
  return prisma.$transaction(async (tx: TxClient) => {
    const payroll = await tx.employeePayroll.findUnique({ where: { id: input.payrollId }, include: { employee: true } });
    if (!payroll) throw AppError.notFound('Payroll record not found.');
    if (payroll.paidAt) throw AppError.conflict('This payroll has already been paid.');
    if (!input.paymentMethod || input.paymentMethod.trim().length < 2) throw AppError.validation('Choose how it was paid.');
    if (Number.isNaN(input.paidAt.getTime())) throw AppError.validation('Enter a valid payment date.');

    await tx.employeePayroll.update({
      where: { id: payroll.id },
      data: { paidAt: input.paidAt, paymentMethod: input.paymentMethod.trim() },
    });

    // The accrual journal already exists. The settlement is a second posting against 2100, keyed
    // on `${payrollId}:PAY` so a retried request cannot pay the same salary twice.
    const journal = await postPayroll(tx, {
      payrollId: `${payroll.id}:PAY`,
      storeId: payroll.storeId,
      entryDate: input.paidAt,
      amount: payroll.netAmount,
      paid: true,
      postedById: session.user.id,
    });

    await recordAudit(tx, session, {
      action: 'payroll.pay',
      entityType: 'EmployeePayroll',
      entityId: payroll.id,
      storeId: payroll.storeId,
      summary: `Paid ${payroll.netAmount.toFixed(2)} to ${payroll.employee.fullName} via ${input.paymentMethod.trim()}`,
      metadata: { journal: journal?.entryNumber ?? null },
    });

    return { ok: true, journalNumber: journal?.entryNumber ?? null };
  });
}

/** Totals for the screen: what is still owed, and what was paid in a range. */
export async function payrollSummary(range: { from: Date; to: Date; storeId?: string | null }) {
  const scope = range.storeId ? { storeId: range.storeId } : {};
  const [unpaid, paidInRange, employeesActive] = await Promise.all([
    prisma.employeePayroll.aggregate({ where: { ...scope, paidAt: null }, _sum: { netAmount: true }, _count: true }),
    prisma.employeePayroll.aggregate({
      where: { ...scope, paidAt: { gte: range.from, lte: range.to } },
      _sum: { netAmount: true },
      _count: true,
    }),
    prisma.employee.count({ where: { isActive: true } }),
  ]);
  return {
    unpaidTotal: roundMoney(toDecimal(unpaid._sum.netAmount ?? 0)),
    unpaidCount: unpaid._count,
    paidTotal: roundMoney(toDecimal(paidInRange._sum.netAmount ?? 0)),
    paidCount: paidInRange._count,
    employeesActive,
  };
}

function startOfDay(date: Date): Date {
  const copy = new Date(date);
  copy.setHours(0, 0, 0, 0);
  return copy;
}
