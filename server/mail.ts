/**
 * Outgoing mail. One rule above all: if there is no way to send, say so. A password reset that
 * reports success and sends nothing is worse than one that fails, because the person waits for a
 * message that will never arrive.
 */
import nodemailer, { type Transporter } from 'nodemailer';

export interface Mailer {
  /** False when no SMTP host or sender is configured. Routes check this before promising anything. */
  configured: boolean;
  send(input: { to: string; subject: string; text: string }): Promise<void>;
}

export class MailError extends Error {
  constructor(public status: number, public code: string) { super(code); }
}

export interface SmtpConfig {
  host?: string;
  port?: number;
  user?: string;
  pass?: string;
  from?: string;
  secure?: boolean;
}

export const smtpConfigFromEnv = (env: NodeJS.ProcessEnv = process.env): SmtpConfig => ({
  host: env.SMTP_HOST,
  port: env.SMTP_PORT ? Number(env.SMTP_PORT) : undefined,
  user: env.SMTP_USER,
  pass: env.SMTP_PASS,
  from: env.SMTP_FROM,
  secure: env.SMTP_SECURE === '1',
});

export function smtpMailer(config: SmtpConfig = smtpConfigFromEnv()): Mailer {
  const configured = Boolean(config.host && config.from);
  let transporter: Transporter | null = null;
  if (configured) {
    transporter = nodemailer.createTransport({
      host: config.host,
      port: config.port ?? 587,
      secure: config.secure ?? false,
      auth: config.user ? { user: config.user, pass: config.pass ?? '' } : undefined,
    });
  }
  return {
    configured,
    async send({ to, subject, text }) {
      if (!transporter || !config.from) throw new MailError(503, 'mail_not_configured');
      await transporter.sendMail({ from: config.from, to, subject, text });
    },
  };
}

/** A test double: records what would have been sent. */
export function memoryMailer(): Mailer & { sent: { to: string; subject: string; text: string }[] } {
  const sent: { to: string; subject: string; text: string }[] = [];
  return {
    configured: true,
    sent,
    async send(input) { sent.push(input); },
  };
}
