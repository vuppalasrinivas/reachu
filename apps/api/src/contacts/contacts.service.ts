import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  ALL_CONSENT_CATEGORIES,
  consentColumns,
  notOptedOut,
  Prisma,
  type ConsentStatus,
} from '@wa/db';
import type {
  ContactDetailDto,
  ContactDto,
  ContactFilters,
  CreateContactInput,
  ListContactsQuery,
  Paginated,
  RecordConsentInput,
  UpdateContactInput,
} from '@wa/shared';
import { AuditService } from '../audit/audit.service';
import { PlansService } from '../plans/plans.service';
import { pageArgs, paginated } from '../common/pagination';
import type { AuthUser, RequestContext } from '../common/types';
import { requirePhone } from '../common/utils/phone';
import { PrismaService } from '../prisma/prisma.service';
import { contactInclude, toConsentDto, toContactDto } from './contact.mapper';

/** Consent source recorded when the system (not a person) changes consent. */
export const SYSTEM_SOURCES = {
  suppressionList: 'suppression_list',
  phoneChanged: 'phone_changed',
} as const;

/**
 * Every method is scoped to the caller's business: ids from the request are always
 * combined with `businessId` in the query, so another tenant's record behaves as missing.
 */
@Injectable()
export class ContactsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly plans: PlansService,
  ) {}

  where(businessId: string, f: ContactFilters): Prisma.ContactWhereInput {
    const where: Prisma.ContactWhereInput = { businessId };
    if (f.marketingConsent) where.marketingConsent = f.marketingConsent;
    if (f.utilityConsent) where.utilityConsent = f.utilityConsent;
    if (f.groupId) where.groups = { some: { groupId: f.groupId } };
    if (f.q) {
      const digits = f.q.replace(/\D/g, '');
      where.OR = [
        { firstName: { contains: f.q, mode: 'insensitive' } },
        { lastName: { contains: f.q, mode: 'insensitive' } },
        { email: { contains: f.q, mode: 'insensitive' } },
        ...(digits.length >= 3 ? [{ phoneE164: { contains: digits } }] : []),
      ];
    }
    return where;
  }

  async list(businessId: string, q: ListContactsQuery): Promise<Paginated<ContactDto>> {
    const where = this.where(businessId, q);
    const [total, rows] = await this.prisma.$transaction([
      this.prisma.contact.count({ where }),
      this.prisma.contact.findMany({
        where,
        include: contactInclude,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        ...pageArgs(q.page, q.pageSize),
      }),
    ]);
    return paginated(rows.map(toContactDto), total, q.page, q.pageSize);
  }

  async get(businessId: string, id: string): Promise<ContactDetailDto> {
    const contact = await this.prisma.contact.findFirst({
      where: { id, businessId },
      include: {
        ...contactInclude,
        consents: {
          orderBy: { recordedAt: 'desc' },
          include: { recordedBy: { select: { id: true, fullName: true } } },
        },
      },
    });
    if (!contact) throw new NotFoundException('Contact not found');
    const suppressed = await this.isSuppressed(businessId, contact.phoneE164);
    return { ...toContactDto(contact), consents: contact.consents.map(toConsentDto), suppressed };
  }

  async create(
    actor: AuthUser,
    input: CreateContactInput,
    ctx: RequestContext,
  ): Promise<ContactDto> {
    const { businessId, userId } = actor;
    const phone = requirePhone(input.phone, input.defaultCountry);
    await this.assertPhoneFree(businessId, phone.e164);
    if (input.groupIds?.length) await this.assertGroups(businessId, input.groupIds);
    await this.plans.assertCanAdd(businessId, 'contacts');

    const suppressed = await this.isSuppressed(businessId, phone.e164);
    if (suppressed && input.consent.status === 'opted_in') {
      throw new BadRequestException({
        message: 'This number is on your opt-out list',
        fieldErrors: {
          phone: [
            'This number is on your opt-out list. Remove it from the list first if the person has asked to hear from you again.',
          ],
        },
      });
    }
    // A suppressed number is opted out of everything; otherwise only the declared categories
    // are opted in and the rest stay unknown.
    const status: ConsentStatus = suppressed ? 'opted_out' : input.consent.status;
    const categories =
      status === 'opted_in'
        ? input.consent.categories!
        : status === 'opted_out'
          ? ALL_CONSENT_CATEGORIES
          : [];

    const contact = await this.prisma.$transaction(async (tx) => {
      const created = await tx.contact.create({
        data: {
          businessId,
          phoneE164: phone.e164,
          countryCode: phone.country,
          firstName: input.firstName ?? null,
          lastName: input.lastName ?? null,
          email: input.email ?? null,
          attributes: input.attributes ?? {},
          ...consentColumns(categories, status, new Date()),
          source: 'manual',
          ...(input.groupIds?.length
            ? { groups: { create: input.groupIds.map((groupId) => ({ groupId, businessId })) } }
            : {}),
        },
        include: contactInclude,
      });
      if (categories.length) {
        await tx.contactConsent.create({
          data: {
            businessId,
            contactId: created.id,
            status,
            categories,
            source: suppressed ? SYSTEM_SOURCES.suppressionList : input.consent.source!,
            proof: suppressed ? null : (input.consent.proof ?? null),
            recordedByUserId: userId,
          },
        });
      }
      await this.audit.record(
        {
          action: 'contact.create',
          businessId,
          userId,
          entityType: 'contact',
          entityId: created.id,
          context: ctx,
        },
        tx,
      );
      return created;
    });
    return toContactDto(contact);
  }

  /** Changing the number resets consent: consent was given for the old number. */
  async update(
    actor: AuthUser,
    id: string,
    input: UpdateContactInput,
    ctx: RequestContext,
  ): Promise<ContactDto> {
    const { businessId, userId } = actor;
    const existing = await this.prisma.contact.findFirst({ where: { id, businessId } });
    if (!existing) throw new NotFoundException('Contact not found');

    const data: Prisma.ContactUpdateInput = {};
    if (input.firstName !== undefined) data.firstName = input.firstName;
    if (input.lastName !== undefined) data.lastName = input.lastName;
    if (input.email !== undefined) data.email = input.email;
    if (input.attributes !== undefined) data.attributes = input.attributes;

    let consentReset: ConsentStatus | null = null;
    if (input.phone !== undefined) {
      const phone = requirePhone(input.phone, input.defaultCountry ?? existing.countryCode ?? 'IN');
      if (phone.e164 !== existing.phoneE164) {
        await this.assertPhoneFree(businessId, phone.e164);
        consentReset = (await this.isSuppressed(businessId, phone.e164)) ? 'opted_out' : 'unknown';
        Object.assign(data, {
          phoneE164: phone.e164,
          countryCode: phone.country,
          ...consentColumns(ALL_CONSENT_CATEGORIES, consentReset, new Date()),
        });
      }
    }

    const contact = await this.prisma.$transaction(async (tx) => {
      const updated = await tx.contact.update({ where: { id }, data, include: contactInclude });
      if (consentReset) {
        await tx.contactConsent.create({
          data: {
            businessId,
            contactId: id,
            status: consentReset,
            categories: ALL_CONSENT_CATEGORIES,
            source: SYSTEM_SOURCES.phoneChanged,
            recordedByUserId: userId,
          },
        });
      }
      await this.audit.record(
        {
          action: 'contact.update',
          businessId,
          userId,
          entityType: 'contact',
          entityId: id,
          metadata: { fields: Object.keys(input), consentReset: Boolean(consentReset) },
          context: ctx,
        },
        tx,
      );
      return updated;
    });
    return toContactDto(contact);
  }

  /**
   * Hard delete (right to erasure), with the inbox conversations of that phone. An opt-out
   * survives in the suppression list, which is keyed by phone.
   */
  async remove(actor: AuthUser, id: string, ctx: RequestContext): Promise<void> {
    const contact = await this.prisma.contact.findFirst({
      where: { id, businessId: actor.businessId },
      select: { phoneE164: true },
    });
    if (!contact) throw new NotFoundException('Contact not found');
    await this.prisma.$transaction([
      this.prisma.contact.deleteMany({ where: { id, businessId: actor.businessId } }),
      this.prisma.conversation.deleteMany({
        where: { businessId: actor.businessId, phoneE164: contact.phoneE164 },
      }),
    ]);
    await this.audit.record({
      action: 'contact.delete',
      businessId: actor.businessId,
      userId: actor.userId,
      entityType: 'contact',
      entityId: id,
      context: ctx,
    });
  }

  /**
   * Appends to the consent history for the chosen categories. Opting out of every category
   * adds the number to the suppression list; opting out of one leaves the other untouched.
   * A newly confirmed opt-in removes the number from the list (the business has fresh
   * evidence of consent); categories it does not cover keep their status.
   */
  async recordConsent(
    actor: AuthUser,
    id: string,
    input: RecordConsentInput,
    ctx: RequestContext,
  ): Promise<ContactDetailDto> {
    const { businessId, userId } = actor;
    const contact = await this.prisma.contact.findFirst({ where: { id, businessId } });
    if (!contact) throw new NotFoundException('Contact not found');

    await this.prisma.$transaction(async (tx) => {
      await tx.contactConsent.create({
        data: {
          businessId,
          contactId: id,
          status: input.status,
          categories: input.categories,
          source: input.source,
          proof: input.proof ?? null,
          recordedByUserId: userId,
        },
      });
      const updated = await tx.contact.update({
        where: { id },
        data: consentColumns(input.categories, input.status, new Date()),
      });
      if (input.status === 'opted_out') {
        if (notOptedOut(updated).length === 0) await this.suppress(tx, actor, contact.phoneE164);
      } else {
        await tx.suppressionEntry.deleteMany({
          where: { businessId, phoneE164: contact.phoneE164 },
        });
      }
      await this.audit.record(
        {
          action: input.status === 'opted_out' ? 'contact.opt_out' : 'contact.opt_in',
          businessId,
          userId,
          entityType: 'contact',
          entityId: id,
          metadata: { source: input.source, categories: input.categories },
          context: ctx,
        },
        tx,
      );
    });
    return this.get(businessId, id);
  }

  /** Puts a number on the opt-out list (no-op if it is already there). */
  private async suppress(
    tx: Prisma.TransactionClient,
    { businessId, userId }: AuthUser,
    phoneE164: string,
  ): Promise<void> {
    await tx.suppressionEntry.upsert({
      where: { businessId_phoneE164: { businessId, phoneE164 } },
      update: {},
      create: { businessId, phoneE164, reason: 'manual', createdByUserId: userId },
    });
  }

  /** Yields contacts in batches for streaming export (keyset pagination on id). */
  async *iterate(businessId: string, filters: ContactFilters, batchSize = 1000) {
    const where = this.where(businessId, filters);
    let cursor: string | undefined;
    for (;;) {
      const batch = await this.prisma.contact.findMany({
        where,
        include: contactInclude,
        orderBy: { id: 'asc' },
        take: batchSize,
        ...(cursor ? { skip: 1, cursor: { id: cursor } } : {}),
      });
      if (batch.length === 0) return;
      yield batch.map(toContactDto);
      cursor = batch[batch.length - 1]!.id;
      if (batch.length < batchSize) return;
    }
  }

  async isSuppressed(businessId: string, phoneE164: string): Promise<boolean> {
    const entry = await this.prisma.suppressionEntry.findUnique({
      where: { businessId_phoneE164: { businessId, phoneE164 } },
      select: { id: true },
    });
    return Boolean(entry);
  }

  private async assertPhoneFree(businessId: string, phoneE164: string): Promise<void> {
    const clash = await this.prisma.contact.findUnique({
      where: { businessId_phoneE164: { businessId, phoneE164 } },
      select: { id: true },
    });
    if (clash) {
      throw new ConflictException({
        message: 'This number is already in your contacts',
        fieldErrors: { phone: ['This number is already in your contacts'] },
      });
    }
  }

  private async assertGroups(businessId: string, groupIds: string[]): Promise<void> {
    const unique = [...new Set(groupIds)];
    const found = await this.prisma.contactGroup.count({
      where: { businessId, id: { in: unique } },
    });
    if (found !== unique.length) throw new BadRequestException('One or more groups were not found');
  }
}
