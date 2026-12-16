import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  ROLE_RANK,
  type AcceptInviteInput,
  type AuthSessionDto,
  type ChangeRoleInput,
  type EmailJob,
  type InviteMemberInput,
  type InvitePreviewDto,
  type TeamDto,
  type TeamInviteDto,
} from '@wa/shared';
import type { Queue } from 'bullmq';
import { AuditService } from '../audit/audit.service';
import type { IssuedTokens } from '../auth/cookies';
import { PasswordService } from '../auth/password.service';
import { SessionService } from '../auth/session.service';
import type { AuthUser, RequestContext } from '../common/types';
import { generateToken, sha256 } from '../common/utils/crypto';
import { ENV } from '../config/config.module';
import type { Env } from '../config/env';
import { toBusinessDto, toUserDto } from '../mappers';
import { PrismaService } from '../prisma/prisma.service';
import { EMAIL_QUEUE } from '../queue/queue.module';

export const INVITE_TTL_DAYS = 7;
const INVALID_LINK = 'This invitation link is invalid or has expired. Ask for a new invitation.';

/**
 * Team members and invitations of the caller's business.
 *
 * - Owners invite admins or members; admins invite members. There is one owner.
 * - Only the owner changes roles. Owners remove anyone but themselves; admins remove members.
 * - A login belongs to one business for now, so an email that already has a business cannot be
 *   invited. A former member (no business left) can be invited again: accepting sets a new
 *   password, which the emailed link proves they may do.
 */
