import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api, errorMessage } from '../../api/client';
import type { Page, TrashItem } from '../../api/types';
import { Button, EmptyState, ErrorBanner, formatDateTime, PageHeader, Pagination, Spinner, StatusBadge } from '../../components/ui';

export function TrashPage() {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [page, setPage] = useState(1);
  const [error, setError] = useState<string | null>(null);
  const query = useQuery({ queryKey: ['trash', page], placeholderData: keepPreviousData, queryFn: () => api.get<Page<TrashItem>>('/trash', { page, pageSize: 25 }) });

  const restore = useMutation({
    mutationFn: (id: number) => api.post<{ id: number }>(`/trash/${id}/restore`),
    onSuccess: (c) => {
      queryClient.invalidateQueries({ queryKey: ['trash'] });
      queryClient.invalidateQueries({ queryKey: ['contracts'] });
      navigate(`/contracts/${c.id}`);
    },
    onError: (e) => setError(errorMessage(e)),
  });

  return (
    <>
      <PageHeader title="Deleted contracts" subtitle="Deleted contracts are kept here and can be restored. Their history stays in the audit log." />
      <ErrorBanner message={error ?? (query.error ? errorMessage(query.error) : null)} />
      <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white shadow-sm">
        {query.isLoading ? (
          <Spinner />
        ) : !query.data?.items.length ? (
          <EmptyState>Nothing has been deleted.</EmptyState>
        ) : (
          <>
            <table className="min-w-full divide-y divide-slate-200 text-sm">
              <thead className="bg-slate-50 text-left text-xs font-semibold uppercase tracking-wide text-slate-500">
                <tr>
                  <th scope="col" className="px-4 py-3">Contract</th>
                  <th scope="col" className="px-4 py-3">Counterparty</th>
                  <th scope="col" className="px-4 py-3">Status</th>
                  <th scope="col" className="px-4 py-3">Deleted</th>
                  <th scope="col" className="px-4 py-3">Reason</th>
                  <th scope="col" className="px-4 py-3" />
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {query.data.items.map((t) => (
                  <tr key={t.id}>
                    <td className="px-4 py-3">
                      <p className="font-medium">{t.title}</p>
                      <p className="font-mono text-xs text-slate-400">{t.referenceNumber}</p>
                    </td>
                    <td className="px-4 py-3">{t.partyName}</td>
                    <td className="px-4 py-3">
                      <StatusBadge status={t.status} />
                    </td>
                    <td className="px-4 py-3">
                      {formatDateTime(t.deletedAt)}
                      <p className="text-xs text-slate-500">{t.deletedByName}</p>
                    </td>
                    <td className="px-4 py-3">{t.deleteReason ?? '—'}</td>
                    <td className="px-4 py-3 text-right">
                      <Button variant="secondary" disabled={restore.isPending} onClick={() => restore.mutate(t.id)}>
                        Restore
                      </Button>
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
