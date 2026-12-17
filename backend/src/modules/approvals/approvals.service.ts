import { db, type DbExecutor } from '../../db/knex';
import { badRequest, conflict, forbidden, notFound } from '../../lib/errors';
import { todayInTz } from '../../lib/dates';
import type { Actor, Role } from '../../lib/permissions';
import { writeAudit } from '../audit/audit.service';
import { applyStatus } from '../contracts/lifecycle';
import { getVisibleContract, usersWithAccess, visibleContracts, type ContractRow } from '../contracts/visibility';
import { notify } from '../notifications/notify';
import { getSettings, type AppSettings } from '../settings/settings.service';

type Trx = Parameters<Parameters<typeof db.transaction>[0]>[0];

export interface ActorInfo extends Actor {
  email: string;
  name?: string;
}

interface StepSpec {
  stepOrder: number;
  approverUserId: number | null;
  approverRole: 'admin' | 'legal' | 'approver' | null;
}

export interface StepRow extends StepSpec {
  id: number;
  requestId: number;
  status: 'waiting' | 'pending' | 'approved' | 'rejected' | 'canceled';
  activatedAt: Date | null;
  lastRemindedAt: Date | null;
  escalatedAt: Date | null;
}

interface RequestRow {
  id: number;
  contractId: number;
  status: 'pending' | 'approved' | 'rejected' | 'canceled';
  submittedBy: number;
  ruleName: string;
}

export const ROLE_LABELS: Record<string, string> = { admin: 'Administrators', legal: 'Legal', approver: 'Approvers' };

// ---------- rule matching ----------

/** Picks the approval rule for a contract: highest priority, then type-specific over generic. */
export async function matchRule(exec: DbExecutor, contract: Pick<ContractRow, 'contractTypeId' | 'value'>) {
  const value = contract.value ?? 0;
  const rule = await exec('approval_rules')
    .where({ is_active: true })
    .where((b) => b.whereNull('contract_type_id').orWhere('contract_type_id', contract.contractTypeId))
    .where((b) => b.whereNull('min_value').orWhere('min_value', '<=', value))
    .where((b) => b.whereNull('max_value').orWhere('max_value', '>=', value))
    .orderBy('priority', 'desc')
    .orderByRaw('contract_type_id IS NULL ASC')
    .orderBy('id')
    .first();

  if (!rule) {
    // No rule configured: a single Legal review step, so nothing is ever approved without a human.
    return { id: null as number | null, name: 'Default (Legal review)', steps: [{ stepOrder: 1, approverUserId: null, approverRole: 'legal' } as StepSpec] };
  }
  const steps = (await exec('approval_rule_steps').where({ rule_id: rule.id }).orderBy('step_order').orderBy('id')) as StepSpec[];
  return { id: rule.id as number, name: rule.name as string, steps: steps.map((s) => ({ stepOrder: s.stepOrder, approverUserId: s.approverUserId, approverRole: s.approverRole })) };
}

// ---------- who can decide ----------

/** Users a step names directly (a person, or everyone with a role), limited to those who can see the contract. */
export async function designatedApprovers(exec: DbExecutor, step: Pick<StepSpec, 'approverUserId' | 'approverRole'>, contract: ContractRow): Promise<number[]> {
  const q = exec('users').where({ is_active: true });
  if (step.approverUserId) q.where({ id: step.approverUserId });
  else if (step.approverRole) q.where({ role: step.approverRole });
  else return [];
  const ids = (await q.select('id')).map((r) => r.id as number);
  return usersWithAccess(exec, contract, ids);
}

export async function activeDelegates(exec: DbExecutor, principalIds: number[], today: string): Promise<number[]> {
  if (!principalIds.length) return [];
  const rows = await exec('delegations')
    .whereIn('from_user_id', principalIds)
    .whereNull('revoked_at')
    .where('starts_on', '<=', today)
    .where('ends_on', '>=', today)
    .select('to_user_id');
  return rows.map((r) => r.toUserId as number);
}

type Via = 'direct' | 'delegate' | 'admin_override';

