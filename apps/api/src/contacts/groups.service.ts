import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@wa/db';
import type { ContactGroupDto, ContactGroupInput } from '@wa/shared';
import { AuditService } from '../audit/audit.service';
import type { AuthUser, RequestContext } from '../common/types';
import { PrismaService } from '../prisma/prisma.service';

type GroupWithCount = Prisma.ContactGroupGetPayload<{
  include: { _count: { select: { members: true } } };
}>;

function toGroupDto(g: GroupWithCount): ContactGroupDto {
  return {
    id: g.id,
    name: g.name,
    description: g.description,
    memberCount: g._count.members,
    createdAt: g.createdAt.toISOString(),
  };
}

const withCount = { _count: { select: { members: true } } } as const;

@Injectable()
export class GroupsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async list(businessId: string): Promise<ContactGroupDto[]> {
    const groups = await this.prisma.contactGroup.findMany({
      where: { businessId },
      include: withCount,
      orderBy: { name: 'asc' },
    });
    return groups.map(toGroupDto);
  }

  async get(businessId: string, id: string): Promise<ContactGroupDto> {
    const group = await this.prisma.contactGroup.findFirst({
      where: { id, businessId },
      include: withCount,
    });
    if (!group) throw new NotFoundException('Group not found');
    return toGroupDto(group);
  }

  async create(
    actor: AuthUser,
    input: ContactGroupInput,
    ctx: RequestContext,
  ): Promise<ContactGroupDto> {
    const group = await this.uniqueName(() =>
      this.prisma.contactGroup.create({
        data: {
          businessId: actor.businessId,
          name: input.name,
          description: input.description ?? null,
        },
        include: withCount,
      }),
    );
    await this.audit.record({
      action: 'group.create',
      businessId: actor.businessId,
      userId: actor.userId,
      entityType: 'contact_group',
      entityId: group.id,
      context: ctx,
    });
    return toGroupDto(group);
  }

  async update(
    actor: AuthUser,
    id: string,
    input: Partial<ContactGroupInput>,
    ctx: RequestContext,
  ): Promise<ContactGroupDto> {
    await this.get(actor.businessId, id);
    const group = await this.uniqueName(() =>
      this.prisma.contactGroup.update({ where: { id }, data: input, include: withCount }),
    );
    await this.audit.record({
      action: 'group.update',
      businessId: actor.businessId,
      userId: actor.userId,
      entityType: 'contact_group',
      entityId: id,
      context: ctx,
    });
    return toGroupDto(group);
  }

  /** Deletes the group only; its contacts are kept. */
  async remove(actor: AuthUser, id: string, ctx: RequestContext): Promise<void> {
    const { count } = await this.prisma.contactGroup.deleteMany({
      where: { id, businessId: actor.businessId },
    });
    if (count === 0) throw new NotFoundException('Group not found');
    await this.audit.record({
      action: 'group.delete',
      businessId: actor.businessId,
      userId: actor.userId,
      entityType: 'contact_group',
      entityId: id,
      context: ctx,
    });
  }

  /** Adds contacts that belong to this business; ids from other tenants are silently ignored. */
  async addMembers(
    actor: AuthUser,
    groupId: string,
    contactIds: string[],
  ): Promise<{ added: number; ignored: number }> {
    const { businessId } = actor;
    await this.get(businessId, groupId);
    const unique = [...new Set(contactIds)];
    const valid = await this.prisma.contact.findMany({
      where: { businessId, id: { in: unique } },
      select: { id: true },
    });
    const { count } = await this.prisma.contactGroupMember.createMany({
      data: valid.map((c) => ({ groupId, contactId: c.id, businessId })),
      skipDuplicates: true,
    });
    return { added: count, ignored: unique.length - valid.length };
  }

  async removeMembers(
    actor: AuthUser,
    groupId: string,
    contactIds: string[],
  ): Promise<{ removed: number }> {
    await this.get(actor.businessId, groupId);
    const { count } = await this.prisma.contactGroupMember.deleteMany({
      where: { groupId, businessId: actor.businessId, contactId: { in: contactIds } },
    });
    return { removed: count };
  }

  private async uniqueName<T>(op: () => Promise<T>): Promise<T> {
    try {
      return await op();
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
        throw new ConflictException({
          message: 'A group with this name already exists',
          fieldErrors: { name: ['A group with this name already exists'] },
        });
      }
      throw err;
    }
  }
}
