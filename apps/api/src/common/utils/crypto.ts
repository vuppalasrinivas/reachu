import { createHash, randomBytes } from 'node:crypto';

/** 256-bit URL-safe random token. */
export function generateToken(): string {
  return randomBytes(32).toString('base64url');
}

/** SHA-256 hex digest: used to store high-entropy tokens without keeping the raw value. */
export function sha256(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}
