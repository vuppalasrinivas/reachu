import { describe, expect, it } from 'vitest';
import { consentCategoryFor } from './enums';
import {
  cleanParameter,
  messagingTierLimit,
  needsHeaderMedia,
  resolveVariables,
  templateCampaignBlockers,
  unmappedVariables,
} from './campaigns';
import type { TemplateComponent } from './templates';

const contact = {
  phoneE164: '+919876543210',
  firstName: 'Asha',
  lastName: null,
  email: null,
  attributes: { course: 'NEET', seats: 12, nested: { x: 1 } },
};

const offer: TemplateComponent[] = [
  { type: 'HEADER', format: 'TEXT', text: 'Offer for {{1}}' },
  { type: 'BODY', text: 'Hi {{1}}, {{2}} off at {{3}}' },
  {
    type: 'BUTTONS',
    buttons: [{ type: 'URL', text: 'View', url: 'https://example.com/{{1}}' }],
  },
];

describe('resolveVariables', () => {
  it('fills from contact fields, custom fields and fixed text, with fallbacks for blanks', () => {
    expect(
      resolveVariables(
        {
          'body.1': { source: 'field', field: 'first_name', fallback: 'Customer' },
          'body.2': { source: 'field', field: 'last_name', fallback: 'there' },
          'body.3': { source: 'field', field: 'attribute', attribute: 'course', fallback: 'x' },
          'body.4': { source: 'field', field: 'attribute', attribute: 'seats', fallback: 'x' },
          'body.5': { source: 'field', field: 'attribute', attribute: 'nested', fallback: 'n/a' },
          'body.6': { source: 'field', field: 'full_name', fallback: 'x' },
          'body.7': { source: 'field', field: 'phone', fallback: 'x' },
          'header.1': { source: 'text', value: 'Diwali   sale\n2026' },
        },
        contact,
      ),
    ).toEqual({
      'body.1': 'Asha',
      'body.2': 'there',
      'body.3': 'NEET',
      'body.4': '12',
      'body.5': 'n/a',
      'body.6': 'Asha',
      'body.7': '+919876543210',
      'header.1': 'Diwali sale 2026',
    });
  });

  it('treats whitespace-only details as missing', () => {
    expect(
      resolveVariables(
        { 'body.1': { source: 'field', field: 'first_name', fallback: 'Customer' } },
        { ...contact, firstName: '  \t ' },
      ),
    ).toEqual({ 'body.1': 'Customer' });
  });
});

describe('template checks', () => {
  it('lists unmapped variables', () => {
    expect(
      unmappedVariables(offer, {
        'body.1': { source: 'text', value: 'x' },
      }),
    ).toEqual(['header.1', 'body.2', 'body.3', 'button.0.1']);
  });

  it('needs header media only for media headers outside Wati', () => {
    const image: TemplateComponent[] = [
      { type: 'HEADER', format: 'IMAGE' },
      { type: 'BODY', text: 'Hi' },
    ];
    expect(needsHeaderMedia(image, 'meta')).toBe(true);
    expect(needsHeaderMedia(image, 'mock')).toBe(true);
    expect(needsHeaderMedia(image, 'wati')).toBe(false);
    expect(needsHeaderMedia(offer, 'meta')).toBe(false);
  });

  it('blocks authentication, location headers, and non-body variables through Wati', () => {
    expect(templateCampaignBlockers({ category: 'marketing', components: offer }, 'meta')).toEqual(
      [],
    );
    expect(
      templateCampaignBlockers({ category: 'authentication', components: offer }, 'meta'),
    ).toHaveLength(1);
    expect(
      templateCampaignBlockers(
        { category: 'utility', components: [{ type: 'HEADER', format: 'LOCATION' }] },
        'meta',
      ),
    ).toEqual(['Templates with a location header cannot be sent from here yet.']);
    expect(templateCampaignBlockers({ category: 'marketing', components: offer }, 'wati')).toEqual([
      'Through Wati, only templates whose variables are all in the message body can be sent from here.',
    ]);
    expect(
      templateCampaignBlockers(
        { category: 'marketing', components: [{ type: 'BODY', text: 'Hi {{1}}' }] },
        'wati',
      ),
    ).toEqual([]);
  });
});

describe('limits and cost', () => {
  it('reads Meta messaging tiers', () => {
    expect(messagingTierLimit('TIER_250')).toBe(250);
    expect(messagingTierLimit('TIER_1K')).toBe(1000);
    expect(messagingTierLimit('TIER_100K')).toBe(100_000);
    expect(messagingTierLimit('TIER_UNLIMITED')).toBeNull();
    expect(messagingTierLimit(null)).toBeNull();
  });

  it('cleans parameters', () => {
    expect(cleanParameter('  a\n\tb    c ')).toBe('a b c');
    expect(cleanParameter('x'.repeat(2000))).toHaveLength(1024);
  });
});

describe('consentCategoryFor', () => {
  it('needs marketing consent for marketing templates and utility consent otherwise', () => {
    expect(consentCategoryFor('marketing')).toBe('marketing');
    expect(consentCategoryFor('utility')).toBe('utility');
    expect(consentCategoryFor('authentication')).toBe('utility');
  });
});
