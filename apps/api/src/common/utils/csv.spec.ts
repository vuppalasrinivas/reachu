import { csvField, csvRow } from './csv';

describe('csvField', () => {
  it.each([
    ['plain', 'plain'],
    [null, ''],
    ['a,b', '"a,b"'],
    ['say "hi"', '"say ""hi"""'],
    ['+919876543210', '+919876543210'],
    ['=HYPERLINK("x")', `"'=HYPERLINK(""x"")"`],
    ['@SUM(A1)', "'@SUM(A1)"],
    ['-cmd', "'-cmd"],
    ['-5', '-5'],
  ])('%j → %s', (input, expected) => {
    expect(csvField(input)).toBe(expected);
  });

  it('joins a row with CRLF', () => {
    expect(csvRow(['a', 1, null])).toBe('a,1,\r\n');
  });
});
