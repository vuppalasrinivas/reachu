import { Inject, Injectable, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import type { MemberRole } from '@wa/shared';
import { ENV } from '../config/config.module';
import type { Env } from '../config/env';
import { generateToken, sha256 } from '../common/utils/crypto';
import type { AccessTokenClaims, RequestContext } from '../common/types';
import { PrismaService } from '../prisma/prisma.service';
import type { IssuedTokens } from './cookies';

/**
 * A rotated refresh token presented again within this window is treated as a benign race
 * (two tabs refreshing at once) and rejected without revoking the session.
 */
const REUSE_GRACE_MS = 20_000;

export interface SessionSubject {
  userId: string;
  businessId: string;
  role: MemberRole;
}

@Injectable()
export class SessionService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly jwt: JwtService,
    @Inject(ENV) private readonly env: Env,
  ) {}

  async create(subject: SessionSubject, ctx: RequestContext): Promise<IssuedTokens> {
    const refreshToken = generateToken();
    const session = await this.prisma.userSession.create({
      data: {
        userId: subject.userId,
        businessId: subject.businessId,
        refreshTokenHash: sha256(refreshToken),
        userAgent: ctx.userAgent,
        ip: ctx.ip,
        expiresAt: new Date(Date.now() + this.env.REFRESH_TOKEN_TTL_DAYS * 86_400_000),
      },
    });
    return { refreshToken, accessToken: await this.signAccess(subject, session.id) };
  }

  /**
   * Rotates a refresh token. Presenting an already-rotated token outside the grace window
   * is treated as theft: the whole session is revoked.
   */
  async rotate(refreshToken: string): Promise<IssuedTokens & SessionSubject> {
    const hash = sha256(refreshToken);
    const session = await this.prisma.userSession.findUnique({ where: { refreshTokenHash: hash } });

    if (!session) {
      const reused = await this.prisma.userSession.findFirst({
        where: { previousTokenHash: hash, revokedAt: null },
      });
      if (reused && Date.now() - reused.lastUsedAt.getTime() > REUSE_GRACE_MS) {
        await this.prisma.userSession.update({
          where: { id: reused.id },
          data: { revokedAt: new Date() },
        });
      }
      throw new UnauthorizedException('Session expired');
    }

    if (session.revokedAt || session.expiresAt <= new Date()) {
      throw new UnauthorizedException('Session expired');
    }

    // Membership may have been removed since the session started.
    const membership = await this.prisma.businessMember.findUnique({
      where: { businessId_userId: { businessId: session.businessId, userId: session.userId } },
    });
    if (!membership) {
      await this.revokeById(session.id);
      throw new UnauthorizedException('Session expired');
    }

    const next = generateToken();
    // Conditional update so two concurrent refreshes cannot both succeed.
    const { count } = await this.prisma.userSession.updateMany({
      where: { id: session.id, refreshTokenHash: hash, revokedAt: null },
      data: { refreshTokenHash: sha256(next), previousTokenHash: hash, lastUsedAt: new Date() },
    });
    if (count === 0) throw new UnauthorizedException('Session expired');

    const subject = {
      userId: session.userId,
      businessId: session.businessId,
      role: membership.role,
    };
    return {
      ...subject,
      refreshToken: next,
      accessToken: await this.signAccess(subject, session.id),
    };
  }

  /** Revokes the session owning this refresh token, if any. Returns the session's user id. */
  async revokeByToken(refreshToken: string): Promise<string | undefined> {
    const session = await this.prisma.userSession.findUnique({
      where: { refreshTokenHash: sha256(refreshToken) },
    });
    if (!session) return undefined;
    await this.revokeById(session.id);
    return session.userId;
  }

  private async revokeById(id: string): Promise<void> {
    await this.prisma.userSession.updateMany({
      where: { id, revokedAt: null },
      data: { revokedAt: new Date() },
    });
  }

  private signAccess(subject: SessionSubject, sessionId: string): Promise<string> {
    const claims: AccessTokenClaims = {
      sub: subject.userId,
      bid: subject.businessId,
      role: subject.role,
      sid: sessionId,
    };
    return this.jwt.signAsync(claims);
  }
}
