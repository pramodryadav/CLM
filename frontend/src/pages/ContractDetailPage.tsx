import { useMutation, useQuery } from '@tanstack/react-query';
import { useRef, useState, type FormEvent, type ReactNode } from 'react';
import { Link, useParams } from 'react-router-dom';
import { api, errorMessage } from '../api/client';
import { useUserLookup } from '../api/hooks';
import type { ContractDetail, DocumentVersion } from '../api/types';
import { useAuth } from '../auth/AuthContext';
import { ApprovalPanel, StatusActions, useRefreshContract } from '../components/contract/ApprovalPanel';
import { CommentsPanel, ConfidentialityPanel, HistoryPanel, LinksPanel, WatchersPanel } from '../components/contract/ContractPanels';
import { RetentionPanel } from '../components/contract/RetentionPanel';
import { Button, Card, EmptyState, ErrorBanner, Field, formatBytes, formatDate, formatDateTime, formatMoney, inputClass, Modal, PageHeader, Spinner, StatusBadge, Tag } from '../components/ui';

const TEXT_STATUS: Record<string, { text: string; tone: string }> = {
  pending: { text: 'Indexing for search…', tone: 'text-slate-400' },
  no_text: { text: 'No searchable text (scanned image?)', tone: 'text-amber-700' },
  failed: { text: 'Could not read text for search', tone: 'text-amber-700' },
  unsupported: { text: 'Not searchable (.doc)', tone: 'text-slate-400' },
};

function TextStatus({ status }: { status: DocumentVersion['textStatus'] }) {
  const s = status ? TEXT_STATUS[status] : undefined;
  return s ? <p className={`text-xs ${s.tone}`}>{s.text}</p> : null;
}

function Item({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <dt className="text-xs font-medium uppercase tracking-wide text-slate-500">{label}</dt>
      <dd className="mt-1 text-sm text-slate-900">{children || '—'}</dd>
    </div>
  );
}

const dayDiff = (date: string) => Math.round((new Date(`${date}T00:00:00`).getTime() - new Date(new Date().toDateString()).getTime()) / 86_400_000);

/** Highlights the dates that cost money when missed. */
function DeadlineBanner({ c }: { c: ContractDetail }) {
  if (!['signed', 'active'].includes(c.status)) return null;
  const rows: { tone: 'red' | 'amber'; text: string }[] = [];
  if (c.noticeDeadline) {
    const d = dayDiff(c.noticeDeadline);
    if (d < 0 && c.endDate && dayDiff(c.endDate) >= 0) rows.push({ tone: 'red', text: `The notice deadline passed on ${formatDate(c.noticeDeadline)}.${c.autoRenew ? ' The contract will renew automatically.' : ''}` });
    else if (d >= 0 && d <= 30) rows.push({ tone: d <= 7 ? 'red' : 'amber', text: `Notice deadline ${d === 0 ? 'is today' : `in ${d} day${d === 1 ? '' : 's'}`} (${formatDate(c.noticeDeadline)}).${c.autoRenew ? ' Cancel before then to stop automatic renewal.' : ''}` });
  }
  if (c.endDate) {
    const d = dayDiff(c.endDate);
    if (d >= 0 && d <= 30) rows.push({ tone: d <= 7 ? 'red' : 'amber', text: `Contract ends ${d === 0 ? 'today' : `in ${d} day${d === 1 ? '' : 's'}`} (${formatDate(c.endDate)}).` });
  }
  if (!rows.length) return null;
  return (
    <div className="mb-4 space-y-2">
      {rows.map((r) => (
        <div key={r.text} role="status" className={`rounded-md border px-4 py-3 text-sm ${r.tone === 'red' ? 'border-red-200 bg-red-50 text-red-800' : 'border-amber-200 bg-amber-50 text-amber-900'}`}>
          {r.text}
        </div>
      ))}
    </div>
  );
}

