import { useLayoutEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { Navigate, useLocation, useNavigate } from 'react-router-dom';
import { errorMessage } from '../api/client';
import { useAuth } from '../auth/AuthContext';
import { Logo, LogoMark } from '../components/Logo';
import { Button, ErrorBanner, Field, inputClass } from '../components/ui';

const FEATURES: { title: string; text: string; icon: ReactNode }[] = [
  {
    title: 'Never miss a notice deadline',
    text: 'Reminders 90, 60, 30 and 7 days before every deadline.',
    icon: <path d="M12 8v4l3 2m6-2a9 9 0 1 1-18 0 9 9 0 0 1 18 0Z" />,
  },
  {
    title: 'Approvals that move',
    text: 'Routed by type and value, with delegation and escalation.',
    icon: <path d="M9 12l2 2 4-4m6 2a9 9 0 1 1-18 0 9 9 0 0 1 18 0Z" />,
  },
  {
    title: 'Confidential by design',
    text: 'Restricted contracts, two-step sign-in and a tamper-proof audit trail.',
    icon: <path d="M12 3l7 3v6c0 4.5-3 7.5-7 9-4-1.5-7-4.5-7-9V6l7-3Z" />,
  },
];

/** Decorative scene: a stack of contract cards with a status chip and a reminder bell. */
function BannerArt() {
  return (
    <div aria-hidden className="relative mx-auto h-64 w-full max-w-md select-none">
      {/* back card */}
      <div className="absolute top-6 left-10 h-48 w-40 rotate-[-8deg] animate-float-slow rounded-2xl bg-white/10 ring-1 ring-white/20 backdrop-blur-sm" />
      {/* main card */}
      <div className="absolute top-2 left-1/2 w-52 -translate-x-1/2 animate-float rounded-2xl bg-white p-4 shadow-2xl shadow-indigo-950/40">
        <div className="flex items-center gap-2">
          <LogoMark className="h-7 w-7" />
          <div className="space-y-1">
            <div className="h-2 w-24 rounded-full bg-slate-800/80" />
            <div className="h-1.5 w-16 rounded-full bg-slate-300" />
          </div>
        </div>
        <div className="mt-4 space-y-1.5">
          <div className="h-1.5 w-full rounded-full bg-slate-200" />
          <div className="h-1.5 w-11/12 rounded-full bg-slate-200" />
          <div className="h-1.5 w-4/5 rounded-full bg-slate-200" />
          <div className="h-1.5 w-full rounded-full bg-slate-200" />
          <div className="h-1.5 w-2/3 rounded-full bg-slate-200" />
        </div>
        <div className="mt-4 flex items-center justify-between">
          <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-semibold text-emerald-700 ring-1 ring-emerald-200">
            <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" /> Active
          </span>
          <svg viewBox="0 0 80 24" className="h-5 w-16 text-indigo-500">
            <path d="M2 18c8-14 14 6 22-4s10-8 16 2 12-12 18-6 10 8 20-2" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
          </svg>
        </div>
      </div>
      {/* reminder chip */}
      <div className="absolute right-4 bottom-10 flex animate-float-slow items-center gap-2 rounded-xl bg-white/95 px-3 py-2 shadow-xl shadow-indigo-950/30 [animation-delay:-3s]">
        <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-gradient-to-br from-amber-400 to-orange-500 text-white">
          <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
            <path d="M18 8a6 6 0 1 0-12 0c0 7-3 9-3 9h18s-3-2-3-9M13.7 21a2 2 0 0 1-3.4 0" />
          </svg>
        </span>
        <span className="leading-tight">
          <span className="block text-[11px] font-semibold text-slate-800">Notice deadline</span>
          <span className="block text-[10px] text-slate-500">in 30 days</span>
        </span>
      </div>
      {/* approval chip */}
      <div className="absolute bottom-2 left-6 flex animate-float items-center gap-2 rounded-xl bg-white/95 px-3 py-2 shadow-xl shadow-indigo-950/30 [animation-delay:-1.5s]">
        <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-gradient-to-br from-emerald-400 to-teal-500 text-white">
          <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth={2.5} strokeLinecap="round" strokeLinejoin="round">
            <path d="m5 12 5 5 9-10" />
          </svg>
        </span>
        <span className="text-[11px] font-semibold text-slate-800">Approved by Legal</span>
      </div>
    </div>
  );
}

const ART_HEIGHT = 256; // BannerArt is drawn in a 256px-tall box

/** Shrinks the illustration to the free height between the headline and the feature cards. */
function FitArt() {
  const ref = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(1);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const update = () => setScale(Math.min(1, el.clientHeight / ART_HEIGHT));
    update();
    const observer = new ResizeObserver(update);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  return (
    <div ref={ref} className="relative flex min-h-0 flex-1 items-center justify-center overflow-hidden my-5">
      {/* Below ~45% size the cards become too small to read, so the space is simply left calm. */}
      {scale >= 0.45 && (
        <div className="w-full shrink-0 transition-transform duration-300" style={{ height: ART_HEIGHT, transform: `scale(${scale})` }}>
          <BannerArt />
        </div>
      )}
    </div>
  );
}

function Banner() {
  return (
    <aside className="relative hidden h-full overflow-hidden bg-gradient-to-br from-indigo-950 via-violet-900 to-fuchsia-800 p-10 text-white lg:flex lg:w-[52%] lg:flex-col xl:px-14 [@media(max-height:720px)]:py-7">
      {/* soft glowing blobs */}
      <div aria-hidden className="pointer-events-none absolute -top-24 -left-24 h-96 w-96 animate-float-slow rounded-full bg-sky-500/30 blur-3xl" />
      <div aria-hidden className="pointer-events-none absolute -right-20 bottom-0 h-[28rem] w-[28rem] animate-float rounded-full bg-fuchsia-500/30 blur-3xl" />
      {/* fine dot grid */}
      <div aria-hidden className="pointer-events-none absolute inset-0 bg-[radial-gradient(rgb(255_255_255/0.12)_1px,transparent_1px)] [background-size:22px_22px] [mask-image:linear-gradient(to_bottom,black,transparent_85%)]" />

      <div className="relative">
        <Logo light />
      </div>
      <div className="relative mt-10 max-w-lg animate-fade-in-up [@media(max-height:720px)]:mt-6">
        <h2 className="text-4xl leading-tight font-bold tracking-tight xl:text-5xl [@media(max-height:720px)]:text-3xl">
          Every contract,
          <br />
          <span className="bg-gradient-to-r from-sky-300 via-violet-200 to-fuchsia-300 bg-clip-text text-transparent">under control.</span>
        </h2>
        <p className="mt-4 text-base text-violet-100/80 [@media(max-height:720px)]:mt-2 [@media(max-height:720px)]:text-sm">One place for every agreement, its approvals and the dates that matter.</p>
      </div>
      {/* Takes only the space that is left, scaling the illustration down so the page never scrolls. */}
      <FitArt />
      
      <ul className="relative mt-auto grid grid-cols-3 gap-3 xl:gap-4">
        {FEATURES.map((f, i) => (
          <li key={f.title} className="animate-fade-in-up rounded-xl border border-white/10 bg-white/5 p-3 backdrop-blur-sm xl:p-4" style={{ animationDelay: `${150 + i * 100}ms` }}>
            <svg aria-hidden viewBox="0 0 24 24" className="h-5 w-5 text-sky-300" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round">
              {f.icon}
            </svg>
            <p className="mt-2 text-sm font-semibold">{f.title}</p>
            <p className="mt-1 hidden text-xs text-violet-100/70 xl:block [@media(max-height:760px)]:hidden">{f.text}</p>
          </li>
        ))}
      </ul>
    </aside>
  );
}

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
    <div className="flex h-dvh overflow-hidden bg-white">
      <Banner />

      <main className="relative flex min-h-0 flex-1 flex-col">
        {/* Phones and tablets: a compact version of the banner */}
        <div className="relative shrink-0 overflow-hidden bg-gradient-to-br from-indigo-950 via-violet-900 to-fuchsia-800 px-6 pt-6 pb-14 text-white lg:hidden [@media(max-height:700px)]:pt-4 [@media(max-height:700px)]:pb-12">
          <div aria-hidden className="pointer-events-none absolute -top-16 -right-10 h-56 w-56 animate-float-slow rounded-full bg-fuchsia-500/30 blur-3xl" />
          <Logo light />
          <h2 className="relative mt-4 text-2xl font-bold tracking-tight [@media(max-height:700px)]:mt-3 [@media(max-height:700px)]:text-xl">
            Every contract, <span className="bg-gradient-to-r from-sky-300 to-fuchsia-300 bg-clip-text text-transparent">under control.</span>
          </h2>
        </div>

        <div className="flex min-h-0 flex-1 items-start justify-center px-5 lg:items-center lg:px-6">
          <div key={mfaToken ? 'mfa' : 'password'} className="-mt-9 w-full max-w-sm animate-fade-in-up rounded-2xl bg-white p-6 shadow-xl ring-1 shadow-slate-900/5 ring-slate-200 sm:p-8 lg:mt-0 lg:p-0 lg:shadow-none lg:ring-0">
            {!mfaToken ? (
              <form onSubmit={submitPassword}>
                <h1 className="text-2xl font-bold tracking-tight text-slate-900">Welcome back</h1>
                <p className="mt-1 mb-6 text-sm text-slate-500 lg:mb-8">Sign in to manage your contracts.</p>
                <ErrorBanner message={error} />
                <div className="space-y-4 lg:space-y-5">
                  <Field label="Email" htmlFor="email">
                    <input id="email" type="email" autoComplete="username" required className={inputClass} placeholder="you@company.com" value={email} onChange={(e) => setEmail(e.target.value)} />
                  </Field>
                  <Field label="Password" htmlFor="password">
                    <input id="password" type="password" autoComplete="current-password" required className={inputClass} value={password} onChange={(e) => setPassword(e.target.value)} />
                  </Field>
                  <Button type="submit" className="w-full py-2.5" disabled={busy}>
                    {busy ? (
                      <>
                        <span aria-hidden className="h-4 w-4 animate-spin rounded-full border-2 border-white/40 border-t-white" />
                        Signing in…
                      </>
                    ) : (
                      'Sign in'
                    )}
                  </Button>
                </div>
                <p className="mt-6 text-center text-xs text-slate-400 lg:mt-8">Protected by account lockout and optional two-step sign-in.</p>
              </form>
            ) : (
              <form onSubmit={submitCode}>
                <span aria-hidden className="mb-5 flex h-12 w-12 animate-pop items-center justify-center rounded-2xl bg-gradient-to-br from-violet-100 to-sky-100 text-violet-600">
                  <svg viewBox="0 0 24 24" className="h-6 w-6" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round">
                    <rect x="6" y="2" width="12" height="20" rx="2.5" />
                    <path d="M11 18h2M9.5 10.5l2 2 3.5-3.5" />
                  </svg>
                </span>
                <h1 className="text-2xl font-bold tracking-tight text-slate-900">Two-step sign-in</h1>
                <p className="mt-1 mb-8 text-sm text-slate-500">{useRecovery ? 'Enter one of your recovery codes. Each code works once.' : 'Enter the 6-digit code from your authenticator app.'}</p>
                <ErrorBanner message={error} />
                <div className="space-y-5">
                  <Field label={useRecovery ? 'Recovery code' : 'Code'} htmlFor="mfa-code">
                    <input
                      id="mfa-code"
                      required
                      autoFocus
                      autoComplete="one-time-code"
                      inputMode={useRecovery ? 'text' : 'numeric'}
                      pattern={useRecovery ? undefined : '\\d{6}'}
                      maxLength={useRecovery ? 20 : 6}
                      className={`${inputClass} py-3 text-center font-mono text-xl tracking-[0.4em]`}
                      value={code}
                      onChange={(e) => setCode(e.target.value.trim())}
                    />
                  </Field>
                  <Button type="submit" className="w-full py-2.5" disabled={busy}>
                    {busy ? 'Checking…' : 'Verify'}
                  </Button>
                  <div className="flex justify-between text-sm">
                    <button
                      type="button"
                      className="font-medium text-violet-600 transition hover:text-violet-800"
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
                      className="text-slate-500 transition hover:text-slate-800"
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
        </div>
      </main>
    </div>
  );
}
