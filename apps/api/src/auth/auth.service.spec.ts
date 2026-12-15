import { BadRequestException, ConflictException, UnauthorizedException } from '@nestjs/common';
import type { Queue } from 'bullmq';
import type { EmailJob, PasswordResetEmailJob, VerifyEmailJob } from '@wa/shared';
import type { AuditService } from '../audit/audit.service';
import type { Env } from '../config/env';
import type { PrismaService } from '../prisma/prisma.service';
import { AuthService } from './auth.service';
import type { PasswordService } from './password.service';
import type { SessionService } from './session.service';

function setup() {
  const prisma = {
    user: { findUnique: jest.fn(), findUniqueOrThrow: jest.fn(), update: jest.fn() },
    passwordResetToken: { findUnique: jest.fn(), deleteMany: jest.fn(), create: jest.fn() },
    emailVerificationToken: { findUnique: jest.fn(), deleteMany: jest.fn(), create: jest.fn() },
    $transaction: jest.fn().mockResolvedValue([]),
  };
  const passwords = {
    hash: jest.fn().mockResolvedValue('hash'),
    verify: jest.fn(),
    verifyDummy: jest.fn().mockResolvedValue(undefined),
  };
  const sessions = { create: jest.fn() };
  const audit = { record: jest.fn() };
  const queue = { add: jest.fn() };
  const env = {
    WEB_APP_URL: 'http://app.test',
    PASSWORD_RESET_TTL_MINUTES: 30,
    EMAIL_VERIFICATION_TTL_HOURS: 48,
  } as Env;
  const service = new AuthService(
    prisma as unknown as PrismaService,
    passwords as unknown as PasswordService,
    sessions as unknown as SessionService,
    audit as unknown as AuditService,
    queue as unknown as Queue<EmailJob>,
    env,
  );
  return { prisma, passwords, sessions, audit, queue, service };
}

const input = { email: 'a@b.co', password: 'secret123' };

describe('AuthService', () => {
  describe('register', () => {
    it('rejects an existing email', async () => {
      const { prisma, service } = setup();
      prisma.user.findUnique.mockResolvedValue({ id: 'u1' });
      await expect(
        service.register(
          { ...input, fullName: 'A', businessName: 'B', businessCategory: 'retail' },
          {},
        ),
      ).rejects.toBeInstanceOf(ConflictException);
    });
  });

  describe('login', () => {
    it('runs a dummy verification for unknown emails and returns a generic error', async () => {
      const { prisma, passwords, service } = setup();
      prisma.user.findUnique.mockResolvedValue(null);
      await expect(service.login(input, {})).rejects.toThrow(
        new UnauthorizedException('Invalid email or password'),
      );
      expect(passwords.verifyDummy).toHaveBeenCalledWith('secret123');
    });

    it('audits a wrong password and returns the same generic error', async () => {
      const { prisma, passwords, audit, sessions, service } = setup();
      prisma.user.findUnique.mockResolvedValue({ id: 'u1', passwordHash: 'h', memberships: [] });
      passwords.verify.mockResolvedValue(false);
      await expect(service.login(input, {})).rejects.toThrow('Invalid email or password');
      expect(audit.record).toHaveBeenCalledWith(
        expect.objectContaining({ action: 'auth.login_failed' }),
      );
      expect(sessions.create).not.toHaveBeenCalled();
    });
  });

  describe('forgotPassword', () => {
    it('does nothing (but resolves) for unknown emails', async () => {
      const { prisma, queue, service } = setup();
      prisma.user.findUnique.mockResolvedValue(null);
      await expect(service.forgotPassword({ email: 'x@y.co' }, {})).resolves.toBeUndefined();
      expect(queue.add).not.toHaveBeenCalled();
    });

    it('enqueues an email whose link carries the raw token and stores only its hash', async () => {
      const { prisma, queue, service } = setup();
      prisma.user.findUnique.mockResolvedValue({ id: 'u1', email: 'a@b.co', fullName: 'A' });
      await service.forgotPassword({ email: 'a@b.co' }, {});

      const job = queue.add.mock.calls[0][1] as PasswordResetEmailJob;
      const token = new URL(job.data.resetUrl).searchParams.get('token')!;
      expect(job.data.resetUrl.startsWith('http://app.test/reset-password?token=')).toBe(true);
      const stored = prisma.passwordResetToken.create.mock.calls[0][0].data.tokenHash;
      expect(stored).not.toBe(token);
      expect(stored).toHaveLength(64);
    });
  });

  describe('resetPassword', () => {
    it.each([
      ['unknown', null],
      ['used', { usedAt: new Date(), expiresAt: new Date(Date.now() + 1000) }],
      ['expired', { usedAt: null, expiresAt: new Date(Date.now() - 1000) }],
    ])('rejects a %s token', async (_label, record) => {
      const { prisma, service } = setup();
      prisma.passwordResetToken.findUnique.mockResolvedValue(record);
      await expect(
        service.resetPassword({ token: 'x'.repeat(43), password: 'newpass123' }, {}),
      ).rejects.toBeInstanceOf(BadRequestException);
    });
  });

  describe('resendVerification', () => {
    const actor = { userId: 'u1', businessId: 'b1', role: 'owner' as const, sessionId: 's1' };

    it('refuses when the email is already verified', async () => {
      const { prisma, queue, service } = setup();
      prisma.user.findUniqueOrThrow.mockResolvedValue({ id: 'u1', emailVerifiedAt: new Date() });
      await expect(service.resendVerification(actor, {})).rejects.toBeInstanceOf(ConflictException);
      expect(queue.add).not.toHaveBeenCalled();
    });

    it('emails a link with the raw token and stores only its hash', async () => {
      const { prisma, queue, service } = setup();
      prisma.user.findUniqueOrThrow.mockResolvedValue({
        id: 'u1',
        email: 'a@b.co',
        fullName: 'A',
        emailVerifiedAt: null,
      });
      await service.resendVerification(actor, {});

      const job = queue.add.mock.calls[0][1] as VerifyEmailJob;
      expect(job).toMatchObject({ template: 'verify-email', to: 'a@b.co' });
      expect(job.data.expiresInHours).toBe(48);
      const token = new URL(job.data.verifyUrl).searchParams.get('token')!;
      expect(job.data.verifyUrl.startsWith('http://app.test/verify-email?token=')).toBe(true);
      const stored = prisma.emailVerificationToken.create.mock.calls[0][0].data.tokenHash;
      expect(stored).not.toBe(token);
      expect(stored).toHaveLength(64);
    });
  });
});
