import {
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  UnauthorizedException,
  BadRequestException,
} from '@nestjs/common';
import type {
  AuthSessionDto,
  EmailJob,
  ForgotPasswordInput,
  LoginInput,
  RegisterInput,
  ResetPasswordInput,
  VerifyEmailInput,
} from '@wa/shared';
import type { Queue } from 'bullmq';
import { randomBytes } from 'node:crypto';
import { ENV } from '../config/config.module';
import type { Env } from '../config/env';
import { AuditService } from '../audit/audit.service';
import type { AuthUser, RequestContext } from '../common/types';
import { generateToken, sha256 } from '../common/utils/crypto';
import { toBusinessDto, toUserDto } from '../mappers';
import { isPlatformAdmin } from '../platform/platform.module';
import { PrismaService } from '../prisma/prisma.service';
import { EMAIL_QUEUE } from '../queue/queue.module';
import type { IssuedTokens } from './cookies';
import { PasswordService } from './password.service';
import { SessionService } from './session.service';

export type AuthResult = { session: AuthSessionDto; tokens: IssuedTokens };

@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly passwords: PasswordService,
    private readonly sessions: SessionService,
    private readonly audit: AuditService,
    @Inject(EMAIL_QUEUE) private readonly emailQueue: Queue<EmailJob>,
    @Inject(ENV) private readonly env: Env,
  ) {}

  /** Creates the user, their business and the owner membership atomically. */
  async register(input: RegisterInput, ctx: RequestContext): Promise<AuthResult> {
    const existing = await this.prisma.user.findUnique({ where: { email: input.email } });
    if (existing) throw new ConflictException('An account with this email already exists');

    const passwordHash = await this.passwords.hash(input.password);
    const { user, business } = await this.prisma.$transaction(async (tx) => {
      const user = await tx.user.create({
        data: {
          email: input.email,
          passwordHash,
          fullName: input.fullName,
          phoneE164: input.phone,
          lastLoginAt: new Date(),
        },
      });
      const business = await tx.business.create({
        data: {
          name: input.businessName,
          slug: slugify(input.businessName),
          category: input.businessCategory,
          phoneE164: input.phone,
          email: input.email,
          members: { create: { userId: user.id, role: 'owner' } },
        },
      });
      await this.audit.record(
        { action: 'auth.register', businessId: business.id, userId: user.id, context: ctx },
        tx,
      );
      return { user, business };
    });

    await this.sendVerificationEmail(user, ctx, business.id);
    const tokens = await this.sessions.create(
      { userId: user.id, businessId: business.id, role: 'owner' },
      ctx,
    );
    return {
      session: { user: toUserDto(user), business: toBusinessDto(business), role: 'owner' },
      tokens,
    };
  }

  async login(input: LoginInput, ctx: RequestContext): Promise<AuthResult> {
    const user = await this.prisma.user.findUnique({
      where: { email: input.email },
      include: {
        memberships: { include: { business: true }, orderBy: { createdAt: 'asc' }, take: 1 },
      },
    });

    if (!user) {
      await this.passwords.verifyDummy(input.password);
      throw new UnauthorizedException('Invalid email or password');
    }
    if (!(await this.passwords.verify(user.passwordHash, input.password))) {
      await this.audit.record({ action: 'auth.login_failed', userId: user.id, context: ctx });
      throw new UnauthorizedException('Invalid email or password');
    }

    const membership = user.memberships[0];
    if (!membership) throw new ForbiddenException('This account is not linked to any business');

    const tokens = await this.sessions.create(
      { userId: user.id, businessId: membership.businessId, role: membership.role },
      ctx,
    );
    await this.prisma.user.update({ where: { id: user.id }, data: { lastLoginAt: new Date() } });
    await this.audit.record({
      action: 'auth.login',
      businessId: membership.businessId,
      userId: user.id,
      context: ctx,
    });

    return {
      session: {
        user: toUserDto(user),
        business: toBusinessDto(membership.business),
        role: membership.role,
      },
      tokens,
    };
  }

  async refresh(refreshToken: string | undefined): Promise<AuthResult> {
    if (!refreshToken) throw new UnauthorizedException('Session expired');
    const rotated = await this.sessions.rotate(refreshToken);
    const session = await this.getSession(rotated);
    return { session, tokens: rotated };
  }

  async logout(refreshToken: string | undefined, ctx: RequestContext): Promise<void> {
    if (!refreshToken) return;
    const userId = await this.sessions.revokeByToken(refreshToken);
    if (userId) await this.audit.record({ action: 'auth.logout', userId, context: ctx });
  }

  /** Always resolves, whether or not the email exists, so accounts cannot be enumerated. */
  async forgotPassword(input: ForgotPasswordInput, ctx: RequestContext): Promise<void> {
    const user = await this.prisma.user.findUnique({ where: { email: input.email } });
    if (!user) return;

    const token = generateToken();
    const ttl = this.env.PASSWORD_RESET_TTL_MINUTES;
    await this.prisma.$transaction([
      // Only the most recent link stays valid.
      this.prisma.passwordResetToken.deleteMany({ where: { userId: user.id, usedAt: null } }),
      this.prisma.passwordResetToken.create({
        data: {
          userId: user.id,
          tokenHash: sha256(token),
          expiresAt: new Date(Date.now() + ttl * 60_000),
        },
      }),
    ]);

    const resetUrl = new URL('/reset-password', this.env.WEB_APP_URL);
    resetUrl.searchParams.set('token', token);
    await this.emailQueue.add('password-reset', {
      template: 'password-reset',
      to: user.email,
      data: { fullName: user.fullName, resetUrl: resetUrl.toString(), expiresInMinutes: ttl },
    });
    await this.audit.record({
      action: 'auth.password_reset_requested',
      userId: user.id,
      context: ctx,
    });
  }

  /** Sets a new password, consumes the token and signs the user out everywhere. */
  async resetPassword(input: ResetPasswordInput, ctx: RequestContext): Promise<void> {
    const tokenHash = sha256(input.token);
    const record = await this.prisma.passwordResetToken.findUnique({ where: { tokenHash } });
    if (!record || record.usedAt || record.expiresAt <= new Date()) {
      throw new BadRequestException('This reset link is invalid or has expired');
    }

    const passwordHash = await this.passwords.hash(input.password);
    await this.prisma.$transaction(async (tx) => {
      const { count } = await tx.passwordResetToken.updateMany({
        where: { id: record.id, usedAt: null },
        data: { usedAt: new Date() },
      });
      if (count === 0) throw new BadRequestException('This reset link is invalid or has expired');
      await tx.user.update({ where: { id: record.userId }, data: { passwordHash } });
      await tx.userSession.updateMany({
        where: { userId: record.userId, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      await this.audit.record(
        { action: 'auth.password_reset', userId: record.userId, context: ctx },
        tx,
      );
    });
  }

  /** Marks the email as verified and consumes the link. */
  async verifyEmail(input: VerifyEmailInput, ctx: RequestContext): Promise<void> {
    const record = await this.prisma.emailVerificationToken.findUnique({
      where: { tokenHash: sha256(input.token) },
    });
    if (!record || record.usedAt || record.expiresAt <= new Date()) {
      throw new BadRequestException('This verification link is invalid or has expired');
    }

    await this.prisma.$transaction(async (tx) => {
      const { count } = await tx.emailVerificationToken.updateMany({
        where: { id: record.id, usedAt: null },
        data: { usedAt: new Date() },
      });
      if (count === 0) {
        throw new BadRequestException('This verification link is invalid or has expired');
      }
      await tx.user.updateMany({
        where: { id: record.userId, emailVerifiedAt: null },
        data: { emailVerifiedAt: new Date() },
      });
      await this.audit.record(
        { action: 'auth.email_verified', userId: record.userId, context: ctx },
        tx,
      );
    });
  }

  async resendVerification(actor: AuthUser, ctx: RequestContext): Promise<void> {
    const user = await this.prisma.user.findUniqueOrThrow({ where: { id: actor.userId } });
    if (user.emailVerifiedAt) throw new ConflictException('Your email is already verified');
    await this.sendVerificationEmail(user, ctx, actor.businessId);
  }

  /** Issues a new verification link (invalidating earlier ones) and queues the email. */
  private async sendVerificationEmail(
    user: { id: string; email: string; fullName: string },
    ctx: RequestContext,
    businessId?: string,
  ): Promise<void> {
    const token = generateToken();
    const ttl = this.env.EMAIL_VERIFICATION_TTL_HOURS;
    await this.prisma.$transaction([
      this.prisma.emailVerificationToken.deleteMany({ where: { userId: user.id, usedAt: null } }),
      this.prisma.emailVerificationToken.create({
        data: {
          userId: user.id,
          tokenHash: sha256(token),
          expiresAt: new Date(Date.now() + ttl * 3_600_000),
        },
      }),
    ]);

    const verifyUrl = new URL('/verify-email', this.env.WEB_APP_URL);
    verifyUrl.searchParams.set('token', token);
    await this.emailQueue.add('verify-email', {
      template: 'verify-email',
      to: user.email,
      data: { fullName: user.fullName, verifyUrl: verifyUrl.toString(), expiresInHours: ttl },
    });
    await this.audit.record({
      action: 'auth.verification_email_sent',
      userId: user.id,
      businessId,
      context: ctx,
    });
  }

  async getSession(user: Pick<AuthUser, 'userId' | 'businessId'>): Promise<AuthSessionDto> {
    const membership = await this.prisma.businessMember.findUnique({
      where: { businessId_userId: { businessId: user.businessId, userId: user.userId } },
      include: { user: true, business: true },
    });
    if (!membership) throw new UnauthorizedException('Session expired');
    return {
      user: toUserDto(membership.user),
      business: toBusinessDto(membership.business),
      role: membership.role,
      platformAdmin: isPlatformAdmin(this.env, membership.user.email),
    };
  }
}

function slugify(name: string): string {
  const base = name
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
  return `${base || 'business'}-${randomBytes(3).toString('hex')}`;
}
