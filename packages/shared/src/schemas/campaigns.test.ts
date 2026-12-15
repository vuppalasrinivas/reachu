import { describe, expect, it } from 'vitest';
import {
  createCampaignSchema,
  scheduleCampaignSchema,
  startCampaignSchema,
  updateCampaignSchema,
  variableMappingSchema,
} from './campaigns';

const TEMPLATE_ID = '01970000-0000-7000-8000-000000000001';

describe('createCampaignSchema', () => {
  it('accepts a complete draft and defaults the mapping', () => {
    const r = createCampaignSchema.parse({
      name: ' Diwali offer ',
      templateId: TEMPLATE_ID,
      audience: { type: 'all' },
    });
    expect(r).toEqual({
      name: 'Diwali offer',
      templateId: TEMPLATE_ID,
      audience: { type: 'all' },
      variableMapping: {},
    });
  });

  it('requires groups for a group audience and https media links', () => {
    const r = createCampaignSchema.safeParse({
      name: 'x',
      templateId: TEMPLATE_ID,
      audience: { type: 'groups', groupIds: [] },
      headerMediaUrl: 'http://example.com/a.jpg',
    });
    expect(r.success).toBe(false);
    const paths = r.error!.issues.map((i) => i.path.join('.'));
    expect(paths).toEqual(expect.arrayContaining(['audience.groupIds', 'headerMediaUrl']));
  });
});

describe('updateCampaignSchema', () => {
  it('leaves out fields that were not sent, so a rename keeps the mapping', () => {
    expect(updateCampaignSchema.parse({ name: 'Renamed' })).toEqual({ name: 'Renamed' });
  });
});

describe('variableMappingSchema', () => {
  it('requires a fallback for contact fields and a key for custom fields', () => {
    const r = variableMappingSchema.safeParse({
      'body.1': { source: 'field', field: 'first_name', fallback: ' ' },
      'body.2': { source: 'field', field: 'attribute', fallback: 'x' },
    });
    expect(r.success).toBe(false);
    expect(r.error!.issues.map((i) => i.path.join('.'))).toEqual([
      'body.1.fallback',
      'body.2.attribute',
    ]);
  });

  it('rejects keys that are not template variables', () => {
    expect(
      variableMappingSchema.safeParse({ 'footer.1': { source: 'text', value: 'x' } }).success,
    ).toBe(false);
    expect(
      variableMappingSchema.safeParse({ 'button.0.1': { source: 'text', value: 'x' } }).success,
    ).toBe(true);
  });
});

describe('start and schedule', () => {
  it('requires an explicit confirmation', () => {
    expect(startCampaignSchema.safeParse({}).success).toBe(false);
    expect(startCampaignSchema.safeParse({ confirm: 'yes' }).success).toBe(false);
    expect(startCampaignSchema.safeParse({ confirm: true }).success).toBe(true);
  });

  it('parses an ISO time with offset', () => {
    const r = scheduleCampaignSchema.parse({ scheduledAt: '2026-12-20T10:30:00+05:30' });
    expect(r.scheduledAt.toISOString()).toBe('2026-12-20T05:00:00.000Z');
    expect(scheduleCampaignSchema.safeParse({ scheduledAt: 'tomorrow' }).success).toBe(false);
  });
});
