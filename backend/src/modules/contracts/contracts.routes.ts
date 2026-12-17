import { Router } from 'express';
import type { Knex } from 'knex';
import crypto from 'node:crypto';
import { db, type DbExecutor } from '../../db/knex';
import { badRequest, conflict, forbidden, notFound } from '../../lib/errors';
import { computeNoticeDeadline } from '../../lib/dates';
import { idParam, pageResult, parse } from '../../lib/http';
import { can, canModifyContract } from '../../lib/permissions';
import { authenticate, requirePermission } from '../../middleware/auth';
import { auditFor, writeAudit } from '../audit/audit.service';
import { notify } from '../notifications/notify';
import { filteredContracts, LIST_COLUMNS, loadDetail, tagsFor, withNames } from './contracts.shared';
import {
  createContractSchema,
  datesInOrder,
  listQuerySchema,
  SORT_COLUMNS,
  transferAllSchema,
  transferSchema,
  updateContractSchema,
} from './contracts.schemas';
import { registerWorkflowRoutes } from './contracts.workflow';
import { registerRetentionRoutes } from './retention';
import { getVisibleContract, usersWithAccess, visibleContracts } from './visibility';

export const contractsRouter = Router();
contractsRouter.use(authenticate);

const snake = (s: string) => s.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`);

/** Fields that make up what was agreed. They are fixed once a contract leaves draft. */
const MAIN_TERMS = ['title', 'contractTypeId', 'partyId', 'legalEntityId', 'value', 'currency', 'description'];
/** Dates and renewal settings. After draft they can still be corrected, but only by legal or an administrator. */
const DEADLINE_TERMS = ['startDate', 'endDate', 'executedDate', 'autoRenew', 'renewalTermMonths', 'noticePeriodDays'];

async function setTags(trx: Knex.Transaction, contractId: number, names: string[]) {
  await trx('contract_tags').where({ contract_id: contractId }).delete();
  const unique = [...new Set(names)];
  if (!unique.length) return;
  await trx('tags').insert(unique.map((name) => ({ name }))).onConflict('name').ignore();
  const rows = await trx('tags').whereIn('name', unique).select('id');
  await trx('contract_tags').insert(rows.map((r) => ({ contract_id: contractId, tag_id: r.id })));
}

/** Referenced rows must exist and be active; owners must be active users. */
async function assertReferences(exec: DbExecutor, v: Record<string, unknown>) {
  const checks: Array<[string, Promise<unknown>]> = [];
  if (v.contractTypeId != null) checks.push(['Contract type', Promise.resolve(exec('contract_types').where({ id: v.contractTypeId as number, is_active: true }).first('id'))]);
  if (v.partyId != null) checks.push(['Counterparty', Promise.resolve(exec('parties').where({ id: v.partyId as number }).whereNull('deleted_at').first('id'))]);
  if (v.legalEntityId != null) checks.push(['Legal entity', Promise.resolve(exec('legal_entities').where({ id: v.legalEntityId as number, is_active: true }).first('id'))]);
  if (v.businessOwnerId != null) checks.push(['Business owner', Promise.resolve(exec('users').where({ id: v.businessOwnerId as number, is_active: true }).first('id'))]);
  if (v.legalOwnerId != null) checks.push(['Legal owner', Promise.resolve(exec('users').where({ id: v.legalOwnerId as number, is_active: true }).first('id'))]);
  for (const [label, p] of checks) {
    if (!(await p)) throw badRequest(`${label} is invalid or inactive`);
  }
}

const short = (v: unknown) => (typeof v === 'string' && v.length > 200 ? `${v.slice(0, 200)}…` : v);

function assertRenewalConsistent(autoRenew: boolean, renewalTermMonths: number | null | undefined) {
  if (autoRenew && !renewalTermMonths) throw badRequest('Set the renewal term in months when a contract renews automatically');
}

// ---------- list ----------

contractsRouter.get('/', async (req, res) => {
  const f = parse(listQuerySchema, req.query);
  const q = filteredContracts(req.user!, f);

  // Page of ids first, from the contracts table alone; names are joined for those rows only.
  // Deep pages no longer join names for every skipped row. The count runs in parallel.
  const idQuery = q.clone().select('c.id');
  if (f.sort === 'partyName') idQuery.join('parties as p', 'p.id', 'c.party_id');
  idQuery.orderBy(SORT_COLUMNS[f.sort], f.dir).orderBy('c.id', 'desc').limit(f.pageSize).offset((f.page - 1) * f.pageSize);
  const [[{ total }], idRows] = await Promise.all([q.clone().count({ total: '*' }), idQuery]);
  const ids = idRows.map((r) => r.id as number);
  const byId = new Map<number, Record<string, unknown> & { id: number }>();
  if (ids.length) {
    for (const row of await withNames(db('contracts as c')).whereIn('c.id', ids).select(LIST_COLUMNS)) byId.set(row.id, row);
  }
  const items = ids.map((id) => byId.get(id)!).filter(Boolean);

  const tags = await tagsFor(items.map((i) => i.id));
  // Tell the UI which results were found only through their documents.
  let docHits = new Set<number>();
  if (f.q && f.inDocuments === 'true' && items.length) {
    const rows = await db('document_texts as dt')
      .whereIn('dt.contract_id', items.map((i) => i.id))
      .whereRaw('MATCH(dt.content) AGAINST (? IN NATURAL LANGUAGE MODE)', [f.q])
      .distinct('dt.contract_id');
    docHits = new Set(rows.map((r) => r.contractId as number));
  }
  res.json(pageResult(items.map((i) => ({ ...i, tags: tags.get(i.id) ?? [], matchedInDocument: docHits.has(i.id) })), Number(total), f.page, f.pageSize));
});

// ---------- create ----------

contractsRouter.post('/', requirePermission('contract:create'), async (req, res) => {
  const body = parse(createContractSchema, req.body);
  if (!datesInOrder(body.startDate, body.endDate)) throw badRequest('End date must be on or after the start date');
  assertRenewalConsistent(body.autoRenew, body.renewalTermMonths);
  const businessOwnerId = body.businessOwnerId ?? req.user!.id;
  await assertReferences(db, { ...body, businessOwnerId });

  try {
    const id = await db.transaction(async (trx) => {
      const [newId] = await trx('contracts').insert({
        reference_number: body.referenceNumber ?? `TMP-${crypto.randomUUID()}`,
        title: body.title,
        contract_type_id: body.contractTypeId,
        status: 'draft',
        party_id: body.partyId,
        legal_entity_id: body.legalEntityId ?? null,
        business_owner_id: businessOwnerId,
        legal_owner_id: body.legalOwnerId ?? null,
        start_date: body.startDate ?? null,
        end_date: body.endDate ?? null,
        executed_date: body.executedDate ?? null,
        value: body.value ?? null,
        currency: body.currency,
        description: body.description ?? null,
        auto_renew: body.autoRenew,
        renewal_term_months: body.renewalTermMonths ?? null,
        notice_period_days: body.noticePeriodDays ?? null,
        notice_deadline: computeNoticeDeadline(body.endDate, body.noticePeriodDays),
        created_by: req.user!.id,
      });
      if (!body.referenceNumber) {
        const ref = `CON-${new Date().getUTCFullYear()}-${String(newId).padStart(5, '0')}`;
        await trx('contracts').where({ id: newId }).update({ reference_number: ref });
      }
      await setTags(trx, newId, body.tags);
      await trx('contract_status_history').insert({ contract_id: newId, from_status: null, to_status: 'draft', changed_by: req.user!.id, comment: 'Created' });
      await writeAudit(
        trx,
        auditFor(req, { action: 'contract.create', entityType: 'contract', entityId: newId, details: { title: body.title, partyId: body.partyId, contractTypeId: body.contractTypeId } }),
      );
      return newId;
    });
    res.status(201).json(await loadDetail(req.user!, id));
  } catch (e) {
    if ((e as { code?: string }).code === 'ER_DUP_ENTRY') throw conflict('That reference number is already in use');
    throw e;
  }
});

// ---------- bulk ownership transfer (registered before /:id) ----------

contractsRouter.post('/transfer-all', requirePermission('contract:transfer'), async (req, res) => {
  const { fromUserId, toUserId } = parse(transferAllSchema, req.body);
  await assertReferences(db, { businessOwnerId: toUserId });
  if (!(await db('users').where({ id: fromUserId }).first('id'))) throw notFound('User');

  // Only contracts the actor can see are moved, so a restricted contract is never handed over blind.
  const result = await db.transaction(async (trx) => {
    const ids = async (column: 'business_owner_id' | 'legal_owner_id') =>
      (await visibleContracts(req.user!).where(`c.${column}`, fromUserId).select('c.id')).map((r) => r.id as number);
    const businessIds = await ids('business_owner_id');
    const legalIds = await ids('legal_owner_id');
    if (businessIds.length) await trx('contracts').whereIn('id', businessIds).update({ business_owner_id: toUserId });
    if (legalIds.length) await trx('contracts').whereIn('id', legalIds).update({ legal_owner_id: toUserId });
    await writeAudit(trx, auditFor(req, { action: 'contract.transfer_all', entityType: 'user', entityId: fromUserId, details: { toUserId, businessOwnerCount: businessIds.length, legalOwnerCount: legalIds.length } }));
    if (businessIds.length + legalIds.length) {
      await notify(trx, [toUserId], {
        type: 'ownership',
        title: `${businessIds.length + legalIds.length} contract assignment(s) transferred to you`,
        body: `${req.user!.name} transferred contract ownership to you.`,
        link: `/contracts?ownerId=${toUserId}`,
      });
    }
    return { businessOwnerCount: businessIds.length, legalOwnerCount: legalIds.length };
  });
  res.json(result);
});

// ---------- detail ----------

contractsRouter.get('/:id', async (req, res) => {
  const id = idParam(req);
  const detail = await loadDetail(req.user!, id);
  if (detail.isRestricted) {
    await writeAudit(db, auditFor(req, { action: 'contract.view_restricted', entityType: 'contract', entityId: id }));
  }
  res.json(detail);
});

// ---------- update ----------

contractsRouter.patch('/:id', requirePermission('contract:update'), async (req, res) => {
  const id = idParam(req);
  const body = parse(updateContractSchema, req.body);
  const existing = await getVisibleContract(req.user!, id);
  if (!canModifyContract(req.user!, existing)) throw forbidden();

  const ownerChange =
    (body.businessOwnerId !== undefined && body.businessOwnerId !== existing.businessOwnerId) ||
    (body.legalOwnerId !== undefined && body.legalOwnerId !== existing.legalOwnerId);
  if (ownerChange && !can(req.user!.role, 'contract:transfer')) throw forbidden('Only legal or admin can change owners');

  const { tags, ...columns } = body;
  const update: Record<string, unknown> = {};
  const changes: Record<string, { from: unknown; to: unknown }> = {};
  for (const [key, value] of Object.entries(columns)) {
    if (existing[key] !== value) {
      update[snake(key)] = value;
      changes[key] = { from: short(existing[key]), to: short(value) };
    }
  }

  const currentTags = (await tagsFor([id])).get(id) ?? [];
  const tagsChanged = tags !== undefined && JSON.stringify([...new Set(tags)].sort()) !== JSON.stringify([...currentTags].sort());
  if (tagsChanged) changes.tags = { from: currentTags, to: [...new Set(tags)].sort() };

  // Edit locks by status (see MAIN_TERMS / DEADLINE_TERMS).
  const changedKeys = Object.keys(changes).filter((k) => k !== 'tags');
  const isLegal = req.user!.role === 'admin' || req.user!.role === 'legal';
  if (changedKeys.length) {
    if (['in_review', 'expired', 'terminated'].includes(existing.status)) {
      const why = existing.status === 'in_review' ? 'is under review' : `is ${existing.status}`;
      throw conflict(`This contract ${why}, so only its tags can be changed.`);
    }
    if (existing.status !== 'draft') {
      if (changedKeys.some((k) => MAIN_TERMS.includes(k))) {
        throw conflict('The main terms cannot be edited after approval. Upload a new document version or link an amendment instead.');
      }
      if (changedKeys.some((k) => DEADLINE_TERMS.includes(k)) && !isLegal) throw forbidden('Only legal or an administrator can change dates or renewal terms after approval');
    }
  }

  const merged = { ...existing, ...columns } as typeof existing;
  if (!datesInOrder(merged.startDate, merged.endDate)) throw badRequest('End date must be on or after the start date');
  assertRenewalConsistent(merged.autoRenew, merged.renewalTermMonths);
  await assertReferences(db, body);
  if ('endDate' in changes || 'noticePeriodDays' in changes) {
    update.notice_deadline = computeNoticeDeadline(merged.endDate, merged.noticePeriodDays);
  }

  if (Object.keys(changes).length) {
    try {
      await db.transaction(async (trx) => {
        if (Object.keys(update).length) await trx('contracts').where({ id }).update(update);
        else await trx('contracts').where({ id }).update({ updated_at: trx.fn.now() });
        if (tagsChanged) await setTags(trx, id, tags!);
        await writeAudit(trx, auditFor(req, { action: 'contract.update', entityType: 'contract', entityId: id, details: { changes } }));
      });
    } catch (e) {
      if ((e as { code?: string }).code === 'ER_DUP_ENTRY') throw conflict('That reference number is already in use');
      throw e;
    }
  }
  res.json(await loadDetail(req.user!, id));
});

// ---------- single transfer ----------

contractsRouter.post('/:id/transfer', requirePermission('contract:transfer'), async (req, res) => {
  const id = idParam(req);
  const body = parse(transferSchema, req.body);
  const existing = await getVisibleContract(req.user!, id);
  await assertReferences(db, body);

  const update: Record<string, unknown> = {};
  if (body.businessOwnerId !== undefined) update.business_owner_id = body.businessOwnerId;
  if (body.legalOwnerId !== undefined) update.legal_owner_id = body.legalOwnerId;

  await db.transaction(async (trx) => {
    await trx('contracts').where({ id }).update(update);
    await writeAudit(
      trx,
      auditFor(req, {
        action: 'contract.transfer',
        entityType: 'contract',
        entityId: id,
        details: {
          businessOwner: body.businessOwnerId !== undefined ? { from: existing.businessOwnerId, to: body.businessOwnerId } : undefined,
          legalOwner: body.legalOwnerId !== undefined ? { from: existing.legalOwnerId, to: body.legalOwnerId } : undefined,
        },
      }),
    );
    const newOwners = [body.businessOwnerId, body.legalOwnerId].filter((x): x is number => !!x && x !== req.user!.id);
    await notify(trx, await usersWithAccess(trx, { ...existing, ...{ businessOwnerId: body.businessOwnerId ?? existing.businessOwnerId, legalOwnerId: body.legalOwnerId ?? existing.legalOwnerId } }, newOwners), {
      type: 'ownership',
      title: `You are now an owner of ${existing.title}`,
      body: `${req.user!.name} assigned ${existing.referenceNumber} to you.`,
      link: `/contracts/${id}`,
      contractId: id,
    });
  });
  res.json(await loadDetail(req.user!, id));
});

registerWorkflowRoutes(contractsRouter);
registerRetentionRoutes(contractsRouter);
