import nodemailer from 'nodemailer';
import { env } from '../../config/env';
import { logger } from '../../config/logger';
import { db, type DbExecutor } from '../../db/knex';

const transport = env.SMTP_HOST
  ? nodemailer.createTransport({
      host: env.SMTP_HOST,
      port: env.SMTP_PORT,
      secure: env.SMTP_SECURE,
      auth: env.SMTP_USER ? { user: env.SMTP_USER, pass: env.SMTP_PASS } : undefined,
    })
  : // No SMTP configured (tests, quick local runs): messages are rendered but not delivered.
    nodemailer.createTransport({ jsonTransport: true });

/** Recent messages when no SMTP server is configured. Used by tests. */
export const undeliveredMessages: Array<{ to: string; subject: string; text: string }> = [];

const oneLine = (s: string) => s.replace(/[\r\n]+/g, ' ').trim();

const MAX_ATTEMPTS = 5;
const CLAIM_TIMEOUT_MIN = 10;

export async function queueEmail(exec: DbExecutor, mail: { to: string; subject: string; text: string }) {
  await exec('email_outbox').insert({ to_email: mail.to, subject: oneLine(mail.subject).slice(0, 300), body_text: mail.text });
}

/**
 * Sends queued emails. A failed send is retried with a growing delay; after MAX_ATTEMPTS the row is
 * marked failed, an error is logged and the administrators get an in-app notification.
 */
export async function processOutbox(limit = 50): Promise<{ sent: number; failed: number }> {
  // Recover rows claimed by a process that died mid-send.
  await db('email_outbox')
    .where({ status: 'sending' })
    .where('claimed_at', '<', new Date(Date.now() - CLAIM_TIMEOUT_MIN * 60_000))
    .update({ status: 'pending', claimed_at: null });

  const due = await db('email_outbox').where({ status: 'pending' }).where('next_attempt_at', '<=', new Date()).orderBy('id').limit(limit);
  let sent = 0;
  let failed = 0;

  for (const row of due) {
    const claimed = await db('email_outbox').where({ id: row.id, status: 'pending' }).update({ status: 'sending', claimed_at: new Date() });
    if (!claimed) continue; // another worker took it

    try {
      await transport.sendMail({ from: env.MAIL_FROM, to: row.toEmail, subject: row.subject, text: row.bodyText });
      if (!env.SMTP_HOST) {
        undeliveredMessages.push({ to: row.toEmail, subject: row.subject, text: row.bodyText });
        if (undeliveredMessages.length > 500) undeliveredMessages.shift();
      }
      await db('email_outbox').where({ id: row.id }).update({ status: 'sent', sent_at: new Date(), last_error: null });
      sent++;
    } catch (err) {
      failed++;
      const attempts = row.attempts + 1;
      const message = (err instanceof Error ? err.message : String(err)).slice(0, 500);
      const permanent = attempts >= MAX_ATTEMPTS;
      await db('email_outbox')
        .where({ id: row.id })
        .update({
          status: permanent ? 'failed' : 'pending',
          attempts,
          last_error: message,
          claimed_at: null,
          next_attempt_at: new Date(Date.now() + attempts * attempts * 5 * 60_000),
        });
      logger.error({ emailId: row.id, attempts, err: message }, permanent ? 'Email permanently failed' : 'Email send failed, will retry');
      if (permanent) await alertAdminsOfFailure(row.id, row.toEmail, message);
    }
  }
  return { sent, failed };
}

async function alertAdminsOfFailure(emailId: number, to: string, error: string) {
  const admins = await db('users').where({ role: 'admin', is_active: true }).select('id');
  for (const a of admins) {
    await db.raw(
      'INSERT IGNORE INTO notifications (user_id, type, title, body, dedupe_key) VALUES (?, ?, ?, ?, ?)',
      [a.id, 'system', 'An email could not be delivered', `Email #${emailId} to ${to} failed after ${MAX_ATTEMPTS} attempts: ${error}`, `mail-failed-${emailId}`],
    );
  }
}
