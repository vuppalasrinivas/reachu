/**
 * Escapes one CSV field. Values that spreadsheet apps would run as formulas
 * (=, @, tab, CR, or +/- followed by a non-digit) are prefixed with a quote;
 * phone numbers like +919876543210 are left alone.
 */
export function csvField(value: unknown): string {
  let s = value === null || value === undefined ? '' : String(value);
  if (/^[=@\t\r]/.test(s) || /^[+-][^\d]/.test(s)) s = `'${s}`;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function csvRow(values: unknown[]): string {
  return values.map(csvField).join(',') + '\r\n';
}
