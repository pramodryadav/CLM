import { Dialog, DialogBackdrop, DialogPanel } from '@headlessui/react';
import { useQuery } from '@tanstack/react-query';
import { useEffect, useState, type ReactNode } from 'react';
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { api } from '../api/client';
import { useAuth } from '../auth/AuthContext';
import { ROLE_LABELS } from '../api/types';
import { Logo } from './Logo';

/** 24px outline icons (paths only), drawn with the current text colour. */
const ICONS: Record<string, ReactNode> = {
  dashboard: <path d="M4 13h6V4H4v9Zm0 7h6v-5H4v5Zm10 0h6v-9h-6v9Zm0-16v5h6V4h-6Z" />,
  contracts: (
    <>
      <path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8l-5-5Z" />
      <path d="M14 3v5h5M9 13h6M9 17h4" />
    </>
  ),
  parties: (
    <>
      <path d="M3 21V7l6-4 6 4v14" />
      <path d="M15 21V11h6v10M3 21h18M8 9h2M8 13h2M8 17h2" />
    </>
  ),
  reports: <path d="M4 20V10M10 20V4M16 20v-7M22 20H2" />,
  approvals: (
    <>
      <path d="M9 12l2 2 4-4" />
      <path d="M12 3l7 3v6c0 4.5-3 7.5-7 9-4-1.5-7-4.5-7-9V6l7-3Z" />
    </>
  ),
  notifications: <path d="M18 8a6 6 0 1 0-12 0c0 7-3 9-3 9h18s-3-2-3-9M13.7 21a2 2 0 0 1-3.4 0" />,
  audit: <path d="M12 8v4l3 2M3 12a9 9 0 1 0 3-6.7L3 8M3 3v5h5" />,
  users: <path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8Zm13 10v-2a4 4 0 0 0-3-3.9M16 3.1a4 4 0 0 1 0 7.8" />,
  rules: <path d="M3 6h18M3 12h12M3 18h6M17 15l2 2 4-4" />,
  trash: <path d="M3 6h18M8 6V4h8v2M19 6l-1 14H6L5 6M10 11v6M14 11v6" />,
  settings: (
    <>
      <path d="M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6Z" />
      <path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1Z" />
    </>
  ),
};

function Icon({ name }: { name: string }) {
  return (
    <svg aria-hidden viewBox="0 0 24 24" className="h-[18px] w-[18px] shrink-0" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round">
      {ICONS[name]}
    </svg>
  );
}

const linkClass = ({ isActive }: { isActive: boolean }) =>
  `group relative flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium transition-all duration-150 lg:py-2 ${
    isActive ? 'bg-white/10 text-white shadow-inner shadow-white/5' : 'text-slate-300 hover:bg-white/5 hover:text-white'
  }`;

function Item({ to, icon, children, badge }: { to: string; icon: string; children: ReactNode; badge?: number }) {
  return (
    <NavLink to={to} className={linkClass}>
      {({ isActive }) => (
        <>
          {isActive && <span aria-hidden className="absolute top-1.5 bottom-1.5 left-0 w-1 animate-fade-in rounded-r-full bg-gradient-to-b from-violet-400 to-fuchsia-400" />}
          <span className={`transition-transform duration-150 group-hover:scale-110 ${isActive ? 'text-violet-300' : ''}`}>
            <Icon name={icon} />
          </span>
          {children}
          <Badge n={badge} />
        </>
      )}
    </NavLink>
  );
}

function Badge({ n }: { n?: number }) {
  if (!n) return null;
  return (
    <span className="ml-auto animate-pop rounded-full bg-gradient-to-r from-fuchsia-500 to-violet-500 px-2 py-0.5 text-xs font-semibold text-white shadow-sm shadow-fuchsia-500/40">
      {n > 99 ? '99+' : n}
      <span className="sr-only"> pending</span>
    </span>
  );
}

const initials = (name?: string) =>
  (name ?? '?')
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join('');

type Badges = { pendingApprovals: number; unreadNotifications: number } | undefined;