export function ContractDetailPage() {
  const { id } = useParams();
  const { can } = useAuth();
  const refresh = useRefreshContract(Number(id));
  const [error, setError] = useState<string | null>(null);
  const [transferOpen, setTransferOpen] = useState(false);

  const { data: c, isLoading, error: loadError } = useQuery({ queryKey: ['contract', id], queryFn: () => api.get<ContractDetail>(`/contracts/${id}`) });

  const markExecuted = useMutation({
    mutationFn: ({ versionId, on }: { versionId: number; on: boolean }) =>
      on ? api.put(`/document-versions/${versionId}/executed`) : api.delete(`/document-versions/${versionId}/executed`),
    onSuccess: refresh,
    onError: (e) => setError(errorMessage(e)),
  });

  async function download(v: DocumentVersion) {
    setError(null);
    try {
      await api.download(`/document-versions/${v.id}/download`, v.originalName);
    } catch (e) {
      setError(errorMessage(e));
    }
  }

  if (isLoading) return <Spinner />;
  if (loadError || !c) return <ErrorBanner message={loadError ? errorMessage(loadError) : 'Contract not found'} />;

  const perms = c.permissions;
  const isLegal = can('admin', 'legal');
  const documentsLocked = c.status === 'in_review';
  const canUpload = perms.canEdit && !documentsLocked && (c.status === 'draft' || isLegal);

  return (
    <>
      <PageHeader
        title={c.title}
        subtitle={`${c.referenceNumber} · ${c.typeName}`}
        actions={
          <>
            <StatusActions contract={c} onError={setError} />
            {perms.canTransfer && (
              <Button variant="secondary" onClick={() => setTransferOpen(true)}>
                Transfer ownership
              </Button>
            )}
            {perms.canEdit && (
              <Link to={`/contracts/${c.id}/edit`}>
                <Button variant="secondary">Edit</Button>
              </Link>
            )}
          </>
        }
      />
      <ErrorBanner message={error} />
      <DeadlineBanner c={c} />

      <div className="grid gap-6 lg:grid-cols-3">
        <div className="flex flex-col gap-6 lg:col-span-2">
          {/* On phones and tablets, a contract waiting for a decision shows the approval first. */}
          <div className={`empty:hidden ${c.status === 'in_review' ? 'order-1 lg:order-2' : 'order-3 lg:order-2'}`}>
            <ApprovalPanel contractId={c.id} status={c.status} />
          </div>
          <Card title="Details" className="order-2 lg:order-1">
            <dl className="grid gap-5 sm:grid-cols-2">
              <Item label="Status">
                <span className="inline-flex flex-wrap items-center gap-2">
                  <StatusBadge status={c.status} />
                  {c.isRestricted && <span className="rounded-full bg-slate-800 px-2.5 py-0.5 text-xs font-medium text-white">Restricted</span>}
                  {c.legalHold && <span className="rounded-full bg-red-700 px-2.5 py-0.5 text-xs font-medium text-white">Legal hold</span>}
                </span>
              </Item>
              <Item label="Counterparty">
                <Link className="text-indigo-700 hover:underline" to={`/parties/${c.partyId}`}>
                  {c.partyName}
                </Link>
              </Item>
              <Item label="Our legal entity">{c.legalEntityName}</Item>
              <Item label="Value">{formatMoney(c.value, c.currency)}</Item>
              <Item label="Start date">{formatDate(c.startDate)}</Item>
              <Item label="End date">{formatDate(c.endDate)}</Item>
              <Item label="Notice deadline">{c.noticeDeadline ? `${formatDate(c.noticeDeadline)} (${c.noticePeriodDays} days before the end)` : null}</Item>
              <Item label="Renewal">{c.autoRenew ? `Renews automatically every ${c.renewalTermMonths} month${c.renewalTermMonths === 1 ? '' : 's'}` : 'Does not renew automatically'}</Item>
              <Item label="Executed date">{formatDate(c.executedDate)}</Item>
              <Item label="Last updated">{formatDateTime(c.updatedAt)}</Item>
              <Item label="Business owner">{c.businessOwnerName}</Item>
              <Item label="Legal owner">{c.legalOwnerName}</Item>
              <div className="sm:col-span-2">
                <Item label="Tags">
                  {c.tags.length ? (
                    <span className="flex flex-wrap gap-1">
                      {c.tags.map((t) => (
                        <Tag key={t}>#{t}</Tag>
                      ))}
                    </span>
                  ) : null}
                </Item>
              </div>
              <div className="sm:col-span-2">
                <Item label="Description">{c.description ? <p className="whitespace-pre-wrap">{c.description}</p> : null}</Item>
              </div>
            </dl>
          </Card>

          <div className="order-4">
            <CommentsPanel contract={c} />
          </div>
        </div>

        <div className="space-y-6">
          <Card title="Documents">
            {documentsLocked && <p className="mb-3 rounded-md bg-amber-50 px-3 py-2 text-xs text-amber-900">Documents are locked while the contract is under review.</p>}
            {canUpload && <UploadForm contract={c} onDone={refresh} onError={setError} />}
            {c.documents.length === 0 ? (
              <EmptyState>No documents uploaded.</EmptyState>
            ) : (
              <ul className="mt-4 space-y-5">
                {c.documents.map((d) => (
                  <li key={d.id}>
                    <h3 className="mb-2 text-sm font-semibold text-slate-800">{d.name}</h3>
                    <ul className="divide-y divide-slate-100 rounded-md border border-slate-200">
                      {d.versions.map((v) => (
                        <li key={v.id} className="px-3 py-2 text-sm">
                          <div className="flex flex-col gap-1">
                            <div className="min-w-0">
                              <p className="break-words font-medium">
                                v{v.versionNumber} · {v.originalName}
                                {v.isExecuted && <span className="ml-2 rounded bg-emerald-100 px-1.5 py-0.5 text-xs text-emerald-800">Executed copy</span>}
                              </p>
                              <p className="text-xs text-slate-500">
                                {formatBytes(v.sizeBytes)} · {v.uploadedByName} · {formatDateTime(v.createdAt)}
                              </p>
                              <TextStatus status={v.textStatus} />
                            </div>
                            <div className="flex gap-3 text-xs">
                              <button type="button" className="text-indigo-600 hover:underline" onClick={() => download(v)}>
                                Download
                              </button>
                              {perms.canMarkExecuted && (
                                <button type="button" className="text-indigo-600 hover:underline" disabled={markExecuted.isPending} onClick={() => markExecuted.mutate({ versionId: v.id, on: !v.isExecuted })}>
                                  {v.isExecuted ? 'Unmark executed' : 'Mark executed'}
                                </button>
                              )}
                            </div>
                          </div>
                        </li>
                      ))}
                    </ul>
                  </li>
                ))}
              </ul>
            )}
          </Card>
          <LinksPanel contract={c} />
          <WatchersPanel contract={c} />
          <ConfidentialityPanel contract={c} />
          <RetentionPanel contract={c} />
          <HistoryPanel contract={c} />
        </div>
      </div>

      {transferOpen && <TransferDialog contract={c} onClose={() => setTransferOpen(false)} onDone={refresh} />}
    </>
  );
}

