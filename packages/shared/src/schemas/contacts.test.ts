import { describe, expect, it } from 'vitest';
import {
  commitImportSchema,
  consentDeclarationSchema,
  createContactSchema,
  recordConsentSchema,
} from './contacts';

const issuesFor = (r: {
  success: boolean;
  error?: { issues: { path: PropertyKey[]; message: string }[] };
}) => Object.fromEntries((r.error?.issues ?? []).map((i) => [i.path.join('.'), i.message]));

describe('consentDeclarationSchema', () => {
  it('allows "unknown" without a source (no consent is implied)', () => {
    expect(consentDeclarationSchema.safeParse({ status: 'unknown' }).success).toBe(true);
  });

  it('requires categories, a source and explicit confirmation for opt-in', () => {
    const r = consentDeclarationSchema.safeParse({ status: 'opted_in' });
    expect(Object.keys(issuesFor(r)).sort()).toEqual(['categories', 'confirmed', 'source']);
    const empty = consentDeclarationSchema.safeParse({
      status: 'opted_in',
      categories: [],
      source: 'in_store',
      confirmed: true,
    });
    expect(issuesFor(empty)).toEqual({
      categories: 'Choose which messages they agreed to receive',
    });
  });

  it('rejects unknown and repeated categories', () => {
    const base = { status: 'opted_in', source: 'in_store', confirmed: true } as const;
    expect(
      consentDeclarationSchema.safeParse({ ...base, categories: ['authentication'] }).success,
    ).toBe(false);
    expect(
      consentDeclarationSchema.safeParse({ ...base, categories: ['utility', 'utility'] }).success,
    ).toBe(false);
  });

  it('accepts a complete opt-in', () => {
    expect(
      consentDeclarationSchema.safeParse({
        status: 'opted_in',
        categories: ['marketing'],
        source: 'in_store',
        confirmed: true,
      }).success,
    ).toBe(true);
  });

  it('cannot declare opted_out on creation (use the opt-out list)', () => {
    expect(consentDeclarationSchema.safeParse({ status: 'opted_out' }).success).toBe(false);
  });
});

describe('createContactSchema', () => {
  it('requires a consent declaration', () => {
    expect(createContactSchema.safeParse({ phone: '9876543210' }).success).toBe(false);
  });

  it('normalises blanks and defaults the country', () => {
    const r = createContactSchema.parse({
      phone: '9876543210',
      email: '',
      firstName: ' ',
      consent: { status: 'unknown' },
    });
    expect(r).toMatchObject({ defaultCountry: 'IN', email: null, firstName: null });
  });

  it('rejects bad custom field keys', () => {
    expect(
      createContactSchema.safeParse({
        phone: '1',
        consent: { status: 'unknown' },
        attributes: { 'Bad Key': 'x' },
      }).success,
    ).toBe(false);
  });
});

describe('recordConsentSchema', () => {
  it('opt-out needs no confirmation', () => {
    expect(
      recordConsentSchema.safeParse({
        status: 'opted_out',
        categories: ['marketing'],
        source: 'customer_request',
      }).success,
    ).toBe(true);
  });

  it('opt-in needs confirmation', () => {
    expect(
      recordConsentSchema.safeParse({
        status: 'opted_in',
        categories: ['utility'],
        source: 'in_store',
      }).success,
    ).toBe(false);
  });

  it('needs at least one category', () => {
    const r = recordConsentSchema.safeParse({
      status: 'opted_out',
      categories: [],
      source: 'customer_request',
    });
    expect(issuesFor(r)).toEqual({ categories: 'Choose at least one type of message' });
  });
});

describe('commitImportSchema', () => {
  const base = { consent: { status: 'unknown' as const } };

  it('requires exactly one phone column', () => {
    expect(
      issuesFor(commitImportSchema.safeParse({ ...base, columnMapping: ['firstName'] })),
    ).toEqual({
      columnMapping: 'Choose exactly one phone number column',
    });
    expect(
      commitImportSchema.safeParse({ ...base, columnMapping: ['phone', 'phone'] }).success,
    ).toBe(false);
  });

  it('rejects mapping two columns to the same name field', () => {
    expect(
      commitImportSchema.safeParse({ ...base, columnMapping: ['phone', 'email', 'email'] }).success,
    ).toBe(false);
  });

  it('defaults duplicate policy to skip and country to IN', () => {
    expect(
      commitImportSchema.parse({ ...base, columnMapping: ['phone', 'attribute', 'ignore'] }),
    ).toMatchObject({
      duplicatePolicy: 'skip',
      defaultCountry: 'IN',
    });
  });
});
