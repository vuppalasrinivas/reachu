import { createTransport } from 'nodemailer';
import type { WorkerEnv } from './env';

export interface OutgoingEmail {
  to: string;
  subject: string;
  text: string;
  html: string;
}

export interface Mailer {
  send(email: OutgoingEmail): Promise<void>;
}

/** Development only: prints the email so reset links can be copied from the worker log. */
export class ConsoleMailer implements Mailer {
  constructor(private readonly log: (msg: string) => void = console.log) {}

  async send(email: OutgoingEmail): Promise<void> {
    this.log(
      [
        '',
        '──── [DEV EMAIL – not actually sent] ────',
        `To: ${email.to}`,
        `Subject: ${email.subject}`,
        '',
        email.text,
        '────────────────────────────────────────',
      ].join('\n'),
    );
  }
}

export class SmtpMailer implements Mailer {
  private readonly transport;

  constructor(
    smtpUrl: string,
    private readonly from: string,
  ) {
    this.transport = createTransport(smtpUrl);
  }

  async send(email: OutgoingEmail): Promise<void> {
    await this.transport.sendMail({ from: this.from, ...email });
  }
}

export function createMailer(env: WorkerEnv): Mailer {
  return env.MAIL_TRANSPORT === 'smtp' && env.SMTP_URL
    ? new SmtpMailer(env.SMTP_URL, env.MAIL_FROM)
    : new ConsoleMailer();
}
