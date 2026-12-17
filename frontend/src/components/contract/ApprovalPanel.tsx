import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { api, errorMessage } from '../../api/client';
import type { ApprovalRequest, ApprovalStep, ContractDetail, ContractStatus, StatusTransition } from '../../api/types';
import { Button, Card, ErrorBanner, Field, formatDateTime, inputClass, Modal, Spinner } from '../ui';

const stepStyle: Record<ApprovalStep['status'], string> = {
  waiting: 'bg-slate-100 text-slate-600',
  pending: 'bg-amber-100 text-amber-800',
  approved: 'bg-emerald-100 text-emerald-800',
  rejected: 'bg-red-100 text-red-800',
  canceled: 'bg-slate-100 text-slate-500',
};
const stepLabel: Record<ApprovalStep['status'], string> = { waiting: 'Waiting', pending: 'Needs decision', approved: 'Approved', rejected: 'Rejected', canceled: 'Canceled' };
const viaLabel = { direct: '', delegate: ' (as delegate)', admin_override: ' (administrator override)' } as const;

/** Reload everything that shows contract state after a workflow action. */
export function useRefreshContract(id: number) {
  const queryClient = useQueryClient();
  return () => {
    queryClient.invalidateQueries({ queryKey: ['contract', String(id)] });
    queryClient.invalidateQueries({ queryKey: ['approvals', id] });
    queryClient.invalidateQueries({ queryKey: ['contracts'] });
    queryClient.invalidateQueries({ queryKey: ['badges'] });
    queryClient.invalidateQueries({ queryKey: ['inbox'] });
  };
}

/** Buttons for the next lifecycle moves the current user may make. */
export function StatusActions({ contract, onError }: { contract: ContractDetail; onError: (m: string | null) => void }) {
  const refresh = useRefreshContract(contract.id);
  const [pending, setPending] = useState<StatusTransition | 'cancel' | null>(null);
  const p = contract.permissions;

  const submit = useMutation({
    mutationFn: () => api.post(`/contracts/${contract.id}/submit`),
    onSuccess: () => {
      onError(null);
      refresh();
    },
    onError: (e) => onError(errorMessage(e)),
  });

  return (
    <>
      {p.canSubmit && (
        <Button onClick={() => submit.mutate()} disabled={submit.isPending}>
          Submit for approval
        </Button>
      )}
      {p.canCancelApproval && (
        <Button variant="secondary" onClick={() => setPending('cancel')}>
          Cancel approval
        </Button>
      )}
      {p.transitions.map((t) => (
        <Button key={t.to} variant={t.to === 'terminated' ? 'danger' : 'secondary'} onClick={() => setPending(t)}>
          {t.label}
        </Button>
      ))}
      {pending && <TransitionDialog contract={contract} transition={pending} onClose={() => setPending(null)} onDone={refresh} />}
    </>
  );
}

function TransitionDialog({ contract, transition, onClose, onDone }: { contract: ContractDetail; transition: StatusTransition | 'cancel'; onClose: () => void; onDone: () => void }) {
  const cancel = transition === 'cancel';
  const required = !cancel && transition.commentRequired;
  const [comment, setComment] = useState('');
  const [error, setError] = useState<string | null>(null);

  const run = useMutation({
    mutationFn: () => (cancel ? api.post(`/contracts/${contract.id}/approval/cancel`, { comment: comment || null }) : api.post(`/contracts/${contract.id}/status`, { to: transition.to, comment: comment || null })),
    onSuccess: () => {
      onDone();
      onClose();
    },
    onError: (e) => setError(errorMessage(e)),
  });

  const title = cancel ? 'Cancel approval' : transition.label;
  const toStatus: ContractStatus | null = cancel ? 'draft' : transition.to;

  return (
    <Modal open onClose={onClose} title={title}>
      <ErrorBanner message={error} />
      <p className="mb-4 text-sm text-slate-600">
        {cancel ? 'The contract goes back to draft and the approvers are no longer asked.' : `${contract.referenceNumber} will move to “${toStatus?.replace('_', ' ')}”.`}
      </p>
      <Field label={required ? 'Reason (required)' : 'Comment (optional)'} htmlFor="t-comment">
        <textarea id="t-comment" rows={3} className={inputClass} value={comment} onChange={(e) => setComment(e.target.value)} />
      </Field>
      <div className="mt-4 flex justify-end gap-2">
        <Button variant="secondary" onClick={onClose}>
          Back
        </Button>
        <Button variant={toStatus === 'terminated' ? 'danger' : 'primary'} disabled={run.isPending || (required && !comment.trim())} onClick={() => run.mutate()}>
          Confirm
        </Button>
      </div>
    </Modal>
  );
}