export async function canDecide(
  exec: DbExecutor,
  actor: Actor,
  step: StepSpec,
  request: Pick<RequestRow, 'submittedBy'>,
  contract: ContractRow,
  settings: AppSettings,
): Promise<{ allowed: true; via: Via } | { allowed: false; reason: string }> {
  if (!settings.allowSelfApproval && request.submittedBy === actor.id) {
    return { allowed: false, reason: 'You submitted this contract, so someone else has to approve it.' };
  }
  const designated = await designatedApprovers(exec, step, contract);
  if (designated.includes(actor.id)) return { allowed: true, via: 'direct' };
  const delegates = await activeDelegates(exec, designated, todayInTz(settings.timezone));
  if (delegates.includes(actor.id)) return { allowed: true, via: 'delegate' };
  if (actor.role === 'admin') return { allowed: true, via: 'admin_override' };
  return { allowed: false, reason: 'This step is not assigned to you.' };
}

// ---------- notifications ----------

async function approversToNotify(exec: DbExecutor, steps: StepSpec[], contract: ContractRow, submitterId: number, settings: AppSettings): Promise<number[]> {
  const today = todayInTz(settings.timezone);
  const all = new Set<number>();
  for (const step of steps) {
    const designated = await designatedApprovers(exec, step, contract);
    designated.forEach((id) => all.add(id));
    (await usersWithAccess(exec, contract, await activeDelegates(exec, designated, today))).forEach((id) => all.add(id));
  }
  if (!all.size) {
    // Nobody named can see this contract: fall back to the administrators.
    const admins = await exec('users').where({ role: 'admin', is_active: true }).select('id');
    admins.forEach((a) => all.add(a.id as number));
  }
  if (!settings.allowSelfApproval) all.delete(submitterId);
  return [...all];
}

async function interestedParties(exec: DbExecutor, contract: ContractRow, extra: number[] = []): Promise<number[]> {
  const ids = [contract.businessOwnerId, contract.legalOwnerId, contract.createdBy, ...extra].filter((x): x is number => !!x);
  return usersWithAccess(exec, contract, ids);
}

async function activateGroup(trx: Trx, requestId: number, stepOrder: number) {
  await trx('approval_steps').where({ request_id: requestId, step_order: stepOrder, status: 'waiting' }).update({ status: 'pending', activated_at: new Date() });
  return (await trx('approval_steps').where({ request_id: requestId, step_order: stepOrder, status: 'pending' })) as StepRow[];
}

async function requestApproval(trx: Trx, contract: ContractRow, steps: StepRow[], submitterId: number, submitterName: string, settings: AppSettings) {
  const targets = await approversToNotify(trx, steps, contract, submitterId, settings);
  for (const step of steps) {
    await notify(trx, targets, {
      type: 'approval_requested',
      title: `Approval needed: ${contract.title}`,
      body: `${submitterName} submitted ${contract.referenceNumber} for approval.`,
      link: `/contracts/${contract.id}`,
      contractId: contract.id,
      dedupeKey: `approval-step-${step.id}`,
    });
  }
}

// ---------- submit / decide / cancel ----------

export async function submitForApproval(actor: ActorInfo, contractId: number, ip: string | null) {
  const settings = await getSettings();
  return db.transaction(async (trx) => {
    const locked = await trx('contracts').where({ id: contractId }).whereNull('deleted_at').forUpdate().first();
    if (!locked) throw notFound('Contract');
    const contract = locked as ContractRow;
    if (contract.status !== 'draft') throw conflict('Only draft contracts can be submitted for approval.');

    const rule = await matchRule(trx, contract);
    const [requestId] = await trx('approval_requests').insert({
      contract_id: contractId,
      status: 'pending',
      submitted_by: actor.id,
      rule_id: rule.id,
      rule_name: rule.name,
    });
    for (const s of rule.steps) {
      await trx('approval_steps').insert({
        request_id: requestId,
        step_order: s.stepOrder,
        approver_user_id: s.approverUserId,
        approver_role: s.approverRole,
        status: 'waiting',
      });
    }

    const firstOrder = Math.min(...rule.steps.map((s) => s.stepOrder));
    const active = await activateGroup(trx, requestId, firstOrder);
    await applyStatus(trx, contract, 'in_review', { id: actor.id, email: actor.email }, { comment: `Submitted for approval (${rule.name})`, ip, auditAction: 'approval.submit', extra: { requestId, rule: rule.name } });
    await requestApproval(trx, contract, active, actor.id, actor.name ?? actor.email, settings);
    return { requestId };
  });
}

