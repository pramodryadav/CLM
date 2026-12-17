import { Router } from 'express';
import { z } from 'zod';
import { db } from '../../db/knex';
import { badRequest } from '../../lib/errors';
import { isValidTimeZone } from '../../lib/dates';
import { parse } from '../../lib/http';
import { authenticate, requirePermission } from '../../middleware/auth';
import { auditFor, writeAudit } from '../audit/audit.service';
import { getSettings, saveSettings } from './settings.service';

export const settingsRouter = Router();
settingsRouter.use(authenticate);

settingsRouter.get('/', async (_req, res) => {
  res.json(await getSettings());
});

const schema = z
  .object({
    timezone: z.string().refine(isValidTimeZone, 'Unknown time zone'),
    reminderIntervalsDays: z.array(z.number().int().min(1).max(730)).min(1).max(8),
    approvalReminderAfterHours: z.number().int().min(1).max(720),
    approvalEscalateAfterHours: z.number().int().min(1).max(2160),
    allowSelfApproval: z.boolean(),
  })
  .partial()
  .strict();

settingsRouter.put('/', requirePermission('settings:manage'), async (req, res) => {
  const patch = parse(schema, req.body);
  if (patch.reminderIntervalsDays) patch.reminderIntervalsDays = [...new Set(patch.reminderIntervalsDays)].sort((a, b) => b - a);
  const before = await getSettings();
  const after = { ...before, ...patch };
  if (after.approvalEscalateAfterHours <= after.approvalReminderAfterHours) {
    throw badRequest('Escalation must come later than the first reminder');
  }
  await db.transaction(async (trx) => {
    await saveSettings(trx, patch);
    await writeAudit(trx, auditFor(req, { action: 'settings.update', entityType: 'settings', details: { before: pick(before, patch), after: pick(after, patch) } }));
  });
  res.json(await getSettings());
});

const pick = (obj: object, like: object) => Object.fromEntries(Object.keys(like).map((k) => [k, (obj as Record<string, unknown>)[k]]));