export function ApprovalPanel({ contractId, status }: { contractId: number; status: ContractStatus }) {
  const refresh = useRefreshContract(contractId);
  const [deciding, setDeciding] = useState<{ step: ApprovalStep; decision: 'approve' | 'reject' } | null>(null);
  const { data, isLoading } = useQuery({
    queryKey: ['approvals', contractId, status],
    queryFn: () => api.get<{ items: ApprovalRequest[] }>(`/contracts/${contractId}/approvals`).then((r) => r.items),
  });

  if (isLoading) return <Spinner />;
  if (!data?.length) return null;
  const [latest, ...older] = data;

  return (
    <Card title="Approval">
      <RequestView request={latest} onDecide={(step, decision) => setDeciding({ step, decision })} />
      {older.length > 0 && (
        <details className="mt-4 text-sm">
          <summary className="cursor-pointer text-slate-500">Earlier approval rounds ({older.length})</summary>
          <div className="mt-3 space-y-4">
            {older.map((r) => (
              <RequestView key={r.id} request={r} onDecide={() => undefined} />
            ))}
          </div>
        </details>
      )}
      {deciding && <DecisionDialog {...deciding} onClose={() => setDeciding(null)} onDone={refresh} />}
    </Card>
  );
}

function RequestView({ request, onDecide }: { request: ApprovalRequest; onDecide: (s: ApprovalStep, d: 'approve' | 'reject') => void }) {
  const groups = [...new Set(request.steps.map((s) => s.stepOrder))].sort((a, b) => a - b);
  return (
    <div>
      <p className="mb-3 text-xs text-slate-500">
        {request.ruleName} · submitted by {request.submittedByName} on {formatDateTime(request.submittedAt)} ·{' '}
        <span className="font-medium capitalize text-slate-700">{request.status}</span>
      </p>
      <ol className="space-y-3">
        {groups.map((order, i) => {
          const steps = request.steps.filter((s) => s.stepOrder === order);
          return (
            <li key={order} className="rounded-md border border-slate-200 p-3">
              <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-400">
                Stage {i + 1}
                {steps.length > 1 && ' · all must approve'}
              </p>
              <ul className="space-y-2">
                {steps.map((s) => (
                  <li key={s.id} className="text-sm">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span>
                        <span className="font-medium">{s.approverLabel}</span>{' '}
                        <span className={`ml-1 rounded-full px-2 py-0.5 text-xs ${stepStyle[s.status]}`}>{stepLabel[s.status]}</span>
                      </span>
                      {s.canDecide && (
                        <span className="flex gap-2">
                          <Button onClick={() => onDecide(s, 'approve')}>Approve</Button>
                          <Button variant="secondary" onClick={() => onDecide(s, 'reject')}>
                            Reject
                          </Button>
                        </span>
                      )}
                    </div>
                    {s.decidedAt && (
                      <p className="mt-1 text-xs text-slate-500">
                        {s.decidedByName} · {formatDateTime(s.decidedAt)}
                        {s.decidedVia ? viaLabel[s.decidedVia] : ''}
                      </p>
                    )}
                    {s.comment && <p className="mt-1 whitespace-pre-wrap rounded bg-slate-50 px-2 py-1 text-slate-700">{s.comment}</p>}
                    {s.status === 'pending' && !s.canDecide && s.reason && <p className="mt-1 text-xs text-slate-500">{s.reason}</p>}
                    {s.canDecide && s.via === 'admin_override' && <p className="mt-1 text-xs text-slate-500">You can decide this as an administrator.</p>}
                  </li>
                ))}
              </ul>
            </li>
          );
        })}
      </ol>
    </div>
  );
}

function DecisionDialog({ step, decision, onClose, onDone }: { step: ApprovalStep; decision: 'approve' | 'reject'; onClose: () => void; onDone: () => void }) {
  const [comment, setComment] = useState('');
  const [error, setError] = useState<string | null>(null);
  const run = useMutation({
    mutationFn: () => api.post(`/approvals/steps/${step.id}/decision`, { decision, comment: comment || null }),
    onSuccess: () => {
      onDone();
      onClose();
    },
    onError: (e) => setError(errorMessage(e)),
  });
  const reject = decision === 'reject';
  return (
    <Modal open onClose={onClose} title={reject ? 'Reject contract' : 'Approve contract'}>
      <ErrorBanner message={error} />
      <Field label={reject ? 'Reason (required)' : 'Comment (optional)'} htmlFor="d-comment" hint={reject ? 'The contract returns to draft and the owner sees this reason.' : undefined}>
        <textarea id="d-comment" rows={4} className={inputClass} value={comment} onChange={(e) => setComment(e.target.value)} />
      </Field>
      <div className="mt-4 flex justify-end gap-2">
        <Button variant="secondary" onClick={onClose}>
          Back
        </Button>
        <Button variant={reject ? 'danger' : 'primary'} disabled={run.isPending || (reject && !comment.trim())} onClick={() => run.mutate()}>
          {reject ? 'Reject' : 'Approve'}
        </Button>
      </div>
    </Modal>
  );
}