@Injectable()
export class TeamService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly passwords: PasswordService,
    private readonly sessions: SessionService,
    @Inject(EMAIL_QUEUE) private readonly emailQueue: Queue<EmailJob>,
    @Inject(ENV) private readonly env: Env,
  ) {}

  async list(businessId: string): Promise<TeamDto> {
    const [members, invites] = await Promise.all([
      this.prisma.businessMember.findMany({
        where: { businessId },
        include: { user: { select: { id: true, email: true, fullName: true } } },
        orderBy: { createdAt: 'asc' },
      }),
      this.prisma.businessInvite.findMany({
        where: { businessId, acceptedAt: null, expiresAt: { gt: new Date() } },
        include: { invitedBy: { select: { fullName: true } } },
        orderBy: { createdAt: 'asc' },
      }),
    ]);
    return {
      members: members.map((m) => ({
        id: m.id,
        role: m.role,
        joinedAt: m.createdAt.toISOString(),
        user: m.user,
      })),
      invites: invites.map((i): TeamInviteDto => ({
        id: i.id,
        email: i.email,
        role: i.role,
        invitedBy: i.invitedBy?.fullName ?? null,
        expiresAt: i.expiresAt.toISOString(),
        createdAt: i.createdAt.toISOString(),
      })),
    };
  }

  /** Inviting the same email again replaces the earlier invitation (a fresh link). */
  async invite(actor: AuthUser, input: InviteMemberInput, ctx: RequestContext): Promise<TeamDto> {
    if (ROLE_RANK[input.role] >= ROLE_RANK[actor.role]) {
      throw new ForbiddenException('Only the owner can invite admins.');
    }
    const existing = await this.prisma.user.findUnique({
      where: { email: input.email },
      select: { memberships: { select: { businessId: true } } },
    });
    if (existing?.memberships.some((m) => m.businessId === actor.businessId)) {
      throw new ConflictException('This person is already on your team.');
    }
    if (existing?.memberships.length) {
      throw new ConflictException(
        'This email already has a Reachu account for another business. For now an account belongs to one business, so ask them for a different email.',
      );
    }

    const token = generateToken();
    const expiresAt = new Date(Date.now() + INVITE_TTL_DAYS * 86_400_000);
    const { invite, business, inviter } = await this.prisma.$transaction(async (tx) => {
      await tx.businessInvite.deleteMany({
        where: { businessId: actor.businessId, email: input.email, acceptedAt: null },
      });
      const invite = await tx.businessInvite.create({
        data: {
          businessId: actor.businessId,
          email: input.email,
          role: input.role,
          tokenHash: sha256(token),
          invitedById: actor.userId,
          expiresAt,
        },
      });
      await this.audit.record(
        {
          action: 'business.member_invited',
          businessId: actor.businessId,
          userId: actor.userId,
          entityType: 'invite',
          entityId: invite.id,
          metadata: { email: input.email, role: input.role },
          context: ctx,
        },
        tx,
      );
      const business = await tx.business.findUniqueOrThrow({
        where: { id: actor.businessId },
        select: { name: true },
      });
      const inviter = await tx.user.findUniqueOrThrow({
        where: { id: actor.userId },
        select: { fullName: true },
      });
      return { invite, business, inviter };
    });

    const acceptUrl = new URL('/accept-invite', this.env.WEB_APP_URL);
    acceptUrl.searchParams.set('token', token);
    await this.emailQueue.add('invite', {
      template: 'invite',
      to: invite.email,
      data: {
        inviterName: inviter.fullName,
        businessName: business.name,
        role: invite.role,
        acceptUrl: acceptUrl.toString(),
        expiresInDays: INVITE_TTL_DAYS,
      },
    });
    return this.list(actor.businessId);
  }

  async revokeInvite(actor: AuthUser, inviteId: string, ctx: RequestContext): Promise<TeamDto> {
    const { count } = await this.prisma.businessInvite.deleteMany({
      where: { id: inviteId, businessId: actor.businessId, acceptedAt: null },
    });
    if (!count) throw new NotFoundException('Invitation not found');
    await this.audit.record({
      action: 'business.invite_revoked',
      businessId: actor.businessId,
      userId: actor.userId,
      entityType: 'invite',
      entityId: inviteId,
      context: ctx,
    });
    return this.list(actor.businessId);
  }

  async changeRole(
    actor: AuthUser,
    memberId: string,
    input: ChangeRoleInput,
    ctx: RequestContext,
  ): Promise<TeamDto> {
    const member = await this.memberToManage(actor, memberId);
    if (ROLE_RANK[input.role] >= ROLE_RANK[actor.role]) {
      throw new ForbiddenException('Only the owner can make someone an admin.');
    }
    if (member.role !== input.role) {
      await this.prisma.$transaction(async (tx) => {
        await tx.businessMember.update({ where: { id: member.id }, data: { role: input.role } });
        await this.audit.record(
          {
            action: 'business.member_role_changed',
            businessId: actor.businessId,
            userId: actor.userId,
            entityType: 'user',
            entityId: member.userId,
            metadata: { from: member.role, to: input.role },
            context: ctx,
          },
          tx,
        );
      });
    }
    return this.list(actor.businessId);
  }

  /** Signs the person out of this business at once; their account stays for the audit trail. */
  async remove(actor: AuthUser, memberId: string, ctx: RequestContext): Promise<TeamDto> {
    const member = await this.memberToManage(actor, memberId);
    await this.prisma.$transaction(async (tx) => {
      await tx.businessMember.delete({ where: { id: member.id } });
      await tx.userSession.updateMany({
        where: { userId: member.userId, businessId: actor.businessId, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      await this.audit.record(
        {
          action: 'business.member_removed',
          businessId: actor.businessId,
          userId: actor.userId,
          entityType: 'user',
          entityId: member.userId,
          metadata: { role: member.role },
          context: ctx,
        },
        tx,
      );
    });
    return this.list(actor.businessId);
  }

  async preview(token: string): Promise<InvitePreviewDto> {
    const invite = await this.findUsable(token);
    return {
      businessName: invite.business.name,
      email: invite.email,
      role: invite.role,
      inviterName: invite.invitedBy?.fullName ?? null,
    };
  }

  /** Creates the account (or sets a former member's new password), joins and signs in. */
  async accept(
    input: AcceptInviteInput,
    ctx: RequestContext,
  ): Promise<{ session: AuthSessionDto; tokens: IssuedTokens }> {
    const invite = await this.findUsable(input.token);
    const passwordHash = await this.passwords.hash(input.password);
    const now = new Date();

    const { user, membership } = await this.prisma.$transaction(async (tx) => {
      // Claim the invitation first so a double submit cannot join twice.
      const { count } = await tx.businessInvite.updateMany({
        where: { id: invite.id, acceptedAt: null, expiresAt: { gt: now } },
        data: { acceptedAt: now },
      });
      if (!count) throw new BadRequestException(INVALID_LINK);

      const existing = await tx.user.findUnique({
        where: { email: invite.email },
        select: { id: true, _count: { select: { memberships: true } } },
      });
      if (existing?._count.memberships) {
        throw new ConflictException(
          'This email already has a Reachu account for another business. Log in with it instead.',
        );
      }
      const user = existing
        ? await tx.user.update({
            where: { id: existing.id },
            data: {
              passwordHash,
              fullName: input.fullName,
              emailVerifiedAt: now,
              lastLoginAt: now,
            },
          })
        : await tx.user.create({
            data: {
              email: invite.email,
              passwordHash,
              fullName: input.fullName,
              // The emailed link proves the address.
              emailVerifiedAt: now,
              lastLoginAt: now,
            },
          });
      if (existing) {
        await tx.userSession.updateMany({
          where: { userId: user.id, revokedAt: null },
          data: { revokedAt: now },
        });
      }
      const membership = await tx.businessMember.create({
        data: { businessId: invite.businessId, userId: user.id, role: invite.role },
        include: { business: true },
      });
      await this.audit.record(
        {
          action: 'business.invite_accepted',
          businessId: invite.businessId,
          userId: user.id,
          entityType: 'invite',
          entityId: invite.id,
          metadata: { role: invite.role },
          context: ctx,
        },
        tx,
      );
      return { user, membership };
    });

    const tokens = await this.sessions.create(
      { userId: user.id, businessId: membership.businessId, role: membership.role },
      ctx,
    );
    return {
      session: {
        user: toUserDto(user),
        business: toBusinessDto(membership.business),
        role: membership.role,
      },
      tokens,
    };
  }

  private async findUsable(token: string) {
    const invite = await this.prisma.businessInvite.findUnique({
      where: { tokenHash: sha256(token) },
      include: { business: { select: { name: true } }, invitedBy: { select: { fullName: true } } },
    });
    if (!invite || invite.acceptedAt || invite.expiresAt <= new Date()) {
      throw new BadRequestException(INVALID_LINK);
    }
    return invite;
  }

  /** The member, if the actor may change or remove them. */
  private async memberToManage(actor: AuthUser, memberId: string) {
    const member = await this.prisma.businessMember.findFirst({
      where: { id: memberId, businessId: actor.businessId },
    });
    if (!member) throw new NotFoundException('Team member not found');
    if (member.userId === actor.userId) {
      throw new ForbiddenException('You cannot change or remove yourself.');
    }
    if (ROLE_RANK[member.role] >= ROLE_RANK[actor.role]) {
      throw new ForbiddenException('You do not have permission to manage this team member.');
    }
    return member;
  }
}
