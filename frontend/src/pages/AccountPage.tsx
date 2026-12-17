import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { api, errorMessage } from '../api/client';
import { ROLE_LABELS, type MfaStatus } from '../api/types';
import { useAuth } from '../auth/AuthContext';
import { Button, Card, ErrorBanner, Field, formatDateTime, inputClass, PageHeader, Spinner } from '../components/ui';

export function AccountPage() {
  const { user } = useAuth();
  return (
    <>
      <PageHeader title="Account" subtitle={user ? `${user.name} · ${user.email} · ${ROLE_LABELS[user.role]}` : undefined} />
      <div className="grid max-w-5xl gap-6 lg:grid-cols-2">
        <ChangePassword />
        <TwoStep />
      </div>
    </>
  );
}

function ChangePassword() {
  const { logout } = useAuth();
  const navigate = useNavigate();
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api.post('/auth/change-password', { currentPassword: current, newPassword: next });
      // The server ends all sessions after a password change, so sign in again.
      navigate('/login', { replace: true, state: null });
      await logout();
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  }

  return (
    <Card title="Change password">
      <form onSubmit={submit} className="space-y-4">
        <ErrorBanner message={error} />
        <Field label="Current password" htmlFor="cur">
          <input id="cur" type="password" autoComplete="current-password" required className={inputClass} value={current} onChange={(e) => setCurrent(e.target.value)} />
        </Field>
        <Field label="New password" htmlFor="new" hint="At least 10 characters. You will be signed out afterwards.">
          <input id="new" type="password" autoComplete="new-password" minLength={10} required className={inputClass} value={next} onChange={(e) => setNext(e.target.value)} />
        </Field>
        <Button type="submit" disabled={busy}>
          Change password
        </Button>
      </form>
    </Card>
  );
}

function RecoveryCodes({ codes, onDone }: { codes: string[]; onDone: () => void }) {
  const download = () => {
    const blob = new Blob([`CLM recovery codes\nEach code can be used once.\n\n${codes.join('\n')}\n`], { type: 'text/plain' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'clm-recovery-codes.txt';
    a.click();
    URL.revokeObjectURL(url);
  };
  return (
    <div className="space-y-3">
      <p role="status" className="rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-900">
        Save these recovery codes somewhere safe now. They are shown only once. Each one lets you sign in if you lose your phone.
      </p>
      <ul className="grid grid-cols-2 gap-2 rounded-md bg-slate-50 p-3 font-mono text-sm">
        {codes.map((c) => (
          <li key={c}>{c}</li>
        ))}
      </ul>
      <div className="flex gap-2">
        <Button variant="secondary" onClick={download}>
          Download
        </Button>
        <Button onClick={onDone}>I have saved them</Button>
      </div>
    </div>
  );
}

function TwoStep() {
  const queryClient = useQueryClient();
  const { data, isLoading } = useQuery({ queryKey: ['mfa'], queryFn: () => api.get<MfaStatus>('/auth/mfa') });
  const [setup, setSetup] = useState<{ secret: string; qrDataUrl: string } | null>(null);
  const [code, setCode] = useState('');
  const [password, setPassword] = useState('');
  const [codes, setCodes] = useState<string[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const refresh = () => queryClient.invalidateQueries({ queryKey: ['mfa'] });
  const fail = (e: unknown) => setError(errorMessage(e));

  const begin = useMutation({ mutationFn: () => api.post<{ secret: string; qrDataUrl: string }>('/auth/mfa/setup'), onSuccess: (s) => { setError(null); setSetup(s); }, onError: fail });
  const enable = useMutation({
    mutationFn: () => api.post<{ recoveryCodes: string[] }>('/auth/mfa/enable', { code }),
    onSuccess: (r) => {
      setError(null);
      setSetup(null);
      setCode('');
      setCodes(r.recoveryCodes);
      refresh();
    },
    onError: fail,
  });
  const regenerate = useMutation({ mutationFn: () => api.post<{ recoveryCodes: string[] }>('/auth/mfa/recovery-codes', { password }), onSuccess: (r) => { setError(null); setPassword(''); setCodes(r.recoveryCodes); refresh(); }, onError: fail });
  const disable = useMutation({ mutationFn: () => api.post('/auth/mfa/disable', { password }), onSuccess: () => { setError(null); setPassword(''); refresh(); }, onError: fail });

  if (isLoading || !data) return <Spinner />;

  return (
    <Card title="Two-step sign-in">
      <ErrorBanner message={error} />
      {codes ? (
        <RecoveryCodes codes={codes} onDone={() => setCodes(null)} />
      ) : data.enabled ? (
        <div className="space-y-4 text-sm">
          <p>
            <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-xs font-medium text-emerald-800">On</span> since {formatDateTime(data.enabledAt)}. {data.recoveryCodesLeft} recovery code{data.recoveryCodesLeft === 1 ? '' : 's'} left.
          </p>
          <Field label="Your password" htmlFor="mfa-pw" hint="Needed to turn two-step sign-in off or to get new recovery codes.">
            <input id="mfa-pw" type="password" autoComplete="current-password" className={inputClass} value={password} onChange={(e) => setPassword(e.target.value)} />
          </Field>
          <div className="flex flex-wrap gap-2">
            <Button variant="secondary" disabled={!password || regenerate.isPending} onClick={() => regenerate.mutate()}>
              New recovery codes
            </Button>
            <Button variant="danger" disabled={!password || disable.isPending} onClick={() => disable.mutate()}>
              Turn off
            </Button>
          </div>
        </div>
      ) : setup ? (
        <form
          className="space-y-4 text-sm"
          onSubmit={(e) => {
            e.preventDefault();
            enable.mutate();
          }}
        >
          <p>1. Scan this code with an authenticator app (Google Authenticator, Microsoft Authenticator, 1Password…).</p>
          <img src={setup.qrDataUrl} alt="QR code for your authenticator app" className="h-44 w-44 rounded border border-slate-200" />
          <p>
            Or enter this key by hand: <code className="rounded bg-slate-100 px-1.5 py-0.5 font-mono">{setup.secret}</code>
          </p>
          <Field label="2. Enter the 6-digit code the app shows" htmlFor="mfa-setup-code">
            <input id="mfa-setup-code" required inputMode="numeric" pattern="\d{6}" maxLength={6} autoComplete="one-time-code" className={`${inputClass} w-40 font-mono tracking-widest`} value={code} onChange={(e) => setCode(e.target.value.trim())} />
          </Field>
          <div className="flex gap-2">
            <Button type="submit" disabled={enable.isPending}>
              Turn on
            </Button>
            <Button variant="secondary" onClick={() => setSetup(null)}>
              Cancel
            </Button>
          </div>
        </form>
      ) : (
        <div className="space-y-3 text-sm">
          <p>Off. With two-step sign-in, signing in needs your password and a code from your phone, so a stolen password alone is not enough.</p>
          <Button onClick={() => begin.mutate()} disabled={begin.isPending}>
            Set up two-step sign-in
          </Button>
        </div>
      )}
    </Card>
  );
}
