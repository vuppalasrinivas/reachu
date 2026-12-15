import { describe, expect, it } from 'vitest';
import { prepareRows } from './prepare';

const headers = ['Name', 'Mobile', 'Email', 'Course', 'Notes'];
const mapping = ['firstName', 'phone', 'email', 'attribute', 'ignore'] as const;

describe('prepareRows', () => {
  it('normalises phones, maps fields and keeps custom attributes', () => {
    const r = prepareRows(
      headers,
      [['Asha', '98765 43210', 'Asha@Example.com', 'NEET', 'secret']],
      [...mapping],
      'IN',
    );
    expect(r.issues).toEqual([]);
    expect(r.candidates).toEqual([
      {
        row: 2,
        e164: '+919876543210',
        country: 'IN',
        firstName: 'Asha',
        lastName: null,
        email: 'asha@example.com',
        attributes: { course: 'NEET' },
      },
    ]);
  });

  it('reports invalid phones and emails with spreadsheet row numbers', () => {
    const r = prepareRows(
      headers,
      [
        ['A', '', '', '', ''],
        ['B', '12345', '', '', ''],
        ['C', '9876543210', 'not-an-email', '', ''],
        ['D', '9123456789', '', '', ''],
      ],
      [...mapping],
      'IN',
    );
    expect(r.invalidCount).toBe(3);
    expect(r.issues).toEqual([
      { row: 2, value: '', reason: 'Phone number is missing', kind: 'invalid' },
      { row: 3, value: '12345', reason: 'Not a valid mobile number', kind: 'invalid' },
      { row: 4, value: 'not-an-email', reason: 'Invalid email address', kind: 'invalid' },
    ]);
    expect(r.candidates.map((c) => c.row)).toEqual([5]);
  });

  it('treats different spellings of one number as duplicates within the file', () => {
    const r = prepareRows(
      headers,
      [
        ['A', '9876543210', '', '', ''],
        ['B', '+91 98765 43210', '', '', ''],
        ['C', '09876543210', '', '', ''],
      ],
      [...mapping],
      'IN',
    );
    expect(r.candidates).toHaveLength(1);
    expect(r.duplicateCount).toBe(2);
    expect(r.issues.map((i) => i.reason)).toEqual(['Same number as row 2', 'Same number as row 2']);
  });

  it('skips empty attribute values', () => {
    const r = prepareRows(headers, [['A', '9876543210', '', '  ', '']], [...mapping], 'IN');
    expect(r.candidates[0]!.attributes).toEqual({});
  });
});
