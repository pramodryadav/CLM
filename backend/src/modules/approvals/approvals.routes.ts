import { Router } from 'express';
import { z } from 'zod';
import { db } from '../../db/knex';
import { badRequest, forbidden, notFound } from '../../lib/errors';
import { dateString, idParam, parse } from '../../lib/http';
import { diffDays, todayInTz } from '../../lib/dates';
import { authenticate, requirePermission } from '../../middleware/auth';
import { auditFor, writeAudit } from '../audit/audit.service';
import { notify } from '../notifications/notify';
import { getSettings } from '../settings/settings.service';
import * as service from './approvals.service';

export const approvalsRouter = Router();
approvalsRouter.use(authenticate);

const actorOf = (req: Express.Request) => ({ ...req.user!, name: req.user!.name });

// ---------- inbox and decisions ----------

approvalsRouter.get('/inbox', async (req, res) => {
  res.json({ items: await service.loadInbox(actorOf(req)) });
});

approvalsRouter.post('/steps/:stepId/decision', async (req, res) => {
  const stepId = idParam(req, 'stepId');
  const body = parse(
    z.object({ decision: z.enum(['approve', 'reject']), comment: z.string().trim().max(2000).nullish() }).strict(),
    req.body,
  );
  const result = await service.decideStep(actorOf(req), stepId, body.decision, body.comment ?? null, req.ip ?? null);
  res.json(result);
});

// ---------- delegations ----------

approvalsRouter.get('/delegations', async (req, res) => {
  const me = req.user!.id;
  const today = todayInTz((await getSettings()).timezone);
  // Current and future delegations only; expired or revoked ones are hidden.
  const base = () =>
    db('delegations as d')
      .join('users as f', 'f.id', 'd.from_user_id')
      .join('users as t', 't.id', 'd.to_user_id')
      .whereNull('d.revoked_at')
      .where('d.ends_on', '>=', today)
      .select('d.id', 'd.from_user_id', 'd.to_user_id', 'd.starts_on', 'd.ends_on', 'f.name as from_name', 't.name as to_name')
      .orderBy('d.starts_on');
  const [outgoing, incoming] = await Promise.all([base().where('d.from_user_id', me), base().where('d.to_user_id', me)]);
  res.json({ outgoing, incoming });
});

approvalsRouter.post('/delegations', async (req, res) => {
  const body = parse(z.object({ toUserId: z.number().int().positive(), startsOn: dateString, endsOn: dateString }).strict(), req.body);
  const settings = await getSettings();
  const today = todayInTz(settings.timezone);
  if (body.toUserId === req.user!.id) throw badRequest('You cannot delegate to yourself');
  if (body.endsOn < body.startsOn) throw badRequest('The end date must be on or after the start date');
  if (body.endsOn < today) throw badRequest('The end date is in the past');
  if (diffDays(body.startsOn, body.endsOn) > 366) throw badRequest('A delegation can last at most one year');
  const to = await db('users').where({ id: body.toUserId, is_active: true }).first('id', 'name');
  if (!to) throw badRequest('The delegate must be an active user');

  const id = await db.transaction(async (trx) => {
    const [newId] = await trx('delegations').insert({ from_user_id: req.user!.id, to_user_id: body.toUserId, starts_on: body.startsOn, ends_on: body.endsOn });
    await writeAudit(trx, auditFor(req, { action: 'delegation.create', entityType: 'user', entityId: req.user!.id, details: { toUserId: body.toUserId, startsOn: body.startsOn, endsOn: body.endsOn } }));
    await notify(trx, [body.toUserId], {
      type: 'delegation',
      title: `${req.user!.name} delegated approvals to you`,
      body: `You can decide approvals assigned to ${req.user!.name} from ${body.startsOn} to ${body.endsOn}.`,
      link: '/approvals',
    });
    return newId;
  });
  res.status(201).json({ id });
});

approvalsRouter.delete('/delegations/:id', async (req, res) => {
  const id = idParam(req);
  const row = await db('delegations').where({ id }).whereNull('revoked_at').first();
  if (!row) throw notFound('Delegation');
  if (row.fromUserId !== req.user!.id && req.user!.role !== 'admin') throw forbidden();
  await db.transaction(async (trx) => {
    await trx('delegations').where({ id }).update({ revoked_at: new Date() });
    await writeAudit(trx, auditFor(req, { action: 'delegation.revoke', entityType: 'user', entityId: row.fromUserId, details: { delegationId: id } }));
  });
  res.status(204).end();
});

// ---------- approval rules (admin) ----------

