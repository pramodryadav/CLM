import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { runLifecycleTransitions } from '../src/jobs/lifecycleJob';
import { runDeadlineReminders } from '../src/jobs/reminderJob';
import { runApprovalChasers } from '../src/modules/approvals/approvals.service';
import { processOutbox, undeliveredMessages } from '../src/modules/notifications/mailer';
import { actor, app, createParty, db, draftContract, inDays, notificationsFor, pendingSteps, setupBase, submit, today, createContract } from './helpers';

beforeAll(setupBase);
afterAll(() => db.destroy());

async function liveContract(overrides: Record<string, unknown>, status = 'active') {
  const legal = await actor('legal');
  const owner = await actor('requester');
  const c = await draftContract(owner, legal, overrides);
  await db('contracts').where({ id: c.id }).update({ status });
  return { legal, owner, ...c };
}

const remindersFor = (userId: number, contractId: number) =>
  db('notifications').where({ user_id: userId, contract_id: contractId }).where('type', 'like', 'reminder_%').orderBy('id');

describe('deadline reminders', () => {
  it('sends one reminder per window, once, to the owners, and queues an email', async () => {
    // Ends in 40 days, notice deadline in 20 days: the "60" window for the end date and "30" for notice.
    const c = await liveContract({ startDate: inDays(-100), endDate: inDays(40), noticePeriodDays: 20, autoRenew: true, renewalTermMonths: 12 });
    const legalOwner = await actor('legal');
    await request(app).post(`/api/contracts/${c.id}/transfer`).set(c.legal.auth).send({ legalOwnerId: legalOwner.id }).expect(200);

    const first = await runDeadlineReminders();
    expect(first.sent).toBeGreaterThanOrEqual(2);
    const mine = await remindersFor(c.owner.id, c.id);
    expect(mine.map((n) => n.type).sort()).toEqual(['reminder_end', 'reminder_notice']);
    expect(mine.find((n) => n.type === 'reminder_notice')!.title).toContain('in 20 days');
    expect(mine.find((n) => n.type === 'reminder_notice')!.body).toContain('renews automatically for 12 month');
    expect((await remindersFor(legalOwner.id, c.id)).length).toBe(2);

    // Same day, run again: nothing new.
    await runDeadlineReminders();
    expect((await remindersFor(c.owner.id, c.id)).length).toBe(2);
    expect(await db('reminder_log').where({ contract_id: c.id })).toHaveLength(2);

    // Emails were queued with the notification and go out through the outbox.
    const queued = await db('email_outbox').where({ to_email: (await db('users').where({ id: c.owner.id }).first()).email, status: 'pending' });
    expect(queued.length).toBeGreaterThanOrEqual(2);
    await processOutbox(5000);
    expect(undeliveredMessages.some((m) => m.subject.includes('Notice deadline in 20 days') && m.text.includes('/contracts/'))).toBe(true);
    expect(await db('email_outbox').where({ id: queued[0].id }).first()).toMatchObject({ status: 'sent' });

    // Moving the end date creates a new target date, so a new reminder is due once it enters a window.
    await db('contracts').where({ id: c.id }).update({ end_date: inDays(5), notice_deadline: inDays(-2) });
    await runDeadlineReminders();
    const after = (await remindersFor(c.owner.id, c.id)).map((n) => n.type);
    expect(after.filter((t) => t === 'reminder_end')).toHaveLength(2);
    expect(after).toContain('reminder_notice_missed');
  });

  it('sends only the nearest window when several were skipped, and nothing for drafts or ended contracts', async () => {
    const near = await liveContract({ endDate: inDays(3) });
    const draft = await liveContract({ endDate: inDays(3) }, 'draft');
    const ended = await liveContract({ endDate: inDays(-3) });
    await runDeadlineReminders();

    const nearReminders = await remindersFor(near.owner.id, near.id);
    expect(nearReminders).toHaveLength(1);
    expect(nearReminders[0].title).toContain('in 3 days');
    expect((await db('reminder_log').where({ contract_id: near.id }))[0].daysBefore).toBe(7);
    expect(await remindersFor(draft.owner.id, draft.id)).toHaveLength(0);
    expect(await remindersFor(ended.owner.id, ended.id)).toHaveLength(0);
  });

  it('includes extra reminder recipients and respects restricted contracts', async () => {
    const watcher = await actor('viewer');
    const c = await liveContract({ endDate: inDays(25) });
    await request(app).put(`/api/contracts/${c.id}/watchers`).set(c.legal.auth).send({ userIds: [watcher.id] }).expect(200);
    await runDeadlineReminders();
    expect((await remindersFor(watcher.id, c.id)).length).toBeGreaterThan(0);

    // Restricted: a watcher without access is pruned and gets nothing.
    const secret = await liveContract({ endDate: inDays(25) });
    await request(app).put(`/api/contracts/${secret.id}/watchers`).set(secret.legal.auth).send({ userIds: [watcher.id] }).expect(200);
    await request(app).put(`/api/contracts/${secret.id}/restriction`).set(secret.legal.auth).send({ isRestricted: true }).expect(200);
    await runDeadlineReminders();
    expect(await remindersFor(watcher.id, secret.id)).toHaveLength(0);
    expect((await remindersFor(secret.owner.id, secret.id)).length).toBeGreaterThan(0);
  });
});

