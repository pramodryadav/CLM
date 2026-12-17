import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { api, errorMessage } from '../../api/client';
import { useContractTypes, useUserLookup } from '../../api/hooks';
import type { ApprovalRule } from '../../api/types';
import { Button, ErrorBanner, Field, inputClass, Modal, PageHeader, Spinner } from '../../components/ui';

const ROLE_OPTIONS = [
  { value: 'legal', label: 'Anyone in Legal' },
  { value: 'approver', label: 'Any Approver' },
  { value: 'admin', label: 'Any Administrator' },
] as const;

export function ApprovalRulesPage() {
  const queryClient = useQueryClient();
  const [editing, setEditing] = useState<ApprovalRule | 'new' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const { data, isLoading } = useQuery({ queryKey: ['approval-rules'], queryFn: () => api.get<{ items: ApprovalRule[] }>('/approvals/rules').then((r) => r.items) });

  const remove = useMutation({
    mutationFn: (id: number) => api.delete(`/approvals/rules/${id}`),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['approval-rules'] }),
    onError: (e) => setError(errorMessage(e)),
  });

  return (
    <>
      <PageHeader title="Approval rules" subtitle="Who must approve a contract before it can be signed" actions={<Button onClick={() => setEditing('new')}>New rule</Button>} />
      <p className="mb-4 max-w-3xl text-sm text-slate-600">
        When a contract is submitted, the matching rule with the highest priority is used. Stages run one after another; steps in the same stage run together and all must approve. If no rule matches, a single
        step for Legal is used.
      </p>
      <ErrorBanner message={error} />
      {isLoading ? (
        <Spinner />
      ) : (
        <div className="space-y-3">
          {data?.length === 0 && <p className="rounded-lg border border-dashed border-slate-300 p-6 text-center text-sm text-slate-500">No rules yet. Contracts use the default Legal review.</p>}
          {data?.map((r) => (
            <div key={r.id} className={`rounded-lg border bg-white p-4 shadow-sm ${r.isActive ? 'border-slate-200' : 'border-slate-200 opacity-60'}`}>
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <p className="font-medium">
                    {r.name} {!r.isActive && <span className="ml-2 rounded bg-slate-100 px-2 py-0.5 text-xs text-slate-600">Inactive</span>}
                  </p>
                  <p className="mt-1 text-sm text-slate-600">
                    {r.contractTypeName ?? 'Any type'} · value {r.minValue ?? 0} to {r.maxValue ?? 'no limit'} · priority {r.priority}
                  </p>
                </div>
                <div className="flex gap-3 text-sm">
                  <button type="button" className="text-indigo-600 hover:underline" onClick={() => setEditing(r)}>
                    Edit
                  </button>
                  <button
                    type="button"
                    className="text-red-600 hover:underline"
                    onClick={() => {
                      if (window.confirm(`Delete the rule “${r.name}”? Approvals already in progress are not affected.`)) remove.mutate(r.id);
                    }}
                  >
                    Delete
                  </button>
                </div>
              </div>
              <ol className="mt-3 flex flex-wrap gap-2 text-sm">
                {[...new Set(r.steps.map((s) => s.stepOrder))].sort((a, b) => a - b).map((order, i) => (
                  <li key={order} className="rounded-md bg-slate-50 px-3 py-1.5">
                    <span className="text-xs font-semibold text-slate-400">Stage {i + 1}: </span>
                    {r.steps
                      .filter((s) => s.stepOrder === order)
                      .map((s) => s.approverName ?? ROLE_OPTIONS.find((o) => o.value === s.approverRole)?.label)
                      .join(' + ')}
                  </li>
                ))}
              </ol>
            </div>
          ))}
        </div>
      )}
      {editing && <RuleDialog rule={editing === 'new' ? null : editing} onClose={() => setEditing(null)} onDone={() => queryClient.invalidateQueries({ queryKey: ['approval-rules'] })} />}
    </>
  );
}

interface StepForm {
  stage: number;
  kind: 'role' | 'user';
  role: string;
  userId: string;
}

