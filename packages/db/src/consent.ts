import type { ConsentCategory, ConsentStatus } from './generated/prisma/client.js';

/** Every consent category, in display order. */
export const ALL_CONSENT_CATEGORIES: ConsentCategory[] = ['marketing', 'utility'];

export type ContactConsentColumns = {
  marketingConsent?: ConsentStatus;
  marketingConsentAt?: Date | null;
  utilityConsent?: ConsentStatus;
  utilityConsentAt?: Date | null;
};

/** Contact column updates that set `status` for the given categories (others untouched). */
export function consentColumns(
  categories: readonly ConsentCategory[],
  status: ConsentStatus,
  at: Date,
): ContactConsentColumns {
  const when = status === 'unknown' ? null : at;
  const data: ContactConsentColumns = {};
  if (categories.includes('marketing')) {
    data.marketingConsent = status;
    data.marketingConsentAt = when;
  }
  if (categories.includes('utility')) {
    data.utilityConsent = status;
    data.utilityConsentAt = when;
  }
  return data;
}

/** A contact's consent status for one category. */
export function consentFor(
  contact: { marketingConsent: ConsentStatus; utilityConsent: ConsentStatus },
  category: ConsentCategory,
): ConsentStatus {
  return category === 'marketing' ? contact.marketingConsent : contact.utilityConsent;
}

/** Categories in which the contact is not yet opted out (what an opt-out would change). */
export function notOptedOut(contact: {
  marketingConsent: ConsentStatus;
  utilityConsent: ConsentStatus;
}): ConsentCategory[] {
  return ALL_CONSENT_CATEGORIES.filter((c) => consentFor(contact, c) !== 'opted_out');
}
