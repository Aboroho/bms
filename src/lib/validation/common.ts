import { z } from 'zod';

/** Shared Zod primitives. Every write path validates with these — the browser is never trusted. */

export const cuid = z.string().min(1).max(40);
export const optionalCuid = z.string().min(1).max(40).optional().nullable();

export const positiveDecimal = z
  .union([z.string(), z.number()])
  .transform((v) => String(v).trim())
  .refine((v) => /^\d+(\.\d{1,4})?$/.test(v), { message: 'Enter a positive number' })
  .transform((v) => v);

export const money = z
  .union([z.string(), z.number()])
  .transform((v) => String(v).trim())
  .refine((v) => /^\d+(\.\d{1,2})?$/.test(v), { message: 'Enter an amount with up to 2 decimals' });

export const signedMoney = z
  .union([z.string(), z.number()])
  .transform((v) => String(v).trim())
  .refine((v) => /^-?\d+(\.\d{1,2})?$/.test(v), { message: 'Enter an amount with up to 2 decimals' });

export const quantity = z
  .union([z.string(), z.number()])
  .transform((v) => String(v).trim())
  .refine((v) => /^\d+(\.\d{1,3})?$/.test(v) && Number(v) > 0, { message: 'Enter a quantity greater than zero' });

export const nonNegativeInt = z.coerce.number().int().min(0);

export const dateInput = z
  .union([z.string(), z.date()])
  .transform((v) => (v instanceof Date ? v : new Date(v)))
  .refine((d) => !Number.isNaN(d.getTime()), { message: 'Invalid date' });

export const optionalDateInput = z
  .union([z.string(), z.date(), z.null()])
  .optional()
  .transform((v) => (v === null || v === undefined || v === '' ? null : v instanceof Date ? v : new Date(v)))
  .refine((d) => d === null || !Number.isNaN(d.getTime()), { message: 'Invalid date' });

export const trimmedString = (min: number, max: number) =>
  z.string().trim().min(min, { message: `Must be at least ${min} characters` }).max(max);

export const optionalTrimmed = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .optional()
    .transform((v) => (v === '' ? undefined : v));

export const email = z.string().trim().toLowerCase().email({ message: 'Enter a valid email address' }).max(191);

export const bdPhone = z
  .string()
  .trim()
  .transform((v) => v.replace(/[\s()-]/g, '').replace(/^\+?88/, ''))
  .refine((v) => /^01[3-9]\d{8}$/.test(v), { message: 'Enter a valid Bangladeshi mobile number (01XXXXXXXXX)' });

export const booleanFlag = z
  .union([z.boolean(), z.string(), z.number()])
  .transform((v) => v === true || v === 'true' || v === 1 || v === '1');

export const sortDirection = z.enum(['asc', 'desc']).optional().default('desc');

export function paginationSchema(defaults: { pageSize?: number; maxPageSize?: number } = {}) {
  const maxPageSize = defaults.maxPageSize ?? 200;
  return z.object({
    page: z.coerce.number().int().min(1).optional().default(1),
    pageSize: z.coerce.number().int().min(1).max(maxPageSize).optional().default(defaults.pageSize ?? 20),
    q: z.string().trim().max(200).optional(),
    sort: z.string().max(60).optional(),
    dir: sortDirection,
  });
}
