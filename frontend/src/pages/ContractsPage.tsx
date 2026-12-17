import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { api } from '../api/client';
import { useContractTypes, useUserLookup } from '../api/hooks';
import { STATUS_LABELS, type ContractStatus, type ContractSummary, type Page } from '../api/types';
import { useAuth } from '../auth/AuthContext';
import { Button, Card, EmptyState, ErrorBanner, formatDate, formatMoney, inputClass, PageHeader, Pagination, Spinner, StatusBadge, Tag } from '../components/ui';
import { errorMessage } from '../api/client';

const FILTER_KEYS = ['q', 'status', 'typeId', 'ownerId', 'tag', 'endFrom', 'endTo', 'noticeFrom', 'noticeTo', 'valueMin', 'valueMax'] as const;

const COLUMNS: { key: string; label: string; sort?: string }[] = [
  { key: 'ref', label: 'Reference', sort: 'referenceNumber' },
  { key: 'title', label: 'Title', sort: 'title' },
  { key: 'party', label: 'Counterparty', sort: 'partyName' },
  { key: 'status', label: 'Status', sort: 'status' },
  { key: 'end', label: 'End date', sort: 'endDate' },
  { key: 'notice', label: 'Notice by', sort: 'noticeDeadline' },
  { key: 'value', label: 'Value', sort: 'value' },
  { key: 'owner', label: 'Owner' },
];

