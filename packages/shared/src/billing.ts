import { parsePhoneNumberFromString } from 'libphonenumber-js/mobile';
import { TEMPLATE_CATEGORIES, type TemplateCategory } from './enums';

/**
 * Usage & billing. Everything here is an estimate from Meta's published rate cards: Meta's
 * invoice is the only bill. Meta charges a template message once it is delivered.
 */

export const CHARGE_STATUSES = ['pending', 'charged', 'free', 'not_charged', 'simulated'] as const;
export type ChargeStatus = (typeof CHARGE_STATUSES)[number];
export const CHARGE_STATUS_LABELS: Record<ChargeStatus, string> = {
  pending: 'Awaiting delivery',
  charged: 'Charged',
  free: 'Free (Meta)',
  not_charged: 'Not charged',
  simulated: 'Simulated',
};

/**
 * GST on Meta's charges to businesses registered in India, in basis points (1800 = 18%).
 * Shown as an estimate next to the charge; Meta's invoice states the tax actually levied.
 */
export const GST_RATE_BPS = 1800;

/** NULL when GST does not apply (businesses outside India). */
export function gstRateBpsFor(businessCountryCode: string): number | null {
  return businessCountryCode.toUpperCase() === 'IN' ? GST_RATE_BPS : null;
}

export function taxOn(amount: number, rateBps: number): number {
  return (amount * rateBps) / 10_000;
}

/** Recipient country (ISO alpha-2) from an E.164 number; NULL when it cannot be told. */
export function phoneCountry(e164: string): string | null {
  return parsePhoneNumberFromString(e164)?.country ?? null;
}

/**
 * Meta's pricing category from a status webhook or pricing analytics (any case), when it is one
 * of the template categories rates are kept for. Others (service, authentication_international,
 * marketing_lite, …) return NULL and the template's category is kept.
 */
export function templateCategoryOf(
  metaCategory: string | null | undefined,
): TemplateCategory | null {
  const c = metaCategory?.toLowerCase();
  return (TEMPLATE_CATEGORIES as readonly string[]).includes(c ?? '')
    ? (c as TemplateCategory)
    : null;
}

export const BILLING_PERIODS = [3, 6, 12] as const;
