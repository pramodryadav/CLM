import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api, ApiError, errorMessage } from '../api/client';
import type { Page, PartySummary } from '../api/types';
import { useAuth } from '../auth/AuthContext';
import { Button, Card, EmptyState, ErrorBanner, Field, inputClass, Modal, PageHeader, Pagination, Spinner } from '../components/ui';

export function PartiesPage() {
  const { can } = useAuth();
  const [q, setQ] = useState('');
  const [debounced, setDebounced] = useState('');
  const [page, setPage] = useState(1);
  const [createOpen, setCreateOpen] = useState(false);

  useEffect(() => {
    const t = setTimeout(() => {
      setDebounced(q);
      setPage(1);
    }, 300);
    return () => clearTimeout(t);
  }, [q]);

  const query = useQuery({
    queryKey: ['parties', debounced, page],
    placeholderData: keepPreviousData,
    queryFn: () => api.get<Page<PartySummary>>('/parties', { q: debounced, page, pageSize: 25 }),
  });

  return (
    <>
      <PageHeader title="Counterparties" subtitle="Vendors, customers and other contract parties" actions={can('admin', 'legal') && <Button onClick={() => setCreateOpen(true)}>New counterparty</Button>} />
      <Card className="mb-4">
        <label htmlFor="party-q" className="sr-only">
          Search counterparties
        </label>
        <input id="party-q" className={inputClass} placeholder="Search by name or registration ID" value={q} onChange={(e) => setQ(e.target.value)} />
      </Card>
      <ErrorBanner message={query.error ? errorMessage(query.error) : null} />
      <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white shadow-sm">
        {query.isLoading ? (
          <Spinner />
        ) : !query.data?.items.length ? (
          <EmptyState>No counterparties found.</EmptyState>
        ) : (
          <>
            <table className="min-w-full divide-y divide-slate-200 text-sm">
              <thead className="bg-slate-50 text-left text-xs font-semibold uppercase tracking-wide text-slate-500">
                <tr>
                  <th scope="col" className="px-4 py-3">Name</th>
                  <th scope="col" className="px-4 py-3">Registration ID</th>
                  <th scope="col" className="px-4 py-3">Address</th>
                  <th scope="col" className="px-4 py-3 text-right">Contracts</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {query.data.items.map((p) => (
                  <tr key={p.id} className="hover:bg-slate-50">
                    <td className="px-4 py-3">
                      <Link to={`/parties/${p.id}`} className="font-medium text-indigo-700 hover:underline">
                        {p.name}
                      </Link>
                    </td>
                    <td className="px-4 py-3">{p.registrationId ?? '—'}</td>
                    <td className="px-4 py-3">{p.address ?? '—'}</td>
                    <td className="px-4 py-3 text-right">{p.contractCount}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <Pagination page={query.data.page} totalPages={query.data.totalPages} total={query.data.total} onChange={setPage} />
          </>
        )}
      </div>
      {createOpen && <CreatePartyDialog onClose={() => setCreateOpen(false)} />}
    </>
  );
}

function CreatePartyDialog({ onClose }: { onClose: () => void }) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [form, setForm] = useState({ name: '', registrationId: '', address: '', notes: '' });
  const [error, setError] = useState<string | null>(null);
  const [duplicates, setDuplicates] = useState<{ id: number; name: string }[]>([]);

  const create = useMutation({
    mutationFn: (confirmDuplicate: boolean) =>
      api.post<{ id: number }>('/parties', {
        name: form.name,
        registrationId: form.registrationId || null,
        address: form.address || null,
        notes: form.notes || null,
        confirmDuplicate,
      }),
    onSuccess: (p) => {
      queryClient.invalidateQueries({ queryKey: ['parties'] });
      navigate(`/parties/${p.id}`);
    },
    onError: (e) => {
      const details = e instanceof ApiError ? (e.details as { code?: string; duplicates?: { id: number; name: string }[] } | undefined) : undefined;
      if (details?.code === 'POSSIBLE_DUPLICATE') {
        setDuplicates(details.duplicates ?? []);
        setError(null);
      } else {
        setError(errorMessage(e));
      }
    },
  });

  function submit(e: FormEvent) {
    e.preventDefault();
    setDuplicates([]);
    create.mutate(false);
  }

  return (
    <Modal open onClose={onClose} title="New counterparty">
      <form onSubmit={submit} className="space-y-4">
        <ErrorBanner message={error} />
        {duplicates.length > 0 && (
          <div role="alert" className="rounded-md border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
            <p className="font-medium">Similar counterparties already exist:</p>
            <ul className="my-2 list-disc pl-5">
              {duplicates.map((d) => (
                <li key={d.id}>
                  <Link className="underline" to={`/parties/${d.id}`}>
                    {d.name}
                  </Link>
                </li>
              ))}
            </ul>
            <Button variant="secondary" onClick={() => create.mutate(true)} disabled={create.isPending}>
              Create anyway
            </Button>
          </div>
        )}
        <Field label="Name" htmlFor="p-name">
          <input id="p-name" required maxLength={255} className={inputClass} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
        </Field>
        <Field label="Registration / tax ID" htmlFor="p-reg">
          <input id="p-reg" maxLength={100} className={inputClass} value={form.registrationId} onChange={(e) => setForm({ ...form, registrationId: e.target.value })} />
        </Field>
        <Field label="Address" htmlFor="p-addr">
          <input id="p-addr" maxLength={500} className={inputClass} value={form.address} onChange={(e) => setForm({ ...form, address: e.target.value })} />
        </Field>
        <Field label="Notes" htmlFor="p-notes">
          <textarea id="p-notes" rows={3} className={inputClass} value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} />
        </Field>
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" disabled={create.isPending}>
            Create
          </Button>
        </div>
      </form>
    </Modal>
  );
}
