import type { EmailJob } from '@wa/shared';
import type { Mailer, OutgoingEmail } from './mailer';

const escapeHtml = (s: string) =>
  s.replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!,
  );

export function renderEmail(job: EmailJob): OutgoingEmail {
  switch (job.template) {
    case 'password-reset': {
      const { fullName, resetUrl, expiresInMinutes } = job.data;
      return {
        to: job.to,
        subject: 'Reset your password',
        text: `Hi ${fullName},\n\nUse this link to set a new password. It expires in ${expiresInMinutes} minutes.\n\n${resetUrl}\n\nIf you did not ask for this, you can ignore this email.`,
        html: `<p>Hi ${escapeHtml(fullName)},</p><p>Use the button below to set a new password. It expires in ${expiresInMinutes} minutes.</p><p><a href="${escapeHtml(resetUrl)}" style="background:#16a34a;color:#fff;padding:10px 16px;border-radius:6px;text-decoration:none">Reset password</a></p><p>If you did not ask for this, you can ignore this email.</p>`,
      };
    }
    case 'verify-email': {
      const { fullName, verifyUrl, expiresInHours } = job.data;
      return {
        to: job.to,
        subject: 'Verify your email address',
        text: `Hi ${fullName},\n\nPlease confirm this is your email address. You need to do this before you can send campaigns. The link expires in ${expiresInHours} hours.\n\n${verifyUrl}\n\nIf you did not create an account, you can ignore this email.`,
        html: `<p>Hi ${escapeHtml(fullName)},</p><p>Please confirm this is your email address. You need to do this before you can send campaigns. The link expires in ${expiresInHours} hours.</p><p><a href="${escapeHtml(verifyUrl)}" style="background:#16a34a;color:#fff;padding:10px 16px;border-radius:6px;text-decoration:none">Verify email</a></p><p>If you did not create an account, you can ignore this email.</p>`,
      };
    }
  }
}

export function createEmailProcessor(mailer: Mailer) {
  return async (job: { data: EmailJob }): Promise<void> => {
    await mailer.send(renderEmail(job.data));
  };
}