export async function decideStep(actor: ActorInfo, stepId: number, decision: 'approve' | 'reject', comment: string | null, ip: string | null) {
  const settings = await getSettings();

  return db.transaction(async (trx) => {
    const step = (await trx('approval_steps').where({ id: stepId }).first()) as StepRow | undefined;
    if (!step) throw notFound('Approval step');
    // Lock the request so two approvers deciding at once cannot both complete it.
    const request = (await trx('approval_requests').where({ id: step.requestId }).forUpdate().first()) as RequestRow;
    const current = (await trx('approval_steps').where({ id: stepId }).first()) as StepRow;
    if (request.status !== 'pending' || current.status !== 'pending') throw conflict('This step has already been decided or is no longer open.');

    // Visibility is checked with the actor's own rights: no access to the contract means no such step.
    const contract = await getVisibleContract(actor, request.contractId);
    const verdict = await canDecide(trx, actor, current, request, contract, settings);
    if (!verdict.allowed) throw forbidden(verdict.reason);
    if (decision === 'reject' && !comment?.trim()) throw badRequest('A comment is required when rejecting.');

    await trx('approval_steps').where({ id: stepId }).update({
      status: decision === 'approve' ? 'approved' : 'rejected',
      decided_by: actor.id,
      decided_via: verdict.via,
      decided_at: new Date(),
      comment: comment?.trim() || null,
    });
    await writeAudit(trx, {
      userId: actor.id,
      userEmail: actor.email,
      action: `approval.${decision}`,
      entityType: 'contract',
      entityId: contract.id,
      details: { requestId: request.id, stepId, via: verdict.via, comment: comment?.trim() || undefined },
      ip,
    });

    const submitter = await trx('users').where({ id: request.submittedBy }).first('id', 'name');
    const interested = await interestedParties(trx, contract, [request.submittedBy]);

    if (decision === 'reject') {
      await trx('approval_steps').where({ request_id: request.id }).whereIn('status', ['pending', 'waiting']).update({ status: 'canceled' });
      await trx('approval_requests').where({ id: request.id }).update({ status: 'rejected', completed_at: new Date() });
      await applyStatus(trx, contract, 'draft', { id: actor.id, email: actor.email }, { comment: `Rejected: ${comment!.trim()}`, ip, auditAction: 'approval.rejected', extra: { requestId: request.id } });
      await notify(trx, interested.filter((id) => id !== actor.id), {
        type: 'approval_rejected',
        title: `Rejected: ${contract.title}`,
        body: `${actor.name ?? actor.email} rejected ${contract.referenceNumber}: ${comment!.trim()}`,
        link: `/contracts/${contract.id}`,
        contractId: contract.id,
        dedupeKey: `approval-rejected-${request.id}`,
      });
      return { requestStatus: 'rejected' as const, contractStatus: 'draft' as const };
    }

    // Approve: the next group starts only when every step in the current group is approved.
    const openInGroup = await trx('approval_steps').where({ request_id: request.id, step_order: current.stepOrder, status: 'pending' }).first('id');
    if (openInGroup) return { requestStatus: 'pending' as const, contractStatus: 'in_review' as const };

    const nextGroup = await trx('approval_steps').where({ request_id: request.id, status: 'waiting' }).min({ n: 'step_order' }).first();
    if (nextGroup?.n !== null && nextGroup?.n !== undefined) {
      const activated = await activateGroup(trx, request.id, Number(nextGroup.n));
      await requestApproval(trx, contract, activated, request.submittedBy, submitter?.name ?? 'The submitter', settings);
      return { requestStatus: 'pending' as const, contractStatus: 'in_review' as const };
    }

    await trx('approval_requests').where({ id: request.id }).update({ status: 'approved', completed_at: new Date() });
    await applyStatus(trx, contract, 'approved', { id: actor.id, email: actor.email }, { comment: 'All approval steps completed', ip, auditAction: 'approval.approved', extra: { requestId: request.id } });
    await notify(trx, interested, {
      type: 'approval_approved',
      title: `Approved: ${contract.title}`,
      body: `${contract.referenceNumber} has been approved and is ready for signature.`,
      link: `/contracts/${contract.id}`,
      contractId: contract.id,
      dedupeKey: `approval-approved-${request.id}`,
    });
    return { requestStatus: 'approved' as const, contractStatus: 'approved' as const };
  });
}

