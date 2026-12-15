import { describe, expect, it } from 'vitest';
import { createTemplateSchema } from './whatsapp';

const base = {
  accountId: '0193f0a0-0000-7000-8000-000000000001',
  name: 'diwali_offer',
  language: 'en_US',
  category: 'marketing',
  headerFormat: 'none',
  bodyText: 'Hi {{1}}, enjoy {{2}} off this week.',
  bodyExamples: ['Asha', '20%'],
};

function errors(patch: Record<string, unknown>) {
  const r = createTemplateSchema.safeParse({ ...base, ...patch });
  return r.success
    ? {}
    : Object.fromEntries(r.error.issues.map((i) => [i.path.join('.'), i.message]));
}

describe('createTemplateSchema', () => {
  it('accepts a full template and fills defaults', () => {
    const r = createTemplateSchema.parse({
      ...base,
      headerFormat: 'text',
      headerText: 'Offer for {{1}}',
      headerExample: 'Asha',
      footerText: 'Reply STOP to opt out',
      buttons: [
        { type: 'quick_reply', text: 'Stop promotions' },
        {
          type: 'url',
          text: 'View offer',
          url: 'https://example.com/o/{{1}}',
          urlExample: 'https://example.com/o/diwali',
        },
        { type: 'phone_number', text: 'Call us', phoneNumber: '+919876543210' },
      ],
    });
    expect(r.buttons).toHaveLength(3);
    expect(
      createTemplateSchema.parse({ ...base, bodyExamples: undefined, bodyText: 'Hello' }),
    ).toMatchObject({ bodyExamples: [], buttons: [] });
  });

  it('rejects names, languages and categories Meta does not accept', () => {
    expect(
      Object.keys(
        errors({ name: 'Diwali Offer', language: 'English', category: 'authentication' }),
      ).sort(),
    ).toEqual(['category', 'language', 'name']);
  });

  it('checks body variables: numbered, in order, not at the edges, with examples', () => {
    expect(errors({ bodyText: 'Hi {{name}} there' }).bodyText).toMatch(/numbered/);
    expect(errors({ bodyText: 'Hi {{1}} and {{3}} there' }).bodyText).toMatch(/in order/);
    expect(errors({ bodyText: '{{1}}, welcome', bodyExamples: ['Asha'] }).bodyText).toMatch(
      /start or end/,
    );
    expect(errors({ bodyText: 'Welcome {{1}}', bodyExamples: ['Asha'] }).bodyText).toMatch(
      /start or end/,
    );
    expect(errors({ bodyExamples: ['Asha'] })).toEqual({
      'bodyExamples.1': 'Give an example for {{2}}',
    });
  });

  it('checks the header and footer', () => {
    expect(errors({ headerFormat: 'text' }).headerText).toMatch(/Enter/);
    expect(errors({ headerFormat: 'text', headerText: 'For {{2}}' }).headerText).toMatch(
      /one variable/,
    );
    expect(errors({ headerFormat: 'text', headerText: 'For {{1}}' })).toEqual({
      headerExample: 'Give an example for {{1}}',
    });
    expect(errors({ headerFormat: 'image' })).toEqual({});
    expect(errors({ footerText: 'Bye {{1}}' }).footerText).toMatch(/cannot have variables/);
  });

  it('checks buttons', () => {
    const btn = (b: Record<string, unknown>) => errors({ buttons: [{ text: 'Go', ...b }] });
    expect(btn({ type: 'url', url: 'http://example.com' })['buttons.0.url']).toMatch(/https/);
    expect(btn({ type: 'url', url: 'https://example.com/{{1}}/x' })['buttons.0.url']).toMatch(
      /at the very end/,
    );
    expect(btn({ type: 'url', url: 'https://example.com/{{1}}' })['buttons.0.urlExample']).toMatch(
      /example/,
    );
    expect(btn({ type: 'url', url: 'https://example.com/offers' })).toEqual({});
    expect(
      btn({ type: 'phone_number', phoneNumber: '98765 43210' })['buttons.0.phoneNumber'],
    ).toMatch(/country code/);
    expect(btn({ type: 'quick_reply', text: 'x'.repeat(26) })['buttons.0.text']).toMatch(/25/);

    const url = { type: 'url', text: 'Go', url: 'https://example.com' };
    const phone = { type: 'phone_number', text: 'Call', phoneNumber: '+919876543210' };
    expect(errors({ buttons: [url, url, url] }).buttons).toMatch(/2 website/);
    expect(errors({ buttons: [phone, phone] }).buttons).toMatch(/1 phone/);
    expect(
      errors({ buttons: Array(11).fill({ type: 'quick_reply', text: 'Yes' }) }).buttons,
    ).toMatch(/10/);
  });
});
