import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { actor, app, createContract, createParty, db, firstContractTypeId, setupBase, unique } from './helpers';

beforeAll(setupBase);
afterAll(() => db.destroy());

describe('counterparties', () => {
  it('warns about similar names unless the user confirms', async () => {
    const legal = await actor('legal');
    const base = unique('Zenith Dynamics');
    await createParty(legal.auth, `${base} Inc.`);

    const dup = await request(app).post('/api/parties').set(legal.auth).send({ name: base.toUpperCase() });
    expect(dup.status).toBe(409);
    expect(dup.body.error.details.code).toBe('POSSIBLE_DUPLICATE');
    expect(dup.body.error.details.duplicates.length).toBeGreaterThan(0);

    const ok = await request(app).post('/api/parties').set(legal.auth).send({ name: base.toUpperCase(), confirmDuplicate: true });
    expect(ok.status).toBe(201);
  });

  it('is writable by legal and admin only; everyone can read', async () => {
    const viewer = await actor('viewer');
    const requester = await actor('requester');
    expect((await request(app).post('/api/parties').set(viewer.auth).send({ name: unique('P') })).status).toBe(403);
    expect((await request(app).post('/api/parties').set(requester.auth).send({ name: unique('P') })).status).toBe(403);
    expect((await request(app).get('/api/parties').set(viewer.auth)).status).toBe(200);
  });

  it('manages contacts and lists the counterparty contracts', async () => {
    const legal = await actor('legal');
    const party = await createParty(legal.auth);
    const contact = await request(app).post(`/api/parties/${party.id}/contacts`).set(legal.auth).send({ name: 'Jane Roe', email: 'jane@example.com' });
    expect(contact.status).toBe(201);
    const c = await createContract(legal.auth, { partyId: party.id });
    expect(c.status).toBe(201);

    const detail = await request(app).get(`/api/parties/${party.id}`).set(legal.auth);
    expect(detail.body.contacts).toHaveLength(1);
    expect(detail.body.contracts.map((x: { id: number }) => x.id)).toContain(c.body.id);

    const bad = await request(app).post(`/api/parties/${party.id}/contacts`).set(legal.auth).send({ name: 'X', email: 'not-an-email' });
    expect(bad.status).toBe(400);
  });
});

