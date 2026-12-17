import type { Router } from 'express';
import { z } from 'zod';
import { db, type DbExecutor } from '../../db/knex';
import { badRequest, conflict, forbidden, notFound } from '../../lib/errors';
import { idParam, parse } from '../../lib/http';
import { canModifyContract } from '../../lib/permissions';
import { requirePermission } from '../../middleware/auth';
import { auditFor, writeAudit } from '../audit/audit.service';
import * as approvals from '../approvals/approvals.service';
import { notify } from '../notifications/notify';
import { accessSchema, commentSchema, linkSchema, restrictSchema, statusChangeSchema } from './contracts.schemas';
import { loadDetail } from './contracts.shared';
import { applyStatus, assertReadyToSign, MANUAL_TRANSITIONS, type Status } from './lifecycle';
import { getVisibleContract, usersWithAccess, type ContractRow } from './visibility';

/** Owners and the creator: the people who should hear about what happens to a contract. */
const interested = (c: ContractRow) => [c.businessOwnerId, c.legalOwnerId, c.createdBy].filter((x): x is number => !!x);

/** Removes watchers who can no longer see a (now restricted) contract. */
async function pruneWatchers(exec: DbExecutor, contract: ContractRow) {
  const watchers = (await exec('contract_watchers').where({ contract_id: contract.id }).select('user_id')).map((w) => w.userId as number);
  const keep = new Set(await usersWithAccess(exec, contract, watchers));
  const drop = watchers.filter((id) => !keep.has(id));
  if (drop.length) await exec('contract_watchers').where({ contract_id: contract.id }).whereIn('user_id', drop).delete();
}

async function activeUserIds(ids: number[]) {
  if (!ids.length) return [];
  const rows = await db('users').whereIn('id', ids).where({ is_active: true }).select('id');
  if (rows.length !== new Set(ids).size) throw badRequest('One or more users are unknown or inactive');
  return rows.map((r) => r.id as number);
}

