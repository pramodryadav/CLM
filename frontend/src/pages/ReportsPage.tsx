import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { api, errorMessage } from '../api/client';
import { useContractTypes } from '../api/hooks';
import { STATUS_LABELS, type ContractStatus, type ValueSummary } from '../api/types';
import { Button, Card, EmptyState, ErrorBanner, Field, formatMoney, inputClass, PageHeader, Spinner } from '../components/ui';

const GROUPS = [
  { value: 'party', label: 'Counterparty' },
  { value: 'type', label: 'Contract type' },
  { value: 'entity', label: 'Our legal entity' },
  { value: 'owner', label: 'Business owner' },
  { value: 'month', label: 'Start month' },
  { value: 'status', label: 'Status' },
];

export function ReportsPage() {
  const types = useContractTypes();
  const [groupBy, setGroupBy] = useState('party');
  const [statuses, setStatuses] = useState<ContractStatus[]>(['signed', 'active']);
  const [typeId, setTypeId] = useState('');
  const [startFrom, setStartFrom] = useState('');
  const [startTo, setStartTo] = useState('');
  const [error, setError] = useState<string | null>(null);

  const params = { groupBy, statuses: statuses.join(','), typeId, startFrom, startTo };
  const query = useQuery({
    queryKey: ['value-summary', params],
    enabled: statuses.length > 0,
    placeholderData: keepPreviousData,
    queryFn: () => api.get<ValueSummary>('/reports/value-summary', params),
  });

  const toggle = (s: ContractStatus) => setStatuses(statuses.includes(s) ? statuses.filter((x) => x !== s) : [...statuses, s]);
  const download = () => api.download(`/reports/value-summary?${new URLSearchParams({ ...params, format: 'csv' })}`, 'value-summary.csv').catch((e) => setError(errorMessage(e)));
  const groupLabel = GROUPS.find((g) => g.value === groupBy)?.label;

  return (
    <>
      <PageHeader title="Reports" subtitle="Contract value totals. Values in different currencies are totalled separately." actions={<Button variant="secondary" onClick={download}>Download CSV</Button>} />
      <ErrorBanner message={error ?? (query.error ? errorMessage(query.error) : null)} />
      <Card className="mb-6">
        <div className="grid gap-4 md:grid-cols-4">
          <Field label="Group by" htmlFor="r-group">
            <select id="r-group" className={inputClass} value={groupBy} onChange={(e) => setGroupBy(e.target.value)}>
              {GROUPS.map((g) => (
                <option key={g.value} value={g.value}>
                  {g.label}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Contract type" htmlFor="r-type">
            <select id="r-type" className={inputClass} value={typeId} onChange={(e) => setTypeId(e.target.value)}>
              <option value="">All types</option>
              {types.data?.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Start date from" htmlFor="r-from">
            <input id="r-from" type="date" className={inputClass} value={startFrom} onChange={(e) => setStartFrom(e.target.value)} />
          </Field>
          <Field label="Start date to" htmlFor="r-to">
            <input id="r-to" type="date" className={inputClass} value={startTo} onChange={(e) => setStartTo(e.target.value)} />
          </Field>
        </div>
        <fieldset className="mt-4">
          <legend className="mb-1 text-sm font-medium text-slate-700">Statuses</legend>
          <div className="flex flex-wrap gap-3 text-sm">
            {(Object.keys(STATUS_LABELS) as ContractStatus[]).map((s) => (
              <label key={s} className="flex items-center gap-1.5">
                <input type="checkbox" checked={statuses.includes(s)} onChange={() => toggle(s)} />
                {STATUS_LABELS[s]}
              </label>
            ))}
          </div>
          {!statuses.length && <p className="mt-1 text-xs text-red-600">Choose at least one status.</p>}
        </fieldset>
      </Card>

      {query.data && Object.keys(query.data.totals).length > 0 && (
        <div className="mb-6 flex flex-wrap gap-3">
          {Object.entries(query.data.totals).map(([cur, t]) => (
            <div key={cur} className="rounded-lg border border-slate-200 bg-white px-5 py-3 shadow-sm">
              <p className="text-xs font-medium uppercase text-slate-500">{cur} total</p>
              <p className="text-xl font-semibold">{formatMoney(t.totalValue, cur)}</p>
              <p className="text-xs text-slate-500">{t.contracts} contract{t.contracts === 1 ? '' : 's'}</p>
            </div>
          ))}
        </div>
      )}

      <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white shadow-sm">
        {query.isLoading ? (
          <Spinner />
        ) : !query.data?.items.length ? (
          <EmptyState>No contracts match.</EmptyState>
        ) : (
          <table className="min-w-full divide-y divide-slate-200 text-sm">
            <thead className="bg-slate-50 text-left text-xs font-semibold uppercase tracking-wide text-slate-500">
              <tr>
                <th scope="col" className="px-4 py-3">{groupLabel}</th>
                <th scope="col" className="px-4 py-3">Currency</th>
                <th scope="col" className="px-4 py-3 text-right">Contracts</th>
                <th scope="col" className="px-4 py-3 text-right">Total value</th>
                <th scope="col" className="px-4 py-3 text-right">Without a value</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {query.data.items.map((r) => (
                <tr key={`${r.groupKey}-${r.currency}`}>
                  <td className="px-4 py-2">{groupBy === 'status' ? STATUS_LABELS[r.label as ContractStatus] ?? r.label : r.label}</td>
                  <td className="px-4 py-2">{r.currency}</td>
                  <td className="px-4 py-2 text-right">{r.contracts}</td>
                  <td className="px-4 py-2 text-right font-medium">{formatMoney(r.totalValue, r.currency)}</td>
                  <td className="px-4 py-2 text-right text-slate-500">{r.withoutValue || '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </>
  );
}
