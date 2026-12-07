'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { requirePermission } from '@/lib/auth/context';
import { runAction, actionOk, type ActionResult } from '@/lib/http/action-result';
import { AppError } from '@/lib/errors/app-error';
import {
  createEmployee,
  createPayrollRun,
  payPayroll,
  setEmployeeActive,
} from '@/modules/payroll/payroll-service';

/**
 * Payroll actions. Every one requires `payroll.manage`; permission is re-checked on the server
 * because hiding a button has never stopped anyone with a browser console.
 */

const EMPLOYMENT_TYPES = ['FULL_TIME', 'PART_TIME', 'CONTRACT', 'DAILY'] as const;

function toDate(value: string, label: string): Date {
  const parsed = new Date(`${value}T00:00:00`);
  if (Number.isNaN(parsed.getTime())) throw AppError.validation(`Enter a valid ${label}.`);
  return parsed;
}

export async function saveEmployeeAction(raw: unknown): Promise<ActionResult<{ employeeId: string; code: string }>> {
  return runAction(async () => {
    const session = await requirePermission('payroll.manage');
    const input = z
      .object({
        fullName: z.string().trim().min(2, 'Enter the full name').max(160),
        phone: z.string().trim().max(40).optional().nullable(),
        email: z.string().trim().email('Enter a valid email').max(191).optional().nullable().or(z.literal('')),
        designation: z.string().trim().max(120).optional().nullable(),
        employmentType: z.enum(EMPLOYMENT_TYPES).default('FULL_TIME'),
        monthlySalary: z.string().trim().optional().nullable(),
        joinedAt: z.string().optional().nullable(),
        storeId: z.string().optional().nullable(),
        notes: z.string().trim().max(2000).optional().nullable(),
      })
      .parse(raw);

    const result = await createEmployee(session, {
      fullName: input.fullName,
      phone: input.phone || null,
      email: input.email || null,
      designation: input.designation || null,
      employmentType: input.employmentType,
      monthlySalary: input.monthlySalary || null,
      joinedAt: input.joinedAt ? toDate(input.joinedAt, 'joining date') : null,
      storeId: input.storeId || null,
      notes: input.notes || null,
    });

    revalidatePath('/payroll');
    return actionOk({ employeeId: result.id, code: result.code }, `${result.code} added.`);
  });
}

export async function setEmployeeActiveAction(
  employeeId: string,
  isActive: boolean,
  reason?: string,
): Promise<ActionResult> {
  return runAction(async () => {
    const session = await requirePermission('payroll.manage');
    await setEmployeeActive(session, employeeId, isActive, reason);
    revalidatePath('/payroll');
    return actionOk(undefined, isActive ? 'Employee reactivated.' : 'Employee marked as left.');
  });
}

export async function createPayrollRunAction(
  raw: unknown,
): Promise<ActionResult<{ payrollId: string; journalNumber: string | null }>> {
  return runAction(async () => {
    const session = await requirePermission('payroll.manage');
    const input = z
      .object({
        employeeId: z.string().min(1, 'Choose an employee'),
        periodStart: z.string().min(1, 'Choose the period start'),
        periodEnd: z.string().min(1, 'Choose the period end'),
        grossAmount: z.string().trim().min(1, 'Enter the gross amount'),
        deduction: z.string().trim().optional().nullable(),
        notes: z.string().trim().max(2000).optional().nullable(),
        storeId: z.string().optional().nullable(),
      })
      .parse(raw);

    const result = await createPayrollRun(session, {
      employeeId: input.employeeId,
      periodStart: toDate(input.periodStart, 'period start'),
      periodEnd: toDate(input.periodEnd, 'period end'),
      grossAmount: input.grossAmount,
      deduction: input.deduction || 0,
      notes: input.notes || null,
      storeId: input.storeId || null,
    });

    revalidatePath('/payroll');
    revalidatePath('/accounting');
    return actionOk(
      { payrollId: result.id, journalNumber: result.journalNumber },
      `Payroll accrued — net ${result.net.toFixed(2)}${result.journalNumber ? `, journal ${result.journalNumber}` : ''}.`,
    );
  });
}

export async function payPayrollAction(
  payrollId: string,
  paidOn: string,
  paymentMethod: string,
): Promise<ActionResult> {
  return runAction(async () => {
    const session = await requirePermission('payroll.manage');
    const result = await payPayroll(session, {
      payrollId,
      paidAt: toDate(paidOn, 'payment date'),
      paymentMethod,
    });
    revalidatePath('/payroll');
    revalidatePath('/accounting');
    return actionOk(undefined, `Salary paid${result.journalNumber ? ` — journal ${result.journalNumber}` : ''}.`);
  });
}
