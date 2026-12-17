import { useState, type FormEvent } from 'react';
import { Navigate, useLocation, useNavigate } from 'react-router-dom';
import { errorMessage } from '../api/client';
import { useAuth } from '../auth/AuthContext';
import { Button, ErrorBanner, Field, inputClass } from '../components/ui';

export function LoginPage() {
  const { user, login, verifyMfa } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const from = (location.state as { from?: string } | null)?.from ?? '/dashboard';
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [mfaToken, setMfaToken] = useState<string | null>(null);
  const [code, setCode] = useState('');
  const [useRecovery, setUseRecovery] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  if (user) return <Navigate to={from} replace />;

  async function submitPassword(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const step = await login(email, password);
      if (step) setMfaToken(step.mfaToken);
      else navigate(from, { replace: true });
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function submitCode(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await verifyMfa(mfaToken!, code);
      navigate(from, { replace: true });
    } catch (err) {
      setError(errorMessage(err));
      // An expired step-one token means starting again with the password.
      if (/took too long|password again/i.test(errorMessage(err))) {
        setMfaToken(null);
        setCode('');
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex min-h-screen items-center justify-center p-4">
      {!mfaToken ? (
        <form onSubmit={submitPassword} className="w-full max-w-sm rounded-lg border border-slate-200 bg-white p-8 shadow-sm">
          <h1 className="mb-1 text-xl font-semibold text-slate-900">Sign in</h1>
          <p className="mb-6 text-sm text-slate-500">Contract management system</p>
          <ErrorBanner message={error} />
          <div className="space-y-4">
            <Field label="Email" htmlFor="email">
              <input id="email" type="email" autoComplete="username" required className={inputClass} value={email} onChange={(e) => setEmail(e.target.value)} />
            </Field>
            <Field label="Password" htmlFor="password">
              <input id="password" type="password" autoComplete="current-password" required className={inputClass} value={password} onChange={(e) => setPassword(e.target.value)} />
            </Field>
            <Button type="submit" className="w-full" disabled={busy}>
              {busy ? 'Signing in…' : 'Sign in'}
            </Button>
          </div>
        </form>
      ) : (
        <form onSubmit={submitCode} className="w-full max-w-sm rounded-lg border border-slate-200 bg-white p-8 shadow-sm">
          <h1 className="mb-1 text-xl font-semibold text-slate-900">Two-step sign-in</h1>
          <p className="mb-6 text-sm text-slate-500">{useRecovery ? 'Enter one of your recovery codes. Each code works once.' : 'Enter the 6-digit code from your authenticator app.'}</p>
          <ErrorBanner message={error} />
          <div className="space-y-4">
            <Field label={useRecovery ? 'Recovery code' : 'Code'} htmlFor="mfa-code">
              <input
                id="mfa-code"
                required
                autoFocus
                autoComplete="one-time-code"
                inputMode={useRecovery ? 'text' : 'numeric'}
                pattern={useRecovery ? undefined : '\\d{6}'}
                maxLength={useRecovery ? 20 : 6}
                className={`${inputClass} text-center font-mono text-lg tracking-widest`}
                value={code}
                onChange={(e) => setCode(e.target.value.trim())}
              />
            </Field>
            <Button type="submit" className="w-full" disabled={busy}>
              {busy ? 'Checking…' : 'Verify'}
            </Button>
            <div className="flex justify-between text-xs">
              <button
                type="button"
                className="text-indigo-600 hover:underline"
                onClick={() => {
                  setUseRecovery(!useRecovery);
                  setCode('');
                  setError(null);
                }}
              >
                {useRecovery ? 'Use the app code' : 'Use a recovery code'}
              </button>
              <button
                type="button"
                className="text-slate-500 hover:underline"
                onClick={() => {
                  setMfaToken(null);
                  setCode('');
                  setError(null);
                }}
              >
                Back
              </button>
            </div>
          </div>
        </form>
      )}
    </div>
  );
}
