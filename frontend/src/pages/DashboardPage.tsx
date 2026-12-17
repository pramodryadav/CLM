import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { api, errorMessage } from '../api/client';
import { STATUS_LABELS, type ContractStatus, type DashboardData } from '../api/types';
import { Card, EmptyState, ErrorBanner, formatDate, formatDateTime, formatMoney, PageHeader, Spinner, StatusBadge } from '../components/ui';

const addDays = (date: string, n: number) => new Date(Date.parse(`${date}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

function Stat({ label, value, to, tone = 'slate' }: { label: string; value: number; to: string; tone?: 'slate' | 'red' | 'amber' }) {
  const color = tone === 'red' && value > 0 ? 'text-red-600' : tone === 'amber' && value > 0 ? 'text-amber-600' : 'text-slate-900';
  return (
    <Link to={to} className="block rounded-lg border border-slate-200 bg-white p-4 shadow-sm hover:border-indigo-300">
      <p className="text-xs font-medium uppercase tracking-wide text-slate-500">{label}</p>
      <p className={`mt-1 text-2xl font-semibold ${color}`}>{value}</p>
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
        {statuses.map((s) => (
          <Stat key={s} label={STATUS_LABELS[s]} value={data.statusCounts[s] ?? 0} to={`/contracts?status=${s}`} />
        ))}
      </div>

      <div className="mb-6 grid gap-6 lg:grid-cols-2">
        <Card title="Deadlines coming up">
          <div className="grid grid-cols-3 gap-3">
            {([30, 60, 90] as const).map((d) => (
              <div key={d} className="space-y-2 rounded-md bg-slate-50 p-3 text-sm">
                <p className="text-xs font-semibold uppercase text-slate-500">Next {d} days</p>
                <p>
                  <Link className="text-indigo-700 hover:underline" to={`/contracts?status=active&noticeFrom=${today}&noticeTo=${addDays(today, d)}`}>
                    {dc[`notice${d}` as const]} notice deadline{dc[`notice${d}` as const] === 1 ? '' : 's'}
                  </Link>
                </p>
                <p>
                  <Link className="text-indigo-700 hover:underline" to={`/contracts?status=active&endFrom=${today}&endTo=${addDays(today, d)}`}>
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
                    <Link to={`/contracts/${d.contractId}`} className="font-medium text-indigo-700 hover:underline">
                      {d.title}
                    </Link>
                    <p className="text-xs text-slate-500">{d.kind === 'notice' ? 'Notice deadline' : 'Ends'}</p>
                  </div>
                  <div className="shrink-0 text-right">
                    <p>{formatDate(d.date)}</p>
                    <p className={`text-xs ${d.daysLeft <= 7 ? 'font-medium text-red-600' : 'text-slate-500'}`}>{d.daysLeft === 0 ? 'today' : `in ${d.daysLeft} day${d.daysLeft === 1 ? '' : 's'}`}</p>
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
                <Link to="/approvals" className="text-xs text-indigo-600 hover:underline">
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
                    <Link to={`/contracts/${i.contractId}`} className="font-medium text-indigo-700 hover:underline">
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
                      <Link to={`/contracts/${r.id}`} className="font-medium text-indigo-700 hover:underline">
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