describe('contract CRUD and permissions', () => {
  it('creates a draft with a generated reference number, tags and audit entry', async () => {
    const legal = await actor('legal');
    const res = await createContract(legal.auth, { tags: ['Vendor', 'vendor', 'EMEA'], value: 12500.5, currency: 'eur', startDate: '2027-01-01', endDate: '2027-12-31' });
    expect(res.status).toBe(201);
    expect(res.body.status).toBe('draft');
    expect(res.body.referenceNumber).toMatch(/^CON-\d{4}-\d{5}$/);
    expect(res.body.tags).toEqual(['emea', 'vendor']);
    expect(res.body.currency).toBe('EUR');
    expect(res.body.value).toBe(12500.5);
    expect(res.body.businessOwnerId).toBe(legal.id);

    const audit = await db('audit_log').where({ action: 'contract.create', entity_id: String(res.body.id) }).first();
    expect(audit.userId).toBe(legal.id);
  });

  it('validates input', async () => {
    const legal = await actor('legal');
    const party = await createParty(legal.auth);
    const typeId = await firstContractTypeId();
    const post = (body: object) => request(app).post('/api/contracts').set(legal.auth).send(body);

    expect((await post({ contractTypeId: typeId, partyId: party.id })).status).toBe(400); // no title
    expect((await post({ title: 'x', contractTypeId: typeId, partyId: party.id, startDate: '2027-05-01', endDate: '2027-04-01' })).status).toBe(400);
    expect((await post({ title: 'x', contractTypeId: typeId, partyId: party.id, startDate: '2027-02-31' })).status).toBe(400);
    expect((await post({ title: 'x', contractTypeId: typeId, partyId: 999999 })).status).toBe(400);
    expect((await post({ title: 'x', contractTypeId: typeId, partyId: party.id, status: 'active' })).status).toBe(400); // status not settable in phase 1
    expect((await post({ title: 'x', contractTypeId: typeId, partyId: party.id, referenceNumber: 'DUP-1' })).status).toBe(201);
    expect((await post({ title: 'y', contractTypeId: typeId, partyId: party.id, referenceNumber: 'DUP-1' })).status).toBe(409);
  });

  it('enforces role permissions on create', async () => {
    const viewer = await actor('viewer');
    const approver = await actor('approver');
    const auditor = await actor('auditor');
    const legal = await actor('legal');
    const party = await createParty(legal.auth);
    for (const a of [viewer, approver, auditor]) {
      const res = await createContract(a.auth, { partyId: party.id });
      expect(res.status).toBe(403);
    }
    expect((await request(app).get('/api/contracts').set(viewer.auth)).status).toBe(200);
  });

  it('lets a requester edit only contracts they own or created, and never change owners', async () => {
    const legal = await actor('legal');
    const r1 = await actor('requester');
    const r2 = await actor('requester');
    const party = await createParty(legal.auth);

    const mine = await createContract(r1.auth, { partyId: party.id });
    expect(mine.status).toBe(201);
    const theirs = await createContract(legal.auth, { partyId: party.id });

    expect((await request(app).patch(`/api/contracts/${mine.body.id}`).set(r1.auth).send({ title: 'Renamed' })).status).toBe(200);
    expect((await request(app).patch(`/api/contracts/${mine.body.id}`).set(r2.auth).send({ title: 'Hijack' })).status).toBe(403);
    expect((await request(app).patch(`/api/contracts/${theirs.body.id}`).set(r1.auth).send({ title: 'Hijack' })).status).toBe(403);
    expect((await request(app).patch(`/api/contracts/${mine.body.id}`).set(r1.auth).send({ businessOwnerId: r2.id })).status).toBe(403);

    const detail = await request(app).get(`/api/contracts/${mine.body.id}`).set(r1.auth);
    expect(detail.body.permissions.canEdit).toBe(true);
    const other = await request(app).get(`/api/contracts/${mine.body.id}`).set(r2.auth);
    expect(other.body.permissions.canEdit).toBe(false);
  });

  it('records before/after values when a contract changes and skips no-op saves', async () => {
    const legal = await actor('legal');
    const c = await createContract(legal.auth, { title: 'Original title' });
    const id = c.body.id;

    await request(app).patch(`/api/contracts/${id}`).set(legal.auth).send({ title: 'New title', tags: ['alpha'] }).expect(200);
    await request(app).patch(`/api/contracts/${id}`).set(legal.auth).send({ title: 'New title' }).expect(200);

    const rows = await db('audit_log').where({ action: 'contract.update', entity_id: String(id) });
    expect(rows).toHaveLength(1);
    expect(rows[0].details.changes.title).toEqual({ from: 'Original title', to: 'New title' });
    expect(rows[0].details.changes.tags.to).toEqual(['alpha']);
  });

  it('validates date order against the stored values on partial updates', async () => {
    const legal = await actor('legal');
    const c = await createContract(legal.auth, { startDate: '2027-01-01', endDate: '2027-06-30' });
    const res = await request(app).patch(`/api/contracts/${c.body.id}`).set(legal.auth).send({ endDate: '2026-12-31' });
    expect(res.status).toBe(400);
  });

  it('transfers ownership one contract at a time and in bulk', async () => {
    const legal = await actor('legal');
    const from = await actor('requester');
    const to = await actor('requester');
    const party = await createParty(legal.auth);
    const a = await createContract(from.auth, { partyId: party.id });
    const b = await createContract(from.auth, { partyId: party.id });

    expect((await request(app).post(`/api/contracts/${a.body.id}/transfer`).set(from.auth).send({ businessOwnerId: to.id })).status).toBe(403);
    const one = await request(app).post(`/api/contracts/${a.body.id}/transfer`).set(legal.auth).send({ businessOwnerId: to.id, legalOwnerId: legal.id });
    expect(one.status).toBe(200);
    expect(one.body.businessOwnerId).toBe(to.id);
    expect(one.body.legalOwnerId).toBe(legal.id);

    const bulk = await request(app).post('/api/contracts/transfer-all').set(legal.auth).send({ fromUserId: from.id, toUserId: to.id });
    expect(bulk.status).toBe(200);
    expect(bulk.body.businessOwnerCount).toBe(1);
    const moved = await request(app).get(`/api/contracts/${b.body.id}`).set(legal.auth);
    expect(moved.body.businessOwnerId).toBe(to.id);
  });
});

