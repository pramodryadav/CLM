/**
 * Fills an empty database with realistic demo data, using the app's own API routes in-process, so the
 * status history, approvals, audit log, notifications and emails are exactly what real use produces.
 *
 *   npm run demo:seed              fails if the database already has contracts
 *   npm run demo:seed -- --if-empty does nothing (and succeeds) if it already has contracts
 *
 * Refuses to run in production unless DEMO_MODE is on (the Vercel demo loads it during deployment).
 * Demo accounts (@clm.local) get the shared password DEMO_PASSWORD (default Demo@2026pass); the admin
 * account is not changed.
 */
import request from 'supertest';
import { createApp } from '../src/app';
import { env } from '../src/config/env';
import { db } from '../src/db/knex';
import { runLifecycleTransitions } from '../src/jobs/lifecycleJob';
import { runDeadlineReminders } from '../src/jobs/reminderJob';
import { signAccessToken } from '../src/middleware/auth';
import { writeAudit } from '../src/modules/audit/audit.service';
import { hashPassword } from '../src/modules/auth/auth.service';
import { processPendingTexts } from '../src/modules/documents/textExtraction';
import { processOutbox } from '../src/modules/notifications/mailer';
import { makeDocx, makePdf } from '../tests/fixtures';

const DEMO_PASSWORD = process.env.DEMO_PASSWORD || 'Demo@2026pass';
const IF_EMPTY = process.argv.includes('--if-empty');

const PEOPLE = [
  { email: 'legal@clm.local', name: 'Priya Sharma', role: 'legal', title: 'Legal Counsel' },
  { email: 'approver@clm.local', name: 'Daniel Kim', role: 'approver', title: 'Finance Director' },
  { email: 'requester@clm.local', name: 'Rahul Verma', role: 'requester', title: 'Procurement Manager' },
  { email: 'sales@clm.local', name: 'Emma Clarke', role: 'requester', title: 'Sales Manager' },
  { email: 'viewer@clm.local', name: 'Sara Lopez', role: 'viewer', title: 'Account Executive' },
  { email: 'auditor@clm.local', name: 'Omar Haddad', role: 'auditor', title: 'Internal Auditor' },
] as const;

type Key = 'admin' | 'legal' | 'finance' | 'rahul' | 'emma' | 'sara' | 'omar';

