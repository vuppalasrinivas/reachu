import { attributeKey, normalizePhone, type ImportField, type ImportIssue } from '@wa/shared';
import { z } from 'zod';

export interface Candidate {
  /** Spreadsheet row number (header is row 1). */
  row: number;
  e164: string;
  country: string | null;
  firstName: string | null;
  lastName: string | null;
  email: string | null;
  attributes: Record<string, string>;
}

export interface PreparedRows {
  candidates: Candidate[];
  issues: ImportIssue[];
  invalidCount: number;
  duplicateCount: number;
}

const isEmail = (v: string) => z.email().safeParse(v).success;
const clip = (v: string | undefined, max: number) => (v ? v.slice(0, max) : null);

/**
 * Pure step of an import: validates and normalises each row and drops repeats of the same
 * number within the file. Database-dependent checks (existing contacts, opt-out list)
 * happen afterwards.
 */
export function prepareRows(
  headers: string[],
  rows: string[][],
  mapping: ImportField[],
  defaultCountry: string,
): PreparedRows {
  const col = (f: ImportField) => mapping.indexOf(f);
  const phoneCol = col('phone');
  const [firstCol, lastCol, emailCol] = [col('firstName'), col('lastName'), col('email')];
  const attributeCols = mapping.flatMap((m, i) => (m === 'attribute' ? [i] : []));
  const attributeKeys = attributeCols.map((i) => attributeKey(headers[i] ?? '', i));

  const candidates: Candidate[] = [];
  const issues: ImportIssue[] = [];
  const firstRowFor = new Map<string, number>();
  let invalidCount = 0;
  let duplicateCount = 0;

  rows.forEach((cells, index) => {
    const row = index + 2;
    const rawPhone = cells[phoneCol] ?? '';
    const phone = normalizePhone(rawPhone, defaultCountry);
    if (!phone.ok) {
      invalidCount++;
      issues.push({ row, value: rawPhone, reason: phone.reason, kind: 'invalid' });
      return;
    }

    const email = emailCol >= 0 ? (cells[emailCol] ?? '').toLowerCase() : '';
    if (email && !isEmail(email)) {
      invalidCount++;
      issues.push({ row, value: email, reason: 'Invalid email address', kind: 'invalid' });
      return;
    }

    const earlier = firstRowFor.get(phone.e164);
    if (earlier !== undefined) {
      duplicateCount++;
      issues.push({
        row,
        value: rawPhone,
        reason: `Same number as row ${earlier}`,
        kind: 'duplicate',
      });
      return;
    }
    firstRowFor.set(phone.e164, row);

    const attributes: Record<string, string> = {};
    attributeCols.forEach((c, k) => {
      const value = cells[c]?.trim();
      if (value) attributes[attributeKeys[k]!] = value.slice(0, 500);
    });

    candidates.push({
      row,
      e164: phone.e164,
      country: phone.country,
      firstName: clip(cells[firstCol]?.trim(), 80),
      lastName: clip(cells[lastCol]?.trim(), 80),
      email: email || null,
      attributes,
    });
  });

  return { candidates, issues, invalidCount, duplicateCount };
}
