import bcrypt from 'bcryptjs';
import request from 'supertest';
import { createApp } from '../src/app';
import { db } from '../src/db/knex';
import { seed } from '../src/db/seed';
import type { Role } from '../src/lib/permissions';

export const app = createApp();
export const PASSWORD = 'Test-Password-123';

let counter = 0;
export const unique = (prefix: string) => `${prefix}-${Date.now().toString(36)}-${++counter}`;

export async function setupBase() {
  await seed(db);
}

export async function createUser(role: Role, overrides: Record<string, unknown> = {}) {
  const email = `${unique(role)}@test.local`;
  const [id] = await db('users').insert({
    email,
    name: `${role} user`,
    role,
    password_hash: await bcrypt.hash(PASSWORD, 4),
    ...overrides,
  });
  return { id: id as number, email, role };
}

export async function login(email: string, password = PASSWORD) {
  const res = await request(app).post('/api/auth/login').send({ email, password });
  return res;
}

/** Creates a user with the role and returns an Authorization header plus the user. */
export async function actor(role: Role) {
  const user = await createUser(role);
  const res = await login(user.email);
  if (res.status !== 200) throw new Error(`login failed for ${role}: ${res.status}`);
  return { ...user, token: res.body.accessToken as string, auth: { Authorization: `Bearer ${res.body.accessToken}` } };
}

export async function firstContractTypeId(): Promise<number> {
  const row = await db('contract_types').where({ name: 'NDA' }).first('id');
  return row.id;
}

export async function createParty(auth: Record<string, string>, name = unique('Party')) {
  const res = await request(app).post('/api/parties').set(auth).send({ name });
  if (res.status !== 201) throw new Error(`party create failed: ${res.status} ${JSON.stringify(res.body)}`);
  return res.body as { id: number; name: string };
}

export async function createContract(auth: Record<string, string>, overrides: Record<string, unknown> = {}) {
  const party = overrides.partyId ? null : await createParty(auth);
  const res = await request(app)
    .post('/api/contracts')
    .set(auth)
    .send({
      title: unique('Contract'),
      contractTypeId: await firstContractTypeId(),
      partyId: party?.id,
      ...overrides,
    });
  return res;
}

export const PDF = Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF\n');
export const DOCX = Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04]), Buffer.from('fake docx body')]);

export { db };

// ---------- Phase 2 helpers ----------

import { addDays as addDaysFn, todayInTz } from '../src/lib/dates';
export const today = () => todayInTz('UTC');
export const inDays = (n: number) => addDaysFn(today(), n);

type Actor = Awaited<ReturnType<typeof actor>>;

export async function setSettings(admin: Actor, patch: Record<string, unknown>) {
  const res = await request(app).put('/api/settings').set(admin.auth).send(patch);
  if (res.status !== 200) throw new Error(`settings failed: ${res.status} ${JSON.stringify(res.body)}`);
}

export async function createContractType(admin: Actor, name = unique('Type')) {
  const res = await request(app).post('/api/config/contract-types').set(admin.auth).send({ name });
  return res.body as { id: number; name: string };
}

/** The pending step ids of a contract's latest approval request. */
export async function pendingSteps(a: Actor, contractId: number) {
  const res = await request(app).get(`/api/contracts/${contractId}/approvals`).set(a.auth);
  const latest = res.body.items[0];
  return { request: latest, steps: latest.steps as Array<{ id: number; status: string; stepOrder: number; canDecide: boolean }> };
}

export const decide = (a: Actor, stepId: number, decision: 'approve' | 'reject', comment?: string) =>
  request(app).post(`/api/approvals/steps/${stepId}/decision`).set(a.auth).send({ decision, comment });

export const submit = (a: Actor, contractId: number) => request(app).post(`/api/contracts/${contractId}/submit`).set(a.auth);

export const getContract = async (a: Actor, id: number) => (await request(app).get(`/api/contracts/${id}`).set(a.auth)).body;

/** Draft contract created by `creator`, using a counterparty made by `legal`. */
export async function draftContract(creator: Actor, legal: Actor, overrides: Record<string, unknown> = {}) {
  const party = await createParty(legal.auth);
  const res = await createContract(creator.auth, { partyId: party.id, ...overrides });
  if (res.status !== 201) throw new Error(`contract create failed: ${res.status} ${JSON.stringify(res.body)}`);
  return res.body as { id: number; title: string; referenceNumber: string };
}

export async function notificationsFor(userId: number, type?: string) {
  const q = db('notifications').where({ user_id: userId }).orderBy('id');
  if (type) q.where({ type });
  return q;
}
