import ExcelJS from 'exceljs';
import { FileParseError, parseContactFile, suggestMapping } from './file-parser';

const csv = (s: string) => Buffer.from(s, 'utf8');

async function xlsx(rows: (string | number | null)[][]): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Contacts');
  rows.forEach((r) => ws.addRow(r));
  return Buffer.from(await wb.xlsx.writeBuffer());
}

describe('parseContactFile', () => {
  it('parses CSV with BOM, quotes, blank lines and pads short rows', async () => {
    const parsed = await parseContactFile(
      'contacts.csv',
      csv('\uFEFFName,Mobile,City\n"Sharma, Ramesh",98765 43210,Indore\n\nPriya,9123456789\n'),
    );
    expect(parsed.headers).toEqual(['Name', 'Mobile', 'City']);
    expect(parsed.rows).toEqual([
      ['Sharma, Ramesh', '98765 43210', 'Indore'],
      ['Priya', '9123456789', ''],
    ]);
  });

  it('detects semicolon-delimited CSV', async () => {
    const parsed = await parseContactFile('c.csv', csv('Name;Phone\nAsha;9876543210\n'));
    expect(parsed.rows[0]).toEqual(['Asha', '9876543210']);
  });

  it('names blank headers', async () => {
    const parsed = await parseContactFile('c.csv', csv('Phone,\n9876543210,x\n'));
    expect(parsed.headers).toEqual(['Phone', 'Column 2']);
  });

  it('parses XLSX including numeric phone cells', async () => {
    const buf = await xlsx([
      ['Student Name', 'Parent Mobile'],
      ['Aarav', 9876543210],
      ['Diya', '+91 91234 56789'],
    ]);
    const parsed = await parseContactFile('students.xlsx', buf);
    expect(parsed.headers).toEqual(['Student Name', 'Parent Mobile']);
    expect(parsed.rows).toEqual([
      ['Aarav', '9876543210'],
      ['Diya', '+91 91234 56789'],
    ]);
  });

  it.each<[string, Buffer, RegExp]>([
    ['empty.csv', Buffer.alloc(0), /empty/],
    ['header-only.csv', csv('Name,Phone\n'), /no data rows/],
    ['photo.png', csv('x'), /\.csv or \.xlsx/],
    ['old.xls', csv('x'), /Old \.xls/],
    ['fake.xlsx', csv('Name,Phone\nA,1'), /not a valid Excel/],
    ['binary.csv', Buffer.from([0x50, 0x00, 0x01, 0x02]), /does not look like a CSV/],
  ])('rejects %s', async (name, buf, message) => {
    await expect(parseContactFile(name, buf)).rejects.toThrow(message);
    await expect(parseContactFile(name, buf)).rejects.toBeInstanceOf(FileParseError);
  });

  it('enforces row and column limits', async () => {
    const big = csv('Phone\n' + '9876543210\n'.repeat(4));
    await expect(parseContactFile('big.csv', big, { maxRows: 3, maxColumns: 5 })).rejects.toThrow(
      /limit is 3/,
    );
    const wide = csv('a,b,c\n1,2,3\n');
    await expect(
      parseContactFile('wide.csv', wide, { maxRows: 10, maxColumns: 2 }),
    ).rejects.toThrow(/3 columns/);
  });
});

describe('suggestMapping', () => {
  it('maps common header names and ignores the rest', () => {
    expect(
      suggestMapping([
        'Sr No',
        'Customer Name',
        'Surname',
        'WhatsApp Number',
        'Email ID',
        'Course',
      ]),
    ).toEqual(['ignore', 'firstName', 'lastName', 'phone', 'email', 'ignore']);
  });

  it('never suggests the same field twice', () => {
    expect(suggestMapping(['Mobile', 'Phone'])).toEqual(['phone', 'ignore']);
  });
});
