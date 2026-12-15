import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { createTokenCipher, parseEncryptionKey } from './crypto';

const key = randomBytes(32).toString('base64');

describe('createTokenCipher', () => {
  const cipher = createTokenCipher(key);

  it('round-trips and uses a fresh IV each time', () => {
    const token = 'EAAGm0PX4ZCpsBA' + 'x'.repeat(180);
    const a = cipher.encrypt(token);
    const b = cipher.encrypt(token);
    expect(a).toMatch(/^v1:[^:]+:[^:]+:[^:]+$/);
    expect(a).not.toBe(b);
    expect(a).not.toContain(token);
    expect(cipher.decrypt(a)).toBe(token);
  });

  it('rejects tampered ciphertext', () => {
    const [v, iv, tag, ct] = cipher.encrypt('secret-token').split(':');
    const flipped = Buffer.from(ct!, 'base64');
    flipped[0] = flipped[0]! ^ 1;
    expect(() => cipher.decrypt([v, iv, tag, flipped.toString('base64')].join(':'))).toThrow();
  });

  it('rejects a different key and unknown formats', () => {
    const other = createTokenCipher(randomBytes(32).toString('base64'));
    expect(() => other.decrypt(cipher.encrypt('x'))).toThrow();
    expect(() => cipher.decrypt('plain-token')).toThrow('Unrecognised encrypted value');
  });
});

describe('parseEncryptionKey', () => {
  it('requires exactly 32 bytes', () => {
    expect(() => parseEncryptionKey(randomBytes(16).toString('base64'))).toThrow(/32 bytes/);
    expect(parseEncryptionKey(key)).toHaveLength(32);
  });
});
