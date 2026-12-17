import AdmZip from 'adm-zip';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { processPendingTexts } from '../src/modules/documents/textExtraction';
import { addMonths } from '../src/lib/dates';
import { codeFor, counterAt, verifyCode, base32Encode } from '../src/lib/totp';
import { actor, app, createContractType, createParty, db, draftContract, getContract, inDays, login, PASSWORD, setupBase, today, unique } from './helpers';
import { makeDocx, makePdf } from './fixtures';

beforeAll(setupBase);
afterAll(() => db.destroy());

const csvOf = (rows: string[][]) => rows.map((r) => r.map((v) => (/[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v)).join(',')).join('\n');

/** Parses a CSV response body that supertest returned as text. */
const csvText = (res: request.Response) => (res.text ?? '').replace(/^\uFEFF/, '');

describe('soft delete, legal hold and retention', () => {
  it('soft-deletes a draft with a reason, hides it everywhere, and lets an admin restore it', async () => {
    const legal = await actor('legal');
    const admin = await actor('admin');
    const viewer = await actor('viewer');
    const c = await draftContract(legal, legal);

    expect((await request(app).delete(`/api/contracts/${c.id}`).set(viewer.auth).send({ reason: 'x' })).status).toBe(403);
    expect((await request(app).delete(`/api/contracts/${c.id}`).set(legal.auth).send({})).status).toBe(400);
    await request(app).delete(`/api/contracts/${c.id}`).set(legal.auth).send({ reason: 'Duplicate entry' }).expect(204);

    expect((await request(app).get(`/api/contracts/${c.id}`).set(legal.auth)).status).toBe(404);
    expect((await request(app).get(`/api/contracts?q=${encodeURIComponent(c.title)}`).set(admin.auth)).body.total).toBe(0);

    const trash = await request(app).get('/api/trash').set(admin.auth);
    const row = trash.body.items.find((t: { id: number }) => t.id === c.id);
    expect(row.deleteReason).toBe('Duplicate entry');
    expect((await request(app).get('/api/trash').set(legal.auth)).status).toBe(403);

    const restored = await request(app).post(`/api/trash/${c.id}/restore`).set(admin.auth);
    expect(restored.status).toBe(200);
    expect((await request(app).get(`/api/contracts/${c.id}`).set(legal.auth)).status).toBe(200);
    const actions = (await db('audit_log').where({ entity_type: 'contract', entity_id: String(c.id) }).pluck('action')) as string[];
    expect(actions).toEqual(expect.arrayContaining(['contract.delete', 'contract.restore']));
  });

  it('refuses to delete contracts that are in force, under review or on legal hold', async () => {
    const legal = await actor('legal');
    const requester = await actor('requester');
    const del = (id: number) => request(app).delete(`/api/contracts/${id}`).set(legal.auth).send({ reason: 'cleanup' });

    const live = await draftContract(legal, legal);
    await db('contracts').where({ id: live.id }).update({ status: 'active' });
    expect((await del(live.id)).body.error.message).toContain('Terminate');

    const reviewing = await draftContract(requester, legal);
    await request(app).post(`/api/contracts/${reviewing.id}/submit`).set(requester.auth).expect(200);
    expect((await del(reviewing.id)).status).toBe(409);

    const held = await draftContract(legal, legal);
    expect((await request(app).put(`/api/contracts/${held.id}/legal-hold`).set(legal.auth).send({ onHold: true })).status).toBe(409); // reason required
    await request(app).put(`/api/contracts/${held.id}/legal-hold`).set(legal.auth).send({ onHold: true, reason: 'Litigation 2027-14' }).expect(200);
    const blocked = await del(held.id);
    expect(blocked.status).toBe(409);
    expect(blocked.body.error.message).toContain('Litigation 2027-14');
    expect((await getContract(legal, held.id)).permissions.deleteBlockedReason).toContain('legal hold');

    await request(app).put(`/api/contracts/${held.id}/legal-hold`).set(legal.auth).send({ onHold: false }).expect(200);
    expect((await del(held.id)).status).toBe(204);
  });

  it('keeps finished contracts for the retention period of their type', async () => {
    const admin = await actor('admin');
    const legal = await actor('legal');
    const type = await createContractType(admin);
    await request(app).patch(`/api/config/contract-types/${type.id}`).set(admin.auth).send({ retentionYears: 7 }).expect(200);

    const recent = await draftContract(legal, legal, { contractTypeId: type.id, startDate: inDays(-400), endDate: inDays(-30) });
    await db('contracts').where({ id: recent.id }).update({ status: 'expired', status_changed_at: new Date() });
    const res = await request(app).delete(`/api/contracts/${recent.id}`).set(legal.auth).send({ reason: 'old' });
    expect(res.status).toBe(409);
    expect(res.body.error.message).toContain(addMonths(inDays(-30), 84));
    expect((await getContract(legal, recent.id)).retainUntil).toBe(addMonths(inDays(-30), 84));

    const ancient = await draftContract(legal, legal, { contractTypeId: type.id, startDate: '2010-01-01', endDate: '2015-01-01' });
    await db('contracts').where({ id: ancient.id }).update({ status: 'expired', status_changed_at: new Date('2015-01-02') });
    expect((await request(app).delete(`/api/contracts/${ancient.id}`).set(legal.auth).send({ reason: 'past retention' })).status).toBe(204);

    // Drafts were never executed, so retention does not apply.
    const draft = await draftContract(legal, legal, { contractTypeId: type.id });
    expect((await request(app).delete(`/api/contracts/${draft.id}`).set(legal.auth).send({ reason: 'abandoned' })).status).toBe(204);
  });
});

describe('bulk import', () => {
  const header = ['title*', 'contract_type*', 'counterparty*', 'reference_number', 'status', 'start_date', 'end_date', 'executed_date', 'value', 'currency', 'auto_renew', 'renewal_term_months', 'notice_period_days', 'business_owner_email', 'tags', 'restricted', 'file_name'];

  const post = (a: { auth: Record<string, string> }, path: string, csv: string, zip?: Buffer, fields: Record<string, string> = {}) => {
    const req = request(app).post(`/api/imports${path}`).set(a.auth);
    for (const [k, v] of Object.entries(fields)) req.field(k, v);
    req.attach('csv', Buffer.from(csv), 'contracts.csv');
    if (zip) req.attach('zip', zip, 'docs.zip');
    return req;
  };

  it('previews, imports valid rows, reports the bad ones, and attaches files from the ZIP', async () => {
    const legal = await actor('legal');
    const owner = await actor('requester');
    const existing = await createParty(legal.auth, unique('Existing Party'));
    const marker = unique('IMP').replace(/-/g, '');
    const newParty = `${marker} Newco Ltd`;

    const zip = new AdmZip();
    zip.addFile('folder/msa.pdf', makePdf(`${marker} limitation of liability`));
    zip.addFile('nda.docx', makeDocx('Mutual confidentiality'));
    zip.addFile('evil.pdf', Buffer.from('MZ not really a pdf'));
    const zipBuf = zip.toBuffer();

    const csv = csvOf([
      header,
      [`${marker} MSA`, 'MSA', existing.name, `${marker}-1`, 'active', inDays(-100), inDays(200), inDays(-101), '1,250.50', 'eur', 'yes', '12', '60', owner.email, 'vendor;it', 'no', 'MSA.pdf'],
      [`${marker} NDA`, 'nda', newParty, '', '', '', '', '', '', '', '', '', '', '', '', 'yes', 'nda.docx'],
      [`${marker} second with same new party`, 'NDA', `${marker} NEWCO`, '', 'draft', '', '', '', '', '', '', '', '', '', '', '', ''],
      [`${marker} bad`, 'Spaceship', existing.name, `${marker}-1`, 'pending', '2027-02-30', '', '', 'lots', '', 'maybe', '', '', 'nobody@nowhere.test', '', '', 'missing.pdf'],
      [`${marker} bad file`, 'NDA', existing.name, '', '', '', '', '', '', '', '', '', '', '', '', '', 'evil.pdf'],
      [`${marker} renews without term`, 'NDA', existing.name, '', '', '', '', '', '', '', 'yes', '', '', '', '', '', ''],
    ]);

    const preview = await post(legal, '/preview', csv, zipBuf);
    expect(preview.status).toBe(200);
    expect(preview.body.totalRows).toBe(6);
    expect(preview.body.validRows).toBe(4); // the "evil.pdf" row only fails at import time, when the file is checked
    const bad = preview.body.rows.find((r: { row: number }) => r.row === 5);
    expect(bad.errors.join(' | ')).toMatch(/Unknown contract type "Spaceship"/);
    expect(bad.errors.join(' | ')).toMatch(/already appears|appears more than once/);
    expect(bad.errors.join(' | ')).toMatch(/status must be one of/);
    expect(bad.errors.join(' | ')).toMatch(/start_date/);
    expect(bad.errors.join(' | ')).toMatch(/value must be a number/);
    expect(bad.errors.join(' | ')).toMatch(/auto_renew must be yes or no/);
    expect(bad.errors.join(' | ')).toMatch(/nobody@nowhere.test/);
    expect(bad.errors.join(' | ')).toMatch(/missing.pdf/);
    expect(preview.body.rows.find((r: { row: number }) => r.row === 7).errors.join()).toMatch(/renewal_term_months/);
    expect(preview.body.newCounterparties).toEqual([newParty]);
    expect(await db('contracts').where('title', 'like', `${marker}%`)).toHaveLength(0); // preview writes nothing

    const run = await post(legal, '', csv, zipBuf);
    expect(run.status).toBe(201);
    expect(run.body).toMatchObject({ totalRows: 6, importedRows: 3, failedRows: 3, filesAttached: 2 });
    const failedFile = run.body.rows.find((r: { row: number }) => r.row === 6);
    expect(failedFile.status).toBe('failed');
    expect(failedFile.errors.join()).toMatch(/does not match its extension/);

    // Row 2: active contract with owner, tags, renewal, executed copy.
    const msaId = run.body.rows.find((r: { row: number }) => r.row === 2).contractId;
    const msa = await getContract(legal, msaId);
    expect(msa).toMatchObject({ status: 'active', currency: 'EUR', value: 1250.5, businessOwnerId: owner.id, autoRenew: true, renewalTermMonths: 12, noticeDeadline: inDays(140) });
    expect(msa.tags).toEqual(['it', 'vendor']);
    expect(msa.documents[0].versions[0]).toMatchObject({ originalName: 'msa.pdf', isExecuted: true });

    // Rows 3 and 4 share one newly created counterparty; row 3 is restricted and the importer keeps access.
    const ndaId = run.body.rows.find((r: { row: number }) => r.row === 3).contractId;
    const secondId = run.body.rows.find((r: { row: number }) => r.row === 4).contractId;
    const [nda, second] = [await getContract(legal, ndaId), await getContract(legal, secondId)];
    expect(nda.partyId).toBe(second.partyId);
    expect(nda.isRestricted).toBe(true);
    expect(nda.documents[0].versions[0].isExecuted).toBe(false); // draft: not an executed copy
    expect((await request(app).get(`/api/contracts/${ndaId}`).set((await actor('legal')).auth)).status).toBe(404);

    // Error report download.
    const report = await request(app).get(`/api/imports/${run.body.id}/report.csv`).set(legal.auth);
    expect(report.status).toBe(200);
    expect(csvText(report)).toContain('Unknown contract type');
    expect((await request(app).get('/api/imports').set(legal.auth)).body.items[0].id).toBe(run.body.id);

    // Attached documents become searchable.
    await processPendingTexts(100);
    const found = await request(app).get('/api/contracts').query({ q: `${marker} liability` }).set(legal.auth);
    expect(found.body.items.map((i: { id: number }) => i.id)).toContain(msaId);
  });

  it('can refuse unknown counterparties, rejects bad files and is limited to legal and admin', async () => {
    const legal = await actor('legal');
    const requester = await actor('requester');
    const csv = csvOf([header, [unique('X'), 'NDA', unique('Nobody Corp'), '', '', '', '', '', '', '', '', '', '', '', '', '', '']]);
    const strict = await post(legal, '/preview', csv, undefined, { createMissingParties: 'false' });
    expect(strict.body.rows[0].errors.join()).toMatch(/does not exist/);

    expect((await post(requester, '/preview', csv)).status).toBe(403);
    expect((await post(legal, '/preview', 'name,foo\nbar,baz')).status).toBe(400); // required columns missing
    expect((await post(legal, '/preview', header.join(','))).status).toBe(400); // no rows
    expect((await post(legal, '/preview', csv, Buffer.from('not a zip'))).status).toBe(400);
    const template = await request(app).get('/api/imports/template.csv').set(legal.auth);
    expect(csvText(template).split('\n')[0]).toContain('title*,contract_type*,counterparty*');
  });

  it('imports 500 rows with an error report for the invalid ones (BRD acceptance criterion 4)', async () => {
    const legal = await actor('legal');
    const party = await createParty(legal.auth);
    const marker = unique('Bulk').replace(/-/g, '');
    const rows = [header];
    for (let i = 1; i <= 500; i++) {
      const broken = i % 50 === 0;
      rows.push([`${marker} ${i}`, broken ? 'NoSuchType' : 'NDA', party.name, '', 'active', '2027-01-01', '2027-12-31', '2026-12-20', String(i * 100), 'USD', '', '', '30', '', '', '', '']);
    }
    const started = Date.now();
    const res = await post(legal, '', csvOf(rows));
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ totalRows: 500, importedRows: 490, failedRows: 10 });
    expect(Date.now() - started).toBeLessThan(60_000);
    const report = csvText(await request(app).get(`/api/imports/${res.body.id}/report.csv`).set(legal.auth));
    expect(report.split('\n').filter((l) => l.includes('Unknown contract type'))).toHaveLength(10);
  }, 120_000);
});

