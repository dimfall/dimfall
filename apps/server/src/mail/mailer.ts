import nodemailer from "nodemailer";
import type { Config } from "../config.ts";

/** Sends account e-mails over SMTP. */

/** One e-mail to send. */
export interface Mail {
  to: string;
  subject: string;
  text: string;
}

/** Sends an e-mail. */
export interface Mailer {
  send(mail: Mail): Promise<void>;
}

/**
 * E-mail over SMTP (engineering §3): any provider, or an own mail server, through one setting.
 * Without `SMTP_URL` there is no mailer: self-hosted works without e-mail, the public instance does
 * not take sign-ups.
 */
export function createMailer(config: Config): Mailer | null {
  if (!config.SMTP_URL) return null;
  const transport = nodemailer.createTransport(config.SMTP_URL);
  const from = config.MAIL_FROM ?? `no-reply@${new URL(config.SMTP_URL).hostname}`;
  return {
    async send(m) {
      await transport.sendMail({ from, to: m.to, subject: m.subject, text: m.text });
    },
  };
}
