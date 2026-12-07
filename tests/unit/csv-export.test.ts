/**
 * CSV export.
 *
 * Two failure modes have real consequences:
 *  - a formula-looking cell executing in the owner's spreadsheet (CSV injection), and
 *  - an amount being reformatted by float arithmetic on the way out.
 * Both are covered here.
 */
import { describe, expect, it } from 'vitest';
import { csvCell, exportFilename, toCsv } from '@/lib/export/csv';
import { Decimal } from '@/lib/formatting/money';

describe('csvCell', () => {
  it('leaves ordinary text alone', () => {
    expect(csvCell('Cotton Panjabi')).toBe('Cotton Panjabi');
  });

  it('quotes cells containing commas, quotes or newlines', () => {
    expect(csvCell('Dhaka, Bangladesh')).toBe('"Dhaka, Bangladesh"');
    expect(csvCell('12" screen')).toBe('"12"" screen"');
    expect(csvCell('line one\nline two')).toBe('"line one\nline two"');
  });

  it('neutralises formula injection from user-entered text', () => {
    expect(csvCell('=HYPERLINK("http://evil","click")')).toBe(`"'=HYPERLINK(""http://evil"",""click"")"`);
    expect(csvCell('+8801700000000')).toBe("'+8801700000000");
    expect(csvCell('@SUM(A1:A9)')).toBe("'@SUM(A1:A9)");
    expect(csvCell('-cmd|calc')).toBe("'-cmd|calc");
  });

  it('does not mangle a genuine negative number', () => {
    expect(csvCell(-1250.5)).toBe('-1250.5');
    expect(csvCell(new Decimal('-1250.50').toFixed(2))).toBe('-1250.50');
  });

  it('writes money through toFixed(2) so column widths and formats stay constant', () => {
    // Decimal.toString() drops trailing zeros; exports must not, or a column reads 12.5, 12.50.
    expect(new Decimal('1234.5650').toFixed(2)).toBe('1234.57');
    expect(new Decimal('0.1').toFixed(2)).toBe('0.10');
    expect(csvCell(new Decimal('0.1').toFixed(2))).toBe('0.10');
  });

  it('writes empty cells for null/undefined rather than the word "null"', () => {
    expect(csvCell(null)).toBe('');
    expect(csvCell(undefined)).toBe('');
  });
});

describe('toCsv', () => {
  it('uses CRLF line endings and a trailing newline (Excel and RFC 4180)', () => {
    const csv = toCsv([['a', 'b'], ['1', '2']]);
    expect(csv).toBe('a,b\r\n1,2\r\n');
  });

  it('escapes only where needed so the file stays readable', () => {
    const csv = toCsv([['Order', 'Customer'], ['SO-0001', 'Rahim, Dhaka']]);
    expect(csv).toBe('Order,Customer\r\nSO-0001,"Rahim, Dhaka"\r\n');
  });
});

describe('exportFilename', () => {
  it('is date-ordered, lowercase and extension-correct', () => {
    const name = exportFilename('sales', new Date('2026-12-01T00:00:00Z'), new Date('2026-12-07T00:00:00Z'));
    expect(name).toBe('sales-2026-12-01-to-2026-12-07.csv');
  });

  it('accepts a suffix so two stores do not overwrite each other', () => {
    const name = exportFilename('sales', new Date('2026-12-01T00:00:00Z'), new Date('2026-12-07T00:00:00Z'), 'abc123');
    expect(name).toBe('sales-2026-12-01-to-2026-12-07-abc123.csv');
  });
});