describe('exports and reports', () => {
  it('exports only visible contracts, neutralises spreadsheet formulas and records the export', async () => {
    const legal = await actor('legal');
    const other = await actor('legal');
    const marker = unique('Exp').replace(/-/g, '');
    const party = await createParty(legal.auth, `${marker} Party`);
    await draftContract(legal, legal, { partyId: party.id, title: `=HYPERLINK("http://evil") ${marker}` });
    const secret = await draftContract(legal, legal, { partyId: party.id, title: `${marker} secret` });
    await request(app).put(`/api/contracts/${secret.id}/restriction`).set(legal.auth).send({ isRestricted: true }).expect(200);

    const mine = csvText(await request(app).get('/api/exports/contracts.csv').query({ q: marker }).set(legal.auth));
    expect(mine).toContain(`'=HYPERLINK`);
    expect(mine).not.toMatch(/(^|,)"?=HYPERLINK/m);
    expect(mine).toContain(`${marker} secret`);

    const theirs = csvText(await request(app).get('/api/exports/contracts.csv').query({ q: marker }).set(other.auth));
    expect(theirs).not.toContain(`${marker} secret`);
    expect(await db('audit_log').where({ action: 'contract.export', user_id: other.id })).toHaveLength(1);
  });

  it('exports the audit log for admins and auditors only, without restricted entries for auditors', async () => {
    const legal = await actor('legal');
    const auditor = await actor('auditor');
    const admin = await actor('admin');
    const c = await draftContract(legal, legal);
    await request(app).put(`/api/contracts/${c.id}/restriction`).set(legal.auth).send({ isRestricted: true }).expect(200);

    expect((await request(app).get('/api/exports/audit.csv').set(legal.auth)).status).toBe(403);
    const forAuditor = csvText(await request(app).get('/api/exports/audit.csv').query({ entityType: 'contract', entityId: String(c.id) }).set(auditor.auth));
    expect(forAuditor.trim().split('\n')).toHaveLength(1); // header only
    const forAdmin = csvText(await request(app).get('/api/exports/audit.csv').query({ entityType: 'contract', entityId: String(c.id) }).set(admin.auth));
    expect(forAdmin).toContain('contract.restrict');
  });

  it('totals contract value per group and per currency', async () => {
    const legal = await actor('legal');
    const admin = await actor('admin');
    const type = await createContractType(admin);
    const p1 = await createParty(legal.auth, unique('Alpha'));
    const p2 = await createParty(legal.auth, unique('Beta'));
    const mk = async (partyId: number, value: number | null, currency = 'USD', status = 'active') => {
      const c = await draftContract(legal, legal, { partyId, contractTypeId: type.id, value, currency, startDate: '2027-03-15' });
      await db('contracts').where({ id: c.id }).update({ status });
    };
    await mk(p1.id, 1000);
    await mk(p1.id, 2500.25);
    await mk(p1.id, 300, 'EUR');
    await mk(p2.id, null);
    await mk(p2.id, 999, 'USD', 'draft'); // not in force: excluded by default

    const res = await request(app).get('/api/reports/value-summary').query({ groupBy: 'party', typeId: type.id }).set(legal.auth);
    expect(res.status).toBe(200);
    const usd1 = res.body.items.find((i: { label: string; currency: string }) => i.label === p1.name && i.currency === 'USD');
    expect(usd1).toMatchObject({ contracts: 2, totalValue: 3500.25 });
    expect(res.body.items.find((i: { label: string; currency: string }) => i.label === p1.name && i.currency === 'EUR').totalValue).toBe(300);
    expect(res.body.items.find((i: { label: string }) => i.label === p2.name)).toMatchObject({ contracts: 1, withoutValue: 1, totalValue: 0 });
    expect(res.body.totals.USD.totalValue).toBe(3500.25);

    const byMonth = await request(app).get('/api/reports/value-summary').query({ groupBy: 'month', typeId: type.id, statuses: 'active,draft' }).set(legal.auth);
    expect(byMonth.body.items.find((i: { label: string; currency: string }) => i.label === '2027-03' && i.currency === 'USD').contracts).toBe(4);
    const csv = await request(app).get('/api/reports/value-summary').query({ groupBy: 'type', format: 'csv' }).set(legal.auth);
    expect(csv.headers['content-type']).toContain('text/csv');
    expect((await request(app).get('/api/reports/value-summary').query({ groupBy: 'password' }).set(legal.auth)).status).toBe(400);
  });
});

describe('document text search', () => {
  it('finds contracts by words inside their PDF and DOCX documents', async () => {
    const legal = await actor('legal');
    const viewer = await actor('viewer');
    const word = `zq${Date.now().toString(36)}`;
    const a = await draftContract(legal, legal);
    const b = await draftContract(legal, legal);
    await request(app).post(`/api/contracts/${a.id}/documents`).set(legal.auth).attach('file', makePdf(`Clause 9 ${word} indemnity`), 'a.pdf').expect(201);
    await request(app).post(`/api/contracts/${b.id}/documents`).set(legal.auth).attach('file', makeDocx(`Schedule ${word}`), 'b.docx').expect(201);
    await request(app).post(`/api/contracts/${b.id}/documents`).set(legal.auth).attach('file', makePdf(''), 'scan.pdf').expect(201);
    await processPendingTexts(100);

    const res = await request(app).get('/api/contracts').query({ q: word }).set(viewer.auth);
    expect(res.body.items.map((i: { id: number }) => i.id).sort()).toEqual([a.id, b.id].sort());
    expect(res.body.items.every((i: { matchedInDocument: boolean }) => i.matchedInDocument)).toBe(true);
    expect((await request(app).get('/api/contracts').query({ q: word, inDocuments: 'false' }).set(viewer.auth)).body.total).toBe(0);

    const statuses = (await getContract(legal, b.id)).documents.flatMap((d: { versions: { textStatus: string }[] }) => d.versions.map((v) => v.textStatus)).sort();
    expect(statuses).toEqual(['done', 'no_text']);

    // Restricted contracts stay hidden even when their documents match.
    await request(app).put(`/api/contracts/${a.id}/restriction`).set(legal.auth).send({ isRestricted: true }).expect(200);
    expect((await request(app).get('/api/contracts').query({ q: word }).set(viewer.auth)).body.items.map((i: { id: number }) => i.id)).toEqual([b.id]);
  });
});

describe('two-step sign-in (MFA)', () => {
  it('matches the RFC 6238 test vector and refuses replayed codes', () => {
    const secret = base32Encode(Buffer.from('12345678901234567890'));
    expect(codeFor(secret, counterAt(59_000))).toBe('287082');
    expect(codeFor(secret, counterAt(1_111_111_109_000))).toBe('081804');
    const now = 1_111_111_109_000;
    const used = verifyCode(secret, '081804', null, now);
    expect(used).toBe(counterAt(now));
    expect(verifyCode(secret, '081804', used, now)).toBeNull();
    expect(verifyCode(secret, '000000', null, now)).toBeNull();
  });

  async function enableMfa(a: Awaited<ReturnType<typeof actor>>) {
    const setup = await request(app).post('/api/auth/mfa/setup').set(a.auth);
    expect(setup.status).toBe(200);
    expect(setup.body.qrDataUrl).toMatch(/^data:image\/png;base64,/);
    const secret = setup.body.secret.replace(/\s/g, '');
    expect((await request(app).post('/api/auth/mfa/enable').set(a.auth).send({ code: '123456' })).status).toBe(400);
    const enabled = await request(app).post('/api/auth/mfa/enable').set(a.auth).send({ code: codeFor(secret, counterAt(Date.now())) });
    expect(enabled.status).toBe(200);
    expect(enabled.body.recoveryCodes).toHaveLength(10);
    return { secret, recovery: enabled.body.recoveryCodes as string[] };
  }

  it('requires the second factor after the password, once per code, with recovery codes as a fallback', async () => {
    const a = await actor('legal');
    const { secret, recovery } = await enableMfa(a);

    const step1 = await login(a.email);
    expect(step1.body).toMatchObject({ mfaRequired: true });
    expect(step1.body.accessToken).toBeUndefined();
    expect(step1.headers['set-cookie']).toBeUndefined();
    // The half-way token is not an access token.
    expect((await request(app).get('/api/auth/me').set('Authorization', `Bearer ${step1.body.mfaToken}`)).status).toBe(401);

    // The code used to enable MFA cannot be used again; wait for a fresh step by using the next counter.
    const next = codeFor(secret, counterAt(Date.now()) + 1);
    const ok = await request(app).post('/api/auth/mfa/verify').send({ mfaToken: step1.body.mfaToken, code: next });
    expect(ok.status).toBe(200);
    expect(ok.body.accessToken).toBeTruthy();
    const replay = await request(app).post('/api/auth/mfa/verify').send({ mfaToken: (await login(a.email)).body.mfaToken, code: next });
    expect(replay.status).toBe(401);

    const viaRecovery = await request(app).post('/api/auth/mfa/verify').send({ mfaToken: (await login(a.email)).body.mfaToken, code: recovery[0].toUpperCase() });
    expect(viaRecovery.status).toBe(200);
    const reused = await request(app).post('/api/auth/mfa/verify').send({ mfaToken: (await login(a.email)).body.mfaToken, code: recovery[0] });
    expect(reused.status).toBe(401);
    expect((await request(app).get('/api/auth/mfa').set({ Authorization: `Bearer ${viaRecovery.body.accessToken}` })).body.recoveryCodesLeft).toBe(9);
  });

  it('locks the account after repeated wrong codes, and admins can reset MFA', async () => {
    const a = await actor('requester');
    const admin = await actor('admin');
    await enableMfa(a);
    for (let i = 0; i < 5; i++) {
      const t = (await login(a.email)).body.mfaToken;
      await request(app).post('/api/auth/mfa/verify').send({ mfaToken: t, code: '000000' });
    }
    expect((await login(a.email)).status).toBe(423);

    await db('users').where({ id: a.id }).update({ locked_until: null });
    const reset = await request(app).post(`/api/users/${a.id}/mfa/reset`).set(admin.auth);
    expect(reset.status).toBe(200);
    expect(reset.body.mfaEnabledAt).toBeNull();
    const plain = await login(a.email);
    expect(plain.body.accessToken).toBeTruthy();
  });

  it('turns off with the password and stores the secret encrypted', async () => {
    const a = await actor('viewer');
    const { secret } = await enableMfa(a);
    const row = await db('users').where({ id: a.id }).first('mfa_secret_enc');
    expect(row.mfaSecretEnc).toMatch(/^v1\./);
    expect(row.mfaSecretEnc).not.toContain(secret);

    // enableMfa revoked the session's refresh tokens but the access token still works until it expires.
    expect((await request(app).post('/api/auth/mfa/disable').set(a.auth).send({ password: 'wrong' })).status).toBe(400);
    await request(app).post('/api/auth/mfa/disable').set(a.auth).send({ password: PASSWORD }).expect(204);
    expect((await login(a.email)).body.accessToken).toBeTruthy();
  });
});

describe('security checks', () => {
  it('rejects refresh and logout requests from other origins', async () => {
    const a = await actor('viewer');
    const res = await login(a.email);
    const cookie = (res.headers['set-cookie'] as unknown as string[])[0].split(';')[0];
    expect((await request(app).post('/api/auth/refresh').set('Cookie', cookie).set('Origin', 'https://evil.example')).status).toBe(403);
    expect((await request(app).post('/api/auth/refresh').set('Cookie', cookie).set('Origin', 'http://localhost:5173')).status).toBe(200);
  });

  it('sends hardened security headers', async () => {
    const res = await request(app).get('/api/health');
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['x-frame-options']).toBe('SAMEORIGIN');
    expect(res.headers['strict-transport-security']).toBeTruthy();
    expect(res.headers['x-powered-by']).toBeUndefined();
    expect(res.headers['ratelimit-policy'] ?? res.headers['ratelimit']).toBeTruthy();
  });

  it('keeps today() helper in sync for date-based tests', () => {
    expect(today()).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });
});
