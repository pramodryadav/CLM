import { Router } from 'express';
import { db } from '../../db/knex';
import { addDays, diffDays, todayInTz } from '../../lib/dates';
import { authenticate } from '../../middleware/auth';
import { loadInbox } from '../approvals/approvals.service';
import { LIVE_STATUSES, STATUSES } from '../contracts/lifecycle';
import { visibleContracts } from '../contracts/visibility';
import { getSettings } from '../settings/settings.service';

export const dashboardRouter = Router();
dashboardRouter.use(authenticate);

dashboardRouter.get('/', async (req, res) => {
  const user = req.user!;
  const settings = await getSettings();
  const today = todayInTz(settings.timezone);
  const live = () => visibleContracts(user).whereIn('c.status', LIVE_STATUSES);

  const countIn = async (column: 'c.notice_deadline' | 'c.end_date', days: number) => {
    const [{ n }] = await live().whereNotNull(column).whereBetween(column, [today, addDays(today, days)]).count({ n: '*' });
    return Number(n);
  };

  const [statusRows, notice30, notice60, notice90, end30, end60, end90, missed, noticeList, endList, recent, inbox] = await Promise.all([
    visibleContracts(user).groupBy('c.status').select('c.status').count({ n: '*' }),
    countIn('c.notice_deadline', 30),
    countIn('c.notice_deadline', 60),
    countIn('c.notice_deadline', 90),
    countIn('c.end_date', 30),
    countIn('c.end_date', 60),
    countIn('c.end_date', 90),
    live().whereNotNull('c.notice_deadline').where('c.notice_deadline', '<', today).where('c.end_date', '>=', today).count({ n: '*' }).then((r) => Number(r[0].n)),
    live()
      .whereNotNull('c.notice_deadline')
      .whereBetween('c.notice_deadline', [today, addDays(today, 90)])
      .orderBy('c.notice_deadline')
      .limit(10)
      .select('c.id', 'c.reference_number', 'c.title', 'c.notice_deadline as date'),
    live()
      .whereNotNull('c.end_date')
      .whereBetween('c.end_date', [today, addDays(today, 90)])
      .orderBy('c.end_date')
      .limit(10)
      .select('c.id', 'c.reference_number', 'c.title', 'c.end_date as date'),
    visibleContracts(user)
      .join('parties as p', 'p.id', 'c.party_id')
      .orderBy('c.updated_at', 'desc')
      .limit(8)
      .select('c.id', 'c.reference_number', 'c.title', 'c.status', 'c.updated_at', 'p.name as party_name'),
    loadInbox(user),
  ]);

  const statusCounts: Record<string, number> = Object.fromEntries(STATUSES.map((s) => [s, 0]));
  for (const r of statusRows as unknown as Array<{ status: string; n: number }>) statusCounts[r.status] = Number(r.n);

  const deadlines = [
    ...noticeList.map((r) => ({ ...r, kind: 'notice' as const })),
    ...endList.map((r) => ({ ...r, kind: 'end' as const })),
  ]
    .map((r) => ({ contractId: r.id, referenceNumber: r.referenceNumber, title: r.title, kind: r.kind, date: r.date as string, daysLeft: diffDays(today, r.date as string) }))
    .sort((a, b) => a.date.localeCompare(b.date))
    .slice(0, 15);

  res.json({
    today,
    timezone: settings.timezone,
    statusCounts,
    totalContracts: Object.values(statusCounts).reduce((a, b) => a + b, 0),
    deadlineCounts: { notice30, notice60, notice90, end30, end60, end90, noticeMissed: missed },
    deadlines,
    pendingApprovals: { count: inbox.length, items: inbox.slice(0, 5) },
    recent,
  });
});

// Counts for the sidebar badge are cheap to fetch on their own.
dashboardRouter.get('/badges', async (req, res) => {
  const inbox = await loadInbox(req.user!);
  const [{ n }] = await db('notifications').where({ user_id: req.user!.id }).whereNull('read_at').count({ n: '*' });
  res.json({ pendingApprovals: inbox.length, unreadNotifications: Number(n) });
});
