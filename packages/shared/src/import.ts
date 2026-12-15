/** Header text → custom-field key, e.g. "Course Name" → "course_name". */
export function attributeKey(header: string, index: number): string {
  const key = header
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 40);
  return /^[a-z]/.test(key) ? key : `field_${index + 1}`;
}