const stepSchema = z
  .object({
    stepOrder: z.number().int().min(1).max(20),
    approverUserId: z.number().int().positive().nullish(),
    approverRole: z.enum(['admin', 'legal', 'approver']).nullish(),
  })
  .refine((s) => Boolean(s.approverUserId) !== Boolean(s.approverRole), 'Choose either a person or a role for each step');

const ruleSchema = z
  .object({
    name: z.string().trim().min(1).max(150),
    contractTypeId: z.number().int().positive().nullable(),
    minValue: z.number().min(0).nullable(),
    maxValue: z.number().min(0).nullable(),
    priority: z.number().int().min(0).max(1000).default(0),
    isActive: z.boolean().default(true),
    steps: z.array(stepSchema).min(1).max(10),
  })
  .strict()
  .refine((r) => r.minValue === null || r.maxValue === null || r.minValue <= r.maxValue, 'Minimum value cannot exceed maximum value');

async function loadRules() {
  const rules = await db('approval_rules as r').leftJoin('contract_types as t', 't.id', 'r.contract_type_id').orderBy('r.priority', 'desc').orderBy('r.id').select('r.*', 't.name as contract_type_name');
  const steps = await db('approval_rule_steps as s').leftJoin('users as u', 'u.id', 's.approver_user_id').orderBy('s.step_order').orderBy('s.id').select('s.*', 'u.name as approver_name');
  return rules.map((r) => ({ ...r, steps: steps.filter((s) => s.ruleId === r.id) }));
}

approvalsRouter.get('/rules', requirePermission('approvalRule:manage'), async (_req, res) => {
  res.json({ items: await loadRules() });
});

async function assertRuleRefs(body: z.infer<typeof ruleSchema>) {
  if (body.contractTypeId && !(await db('contract_types').where({ id: body.contractTypeId }).first('id'))) throw badRequest('Unknown contract type');
  for (const s of body.steps) {
    if (s.approverUserId && !(await db('users').where({ id: s.approverUserId, is_active: true }).first('id'))) throw badRequest('A named approver is not an active user');
  }
}

async function writeSteps(trx: typeof db, ruleId: number, steps: z.infer<typeof stepSchema>[]) {
  await trx('approval_rule_steps').where({ rule_id: ruleId }).delete();
  await trx('approval_rule_steps').insert(steps.map((s) => ({ rule_id: ruleId, step_order: s.stepOrder, approver_user_id: s.approverUserId ?? null, approver_role: s.approverRole ?? null })));
}

approvalsRouter.post('/rules', requirePermission('approvalRule:manage'), async (req, res) => {
  const body = parse(ruleSchema, req.body);
  await assertRuleRefs(body);
  const id = await db.transaction(async (trx) => {
    const [newId] = await trx('approval_rules').insert({ name: body.name, contract_type_id: body.contractTypeId, min_value: body.minValue, max_value: body.maxValue, priority: body.priority, is_active: body.isActive });
    await writeSteps(trx as unknown as typeof db, newId, body.steps);
    await writeAudit(trx, auditFor(req, { action: 'approval_rule.create', entityType: 'approval_rule', entityId: newId, details: { name: body.name, steps: body.steps.length } }));
    return newId;
  });
  res.status(201).json((await loadRules()).find((r) => r.id === id));
});

approvalsRouter.put('/rules/:id', requirePermission('approvalRule:manage'), async (req, res) => {
  const id = idParam(req);
  const body = parse(ruleSchema, req.body);
  if (!(await db('approval_rules').where({ id }).first('id'))) throw notFound('Approval rule');
  await assertRuleRefs(body);
  await db.transaction(async (trx) => {
    await trx('approval_rules').where({ id }).update({ name: body.name, contract_type_id: body.contractTypeId, min_value: body.minValue, max_value: body.maxValue, priority: body.priority, is_active: body.isActive });
    await writeSteps(trx as unknown as typeof db, id, body.steps);
    await writeAudit(trx, auditFor(req, { action: 'approval_rule.update', entityType: 'approval_rule', entityId: id, details: { name: body.name, steps: body.steps.length } }));
  });
  res.json((await loadRules()).find((r) => r.id === id));
});

approvalsRouter.delete('/rules/:id', requirePermission('approvalRule:manage'), async (req, res) => {
  const id = idParam(req);
  const rule = await db('approval_rules').where({ id }).first('id', 'name');
  if (!rule) throw notFound('Approval rule');
  await db.transaction(async (trx) => {
    await trx('approval_rules').where({ id }).delete(); // requests keep their rule name snapshot
    await writeAudit(trx, auditFor(req, { action: 'approval_rule.delete', entityType: 'approval_rule', entityId: id, details: { name: rule.name } }));
  });
  res.status(204).end();
});
