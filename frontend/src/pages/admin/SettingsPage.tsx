import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { api, errorMessage } from '../../api/client';
import type { AppSettings, RefItem } from '../../api/types';
import { Button, Card, ErrorBanner, Field, inputClass, PageHeader, Spinner } from '../../components/ui';

export function SettingsPage() {
  return (
    <>
      <PageHeader title="Settings" subtitle="Reference lists used on contracts" />
      <AppSettingsCard />
      <div className="mt-6 grid gap-6 lg:grid-cols-2">
        <RefList title="Contract types" path="/config/contract-types" cacheKey="contract-types" withRetention />
        <RefList title="Our legal entities" path="/config/legal-entities" cacheKey="legal-entities" />
      </div>
    </>
  );
}

function RefList({ title, path, cacheKey, withRetention }: { title: string; path: string; cacheKey: string; withRetention?: boolean }) {
  const queryClient = useQueryClient();
  const [name, setName] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<{ id: number; name: string } | null>(null);

  const { data, isLoading } = useQuery({
    queryKey: [cacheKey, 'all'],
    queryFn: () => api.get<{ items: RefItem[] }>(path, { includeInactive: true }).then((r) => r.items),
  });
  const refresh = () => queryClient.invalidateQueries({ queryKey: [cacheKey] });

  const add = useMutation({
    mutationFn: () => api.post(path, { name }),
    onSuccess: () => {
      setName('');
      setError(null);
      refresh();
    },
    onError: (e) => setError(errorMessage(e)),
  });
  const patch = useMutation({
    mutationFn: ({ id, body }: { id: number; body: object }) => api.patch(`${path}/${id}`, body),
    onSuccess: () => {
      setEditing(null);
      setError(null);
      refresh();
    },
    onError: (e) => setError(errorMessage(e)),
  });

  return (
    <Card title={title}>
      <ErrorBanner message={error} />
      {isLoading ? (
        <Spinner />
      ) : (
        <ul className="divide-y divide-slate-100">
          {data?.map((item) => (
            <li key={item.id} className="flex items-center justify-between gap-3 py-2 text-sm">
              {editing?.id === item.id ? (
                <form
                  className="flex flex-1 gap-2"
                  onSubmit={(e) => {
                    e.preventDefault();
                    patch.mutate({ id: item.id, body: { name: editing.name } });
                  }}
                >
                  <input aria-label="Name" className={inputClass} value={editing.name} onChange={(e) => setEditing({ id: item.id, name: e.target.value })} />
                  <Button type="submit">Save</Button>
                  <Button variant="secondary" onClick={() => setEditing(null)}>
                    Cancel
                  </Button>
                </form>
              ) : (
                <>
                  <span className={item.isActive ? '' : 'text-slate-400 line-through'}>
                    {item.name}
                    {withRetention && <span className="ml-2 text-xs text-slate-500">{item.retentionYears ? `keep ${item.retentionYears} years` : 'no retention rule'}</span>}
                  </span>
                  <span className="flex gap-3 text-xs">
                    {withRetention && (
                      <button
                        type="button"
                        className="text-indigo-600 hover:underline"
                        onClick={() => {
                          const v = window.prompt(`Years to keep a finished ${item.name} contract after it ends (leave empty for no rule):`, item.retentionYears ? String(item.retentionYears) : '');
                          if (v === null) return;
                          const n = v.trim() === '' ? null : Number(v);
                          if (n !== null && (!Number.isInteger(n) || n < 1 || n > 100)) return setError('Enter a whole number of years between 1 and 100, or leave it empty.');
                          patch.mutate({ id: item.id, body: { retentionYears: n } });
                        }}
                      >
                        Retention
                      </button>
                    )}
                    <button type="button" className="text-indigo-600 hover:underline" onClick={() => setEditing({ id: item.id, name: item.name })}>
                      Rename
                    </button>
                    <button type="button" className="text-indigo-600 hover:underline" onClick={() => patch.mutate({ id: item.id, body: { isActive: !item.isActive } })}>
                      {item.isActive ? 'Deactivate' : 'Reactivate'}
                    </button>
                  </span>
                </>
              )}
            </li>
          ))}
        </ul>
      )}
      <form
        className="mt-4 flex gap-2 border-t border-slate-100 pt-4"
        onSubmit={(e) => {
          e.preventDefault();
          add.mutate();
        }}
      >
        <input aria-label={`New ${title.toLowerCase()} name`} required className={inputClass} placeholder="Add new…" value={name} onChange={(e) => setName(e.target.value)} />
        <Button type="submit" disabled={add.isPending}>
          Add
        </Button>
      </form>
    </Card>
  );
}