function RuleDialog({ rule, onClose, onDone }: { rule: ApprovalRule | null; onClose: () => void; onDone: () => void }) {
  const types = useContractTypes();
  const users = useUserLookup();
  const [name, setName] = useState(rule?.name ?? '');
  const [typeId, setTypeId] = useState(rule?.contractTypeId ? String(rule.contractTypeId) : '');
  const [minValue, setMinValue] = useState(rule?.minValue != null ? String(rule.minValue) : '');
  const [maxValue, setMaxValue] = useState(rule?.maxValue != null ? String(rule.maxValue) : '');
  const [priority, setPriority] = useState(String(rule?.priority ?? 0));
  const [isActive, setIsActive] = useState(rule?.isActive ?? true);
  const [steps, setSteps] = useState<StepForm[]>(
    rule?.steps.map((s) => ({ stage: s.stepOrder, kind: s.approverUserId ? 'user' : 'role', role: s.approverRole ?? 'legal', userId: s.approverUserId ? String(s.approverUserId) : '' })) ?? [{ stage: 1, kind: 'role', role: 'legal', userId: '' }],
  );
  const [error, setError] = useState<string | null>(null);

  const save = useMutation({
    mutationFn: () => {
      const body = {
        name,
        contractTypeId: typeId ? Number(typeId) : null,
        minValue: minValue === '' ? null : Number(minValue),
        maxValue: maxValue === '' ? null : Number(maxValue),
        priority: Number(priority) || 0,
        isActive,
        steps: steps.map((s) => ({ stepOrder: s.stage, approverUserId: s.kind === 'user' ? Number(s.userId) : null, approverRole: s.kind === 'role' ? s.role : null })),
      };
      return rule ? api.put(`/approvals/rules/${rule.id}`, body) : api.post('/approvals/rules', body);
    },
    onSuccess: () => {
      onDone();
      onClose();
    },
    onError: (e) => setError(errorMessage(e)),
  });

  const update = (i: number, patch: Partial<StepForm>) => setSteps(steps.map((s, idx) => (idx === i ? { ...s, ...patch } : s)));

  return (
    <Modal open onClose={onClose} title={rule ? 'Edit approval rule' : 'New approval rule'} wide>
      <form
        className="space-y-4"
        onSubmit={(e: FormEvent) => {
          e.preventDefault();
          setError(null);
          save.mutate();
        }}
      >
        <ErrorBanner message={error} />
        <Field label="Name" htmlFor="r-name">
          <input id="r-name" required maxLength={150} className={inputClass} value={name} onChange={(e) => setName(e.target.value)} />
        </Field>
        <div className="grid gap-4 sm:grid-cols-4">
          <div className="sm:col-span-2">
            <Field label="Contract type" htmlFor="r-type">
              <select id="r-type" className={inputClass} value={typeId} onChange={(e) => setTypeId(e.target.value)}>
                <option value="">Any type</option>
                {types.data?.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
              </select>
            </Field>
          </div>
          <Field label="Min value" htmlFor="r-min">
            <input id="r-min" type="number" min={0} className={inputClass} value={minValue} onChange={(e) => setMinValue(e.target.value)} />
          </Field>
          <Field label="Max value" htmlFor="r-max">
            <input id="r-max" type="number" min={0} className={inputClass} value={maxValue} onChange={(e) => setMaxValue(e.target.value)} />
          </Field>
        </div>
        <div className="grid gap-4 sm:grid-cols-4">
          <Field label="Priority" htmlFor="r-prio" hint="Higher wins">
            <input id="r-prio" type="number" min={0} max={1000} className={inputClass} value={priority} onChange={(e) => setPriority(e.target.value)} />
          </Field>
          <label className="flex items-center gap-2 pt-6 text-sm">
            <input type="checkbox" checked={isActive} onChange={(e) => setIsActive(e.target.checked)} />
            Active
          </label>
        </div>

        <div>
          <p className="mb-1 text-sm font-medium text-slate-700">Approval steps</p>
          <p className="mb-2 text-xs text-slate-500">Steps with the same stage number are decided at the same time.</p>
          <ul className="space-y-2">
            {steps.map((s, i) => (
              <li key={i} className="grid grid-cols-12 items-center gap-2">
                <input aria-label={`Step ${i + 1} stage`} type="number" min={1} max={20} className={`${inputClass} col-span-2`} value={s.stage} onChange={(e) => update(i, { stage: Number(e.target.value) || 1 })} />
                <select aria-label={`Step ${i + 1} approver type`} className={`${inputClass} col-span-3`} value={s.kind} onChange={(e) => update(i, { kind: e.target.value as 'role' | 'user' })}>
                  <option value="role">A role</option>
                  <option value="user">A person</option>
                </select>
                {s.kind === 'role' ? (
                  <select aria-label={`Step ${i + 1} role`} className={`${inputClass} col-span-6`} value={s.role} onChange={(e) => update(i, { role: e.target.value })}>
                    {ROLE_OPTIONS.map((o) => (
                      <option key={o.value} value={o.value}>
                        {o.label}
                      </option>
                    ))}
                  </select>
                ) : (
                  <select aria-label={`Step ${i + 1} person`} required className={`${inputClass} col-span-6`} value={s.userId} onChange={(e) => update(i, { userId: e.target.value })}>
                    <option value="">Select…</option>
                    {users.data?.map((u) => (
                      <option key={u.id} value={u.id}>
                        {u.name}
                      </option>
                    ))}
                  </select>
                )}
                <button type="button" aria-label={`Remove step ${i + 1}`} disabled={steps.length === 1} className="col-span-1 text-slate-400 hover:text-red-600 disabled:opacity-30" onClick={() => setSteps(steps.filter((_, idx) => idx !== i))}>
                  ✕
                </button>
              </li>
            ))}
          </ul>
          <Button variant="secondary" className="mt-2" onClick={() => setSteps([...steps, { stage: Math.max(...steps.map((s) => s.stage)) + 1, kind: 'role', role: 'legal', userId: '' }])}>
            Add step
          </Button>
        </div>

        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" disabled={save.isPending}>
            Save rule
          </Button>
        </div>
      </form>
    </Modal>
  );
}
