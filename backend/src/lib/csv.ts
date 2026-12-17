import type { Response } from 'express';
import { stringify } from 'csv-stringify/sync';

/**
 * Spreadsheet apps run cells that start with = + - @ (or a tab / carriage return) as formulas.
 * Prefixing such text with an apostrophe keeps exported data inert (CSV injection, OWASP).
 * Plain numbers are left alone so values stay numeric.
 */
export function safeCell(v: unknown): string | number {
  if (v === null || v === undefined) return '';
  if (typeof v === 'number') return v;
  if (typeof v === 'boolean') return v ? 'yes' : 'no';
  if (v instanceof Date) return v.toISOString();
  const s = typeof v === 'object' ? JSON.stringify(v) : String(v);
  return /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
}

export function toCsv(columns: { key: string; header: string }[], rows: Record<string, unknown>[]): string {
  return stringify([columns.map((c) => c.header), ...rows.map((r) => columns.map((c) => safeCell(r[c.key])))]);
}

/** Sends a CSV download. The BOM makes Excel open UTF-8 correctly. */
export function sendCsv(res: Response, fileName: string, csv: string) {
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${fileName.replace(/[^\w.-]/g, '_')}"`);
  res.setHeader('Cache-Control', 'private, no-store');
  res.send(`\uFEFF${csv}`);
}
