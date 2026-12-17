import type { Knex } from 'knex';
import { db, type DbExecutor } from '../../db/knex';
import { notFound } from '../../lib/errors';
import type { Actor } from '../../lib/permissions';

/**
 * Adds "this actor has access to the restricted contract c" to a query as a group of OR conditions.
 * Access comes from being an owner or the creator, or being on the contract's access list.
 * Administrators are handled by the caller (they see everything).
 */
export function grantsAccess(actor: Actor) {
  return function (this: Knex.QueryBuilder) {
    // COALESCE keeps the predicate two-valued, so negating it (NOT) is safe when legal_owner_id is NULL.
    this.where('c.business_owner_id', actor.id)
      .orWhereRaw('COALESCE(c.legal_owner_id, 0) = ?', [actor.id])
      .orWhere('c.created_by', actor.id)
      .orWhereExists(function () {
        this.select(db.raw('1'))
          .from('contract_access as ca')
          .whereRaw('ca.contract_id = c.id')
          .where('ca.user_id', actor.id);
      });
  };
}

/**
 * The single entry point for reading contracts on behalf of a user.
 *
 * Every list, detail, document, export, count and notification target that touches contracts must
 * start here, so the visibility rules (soft delete, restricted contracts) cannot be skipped by a new
 * endpoint. The query uses the alias `c`.
 */
export function visibleContracts(actor: Actor) {
  const q = db('contracts as c').whereNull('c.deleted_at');
  if (actor.role !== 'admin') {
    q.where(function () {
      this.where('c.is_restricted', false).orWhere(grantsAccess(actor));
    });
  }
  return q;
}

/** Row type returned by getVisibleContract (the columns the services rely on). */
export interface ContractRow {
  id: number;
  referenceNumber: string;
  title: string;
  status: string;
  contractTypeId: number;
  partyId: number;
  legalEntityId: number | null;
  businessOwnerId: number;
  legalOwnerId: number | null;
  createdBy: number;
  startDate: string | null;
  endDate: string | null;
  executedDate: string | null;
  value: number | null;
  currency: string;
  description: string | null;
  autoRenew: boolean;
  renewalTermMonths: number | null;
  noticePeriodDays: number | null;
  noticeDeadline: string | null;
  isRestricted: boolean;
  legalHold: boolean;
  legalHoldReason: string | null;
  statusChangedAt: Date | string | null;
  [key: string]: unknown;
}

/** Returns the contract row, or a 404 that is identical whether it is missing or not visible. */
export async function getVisibleContract(actor: Actor, id: number): Promise<ContractRow> {
  const row = await visibleContracts(actor).where('c.id', id).first('c.*');
  if (!row) throw notFound('Contract');
  return row as ContractRow;
}

/**
 * Of the given candidate users, returns those who could see the contract. For an unrestricted
 * contract that is everyone. Used before notifying people so a restricted contract never leaks.
 */
export async function usersWithAccess(
  exec: DbExecutor,
  contract: Pick<ContractRow, 'id' | 'isRestricted' | 'businessOwnerId' | 'legalOwnerId' | 'createdBy'>,
  candidateIds: number[],
): Promise<number[]> {
  const ids = [...new Set(candidateIds)];
  if (!ids.length || !contract.isRestricted) return ids;
  const rows = await exec('users as u')
    .whereIn('u.id', ids)
    .where('u.is_active', true)
    .where(function () {
      this.where('u.role', 'admin')
        .orWhereIn('u.id', [contract.businessOwnerId, contract.legalOwnerId ?? 0, contract.createdBy])
        .orWhereExists(function () {
          this.select(exec.raw('1')).from('contract_access as ca').whereRaw('ca.user_id = u.id').where('ca.contract_id', contract.id);
        });
    })
    .select('u.id');
  return rows.map((r) => r.id as number);
}
