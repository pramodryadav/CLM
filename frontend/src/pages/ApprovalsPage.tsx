import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { api, errorMessage } from '../api/client';
import { useUserLookup } from '../api/hooks';
import type { Delegation, InboxItem } from '../api/types';
import { useAuth } from '../auth/AuthContext';
import { Button, Card, EmptyState, ErrorBanner, Field, formatDate, formatDateTime, formatMoney, inputClass, PageHeader, Spinner } from '../components/ui';

const todayIso = () => new Date().toLocaleDateString('en-CA');

export function ApprovalsPage() {
  const inbox = useQuery({ queryKey: ['inbox'], queryFn: () => api.get<{ items: InboxItem[] }>('/approvals/inbox').then((r) => r.items) });

  return (
    <>
      <PageHeader title="Approvals" subtitle="Contracts waiting for your decision" />
      <ErrorBanner message={inbox.error ? errorMessage(inbox.error) : null} />
      <div className="mb-8 overflow-x-auto rounded-lg border border-slate-200 bg-white shadow-sm">
        {inbox.isLoading ? (
          <Spinner />
        ) : !inbox.data?.length ? (
          <EmptyState>Nothing is waiting for you.</EmptyState>
        ) : (
          <table className="min-w-full divide-y divide-slate-200 text-sm">
            <thead className="bg-slate-50 text-left text-xs font-semibold uppercase tracking-wide text-slate-500">
              <tr>
                <th scope="col" className="px-4 py-3">Contract</th>
                <th scope="col" className="px-4 py-3">Counterparty</th>
                <th scope="col" className="px-4 py-3">Value</th>
                <th scope="col" className="px-4 py-3">Submitted by</th>
                <th scope="col" className="px-4 py-3">Waiting since</th>
                <th scope="col" className="px-4 py-3" />
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {inbox.data.map((i) => (
                <tr key={i.stepId}>
                  <td className="px-4 py-3">
                    <Link to={`/contracts/${i.contractId}`} className="font-medium text-indigo-700 hover:underline">
                      {i.title}
                    </Link>
                    <p className="font-mono text-xs text-slate-400">{i.referenceNumber}</p>
                  </td>
                  <td className="px-4 py-3">{i.partyName}</td>
                  <td className="px-4 py-3">{formatMoney(i.value, i.currency)}</td>
                  <td className="px-4 py-3">{i.submittedByName}</td>
                  <td className="px-4 py-3">{formatDateTime(i.activatedAt)}</td>
                  <td className="px-4 py-3 text-right">
                    <Link to={`/contracts/${i.contractId}`} className="text-indigo-600 hover:underline">
                      Review
                    </Link>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
      <Delegations />
    </>
  );
}

function Delegations() {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const users = useUserLookup();
  const [to, setTo] = useState('');
  const [startsOn, setStartsOn] = useState(todayIso());
  const [endsOn, setEndsOn] = useState('');
  const [error, setError] = useState<string | null>(null);

  const { data } = useQuery({ queryKey: ['delegations'], queryFn: () => api.get<{ outgoing: Delegation[]; incoming: Delegation[] }>('/approvals/delegations') });
  const refresh = () => {
    queryClient.invalidateQueries({ queryKey: ['delegations'] });
    queryClient.invalidateQueries({ queryKey: ['inbox'] });
  };

  const create = useMutation({
    mutationFn: () => api.post('/approvals/delegations', { toUserId: Number(to), startsOn, endsOn }),
    onSuccess: () => {
      setTo('');
      setEndsOn('');
      setError(null);
      refresh();
    },
    onError: (e) => setError(errorMessage(e)),
  });
  const revoke = useMutation({ mutationFn: (id: number) => api.delete(`/approvals/delegations/${id}`), onSuccess: refresh, onError: (e) => setError(errorMessage(e)) });

  return (
    <div className="grid gap-6 lg:grid-cols-2">
      <Card title="Delegate my approvals">
        <p className="mb-4 text-sm text-slate-600">While you are away, someone else can decide the approvals assigned to you. Every decision they make is recorded as made on your behalf.</p>
        <form
          className="space-y-3"
          onSubmit={(e: FormEvent) => {
            e.preventDefault();
            create.mutate();
          }}
        >
          <ErrorBanner message={error} />
          <Field label="Delegate to" htmlFor="del-to">
            <select id="del-to" required className={inputClass} value={to} onChange={(e) => setTo(e.target.value)}>
              <option value="">Select a person…</option>
              {users.data
                ?.filter((u) => u.id !== user?.id)
                .map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.name}
                  </option>
                ))}
            </select>
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="From" htmlFor="del-from">
              <input id="del-from" type="date" required className={inputClass} value={startsOn} onChange={(e) => setStartsOn(e.target.value)} />
            </Field>
            <Field label="Until" htmlFor="del-until">
              <input id="del-until" type="date" required min={startsOn} className={inputClass} value={endsOn} onChange={(e) => setEndsOn(e.target.value)} />
            </Field>
          </div>
          <Button type="submit" disabled={create.isPending}>
            Delegate
          </Button>
        </form>
      </Card>

      <Card title="Active and upcoming delegations">
        <h3 className="mb-2 text-xs font-semibold uppercase text-slate-500">I delegated</h3>
        {data?.outgoing.length ? (
          <ul className="mb-4 divide-y divide-slate-100 text-sm">
            {data.outgoing.map((d) => (
              <li key={d.id} className="flex items-center justify-between py-2">
                <span>
                  To <strong>{d.toName}</strong>, {formatDate(d.startsOn)} to {formatDate(d.endsOn)}
                </span>
                <button type="button" className="text-xs text-red-600 hover:underline" onClick={() => revoke.mutate(d.id)}>
                  Revoke
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="mb-4 text-sm text-slate-500">None.</p>
        )}
        <h3 className="mb-2 text-xs font-semibold uppercase text-slate-500">Delegated to me</h3>
        {data?.incoming.length ? (
          <ul className="divide-y divide-slate-100 text-sm">
            {data.incoming.map((d) => (
              <li key={d.id} className="py-2">
                From <strong>{d.fromName}</strong>, {formatDate(d.startsOn)} to {formatDate(d.endsOn)}
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-slate-500">None.</p>
        )}
      </Card>
    </div>
  );
}
