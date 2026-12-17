import type { Knex } from 'knex';
import type { z } from 'zod';
import { db } from '../../db/knex';
import { likeEscape } from '../../lib/http';
import type { listQuerySchema } from './contracts.schemas';
import { notFound } from '../../lib/errors';
import { can, canModifyContract, type Actor } from '../../lib/permissions';
import { loadDocuments } from '../documents/documents.routes';
import { manualTransitionsFrom } from './lifecycle';
import { visibleContracts, type ContractRow } from './visibility';
import { deletionCheck } from './retention';
import { todayInTz } from '../../lib/dates';
import { getSettings } from '../settings/settings.service';

/** Visible contracts joined with the names the UI shows. */
export function contractsWithNames(user: Actor) {
  return withNames(visibleContracts(user));
}

export type ContractFilters = z.infer<typeof listQuerySchema>;

/**
 * Visible contracts narrowed by the list filters, without the name joins (alias `c`).
 * Shared by the list, the CSV export and reports. Add the names with `withNames` only for the rows
 * you return: counting through five joins was the slowest part of the list at 50,000 contracts.
 *
 * Text search is a set of indexed lookups combined with OR, each written as `c.id IN (...)` /
 * `c.party_id IN (...)`, so MySQL can use the FULLTEXT indexes instead of evaluating MATCH per row.
 */
export function filteredContracts(user: Actor, f: Omit<ContractFilters, 'page' | 'pageSize' | 'sort' | 'dir'>) {
  const q = visibleContracts(user);
  if (f.q) {
    const text = f.q;
    const like = `%${likeEscape(text)}%`;
    q.where((b) => {
      b.whereIn('c.id', db('contracts').select('id').whereRaw('MATCH(title, description) AGAINST (? IN NATURAL LANGUAGE MODE)', [text]))
        .orWhere('c.title', 'like', like)
        .orWhere('c.reference_number', 'like', like)
        .orWhereIn('c.party_id', db('parties').select('id').where('name', 'like', like));
      if (f.inDocuments === 'true') {
        b.orWhereIn('c.id', db('document_texts').select('contract_id').whereRaw('MATCH(content) AGAINST (? IN NATURAL LANGUAGE MODE)', [text]));
      }
    });
  }
  if (f.status) q.where('c.status', f.status);
  if (f.typeId) q.where('c.contract_type_id', f.typeId);
  if (f.partyId) q.where('c.party_id', f.partyId);
  if (f.entityId) q.where('c.legal_entity_id', f.entityId);
  if (f.ownerId) q.where((b) => b.where('c.business_owner_id', f.ownerId!).orWhere('c.legal_owner_id', f.ownerId!));
  if (f.tag) {
    q.whereExists(function () {
      this.select(db.raw('1')).from('contract_tags as ct').join('tags as g', 'g.id', 'ct.tag_id').whereRaw('ct.contract_id = c.id').where('g.name', f.tag!);
    });
  }
  if (f.startFrom) q.where('c.start_date', '>=', f.startFrom);
  if (f.startTo) q.where('c.start_date', '<=', f.startTo);
  if (f.endFrom) q.where('c.end_date', '>=', f.endFrom);
  if (f.endTo) q.where('c.end_date', '<=', f.endTo);
  if (f.noticeFrom) q.where('c.notice_deadline', '>=', f.noticeFrom);
  if (f.noticeTo) q.where('c.notice_deadline', '<=', f.noticeTo);
  if (f.valueMin !== undefined) q.where('c.value', '>=', f.valueMin);
  if (f.valueMax !== undefined) q.where('c.value', '<=', f.valueMax);
  return q;
}

/** Adds the joins for the names the UI shows (type, counterparty, owners, entity). */
export function withNames<Q extends Knex.QueryBuilder>(q: Q): Q {
  return q
    .join('contract_types as t', 't.id', 'c.contract_type_id')
    .join('parties as p', 'p.id', 'c.party_id')
    .join('users as bo', 'bo.id', 'c.business_owner_id')
    .leftJoin('users as lo', 'lo.id', 'c.legal_owner_id')
    .leftJoin('legal_entities as le', 'le.id', 'c.legal_entity_id') as Q;
}

