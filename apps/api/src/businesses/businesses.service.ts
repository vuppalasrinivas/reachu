import { Injectable, NotFoundException } from '@nestjs/common';
import type { BusinessDto, BusinessMemberDto, UpdateBusinessInput } from '@wa/shared';
import { AuditService } from '../audit/audit.service';
import type { AuthUser, RequestContext } from '../common/types';
import { toBusinessDto } from '../mappers';
import { PrismaService } from '../prisma/prisma.service';

/** All methods are scoped to the caller's active business: never accept a business id from input. */
@Injectable()
export class BusinessesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async getCurrent(businessId: string): Promise<BusinessDto> {
    const business = await this.prisma.business.findUnique({ where: { id: businessId } });
    if (!business) throw new NotFoundException('Business not found');
    return toBusinessDto(business);
  }

  async updateCurrent(
    actor: AuthUser,
    input: UpdateBusinessInput,
    ctx: RequestContext,
  ): Promise<BusinessDto> {
    const { phone, ...rest } = input;
    const business = await this.prisma.$transaction(async (tx) => {
      const updated = await tx.business.update({
        where: { id: actor.businessId },
        data: { ...rest, ...(phone !== undefined ? { phoneE164: phone } : {}) },
      });
      await this.audit.record(
        {
          action: 'business.update',
          businessId: actor.businessId,
          userId: actor.userId,
          entityType: 'business',
          entityId: actor.businessId,
          metadata: { fields: Object.keys(input) },
          context: ctx,
        },
        tx,
      );
      return updated;
    });
    return toBusinessDto(business);
  }

  async listMembers(businessId: string): Promise<BusinessMemberDto[]> {
    const members = await this.prisma.businessMember.findMany({
      where: { businessId },
      include: { user: { select: { id: true, email: true, fullName: true } } },
      orderBy: { createdAt: 'asc' },
    });
    return members.map((m) => ({
      id: m.id,
      role: m.role,
      joinedAt: m.createdAt.toISOString(),
      user: m.user,
    }));
  }
}
