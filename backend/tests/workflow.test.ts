import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  actor, app, createContract, createContractType, createParty, createUser, db, decide, DOCX, draftContract, getContract, inDays, notificationsFor, PDF,
  pendingSteps, setSettings, setupBase, submit, today, unique,
} from './helpers';

beforeAll(setupBase);
afterAll(async () => {
  await db.destroy();
});

const upload = (a: { auth: Record<string, string> }, id: number, file = PDF, name = 'signed.pdf') =>
  request(app).post(`/api/contracts/${id}/documents`).set(a.auth).attach('file', file, name);

describe('status lifecycle and approvals', () => {
  it('runs draft -> in review -> approved with the default legal step, and locks the main terms', async () => {
    const legal = await actor('legal');
    const requester = await actor('requester');
    const c = await draftContract(requester, legal, { value: 5000, endDate: inDays(200), startDate: inDays(1) });

    const sub = await submit(requester, c.id);
    expect(sub.status).toBe(200);
    expect(sub.body.status).toBe('in_review');

    // Legal is asked; the requester is not allowed to decide.
    const { steps } = await pendingSteps(legal, c.id);
    expect(steps).toHaveLength(1);
    expect(steps[0].canDecide).toBe(true);
    expect((await decide(requester, steps[0].id, 'approve')).status).toBe(403);
    expect((await notificationsFor(legal.id, 'approval_requested')).length).toBeGreaterThan(0);

    // Frozen while under review.
    expect((await request(app).patch(`/api/contracts/${c.id}`).set(legal.auth).send({ title: 'Changed mid-review' })).status).toBe(409);
    expect((await upload(legal, c.id)).status).toBe(409);

    const ok = await decide(legal, steps[0].id, 'approve', 'Looks fine');
    expect(ok.status).toBe(200);
    expect(ok.body).toMatchObject({ requestStatus: 'approved', contractStatus: 'approved' });
    expect((await notificationsFor(requester.id, 'approval_approved')).length).toBe(1);

    // Approved: main terms stay fixed, tags and (for legal) deadlines can still change.
    const patch = (a: typeof legal, body: object) => request(app).patch(`/api/contracts/${c.id}`).set(a.auth).send(body);
    expect((await patch(legal, { title: 'Renamed' })).status).toBe(409);
    expect((await patch(legal, { value: 1 })).status).toBe(409);
    expect((await patch(requester, { tags: ['late-tag'] })).status).toBe(200);
    expect((await patch(requester, { endDate: inDays(300) })).status).toBe(403);
    const moved = await patch(legal, { endDate: inDays(300), noticePeriodDays: 30 });
    expect(moved.status).toBe(200);
    expect(moved.body.noticeDeadline).toBe(inDays(270));

    const history = (await getContract(legal, c.id)).statusHistory.map((h: { toStatus: string }) => h.toStatus);
    expect(history).toEqual(['approved', 'in_review', 'draft']);
  });

  it('requires a comment to reject, sends the contract back to draft, and allows resubmission', async () => {
    const legal = await actor('legal');
    const requester = await actor('requester');
    const c = await draftContract(requester, legal);
    await submit(requester, c.id).expect(200);
    const { steps } = await pendingSteps(legal, c.id);

    expect((await decide(legal, steps[0].id, 'reject')).status).toBe(400);
    const rej = await decide(legal, steps[0].id, 'reject', 'Liability cap is missing');
    expect(rej.body).toMatchObject({ requestStatus: 'rejected', contractStatus: 'draft' });

    const detail = await getContract(requester, c.id);
    expect(detail.status).toBe('draft');
    expect(detail.statusHistory[0].comment).toContain('Liability cap is missing');
    const note = (await notificationsFor(requester.id, 'approval_rejected'))[0];
    expect(note.body).toContain('Liability cap is missing');

    // Decided steps cannot be decided twice, and the contract can go round again.
    expect((await decide(legal, steps[0].id, 'approve')).status).toBe(409);
    expect((await submit(requester, c.id)).status).toBe(200);
  });

  it('runs sequential groups in order and parallel steps together', async () => {
    const admin = await actor('admin');
    const legal = await actor('legal');
    const requester = await actor('requester');
    const first = await actor('approver');
    const second = await actor('approver');
    const type = await createContractType(admin);

    const rule = await request(app)
      .post('/api/approvals/rules')
      .set(admin.auth)
      .send({
        name: unique('Two-stage'),
        contractTypeId: type.id,
        minValue: null,
        maxValue: null,
        priority: 5,
        steps: [
          { stepOrder: 1, approverUserId: first.id },
          { stepOrder: 2, approverUserId: second.id },
          { stepOrder: 2, approverRole: 'legal' },
        ],
      });
    expect(rule.status).toBe(201);

    const c = await draftContract(requester, legal, { contractTypeId: type.id });
    await submit(requester, c.id).expect(200);

    let { steps } = await pendingSteps(admin, c.id);
    const byStatus = (s: string) => steps.filter((x) => x.status === s);
    expect(byStatus('pending')).toHaveLength(1);
    expect(byStatus('waiting')).toHaveLength(2);

    // A later-stage approver cannot jump the queue.
    const waiting = byStatus('waiting')[0];
    expect((await decide(second, waiting.id, 'approve')).status).toBe(409);
    expect((await decide(first, byStatus('pending')[0].id, 'approve')).body.requestStatus).toBe('pending');

    ({ steps } = await pendingSteps(admin, c.id));
    expect(byStatus('pending')).toHaveLength(2);
    const secondStep = steps.find((s) => s.status === 'pending' && s.canDecide && s.id !== undefined);
    expect(secondStep).toBeTruthy();

    const mine = (await pendingSteps(second, c.id)).steps.find((s) => s.canDecide)!;
    const legalStep = (await pendingSteps(legal, c.id)).steps.find((s) => s.canDecide && s.id !== mine.id)!;
    expect((await decide(second, mine.id, 'approve')).body.requestStatus).toBe('pending'); // legal still outstanding
    expect((await getContract(legal, c.id)).status).toBe('in_review');
    const done = await decide(legal, legalStep.id, 'approve');
    expect(done.body).toMatchObject({ requestStatus: 'approved', contractStatus: 'approved' });

    // Rules that match are chosen by priority and value range.
    await request(app).post('/api/approvals/rules').set(admin.auth).send({ name: unique('Big'), contractTypeId: type.id, minValue: 100000, maxValue: null, priority: 9, steps: [{ stepOrder: 1, approverRole: 'admin' }] }).expect(201);
    const big = await draftContract(requester, legal, { contractTypeId: type.id, value: 250000 });
    await submit(requester, big.id).expect(200);
    const bigSteps = (await pendingSteps(admin, big.id)).steps;
    expect(bigSteps).toHaveLength(1);
    expect(bigSteps[0].canDecide).toBe(true);
  });

  it('blocks self-approval unless the administrator allows it', async () => {
    const admin = await actor('admin');
    const legal = await actor('legal');
    const c = await draftContract(legal, legal);
    await submit(legal, c.id).expect(200);
    const { steps } = await pendingSteps(legal, c.id);

    expect(steps[0].canDecide).toBe(false);
    const blocked = await decide(legal, steps[0].id, 'approve');
    expect(blocked.status).toBe(403);
    expect(blocked.body.error.message).toContain('submitted');

    await setSettings(admin, { allowSelfApproval: true });
    try {
      expect((await decide(legal, steps[0].id, 'approve')).status).toBe(200);
    } finally {
      await setSettings(admin, { allowSelfApproval: false });
    }
  });

  it('lets a delegate decide only while the delegation is active, and lets an admin override', async () => {
    const admin = await actor('admin');
    const legal = await actor('legal');
    const requester = await actor('requester');
    const owner = await actor('approver');
    const delegate = await actor('requester');
    const type = await createContractType(admin);
    await request(app).post('/api/approvals/rules').set(admin.auth).send({ name: unique('Single'), contractTypeId: type.id, minValue: null, maxValue: null, priority: 1, steps: [{ stepOrder: 1, approverUserId: owner.id }] }).expect(201);

    const c1 = await draftContract(requester, legal, { contractTypeId: type.id });
    await submit(requester, c1.id).expect(200);
    const step1 = (await pendingSteps(admin, c1.id)).steps[0];
    expect((await decide(delegate, step1.id, 'approve')).status).toBe(403);

    const del = await request(app).post('/api/approvals/delegations').set(owner.auth).send({ toUserId: delegate.id, startsOn: today(), endsOn: inDays(3) });
    expect(del.status).toBe(201);
    expect((await request(app).get('/api/approvals/inbox').set(delegate.auth)).body.items.map((i: { stepId: number }) => i.stepId)).toContain(step1.id);
    expect((await decide(delegate, step1.id, 'approve')).status).toBe(200);
    const done = (await pendingSteps(admin, c1.id)).request.steps[0];
    expect(done.decidedVia).toBe('delegate');

    // Revoked delegation: no more access.
    const c2 = await draftContract(requester, legal, { contractTypeId: type.id });
    await submit(requester, c2.id).expect(200);
    const step2 = (await pendingSteps(admin, c2.id)).steps[0];
    await request(app).delete(`/api/approvals/delegations/${del.body.id}`).set(owner.auth).expect(204);
    expect((await decide(delegate, step2.id, 'approve')).status).toBe(403);

    // A future-dated delegation does not apply yet.
    await request(app).post('/api/approvals/delegations').set(owner.auth).send({ toUserId: delegate.id, startsOn: inDays(5), endsOn: inDays(6) }).expect(201);
    expect((await decide(delegate, step2.id, 'approve')).status).toBe(403);

    // Admin override works and is recorded as such.
    expect((await decide(admin, step2.id, 'approve')).status).toBe(200);
    expect((await pendingSteps(admin, c2.id)).request.steps[0].decidedVia).toBe('admin_override');
  });

  it('validates delegations', async () => {
    const a = await actor('approver');
    const b = await actor('approver');
    const post = (body: object) => request(app).post('/api/approvals/delegations').set(a.auth).send(body);
    expect((await post({ toUserId: a.id, startsOn: today(), endsOn: inDays(1) })).status).toBe(400);
    expect((await post({ toUserId: b.id, startsOn: inDays(2), endsOn: inDays(1) })).status).toBe(400);
    expect((await post({ toUserId: b.id, startsOn: inDays(-10), endsOn: inDays(-5) })).status).toBe(400);
    expect((await post({ toUserId: 99999999, startsOn: today(), endsOn: inDays(1) })).status).toBe(400);
  });

  it('only allows signing with an executed copy and executed date, then follows the manual transitions', async () => {
    const legal = await actor('legal');
    const requester = await actor('requester');
    const viewer = await actor('viewer');
    const c = await draftContract(requester, legal, { startDate: inDays(30), endDate: inDays(400) });
    await submit(requester, c.id).expect(200);
    await decide(legal, (await pendingSteps(legal, c.id)).steps[0].id, 'approve').then((r) => expect(r.status).toBe(200));

    const status = (a: typeof legal, to: string, comment?: string) => request(app).post(`/api/contracts/${c.id}/status`).set(a.auth).send({ to, comment });
    expect((await status(requester, 'signed')).status).toBe(403);
    expect((await status(viewer, 'signed')).status).toBe(403);
    expect((await status(legal, 'active')).status).toBe(409); // not a valid move from approved

    const early = await status(legal, 'signed');
    expect(early.status).toBe(409);
    expect(early.body.error.message).toContain('executed copy');
    expect(early.body.error.message).toContain('executed date');

    const up = await upload(legal, c.id, DOCX, 'executed.docx');
    expect(up.status).toBe(201);
    await request(app).put(`/api/document-versions/${up.body.versionId}/executed`).set(legal.auth).expect(200);
    const stillNoDate = await status(legal, 'signed');
    expect(stillNoDate.status).toBe(409);
    expect(stillNoDate.body.error.message).not.toContain('executed copy');

    await request(app).patch(`/api/contracts/${c.id}`).set(legal.auth).send({ executedDate: today() }).expect(200);
    expect((await status(legal, 'signed')).body.status).toBe('signed');
    expect((await status(legal, 'active')).body.status).toBe('active');

    expect((await status(legal, 'terminated')).status).toBe(400); // reason required
    const ended = await status(legal, 'terminated', 'Vendor insolvency');
    expect(ended.body.status).toBe('terminated');
    expect(ended.body.statusHistory[0].comment).toBe('Vendor insolvency');
    expect((await status(legal, 'active')).status).toBe(409); // terminal
    expect((await request(app).patch(`/api/contracts/${c.id}`).set(legal.auth).send({ endDate: inDays(500) })).status).toBe(409);
  });

  it('lets the submitter cancel an approval, and nobody else but legal and admin', async () => {
    const legal = await actor('legal');
    const r1 = await actor('requester');
    const r2 = await actor('requester');
    const c = await draftContract(r1, legal);
    await submit(r1, c.id).expect(200);

    expect((await request(app).post(`/api/contracts/${c.id}/approval/cancel`).set(r2.auth).send({})).status).toBe(403);
    const res = await request(app).post(`/api/contracts/${c.id}/approval/cancel`).set(r1.auth).send({ comment: 'Wrong version' });
    expect(res.status).toBe(200);
    expect(res.body.status).toBe('draft');
    expect((await request(app).post(`/api/contracts/${c.id}/approval/cancel`).set(r1.auth).send({})).status).toBe(409);
  });

  it('validates approval rules', async () => {
    const admin = await actor('admin');
    const legal = await actor('legal');
    const post = (body: object) => request(app).post('/api/approvals/rules').set(admin.auth).send(body);
    const base = { name: 'x', contractTypeId: null, minValue: null, maxValue: null, priority: 0 };
    expect((await post({ ...base, steps: [] })).status).toBe(400);
    expect((await post({ ...base, steps: [{ stepOrder: 1 }] })).status).toBe(400); // neither person nor role
    expect((await post({ ...base, steps: [{ stepOrder: 1, approverRole: 'legal', approverUserId: admin.id }] })).status).toBe(400); // both
    expect((await post({ ...base, minValue: 10, maxValue: 5, steps: [{ stepOrder: 1, approverRole: 'legal' }] })).status).toBe(400);
    expect((await request(app).post('/api/approvals/rules').set(legal.auth).send({ ...base, steps: [{ stepOrder: 1, approverRole: 'legal' }] })).status).toBe(403);
  });
});

