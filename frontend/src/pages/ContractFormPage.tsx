import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { api, ApiError, errorMessage } from '../api/client';
import { useContractTypes, useLegalEntities, useUserLookup } from '../api/hooks';
import type { ContractDetail } from '../api/types';
import { useAuth } from '../auth/AuthContext';
import { PartyPicker } from '../components/PartyPicker';
import { Button, Card, ErrorBanner, Field, inputClass, PageHeader, Spinner } from '../components/ui';

interface FormState {
  title: string;
  referenceNumber: string;
  contractTypeId: string;
  party: { id: number; name: string } | null;
  legalEntityId: string;
  businessOwnerId: string;
  legalOwnerId: string;
  startDate: string;
  endDate: string;
  executedDate: string;
  value: string;
  currency: string;
  description: string;
  tags: string;
  autoRenew: boolean;
  renewalTermMonths: string;
  noticePeriodDays: string;
}

const empty: FormState = {
  title: '',
  referenceNumber: '',
  contractTypeId: '',
  party: null,
  legalEntityId: '',
  businessOwnerId: '',
  legalOwnerId: '',
  startDate: '',
  endDate: '',
  executedDate: '',
  value: '',
  currency: 'USD',
  description: '',
  tags: '',
  autoRenew: false,
  renewalTermMonths: '',
  noticePeriodDays: '',
};

