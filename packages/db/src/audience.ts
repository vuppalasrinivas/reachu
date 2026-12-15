import { Prisma, type ConsentCategory, type PrismaClient } from './generated/prisma/client.js';

/**
 * Campaign audience queries, shared by the API (validation counts) and the worker (dispatch)
 * so both apply the same eligibility rule:
 *
 *   on the suppression list → suppressed, else opted out → opted_out,
 *   else not opted in → no_consent, else eligible,
 *
 * judged on the contact's consent for the campaign template's category (marketing or utility).
 * Uploading or adding a number never implies consent: only `opted_in` is eligible.
 */
export type AudienceSelection = { type: 'all' } | { type: 'groups'; groupIds: string[] };
export type AudienceReason = 'eligible' | 'suppressed' | 'opted_out' | 'no_consent';

export interface AudienceRow {
  id: string;
  phoneE164: string;
  firstName: string | null;
  lastName: string | null;
  email: string | null;
  attributes: Record<string, unknown>;
  reason: AudienceReason;
}

type Db = Pick<PrismaClient, '$queryRaw'>;

const CONSENT_COLUMN: Record<ConsentCategory, Prisma.Sql> = {
  marketing: Prisma.raw('c.marketing_consent'),
  utility: Prisma.raw('c.utility_consent'),
};

function reason(category: ConsentCategory): Prisma.Sql {
  const col = CONSENT_COLUMN[category];
  return Prisma.sql`CASE
  WHEN s.id IS NOT NULL THEN 'suppressed'
  WHEN ${col} = 'opted_out' THEN 'opted_out'
  WHEN ${col} <> 'opted_in' THEN 'no_consent'
  ELSE 'eligible' END`;
}

function from(businessId: string, a: AudienceSelection): Prisma.Sql {
  const inAudience =
    a.type === 'all'
      ? Prisma.sql`TRUE`
      : Prisma.sql`EXISTS (SELECT 1 FROM contact_group_members m
          WHERE m.contact_id = c.id AND m.group_id = ANY(${a.groupIds}::uuid[]))`;
  return Prisma.sql`FROM contacts c
    LEFT JOIN suppression_list s ON s.business_id = c.business_id AND s.phone_e164 = c.phone_e164
    WHERE c.business_id = ${businessId}::uuid AND ${inAudience}`;
}

export async function audienceBreakdown(
  db: Db,
  businessId: string,
  audience: AudienceSelection,
  category: ConsentCategory,
): Promise<Record<AudienceReason, number>> {
  const rows = await db.$queryRaw<{ reason: AudienceReason; n: number }[]>`
    SELECT ${reason(category)} AS reason, count(*)::int AS n ${from(businessId, audience)} GROUP BY 1`;
  const out: Record<AudienceReason, number> = {
    eligible: 0,
    suppressed: 0,
    opted_out: 0,
    no_consent: 0,
  };
  for (const r of rows) out[r.reason] = r.n;
  return out;
}

/** One page of the audience in id order (keyset pagination). */
export async function audiencePage(
  db: Db,
  businessId: string,
  audience: AudienceSelection,
  category: ConsentCategory,
  afterId: string | null,
  limit: number,
): Promise<AudienceRow[]> {
  const after = afterId ? Prisma.sql`AND c.id > ${afterId}::uuid` : Prisma.empty;
  return db.$queryRaw<AudienceRow[]>`
    SELECT c.id, c.phone_e164 AS "phoneE164", c.first_name AS "firstName",
           c.last_name AS "lastName", c.email, c.attributes, ${reason(category)} AS reason
    ${from(businessId, audience)} ${after}
    ORDER BY c.id LIMIT ${limit}`;
}

/** Eligible contacts per country (NULL when unknown), for the cost estimate. */
export async function eligibleByCountry(
  db: Db,
  businessId: string,
  audience: AudienceSelection,
  category: ConsentCategory,
): Promise<{ country: string | null; n: number }[]> {
  return db.$queryRaw<{ country: string | null; n: number }[]>`
    SELECT c.country_code AS country, count(*)::int AS n ${from(businessId, audience)}
      AND ${reason(category)} = 'eligible'
    GROUP BY 1`;
}
