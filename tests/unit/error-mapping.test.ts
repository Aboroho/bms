/**
 * Error mapping.
 *
 * Two rules matter here:
 *  1. A database that is down must be reported as such (503, "nothing was saved"), not disguised
 *     as an unknown crash — an operator cannot act on "an unexpected error occurred".
 *  2. A user-facing business error keeps its own message and status; internal details never leak.
 */
import { describe, expect, it } from 'vitest';
import { Prisma } from '@prisma/client';
import { AppError } from '@/lib/errors/app-error';
import { toActionFailure } from '@/lib/http/action-result';

describe('toActionFailure', () => {
  it('passes a business message through unchanged', () => {
    const result = toActionFailure(AppError.validation('Return quantity must be greater than zero.'));
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.message).toBe('Return quantity must be greater than zero.');
  });

  it('maps a unique-constraint violation to a human sentence', () => {
    const error = new Prisma.PrismaClientKnownRequestError('Unique constraint failed', {
      code: 'P2002',
      clientVersion: 'test',
      meta: { target: ['code'] },
    });
    const result = toActionFailure(error);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.message).toMatch(/already exists/i);
      // The raw database message must not reach the user.
      expect(result.message).not.toContain('Unique constraint failed');
    }
  });

  it('reports a database that cannot start as "nothing was saved", not as a mystery', () => {
    const error = new Prisma.PrismaClientInitializationError('Unable to require libquery_engine', 'test');
    const result = toActionFailure(error);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.message).toMatch(/database is not reachable/i);
      expect(result.message).toMatch(/nothing was saved/i);
    }
  });

  it('treats a "can\'t reach database server" message as unavailable too', () => {
    const result = toActionFailure(new Error("Can't reach database server at `db:3306`"));
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.message).toMatch(/not reachable/i);
  });

  it('does not echo an unknown error message (it could contain PII or SQL)', () => {
    const result = toActionFailure(new Error('password hash for user 42 was MYSECRET'));
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.message).not.toContain('MYSECRET');
      expect(result.message).toMatch(/try again/i);
    }
  });

  it('exposes field errors from a validation issue list', () => {
    const error = AppError.validation('Bad input', { sku: ['SKU is required'] });
    const result = toActionFailure(error);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.fieldErrors).toEqual({ sku: ['SKU is required'] });
  });

  it('keeps period-lock and conflict messages intact — they are instructions to the user', () => {
    const result = toActionFailure(new AppError('PERIOD_LOCKED', 'The accounting period "December 2026" is closed.'));
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.message).toContain('December 2026');
  });
});
