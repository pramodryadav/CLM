import { db } from '../db/knex';
import { addDays, diffDays, todayInTz } from '../lib/dates';
import { LIVE_STATUSES } from '../modules/contracts/lifecycle';
import { usersWithAccess, type ContractRow } from '../modules/contracts/visibility';
import { notify } from '../modules/notifications/notify';
import { getSettings } from '../modules/settings/settings.service';

type Kind = 'notice' | 'end' | 'notice_missed';

const when = (days: number) => (days === 0 ? 'today' : days === 1 ? 'tomorrow' : `in ${days} days`);

/**
 * Sends deadline reminders for live contracts.
 *
 * For each contract and each of its two deadlines (notice deadline, end date) one reminder is sent
 * when the deadline enters the next reminder window, e.g. with windows 90/60/30/7, a deadline 25 days
 * away has entered the "30" window. If the server was down and several windows were skipped, only the
 * nearest one is sent. A row in reminder_log makes every send happen exactly once.
 * A passed notice deadline on a contract that has not ended yet triggers one "missed" alert.
 */
export async function runDeadlineReminders(now: Date = new Date()): Promise<{ sent: number }> {
  const settings = await getSettings();
  const today = todayInTz(settings.timezone, now);
  const windows = [...settings.reminderIntervalsDays].sort((a, b) => a - b);
  const horizon = addDays(today, windows[windows.length - 1]);

  const candidates = await db('contracts as c')
    .join('parties as p', 'p.id', 'c.party_id')
    .whereNull('c.deleted_at')
    .whereIn('c.status', LIVE_STATUSES)
    .whereNotNull('c.end_date')
    .where('c.end_date', '>=', today)
    .where((b) => b.where('c.end_date', '<=', horizon).orWhere('c.notice_deadline', '<=', horizon))
    .select('c.*', 'p.name as party_name');

  let sent = 0;
  for (const c of candidates as Array<ContractRow & { partyName: string }>) {
    const due: Array<{ kind: Kind; days: number; window: number; target: string }> = [];

    const daysToEnd = diffDays(today, c.endDate!);
    const endWindow = windows.find((w) => w >= daysToEnd);
    if (endWindow !== undefined) due.push({ kind: 'end', days: daysToEnd, window: endWindow, target: c.endDate! });

    if (c.noticeDeadline && c.noticeDeadline !== c.endDate) {
      const daysToNotice = diffDays(today, c.noticeDeadline);
      if (daysToNotice >= 0) {
        const w = windows.find((x) => x >= daysToNotice);
        if (w !== undefined) due.push({ kind: 'notice', days: daysToNotice, window: w, target: c.noticeDeadline });
      } else {
        due.push({ kind: 'notice_missed', days: daysToNotice, window: 0, target: c.noticeDeadline });
      }
    }

    for (const d of due) {
      await db.transaction(async (trx) => {
        const [res] = await trx.raw('INSERT IGNORE INTO reminder_log (contract_id, kind, days_before, target_date) VALUES (?, ?, ?, ?)', [c.id, d.kind, d.window, d.target]);
        if (!(res as { affectedRows: number }).affectedRows) return; // already sent

        const watchers = (await trx('contract_watchers').where({ contract_id: c.id }).select('user_id')).map((w) => w.userId as number);
        const recipients = await usersWithAccess(trx, c, [c.businessOwnerId, c.legalOwnerId ?? 0, ...watchers].filter(Boolean));
        const renewal = c.autoRenew ? ` It renews automatically for ${c.renewalTermMonths} month(s) unless it is cancelled in time.` : '';

        let title: string;
        let body: string;
        if (d.kind === 'notice') {
          title = `Notice deadline ${when(d.days)}: ${c.title}`;
          body = `${c.referenceNumber} (${c.partyName}) must be cancelled or renegotiated by ${c.noticeDeadline}. It ends on ${c.endDate}.${renewal}`;
        } else if (d.kind === 'end') {
          title = `Contract ends ${when(d.days)}: ${c.title}`;
          body = `${c.referenceNumber} (${c.partyName}) ends on ${c.endDate}.${renewal}`;
        } else {
          title = `Notice deadline missed: ${c.title}`;
          body = `The notice deadline for ${c.referenceNumber} (${c.partyName}) passed on ${c.noticeDeadline}. The contract ends on ${c.endDate}.${renewal}`;
        }

        await notify(trx, recipients, {
          type: `reminder_${d.kind}`,
          title,
          body,
          link: `/contracts/${c.id}`,
          contractId: c.id,
          dedupeKey: `reminder-${d.kind}-${c.id}-${d.window}-${d.target}`,
        });
        sent++;
      });
    }
  }
  return { sent };
}
