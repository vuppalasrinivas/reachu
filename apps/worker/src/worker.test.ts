import { describe, expect, it, vi } from 'vitest';
import { createEmailProcessor, renderEmail } from './email.processor';
import { loadWorkerEnv } from './env';
import { ConsoleMailer } from './mailer';

const job = {
  template: 'password-reset' as const,
  to: 'a@b.co',
  data: {
    fullName: 'Asha <script>',
    resetUrl: 'http://app.test/reset-password?token=abc',
    expiresInMinutes: 30,
  },
};

describe('renderEmail', () => {
  it('includes the reset link and escapes HTML', () => {
    const email = renderEmail(job);
    expect(email.text).toContain(job.data.resetUrl);
    expect(email.html).toContain('Asha &lt;script&gt;');
    expect(email.html).not.toContain('<script>');
  });

  it('renders the verification email with its link and expiry, escaping HTML', () => {
    const email = renderEmail({
      template: 'verify-email',
      to: 'asha@example.com',
      data: {
        fullName: 'Asha <b>',
        verifyUrl: 'http://localhost:3000/verify-email?token=abc&x=1',
        expiresInHours: 48,
      },
    });
    expect(email.subject).toBe('Verify your email address');
    expect(email.text).toContain('http://localhost:3000/verify-email?token=abc&x=1');
    expect(email.text).toContain('48 hours');
    expect(email.html).toContain('Asha &lt;b&gt;');
    expect(email.html).toContain('token=abc&amp;x=1');
  });
});

describe('email processor', () => {
  it('sends the rendered email', async () => {
    const send = vi.fn().mockResolvedValue(undefined);
    await createEmailProcessor({ send })({ data: job });
    expect(send).toHaveBeenCalledWith(
      expect.objectContaining({ to: 'a@b.co', subject: 'Reset your password' }),
    );
  });

  it('console mailer labels output as not actually sent', async () => {
    const log = vi.fn();
    await new ConsoleMailer(log).send(renderEmail(job));
    expect(log.mock.calls[0]![0]).toContain('not actually sent');
  });
});

const KEY = Buffer.alloc(32, 3).toString('base64');

describe('loadWorkerEnv', () => {
  it('refuses the console transport in production', () => {
    expect(() =>
      loadWorkerEnv({
        NODE_ENV: 'production',
        REDIS_URL: 'redis://r:6379',
        DATABASE_URL: 'postgresql://u:p@h:5432/d',
        ENCRYPTION_KEY: KEY,
        WHATSAPP_PROVIDER: 'meta',
      }),
    ).toThrow(/development only/);
  });

  it('requires SMTP_URL for smtp transport', () => {
    expect(() =>
      loadWorkerEnv({
        REDIS_URL: 'redis://r:6379',
        DATABASE_URL: 'postgresql://u:p@h:5432/d',
        MAIL_TRANSPORT: 'smtp',
        ENCRYPTION_KEY: KEY,
      }),
    ).toThrow(/SMTP_URL/);
  });

  it('refuses the simulated WhatsApp provider in production', () => {
    expect(() =>
      loadWorkerEnv({
        NODE_ENV: 'production',
        REDIS_URL: 'redis://r:6379',
        DATABASE_URL: 'postgresql://u:p@h:5432/d',
        MAIL_TRANSPORT: 'smtp',
        SMTP_URL: 'smtp://mail:25',
        ENCRYPTION_KEY: KEY,
      }),
    ).toThrow(/WHATSAPP_PROVIDER/);
  });
});
