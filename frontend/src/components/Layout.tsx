import { useQuery } from '@tanstack/react-query';
import { NavLink, Outlet, useNavigate } from 'react-router-dom';
import { api } from '../api/client';
import { useAuth } from '../auth/AuthContext';
import { ROLE_LABELS } from '../api/types';

const linkClass = ({ isActive }: { isActive: boolean }) =>
  `flex items-center rounded-md px-3 py-2 text-sm font-medium ${isActive ? 'bg-indigo-50 text-indigo-700' : 'text-slate-600 hover:bg-slate-100'}`;

function Badge({ n }: { n?: number }) {
  if (!n) return null;
  return (
    <span className="ml-auto rounded-full bg-indigo-600 px-2 py-0.5 text-xs font-semibold text-white">
      {n > 99 ? '99+' : n}
      <span className="sr-only"> pending</span>
    </span>
  );
}

export function Layout() {
  const { user, logout, can } = useAuth();
  const navigate = useNavigate();
  // Counts for the sidebar. Refreshed every minute and whenever a workflow action invalidates ['badges'].
  const badges = useQuery({
    queryKey: ['badges'],
    refetchInterval: 60_000,
    queryFn: () => api.get<{ pendingApprovals: number; unreadNotifications: number }>('/dashboard/badges'),
  });

  return (
    <div className="flex min-h-screen">
      <aside className="flex w-60 shrink-0 flex-col border-r border-slate-200 bg-white">
        <div className="border-b border-slate-200 px-5 py-4 text-lg font-semibold text-indigo-700">CLM</div>
        <nav aria-label="Main" className="flex-1 space-y-1 p-3">
          <NavLink to="/dashboard" className={linkClass}>
            Dashboard
          </NavLink>
          <NavLink to="/contracts" className={linkClass}>
            Contracts
          </NavLink>
          <NavLink to="/parties" className={linkClass}>
            Counterparties
          </NavLink>
          <NavLink to="/reports" className={linkClass}>
            Reports
          </NavLink>
          <NavLink to="/approvals" className={linkClass}>
            Approvals
            <Badge n={badges.data?.pendingApprovals} />
          </NavLink>
          <NavLink to="/notifications" className={linkClass}>
            Notifications
            <Badge n={badges.data?.unreadNotifications} />
          </NavLink>
          {can('admin', 'auditor') && (
            <NavLink to="/audit" className={linkClass}>
              Audit log
            </NavLink>
          )}
          {can('admin') && (
            <>
              <p className="px-3 pt-4 pb-1 text-xs font-semibold uppercase tracking-wide text-slate-400">Administration</p>
              <NavLink to="/admin/users" className={linkClass}>
                Users
              </NavLink>
              <NavLink to="/admin/approval-rules" className={linkClass}>
                Approval rules
              </NavLink>
              <NavLink to="/admin/trash" className={linkClass}>
                Deleted contracts
              </NavLink>
              <NavLink to="/admin/settings" className={linkClass}>
                Settings
              </NavLink>
            </>
          )}
        </nav>
        <div className="border-t border-slate-200 p-4 text-sm">
          <p className="truncate font-medium text-slate-800">{user?.name}</p>
          <p className="truncate text-xs text-slate-500">{user && ROLE_LABELS[user.role]}</p>
          <div className="mt-3 flex gap-3 text-xs">
            <NavLink to="/account" className="text-indigo-600 hover:underline">
              Account
            </NavLink>
            <button
              type="button"
              className="text-indigo-600 hover:underline"
              onClick={async () => {
                // Leave first, so the login page does not remember this user's last page as the place to return to.
                navigate('/login', { replace: true, state: null });
                await logout();
              }}
            >
              Sign out
            </button>
          </div>
        </div>
      </aside>
      <main className="min-w-0 flex-1 p-8">
        <Outlet />
      </main>
    </div>
  );
}
