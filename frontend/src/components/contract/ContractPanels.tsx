import { useMutation, useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, errorMessage } from '../../api/client';
import { useUserLookup } from '../../api/hooks';
import { ROLE_LABELS, type Comment, type ContractDetail, type ContractLink, type ContractSummary, type Page, type Role } from '../../api/types';
import { Button, Card, EmptyState, ErrorBanner, Field, formatDateTime, inputClass, Modal, StatusBadge } from '../ui';
import { useRefreshContract } from './ApprovalPanel';

// ---------- history ----------

export function HistoryPanel({ contract }: { contract: ContractDetail }) {
  return (
    <Card title="Status history">
      <ol className="space-y-3 text-sm">
        {contract.statusHistory.map((h) => (
          <li key={h.id}>
            <p>
              {h.fromStatus ? (
                <>
                  <StatusBadge status={h.fromStatus} /> <span className="text-slate-400">→</span>{' '}
                </>
              ) : null}
              <StatusBadge status={h.toStatus} />
            </p>
            <p className="mt-1 text-xs text-slate-500">
              {h.changedByName ?? 'System'} · {formatDateTime(h.createdAt)}
            </p>
            {h.comment && <p className="mt-1 whitespace-pre-wrap text-slate-700">{h.comment}</p>}
          </li>
        ))}
      </ol>
    </Card>
  );
}

// ---------- comments ----------

export function CommentsPanel({ contract }: { contract: ContractDetail }) {
  const [body, setBody] = useState('');
  const [error, setError] = useState<string | null>(null);
  const { data, refetch } = useQuery({ queryKey: ['comments', contract.id], queryFn: () => api.get<{ items: Comment[] }>(`/contracts/${contract.id}/comments`).then((r) => r.items) });
  const add = useMutation({
    mutationFn: () => api.post(`/contracts/${contract.id}/comments`, { body }),
    onSuccess: () => {
      setBody('');
      setError(null);
      refetch();
    },
    onError: (e) => setError(errorMessage(e)),
  });

  return (
    <Card title="Comments">
      {data?.length ? (
        <ul className="mb-4 space-y-3">
          {data.map((c) => (
            <li key={c.id} className="rounded-md bg-slate-50 p-3 text-sm">
              <p className="text-xs text-slate-500">
                <span className="font-medium text-slate-700">{c.userName}</span> · {ROLE_LABELS[c.userRole as Role]} · {formatDateTime(c.createdAt)}
              </p>
              <p className="mt-1 whitespace-pre-wrap">{c.body}</p>
            </li>
          ))}
        </ul>
      ) : (
        <EmptyState>No comments yet.</EmptyState>
      )}
      {contract.permissions.canComment && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            add.mutate();
          }}
          className="space-y-2"
        >
          <ErrorBanner message={error} />
          <label htmlFor="new-comment" className="sr-only">
            Add a comment
          </label>
          <textarea id="new-comment" rows={3} maxLength={5000} required className={inputClass} placeholder="Add a comment" value={body} onChange={(e) => setBody(e.target.value)} />
          <Button type="submit" variant="secondary" disabled={add.isPending || !body.trim()}>
            Post comment
          </Button>
        </form>
      )}
    </Card>
  );
}

// ---------- related contracts ----------

const LINK_LABELS: Record<ContractLink['direction'], Record<ContractLink['type'], string>> = {
  outgoing: { amendment_of: 'Amendment of', renewal_of: 'Renewal of', child_of: 'Child of', related: 'Related to' },
  incoming: { amendment_of: 'Amended by', renewal_of: 'Renewed by', child_of: 'Parent of', related: 'Related to' },
};