export async function cancelRequest(actor: ActorInfo, contractId: number, comment: string | null, ip: string | null) {
  return db.transaction(async (trx) => {
    const contract = (await trx('contracts').where({ id: contractId }).whereNull('deleted_at').forUpdate().first()) as ContractRow | undefined;
    if (!contract) throw notFound('Contract');
    const request = (await trx('approval_requests').where({ contract_id: contractId, status: 'pending' }).forUpdate().first()) as RequestRow | undefined;
    if (!request) throw conflict('There is no approval in progress for this contract.');

    const isLegal = actor.role === 'admin' || actor.role === 'legal';
    if (!isLegal && request.submittedBy !== actor.id) throw forbidden('Only the submitter, legal or an administrator can cancel an approval.');

    await trx('approval_steps').where({ request_id: request.id }).whereIn('status', ['pending', 'waiting']).update({ status: 'canceled' });
    await trx('approval_requests').where({ id: request.id }).update({ status: 'canceled', completed_at: new Date() });
    await applyStatus(trx, contract, 'draft', { id: actor.id, email: actor.email }, { comment: comment?.trim() || 'Approval canceled', ip, auditAction: 'approval.cancel', extra: { requestId: request.id } });
    return { requestId: request.id };
  });
}

// ---------- reading ----------

export async function loadApprovals(actor: ActorInfo, contractId: number) {
  const contract = await getVisibleContract(actor, contractId);
  const settings = await getSettings();
  const requests = (await db('approval_requests as r')
    .join('users as u', 'u.id', 'r.submitted_by')
    .where('r.contract_id', contractId)
    .orderBy('r.id', 'desc')
    .select('r.id', 'r.status', 'r.rule_name', 'r.submitted_at', 'r.completed_at', 'r.submitted_by', 'u.name as submitted_by_name')) as Array<RequestRow & Record<string, unknown>>;
  if (!requests.length) return [];

  const steps = await db('approval_steps as s')
    .leftJoin('users as a', 'a.id', 's.approver_user_id')
    .leftJoin('users as d', 'd.id', 's.decided_by')
    .whereIn('s.request_id', requests.map((r) => r.id))
    .orderBy('s.step_order')
    .orderBy('s.id')
    .select('s.id', 's.request_id', 's.step_order', 's.approver_user_id', 's.approver_role', 's.status', 's.activated_at', 's.decided_at', 's.decided_via', 's.comment', 'a.name as approver_name', 'd.name as decided_by_name');

  const out = [];
  for (const r of requests) {
    const mySteps = [];
    for (const s of steps.filter((x) => x.requestId === r.id)) {
      let canAct = false;
      let reason: string | undefined;
      let via: string | undefined;
      if (s.status === 'pending' && r.status === 'pending') {
        const v = await canDecide(db, actor, s, r, contract, settings);
        canAct = v.allowed;
        if (v.allowed) via = v.via;
        else reason = v.reason;
      }
      mySteps.push({
        ...s,
        approverLabel: s.approverName ?? ROLE_LABELS[s.approverRole as string] ?? 'Unassigned',
        canDecide: canAct,
        via,
        reason: canAct ? undefined : reason,
      });
    }
    out.push({ ...r, steps: mySteps });
  }
  return out;
}

