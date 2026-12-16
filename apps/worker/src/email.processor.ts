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
    case 'invite': {
      const { inviterName, businessName, role, acceptUrl, expiresInDays } = job.data;
      const what = `${inviterName} invited you to join ${businessName} on Reachu as ${role === 'admin' ? 'an admin' : 'a team member'}.`;
      return {
        to: job.to,
        subject: `Join ${businessName} on Reachu`,
        text: `Hi,\n\n${what} Use this link to accept. It expires in ${expiresInDays} days.\n\n${acceptUrl}\n\nIf you were not expecting this, you can ignore this email.`,
        html: `<p>Hi,</p><p>${escapeHtml(what)} The link expires in ${expiresInDays} days.</p>${button(acceptUrl, 'Accept invitation')}<p>If you were not expecting this, you can ignore this email.</p>`,
      };
    }
    case 'notice': {
      const { fullName, subject, lines, actionLabel, actionUrl } = job.data;
      const action = actionUrl && actionLabel ? { url: actionUrl, label: actionLabel } : null;
      return {
        to: job.to,
        subject,
        text: [
          `Hi ${fullName},`,
          ...lines,
          ...(action ? [`${action.label}: ${action.url}`] : []),
        ].join('\n\n'),
        html: [
          `<p>Hi ${escapeHtml(fullName)},</p>`,
          ...lines.map((l) => `<p>${escapeHtml(l)}</p>`),
          action ? button(action.url, action.label) : '',
        ].join(''),
      };
    }
  }
}

function button(url: string, label: string): string {
  return `<p><a href="${escapeHtml(url)}" style="background:#16a34a;color:#fff;padding:10px 16px;border-radius:6px;text-decoration:none">${escapeHtml(label)}</a></p>`;
}

export function createEmailProcessor(mailer: Mailer) {
  return async (job: { data: EmailJob }): Promise<void> => {
    await mailer.send(renderEmail(job.data));
  };
}
