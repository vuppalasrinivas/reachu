import { describe, expect, it } from 'vitest';
import { attributeKey } from './import';

describe('attributeKey', () => {
  it.each([
    ['Course Name', 0, 'course_name'],
    ['  Batch-Timing ', 1, 'batch_timing'],
    ['2024 Fees', 2, 'field_3'],
    ['कक्षा', 3, 'field_4'],
  ])('%s → %s', (header, i, key) => {
    expect(attributeKey(header, i)).toBe(key);
  });
});
