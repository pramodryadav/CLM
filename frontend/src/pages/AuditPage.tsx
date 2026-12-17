import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { api, errorMessage } from '../api/client';
import type { Page } from '../api/types';
import { Button, Card, EmptyState, ErrorBanner, formatDateTime, inputClass, PageHeader, Pagination, Spinner } from '../components/ui';

interface AuditRow {
  id: number;
  userId: number | null;
  userEmail: string | null;
  action: string;
  entityType: string | null;
  entityId: string | null;
  details: Record<string, unknown> | null;
  ipAddress: string | null;
  createdAt: string;
}

export function AuditPage() {
  const [action, setAction] = useState('');
  const [entityType, setEntityType] = useState('');
  const [entityId, setEntityId] = useState('');
  const [page, setPage] = useState(1);
  const [exportError, setExportError] = useState<string | null>(null);
  const exportCsv = () =>
    api.download(`/exports/audit.csv?${new URLSearchParams(Object.entries({ action, entityType, entityId }).filter(([, v]) => v))}`, 'audit-log.csv').catch((e) => setExportError(errorMessage(e)));

  const query = useQuery({
    queryKey: ['audit', action, entityType, entityId, page],
    placeholderData: keepPreviousData,
    queryFn: () => api.get<Page<AuditRow>>('/audit', { action, entityType, entityId, page, pageSize: 50 }),
  });

  return (
    <>
      <PageHeader title="Audit log" subtitle="Every change, in order. Entries cannot be edited or deleted." actions={<Button variant="secondary" onClick={exportCsv}>Export CSV</Button>} />
      <Card className="mb-4">
        <div className="grid gap-3 sm:grid-cols-3">
          <input aria-label="Action prefix" className={inputClass} placeholder="Action, e.g. contract." value={action} onChange={(e) => { setAction(e.target.value); setPage(1); }} />
          <select aria-label="Entity type" className={inputClass} value={entityType} onChange={(e) => { setEntityType(e.target.value); setPage(1); }}>
            <option value="">All entities</option>
            {['contract', 'party', 'user', 'contract_type', 'legal_entity'].map((t) => (
              <option key={t} value={t}>
                {t}
              </option>
            ))}
          </select>
          <input aria-label="Entity ID" className={inputClass} placeholder="Entity ID" value={entityId} onChange={(e) => { setEntityId(e.target.value); setPage(1); }} />
        </div>
      </Card>
      <ErrorBanner message={exportError ?? (query.error ? errorMessage(query.error) : null)} />
      <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white shadow-sm">
        {query.isLoading ? (
          <Spinner />
        ) : !query.data?.items.length ? (
          <EmptyState>No entries.</EmptyState>
        ) : (
          <>
            <table className="min-w-full divide-y divide-slate-200 text-sm">
              <thead className="bg-slate-50 text-left text-xs font-semibold uppercase tracking-wide text-slate-500">
                <tr>
                  <th scope="col" className="px-4 py-3">When</th>
                  <th scope="col" className="px-4 py-3">User</th>
                  <th scope="col" className="px-4 py-3">Action</th>
                  <th scope="col" className="px-4 py-3">Entity</th>
                  <th scope="col" className="px-4 py-3">Details</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 align-top">
                {query.data.items.map((r) => (
                  <tr key={r.id}>
                    <td className="whitespace-nowrap px-4 py-2">{formatDateTime(r.createdAt)}</td>
                    <td className="px-4 py-2">{r.userEmail ?? '—'}</td>
                    <td className="px-4 py-2 font-mono text-xs">{r.action}</td>
                    <td className="px-4 py-2">{r.entityType ? `${r.entityType} #${r.entityId}` : '—'}</td>
                    <td className="max-w-md px-4 py-2">
                      {r.details ? <code className="block break-words text-xs text-slate-600">{JSON.stringify(r.details)}</code> : '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <Pagination page={query.data.page} totalPages={query.data.totalPages} total={query.data.total} onChange={setPage} />
          </>
        )}
      </div>
    </>
  );
}
