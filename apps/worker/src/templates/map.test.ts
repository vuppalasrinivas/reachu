import { describe, expect, it } from 'vitest';
import { toTemplateRow } from './map';

const base = {
  id: '123',
  name: 'festival_offer',
  language: 'en',
  status: 'APPROVED',
  category: 'MARKETING',
  parameterFormat: 'positional' as const,
  rejectedReason: null,
  components: [
    { type: 'HEADER', format: 'TEXT', text: 'For {{1}}' },
    { type: 'BODY', text: 'Hi {{1}}, {{2}} off' },
  ],
};

describe('toTemplateRow', () => {
  it('maps fields and extracts variable keys', () => {
    expect(toTemplateRow(base)).toMatchObject({
      providerTemplateId: '123',
      status: 'approved',
      providerStatus: 'APPROVED',
      category: 'marketing',
      headerFormat: 'TEXT',
      variables: ['header.1', 'body.1', 'body.2'],
    });
  });

  it.each([
    ['IN_APPEAL', 'pending'],
    ['LIMIT_EXCEEDED', 'paused'],
    ['PENDING_DELETION', 'deleted'],
    ['SOMETHING_NEW', 'disabled'],
  ])('maps status %s to %s', (raw, status) => {
    expect(toTemplateRow({ ...base, status: raw }).status).toBe(status);
  });

  it('defaults unknown categories to marketing and handles missing headers', () => {
    const row = toTemplateRow({
      ...base,
      category: 'NEW_KIND',
      components: [{ type: 'BODY', text: 'x' }],
    });
    expect(row).toMatchObject({ category: 'marketing', headerFormat: null, variables: [] });
  });
});
