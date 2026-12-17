import { Router, type Router as RouterType } from 'express';
import { z } from 'zod';
import { db, type DbExecutor } from '../../db/knex';
import { addMonths, todayInTz } from '../../lib/dates';
import { conflict, notFound } from '../../lib/errors';
import { idParam, pageQuery, pageResult, parse } from '../../lib/http';
import { authenticate, requirePermission } from '../../middleware/auth';
import { auditFor, writeAudit } from '../audit/audit.service';
import { getSettings } from '../settings/settings.service';
import { loadDetail } from './contracts.shared';
import { getVisibleContract, type ContractRow } from './visibility';

export type DeletionCheck = { allowed: true; retainUntil: string | null } | { allowed: false; reason: string; retainUntil: string | null };

/**
 * Business rule 6: a contract under legal hold or inside its retention period cannot be deleted.
 * Live contracts (in review, signed, active) must be ended or withdrawn first, so nothing in force
 * disappears by accident. Drafts and approved-but-unsigned contracts were never executed, so no
 * retention period applies to them.
 * The retention clock starts at the end date, or the date the contract was terminated if earlier.
 */
export async function deletionCheck(exec: DbExecutor, c: ContractRow, today: string): Promise<DeletionCheck> {
  const type = await exec('contract_types').where({ id: c.contractTypeId }).first('retention_years');
  const years: number | null = type?.retentionYears ?? null;

  let retainUntil: string | null = null;
  if (years && ['expired', 'terminated'].includes(c.status)) {
    const changed = c.statusChangedAt ? new Date(c.statusChangedAt as string).toISOString().slice(0, 10) : null;
    const start = [c.endDate, changed].filter((d): d is string => !!d).sort()[0] ?? today;
    retainUntil = addMonths(start, years * 12);
  }

  if (c.legalHold) return { allowed: false, reason: `This contract is under legal hold${c.legalHoldReason ? `: ${c.legalHoldReason}` : ''}.`, retainUntil };
  if (c.status === 'in_review') return { allowed: false, reason: 'Cancel the approval before deleting this contract.', retainUntil };
  if (c.status === 'signed' || c.status === 'active') return { allowed: false, reason: 'This contract is in force. Terminate it before deleting it.', retainUntil };
  if (retainUntil && today < retainUntil) {
    return { allowed: false, reason: `This contract must be kept until ${retainUntil} under the ${years}-year retention rule for its type.`, retainUntil };
  }
  return { allowed: true, retainUntil };
}

export function registerRetentionRoutes(router: RouterType) {
  router.delete('/:id', requirePermission('contract:delete'), async (req, res) => {
    const id = idParam(req);
    const { reason } = parse(z.object({ reason: z.string().trim().min(1, 'Give a reason for deleting').max(500) }).strict(), req.body ?? {});
    await getVisibleContract(req.user!, id);
    const today = todayInTz((await getSettings()).timezone);

    await db.transaction(async (trx) => {
      const c = (await trx('contracts').where({ id }).whereNull('deleted_at').forUpdate().first()) as ContractRow | undefined;
      if (!c) throw notFound('Contract');
      const check = await deletionCheck(trx, c, today);
      if (!check.allowed) throw conflict(check.reason);
      await trx('contracts').where({ id }).update({ deleted_at: new Date(), deleted_by: req.user!.id, delete_reason: reason });
      await writeAudit(trx, auditFor(req, { action: 'contract.delete', entityType: 'contract', entityId: id, details: { reason, referenceNumber: c.referenceNumber, title: c.title } }));
    });
    res.status(204).end();
  });

  router.put('/:id/legal-hold', requirePermission('contract:legalHold'), async (req, res) => {
    const id = idParam(req);
    const body = parse(z.object({ onHold: z.boolean(), reason: z.string().trim().max(500).nullish() }).strict(), req.body);
    if (body.onHold && !body.reason) throw conflict('Give a reason for the legal hold.');
    await getVisibleContract(req.user!, id);
    await db.transaction(async (trx) => {
      await trx('contracts').where({ id }).update({ legal_hold: body.onHold, legal_hold_reason: body.onHold ? body.reason : null });
      await writeAudit(trx, auditFor(req, { action: body.onHold ? 'contract.legal_hold_on' : 'contract.legal_hold_off', entityType: 'contract', entityId: id, details: { reason: body.reason ?? undefined } }));
    });
    res.json(await loadDetail(req.user!, id));
  });
}

/** Deleted contracts (administrators only), mounted at /api/trash. */
export const trashRouter = Router();
trashRouter.use(authenticate, requirePermission('contract:restore'));

trashRouter.get('/', async (req, res) => {
  const { page, pageSize } = parse(pageQuery, req.query);
  const base = db('contracts as c').whereNotNull('c.deleted_at');
  const [{ total }] = await base.clone().count({ total: '*' });
  const items = await base
    .clone()
    .join('parties as p', 'p.id', 'c.party_id')
    .leftJoin('users as d', 'd.id', 'c.deleted_by')
    .orderBy('c.deleted_at', 'desc')
    .limit(pageSize)
    .offset((page - 1) * pageSize)
    .select('c.id', 'c.reference_number', 'c.title', 'c.status', 'c.deleted_at', 'c.delete_reason', 'p.name as party_name', 'd.name as deleted_by_name');
  res.json(pageResult(items, Number(total), page, pageSize));
});

trashRouter.post('/:id/restore', async (req, res) => {
  const id = idParam(req);
  const c = await db('contracts').where({ id }).whereNotNull('deleted_at').first('id', 'reference_number');
  if (!c) throw notFound('Deleted contract');
  await db.transaction(async (trx) => {
    await trx('contracts').where({ id }).update({ deleted_at: null, deleted_by: null, delete_reason: null });
    await writeAudit(trx, auditFor(req, { action: 'contract.restore', entityType: 'contract', entityId: id, details: { referenceNumber: c.referenceNumber } }));
  });
  res.json(await loadDetail(req.user!, id));
});
