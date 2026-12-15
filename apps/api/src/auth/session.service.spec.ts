import { UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import type { Env } from '../config/env';
import { sha256 } from '../common/utils/crypto';
import type { PrismaService } from '../prisma/prisma.service';
import { SessionService } from './session.service';

function setup() {
  const prisma = {
    userSession: {
      findUnique: jest.fn(),
      findFirst: jest.fn(),
      update: jest.fn(),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      create: jest.fn().mockResolvedValue({ id: 'sess-1' }),
    },
    businessMember: { findUnique: jest.fn() },
  };
  const env = { REFRESH_TOKEN_TTL_DAYS: 30 } as Env;
  const jwt = new JwtService({
    secret: 'test-secret-test-secret-test-secret',
    signOptions: { expiresIn: 900 },
  });
  const service = new SessionService(prisma as unknown as PrismaService, jwt, env);
  return { prisma, service, jwt };
}

const activeSession = {
  id: 'sess-1',
  userId: 'u1',
  businessId: 'b1',
  revokedAt: null,
  expiresAt: new Date(Date.now() + 60_000),
};

describe('SessionService', () => {
  it('create stores only the token hash and signs an access token with tenant claims', async () => {
    const { prisma, service, jwt } = setup();
    const tokens = await service.create({ userId: 'u1', businessId: 'b1', role: 'owner' }, {});
    const data = prisma.userSession.create.mock.calls[0][0].data;
    expect(data.refreshTokenHash).toBe(sha256(tokens.refreshToken));
    expect(JSON.stringify(data)).not.toContain(tokens.refreshToken);
    expect(jwt.decode(tokens.accessToken)).toMatchObject({
      sub: 'u1',
      bid: 'b1',
      role: 'owner',
      sid: 'sess-1',
    });
  });

  it('rotate issues a new refresh token and keeps the old hash for reuse detection', async () => {
    const { prisma, service } = setup();
    prisma.userSession.findUnique.mockResolvedValue(activeSession);
    prisma.businessMember.findUnique.mockResolvedValue({ role: 'admin' });

    const result = await service.rotate('old-token');

    expect(result.refreshToken).not.toBe('old-token');
    expect(result.role).toBe('admin');
    expect(prisma.userSession.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ refreshTokenHash: sha256('old-token') }),
        data: expect.objectContaining({ previousTokenHash: sha256('old-token') }),
      }),
    );
  });

  it('revokes the session when a rotated token is reused after the grace window', async () => {
    const { prisma, service } = setup();
    prisma.userSession.findUnique.mockResolvedValue(null);
    prisma.userSession.findFirst.mockResolvedValue({
      id: 'sess-1',
      lastUsedAt: new Date(Date.now() - 60_000),
    });

    await expect(service.rotate('stolen')).rejects.toBeInstanceOf(UnauthorizedException);
    expect(prisma.userSession.update).toHaveBeenCalledWith({
      where: { id: 'sess-1' },
      data: { revokedAt: expect.any(Date) },
    });
  });

  it('does not revoke on reuse inside the grace window (concurrent refresh)', async () => {
    const { prisma, service } = setup();
    prisma.userSession.findUnique.mockResolvedValue(null);
    prisma.userSession.findFirst.mockResolvedValue({ id: 'sess-1', lastUsedAt: new Date() });

    await expect(service.rotate('raced')).rejects.toBeInstanceOf(UnauthorizedException);
    expect(prisma.userSession.update).not.toHaveBeenCalled();
  });

  it('rejects and revokes when the membership no longer exists', async () => {
    const { prisma, service } = setup();
    prisma.userSession.findUnique.mockResolvedValue(activeSession);
    prisma.businessMember.findUnique.mockResolvedValue(null);

    await expect(service.rotate('t')).rejects.toBeInstanceOf(UnauthorizedException);
    expect(prisma.userSession.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ data: { revokedAt: expect.any(Date) } }),
    );
  });

  it('rejects expired sessions', async () => {
    const { prisma, service } = setup();
    prisma.userSession.findUnique.mockResolvedValue({
      ...activeSession,
      expiresAt: new Date(Date.now() - 1),
    });
    await expect(service.rotate('t')).rejects.toBeInstanceOf(UnauthorizedException);
  });
});