/** Navigation, user and sign-out. Used by both the desktop sidebar and the mobile menu. */
function SidebarContent({ badges }: { badges: Badges }) {
  const { user, logout, can } = useAuth();
  const navigate = useNavigate();
  return (
    <>
      <nav aria-label="Main" className="flex-1 space-y-1 overflow-y-auto px-3 py-4">
        <Item to="/dashboard" icon="dashboard">
          Dashboard
        </Item>
        <Item to="/contracts" icon="contracts">
          Contracts
        </Item>
        <Item to="/parties" icon="parties">
          Counterparties
        </Item>
        <Item to="/reports" icon="reports">
          Reports
        </Item>
        <Item to="/approvals" icon="approvals" badge={badges?.pendingApprovals}>
          Approvals
        </Item>
        <Item to="/notifications" icon="notifications" badge={badges?.unreadNotifications}>
          Notifications
        </Item>
        {can('admin', 'auditor') && (
          <Item to="/audit" icon="audit">
            Audit log
          </Item>
        )}
        {can('admin') && (
          <>
            <p className="px-3 pt-5 pb-1.5 text-[11px] font-semibold tracking-wider text-slate-500 uppercase">Administration</p>
            <Item to="/admin/users" icon="users">
              Users
            </Item>
            <Item to="/admin/approval-rules" icon="rules">
              Approval rules
            </Item>
            <Item to="/admin/trash" icon="trash">
              Deleted contracts
            </Item>
            <Item to="/admin/settings" icon="settings">
              Settings
            </Item>
          </>
        )}
      </nav>
      <div className="m-3 rounded-xl border border-white/10 bg-white/5 p-3 text-sm">
        <div className="flex items-center gap-3">
          <span aria-hidden className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-sky-400 to-violet-500 text-xs font-bold text-white ring-2 ring-white/20">
            {initials(user?.name)}
          </span>
          <div className="min-w-0">
            <p className="truncate font-medium text-white">{user?.name}</p>
            <p className="truncate text-xs text-slate-400">{user && ROLE_LABELS[user.role]}</p>
          </div>
        </div>
        <div className="mt-3 flex gap-4 text-sm lg:text-xs">
          <NavLink to="/account" className="font-medium text-violet-300 transition hover:text-white">
            Account
          </NavLink>
          <button
            type="button"
            className="font-medium text-violet-300 transition hover:text-white"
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

const sidebarBg = 'bg-gradient-to-b from-slate-950 via-indigo-950 to-violet-950';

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
      <aside className={`hidden w-64 shrink-0 flex-col ${sidebarBg} lg:sticky lg:top-0 lg:flex lg:h-screen`}>
        <div className="border-b border-white/10 px-5 py-4">
          <Logo light />
        </div>
        <SidebarContent badges={badges.data} />
      </aside>

      {/* Phones and tablets: top bar with a menu button */}
      <header className={`sticky top-0 z-30 flex items-center justify-between px-4 py-3 shadow-lg shadow-indigo-950/20 lg:hidden ${sidebarBg}`}>
        <Logo light />
        <button
          type="button"
          aria-label={`Open menu${totalBadge ? `, ${totalBadge} pending` : ''}`}
          aria-expanded={menuOpen}
          className="relative -mr-2 rounded-lg p-2 text-white transition hover:bg-white/10"
          onClick={() => setMenuOpen(true)}
        >
          <svg aria-hidden viewBox="0 0 24 24" className="h-6 w-6" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round">
            <path d="M4 6h16M4 12h16M4 18h16" />
          </svg>
          {totalBadge > 0 && <span aria-hidden className="absolute top-1.5 right-1.5 h-2.5 w-2.5 animate-pulse-ring rounded-full bg-fuchsia-400" />}
        </button>
      </header>

      <Dialog open={menuOpen} onClose={setMenuOpen} className="relative z-50 lg:hidden">
        <DialogBackdrop transition className="fixed inset-0 bg-slate-950/60 backdrop-blur-sm transition duration-300 ease-out data-closed:opacity-0" />
        <DialogPanel
          transition
          className={`fixed inset-y-0 left-0 flex w-72 max-w-[85vw] flex-col shadow-2xl transition duration-300 ease-out data-closed:-translate-x-full ${sidebarBg}`}
        >
          <div className="flex items-center justify-between border-b border-white/10 px-5 py-3">
            <Logo light />
            <button type="button" aria-label="Close menu" className="-mr-2 rounded-lg p-2 text-slate-300 transition hover:bg-white/10 hover:text-white" onClick={() => setMenuOpen(false)}>
              <svg aria-hidden viewBox="0 0 24 24" className="h-6 w-6" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round">
                <path d="M6 6l12 12M18 6L6 18" />
              </svg>
            </button>
          </div>
          <SidebarContent badges={badges.data} />
        </DialogPanel>
      </Dialog>

      <main className="min-w-0 flex-1 p-4 sm:p-6 lg:p-8">
        {/* Re-keyed per page so each page fades in. */}
        <div key={location.pathname} className="mx-auto max-w-[1400px] animate-fade-in">
          <Outlet />
        </div>
      </main>
    </div>
  );
}
