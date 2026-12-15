import { BadRequestException, Injectable } from '@nestjs/common';
import type { ChangePasswordInput, UpdateProfileInput, UserDto } from '@wa/shared';
import { AuditService } from '../audit/audit.service';
import { PasswordService } from '../auth/password.service';
import type { AuthUser, RequestContext } from '../common/types';
import { toUserDto } from '../mappers';
import { PrismaService } from '../prisma/prisma.service';

@Injectable()
export class UsersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly passwords: PasswordService,
    private readonly audit: AuditService,
  ) {}

  async updateProfile(
    actor: AuthUser,
    input: UpdateProfileInput,
    ctx: RequestContext,
  ): Promise<UserDto> {
    const user = await this.prisma.user.update({
      where: { id: actor.userId },
      data: { fullName: input.fullName, phoneE164: input.phone },
    });
    await this.audit.record({
      action: 'user.update_profile',
      businessId: actor.businessId,
      userId: actor.userId,
      context: ctx,
    });
    return toUserDto(user);
  }

  /** Changes the password and signs out every other session (this one stays signed in). */
  async changePassword(
    actor: AuthUser,
    input: ChangePasswordInput,
    ctx: RequestContext,
  ): Promise<void> {
    const user = await this.prisma.user.findUniqueOrThrow({ where: { id: actor.userId } });
    if (!(await this.passwords.verify(user.passwordHash, input.currentPassword))) {
      throw new BadRequestException({
        message: 'Your current password is incorrect',
        fieldErrors: { currentPassword: ['Your current password is incorrect'] },
      });
    }
    const passwordHash = await this.passwords.hash(input.newPassword);
    await this.prisma.$transaction(async (tx) => {
      await tx.user.update({ where: { id: user.id }, data: { passwordHash } });
      await tx.userSession.updateMany({
        where: { userId: user.id, revokedAt: null, id: { not: actor.sessionId } },
        data: { revokedAt: new Date() },
      });
      await this.audit.record(
        {
          action: 'user.password_change',
          businessId: actor.businessId,
          userId: user.id,
          context: ctx,
        },
        tx,
      );
    });
  }
}
