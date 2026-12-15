import { IMPORT_LIMITS, type ImportField } from '@wa/shared';
import ExcelJS from 'exceljs';
import Papa from 'papaparse';

/** A problem with the uploaded file that the user can fix (shown to them as-is). */
export class FileParseError extends Error {}

export interface ParsedFile {
  headers: string[];
  rows: string[][];
}

const XLSX_MAGIC = Buffer.from([0x50, 0x4b, 0x03, 0x04]); // zip container
const OLE_MAGIC = Buffer.from([0xd0, 0xcf, 0x11, 0xe0]); // legacy .xls

/**
 * Parses a CSV or XLSX contact file into a header row and string data rows.
 * The type is decided by the file's bytes, not just its name, so a renamed file can't
 * slip through.
 */
export async function parseContactFile(
  fileName: string,
  buffer: Buffer,
  limits: { maxRows: number; maxColumns: number } = IMPORT_LIMITS,
): Promise<ParsedFile> {
  const ext = fileName.toLowerCase().split('.').pop();
  if (buffer.length === 0) throw new FileParseError('The file is empty.');

  let table: string[][];
  if (buffer.subarray(0, 4).equals(OLE_MAGIC) || ext === 'xls') {
    throw new FileParseError(
      'Old .xls files are not supported. Save the file as .xlsx or .csv and try again.',
    );
  } else if (ext === 'xlsx') {
    if (!buffer.subarray(0, 4).equals(XLSX_MAGIC)) {
      throw new FileParseError('This file is not a valid Excel (.xlsx) file.');
    }
    table = await readXlsx(buffer, limits.maxRows);
  } else if (ext === 'csv' || ext === 'txt') {
    table = readCsv(buffer);
  } else {
    throw new FileParseError('Upload a .csv or .xlsx file.');
  }

  const nonEmpty = table.filter((r) => r.some((c) => c.trim() !== ''));
  const [headerRow, ...dataRows] = nonEmpty;
  if (!headerRow || dataRows.length === 0) {
    throw new FileParseError('The file has no data rows. The first row should be column names.');
  }

  const width = Math.max(headerRow.length, ...dataRows.map((r) => r.length));
  if (width > limits.maxColumns) {
    throw new FileParseError(`The file has ${width} columns; the limit is ${limits.maxColumns}.`);
  }
  if (dataRows.length > limits.maxRows) {
    throw new FileParseError(
      `The file has ${dataRows.length.toLocaleString('en-IN')} rows; the limit is ${limits.maxRows.toLocaleString('en-IN')}. Split it into smaller files.`,
    );
  }

  const headers = Array.from(
    { length: width },
    (_, i) => headerRow[i]?.trim() || `Column ${i + 1}`,
  );
  const rows = dataRows.map((r) => Array.from({ length: width }, (_, i) => (r[i] ?? '').trim()));
  return { headers, rows };
}

function readCsv(buffer: Buffer): string[][] {
  if (buffer.subarray(0, 8192).includes(0)) {
    throw new FileParseError('This file does not look like a CSV text file.');
  }
  const text = buffer.toString('utf8').replace(/^\uFEFF/, '');
  const result = Papa.parse<string[]>(text, { skipEmptyLines: 'greedy' });
  if (result.data.length === 0) throw new FileParseError('The file is empty.');
  return result.data;
}

async function readXlsx(buffer: Buffer, maxRows: number): Promise<string[][]> {
  const workbook = new ExcelJS.Workbook();
  try {
    await workbook.xlsx.load(buffer as unknown as ArrayBuffer);
  } catch {
    throw new FileParseError(
      'This Excel file could not be read. It may be damaged or password-protected.',
    );
  }
  const sheet = workbook.worksheets[0];
  if (!sheet) throw new FileParseError('The Excel file has no sheets.');
  if (sheet.actualRowCount > maxRows + 1) {
    throw new FileParseError(
      `The sheet has more than ${maxRows.toLocaleString('en-IN')} rows. Split it into smaller files.`,
    );
  }

  const table: string[][] = [];
  sheet.eachRow({ includeEmpty: false }, (row) => {
    // row.values is 1-indexed; index 0 is always empty.
    const values = (row.values as ExcelJS.CellValue[]).slice(1);
    table.push(values.map(cellToString));
  });
  return table;
}

function cellToString(value: ExcelJS.CellValue | undefined): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'number') return Number.isInteger(value) ? String(value) : String(value);
  if (typeof value === 'string' || typeof value === 'boolean') return String(value);
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  if (typeof value === 'object') {
    if ('richText' in value) return value.richText.map((t) => t.text).join('');
    if ('text' in value) return String(value.text);
    if ('result' in value)
      return value.result === undefined ? '' : cellToString(value.result as ExcelJS.CellValue);
  }
  return '';
}

const SUGGESTIONS: [RegExp, ImportField][] = [
  [/(phone|mobile|whats ?app|cell|contact ?(no|number)|^number$|^mob)/i, 'phone'],
  [/e-?mail/i, 'email'],
  [/(last ?name|surname)/i, 'lastName'],
  [/(first ?name|^name$|full ?name|customer|student|client)/i, 'firstName'],
];

/** Guesses a mapping from header names; anything unrecognised is ignored by default. */
export function suggestMapping(headers: string[]): ImportField[] {
  const used = new Set<ImportField>();
  return headers.map((h) => {
    const match = SUGGESTIONS.find(([re, field]) => !used.has(field) && re.test(h.trim()));
    if (!match) return 'ignore';
    used.add(match[1]);
    return match[1];
  });
}
