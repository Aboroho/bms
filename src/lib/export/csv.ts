import 'server-only';

/**
 * CSV export.
 *
 * Two rules that matter more than formatting:
 *  1. Amounts leave the system as the exact decimal strings the ledger holds — never as floats
 *     that a spreadsheet would round differently from the accountant.
 *  2. A cell that begins with `=`, `+`, `-`, `@` is prefixed with a single quote. Otherwise a
 *     product name like `=HYPERLINK(...)` becomes a live formula when the owner opens the file
 *     (CSV injection). Negative amounts are therefore written via the numeric path, not as text.
 */
export type CsvCell = string | number | { toString(): string } | null | undefined;

const RISKY_LEAD = /^[=+\-@\t\r]/;

export function csvCell(value: CsvCell): string {
  if (value === null || value === undefined) return '';
  const raw = typeof value === 'number' ? (Number.isFinite(value) ? String(value) : '') : value.toString();
  // Leading zero-width space guard keeps the value readable while disabling formula parsing.
  const safe = RISKY_LEAD.test(raw) && !/^-?\d+(\.\d+)?$/.test(raw) ? `'${raw}` : raw;
  if (/[",\n\r]/.test(safe)) return `"${safe.replaceAll('"', '""')}"`;
  return safe;
}

export function toCsv(rows: CsvCell[][]): string {
  return rows.map((row) => row.map(csvCell).join(',')).join('\r\n') + '\r\n';
}

/** UTF-8 BOM so Excel opens BDT text and Bangla product names correctly on Windows. */
export function csvResponse(filename: string, rows: CsvCell[][]): Response {
  const body = '\uFEFF' + toCsv(rows);
  return new Response(body, {
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="${filename.replace(/["\\]/g, '')}"`,
      'Cache-Control': 'no-store, private',
    },
  });
}

/** `sales-2026-12-01-to-2026-12-07.csv` — predictable, sortable, free of stray characters. */
export function exportFilename(prefix: string, from: Date, to: Date, suffix?: string): string {
  const day = (date: Date) => date.toISOString().slice(0, 10);
  return [prefix, day(from), 'to', day(to), suffix].filter(Boolean).join('-') + '.csv';
}