/** Steps the user is asked to decide, as a designated approver or a delegate. */
export async function loadInbox(actor: ActorInfo) {
  const settings = await getSettings();
  const today = todayInTz(settings.timezone);

  const q = visibleContracts(actor)
    .join('approval_requests as r', 'r.contract_id', 'c.id')
    .join('approval_steps as s', 's.request_id', 'r.id')
    .join('users as sub', 'sub.id', 'r.submitted_by')
    .join('parties as p', 'p.id', 'c.party_id')
    .where('r.status', 'pending')
    .where('s.status', 'pending')
    .where(function () {
      this.where('s.approver_user_id', actor.id)
        .orWhere('s.approver_role', actor.role as Role)
        .orWhereExists(function () {
          // Delegations from the named person, or from anyone holding the named role.
          this.select(db.raw('1'))
            .from('delegations as d')
            .where('d.to_user_id', actor.id)
            .whereNull('d.revoked_at')
            .where('d.starts_on', '<=', today)
            .where('d.ends_on', '>=', today)
            .where(function () {
              this.whereRaw('d.from_user_id = s.approver_user_id').orWhereExists(function () {
                this.select(db.raw('1')).from('users as ru').whereRaw('ru.id = d.from_user_id').whereRaw('ru.role = s.approver_role').where('ru.is_active', true);
              });
            });
        });
    })
    .orderBy('s.activated_at', 'asc');
  if (!settings.allowSelfApproval) q.whereNot('r.submitted_by', actor.id);

  return q.select(
    's.id as step_id',
    'r.id as request_id',
    'c.id as contract_id',
    'c.reference_number',
    'c.title',
    'c.value',
    'c.currency',
    'p.name as party_name',
    'sub.name as submitted_by_name',
    'r.submitted_at',
    's.activated_at',
    's.approver_user_id',
  );
}

// ---------- chasers (reminders and escalation) ----------

export async function runApprovalChasers(now: Date = new Date()): Promise<{ reminded: number; escalated: number }> {
  const settings = await getSettings();
  const remindCutoff = new Date(now.getTime() - settings.approvalReminderAfterHours * 3600_000);
  const escalateCutoff = new Date(now.getTime() - settings.approvalEscalateAfterHours * 3600_000);
  let reminded = 0;
  let escalated = 0;

  const pending = (await db('approval_steps as s')
    .join('approval_requests as r', 'r.id', 's.request_id')
    .where('s.status', 'pending')
    .where('r.status', 'pending')
    .select('s.id', 's.approver_user_id', 's.approver_role', 's.activated_at', 's.last_reminded_at', 's.escalated_at', 'r.contract_id', 'r.submitted_by')) as Array<StepRow & { contractId: number; submittedBy: number }>;

  for (const s of pending) {
    if (!s.activatedAt) continue;
    const shouldRemind = s.activatedAt <= remindCutoff && (!s.lastRemindedAt || s.lastRemindedAt <= remindCutoff);
    const shouldEscalate = s.activatedAt <= escalateCutoff && !s.escalatedAt;
    if (!shouldRemind && !shouldEscalate) continue;

    await db.transaction(async (trx) => {
      const contract = (await trx('contracts').where({ id: s.contractId }).first()) as ContractRow;
      if (shouldRemind) {
        const targets = await approversToNotify(trx, [s], contract, s.submittedBy, settings);
        await notify(trx, targets, {
          type: 'approval_reminder',
          title: `Reminder: approval waiting for ${contract.title}`,
          body: `${contract.referenceNumber} has been waiting for your decision since ${s.activatedAt!.toISOString().slice(0, 16).replace('T', ' ')} UTC.`,
          link: `/contracts/${contract.id}`,
          contractId: contract.id,
          dedupeKey: `approval-reminder-${s.id}-${Math.floor(now.getTime() / (settings.approvalReminderAfterHours * 3600_000))}`,
        });
        await trx('approval_steps').where({ id: s.id }).update({ last_reminded_at: now });
        reminded++;
      }
      if (shouldEscalate) {
        const admins = (await trx('users').where({ role: 'admin', is_active: true }).select('id')).map((a) => a.id as number);
        const targets = await usersWithAccess(trx, contract, [...admins, ...(await interestedParties(trx, contract, [s.submittedBy]))]);
        await notify(trx, targets, {
          type: 'approval_escalated',
          title: `Escalation: approval overdue for ${contract.title}`,
          body: `${contract.referenceNumber} has been waiting more than ${settings.approvalEscalateAfterHours} hours for approval.`,
          link: `/contracts/${contract.id}`,
          contractId: contract.id,
          dedupeKey: `approval-escalated-${s.id}`,
        });
        await trx('approval_steps').where({ id: s.id }).update({ escalated_at: now });
        escalated++;
      }
    });
  }
  return { reminded, escalated };
}