async function main() {
  if (env.NODE_ENV === 'production' && !env.DEMO_MODE) throw new Error('Demo data is not allowed in production.');
  if (DEMO_PASSWORD.length < 10) throw new Error('DEMO_PASSWORD must be at least 10 characters.');

  const [{ n }] = await db('contracts').count({ n: '*' });
  if (Number(n) > 0 && IF_EMPTY) {
    console.log(`Demo data skipped: the database already has ${n} contract(s).`);
    await db.destroy();
    return;
  }
  if (Number(n) > 0) {
    throw new Error(`The database already has ${n} contract(s). Demo data only goes into an empty database. Restore a backup first (scripts/restore.sh).`);
  }

  // ---------- people ----------
  const admin = await db('users').where({ role: 'admin', is_active: true }).orderBy('id').first('id', 'name');
  if (!admin) throw new Error('No active administrator. Run npm run seed first.');
  const ids: Record<Key, number> = { admin: admin.id } as Record<Key, number>;
  const keyFor: Record<string, Key> = { 'legal@clm.local': 'legal', 'approver@clm.local': 'finance', 'requester@clm.local': 'rahul', 'sales@clm.local': 'emma', 'viewer@clm.local': 'sara', 'auditor@clm.local': 'omar' };
  const hash = await hashPassword(DEMO_PASSWORD);
  for (const p of PEOPLE) {
    const existing = await db('users').where({ email: p.email }).first('id');
    if (existing) {
      await db('users').where({ id: existing.id }).update({ name: p.name, role: p.role, is_active: true, password_hash: hash, failed_attempts: 0, locked_until: null });
      ids[keyFor[p.email]] = existing.id;
    } else {
      const [id] = await db('users').insert({ email: p.email, name: p.name, role: p.role, password_hash: hash });
      ids[keyFor[p.email]] = id;
    }
    await writeAudit(db, { userEmail: 'system', action: 'user.demo_setup', entityType: 'user', entityId: ids[keyFor[p.email]], details: { email: p.email, role: p.role } });
  }

  // ---------- API helper (acts as a given user, through the real routes) ----------
  const app = createApp();
  const tokens = Object.fromEntries(Object.entries(ids).map(([k, id]) => [k, signAccessToken(id)])) as Record<Key, string>;
  async function call<T = Record<string, unknown>>(as: Key, method: 'get' | 'post' | 'patch' | 'put', path: string, body?: object): Promise<T> {
    const res = await request(app)[method](`/api${path}`).set('Authorization', `Bearer ${tokens[as]}`).send(body ?? {});
    if (res.status >= 300) throw new Error(`${as} ${method.toUpperCase()} ${path} -> ${res.status}: ${JSON.stringify(res.body)}`);
    return res.body as T;
  }
  async function upload(as: Key, contractId: number, file: Buffer, fileName: string, fields: Record<string, string> = {}) {
    const req = request(app).post(`/api/contracts/${contractId}/documents`).set('Authorization', `Bearer ${tokens[as]}`);
    for (const [k, v] of Object.entries(fields)) req.field(k, v);
    const res = await req.attach('file', file, fileName);
    if (res.status >= 300) throw new Error(`upload ${fileName} -> ${res.status}: ${JSON.stringify(res.body)}`);
    return res.body as { documentId: number; versionId: number };
  }
  const day = (offset: number) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);

  // ---------- reference data ----------
  const ukEntity = await call('admin', 'post', '/config/legal-entities', { name: 'Northstar Holdings Ltd (UK)' });
  const usEntity = await call('admin', 'post', '/config/legal-entities', { name: 'Northstar Inc. (US)' });
  const types = Object.fromEntries((await call<{ items: { id: number; name: string }[] }>('admin', 'get', '/config/contract-types')).items.map((t) => [t.name, t.id]));

  const PARTIES: Array<[string, string, string, [string, string, string][]]> = [
    ['Globex Corporation', '1 Globex Plaza, Springfield, USA', 'US-87-1234567', [['Hank Scorpio', 'hank.scorpio@globex.example', 'Chief Executive'], ['Mindy Simmons', 'mindy@globex.example', 'Procurement Lead']]],
    ['Hooli Cloud Inc.', '1 Hooli Way, Palo Alto, USA', 'US-94-7654321', [['Gavin Belson', 'gavin@hooli.example', 'Account Director']]],
    ['Umbrella Health Services GmbH', 'Raccoonstrasse 5, Berlin, Germany', 'DE-HRB-445566', [['Dr. Alexia Ashford', 'a.ashford@umbrella.example', 'Data Protection Officer']]],
    ['Initech Software Ltd', '42 Office Park, Austin, USA', 'US-74-1122334', [['Bill Lumbergh', 'bill@initech.example', 'VP Sales']]],
    ['Stark Industries', '10880 Malibu Point, Malibu, USA', 'US-90-5550199', [['Pepper Potts', 'pepper@stark.example', 'Chief Operating Officer']]],
    ['Wayne Logistics', '1007 Mountain Drive, Gotham, USA', 'US-10-0071939', [['Lucius Fox', 'lucius@wayne.example', 'Operations Director']]],
    ['Northwind Traders', '12 Harbour Road, Seattle, USA', 'US-98-2468024', [['Andrew Fuller', 'andrew@northwind.example', 'Purchasing Manager']]],
    ['Acme Office Supplies', '77 Anvil Street, Phoenix, USA', 'US-85-1357913', [['Wile E. Coyote', 'wile@acme.example', 'Key Accounts']]],
    ['Contoso Media Agency', '5 Market Street, London, UK', 'GB-09876543', [['Megan Bowen', 'megan@contoso.example', 'Client Partner']]],
    ['Jordan Patel', 'Private individual', '', []],
  ];
  const party: Record<string, number> = {};
  for (const [name, address, reg, contacts] of PARTIES) {
    const p = await call<{ id: number }>('legal', 'post', '/parties', { name, address, registrationId: reg || null, confirmDuplicate: true });
    party[name] = p.id;
    for (const [cname, email, jobTitle] of contacts) await call('legal', 'post', `/parties/${p.id}/contacts`, { name: cname, email, jobTitle });
  }

  // ---------- contracts ----------
  type Flow = 'draft' | 'rejected' | 'review-legal' | 'review-finance' | 'approved' | 'signed' | 'active' | 'expired' | 'terminated';
  interface Spec {
    key: string;
    title: string;
    type: string;
    party: string;
    owner: Key;
    value: number | null;
    currency?: string;
    entity?: 'uk' | 'us';
    start: number;
    end: number;
    notice?: number;
    renew?: number; // months
    tags?: string[];
    description: string;
    flow: Flow;
    clauses: string; // text inside the uploaded document (searchable)
  }
  const SPECS: Spec[] = [
    { key: 'globexMsa', title: 'Globex Master Services Agreement', type: 'MSA', party: 'Globex Corporation', owner: 'rahul', value: 180000, entity: 'us', start: -330, end: 35, notice: 60, renew: 12, tags: ['it', 'services'], flow: 'active', description: 'Managed IT services for all US offices, including 24/7 service desk.', clauses: 'Master services. Service levels 99.9 percent. Limitation of liability twelve months of fees. Force majeure. Auto renewal twelve months.' },
    { key: 'hooliHosting', title: 'Hooli Cloud Hosting', type: 'Vendor', party: 'Hooli Cloud Inc.', owner: 'rahul', value: 42000, entity: 'us', start: -340, end: 50, notice: 30, renew: 12, tags: ['hosting', 'it'], flow: 'active', description: 'Production cloud hosting and backups for the customer portal.', clauses: 'Cloud hosting. Uptime credits. Data residency in the European Union. Termination for convenience on thirty days notice.' },
    { key: 'umbrella', title: 'Umbrella Clinical Data Processing Agreement', type: 'Vendor', party: 'Umbrella Health Services GmbH', owner: 'rahul', value: 640000, currency: 'EUR', entity: 'uk', start: -100, end: 265, notice: 90, tags: ['gdpr', 'data'], flow: 'active', description: 'Processing of clinical trial data. Contains special category personal data.', clauses: 'Data processing agreement. GDPR article 28. Standard contractual clauses. Indemnification for data breaches. Audit rights.' },
    { key: 'initechNda', title: 'Initech Mutual NDA', type: 'NDA', party: 'Initech Software Ltd', owner: 'emma', value: null, entity: 'us', start: -60, end: 305, tags: ['nda'], flow: 'active', description: 'Mutual confidentiality for the joint product evaluation.', clauses: 'Mutual non disclosure. Confidential information. Two year survival. Governing law Texas.' },
    { key: 'starkMsa', title: 'Stark Industries Supply MSA', type: 'MSA', party: 'Stark Industries', owner: 'rahul', value: 95000, entity: 'us', start: -200, end: 530, notice: 60, tags: ['supply'], flow: 'active', description: 'Framework for supply of precision components. Work is ordered through SOWs.', clauses: 'Supply framework. Purchase orders. Quality inspection. Limitation of liability. Force majeure.' },
    { key: 'starkSow', title: 'Stark SOW 1: Turbine Components', type: 'SOW', party: 'Stark Industries', owner: 'rahul', value: 38000, entity: 'us', start: -150, end: 60, notice: 30, tags: ['supply'], flow: 'active', description: 'First statement of work under the Stark supply MSA.', clauses: 'Statement of work. Turbine blades. Delivery schedule. Acceptance testing.' },
    { key: 'starkAmend', title: 'Stark MSA Amendment 1: Price Adjustment', type: 'MSA', party: 'Stark Industries', owner: 'rahul', value: null, entity: 'us', start: 30, end: 530, tags: ['supply', 'amendment'], flow: 'draft', description: 'Indexation of unit prices to the producer price index from next quarter.', clauses: 'Amendment. Price indexation. All other terms unchanged.' },
    { key: 'wayneFreight', title: 'Wayne Logistics Freight Services', type: 'Vendor', party: 'Wayne Logistics', owner: 'rahul', value: 78000, entity: 'us', start: 15, end: 380, notice: 60, tags: ['logistics'], flow: 'review-finance', description: 'Road freight between the Seattle and Phoenix warehouses.', clauses: 'Freight services. Insurance of goods in transit. Liability per kilogram. Force majeure.' },
    { key: 'northwind', title: 'Northwind Distribution Agreement', type: 'Customer', party: 'Northwind Traders', owner: 'emma', value: 320000, entity: 'us', start: 30, end: 760, notice: 90, tags: ['distribution'], flow: 'review-legal', description: 'Exclusive distribution rights for the Pacific Northwest region.', clauses: 'Distribution. Exclusivity in territory. Minimum purchase commitments. Termination for breach.' },
    { key: 'acme', title: 'Acme Office Supplies 2027', type: 'Vendor', party: 'Acme Office Supplies', owner: 'rahul', value: 8500, entity: 'us', start: 14, end: 379, notice: 30, tags: ['office'], flow: 'draft', description: 'Stationery and office consumables for all sites.', clauses: 'Supply of office consumables. Monthly invoicing. Delivery within five working days.' },
    { key: 'globexSupport', title: 'Globex Support Renewal 2025', type: 'Customer', party: 'Globex Corporation', owner: 'emma', value: 30000, entity: 'us', start: -400, end: -10, notice: 30, tags: ['support'], flow: 'expired', description: 'Annual software support for Globex. Not renewed.', clauses: 'Support services. Response times. Annual fee.' },
    { key: 'contoso', title: 'Contoso Marketing Retainer', type: 'Customer', party: 'Contoso Media Agency', owner: 'emma', value: 24000, currency: 'GBP', entity: 'uk', start: -300, end: 65, notice: 30, tags: ['marketing'], flow: 'terminated', description: 'Monthly marketing retainer. Terminated for repeated SLA failures.', clauses: 'Marketing retainer. Service levels. Termination for material breach.' },
    { key: 'hooliMarketing', title: 'Hooli Marketing Services', type: 'Customer', party: 'Hooli Cloud Inc.', owner: 'emma', value: 12000, entity: 'us', start: 10, end: 375, notice: 30, tags: ['marketing'], flow: 'signed', description: 'Co-marketing campaign for the spring product launch.', clauses: 'Marketing services. Brand guidelines. Campaign deliverables.' },
    { key: 'initechLicence', title: 'Initech Software Licence', type: 'Vendor', party: 'Initech Software Ltd', owner: 'rahul', value: 56000, entity: 'us', start: 20, end: 385, notice: 60, tags: ['software'], flow: 'rejected', description: 'Licences for the TPS reporting suite, 200 seats.', clauses: 'Software licence. Two hundred named users. Uncapped liability. Annual true up.' },
    { key: 'employment', title: 'Employment Agreement: Senior Engineer', type: 'Employment', party: 'Jordan Patel', owner: 'rahul', value: 95000, currency: 'GBP', entity: 'uk', start: -45, end: 1050, notice: 30, tags: ['hr'], flow: 'active', description: 'Permanent employment contract. Salary and personal data: restricted.', clauses: 'Employment. Salary. Probation period six months. Confidentiality and intellectual property assignment.' },
    { key: 'wayneLease', title: 'Wayne Logistics Warehouse Lease', type: 'Vendor', party: 'Wayne Logistics', owner: 'rahul', value: 22000, entity: 'us', start: 20, end: 750, notice: 90, tags: ['facilities'], flow: 'approved', description: 'Lease of 2,000 square metres of warehouse space in Phoenix.', clauses: 'Lease. Rent review. Repairing obligations. Break clause after twelve months.' },
  ];

  const created: Record<string, number> = {};
  const decideAll = async (id: number, stopBefore?: 'approver') => {
    for (let guard = 0; guard < 6; guard++) {
      const { items } = await call<{ items: Array<{ status: string; steps: Array<{ id: number; status: string; approverRole: string }> }> }>('admin', 'get', `/contracts/${id}/approvals`);
      const pending = items[0]?.steps.filter((s) => s.status === 'pending') ?? [];
      if (!pending.length) return;
      for (const s of pending) {
        if (stopBefore && s.approverRole === stopBefore) return;
        const by: Key = s.approverRole === 'legal' ? 'legal' : s.approverRole === 'approver' ? 'finance' : 'admin';
        const comment = by === 'legal' ? 'Legal review complete. Liability and termination clauses are acceptable.' : by === 'finance' ? 'Within budget. Approved.' : 'Approved at executive level.';
        await call(by, 'post', `/approvals/steps/${s.id}/decision`, { decision: 'approve', comment });
      }
    }
  };

  for (const s of SPECS) {
    const c = await call<{ id: number }>(s.owner, 'post', '/contracts', {
      title: s.title,
      contractTypeId: types[s.type],
      partyId: party[s.party],
      legalEntityId: s.entity === 'uk' ? ukEntity.id : usEntity.id,
      legalOwnerId: ids.legal,
      startDate: day(s.start),
      endDate: day(s.end),
      value: s.value,
      currency: s.currency ?? 'USD',
      description: s.description,
      tags: s.tags ?? [],
      autoRenew: Boolean(s.renew),
      renewalTermMonths: s.renew ?? null,
      noticePeriodDays: s.notice ?? null,
    });
    const id = c.id;
    created[s.key] = id;
    const draftText = `${s.title}. Draft for review. ${s.clauses}`;
    const draftDoc = await upload(s.owner, id, s.type === 'NDA' ? makeDocx(draftText) : makePdf(draftText), s.type === 'NDA' ? `${s.key}-draft.docx` : `${s.key}-draft.pdf`, { name: 'Draft agreement' });
    if (s.key === 'acme') await upload(s.owner, id, makePdf(`${draftText} Revised delivery terms.`), 'acme-draft-v2.pdf', { documentId: String(draftDoc.documentId) });
    if (s.flow === 'draft') continue;

    await call(s.owner, 'post', `/contracts/${id}/submit`);
    if (s.flow === 'review-legal') continue;
    if (s.flow === 'rejected') {
      const { items } = await call<{ items: Array<{ steps: Array<{ id: number; status: string }> }> }>('admin', 'get', `/contracts/${id}/approvals`);
      const step = items[0].steps.find((x) => x.status === 'pending')!;
      await call('legal', 'post', `/approvals/steps/${step.id}/decision`, { decision: 'reject', comment: 'Liability is uncapped. Please add a cap of 12 months of fees (clause 9.2) and resubmit.' });
      continue;
    }
    await decideAll(id, s.flow === 'review-finance' ? 'approver' : undefined);
    if (s.flow === 'review-finance' || s.flow === 'approved') continue;

    // Signature: executed copy and date, then sign (and activate).
    const signed = await upload('legal', id, makePdf(`${s.title}. Executed copy signed by both parties. ${s.clauses}`), `${s.key}-signed.pdf`, { name: 'Signed agreement' });
    await call('legal', 'put', `/document-versions/${signed.versionId}/executed`);
    await call('legal', 'patch', `/contracts/${id}`, { executedDate: day(Math.min(s.start, 0) - 3) });
    await call('legal', 'post', `/contracts/${id}/status`, { to: 'signed', comment: 'Countersigned copy received.' });
    if (s.flow === 'signed') continue;
    await call('legal', 'post', `/contracts/${id}/status`, { to: 'active' });
    if (s.flow === 'terminated') {
      await call('legal', 'post', `/contracts/${id}/status`, { to: 'terminated', comment: 'Agency missed the agreed service levels three months in a row. Notice of termination served.' });
    }
  }

  // ---------- relationships, confidentiality, people ----------
  await call('rahul', 'post', `/contracts/${created.starkSow}/links`, { targetContractId: created.starkMsa, type: 'child_of' });
  await call('rahul', 'post', `/contracts/${created.starkAmend}/links`, { targetContractId: created.starkMsa, type: 'amendment_of' });
  await call('emma', 'post', `/contracts/${created.globexSupport}/links`, { targetContractId: created.globexMsa, type: 'related' });

  await call('legal', 'put', `/contracts/${created.umbrella}/restriction`, { isRestricted: true });
  await call('legal', 'put', `/contracts/${created.umbrella}/access`, { userIds: [ids.finance] });
  await call('legal', 'put', `/contracts/${created.employment}/restriction`, { isRestricted: true });

  await call('legal', 'put', `/contracts/${created.contoso}/legal-hold`, { onHold: true, reason: 'Dispute over unpaid invoices, case LIT-2026-014. Keep all records.' });

  await call('rahul', 'put', `/contracts/${created.globexMsa}/watchers`, { userIds: [ids.sara] });
  await call('rahul', 'put', `/contracts/${created.hooliHosting}/watchers`, { userIds: [ids.finance] });

  await call('rahul', 'post', `/contracts/${created.wayneFreight}/comments`, { body: 'Daniel, the warehouse move depends on this. Could Finance review it this week?' });
  await call('legal', 'post', `/contracts/${created.wayneFreight}/comments`, { body: 'Legal is done. Insurance cover for goods in transit is adequate.' });
  await call('emma', 'post', `/contracts/${created.northwind}/comments`, { body: 'Northwind want to sign before the end of the quarter. Exclusivity is limited to the Pacific Northwest.' });
  await call('legal', 'post', `/contracts/${created.globexMsa}/comments`, { body: 'Reminder: the notice deadline has passed, so this renews for 12 months. Raise it with Globex at the next quarterly review.' });

  // ---------- date-driven jobs, search text, emails ----------
  const lifecycle = await runLifecycleTransitions();
  const reminders = await runDeadlineReminders();
  const texts = await processPendingTexts(500);
  const emails = await processOutbox(1000);

  // ---------- summary ----------
  const rows = await db('contracts as c').join('parties as p', 'p.id', 'c.party_id').orderBy('c.id').select('c.reference_number', 'c.title', 'c.status', 'c.is_restricted', 'c.legal_hold', 'p.name as party');
  console.log('\nContracts');
  for (const r of rows) console.log(`  ${r.referenceNumber}  ${r.status.padEnd(10)} ${r.title}${r.isRestricted ? '  [restricted]' : ''}${r.legalHold ? '  [legal hold]' : ''}`);
  const [{ notes }] = await db('notifications').count({ notes: '*' });
  console.log(`\n${PARTIES.length} counterparties, ${rows.length} contracts, ${Number(notes)} notifications`);
  console.log(`Jobs: expired ${lifecycle.expired}, reminders ${reminders.sent}, document texts ${texts.processed}, emails sent ${emails.sent} (failed ${emails.failed})`);
  console.log(`\nDemo accounts (password ${DEMO_PASSWORD}):`);
  for (const p of PEOPLE) console.log(`  ${p.email.padEnd(22)} ${p.name.padEnd(14)} ${p.title}`);
  await db.destroy();
}

main().catch(async (e) => {
  console.error(e.message ?? e);
  process.exit(1);
});
