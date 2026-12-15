import { parsePhoneNumberFromString, type CountryCode } from 'libphonenumber-js/mobile';

export type PhoneResult =
  { ok: true; e164: string; country: string | null } | { ok: false; reason: string };

/** Excel often writes long numbers as 9.87654321E9 in CSV exports. */
const SCIENTIFIC = /^\d(\.\d+)?e\+?\d{1,2}$/i;

/**
 * Normalises a phone number to E.164 and checks it is a valid **mobile** number
 * (WhatsApp accounts are tied to mobile numbers). Numbers without a country code are
 * read in `defaultCountry` (India by default), so "98765 43210", "09876543210",
 * "919876543210" and "+91 98765 43210" all become "+919876543210".
 */
export function normalizePhone(input: unknown, defaultCountry: string = 'IN'): PhoneResult {
  let raw = typeof input === 'number' ? String(Math.trunc(input)) : String(input ?? '').trim();
  if (raw === '') return { ok: false, reason: 'Phone number is missing' };
  if (SCIENTIFIC.test(raw)) raw = BigInt(Math.round(Number(raw))).toString();

  const parsed = parsePhoneNumberFromString(raw, defaultCountry as CountryCode);
  if (!parsed || !parsed.isValid()) {
    return { ok: false, reason: 'Not a valid mobile number' };
  }
  return { ok: true, e164: parsed.number, country: parsed.country ?? null };
}

/** "+919876543210" → "+91 98765 43210" for display. */
export function formatPhone(e164: string): string {
  const parsed = parsePhoneNumberFromString(e164);
  return parsed ? parsed.formatInternational() : e164;
}
