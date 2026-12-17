import type { DbExecutor } from '../../db/knex';
import { conflict } from '../../lib/errors';
import { writeAudit } from '../audit/audit.service';

export const STATUSES = ['draft', 'in_review', 'approved', 'signed', 'active', 'expired', 'terminated'] as const;
export type Status = (typeof STATUSES)[number];

/** Statuses in which a contract is in force, so deadlines and reminders apply. */
export const LIVE_STATUSES: Status[] = ['signed', 'active'];
export const TERMINAL_STATUSES: Status[] = ['expired', 'terminated'];

export interface ManualTransition {
  from: Status;
  to: Status;
  commentRequired: boolean;
  label: string;
}

/**
 * Moves a person with the contract:status permission can make by hand.
 * Other moves are made by the system: draft -> in_review (submit), in_review -> approved/draft
 * (approval outcome), signed -> active (start date), active -> expired (end date), plus auto-renewal.
 */
export const MANUAL_TRANSITIONS: ManualTransition[] = [
  { from: 'approved', to: 'signed', commentRequired: false, label: 'Mark as signed' },
  { from: 'signed', to: 'active', commentRequired: false, label: 'Activate' },
  { from: 'approved', to: 'draft', commentRequired: true, label: 'Reopen as draft' },
  { from: 'signed', to: 'terminated', commentRequired: true, label: 'Terminate' },
  { from: 'active', to: 'terminated', commentRequired: true, label: 'Terminate' },
];

export const manualTransitionsFrom = (status: string) => MANUAL_TRANSITIONS.filter((t) => t.from === status);

export interface StatusActor {
  id: number | null; // null = the system
  email: string | null;
}

interface ContractRef {
  id: number;
  status: string;
}

export async function applyStatus(
  exec: DbExecutor,
  contract: ContractRef,
  to: Status,
  actor: StatusActor,
  opts: { comment?: string | null; ip?: string | null; auditAction?: string; extra?: Record<string, unknown> } = {},
): Promise<void> {
  // The WHERE on the current status makes concurrent moves fail instead of overwriting each other.
  const updated = await exec('contracts').where({ id: contract.id, status: contract.status }).update({ status: to, status_changed_at: exec.fn.now() });
  if (!updated) throw conflict('The contract status changed while you were working. Reload and try again.');

  await exec('contract_status_history').insert({
    contract_id: contract.id,
    from_status: contract.status,
    to_status: to,
    changed_by: actor.id,
    comment: opts.comment ?? null,
  });
  await writeAudit(exec, {
    userId: actor.id,
    userEmail: actor.email ?? 'system',
    action: opts.auditAction ?? 'contract.status_change',
    entityType: 'contract',
    entityId: contract.id,
    details: { from: contract.status, to, comment: opts.comment ?? undefined, ...opts.extra },
    ip: opts.ip ?? null,
  });
}

/** A contract can only be marked signed with an executed copy on file and an executed date. */
export async function assertReadyToSign(exec: DbExecutor, contractId: number, executedDate: string | null) {
  const missing: string[] = [];
  const executed = await exec('document_versions').where({ contract_id: contractId, is_executed: true }).first('id');
  if (!executed) missing.push('an executed copy (mark one uploaded document version as executed)');
  if (!executedDate) missing.push('an executed date');
  if (missing.length) throw conflict(`Before signing, add ${missing.join(' and ')}.`);
}