function UploadForm({ contract, onDone, onError }: { contract: ContractDetail; onDone: () => void; onError: (m: string | null) => void }) {
  const fileRef = useRef<HTMLInputElement>(null);
  const [target, setTarget] = useState('new');
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    const file = fileRef.current?.files?.[0];
    if (!file) return;
    const form = new FormData();
    if (target !== 'new') form.append('documentId', target);
    else if (name.trim()) form.append('name', name.trim());
    form.append('file', file);
    setBusy(true);
    onError(null);
    try {
      await api.upload(`/contracts/${contract.id}/documents`, form);
      if (fileRef.current) fileRef.current.value = '';
      setName('');
      setTarget('new');
      onDone();
    } catch (err) {
      onError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="space-y-3 rounded-md bg-slate-50 p-3">
      <Field label="File (PDF, DOC, DOCX)" htmlFor="file">
        <input id="file" ref={fileRef} type="file" required accept=".pdf,.doc,.docx" className="block w-full text-sm file:mr-3 file:rounded-md file:border-0 file:bg-indigo-600 file:px-3 file:py-2 file:text-sm file:font-medium file:text-white hover:file:bg-indigo-500" />
      </Field>
      <Field label="Upload as" htmlFor="target">
        <select id="target" className={inputClass} value={target} onChange={(e) => setTarget(e.target.value)}>
          <option value="new">New document</option>
          {contract.documents.map((d) => (
            <option key={d.id} value={d.id}>
              New version of “{d.name}”
            </option>
          ))}
        </select>
      </Field>
      {target === 'new' && (
        <Field label="Document name" htmlFor="docname" hint="Defaults to the file name">
          <input id="docname" className={inputClass} value={name} onChange={(e) => setName(e.target.value)} maxLength={255} />
        </Field>
      )}
      <Button type="submit" disabled={busy}>
        {busy ? 'Uploading…' : 'Upload'}
      </Button>
    </form>
  );
}

function TransferDialog({ contract, onClose, onDone }: { contract: ContractDetail; onClose: () => void; onDone: () => void }) {
  const users = useUserLookup();
  const [bo, setBo] = useState(String(contract.businessOwnerId));
  const [lo, setLo] = useState(contract.legalOwnerId ? String(contract.legalOwnerId) : '');
  const [error, setError] = useState<string | null>(null);

  const save = useMutation({
    mutationFn: () => api.post(`/contracts/${contract.id}/transfer`, { businessOwnerId: Number(bo), legalOwnerId: lo ? Number(lo) : null }),
    onSuccess: () => {
      onDone();
      onClose();
    },
    onError: (e) => setError(errorMessage(e)),
  });

  return (
    <Modal open onClose={onClose} title="Transfer ownership">
      <ErrorBanner message={error} />
      <div className="space-y-4">
        <Field label="Business owner" htmlFor="t-bo">
          <select id="t-bo" className={inputClass} value={bo} onChange={(e) => setBo(e.target.value)}>
            {users.data?.map((u) => (
              <option key={u.id} value={u.id}>
                {u.name}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Legal owner" htmlFor="t-lo">
          <select id="t-lo" className={inputClass} value={lo} onChange={(e) => setLo(e.target.value)}>
            <option value="">None</option>
            {users.data?.map((u) => (
              <option key={u.id} value={u.id}>
                {u.name}
              </option>
            ))}
          </select>
        </Field>
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={() => save.mutate()} disabled={save.isPending}>
            Transfer
          </Button>
        </div>
      </div>
    </Modal>
  );
}
