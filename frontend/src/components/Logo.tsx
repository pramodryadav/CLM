/** App mark: a document with a check, on the brand gradient. */
export function LogoMark({ className = 'h-9 w-9' }: { className?: string }) {
  return (
    <span aria-hidden className={`inline-flex shrink-0 items-center justify-center rounded-xl bg-brand shadow-lg shadow-violet-500/30 ${className}`}>
      <svg viewBox="0 0 24 24" className="h-[58%] w-[58%]" fill="none" stroke="white" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
        <path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8l-5-5Z" />
        <path d="M14 3v5h5" />
        <path d="m9 14 2 2 4-4" />
      </svg>
    </span>
  );
}

export function Logo({ light = false }: { light?: boolean }) {
  return (
    <span className="flex items-center gap-2.5">
      <LogoMark />
      <span className="leading-tight">
        <span className={`block text-base font-bold tracking-tight ${light ? 'text-white' : 'text-slate-900'}`}>CLM</span>
        <span className={`block text-[11px] font-medium ${light ? 'text-violet-200' : 'text-slate-500'}`}>Contract management</span>
      </span>
    </span>
  );
}