export const LIST_COLUMNS = [
  'c.id',
  'c.reference_number',
  'c.title',
  'c.status',
  'c.contract_type_id',
  'c.party_id',
  'c.legal_entity_id',
  'c.business_owner_id',
  'c.legal_owner_id',
  'c.start_date',
  'c.end_date',
  'c.executed_date',
  'c.value',
  'c.currency',
  'c.auto_renew',
  'c.renewal_term_months',
  'c.notice_period_days',
  'c.notice_deadline',
  'c.is_restricted',
  'c.legal_hold',
  'c.status_changed_at',
  'c.created_at',
  'c.updated_at',
  't.name as type_name',
  'p.name as party_name',
  'bo.name as business_owner_name',
  'lo.name as legal_owner_name',
  'le.name as legal_entity_name',
];

export async function tagsFor(ids: number[]): Promise<Map<number, string[]>> {
  const map = new Map<number, string[]>();
  if (!ids.length) return map;
  const rows = await db('contract_tags as ct').join('tags as g', 'g.id', 'ct.tag_id').whereIn('ct.contract_id', ids).orderBy('g.name').select('ct.contract_id', 'g.name');
  for (const r of rows) map.set(r.contractId, [...(map.get(r.contractId) ?? []), r.name]);
  return map;
}

/** Links to contracts the viewer is allowed to see. A link to a hidden contract is simply not shown. */
async function linksFor(user: Actor, id: number) {
  const cols = ['l.id as link_id', 'l.link_type as type', 'c.id as contract_id', 'c.reference_number', 'c.title', 'c.status'];
  const [outgoing, incoming] = await Promise.all([
    visibleContracts(user).join('contract_links as l', 'l.target_contract_id', 'c.id').where('l.source_contract_id', id).select(cols),
    visibleContracts(user).join('contract_links as l', 'l.source_contract_id', 'c.id').where('l.target_contract_id', id).select(cols),
  ]);
  return [...outgoing.map((l) => ({ ...l, direction: 'outgoing' })), ...incoming.map((l) => ({ ...l, direction: 'incoming' }))];
}

export async function loadDetail(user: Actor & { email?: string }, id: number) {
  const row = await contractsWithNames(user)
    .where('c.id', id)
    .first([...LIST_COLUMNS, 'c.description', 'c.created_by', 'c.legal_hold_reason']);
  if (!row) throw notFound('Contract');

  const canRestrict = can(user.role, 'contract:restrict');
  const [tags, documents, statusHistory, links, watchers, accessUsers] = await Promise.all([
    tagsFor([id]),
    loadDocuments(id),
    db('contract_status_history as h')
      .leftJoin('users as u', 'u.id', 'h.changed_by')
      .where('h.contract_id', id)
      .orderBy('h.id', 'desc')
      .select('h.id', 'h.from_status', 'h.to_status', 'h.comment', 'h.created_at', 'u.name as changed_by_name'),
    linksFor(user, id),
    db('contract_watchers as w').join('users as u', 'u.id', 'w.user_id').where('w.contract_id', id).orderBy('u.name').select('u.id', 'u.name'),
    canRestrict
      ? db('contract_access as a').join('users as u', 'u.id', 'a.user_id').where('a.contract_id', id).orderBy('u.name').select('u.id', 'u.name')
      : Promise.resolve([]),
  ]);

  const isLegal = user.role === 'admin' || user.role === 'legal';
  const deletion = await deletionCheck(db, row as ContractRow, todayInTz((await getSettings()).timezone));
  const canEdit = canModifyContract(user, { businessOwnerId: row.businessOwnerId, createdBy: row.createdBy });
  const transitions = can(user.role, 'contract:status')
    ? manualTransitionsFrom(row.status).map((t) => ({ to: t.to, label: t.label, commentRequired: t.commentRequired }))
    : [];

  return {
    ...row,
    tags: tags.get(id) ?? [],
    documents,
    retainUntil: deletion.retainUntil,
    statusHistory,
    links,
    watchers,
    accessUsers: canRestrict ? accessUsers : undefined,
    permissions: {
      canEdit,
      canTransfer: can(user.role, 'contract:transfer'),
      canMarkExecuted: can(user.role, 'document:markExecuted'),
      canSubmit: row.status === 'draft' && canEdit && can(user.role, 'contract:submit'),
      canCancelApproval: row.status === 'in_review' && (isLegal || canEdit),
      canRestrict,
      canComment: can(user.role, 'comment:create'),
      canManageWatchers: canEdit || isLegal,
      canLink: canEdit,
      transitions,
      canDelete: can(user.role, 'contract:delete') && deletion.allowed,
      deleteBlockedReason: can(user.role, 'contract:delete') && !deletion.allowed ? deletion.reason : undefined,
      canLegalHold: can(user.role, 'contract:legalHold'),
    },
  };
}