export function ContractsPage() {
  const { can } = useAuth();
  const [params, setParams] = useSearchParams();
  const types = useContractTypes();
  const users = useUserLookup();

  const get = (k: string) => params.get(k) ?? '';
  const page = Number(get('page') || 1);
  const sort = get('sort') || 'updatedAt';
  const dir = get('dir') || 'desc';

  // Search text is debounced so each keystroke does not hit the API.
  const [qInput, setQInput] = useState(get('q'));
  useEffect(() => {
    const t = setTimeout(() => {
      if (qInput !== get('q')) update({ q: qInput });
    }, 350);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [qInput]);

  function update(changes: Record<string, string>) {
    const next = new URLSearchParams(params);
    for (const [k, v] of Object.entries(changes)) {
      if (v) next.set(k, v);
      else next.delete(k);
    }
    if (!('page' in changes)) next.delete('page');
    setParams(next, { replace: true });
  }

  const query = useQuery({
    queryKey: ['contracts', params.toString()],
    placeholderData: keepPreviousData,
    queryFn: () => api.get<Page<ContractSummary>>('/contracts', { ...Object.fromEntries(params), sort, dir, page, pageSize: 25 }),
  });

  const hasFilters = FILTER_KEYS.some((k) => get(k));
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);
  async function exportCsv() {
    setExporting(true);
    setExportError(null);
    const filters = new URLSearchParams(Object.fromEntries([...params].filter(([k]) => !['page', 'sort', 'dir'].includes(k))));
    try {
      await api.download(`/exports/contracts.csv?${filters}`, 'contracts.csv');
    } catch (e) {
      setExportError(errorMessage(e));
    } finally {
      setExporting(false);
    }
  }

  function toggleSort(key: string) {
    update({ sort: key, dir: sort === key && dir === 'asc' ? 'desc' : 'asc', page: '' });
  }

  return (
    <>
      <PageHeader
        title="Contracts"
        subtitle="Search and filter every contract you can access"
        actions={
          <>
            <Button variant="secondary" disabled={exporting} onClick={exportCsv}>
              {exporting ? 'Exporting…' : 'Export CSV'}
            </Button>
            {can('admin', 'legal') && (
              <Link to="/contracts/import">
                <Button variant="secondary">Import</Button>
              </Link>
            )}
            {can('admin', 'legal', 'requester') && (
              <Link to="/contracts/new">
                <Button>New contract</Button>
              </Link>
            )}
          </>
        }
      />

      <Card className="mb-4">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div className="lg:col-span-2">
            <label htmlFor="f-q" className="sr-only">
              Search
            </label>
            <input id="f-q" className={inputClass} placeholder="Search title, reference, counterparty or document text" value={qInput} onChange={(e) => setQInput(e.target.value)} />
          </div>
          <select aria-label="Status" className={inputClass} value={get('status')} onChange={(e) => update({ status: e.target.value })}>
            <option value="">All statuses</option>
            {(Object.keys(STATUS_LABELS) as ContractStatus[]).map((s) => (
              <option key={s} value={s}>
                {STATUS_LABELS[s]}
              </option>
            ))}
          </select>
          <select aria-label="Contract type" className={inputClass} value={get('typeId')} onChange={(e) => update({ typeId: e.target.value })}>
            <option value="">All types</option>
            {types.data?.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </select>
          <select aria-label="Owner" className={inputClass} value={get('ownerId')} onChange={(e) => update({ ownerId: e.target.value })}>
            <option value="">Any owner</option>
            {users.data?.map((u) => (
              <option key={u.id} value={u.id}>
                {u.name}
              </option>
            ))}
          </select>
          <input aria-label="Tag" className={inputClass} placeholder="Tag" value={get('tag')} onChange={(e) => update({ tag: e.target.value })} />
          <div className="flex items-center gap-2 lg:col-span-2">
            <input aria-label="End date from" type="date" className={inputClass} value={get('endFrom')} onChange={(e) => update({ endFrom: e.target.value })} />
            <span className="text-slate-400">–</span>
            <input aria-label="End date to" type="date" className={inputClass} value={get('endTo')} onChange={(e) => update({ endTo: e.target.value })} />
          </div>
          <div className="flex items-center gap-2 lg:col-span-2">
            <input aria-label="Minimum value" type="number" min={0} className={inputClass} placeholder="Min value" value={get('valueMin')} onChange={(e) => update({ valueMin: e.target.value })} />
            <span className="text-slate-400">–</span>
            <input aria-label="Maximum value" type="number" min={0} className={inputClass} placeholder="Max value" value={get('valueMax')} onChange={(e) => update({ valueMax: e.target.value })} />
          </div>
        </div>
        {hasFilters && (
          <div className="mt-3">
            <Button
              variant="ghost"
              onClick={() => {
                setQInput('');
                setParams({}, { replace: true });
              }}
            >
              Clear filters
            </Button>
          </div>
        )}
      </Card>

      <ErrorBanner message={exportError ?? (query.error ? errorMessage(query.error) : null)} />

      <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white shadow-sm">
        {query.isLoading ? (
          <Spinner />
        ) : !query.data?.items.length ? (
          <EmptyState>{hasFilters ? 'No contracts match these filters.' : 'No contracts yet.'}</EmptyState>
        ) : (
          <>
            <table className="min-w-full divide-y divide-slate-200 text-sm">
              <thead className="bg-slate-50 text-left text-xs font-semibold uppercase tracking-wide text-slate-500">
                <tr>
                  {COLUMNS.map((c) => (
                    <th key={c.key} scope="col" className="px-4 py-3" aria-sort={c.sort && sort === c.sort ? (dir === 'asc' ? 'ascending' : 'descending') : undefined}>
                      {c.sort ? (
                        <button type="button" className="inline-flex items-center gap-1 uppercase hover:text-slate-800" onClick={() => toggleSort(c.sort!)}>
                          {c.label}
                          {sort === c.sort && <span aria-hidden>{dir === 'asc' ? '▲' : '▼'}</span>}
                        </button>
                      ) : (
                        c.label
                      )}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {query.data.items.map((c) => (
                  <tr key={c.id} className="hover:bg-slate-50">
                    <td className="whitespace-nowrap px-4 py-3 font-mono text-xs text-slate-500">{c.referenceNumber}</td>
                    <td className="px-4 py-3">
                      <Link to={`/contracts/${c.id}`} className="font-medium text-indigo-700 hover:underline">
                        {c.title}
                      </Link>
                      {c.isRestricted && <span className="ml-2 rounded bg-slate-800 px-1.5 py-0.5 text-xs font-medium text-white">Restricted</span>}
                      {c.matchedInDocument && <span className="ml-2 rounded bg-indigo-100 px-1.5 py-0.5 text-xs text-indigo-800">Found in document</span>}
                      <div className="mt-1 flex flex-wrap gap-1">
                        <Tag>{c.typeName}</Tag>
                        {c.tags.map((t) => (
                          <Tag key={t}>#{t}</Tag>
                        ))}
                      </div>
                    </td>
                    <td className="px-4 py-3">{c.partyName}</td>
                    <td className="px-4 py-3">
                      <StatusBadge status={c.status} />
                    </td>
                    <td className="whitespace-nowrap px-4 py-3">{formatDate(c.endDate)}</td>
                    <td className="whitespace-nowrap px-4 py-3">{formatDate(c.noticeDeadline)}</td>
                    <td className="whitespace-nowrap px-4 py-3">{formatMoney(c.value, c.currency)}</td>
                    <td className="px-4 py-3">{c.businessOwnerName}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <Pagination page={query.data.page} totalPages={query.data.totalPages} total={query.data.total} onChange={(p) => update({ page: String(p) })} />
          </>
        )}
      </div>
    </>
  );
}