export function registerWorkflowRoutes(router: Router) {
  // ---------- lifecycle ----------

  router.post('/:id/status', requirePermission('contract:status'), async (req, res) => {
    const id = idParam(req);
    const body = parse(statusChangeSchema, req.body);
    await getVisibleContract(req.user!, id);

    await db.transaction(async (trx) => {
      const contract = (await trx('contracts').where({ id }).whereNull('deleted_at').forUpdate().first()) as ContractRow;
      const transition = MANUAL_TRANSITIONS.find((t) => t.from === contract.status && t.to === body.to);
      if (!transition) throw conflict(`A ${contract.status.replace('_', ' ')} contract cannot be moved to ${body.to.replace('_', ' ')}.`);
      if (transition.commentRequired && !body.comment) throw badRequest('A comment is required for this change.');
      if (body.to === 'signed') await assertReadyToSign(trx, id, contract.executedDate);

      await applyStatus(trx, contract, body.to as Status, { id: req.user!.id, email: req.user!.email }, { comment: body.comment ?? null, ip: req.ip });
      await notify(trx, await usersWithAccess(trx, contract, interested(contract).filter((u) => u !== req.user!.id)), {
        type: 'status_change',
        title: `${contract.title} is now ${body.to.replace('_', ' ')}`,
        body: `${req.user!.name} changed ${contract.referenceNumber} from ${contract.status.replace('_', ' ')} to ${body.to.replace('_', ' ')}.${body.comment ? `\n\n${body.comment}` : ''}`,
        link: `/contracts/${id}`,
        contractId: id,
        email: body.to === 'terminated',
      });
    });
    res.json(await loadDetail(req.user!, id));
  });

  router.post('/:id/submit', requirePermission('contract:submit'), async (req, res) => {
    const id = idParam(req);
    const contract = await getVisibleContract(req.user!, id);
    if (!canModifyContract(req.user!, contract)) throw forbidden();
    await approvals.submitForApproval(req.user!, id, req.ip ?? null);
    res.json(await loadDetail(req.user!, id));
  });

  router.post('/:id/approval/cancel', async (req, res) => {
    const id = idParam(req);
    const { comment } = parse(statusChangeSchema.pick({ comment: true }), req.body ?? {});
    await getVisibleContract(req.user!, id);
    await approvals.cancelRequest(req.user!, id, comment ?? null, req.ip ?? null);
    res.json(await loadDetail(req.user!, id));
  });

  router.get('/:id/approvals', async (req, res) => {
    res.json({ items: await approvals.loadApprovals(req.user!, idParam(req)) });
  });

  // ---------- confidentiality ----------

  router.put('/:id/restriction', requirePermission('contract:restrict'), async (req, res) => {
    const id = idParam(req);
    const { isRestricted } = parse(restrictSchema, req.body);
    const contract = await getVisibleContract(req.user!, id);
    if (contract.isRestricted === isRestricted) return void res.json(await loadDetail(req.user!, id));

    await db.transaction(async (trx) => {
      await trx('contracts').where({ id }).update({ is_restricted: isRestricted });
      if (isRestricted && req.user!.role !== 'admin') {
        // Whoever restricts a contract keeps access to it, otherwise they would lock themselves out.
        await trx('contract_access').insert({ contract_id: id, user_id: req.user!.id, granted_by: req.user!.id }).onConflict(['contract_id', 'user_id']).ignore();
      }
      if (isRestricted) await pruneWatchers(trx, { ...contract, isRestricted: true });
      await writeAudit(trx, auditFor(req, { action: isRestricted ? 'contract.restrict' : 'contract.unrestrict', entityType: 'contract', entityId: id }));
    });
    res.json(await loadDetail(req.user!, id));
  });

  router.put('/:id/access', requirePermission('contract:restrict'), async (req, res) => {
    const id = idParam(req);
    const { userIds } = parse(accessSchema, req.body);
    const contract = await getVisibleContract(req.user!, id);
    const wanted = await activeUserIds(userIds);

    await db.transaction(async (trx) => {
      const before = (await trx('contract_access').where({ contract_id: id }).select('user_id')).map((r) => r.userId as number);
      await trx('contract_access').where({ contract_id: id }).delete();
      // Keep the actor on the list unless they are an administrator (who always has access).
      const finalIds = new Set(wanted);
      if (contract.isRestricted && req.user!.role !== 'admin') finalIds.add(req.user!.id);
      if (finalIds.size) await trx('contract_access').insert([...finalIds].map((user_id) => ({ contract_id: id, user_id, granted_by: req.user!.id })));
      await pruneWatchers(trx, contract);
      await writeAudit(trx, auditFor(req, { action: 'contract.access_update', entityType: 'contract', entityId: id, details: { before, after: [...finalIds] } }));
    });
    res.json(await loadDetail(req.user!, id));
  });

  // ---------- reminder recipients ----------

  router.put('/:id/watchers', async (req, res) => {
    const id = idParam(req);
    const { userIds } = parse(accessSchema, req.body);
    const contract = await getVisibleContract(req.user!, id);
    const isLegal = req.user!.role === 'admin' || req.user!.role === 'legal';
    if (!isLegal && !canModifyContract(req.user!, contract)) throw forbidden();

    const wanted = await activeUserIds(userIds);
    const allowed = new Set(await usersWithAccess(db, contract, wanted));
    const blocked = wanted.filter((u) => !allowed.has(u));
    if (blocked.length) throw badRequest('Some of those users cannot see this restricted contract. Give them access first.');

    await db.transaction(async (trx) => {
      await trx('contract_watchers').where({ contract_id: id }).delete();
      if (wanted.length) await trx('contract_watchers').insert(wanted.map((user_id) => ({ contract_id: id, user_id })));
      await writeAudit(trx, auditFor(req, { action: 'contract.watchers_update', entityType: 'contract', entityId: id, details: { userIds: wanted } }));
    });
    res.json(await loadDetail(req.user!, id));
  });

  // ---------- relationships ----------

  router.post('/:id/links', async (req, res) => {
    const id = idParam(req);
    const body = parse(linkSchema.extend({ direction: z.enum(['outgoing', 'incoming']).default('outgoing') }), req.body);
    if (body.targetContractId === id) throw badRequest('A contract cannot be linked to itself');

    // "outgoing": this contract is the amendment / renewal / child of the other one. "incoming": the reverse.
    const sourceId = body.direction === 'outgoing' ? id : body.targetContractId;
    const targetId = body.direction === 'outgoing' ? body.targetContractId : id;
    const [here, other] = await Promise.all([getVisibleContract(req.user!, id), getVisibleContract(req.user!, body.targetContractId)]);
    const source = sourceId === id ? here : other;
    if (!canModifyContract(req.user!, source)) throw forbidden('You cannot edit the contract that would carry this link');

    const existing = await db('contract_links')
      .where({ source_contract_id: sourceId, target_contract_id: targetId })
      .orWhere({ source_contract_id: targetId, target_contract_id: sourceId })
      .first('id');
    if (existing) throw conflict('These contracts are already linked');
    if (body.type !== 'related' && (await createsCycle(sourceId, targetId))) throw conflict('That link would make a contract its own ancestor');

    const linkId = await db.transaction(async (trx) => {
      const [newId] = await trx('contract_links').insert({ source_contract_id: sourceId, target_contract_id: targetId, link_type: body.type, created_by: req.user!.id });
      await writeAudit(trx, auditFor(req, { action: 'contract.link_add', entityType: 'contract', entityId: id, details: { linkId: newId, type: body.type, sourceId, targetId } }));
      return newId;
    });
    res.status(201).json({ id: linkId, contract: await loadDetail(req.user!, id) });
  });

  router.delete('/:id/links/:linkId', async (req, res) => {
    const id = idParam(req);
    const linkId = idParam(req, 'linkId');
    const contract = await getVisibleContract(req.user!, id);
    if (!canModifyContract(req.user!, contract)) throw forbidden();
    const link = await db('contract_links').where({ id: linkId }).where((b) => b.where({ source_contract_id: id }).orWhere({ target_contract_id: id })).first();
    if (!link) throw notFound('Link');
    // The other end must be visible, otherwise the link's existence would be revealed by deleting it.
    await getVisibleContract(req.user!, link.sourceContractId === id ? link.targetContractId : link.sourceContractId);

    await db.transaction(async (trx) => {
      await trx('contract_links').where({ id: linkId }).delete();
      await writeAudit(trx, auditFor(req, { action: 'contract.link_remove', entityType: 'contract', entityId: id, details: { linkId, type: link.linkType, sourceId: link.sourceContractId, targetId: link.targetContractId } }));
    });
    res.status(204).end();
  });

  // ---------- comments ----------

  router.get('/:id/comments', async (req, res) => {
    const id = idParam(req);
    await getVisibleContract(req.user!, id);
    const items = await db('comments as m')
      .join('users as u', 'u.id', 'm.user_id')
      .where('m.contract_id', id)
      .orderBy('m.id')
      .select('m.id', 'm.body', 'm.created_at', 'u.id as user_id', 'u.name as user_name', 'u.role as user_role');
    res.json({ items });
  });

  router.post('/:id/comments', requirePermission('comment:create'), async (req, res) => {
    const id = idParam(req);
    const { body } = parse(commentSchema, req.body);
    const contract = await getVisibleContract(req.user!, id);

    const commentId = await db.transaction(async (trx) => {
      const [newId] = await trx('comments').insert({ contract_id: id, user_id: req.user!.id, body });
      await writeAudit(trx, auditFor(req, { action: 'comment.create', entityType: 'contract', entityId: id, details: { commentId: newId } }));
      await notify(trx, await usersWithAccess(trx, contract, interested(contract).filter((u) => u !== req.user!.id)), {
        type: 'comment',
        title: `New comment on ${contract.title}`,
        body: `${req.user!.name}: ${body.length > 300 ? `${body.slice(0, 300)}…` : body}`,
        link: `/contracts/${id}`,
        contractId: id,
        email: false,
      });
      return newId;
    });
    res.status(201).json({ id: commentId });
  });
}

/** True if making `source` a child of `target` would create a loop in the amendment/renewal/child hierarchy. */
async function createsCycle(sourceId: number, targetId: number): Promise<boolean> {
  const seen = new Set<number>();
  let frontier = [targetId];
  while (frontier.length) {
    if (frontier.includes(sourceId)) return true;
    frontier.forEach((f) => seen.add(f));
    const parents = await db('contract_links').whereIn('source_contract_id', frontier).whereNot({ link_type: 'related' }).select('target_contract_id');
    frontier = parents.map((p) => p.targetContractId as number).filter((p) => !seen.has(p));
  }
  return false;
}
