import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { actor, app, createContract, createParty, db, decide, draftContract, getContract, notificationsFor, PDF, pendingSteps, setupBase, submit, unique } from './helpers';

beforeAll(setupBase);
afterAll(() => db.destroy());

/** A restricted contract owned by a requester, restricted by legalA. */
async function setup() {
  const legalA = await actor('legal');
  const legalB = await actor('legal');
  const admin = await actor('admin');
  const auditor = await actor('auditor');
  const owner = await actor('requester');
  const viewer = await actor('viewer');
  const marker = unique('Secret').replace(/-/g, '');
  const party = await createParty(legalA.auth, `${marker} Corp`);
  const created = await createContract(owner.auth, { partyId: party.id, title: `${marker} deal` });
  const id = created.body.id as number;
  const res = await request(app).put(`/api/contracts/${id}/restriction`).set(legalA.auth).send({ isRestricted: true });
  expect(res.status).toBe(200);
  return { legalA, legalB, admin, auditor, owner, viewer, marker, party, id };
}

describe('restricted contracts', () => {
  it('hides a restricted contract everywhere from people without access', async () => {
    const { legalA, legalB, admin, owner, viewer, marker, party, id } = await setup();
    await request(app).post(`/api/contracts/${id}/documents`).set(owner.auth).attach('file', PDF, 'secret.pdf').expect(201);
    const versionId = (await getContract(owner, id)).documents[0].versions[0].id;

    // People with access: owner, the legal user who restricted it (kept automatically), admins.
    for (const a of [owner, legalA, admin]) {
      expect((await request(app).get(`/api/contracts/${id}`).set(a.auth)).status).toBe(200);
      expect((await request(app).get(`/api/contracts?q=${marker}`).set(a.auth)).body.total).toBe(1);
    }

    // Everyone else gets the same answer as for a contract that does not exist.
    expect((await request(app).patch(`/api/contracts/${id}`).set(legalB.auth).send({ tags: ['x'] })).status).toBe(404);
    for (const a of [legalB, viewer]) {
      expect((await request(app).get(`/api/contracts/${id}`).set(a.auth)).status).toBe(404);
      expect((await request(app).get(`/api/contracts?q=${marker}`).set(a.auth)).body.total).toBe(0);
      expect((await request(app).get(`/api/contracts?partyId=${party.id}`).set(a.auth)).body.total).toBe(0);
      expect((await request(app).get(`/api/parties/${party.id}`).set(a.auth)).body.contracts).toHaveLength(0);
      expect((await request(app).get('/api/parties').set(a.auth).query({ q: marker })).body.items[0].contractCount).toBe(0);
      expect((await request(app).get(`/api/contracts/${id}/comments`).set(a.auth)).status).toBe(404);
      expect((await request(app).get(`/api/contracts/${id}/approvals`).set(a.auth)).status).toBe(404);
      expect((await request(app).get(`/api/document-versions/${versionId}/download`).set(a.auth)).status).toBe(404);
      const dash = await request(app).get('/api/dashboard').set(a.auth);
      expect(dash.body.recent.map((r: { id: number }) => r.id)).not.toContain(id);
    }
  });

  it('grants access through the access list and takes it away again', async () => {
    const { legalA, legalB, id } = await setup();
    expect((await request(app).put(`/api/contracts/${id}/access`).set(legalB.auth).send({ userIds: [legalB.id] })).status).toBe(404);

    const granted = await request(app).put(`/api/contracts/${id}/access`).set(legalA.auth).send({ userIds: [legalB.id] });
    expect(granted.status).toBe(200);
    expect(granted.body.accessUsers.map((u: { id: number }) => u.id).sort()).toEqual([legalA.id, legalB.id].sort());
    expect((await request(app).get(`/api/contracts/${id}`).set(legalB.auth)).status).toBe(200);

    await request(app).put(`/api/contracts/${id}/access`).set(legalA.auth).send({ userIds: [] }).expect(200);
    expect((await request(app).get(`/api/contracts/${id}`).set(legalB.auth)).status).toBe(404);

    // Lifting the restriction makes it visible again.
    await request(app).put(`/api/contracts/${id}/restriction`).set(legalA.auth).send({ isRestricted: false }).expect(200);
    expect((await request(app).get(`/api/contracts/${id}`).set(legalB.auth)).status).toBe(200);
  });

  it('only legal and admin can restrict or change access', async () => {
    const { owner, id, viewer } = await setup();
    for (const a of [owner, viewer]) {
      expect((await request(app).put(`/api/contracts/${id}/restriction`).set(a.auth).send({ isRestricted: false })).status).toBe(403);
      expect((await request(app).put(`/api/contracts/${id}/access`).set(a.auth).send({ userIds: [] })).status).toBe(403);
    }
  });

  it('audits views of a restricted contract and hides its audit entries from auditors without access', async () => {
    const { owner, auditor, admin, id } = await setup();
    await request(app).get(`/api/contracts/${id}`).set(owner.auth).expect(200);
    const view = await db('audit_log').where({ action: 'contract.view_restricted', entity_id: String(id), user_id: owner.id }).first();
    expect(view).toBeTruthy();

    const forAuditor = await request(app).get('/api/audit').set(auditor.auth).query({ entityType: 'contract', entityId: String(id) });
    expect(forAuditor.status).toBe(200);
    expect(forAuditor.body.total).toBe(0);
    const forAdmin = await request(app).get('/api/audit').set(admin.auth).query({ entityType: 'contract', entityId: String(id) });
    expect(forAdmin.body.total).toBeGreaterThan(0);
  });

  it('only lets reminder recipients who can see the contract be added', async () => {
    const { legalA, legalB, id } = await setup();
    const bad = await request(app).put(`/api/contracts/${id}/watchers`).set(legalA.auth).send({ userIds: [legalB.id] });
    expect(bad.status).toBe(400);
    await request(app).put(`/api/contracts/${id}/access`).set(legalA.auth).send({ userIds: [legalB.id] }).expect(200);
    const ok = await request(app).put(`/api/contracts/${id}/watchers`).set(legalA.auth).send({ userIds: [legalB.id] });
    expect(ok.status).toBe(200);
    expect(ok.body.watchers).toHaveLength(1);

    // Removing access removes the watcher too.
    await request(app).put(`/api/contracts/${id}/access`).set(legalA.auth).send({ userIds: [] }).expect(200);
    expect((await getContract(legalA, id)).watchers).toHaveLength(0);
  });

  it('does not move restricted contracts the actor cannot see during a bulk transfer', async () => {
    const { legalA, legalB, owner, id } = await setup();
    const heir = await actor('requester');
    const res = await request(app).post('/api/contracts/transfer-all').set(legalB.auth).send({ fromUserId: owner.id, toUserId: heir.id });
    expect(res.status).toBe(200);
    expect((await getContract(legalA, id)).businessOwnerId).toBe(owner.id);
  });

  it('keeps restricted contracts out of approvers inboxes unless they have access', async () => {
    const { legalA, legalB, owner, id } = await setup();
    await submit(owner, id).expect(200);

    // Default step is "legal": only the legal user with access is asked.
    expect((await request(app).get('/api/approvals/inbox').set(legalB.auth)).body.items.map((i: { contractId: number }) => i.contractId)).not.toContain(id);
    expect((await notificationsFor(legalB.id, 'approval_requested')).filter((n) => n.contractId === id)).toHaveLength(0);
    expect((await request(app).get('/api/approvals/inbox').set(legalA.auth)).body.items.map((i: { contractId: number }) => i.contractId)).toContain(id);

    const { steps } = await pendingSteps(legalA, id);
    expect((await decide(legalB, steps[0].id, 'approve')).status).toBe(404);
    expect((await decide(legalA, steps[0].id, 'approve')).status).toBe(200);
  });

  it('lets an unrestricted draft be a normal contract for everyone else', async () => {
    const legal = await actor('legal');
    const viewer = await actor('viewer');
    const c = await draftContract(legal, legal);
    expect((await request(app).get(`/api/contracts/${c.id}`).set(viewer.auth)).status).toBe(200);
  });
});
