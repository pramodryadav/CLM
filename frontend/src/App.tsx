import { Navigate, Route, Routes, useLocation } from 'react-router-dom';
import type { Role } from './api/types';
import { useAuth } from './auth/AuthContext';
import { Layout } from './components/Layout';
import { Spinner } from './components/ui';
import { AccountPage } from './pages/AccountPage';
import { ApprovalsPage } from './pages/ApprovalsPage';
import { DashboardPage } from './pages/DashboardPage';
import { NotificationsPage } from './pages/NotificationsPage';
import { ApprovalRulesPage } from './pages/admin/ApprovalRulesPage';
import { TrashPage } from './pages/admin/TrashPage';
import { ImportPage } from './pages/ImportPage';
import { ReportsPage } from './pages/ReportsPage';
import { AuditPage } from './pages/AuditPage';
import { ContractDetailPage } from './pages/ContractDetailPage';
import { ContractFormPage } from './pages/ContractFormPage';
import { ContractsPage } from './pages/ContractsPage';
import { LoginPage } from './pages/LoginPage';
import { PartiesPage } from './pages/PartiesPage';
import { PartyDetailPage } from './pages/PartyDetailPage';
import { SettingsPage } from './pages/admin/SettingsPage';
import { UsersPage } from './pages/admin/UsersPage';

function RequireAuth({ roles, children }: { roles?: Role[]; children: React.ReactNode }) {
  const { user, loading } = useAuth();
  const location = useLocation();
  if (loading) return <Spinner />;
  if (!user) return <Navigate to="/login" replace state={{ from: location.pathname + location.search }} />;
  if (roles && !roles.includes(user.role)) return <p className="p-8 text-sm text-slate-600">You do not have access to this page.</p>;
  return <>{children}</>;
}

export default function App() {
  return (
    <Routes>
      <Route path="/login" element={<LoginPage />} />
      <Route
        element={
          <RequireAuth>
            <Layout />
          </RequireAuth>
        }
      >
        <Route index element={<Navigate to="/dashboard" replace />} />
        <Route path="/dashboard" element={<DashboardPage />} />
        <Route path="/approvals" element={<ApprovalsPage />} />
        <Route path="/notifications" element={<NotificationsPage />} />
        <Route path="/contracts" element={<ContractsPage />} />
        <Route path="/contracts/new" element={<RequireAuth roles={['admin', 'legal', 'requester']}><ContractFormPage /></RequireAuth>} />
        <Route path="/contracts/import" element={<RequireAuth roles={['admin', 'legal']}><ImportPage /></RequireAuth>} />
        <Route path="/contracts/:id" element={<ContractDetailPage />} />
        <Route path="/reports" element={<ReportsPage />} />
        <Route path="/contracts/:id/edit" element={<RequireAuth roles={['admin', 'legal', 'requester']}><ContractFormPage /></RequireAuth>} />
        <Route path="/parties" element={<PartiesPage />} />
        <Route path="/parties/:id" element={<PartyDetailPage />} />
        <Route path="/audit" element={<RequireAuth roles={['admin', 'auditor']}><AuditPage /></RequireAuth>} />
        <Route path="/admin/users" element={<RequireAuth roles={['admin']}><UsersPage /></RequireAuth>} />
        <Route path="/admin/trash" element={<RequireAuth roles={['admin']}><TrashPage /></RequireAuth>} />
        <Route path="/admin/approval-rules" element={<RequireAuth roles={['admin']}><ApprovalRulesPage /></RequireAuth>} />
        <Route path="/admin/settings" element={<RequireAuth roles={['admin']}><SettingsPage /></RequireAuth>} />
        <Route path="/account" element={<AccountPage />} />
        <Route path="*" element={<p className="p-8 text-sm text-slate-600">Page not found.</p>} />
      </Route>
    </Routes>
  );
}
