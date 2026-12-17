import { logger } from '../config/logger';
import { db } from '../db/knex';
import { runApprovalChasers } from '../modules/approvals/approvals.service';
import { processPendingTexts } from '../modules/documents/textExtraction';
import { processOutbox } from '../modules/notifications/mailer';
import { runLifecycleTransitions } from './lifecycleJob';
import { runDeadlineReminders } from './reminderJob';

/** Takes a time-limited lease so only one app instance runs a job at a time. */
async function acquireLease(name: string, seconds: number): Promise<boolean> {
  await db('job_locks').insert({ name, locked_until: new Date(0) }).onConflict('name').ignore();
  const taken = await db('job_locks')
    .where({ name })
    .where('locked_until', '<', new Date())
    .update({ locked_until: new Date(Date.now() + seconds * 1000) });
  return taken === 1;
}

const releaseLease = (name: string) => db('job_locks').where({ name }).update({ locked_until: new Date(0) });

async function guarded(name: string, seconds: number, fn: () => Promise<unknown>) {
  try {
    if (!(await acquireLease(name, seconds))) return;
    try {
      const result = await fn();
      logger.info({ job: name, result }, 'Scheduled job finished');
    } finally {
      await releaseLease(name);
    }
  } catch (err) {
    logger.error({ job: name, err }, 'Scheduled job failed');
  }
}

/** Everything date-driven. Each step is idempotent, so running often is harmless and restarts lose nothing. */
export async function runDailyTasks(now: Date = new Date()) {
  const lifecycle = await runLifecycleTransitions(now);
  const reminders = await runDeadlineReminders(now);
  const approvals = await runApprovalChasers(now);
  return { lifecycle, reminders, approvals };
}

export function startScheduler() {
  const timers = [
    setInterval(() => void guarded('outbox', 55, () => processOutbox()), 60_000),
    setInterval(() => void guarded('daily', 540, () => runDailyTasks()), 10 * 60_000),
    setInterval(() => void guarded('doc-text', 240, () => processPendingTexts()), 2 * 60_000),
    setTimeout(() => {
      void guarded('daily', 540, () => runDailyTasks());
      void guarded('outbox', 55, () => processOutbox());
      void guarded('doc-text', 240, () => processPendingTexts());
    }, 5_000),
  ];
  timers.forEach((t) => t.unref());
  logger.info('Scheduler started (emails every minute, deadlines and approvals every 10 minutes)');
  return () => timers.forEach((t) => clearTimeout(t));
}
