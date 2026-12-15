import type { Contact, ContactConsent, ContactGroup, ContactGroupMember } from '@wa/db';
import type { ContactConsentDto, ContactDto } from '@wa/shared';

export const contactInclude = {
  groups: { include: { group: { select: { id: true, name: true } } } },
} as const;

type ContactWithGroups = Contact & {
  groups: (ContactGroupMember & { group: Pick<ContactGroup, 'id' | 'name'> })[];
};

export function toContactDto(c: ContactWithGroups): ContactDto {
  return {
    id: c.id,
    phone: c.phoneE164,
    countryCode: c.countryCode,
    firstName: c.firstName,
    lastName: c.lastName,
    email: c.email,
    attributes: (c.attributes ?? {}) as Record<string, string>,
    consent: {
      marketing: {
        status: c.marketingConsent,
        updatedAt: c.marketingConsentAt?.toISOString() ?? null,
      },
      utility: { status: c.utilityConsent, updatedAt: c.utilityConsentAt?.toISOString() ?? null },
    },
    source: c.source,
    groups: c.groups.map((g) => g.group),
    createdAt: c.createdAt.toISOString(),
    updatedAt: c.updatedAt.toISOString(),
  };
}

export function toConsentDto(
  c: ContactConsent & { recordedBy: { id: string; fullName: string } | null },
): ContactConsentDto {
  return {
    id: c.id,
    status: c.status,
    categories: c.categories,
    source: c.source,
    proof: c.proof,
    recordedAt: c.recordedAt.toISOString(),
    recordedBy: c.recordedBy,
  };
}
