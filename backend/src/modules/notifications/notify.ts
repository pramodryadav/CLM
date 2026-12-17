import { env } from '../../config/env';
import type { DbExecutor } from '../../db/knex';
import { queueEmail } from './mailer';

export interface NotifyInput {
  type: string;
  title: string;
  body?: string;
  /** App path such as /contracts/12. */
  link?: string;
  contractId?: number;
  /** A second notification with the same key for the same user is dropped. */
  dedupeKey?: string;
  /** Also queue an email (default true). */
  email?: boolean;
}

/**
 * Creates an in-app notification and (optionally) queues an email for each active user.
 * Pass the transaction so notifications commit or roll back together with the event.
 * Callers are responsible for only passing users who may see the contract.
 */
export async function notify(exec: DbExecutor, userIds: number[], input: NotifyInput): Promise<number> {
  const ids = [...new Set(userIds)];
  if (!ids.length) return 0;
  const users = await exec('users').whereIn('id', ids).where({ is_active: true }).select('id', 'email');
  let created = 0;

  for (const u of users) {
    const [result] = await exec.raw(
      'INSERT IGNORE INTO notifications (user_id, type, title, body, link, contract_id, dedupe_key) VALUES (?, ?, ?, ?, ?, ?, ?)',
      [u.id, input.type, input.title.slice(0, 300), input.body ?? null, input.link ?? null, input.contractId ?? null, input.dedupeKey ?? null],
    );
    if (!(result as { affectedRows: number }).affectedRows) continue; // duplicate, skip the email too
    created++;
    if (input.email !== false) {
      const lines = [input.body, input.link ? `Open: ${env.APP_URL}${input.link}` : undefined].filter(Boolean);
      await queueEmail(exec, { to: u.email, subject: input.title, text: lines.join('\n\n') || input.title });
    }
  }
  return created;
}