describe('date-driven status changes', () => {
  it('activates a signed contract on its start date and expires it after its end date', async () => {
    const c = await liveContract({ startDate: inDays(-10), endDate: inDays(-1) }, 'signed');
    const result = await runLifecycleTransitions();
    expect(result.activated).toBeGreaterThanOrEqual(1);
    expect(result.expired).toBeGreaterThanOrEqual(1);

    const row = await db('contracts').where({ id: c.id }).first();
    expect(row.status).toBe('expired');
    const history = (await db('contract_status_history').where({ contract_id: c.id }).orderBy('id')).map((h) => h.toStatus);
    expect(history).toEqual(['draft', 'active', 'expired']);
    expect((await notificationsFor(c.owner.id, 'expired')).length).toBe(1);

    // Running again changes nothing.
    const again = await runLifecycleTransitions();
    expect(again.expired).toBe(0);
    expect((await notificationsFor(c.owner.id, 'expired')).length).toBe(1);
  });

  it('keeps future-dated contracts as they are', async () => {
    const c = await liveContract({ startDate: inDays(10), endDate: inDays(100) }, 'signed');
    await runLifecycleTransitions();
    expect((await db('contracts').where({ id: c.id }).first()).status).toBe('signed');
  });

  it('rolls an auto-renewing contract forward by whole terms instead of expiring it', async () => {
    const c = await liveContract({ startDate: inDays(-400), endDate: inDays(-45), autoRenew: true, renewalTermMonths: 1, noticePeriodDays: 10 });
    const result = await runLifecycleTransitions();
    expect(result.renewed).toBeGreaterThanOrEqual(1);

    const row = await db('contracts').where({ id: c.id }).first();
    expect(row.status).toBe('active');
    expect(row.endDate >= today()).toBe(true);
    expect(row.endDate <= inDays(31)).toBe(true);
    expect(row.noticeDeadline).toBe(new Date(Date.parse(`${row.endDate}T00:00:00Z`) - 10 * 86_400_000).toISOString().slice(0, 10));
    const audit = await db('audit_log').where({ action: 'contract.auto_renew', entity_id: String(c.id) }).first();
    expect(audit.details.terms).toBeGreaterThanOrEqual(2);
    expect((await notificationsFor(c.owner.id, 'auto_renewed')).length).toBe(1);
  });
});

describe('approval reminders and escalation', () => {
  it('reminds approvers after the first interval and escalates to admins after the second, once each', async () => {
    const legal = await actor('legal');
    const admin = await actor('admin');
    const requester = await actor('requester');
    const c = await draftContract(requester, legal);
    await submit(requester, c.id).expect(200);
    const { steps } = await pendingSteps(legal, c.id);

    const hoursAgo = (h: number) => new Date(Date.now() - h * 3600_000);
    await db('approval_steps').where({ id: steps[0].id }).update({ activated_at: hoursAgo(30) });
    const r1 = await runApprovalChasers();
    expect(r1.reminded).toBeGreaterThanOrEqual(1);
    expect((await notificationsFor(legal.id, 'approval_reminder')).filter((n) => n.contractId === c.id)).toHaveLength(1);
    expect((await notificationsFor(admin.id, 'approval_escalated')).filter((n) => n.contractId === c.id)).toHaveLength(0);

    // Not due again straight away.
    await runApprovalChasers();
    expect((await notificationsFor(legal.id, 'approval_reminder')).filter((n) => n.contractId === c.id)).toHaveLength(1);

    await db('approval_steps').where({ id: steps[0].id }).update({ activated_at: hoursAgo(80) });
    await runApprovalChasers();
    expect((await notificationsFor(admin.id, 'approval_escalated')).filter((n) => n.contractId === c.id)).toHaveLength(1);
    expect((await notificationsFor(requester.id, 'approval_escalated')).filter((n) => n.contractId === c.id)).toHaveLength(1);
    await runApprovalChasers();
    expect((await notificationsFor(admin.id, 'approval_escalated')).filter((n) => n.contractId === c.id)).toHaveLength(1);
  });
});

describe('notifications API', () => {
  it('lists, counts and marks notifications read for the signed-in user only', async () => {
    const legal = await actor('legal');
    const requester = await actor('requester');
    const other = await actor('requester');
    const party = await createParty(legal.auth);
    const c = await createContract(requester.auth, { partyId: party.id });
    await request(app).post(`/api/contracts/${c.body.id}/comments`).set(legal.auth).send({ body: 'ping' }).expect(201);

    const count = await request(app).get('/api/notifications/unread-count').set(requester.auth);
    expect(count.body.count).toBe(1);
    const list = await request(app).get('/api/notifications').set(requester.auth);
    expect(list.body.items[0].link).toBe(`/contracts/${c.body.id}`);

    const id = list.body.items[0].id;
    expect((await request(app).post(`/api/notifications/${id}/read`).set(other.auth)).status).toBe(404);
    await request(app).post(`/api/notifications/${id}/read`).set(requester.auth).expect(204);
    expect((await request(app).get('/api/notifications/unread-count').set(requester.auth)).body.count).toBe(0);
    expect((await request(app).get('/api/notifications?unread=true').set(requester.auth)).body.total).toBe(0);
  });
});
