import bcrypt from 'bcryptjs';
import type { Knex } from 'knex';
import { env } from '../config/env';

export const DEFAULT_CONTRACT_TYPES = ['NDA', 'MSA', 'SOW', 'Vendor', 'Customer', 'Employment', 'Other'];

/** Idempotent: safe to run repeatedly. */
export async function seed(db: Knex): Promise<{ adminCreated: boolean }> {
  for (const name of DEFAULT_CONTRACT_TYPES) {
    const exists = await db('contract_types').where({ name }).first();
    if (!exists) await db('contract_types').insert({ name });
  }

  const admin = await db('users').where({ role: 'admin' }).first();
  if (admin) return { adminCreated: false };

  await db('users').insert({
    email: env.ADMIN_EMAIL.toLowerCase(),
    name: 'Administrator',
    role: 'admin',
    password_hash: await bcrypt.hash(env.ADMIN_PASSWORD, env.BCRYPT_ROUNDS),
  });
  return { adminCreated: true };
}

/** Years to keep a finished contract after it ends. 7 years covers common limitation periods; confirm with your lawyers. */
export const RECOMMENDED_RETENTION_YEARS: Record<string, number> = {
  NDA: 7,
  MSA: 7,
  SOW: 7,
  Vendor: 7,
  Customer: 7,
  Employment: 7,
  Other: 7,
};

type Step = { stepOrder: number; approverRole: 'legal' | 'approver' | 'admin' };

/**
 * Approval matrix in line with common CLM practice (BRD section 14, question 7):
 * legal reviews everything, finance/management signs off mid-value deals, and high-value deals also
 * need executive sign-off. The "Approver" role stands for finance/management and "Administrator"
 * for the executive step; both can be replaced by named people on the Approval rules page.
 * Thresholds compare the contract value as entered, whatever its currency.
 */
export const RECOMMENDED_APPROVAL_RULES: Array<{ name: string; type?: string; min: number | null; max: number | null; priority: number; steps: Step[] }> = [
  { name: 'NDA: Legal review', type: 'NDA', min: null, max: null, priority: 20, steps: [{ stepOrder: 1, approverRole: 'legal' }] },
  { name: 'Up to 25,000: Legal review', min: null, max: 24999.99, priority: 10, steps: [{ stepOrder: 1, approverRole: 'legal' }] },
  {
    name: '25,000 to 250,000: Legal, then Finance',
    min: 25000,
    max: 250000,
    priority: 10,
    steps: [
      { stepOrder: 1, approverRole: 'legal' },
      { stepOrder: 2, approverRole: 'approver' },
    ],
  },
  {
    name: 'Over 250,000: Legal, then Finance, then Executive',
    min: 250000.01,
    max: null,
    priority: 10,
    steps: [
      { stepOrder: 1, approverRole: 'legal' },
      { stepOrder: 2, approverRole: 'approver' },
      { stepOrder: 3, approverRole: 'admin' },
    ],
  },
];

const DEFAULTS_KEY = 'recommendedDefaultsApplied';

/**
 * Applies the recommended approval rules and retention periods once per database. Later runs do
 * nothing, so changes an administrator makes are never overwritten. Existing approval rules are
 * left alone: the matrix is only added when there are no rules yet.
 */
export async function seedRecommendedDefaults(db: Knex): Promise<{ applied: boolean; rules: number; retention: number }> {
  if (await db('settings').where({ key: DEFAULTS_KEY }).first()) return { applied: false, rules: 0, retention: 0 };

  return db.transaction(async (trx) => {
    let retention = 0;
    for (const [name, years] of Object.entries(RECOMMENDED_RETENTION_YEARS)) {
      retention += await trx('contract_types').where({ name }).whereNull('retention_years').update({ retention_years: years });
    }

    let rules = 0;
    const [{ n }] = await trx('approval_rules').count({ n: '*' });
    if (Number(n) === 0) {
      for (const r of RECOMMENDED_APPROVAL_RULES) {
        const typeId = r.type ? ((await trx('contract_types').where({ name: r.type }).first('id'))?.id ?? null) : null;
        if (r.type && !typeId) continue;
        const [ruleId] = await trx('approval_rules').insert({ name: r.name, contract_type_id: typeId, min_value: r.min, max_value: r.max, priority: r.priority, is_active: true });
        await trx('approval_rule_steps').insert(r.steps.map((s) => ({ rule_id: ruleId, step_order: s.stepOrder, approver_role: s.approverRole })));
        rules++;
      }
    }

    await trx('settings').insert({ key: DEFAULTS_KEY, value: JSON.stringify(new Date().toISOString()) });
    await trx('audit_log').insert({ user_email: 'system', action: 'settings.recommended_defaults', entity_type: 'settings', details: JSON.stringify({ rules, retention }) });
    return { applied: true, rules, retention };
  });
}