export function ContractFormPage() {
  const { id } = useParams();
  const editing = Boolean(id);
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { user, can } = useAuth();
  const [search] = useSearchParams();

  const types = useContractTypes();
  const entities = useLegalEntities();
  const users = useUserLookup();

  const existing = useQuery({ queryKey: ['contract', id], enabled: editing, queryFn: () => api.get<ContractDetail>(`/contracts/${id}`) });

  const [form, setForm] = useState<FormState>(empty);
  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  // Fill the form once; later background refetches must not overwrite what the user is typing.
  const initialised = useRef(false);
  useEffect(() => {
    if (initialised.current) return;
    const c = existing.data;
    if (c) {
      initialised.current = true;
      setForm({
        title: c.title,
        referenceNumber: c.referenceNumber,
        contractTypeId: String(c.contractTypeId),
        party: { id: c.partyId, name: c.partyName },
        legalEntityId: c.legalEntityId ? String(c.legalEntityId) : '',
        businessOwnerId: String(c.businessOwnerId),
        legalOwnerId: c.legalOwnerId ? String(c.legalOwnerId) : '',
        startDate: c.startDate ?? '',
        endDate: c.endDate ?? '',
        executedDate: c.executedDate ?? '',
        value: c.value === null ? '' : String(c.value),
        currency: c.currency,
        description: c.description ?? '',
        tags: c.tags.join(', '),
        autoRenew: c.autoRenew,
        renewalTermMonths: c.renewalTermMonths ? String(c.renewalTermMonths) : '',
        noticePeriodDays: c.noticePeriodDays === null ? '' : String(c.noticePeriodDays),
      });
    } else if (!editing && user) {
      initialised.current = true;
      const partyId = Number(search.get('partyId'));
      setForm((f) => ({ ...f, businessOwnerId: String(user.id) }));
      if (partyId) api.get<{ id: number; name: string }>(`/parties/${partyId}`).then((p) => setForm((f) => ({ ...f, party: { id: p.id, name: p.name } }))).catch(() => undefined);
    }
  }, [existing.data, editing, user, search]);

  const set = <K extends keyof FormState>(k: K, v: FormState[K]) => setForm((f) => ({ ...f, [k]: v }));
  const canChangeOwners = !editing || can('admin', 'legal');

  // Edit locks mirror the server rules: see backend contracts.routes.ts.
  const status = existing.data?.status;
  const frozen = editing && !!status && ['in_review', 'expired', 'terminated'].includes(status);
  const lockMain = editing && !!status && status !== 'draft';
  const lockDeadlines = frozen || (editing && !!status && status !== 'draft' && !can('admin', 'legal'));
  const noticeDeadline =
    form.endDate && form.noticePeriodDays !== '' ? new Date(Date.parse(`${form.endDate}T00:00:00Z`) - Number(form.noticePeriodDays) * 86_400_000).toISOString().slice(0, 10) : null;

  const save = useMutation({
    mutationFn: async () => {
      const body: Record<string, unknown> = {
        title: form.title,
        contractTypeId: Number(form.contractTypeId),
        partyId: form.party?.id,
        legalEntityId: form.legalEntityId ? Number(form.legalEntityId) : null,
        startDate: form.startDate || null,
        endDate: form.endDate || null,
        executedDate: form.executedDate || null,
        value: form.value === '' ? null : Number(form.value),
        currency: form.currency,
        description: form.description || null,
        tags: form.tags.split(',').map((t) => t.trim()).filter(Boolean),
        autoRenew: form.autoRenew,
        renewalTermMonths: form.autoRenew && form.renewalTermMonths ? Number(form.renewalTermMonths) : null,
        noticePeriodDays: form.noticePeriodDays === '' ? null : Number(form.noticePeriodDays),
      };
      if (canChangeOwners) {
        body.businessOwnerId = form.businessOwnerId ? Number(form.businessOwnerId) : undefined;
        body.legalOwnerId = form.legalOwnerId ? Number(form.legalOwnerId) : null;
      }
      if (!editing && form.referenceNumber.trim()) body.referenceNumber = form.referenceNumber.trim();
      return editing ? api.patch<ContractDetail>(`/contracts/${id}`, body) : api.post<ContractDetail>('/contracts', body);
    },
    onSuccess: (saved) => {
      queryClient.invalidateQueries({ queryKey: ['contracts'] });
      queryClient.invalidateQueries({ queryKey: ['contract', String(saved.id)] });
      navigate(`/contracts/${saved.id}`);
    },
    onError: (e) => {
      setError(errorMessage(e));
      if (e instanceof ApiError && Array.isArray(e.details)) {
        setFieldErrors(Object.fromEntries((e.details as { path: string; message: string }[]).map((d) => [d.path, d.message])));
      }
    },
  });

  function submit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setFieldErrors({});
    if (!form.party) {
      setFieldErrors({ partyId: 'Choose a counterparty' });
      return;
    }
    save.mutate();
  }

  if (editing && existing.isLoading) return <Spinner />;
  if (editing && existing.data && !existing.data.permissions?.canEdit) {
    return <ErrorBanner message="You do not have permission to edit this contract." />;
  }

  const err = (k: string) => fieldErrors[k];

  return (
    <>
      <PageHeader title={editing ? 'Edit contract' : 'New contract'} subtitle={editing ? form.referenceNumber : 'New contracts start as drafts'} />
      <form onSubmit={submit} className="max-w-4xl space-y-6">
        <ErrorBanner message={error} />
        {frozen && (
          <p role="status" className="rounded-md border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
            This contract is {status === 'in_review' ? 'under review' : status}, so only its tags can be changed.
          </p>
        )}
        {!frozen && lockMain && (
          <p role="status" className="rounded-md border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
            The main terms are fixed after approval. To change them, upload a new document version or link an amendment.
            {lockDeadlines ? ' Dates and renewal settings can only be changed by legal or an administrator.' : ''}
          </p>
        )}

        <Card title="Basics">
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="sm:col-span-2">
              <Field label="Title" htmlFor="title" error={err('title')}>
                <input id="title" required disabled={lockMain} maxLength={300} className={inputClass} value={form.title} onChange={(e) => set('title', e.target.value)} />
              </Field>
            </div>
            <Field label="Contract type" htmlFor="type" error={err('contractTypeId')}>
              <select id="type" required disabled={lockMain} className={inputClass} value={form.contractTypeId} onChange={(e) => set('contractTypeId', e.target.value)}>
                <option value="">Select…</option>
                {types.data?.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Reference number" htmlFor="ref" hint={editing ? undefined : 'Leave blank to generate one'} error={err('referenceNumber')}>
              <input id="ref" disabled={editing} className={inputClass} value={form.referenceNumber} onChange={(e) => set('referenceNumber', e.target.value)} maxLength={64} />
            </Field>
            <Field label="Counterparty" htmlFor="party" error={err('partyId')}>
              <PartyPicker id="party" value={form.party} onChange={(p) => set('party', p)} disabled={lockMain} />
            </Field>
            <Field label="Our legal entity" htmlFor="entity">
              <select id="entity" disabled={lockMain} className={inputClass} value={form.legalEntityId} onChange={(e) => set('legalEntityId', e.target.value)}>
                <option value="">None</option>
                {entities.data?.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
              </select>
            </Field>
          </div>
        </Card>

        <Card title="Ownership">
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Business owner" htmlFor="bo" hint={canChangeOwners ? undefined : 'Only legal or admin can change owners'}>
              <select id="bo" required disabled={!canChangeOwners} className={inputClass} value={form.businessOwnerId} onChange={(e) => set('businessOwnerId', e.target.value)}>
                <option value="">Select…</option>
                {users.data?.map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.name}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Legal owner" htmlFor="lo">
              <select id="lo" disabled={!canChangeOwners} className={inputClass} value={form.legalOwnerId} onChange={(e) => set('legalOwnerId', e.target.value)}>
                <option value="">None</option>
                {users.data?.map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.name}
                  </option>
                ))}
              </select>
            </Field>
          </div>
        </Card>

        <Card title="Dates and value">
          <div className="grid gap-4 sm:grid-cols-3">
            <Field label="Start date" htmlFor="start" error={err('startDate')}>
              <input id="start" type="date" disabled={lockDeadlines} className={inputClass} value={form.startDate} onChange={(e) => set('startDate', e.target.value)} />
            </Field>
            <Field label="End date" htmlFor="end" error={err('endDate')}>
              <input id="end" type="date" disabled={lockDeadlines} className={inputClass} value={form.endDate} onChange={(e) => set('endDate', e.target.value)} />
            </Field>
            <Field label="Executed date" htmlFor="exec" error={err('executedDate')}>
              <input id="exec" type="date" disabled={lockDeadlines} className={inputClass} value={form.executedDate} onChange={(e) => set('executedDate', e.target.value)} />
            </Field>
            <Field label="Value" htmlFor="value" error={err('value')}>
              <input id="value" type="number" min={0} step="0.01" disabled={lockMain} className={inputClass} value={form.value} onChange={(e) => set('value', e.target.value)} />
            </Field>
            <Field label="Currency" htmlFor="currency" error={err('currency')}>
              <input id="currency" maxLength={3} disabled={lockMain} className={`${inputClass} uppercase`} value={form.currency} onChange={(e) => set('currency', e.target.value.toUpperCase())} />
            </Field>
          </div>
        </Card>

        <Card title="Renewal and notice">
          <div className="grid gap-4 sm:grid-cols-3">
            <label className="flex items-center gap-2 pt-6 text-sm sm:col-span-3">
              <input type="checkbox" disabled={lockDeadlines} checked={form.autoRenew} onChange={(e) => set('autoRenew', e.target.checked)} />
              Renews automatically at the end of each term
            </label>
            {form.autoRenew && (
              <Field label="Renewal term (months)" htmlFor="term" error={err('renewalTermMonths')}>
                <input id="term" type="number" min={1} max={120} required disabled={lockDeadlines} className={inputClass} value={form.renewalTermMonths} onChange={(e) => set('renewalTermMonths', e.target.value)} />
              </Field>
            )}
            <Field label="Notice period (days before the end)" htmlFor="notice" hint="How long before the end date you must give notice to cancel or renegotiate" error={err('noticePeriodDays')}>
              <input id="notice" type="number" min={0} max={730} disabled={lockDeadlines} className={inputClass} value={form.noticePeriodDays} onChange={(e) => set('noticePeriodDays', e.target.value)} />
            </Field>
            <div className="sm:col-span-2">
              <p className="mb-1 text-sm font-medium text-slate-700">Notice deadline</p>
              <p className="rounded-md bg-slate-50 px-3 py-2 text-sm text-slate-700">{noticeDeadline ?? 'Set an end date and a notice period to calculate it'}</p>
              <p className="mt-1 text-xs text-slate-500">Reminders are sent before this date and before the end date.</p>
            </div>
          </div>
        </Card>

        <Card title="Details">
          <div className="space-y-4">
            <Field label="Description" htmlFor="desc">
              <textarea id="desc" rows={4} disabled={lockMain} className={inputClass} value={form.description} onChange={(e) => set('description', e.target.value)} />
            </Field>
            <Field label="Tags" htmlFor="tags" hint="Separate with commas" error={err('tags')}>
              <input id="tags" className={inputClass} value={form.tags} onChange={(e) => set('tags', e.target.value)} />
            </Field>
          </div>
        </Card>

        <div className="flex gap-3">
          <Button type="submit" disabled={save.isPending}>
            {save.isPending ? 'Saving…' : editing ? 'Save changes' : 'Create contract'}
          </Button>
          <Button variant="secondary" onClick={() => navigate(-1)}>
            Cancel
          </Button>
        </div>
      </form>
    </>
  );
}
