import crypto from 'node:crypto';
import { Router } from 'express';
import { env } from '../config/env';
import { logger } from '../config/logger';
import { unauthorized } from '../lib/errors';
import { processPendingTexts } from '../modules/documents/textExtraction';
import { processOutbox } from '../modules/notifications/mailer';
import { runDailyTasks } from './scheduler';

/**
 * GET /api/cron/daily runs the scheduled jobs once: renewals, activation and expiry, deadline reminders,
 * approval reminders and escalation, queued emails, and pending document text.
 *
 * For hosts that cannot keep a scheduler running (Vercel). Vercel Cron calls it with
 * "Authorization: Bearer <CRON_SECRET>". Every job is idempotent, so extra calls are harmless.
 * The route only exists when CRON_SECRET is set.
 */
export const cronRouter = Router();

const sameSecret = (given: string, expected: string) => {
  const a = crypto.createHash('sha256').update(given).digest();
  const b = crypto.createHash('sha256').update(expected).digest();
  return crypto.timingSafeEqual(a, b);
};

cronRouter.get('/daily', async (req, res) => {
  const header = req.headers.authorization ?? '';
  if (!env.CRON_SECRET || !header.startsWith('Bearer ') || !sameSecret(header.slice(7), env.CRON_SECRET)) throw unauthorized();

  const started = Date.now();
  const tasks = await runDailyTasks();
  const emails = await processOutbox(1000);
  const documentTexts = await processPendingTexts(200);
  const result = { ...tasks, emails, documentTexts, ms: Date.now() - started };
  logger.info({ result }, 'Cron run finished');
  res.json(result);
});
