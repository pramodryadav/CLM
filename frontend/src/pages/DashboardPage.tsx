import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { api, errorMessage } from '../api/client';
import { STATUS_LABELS, type ContractStatus, type DashboardData } from '../api/types';
import { Card, EmptyState, ErrorBanner, formatDate, formatDateTime, formatMoney, PageHeader, Spinner, STATUS_ACCENT, StatusBadge } from '../components/ui';

const addDays = (date: string, n: number) => new Date(Date.parse(`${date}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

function Stat({ status, value, index }: { status: ContractStatus; value: number; index: number }) {
  return (
    <Link
      to={`/contracts?status=${status}`}
      className="surface group relative block animate-fade-in-up overflow-hidden p-4 transition duration-200 hover:-translate-y-0.5 hover:shadow-lg hover:shadow-violet-500/10"
      style={{ animationDelay: `${index * 50}ms` }}
    >
      <span aria-hidden className={`absolute inset-x-0 top-0 h-1 bg-gradient-to-r ${STATUS_ACCENT[status]}`} />
      <span aria-hidden className={`absolute -right-6 -bottom-6 h-16 w-16 rounded-full bg-gradient-to-br opacity-10 transition duration-300 group-hover:scale-150 group-hover:opacity-20 ${STATUS_ACCENT[status]}`} />
      <p className="text-xs font-semibold tracking-wide text-slate-500 uppercase">{STATUS_LABELS[status]}</p>
      <p className="mt-1 text-3xl font-bold tracking-tight text-slate-900 tabular-nums">{value}</p>
    </Link>
  );
}

export function DashboardPage() {
  const { data, isLoading, error } = useQuery({ queryKey: ['dashboard'], queryFn: () => api.get<DashboardData>('/dashboard') });
  if (isLoading) return <Spinner />;
  if (error || !data) return <ErrorBanner message={errorMessage(error)} />;

  const { today, deadlineCounts: dc } = data;
  const statuses = Object.keys(STATUS_LABELS) as ContractStatus[];

  return (
    <>
      <PageHeader title="Dashboard" subtitle={`Today is ${formatDate(today)} (${data.timezone})`} />

      <div className="mb-6 grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-7">
        {statuses.map((s, i) => (
          <Stat key={s} status={s} value={data.statusCounts[s] ?? 0} index={i} />
        ))}
      </div>

      <div className="mb-6 grid gap-6 lg:grid-cols-2">
        <Card title="Deadlines coming up">
          <div className="grid grid-cols-3 gap-3">
            {([30, 60, 90] as const).map((d) => (
              <div key={d} className="space-y-2 rounded-xl bg-gradient-to-br from-violet-50 to-sky-50 p-3 text-sm ring-1 ring-violet-100">
                <p className="text-xs font-semibold text-violet-700 uppercase">Next {d} days</p>
                <p>
                  <Link className="text-violet-700 hover:underline" to={`/contracts?status=active&noticeFrom=${today}&noticeTo=${addDays(today, d)}`}>
                    {dc[`notice${d}` as const]} notice deadline{dc[`notice${d}` as const] === 1 ? '' : 's'}
                  </Link>
                </p>
                <p>
                  <Link className="text-violet-700 hover:underline" to={`/contracts?status=active&endFrom=${today}&endTo=${addDays(today, d)}`}>
                    {dc[`end${d}` as const]} ending
                  </Link>
                </p>
              </div>
            ))}
          </div>
          {dc.noticeMissed > 0 && (
            <p role="alert" className="mt-3 rounded-md bg-red-50 px-3 py-2 text-sm text-red-800">
              {dc.noticeMissed} live contract{dc.noticeMissed === 1 ? ' has' : 's have'} passed the notice deadline but not yet ended.
            </p>
          )}
          <h3 className="mt-5 mb-2 text-sm font-semibold text-slate-800">Next dates</h3>
          {data.deadlines.length === 0 ? (
            <EmptyState>Nothing due in the next 90 days.</EmptyState>
          ) : (
            <ul className="divide-y divide-slate-100 text-sm">
              {data.deadlines.map((d) => (
                <li key={`${d.kind}-${d.contractId}`} className="flex items-center justify-between gap-3 py-2">
                  <div className="min-w-0">
                    <Link to={`/contracts/${d.contractId}`} className="font-medium text-violet-700 hover:underline">
                      {d.title}
                    </Link>
                    <p className="text-xs text-slate-500">{d.kind === 'notice' ? 'Notice deadline' : 'Ends'}</p>
                  </div>
                  <div className="shrink-0 text-right">
                    <p>{formatDate(d.date)}</p>
                    <p className={`mt-0.5 inline-block rounded-full px-2 py-0.5 text-xs font-medium ${d.daysLeft <= 7 ? 'bg-rose-50 text-rose-700' : d.daysLeft <= 30 ? 'bg-amber-50 text-amber-700' : 'bg-slate-100 text-slate-600'}`}>{d.daysLeft === 0 ? 'today' : `in ${d.daysLeft} day${d.daysLeft === 1 ? '' : 's'}`}</p>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Card>

        <div className="space-y-6">
          <Card
            title={`Waiting for your approval (${data.pendingApprovals.count})`}
            actions={
              data.pendingApprovals.count > 0 && (
                <Link to="/approvals" className="text-xs text-violet-600 hover:underline">
                  See all
                </Link>
              )
            }
          >
            {data.pendingApprovals.items.length === 0 ? (
              <EmptyState>Nothing needs your decision.</EmptyState>
            ) : (
              <ul className="divide-y divide-slate-100 text-sm">
                {data.pendingApprovals.items.map((i) => (
                  <li key={i.stepId} className="py-2">
                    <Link to={`/contracts/${i.contractId}`} className="font-medium text-violet-700 hover:underline">
                      {i.title}
                    </Link>
                    <p className="text-xs text-slate-500">
                      {i.partyName} · {formatMoney(i.value, i.currency)} · submitted by {i.submittedByName}
                    </p>
                  </li>
                ))}
              </ul>
            )}
          </Card>

          <Card title="Recently updated">
            {data.recent.length === 0 ? (
              <EmptyState>No contracts yet.</EmptyState>
            ) : (
              <ul className="divide-y divide-slate-100 text-sm">
                {data.recent.map((r) => (
                  <li key={r.id} className="flex items-center justify-between gap-3 py-2">
                    <div className="min-w-0">
                      <Link to={`/contracts/${r.id}`} className="font-medium text-violet-700 hover:underline">
                        {r.title}
                      </Link>
                      <p className="text-xs text-slate-500">
                        {r.partyName} · {formatDateTime(r.updatedAt)}
                      </p>
                    </div>
                    <StatusBadge status={r.status} />
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>
      </div>
    </>
  );
}