describe('ownership, comments, links and dashboard', () => {
  it('blocks deactivating a user who still owns contracts until they are transferred', async () => {
    const admin = await actor('admin');
    const legal = await actor('legal');
    const owner = await actor('requester');
    const heir = await actor('requester');
    await draftContract(owner, legal);

    const blocked = await request(app).patch(`/api/users/${owner.id}`).set(admin.auth).send({ isActive: false });
    expect(blocked.status).toBe(409);
    expect(blocked.body.error.details.count).toBeGreaterThan(0);

    await request(app).post('/api/contracts/transfer-all').set(admin.auth).send({ fromUserId: owner.id, toUserId: heir.id }).expect(200);
    // The creator relationship is not ownership, so deactivation is now allowed.
    expect((await request(app).patch(`/api/users/${owner.id}`).set(admin.auth).send({ isActive: false })).status).toBe(200);
  });

  it('lets people who can comment comment, and keeps viewers read-only', async () => {
    const legal = await actor('legal');
    const requester = await actor('requester');
    const viewer = await actor('viewer');
    const c = await draftContract(requester, legal);

    expect((await request(app).post(`/api/contracts/${c.id}/comments`).set(viewer.auth).send({ body: 'hi' })).status).toBe(403);
    expect((await request(app).post(`/api/contracts/${c.id}/comments`).set(legal.auth).send({ body: '   ' })).status).toBe(400);
    await request(app).post(`/api/contracts/${c.id}/comments`).set(legal.auth).send({ body: 'Please check clause 4' }).expect(201);
    const list = await request(app).get(`/api/contracts/${c.id}/comments`).set(viewer.auth);
    expect(list.body.items).toHaveLength(1);
    expect(list.body.items[0].userName).toBe('legal user');
    expect((await notificationsFor(requester.id, 'comment')).length).toBe(1);
  });

  it('links amendments, renewals and children, and refuses loops and duplicates', async () => {
    const legal = await actor('legal');
    const party = await createParty(legal.auth);
    const mk = async () => (await createContract(legal.auth, { partyId: party.id })).body.id as number;
    const [msa, sow, amendment] = [await mk(), await mk(), await mk()];

    const link = (from: number, to: number, type: string, direction?: string) => request(app).post(`/api/contracts/${from}/links`).set(legal.auth).send({ targetContractId: to, type, direction });
    expect((await link(sow, msa, 'child_of')).status).toBe(201);
    expect((await link(amendment, sow, 'amendment_of')).status).toBe(201);
    expect((await link(msa, amendment, 'child_of')).status).toBe(409); // msa -> amendment -> sow -> msa is a loop
    expect((await link(msa, msa, 'related')).status).toBe(400);
    expect((await link(msa, sow, 'related')).status).toBe(409); // already linked
    // From the parent's side: "incoming" means the other contract is the child.
    const extra = await mk();
    expect((await link(msa, extra, 'child_of', 'incoming')).status).toBe(201);

    const detail = await getContract(legal, msa);
    const kinds = detail.links.map((l: { type: string; direction: string; contractId: number }) => `${l.direction}:${l.type}:${l.contractId}`).sort();
    expect(kinds).toEqual([`incoming:child_of:${extra}`, `incoming:child_of:${sow}`].sort());

    const linkId = detail.links[0].linkId;
    await request(app).delete(`/api/contracts/${msa}/links/${linkId}`).set(legal.auth).expect(204);
    expect((await getContract(legal, msa)).links).toHaveLength(1);
  });

  it('builds the dashboard from the contracts the user can see', async () => {
    const legal = await actor('legal');
    const requester = await actor('requester');
    const c = await draftContract(requester, legal, { startDate: inDays(-5), endDate: inDays(20), noticePeriodDays: 10 });
    // Other tests leave live contracts behind; retire them so only this one is in the next-90-days lists.
    await db('contracts').whereIn('status', ['signed', 'active']).update({ status: 'expired' });
    await db('contracts').where({ id: c.id }).update({ status: 'active' });

    const res = await request(app).get('/api/dashboard').set(requester.auth);
    expect(res.status).toBe(200);
    expect(res.body.statusCounts.active).toBeGreaterThanOrEqual(1);
    expect(res.body.deadlineCounts.end30).toBeGreaterThanOrEqual(1);
    expect(res.body.deadlineCounts.notice30).toBeGreaterThanOrEqual(1);
    const mine = res.body.deadlines.filter((d: { contractId: number }) => d.contractId === c.id);
    expect(mine.map((d: { kind: string; daysLeft: number }) => `${d.kind}:${d.daysLeft}`).sort()).toEqual(['end:20', 'notice:10']);
    expect(res.body.recent.length).toBeGreaterThan(0);
    expect((await request(app).get('/api/dashboard/badges').set(requester.auth)).status).toBe(200);
  });

  it('validates renewal settings', async () => {
    const legal = await actor('legal');
    const res = await createContract(legal.auth, { autoRenew: true });
    expect(res.status).toBe(400);
    const ok = await createContract(legal.auth, { autoRenew: true, renewalTermMonths: 12, endDate: inDays(100), noticePeriodDays: 60 });
    expect(ok.status).toBe(201);
    expect(ok.body.noticeDeadline).toBe(inDays(40));
    expect(ok.body.autoRenew).toBe(true);
  });
});

describe('settings', () => {
  it('is editable by admins only and validates values', async () => {
    const admin = await actor('admin');
    const legal = await actor('legal');
    expect((await request(app).get('/api/settings').set(legal.auth)).status).toBe(200);
    expect((await request(app).put('/api/settings').set(legal.auth).send({ timezone: 'UTC' })).status).toBe(403);
    expect((await request(app).put('/api/settings').set(admin.auth).send({ timezone: 'Mars/Olympus' })).status).toBe(400);
    expect((await request(app).put('/api/settings').set(admin.auth).send({ reminderIntervalsDays: [] })).status).toBe(400);
    expect((await request(app).put('/api/settings').set(admin.auth).send({ approvalReminderAfterHours: 50, approvalEscalateAfterHours: 10 })).status).toBe(400);
    const ok = await request(app).put('/api/settings').set(admin.auth).send({ reminderIntervalsDays: [30, 90, 60, 7, 7] });
    expect(ok.body.reminderIntervalsDays).toEqual([90, 60, 30, 7]);
  });
});

// keep imports used
void createUser;