function AppSettingsCard() {
  const queryClient = useQueryClient();
  const { data } = useQuery({ queryKey: ['settings'], queryFn: () => api.get<AppSettings>('/settings') });
  const [form, setForm] = useState<{ timezone: string; intervals: string; remind: string; escalate: string; self: boolean } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  if (data && !form) {
    setForm({ timezone: data.timezone, intervals: data.reminderIntervalsDays.join(', '), remind: String(data.approvalReminderAfterHours), escalate: String(data.approvalEscalateAfterHours), self: data.allowSelfApproval });
  }

  const save = useMutation({
    mutationFn: () =>
      api.put<AppSettings>('/settings', {
        timezone: form!.timezone.trim(),
        reminderIntervalsDays: form!.intervals.split(',').map((x) => Number(x.trim())).filter((n) => Number.isFinite(n) && n > 0),
        approvalReminderAfterHours: Number(form!.remind),
        approvalEscalateAfterHours: Number(form!.escalate),
        allowSelfApproval: form!.self,
      }),
    onSuccess: (s) => {
      setError(null);
      setSaved(true);
      setForm({ timezone: s.timezone, intervals: s.reminderIntervalsDays.join(', '), remind: String(s.approvalReminderAfterHours), escalate: String(s.approvalEscalateAfterHours), self: s.allowSelfApproval });
      queryClient.invalidateQueries({ queryKey: ['settings'] });
    },
    onError: (e) => {
      setSaved(false);
      setError(errorMessage(e));
    },
  });

  if (!form) return <Spinner />;
  const set = (patch: Partial<typeof form>) => {
    setSaved(false);
    setForm({ ...form, ...patch });
  };

  return (
    <Card title="Deadlines and approvals">
      <form
        className="grid gap-4 sm:grid-cols-2"
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate();
        }}
      >
        <div className="sm:col-span-2">
          <ErrorBanner message={error} />
          {saved && <p role="status" className="mb-3 rounded-md bg-emerald-50 px-3 py-2 text-sm text-emerald-800">Settings saved.</p>}
        </div>
        <Field label="Time zone" htmlFor="s-tz" hint="IANA name, for example Europe/London or America/New_York. Decides what “today” means for deadlines.">
          <input id="s-tz" required className={inputClass} value={form.timezone} onChange={(e) => set({ timezone: e.target.value })} />
        </Field>
        <Field label="Reminder windows (days before a deadline)" htmlFor="s-int" hint="Comma separated, for example 90, 60, 30, 7. One reminder is sent as a deadline enters each window.">
          <input id="s-int" required className={inputClass} value={form.intervals} onChange={(e) => set({ intervals: e.target.value })} />
        </Field>
        <Field label="Remind approvers after (hours)" htmlFor="s-rem">
          <input id="s-rem" type="number" min={1} required className={inputClass} value={form.remind} onChange={(e) => set({ remind: e.target.value })} />
        </Field>
        <Field label="Escalate to administrators after (hours)" htmlFor="s-esc">
          <input id="s-esc" type="number" min={1} required className={inputClass} value={form.escalate} onChange={(e) => set({ escalate: e.target.value })} />
        </Field>
        <label className="flex items-start gap-2 text-sm sm:col-span-2">
          <input type="checkbox" className="mt-1" checked={form.self} onChange={(e) => set({ self: e.target.checked })} />
          <span>
            <strong>Allow self-approval.</strong> By default the person who submits a contract cannot approve it. Turn this on only for small teams where nobody else can approve.
          </span>
        </label>
        <div className="sm:col-span-2">
          <Button type="submit" disabled={save.isPending}>
            Save settings
          </Button>
        </div>
      </form>
    </Card>
  );
}
