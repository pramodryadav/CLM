import { Dialog, DialogBackdrop, DialogPanel } from '@headlessui/react';
import { useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { api } from '../api/client';
import { useAuth } from '../auth/AuthContext';
import { ROLE_LABELS } from '../api/types';

const linkClass = ({ isActive }: { isActive: boolean }) =>
  `flex items-center rounded-md px-3 py-2.5 text-sm font-medium lg:py-2 ${isActive ? 'bg-indigo-50 text-indigo-700' : 'text-slate-600 hover:bg-slate-100'}`;

function Badge({ n }: { n?: number }) {
  if (!n) return null;
  return (
    <span className="ml-auto rounded-full bg-indigo-600 px-2 py-0.5 text-xs font-semibold text-white">
      {n > 99 ? '99+' : n}
      <span className="sr-only"> pending</span>
    </span>
  );
}

type Badges = { pendingApprovals: number; unreadNotifications: number } | undefined;

/** Navigation, user and sign-out. Used by both the desktop sidebar and the mobile menu. */
function SidebarContent({ badges }: { badges: Badges }) {
  const { user, logout, can } = useAuth();
  const navigate = useNavigate();
  return (
    <>
      <nav aria-label="Main" className="flex-1 space-y-1 overflow-y-auto p-3">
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
          <Badge n={badges?.pendingApprovals} />
        </NavLink>
        <NavLink to="/notifications" className={linkClass}>
          Notifications
          <Badge n={badges?.unreadNotifications} />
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
        <div className="mt-3 flex gap-4 text-sm lg:gap-3 lg:text-xs">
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
    </>
  );
}

export function Layout() {
  const location = useLocation();
  const [menuOpen, setMenuOpen] = useState(false);
  // Counts for the sidebar. Refreshed every minute and whenever a workflow action invalidates ['badges'].
  const badges = useQuery({
    queryKey: ['badges'],
    refetchInterval: 60_000,
    queryFn: () => api.get<{ pendingApprovals: number; unreadNotifications: number }>('/dashboard/badges'),
  });

  // Close the mobile menu after navigating.
  useEffect(() => setMenuOpen(false), [location.pathname, location.search]);

  const totalBadge = (badges.data?.pendingApprovals ?? 0) + (badges.data?.unreadNotifications ?? 0);

  return (
    <div className="min-h-screen lg:flex">
      {/* Desktop: fixed sidebar */}
      <aside className="hidden w-60 shrink-0 flex-col border-r border-slate-200 bg-white lg:sticky lg:top-0 lg:flex lg:h-screen">
        <div className="border-b border-slate-200 px-5 py-4 text-lg font-semibold text-indigo-700">CLM</div>
        <SidebarContent badges={badges.data} />
      </aside>

      {/* Phones and tablets: top bar with a menu button */}
      <header className="sticky top-0 z-30 flex items-center justify-between border-b border-slate-200 bg-white px-4 py-3 lg:hidden">
        <span className="text-lg font-semibold text-indigo-700">CLM</span>
        <button
          type="button"
          aria-label={`Open menu${totalBadge ? `, ${totalBadge} pending` : ''}`}
          aria-expanded={menuOpen}
          className="relative -mr-2 rounded-md p-2 text-slate-700 hover:bg-slate-100"
          onClick={() => setMenuOpen(true)}
        >
          <svg aria-hidden viewBox="0 0 24 24" className="h-6 w-6" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round">
            <path d="M4 6h16M4 12h16M4 18h16" />
          </svg>
          {totalBadge > 0 && <span aria-hidden className="absolute top-1.5 right-1.5 h-2.5 w-2.5 rounded-full bg-indigo-600 ring-2 ring-white" />}
        </button>
      </header>

      <Dialog open={menuOpen} onClose={setMenuOpen} className="relative z-50 lg:hidden">
        <DialogBackdrop className="fixed inset-0 bg-slate-900/40" />
        <DialogPanel className="fixed inset-y-0 left-0 flex w-72 max-w-[85vw] flex-col bg-white shadow-xl">
          <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3">
            <span className="text-lg font-semibold text-indigo-700">CLM</span>
            <button type="button" aria-label="Close menu" className="-mr-2 rounded-md p-2 text-slate-600 hover:bg-slate-100" onClick={() => setMenuOpen(false)}>
              <svg aria-hidden viewBox="0 0 24 24" className="h-6 w-6" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round">
                <path d="M6 6l12 12M18 6L6 18" />
              </svg>
            </button>
          </div>
          <SidebarContent badges={badges.data} />
        </DialogPanel>
      </Dialog>

      <main className="min-w-0 flex-1 p-4 sm:p-6 lg:p-8">
        <Outlet />
      </main>
    </div>
  );
}
