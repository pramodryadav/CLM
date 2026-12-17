import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { api, errorMessage } from '../../api/client';
import { ROLE_LABELS, type AdminUser, type Role } from '../../api/types';
import { useAuth } from '../../auth/AuthContext';
import { Button, ErrorBanner, Field, formatDateTime, inputClass, Modal, PageHeader, Spinner } from '../../components/ui';

const ROLES = Object.keys(ROLE_LABELS) as Role[];

export function UsersPage() {
  const { user: me } = useAuth();
  const queryClient = useQueryClient();
  const [dialog, setDialog] = useState<{ mode: 'create' } | { mode: 'edit'; user: AdminUser } | null>(null);
  const { data, isLoading, error } = useQuery({ queryKey: ['admin-users'], queryFn: () => api.get<{ items: AdminUser[] }>('/users') });

  const done = () => {
    queryClient.invalidateQueries({ queryKey: ['admin-users'] });
    queryClient.invalidateQueries({ queryKey: ['user-lookup'] });
    setDialog(null);
  };

  return (
    <>
      <PageHeader title="Users" subtitle="Accounts and roles" actions={<Button onClick={() => setDialog({ mode: 'create' })}>New user</Button>} />
      <ErrorBanner message={error ? errorMessage(error) : null} />
      <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white shadow-sm">
        {isLoading ? (
          <Spinner />
        ) : (
          <table className="min-w-full divide-y divide-slate-200 text-sm">
            <thead className="bg-slate-50 text-left text-xs font-semibold uppercase tracking-wide text-slate-500">
              <tr>
                <th scope="col" className="px-4 py-3">Name</th>
                <th scope="col" className="px-4 py-3">Email</th>
                <th scope="col" className="px-4 py-3">Role</th>
                <th scope="col" className="px-4 py-3">Status</th>
                <th scope="col" className="px-4 py-3">Two-step</th>
                <th scope="col" className="px-4 py-3">Last sign-in</th>
                <th scope="col" className="px-4 py-3" />
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {data?.items.map((u) => (
                <tr key={u.id}>
                  <td className="px-4 py-3 font-medium">
                    {u.name}
                    {u.id === me?.id && <span className="ml-2 text-xs text-slate-400">(you)</span>}
                  </td>
                  <td className="px-4 py-3">{u.email}</td>
                  <td className="px-4 py-3">{ROLE_LABELS[u.role]}</td>
                  <td className="px-4 py-3">
                    <span className={`rounded-full px-2 py-0.5 text-xs ${u.isActive ? 'bg-emerald-100 text-emerald-800' : 'bg-slate-100 text-slate-600'}`}>{u.isActive ? 'Active' : 'Inactive'}</span>
                  </td>
                  <td className="px-4 py-3">{u.mfaEnabledAt ? 'On' : <span className="text-slate-400">Off</span>}</td>
                  <td className="px-4 py-3">{formatDateTime(u.lastLoginAt)}</td>
                  <td className="px-4 py-3 text-right">
                    <button type="button" className="text-indigo-600 hover:underline" onClick={() => setDialog({ mode: 'edit', user: u })}>
                      Edit
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
      {dialog && <UserDialog key={dialog.mode === 'edit' ? dialog.user.id : 'new'} state={dialog} isSelf={dialog.mode === 'edit' && dialog.user.id === me?.id} onClose={() => setDialog(null)} onDone={done} />}
    </>
  );
}

function UserDialog({ state, isSelf, onClose, onDone }: { state: { mode: 'create' } | { mode: 'edit'; user: AdminUser }; isSelf: boolean; onClose: () => void; onDone: () => void }) {
  const editing = state.mode === 'edit';
  const u = state.mode === 'edit' ? state.user : null;
  const [form, setForm] = useState({ email: u?.email ?? '', name: u?.name ?? '', role: (u?.role ?? 'viewer') as Role, isActive: u?.isActive ?? true, password: '' });
  const [error, setError] = useState<string | null>(null);

  const save = useMutation({
    mutationFn: () => {
      if (!editing) return api.post('/users', { email: form.email, name: form.name, role: form.role, password: form.password });
      const body: Record<string, unknown> = { name: form.name, role: form.role, isActive: form.isActive };
      if (form.password) body.password = form.password;
      return api.patch(`/users/${u!.id}`, body);
    },
    onSuccess: onDone,
    onError: (e) => setError(errorMessage(e)),
  });

  const resetMfa = useMutation({ mutationFn: () => api.post(`/users/${u!.id}/mfa/reset`), onSuccess: onDone, onError: (e) => setError(errorMessage(e)) });

  function submit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    save.mutate();
  }

  return (
    <Modal open onClose={onClose} title={editing ? 'Edit user' : 'New user'}>
      <form onSubmit={submit} className="space-y-4">
        <ErrorBanner message={error} />
        <Field label="Name" htmlFor="u-name">
          <input id="u-name" required className={inputClass} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
        </Field>
        <Field label="Email" htmlFor="u-email">
          <input id="u-email" type="email" required disabled={editing} className={inputClass} value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />
        </Field>
        <Field label="Role" htmlFor="u-role" hint={isSelf ? 'You cannot change your own role' : undefined}>
          <select id="u-role" disabled={isSelf} className={inputClass} value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value as Role })}>
            {ROLES.map((r) => (
              <option key={r} value={r}>
                {ROLE_LABELS[r]}
              </option>
            ))}
          </select>
        </Field>
        <Field label={editing ? 'Reset password' : 'Initial password'} htmlFor="u-pw" hint={editing ? 'Leave blank to keep the current password. Resetting signs the user out everywhere.' : 'At least 10 characters'}>
          <input id="u-pw" type="password" autoComplete="new-password" minLength={10} required={!editing} className={inputClass} value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} />
        </Field>
        {editing && u?.mfaEnabledAt && (
          <div className="rounded-md bg-slate-50 p-3 text-sm">
            <p className="mb-2">Two-step sign-in is on. Reset it if the user lost their phone and recovery codes; they will sign in with the password only and can set it up again.</p>
            <Button variant="secondary" disabled={resetMfa.isPending} onClick={() => window.confirm(`Reset two-step sign-in for ${u.name}?`) && resetMfa.mutate()}>
              Reset two-step sign-in
            </Button>
          </div>
        )}
        {editing && (
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" disabled={isSelf} checked={form.isActive} onChange={(e) => setForm({ ...form, isActive: e.target.checked })} />
            Account is active
          </label>
        )}
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" disabled={save.isPending}>
            Save
          </Button>
        </div>
      </form>
    </Modal>
  );
}
