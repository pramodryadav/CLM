import { useMutation } from '@tanstack/react-query';
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api, errorMessage } from '../../api/client';
import type { ContractDetail } from '../../api/types';
import { Button, Card, ErrorBanner, Field, formatDate, inputClass, Modal } from '../ui';
import { useRefreshContract } from './ApprovalPanel';

/** Legal hold, retention date and deletion. Shown to legal and administrators. */
export function RetentionPanel({ contract }: { contract: ContractDetail }) {
  const p = contract.permissions;
  const [dialog, setDialog] = useState<'hold' | 'delete' | null>(null);
  if (!p.canLegalHold && !p.canDelete && !p.deleteBlockedReason) return null;

  return (
    <Card title="Records and deletion">
      <div className="space-y-3 text-sm">
        {contract.legalHold ? (
          <p className="rounded-md bg-red-50 px-3 py-2 text-red-800">
            <strong>Legal hold.</strong> {contract.legalHoldReason}
          </p>
        ) : (
          <p className="text-slate-600">No legal hold.</p>
        )}
        {contract.retainUntil && <p className="text-slate-600">Must be kept until {formatDate(contract.retainUntil)}.</p>}
        {p.deleteBlockedReason && <p className="text-xs text-slate-500">Cannot be deleted: {p.deleteBlockedReason}</p>}
        <div className="flex flex-wrap gap-2">
          {p.canLegalHold && (
            <Button variant="secondary" onClick={() => setDialog('hold')}>
              {contract.legalHold ? 'Release legal hold' : 'Place legal hold'}
            </Button>
          )}
          {p.canDelete && (
            <Button variant="danger" onClick={() => setDialog('delete')}>
              Delete contract
            </Button>
          )}
        </div>
      </div>
      {dialog === 'hold' && <HoldDialog contract={contract} onClose={() => setDialog(null)} />}
      {dialog === 'delete' && <DeleteDialog contract={contract} onClose={() => setDialog(null)} />}
    </Card>
  );
}

function HoldDialog({ contract, onClose }: { contract: ContractDetail; onClose: () => void }) {
  const refresh = useRefreshContract(contract.id);
  const releasing = contract.legalHold;
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const save = useMutation({
    mutationFn: () => api.put(`/contracts/${contract.id}/legal-hold`, { onHold: !releasing, reason: releasing ? null : reason }),
    onSuccess: () => {
      refresh();
      onClose();
    },
    onError: (e) => setError(errorMessage(e)),
  });
  return (
    <Modal open onClose={onClose} title={releasing ? 'Release legal hold' : 'Place legal hold'}>
      <ErrorBanner message={error} />
      {releasing ? (
        <p className="text-sm text-slate-600">The contract can be deleted again once its retention period has passed.</p>
      ) : (
        <Field label="Reason (required)" htmlFor="hold-reason" hint="For example the case or investigation reference. While on hold the contract cannot be deleted.">
          <textarea id="hold-reason" rows={3} maxLength={500} className={inputClass} value={reason} onChange={(e) => setReason(e.target.value)} />
        </Field>
      )}
      <div className="mt-4 flex justify-end gap-2">
        <Button variant="secondary" onClick={onClose}>
          Cancel
        </Button>
        <Button disabled={save.isPending || (!releasing && !reason.trim())} onClick={() => save.mutate()}>
          {releasing ? 'Release' : 'Place hold'}
        </Button>
      </div>
    </Modal>
  );
}

function DeleteDialog({ contract, onClose }: { contract: ContractDetail; onClose: () => void }) {
  const navigate = useNavigate();
  const refresh = useRefreshContract(contract.id);
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const del = useMutation({
    mutationFn: () => api.delete(`/contracts/${contract.id}`, { reason }),
    onSuccess: () => {
      refresh();
      navigate('/contracts', { replace: true });
    },
    onError: (e) => setError(errorMessage(e)),
  });
  return (
    <Modal open onClose={onClose} title="Delete contract">
      <ErrorBanner message={error} />
      <p className="mb-3 text-sm text-slate-600">
        {contract.referenceNumber} will be hidden from everyone. An administrator can restore it from Deleted contracts. The audit history is kept.
      </p>
      <Field label="Reason (required)" htmlFor="del-reason">
        <textarea id="del-reason" rows={3} maxLength={500} className={inputClass} value={reason} onChange={(e) => setReason(e.target.value)} />
      </Field>
      <div className="mt-4 flex justify-end gap-2">
        <Button variant="secondary" onClick={onClose}>
          Cancel
        </Button>
        <Button variant="danger" disabled={del.isPending || !reason.trim()} onClick={() => del.mutate()}>
          Delete
        </Button>
      </div>
    </Modal>
  );
}
