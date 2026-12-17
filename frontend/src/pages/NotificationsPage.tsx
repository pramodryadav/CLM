import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api, errorMessage } from '../api/client';
import type { NotificationItem, Page } from '../api/types';
import { Button, EmptyState, ErrorBanner, formatDateTime, PageHeader, Pagination, Spinner } from '../components/ui';

export function NotificationsPage() {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [page, setPage] = useState(1);
  const [unreadOnly, setUnreadOnly] = useState(false);

  const query = useQuery({
    queryKey: ['notifications', page, unreadOnly],
    placeholderData: keepPreviousData,
    queryFn: () => api.get<Page<NotificationItem>>('/notifications', { page, pageSize: 25, unread: unreadOnly ? 'true' : undefined }),
  });
  const refresh = () => {
    queryClient.invalidateQueries({ queryKey: ['notifications'] });
    queryClient.invalidateQueries({ queryKey: ['badges'] });
  };
  const readAll = useMutation({ mutationFn: () => api.post('/notifications/read-all'), onSuccess: refresh });
  const markRead = useMutation({ mutationFn: (id: number) => api.post(`/notifications/${id}/read`), onSuccess: refresh });

  function open(n: NotificationItem) {
    if (!n.readAt) markRead.mutate(n.id);
    if (n.link) navigate(n.link);
  }

  return (
    <>
      <PageHeader
        title="Notifications"
        subtitle="Reminders, approvals and changes to your contracts"
        actions={
          <>
            <label className="flex items-center gap-2 text-sm text-slate-600">
              <input type="checkbox" checked={unreadOnly} onChange={(e) => { setUnreadOnly(e.target.checked); setPage(1); }} />
              Unread only
            </label>
            <Button variant="secondary" onClick={() => readAll.mutate()} disabled={readAll.isPending}>
              Mark all as read
            </Button>
          </>
        }
      />
      <ErrorBanner message={query.error ? errorMessage(query.error) : null} />
      <div className="rounded-lg border border-slate-200 bg-white shadow-sm">
        {query.isLoading ? (
          <Spinner />
        ) : !query.data?.items.length ? (
          <EmptyState>No notifications.</EmptyState>
        ) : (
          <>
            <ul className="divide-y divide-slate-100">
              {query.data.items.map((n) => (
                <li key={n.id}>
                  <button type="button" onClick={() => open(n)} className={`flex w-full items-start gap-3 px-5 py-4 text-left hover:bg-slate-50 ${n.readAt ? '' : 'bg-indigo-50/40'}`}>
                    <span aria-hidden className={`mt-2 h-2 w-2 shrink-0 rounded-full ${n.readAt ? 'bg-transparent' : 'bg-indigo-600'}`} />
                    <span className="min-w-0 flex-1">
                      <span className={`block text-sm ${n.readAt ? 'text-slate-700' : 'font-semibold text-slate-900'}`}>{n.title}</span>
                      {n.body && <span className="mt-1 block whitespace-pre-wrap text-sm text-slate-600">{n.body}</span>}
                      <span className="mt-1 block text-xs text-slate-400">{formatDateTime(n.createdAt)}</span>
                    </span>
                    {!n.readAt && <span className="sr-only">Unread</span>}
                  </button>
                </li>
              ))}
            </ul>
            <Pagination page={query.data.page} totalPages={query.data.totalPages} total={query.data.total} onChange={setPage} />
          </>
        )}
      </div>
    </>
  );
}
