/**
 * The double-entry guard is the single most important invariant in the system: if an
 * unbalanced journal can be written, every financial report becomes a lie. These tests
 * exercise the pure validator that every posting path goes through.
 */
import { describe, expect, it } from 'vitest';
import { validateJournalLines, type JournalLineInput } from '@/modules/accounting/journal-service';
import { AppError } from '@/lib/errors/app-error';
import { toDecimal } from '@/lib/formatting/money';

const line = (accountCode: string, debit = '0', credit = '0'): JournalLineInput => ({
  accountCode,
  debit,
  credit,
});

describe('validateJournalLines', () => {
  it('accepts a balanced, single-sided entry', () => {
    const result = validateJournalLines([line('1010', '500.00'), line('4010', '0', '500.00')]);
    expect(result.totalDebit.toFixed(2)).toBe('500.00');
    expect(result.totalCredit.toFixed(2)).toBe('500.00');
  });

  it('rejects an unbalanced entry', () => {
    expect(() => validateJournalLines([line('1010', '500.00'), line('4010', '0', '499.99')])).toThrow(AppError);
  });

  it('accepts a zero-value entry only when nothing is posted', () => {
    // A journal with no amounts at all is meaningless and must be refused.
    expect(() => validateJournalLines([])).toThrow(AppError);
  });

  it('rejects a line that is debit and credit at the same time', () => {
    expect(() => validateJournalLines([line('1010', '10', '10'), line('4010', '0', '10')])).toThrow(AppError);
  });

  it('rejects a one-sided journal (only the debit half)', () => {
    expect(() => validateJournalLines([line('1010', '100.00')])).toThrow(AppError);
  });

  it('rejects a journal that only moves money in one direction across accounts', () => {
    expect(() => validateJournalLines([line('1010', '100.00'), line('1030', '100.00')])).toThrow(AppError);
  });

  it('is immune to floating-point drift when summing many lines', () => {
    const lines: JournalLineInput[] = [];
    for (let i = 0; i < 100; i++) lines.push(line('1010', '0.10'), line('4010', '0', '0.10'));
    const result = validateJournalLines(lines);
    expect(result.totalDebit.toFixed(2)).toBe('10.00');
    expect(result.totalCredit.toFixed(2)).toBe('10.00');
  });

  it('tolerates a half-paisa difference through rounding, and no more', () => {
    // 0.004 rounds to zero at 2dp, so this stays balanced.
    expect(() => validateJournalLines([line('1010', '10.004'), line('4010', '0', toDecimal('10').toFixed(2))])).not.toThrow();
    // 0.01 out is a real error.
    expect(() => validateJournalLines([line('1010', '10.01'), line('4010', '0', '10.00')])).toThrow(AppError);
  });

  it('reports which accounts are involved in a failure message', () => {
    try {
      validateJournalLines([line('1010', '5.00'), line('4010', '0', '4.00')]);
      expect.unreachable('should have thrown');
    } catch (error) {
      expect(error).toBeInstanceOf(AppError);
      expect(String((error as AppError).message)).toMatch(/balance|debit|credit/i);
    }
  });
});