export function LinksPanel({ contract }: { contract: ContractDetail }) {
  const refresh = useRefreshContract(contract.id);
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const remove = useMutation({
    mutationFn: (linkId: number) => api.delete(`/contracts/${contract.id}/links/${linkId}`),
    onSuccess: refresh,
    onError: (e) => setError(errorMessage(e)),
  });

  return (
    <Card
      title="Related contracts"
      actions={
        contract.permissions.canLink && (
          <Button variant="secondary" onClick={() => setAdding(true)}>
            Add link
          </Button>
        )
      }
    >
      <ErrorBanner message={error} />
      {contract.links.length === 0 ? (
        <EmptyState>No linked contracts.</EmptyState>
      ) : (
        <ul className="divide-y divide-slate-100 text-sm">
          {contract.links.map((l) => (
            <li key={l.linkId} className="flex items-center justify-between gap-3 py-2">
              <div className="min-w-0">
                <p className="text-xs text-slate-500">{LINK_LABELS[l.direction][l.type]}</p>
                <Link to={`/contracts/${l.contractId}`} className="font-medium text-indigo-700 hover:underline">
                  {l.title}
                </Link>{' '}
                <span className="font-mono text-xs text-slate-400">{l.referenceNumber}</span> <StatusBadge status={l.status} />
              </div>
              {contract.permissions.canLink && (
                <button type="button" className="text-xs text-red-600 hover:underline" onClick={() => remove.mutate(l.linkId)}>
                  Remove
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      {adding && <AddLinkDialog contract={contract} onClose={() => setAdding(false)} onDone={refresh} />}
    </Card>
  );
}

function AddLinkDialog({ contract, onClose, onDone }: { contract: ContractDetail; onClose: () => void; onDone: () => void }) {
  const [q, setQ] = useState('');
  const [debounced, setDebounced] = useState('');
  const [target, setTarget] = useState<ContractSummary | null>(null);
  const [type, setType] = useState<ContractLink['type']>('amendment_of');
  const [direction, setDirection] = useState<'outgoing' | 'incoming'>('outgoing');
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const t = setTimeout(() => setDebounced(q), 250);
    return () => clearTimeout(t);
  }, [q]);

  const results = useQuery({
    queryKey: ['link-search', debounced],
    enabled: debounced.length >= 2,
    queryFn: () => api.get<Page<ContractSummary>>('/contracts', { q: debounced, pageSize: 8 }),
  });

  const save = useMutation({
    mutationFn: () => api.post(`/contracts/${contract.id}/links`, { targetContractId: target!.id, type, direction }),
    onSuccess: () => {
      onDone();
      onClose();
    },
    onError: (e) => setError(errorMessage(e)),
  });

  const label = LINK_LABELS[direction][type];

  return (
    <Modal open onClose={onClose} title="Link a contract" wide>
      <ErrorBanner message={error} />
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Relationship" htmlFor="l-type">
          <select
            id="l-type"
            className={inputClass}
            value={`${direction}:${type}`}
            onChange={(e) => {
              const [d, t] = e.target.value.split(':');
              setDirection(d as 'outgoing' | 'incoming');
              setType(t as ContractLink['type']);
            }}
          >
            <option value="outgoing:amendment_of">This is an amendment of…</option>
            <option value="outgoing:renewal_of">This is a renewal of…</option>
            <option value="outgoing:child_of">This is a child of… (for example a SOW under an MSA)</option>
            <option value="incoming:amendment_of">…is an amendment of this</option>
            <option value="incoming:renewal_of">…is a renewal of this</option>
            <option value="incoming:child_of">…is a child of this</option>
            <option value="outgoing:related">This is related to…</option>
          </select>
        </Field>
        <Field label="Find the other contract" htmlFor="l-q">
          <input id="l-q" className={inputClass} placeholder="Title, reference or counterparty" value={q} onChange={(e) => setQ(e.target.value)} />
        </Field>
      </div>
      <ul className="mt-3 max-h-56 divide-y divide-slate-100 overflow-auto rounded-md border border-slate-200 text-sm">
        {results.data?.items
          .filter((c) => c.id !== contract.id)
          .map((c) => (
            <li key={c.id}>
              <button type="button" className={`flex w-full items-center justify-between px-3 py-2 text-left hover:bg-slate-50 ${target?.id === c.id ? 'bg-indigo-50' : ''}`} onClick={() => setTarget(c)}>
                <span>
                  {c.title} <span className="font-mono text-xs text-slate-400">{c.referenceNumber}</span>
                </span>
                <StatusBadge status={c.status} />
              </button>
            </li>
          ))}
        {debounced.length >= 2 && results.data && !results.data.items.filter((c) => c.id !== contract.id).length && <li className="px-3 py-2 text-slate-500">No matches</li>}
        {debounced.length < 2 && <li className="px-3 py-2 text-slate-500">Type at least 2 characters</li>}
      </ul>
      {target && (
        <p className="mt-3 text-sm text-slate-600">
          {direction === 'outgoing' ? (
            <>
              <strong>{contract.title}</strong> will be marked “{label}” <strong>{target.title}</strong>.
            </>
          ) : (
            <>
              <strong>{target.title}</strong> will be marked as “{LINK_LABELS.outgoing[type]}” <strong>{contract.title}</strong>.
            </>
          )}
        </p>
      )}
      <div className="mt-4 flex justify-end gap-2">
        <Button variant="secondary" onClick={onClose}>
          Cancel
        </Button>
        <Button disabled={!target || save.isPending} onClick={() => save.mutate()}>
          Link
        </Button>
      </div>
    </Modal>
  );
}

// ---------- people pickers ----------

function UserChecklist({ selected, onChange, disabledIds = [] }: { selected: number[]; onChange: (ids: number[]) => void; disabledIds?: number[] }) {
  const users = useUserLookup();
  return (
    <ul className="max-h-64 divide-y divide-slate-100 overflow-auto rounded-md border border-slate-200 text-sm">
      {users.data?.map((u) => (
        <li key={u.id}>
          <label className="flex cursor-pointer items-center gap-3 px-3 py-2 hover:bg-slate-50">
            <input
              type="checkbox"
              disabled={disabledIds.includes(u.id)}
              checked={selected.includes(u.id) || disabledIds.includes(u.id)}
              onChange={(e) => onChange(e.target.checked ? [...selected, u.id] : selected.filter((id) => id !== u.id))}
            />
            <span>{u.name}</span>
            <span className="text-xs text-slate-400">{ROLE_LABELS[u.role as Role]}</span>
          </label>
        </li>
      ))}
    </ul>
  );
}

export function ConfidentialityPanel({ contract }: { contract: ContractDetail }) {
  const refresh = useRefreshContract(contract.id);
  const [open, setOpen] = useState(false);
  if (!contract.permissions.canRestrict) return null;
  return (
    <Card
      title="Confidentiality"
      actions={
        <Button variant="secondary" onClick={() => setOpen(true)}>
          Manage
        </Button>
      }
    >
      {contract.isRestricted ? (
        <>
          <p className="text-sm text-slate-700">Restricted. Only the owners, the creator, administrators and these people can see it:</p>
          <p className="mt-2 text-sm">{contract.accessUsers?.length ? contract.accessUsers.map((u) => u.name).join(', ') : 'Nobody else.'}</p>
        </>
      ) : (
        <p className="text-sm text-slate-600">Visible to everyone who can use the contract list.</p>
      )}
      {open && <AccessDialog contract={contract} onClose={() => setOpen(false)} onDone={refresh} />}
    </Card>
  );
}

function AccessDialog({ contract, onClose, onDone }: { contract: ContractDetail; onClose: () => void; onDone: () => void }) {
  const [restricted, setRestricted] = useState(contract.isRestricted);
  const [ids, setIds] = useState<number[]>(contract.accessUsers?.map((u) => u.id) ?? []);
  const [error, setError] = useState<string | null>(null);

  const save = useMutation({
    mutationFn: async () => {
      if (restricted !== contract.isRestricted) await api.put(`/contracts/${contract.id}/restriction`, { isRestricted: restricted });
      if (restricted) await api.put(`/contracts/${contract.id}/access`, { userIds: ids });
    },
    onSuccess: () => {
      onDone();
      onClose();
    },
    onError: (e) => setError(errorMessage(e)),
  });

  return (
    <Modal open onClose={onClose} title="Confidentiality" wide>
      <ErrorBanner message={error} />
      <label className="mb-4 flex items-start gap-3 text-sm">
        <input type="checkbox" className="mt-1" checked={restricted} onChange={(e) => setRestricted(e.target.checked)} />
        <span>
          <strong>Restricted contract.</strong> Hidden from search, lists, dashboards, counterparty pages, documents and reports for everyone except administrators, the owners, the creator and the people chosen below.
        </span>
      </label>
      {restricted && (
        <>
          <p className="mb-2 text-sm font-medium text-slate-700">People with access</p>
          <UserChecklist selected={ids} onChange={setIds} />
          <p className="mt-2 text-xs text-slate-500">Approvers and reminder recipients must be on this list to see the contract. Your own access is kept automatically.</p>
        </>
      )}
      <div className="mt-4 flex justify-end gap-2">
        <Button variant="secondary" onClick={onClose}>
          Cancel
        </Button>
        <Button disabled={save.isPending} onClick={() => save.mutate()}>
          Save
        </Button>
      </div>
    </Modal>
  );
}

export function WatchersPanel({ contract }: { contract: ContractDetail }) {
  const refresh = useRefreshContract(contract.id);
  const [open, setOpen] = useState(false);
  return (
    <Card
      title="Reminder recipients"
      actions={
        contract.permissions.canManageWatchers && (
          <Button variant="secondary" onClick={() => setOpen(true)}>
            Edit
          </Button>
        )
      }
    >
      <p className="text-sm text-slate-600">Deadline reminders go to the business owner, the legal owner and:</p>
      <p className="mt-2 text-sm">{contract.watchers.length ? contract.watchers.map((w) => w.name).join(', ') : 'No one else.'}</p>
      {open && <WatchersDialog contract={contract} onClose={() => setOpen(false)} onDone={refresh} />}
    </Card>
  );
}

function WatchersDialog({ contract, onClose, onDone }: { contract: ContractDetail; onClose: () => void; onDone: () => void }) {
  const [ids, setIds] = useState<number[]>(contract.watchers.map((w) => w.id));
  const [error, setError] = useState<string | null>(null);
  const save = useMutation({
    mutationFn: () => api.put(`/contracts/${contract.id}/watchers`, { userIds: ids }),
    onSuccess: () => {
      onDone();
      onClose();
    },
    onError: (e) => setError(errorMessage(e)),
  });
  return (
    <Modal open onClose={onClose} title="Reminder recipients">
      <ErrorBanner message={error} />
      <UserChecklist selected={ids} onChange={setIds} />
      <div className="mt-4 flex justify-end gap-2">
        <Button variant="secondary" onClick={onClose}>
          Cancel
        </Button>
        <Button disabled={save.isPending} onClick={() => save.mutate()}>
          Save
        </Button>
      </div>
    </Modal>
  );
}