describe('search and filters', () => {
  it('filters by text, status, type, party, owner, tag, dates, value and paginates', async () => {
    const legal = await actor('legal');
    const marker = unique('Zq').replace(/-/g, '');
    const party = await createParty(legal.auth, `${marker} Holdings`);
    const types = await db('contract_types').whereIn('name', ['NDA', 'MSA']).select('id', 'name');
    const nda = types.find((t) => t.name === 'NDA')!.id;
    const msa = types.find((t) => t.name === 'MSA')!.id;

    await createContract(legal.auth, { partyId: party.id, title: `${marker} alpha agreement`, contractTypeId: nda, value: 100, startDate: '2027-01-01', endDate: '2027-03-01', tags: ['gold'] });
    await createContract(legal.auth, { partyId: party.id, title: `${marker} beta agreement`, contractTypeId: msa, value: 5000, startDate: '2027-06-01', endDate: '2028-06-01' });
    await createContract(legal.auth, { partyId: party.id, title: `${marker} gamma agreement`, contractTypeId: msa, value: 9000 });

    const get = (qs: string) => request(app).get(`/api/contracts?${qs}`).set(legal.auth);
    const titles = (r: { body: { items: { title: string }[] } }) => r.body.items.map((i) => i.title).sort();

    expect((await get(`q=${marker}`)).body.total).toBe(3); // matches title and counterparty
    expect(titles(await get(`q=${marker}&typeId=${nda}`))).toEqual([`${marker} alpha agreement`]);
    expect((await get(`q=${marker}&partyId=${party.id}&status=draft`)).body.total).toBe(3);
    expect((await get(`q=${marker}&status=active`)).body.total).toBe(0);
    expect(titles(await get(`q=${marker}&tag=gold`))).toEqual([`${marker} alpha agreement`]);
    expect(titles(await get(`q=${marker}&valueMin=1000&valueMax=6000`))).toEqual([`${marker} beta agreement`]);
    expect(titles(await get(`q=${marker}&endFrom=2028-01-01&endTo=2028-12-31`))).toEqual([`${marker} beta agreement`]);
    expect((await get(`q=${marker}&ownerId=${legal.id}`)).body.total).toBe(3);

    const page1 = await get(`q=${marker}&pageSize=2&page=1&sort=title&dir=asc`);
    const page2 = await get(`q=${marker}&pageSize=2&page=2&sort=title&dir=asc`);
    expect(page1.body.items).toHaveLength(2);
    expect(page2.body.items).toHaveLength(1);
    expect(page1.body.totalPages).toBe(2);
    expect(page1.body.items[0].title).toBe(`${marker} alpha agreement`);
  });

  it('treats search text literally and rejects bad parameters', async () => {
    const viewer = await actor('viewer');
    const literal = await request(app).get(`/api/contracts?q=${encodeURIComponent("%'; DROP TABLE contracts; --")}`).set(viewer.auth);
    expect(literal.status).toBe(200);
    expect(literal.body.total).toBe(0);
    expect((await request(app).get('/api/contracts?sort=password_hash').set(viewer.auth)).status).toBe(400);
    expect((await request(app).get('/api/contracts?status=bogus').set(viewer.auth)).status).toBe(400);
    expect((await request(app).get('/api/contracts?pageSize=5000').set(viewer.auth)).status).toBe(400);
  });
});

describe('audit log', () => {
  it('is readable by admin and auditor only', async () => {
    const admin = await actor('admin');
    const auditor = await actor('auditor');
    const legal = await actor('legal');
    expect((await request(app).get('/api/audit').set(legal.auth)).status).toBe(403);
    expect((await request(app).get('/api/audit').set(auditor.auth)).status).toBe(200);
    const res = await request(app).get('/api/audit?action=auth.login').set(admin.auth);
    expect(res.status).toBe(200);
    expect(res.body.items.length).toBeGreaterThan(0);
  });

  it('cannot be edited or deleted, even directly in the database', async () => {
    const admin = await actor('admin');
    const row = await db('audit_log').where({ user_id: admin.id }).first();
    await expect(db('audit_log').where({ id: row.id }).update({ action: 'tampered' })).rejects.toThrow(/insert-only/);
    await expect(db('audit_log').where({ id: row.id }).delete()).rejects.toThrow(/insert-only/);
  });
});
