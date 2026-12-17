import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { Link, useParams } from 'react-router-dom';
import { api, errorMessage } from '../api/client';
import type { PartyDetail } from '../api/types';
import { useAuth } from '../auth/AuthContext';
import { Button, Card, EmptyState, ErrorBanner, Field, formatDate, inputClass, Modal, PageHeader, Spinner, StatusBadge } from '../components/ui';

export function PartyDetailPage() {
  const { id } = useParams();
  const { can } = useAuth();
  const queryClient = useQueryClient();
  const canWrite = can('admin', 'legal');
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [contact, setContact] = useState({ name: '', email: '', phone: '', jobTitle: '' });

  const { data: party, isLoading, error: loadError } = useQuery({ queryKey: ['party', id], queryFn: () => api.get<PartyDetail>(`/parties/${id}`) });
  const refresh = () => {
    queryClient.invalidateQueries({ queryKey: ['party', id] });
    queryClient.invalidateQueries({ queryKey: ['parties'] });
  };

  const addContact = useMutation({
    mutationFn: () => api.post(`/parties/${id}/contacts`, { ...contact, email: contact.email || null }),
    onSuccess: () => {
      setContact({ name: '', email: '', phone: '', jobTitle: '' });
      setError(null);
      refresh();
    },
    onError: (e) => setError(errorMessage(e)),
  });
  const removeContact = useMutation({
    mutationFn: (contactId: number) => api.delete(`/parties/${id}/contacts/${contactId}`),
    onSuccess: refresh,
    onError: (e) => setError(errorMessage(e)),
  });

  if (isLoading) return <Spinner />;
  if (loadError || !party) return <ErrorBanner message={loadError ? errorMessage(loadError) : 'Counterparty not found'} />;

  return (
    <>
      <PageHeader
        title={party.name}
        subtitle={party.registrationId ? `Registration ID ${party.registrationId}` : undefined}
        actions={
          <>
            {canWrite && (
              <Button variant="secondary" onClick={() => setEditing(true)}>
                Edit
              </Button>
            )}
            {can('admin', 'legal', 'requester') && (
              <Link to={`/contracts/new?partyId=${party.id}`}>
                <Button>New contract</Button>
              </Link>
            )}
          </>
        }
      />
      <ErrorBanner message={error} />

      <div className="grid gap-6 lg:grid-cols-2">
        <Card title="Details">
          <dl className="space-y-3 text-sm">
            <div>
              <dt className="text-xs font-medium uppercase text-slate-500">Address</dt>
              <dd>{party.address || '—'}</dd>
            </div>
            <div>
              <dt className="text-xs font-medium uppercase text-slate-500">Notes</dt>
              <dd className="whitespace-pre-wrap">{party.notes || '—'}</dd>
            </div>
          </dl>
        </Card>

        <Card title="Contacts">
          {party.contacts.length === 0 ? (
            <EmptyState>No contacts yet.</EmptyState>
          ) : (
            <ul className="divide-y divide-slate-100">
              {party.contacts.map((c) => (
                <li key={c.id} className="flex items-start justify-between gap-3 py-2 text-sm">
                  <div>
                    <p className="font-medium">
                      {c.name}
                      {c.jobTitle && <span className="font-normal text-slate-500"> · {c.jobTitle}</span>}
                    </p>
                    <p className="text-slate-500">{[c.email, c.phone].filter(Boolean).join(' · ')}</p>
                  </div>
                  {canWrite && (
                    <button type="button" className="text-xs text-red-600 hover:underline" onClick={() => removeContact.mutate(c.id)}>
                      Remove
                    </button>
                  )}
                </li>
              ))}
            </ul>
          )}
          {canWrite && (
            <form
              className="mt-4 grid gap-3 border-t border-slate-100 pt-4 sm:grid-cols-2"
              onSubmit={(e: FormEvent) => {
                e.preventDefault();
                addContact.mutate();
              }}
            >
              <Field label="Name" htmlFor="c-name">
                <input id="c-name" required className={inputClass} value={contact.name} onChange={(e) => setContact({ ...contact, name: e.target.value })} />
              </Field>
              <Field label="Job title" htmlFor="c-title">
                <input id="c-title" className={inputClass} value={contact.jobTitle} onChange={(e) => setContact({ ...contact, jobTitle: e.target.value })} />
              </Field>
              <Field label="Email" htmlFor="c-email">
                <input id="c-email" type="email" className={inputClass} value={contact.email} onChange={(e) => setContact({ ...contact, email: e.target.value })} />
              </Field>
              <Field label="Phone" htmlFor="c-phone">
                <input id="c-phone" className={inputClass} value={contact.phone} onChange={(e) => setContact({ ...contact, phone: e.target.value })} />
              </Field>
              <div className="sm:col-span-2">
                <Button type="submit" variant="secondary" disabled={addContact.isPending}>
                  Add contact
                </Button>
              </div>
            </form>
          )}
        </Card>

        <Card title="Contracts" className="lg:col-span-2">
          {party.contracts.length === 0 ? (
            <EmptyState>No contracts with this counterparty.</EmptyState>
          ) : (
            <table className="min-w-full text-sm">
              <thead className="text-left text-xs font-semibold uppercase text-slate-500">
                <tr>
                  <th className="py-2 pr-4">Reference</th>
                  <th className="py-2 pr-4">Title</th>
                  <th className="py-2 pr-4">Type</th>
                  <th className="py-2 pr-4">Status</th>
                  <th className="py-2">End date</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {party.contracts.map((c) => (
                  <tr key={c.id}>
                    <td className="py-2 pr-4 font-mono text-xs text-slate-500">{c.referenceNumber}</td>
                    <td className="py-2 pr-4">
                      <Link className="text-violet-700 hover:underline" to={`/contracts/${c.id}`}>
                        {c.title}
                      </Link>
                    </td>
                    <td className="py-2 pr-4">{c.typeName}</td>
                    <td className="py-2 pr-4">
                      <StatusBadge status={c.status} />
                    </td>
                    <td className="py-2">{formatDate(c.endDate)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Card>
      </div>

      {editing && <EditPartyDialog party={party} onClose={() => setEditing(false)} onSaved={refresh} />}
    </>
  );
}

function EditPartyDialog({ party, onClose, onSaved }: { party: PartyDetail; onClose: () => void; onSaved: () => void }) {
  const [form, setForm] = useState({ name: party.name, registrationId: party.registrationId ?? '', address: party.address ?? '', notes: party.notes ?? '' });
  const [error, setError] = useState<string | null>(null);
  const save = useMutation({
    mutationFn: () => api.patch(`/parties/${party.id}`, { name: form.name, registrationId: form.registrationId || null, address: form.address || null, notes: form.notes || null }),
    onSuccess: () => {
      onSaved();
      onClose();
    },
    onError: (e) => setError(errorMessage(e)),
  });
  return (
    <Modal open onClose={onClose} title="Edit counterparty">
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate();
        }}
      >
        <ErrorBanner message={error} />
        <Field label="Name" htmlFor="e-name">
          <input id="e-name" required maxLength={255} className={inputClass} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
        </Field>
        <Field label="Registration / tax ID" htmlFor="e-reg">
          <input id="e-reg" className={inputClass} value={form.registrationId} onChange={(e) => setForm({ ...form, registrationId: e.target.value })} />
        </Field>
        <Field label="Address" htmlFor="e-addr">
          <input id="e-addr" className={inputClass} value={form.address} onChange={(e) => setForm({ ...form, address: e.target.value })} />
        </Field>
        <Field label="Notes" htmlFor="e-notes">
          <textarea id="e-notes" rows={3} className={inputClass} value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} />
        </Field>
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" disabled={save.isPending}>
            Save
          </Button>
        </div>
      </form>
    </Modal>
  );
}
