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
