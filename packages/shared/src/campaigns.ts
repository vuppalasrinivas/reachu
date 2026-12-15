/**
 * Campaign rules shared by the web wizard, the API (validation) and the worker (dispatch),
 * so what the business sees before sending is exactly what the sender does.
 */
import type { TemplateCategory, WaAccountProvider } from './enums';
import type { VariableMapping } from './schemas/campaigns';
import { extractVariables, type TemplateComponent } from './templates';

export interface PersonalisationContact {
  phoneE164: string;
  firstName: string | null;
  lastName: string | null;
  email: string | null;
  attributes: Record<string, unknown>;
}

/**
 * WhatsApp rejects parameters with newlines, tabs or long runs of spaces, so values are
 * collapsed to single spaces.
 */
export function cleanParameter(value: string): string {
  return value.replace(/\s+/g, ' ').trim().slice(0, 1024);
}

function fieldValue(
  c: PersonalisationContact,
  field: string,
  attribute?: string,
): string | undefined {
  switch (field) {
    case 'first_name':
      return c.firstName ?? undefined;
    case 'last_name':
      return c.lastName ?? undefined;
    case 'full_name':
      return [c.firstName, c.lastName].filter(Boolean).join(' ') || undefined;
    case 'phone':
      return c.phoneE164;
    case 'email':
      return c.email ?? undefined;
    case 'attribute': {
      const v = attribute ? c.attributes[attribute] : undefined;
      return typeof v === 'string' || typeof v === 'number' ? String(v) : undefined;
    }
    default:
      return undefined;
  }
}

/** The value of every mapped variable for one contact (fallbacks fill missing details). */
export function resolveVariables(
  mapping: VariableMapping,
  contact: PersonalisationContact,
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, src] of Object.entries(mapping)) {
    const raw =
      src.source === 'text'
        ? src.value
        : cleanParameter(fieldValue(contact, src.field, src.attribute) ?? '') || src.fallback;
    out[key] = cleanParameter(raw);
  }
  return out;
}

const MEDIA_HEADERS = new Set(['IMAGE', 'VIDEO', 'DOCUMENT']);

function headerFormat(components: TemplateComponent[]): string | null {
  const h = components.find((c) => c.type.toUpperCase() === 'HEADER');
  return h ? (h.format ?? 'TEXT').toUpperCase() : null;
}

/**
 * Whether the campaign must supply a header media link. Wati sends the media approved with
 * the template, so only direct (Meta) and simulated accounts need one.
 */
export function needsHeaderMedia(
  components: TemplateComponent[],
  provider: WaAccountProvider,
): boolean {
  const f = headerFormat(components);
  return f !== null && MEDIA_HEADERS.has(f) && provider !== 'wati';
}

/** Reasons a template cannot be used in a campaign at all, whatever is filled in. */
export function templateCampaignBlockers(
  template: { category: TemplateCategory; components: TemplateComponent[] },
  provider: WaAccountProvider,
): string[] {
  const out: string[] = [];
  if (template.category === 'authentication') {
    out.push('Authentication (one-time password) templates cannot be sent as campaigns.');
  }
  if (headerFormat(template.components) === 'LOCATION') {
    out.push('Templates with a location header cannot be sent from here yet.');
  }
  if (provider === 'wati') {
    const vars = extractVariables(template.components);
    if (vars.some((v) => v.component !== 'body')) {
      out.push(
        'Through Wati, only templates whose variables are all in the message body can be sent from here.',
      );
    }
  }
  return out;
}

/** Template variables that have no value source yet. */
export function unmappedVariables(
  components: TemplateComponent[],
  mapping: VariableMapping,
): string[] {
  return extractVariables(components)
    .map((v) => v.key)
    .filter((k) => !mapping[k]);
}

/**
 * Meta's messaging limit: unique people a number can start conversations with in a rolling
 * 24 hours. NULL = unlimited or unknown (e.g. Wati, which does not report it).
 */
export function messagingTierLimit(tier: string | null): number | null {
  const m = tier?.match(/^TIER_(\d+)(K?)$/);
  if (!m) return null;
  return Number(m[1]) * (m[2] ? 1000 : 1);
}
