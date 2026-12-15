import { Injectable, NotFoundException } from '@nestjs/common';
import { consentColumns, notOptedOut, type Prisma, type SuppressionEntry } from '@wa/db';
import type { AddSuppressionInput, Paginated, SuppressionEntryDto } from '@wa/shared';
import { AuditService } from '../audit/audit.service';
import { pageArgs, paginated } from '../common/pagination';
import type { AuthUser, RequestContext } from '../common/types';
import { requirePhone } from '../common/utils/phone';
import { PrismaService } from '../prisma/prisma.service';
import { SYSTEM_SOURCES } from './contacts.service';

function toDto(e: SuppressionEntry): SuppressionEntryDto {
  return {
    id: e.id,
    phone: e.phoneE164,
    reason: e.reason,
    note: e.note,
    createdAt: e.createdAt.toISOString(),
  };
}

/** The opt-out list. Campaign sending (phase 4) must check it for every recipient. */
@Injectable()
export class SuppressionService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async list(
    businessId: string,
    q: { page: number; pageSize: number; q?: string },
  ): Promise<Paginated<SuppressionEntryDto>> {
    const digits = q.q?.replace(/\D/g, '');
    const where: Prisma.SuppressionEntryWhereInput = {
      businessId,
      ...(digits ? { phoneE164: { contains: digits } } : {}),
    };
    const [total, rows] = await this.prisma.$transaction([
      this.prisma.suppressionEntry.count({ where }),
      this.prisma.suppressionEntry.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        ...pageArgs(q.page, q.pageSize),
      }),
    ]);
    return paginated(rows.map(toDto), total, q.page, q.pageSize);
  }

  /** Adds a number and marks a matching contact as opted out. Idempotent. */
  async add(
    actor: AuthUser,
    input: AddSuppressionInput,
    ctx: RequestContext,
  ): Promise<SuppressionEntryDto> {
    const { businessId, userId } = actor;
    const { e164 } = requirePhone(input.phone, input.defaultCountry);
    const entry = await this.prisma.$transaction(async (tx) => {
      const entry = await tx.suppressionEntry.upsert({
        where: { businessId_phoneE164: { businessId, phoneE164: e164 } },
        update: {},
        create: {
          businessId,
          phoneE164: e164,
          reason: 'manual',
          note: input.note ?? null,
          createdByUserId: userId,
        },
      });
      const contact = await tx.contact.findUnique({
        where: { businessId_phoneE164: { businessId, phoneE164: e164 } },
      });
      const withdrawn = contact ? notOptedOut(contact) : [];
      if (contact && withdrawn.length) {
        await tx.contact.update({
          where: { id: contact.id },
          data: consentColumns(withdrawn, 'opted_out', new Date()),
        });
        await tx.contactConsent.create({
          data: {
            businessId,
            contactId: contact.id,
            status: 'opted_out',
            categories: withdrawn,
            source: SYSTEM_SOURCES.suppressionList,
            proof: input.note ?? null,
            recordedByUserId: userId,
          },
        });
      }
      await this.audit.record(
        {
          action: 'suppression.add',
          businessId,
          userId,
          entityType: 'suppression',
          entityId: entry.id,
          context: ctx,
        },
        tx,
      );
      return entry;
    });
    return toDto(entry);
  }

  /**
   * Removes a number from the list. The matching contact stays opted out until new
   * consent is recorded on it.
   */
  async remove(actor: AuthUser, id: string, ctx: RequestContext): Promise<void> {
    const { count } = await this.prisma.suppressionEntry.deleteMany({
      where: { id, businessId: actor.businessId },
    });
    if (count === 0) throw new NotFoundException('Entry not found');
    await this.audit.record({
      action: 'suppression.remove',
      businessId: actor.businessId,
      userId: actor.userId,
      entityType: 'suppression',
      entityId: id,
      context: ctx,
    });
  }
}
