import { describe, expect, it } from 'vitest';
import {
  listTemplatesQuerySchema,
  manualConnectSchema,
  parseWatiBaseUrl,
  watiConnectSchema,
} from './whatsapp';

const valid = {
  wabaId: '102290129340398',
  phoneNumberId: '106540352242922',
  accessToken: 'EAAG'.padEnd(120, 'x'),
};

describe('manualConnectSchema', () => {
  it('accepts ids and a token, trimming whitespace', () => {
    expect(manualConnectSchema.parse({ ...valid, wabaId: ` ${valid.wabaId} ` }).wabaId).toBe(
      valid.wabaId,
    );
  });

  it.each([
    ['wabaId', { wabaId: 'abc123' }],
    ['phoneNumberId', { phoneNumberId: '+91 98765 43210' }],
    ['accessToken', { accessToken: 'short' }],
    ['accessToken', { accessToken: 'EAAG token with spaces in it, pasted wrongly' }],
  ])('rejects a bad %s', (field, patch) => {
    const r = manualConnectSchema.safeParse({ ...valid, ...patch });
    expect(r.success).toBe(false);
    expect(r.error?.issues[0]?.path).toEqual([field]);
  });

  it('takes an own app as App ID plus secret, treating blanks as not given', () => {
    const own = { appId: ' 1234567890123 ', appSecret: 'a'.repeat(32) };
    expect(manualConnectSchema.parse({ ...valid, ...own })).toMatchObject({
      appId: '1234567890123',
      appSecret: 'a'.repeat(32),
    });
    const blank = manualConnectSchema.parse({ ...valid, appId: '', appSecret: '  ' });
    expect(blank.appId).toBeUndefined();
    expect(blank.appSecret).toBeUndefined();
  });

  it.each([
    ['appSecret', { appId: '1234567890123' }],
    ['appId', { appSecret: 'b'.repeat(32) }],
    ['appSecret', { appId: '1234567890123', appSecret: 'not-a-secret' }],
  ])('requires a valid App ID and secret together (%s)', (field, patch) => {
    const r = manualConnectSchema.safeParse({ ...valid, ...patch });
    expect(r.success).toBe(false);
    expect(r.error?.issues[0]?.path).toEqual([field]);
  });
});

describe('listTemplatesQuerySchema', () => {
  it('validates enum filters', () => {
    expect(
      listTemplatesQuerySchema.safeParse({ status: 'approved', category: 'marketing' }).success,
    ).toBe(true);
    expect(listTemplatesQuerySchema.safeParse({ status: 'APPROVED' }).success).toBe(false);
  });
});

describe('parseWatiBaseUrl', () => {
  it.each([
    ['https://live-mt-server.wati.io/10313264', 'https://live-mt-server.wati.io', '10313264'],
    ['  https://eu-api.wati.io/123456/ ', 'https://eu-api.wati.io', '123456'],
  ])('accepts %s', (input, host, tenantId) => {
    expect(parseWatiBaseUrl(input)).toEqual({ host, tenantId });
  });

  it.each([
    'http://live-mt-server.wati.io/10313264', // not https
    'https://live-mt-server.wati.io', // no workspace id
    'https://live-mt-server.wati.io/10313264/api/v1', // extra path
    'https://evil.example/10313264',
    'https://wati.io.evil.example/10313264',
    'https://evilwati.io/10313264',
    'https://user:pw@live-mt-server.wati.io/10313264',
    'https://live-mt-server.wati.io:8443/10313264',
    'https://live-mt-server.wati.io/10313264?x=1',
    'not a url',
  ])('rejects %s', (input) => {
    expect(parseWatiBaseUrl(input)).toBeNull();
  });
});

describe('watiConnectSchema', () => {
  it('strips a pasted "Bearer " prefix', () => {
    const r = watiConnectSchema.parse({
      baseUrl: 'https://live-mt-server.wati.io/10313264',
      apiKey: 'Bearer eyJhbGciOiJIUzI1NiJ9.payload.sig',
    });
    expect(r.apiKey).toBe('eyJhbGciOiJIUzI1NiJ9.payload.sig');
  });

  it('reports the field to fix', () => {
    const r = watiConnectSchema.safeParse({ baseUrl: 'https://example.com/1', apiKey: 'short' });
    expect(r.error?.issues.map((i) => i.path[0]).sort()).toEqual(['apiKey', 'baseUrl']);
  });
});
