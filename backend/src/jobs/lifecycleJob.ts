import { db } from '../db/knex';
import { addMonths, computeNoticeDeadline, todayInTz } from '../lib/dates';
import { writeAudit } from '../modules/audit/audit.service';
import { applyStatus, LIVE_STATUSES } from '../modules/contracts/lifecycle';
import { usersWithAccess, type ContractRow } from '../modules/contracts/visibility';
import { notify } from '../modules/notifications/notify';
import { getSettings } from '../modules/settings/settings.service';

const SYSTEM = { id: null, email: 'system' };

const interested = (c: ContractRow) => [c.businessOwnerId, c.legalOwnerId, c.createdBy].filter((x): x is number => !!x);

/**
 * Date-driven status changes. Safe to run as often as you like: each step only touches contracts
 * that still qualify when re-read under a row lock.
 *  1. Auto-renew: a live contract past its end date that renews automatically gets its end date
 *     rolled forward by whole renewal terms.
 *  2. Activate: a signed contract whose start date has arrived becomes active.
 *  3. Expire: a live contract past its end date (and not auto-renewing) becomes expired.
 */
export async function runLifecycleTransitions(now: Date = new Date()) {
  const settings = await getSettings();
  const today = todayInTz(settings.timezone, now);
  const counts = { renewed: 0, activated: 0, expired: 0 };

  const renewIds = await db('contracts')
    .whereNull('deleted_at')
    .whereIn('status', LIVE_STATUSES)
    .where({ auto_renew: true })
    .whereNotNull('renewal_term_months')
    .where('end_date', '<', today)
    .select('id');
  for (const { id } of renewIds) {
    await db.transaction(async (trx) => {
      const c = (await trx('contracts').where({ id }).forUpdate().first()) as ContractRow;
      if (!c.autoRenew || !c.renewalTermMonths || !c.endDate || c.endDate >= today || !LIVE_STATUSES.includes(c.status as never)) return;
      let end = c.endDate;
      let terms = 0;
      while (end < today && terms < 600) {
        end = addMonths(end, c.renewalTermMonths);
        terms++;
      }
      await trx('contracts').where({ id }).update({ end_date: end, notice_deadline: computeNoticeDeadline(end, c.noticePeriodDays) });
      await writeAudit(trx, { userEmail: 'system', action: 'contract.auto_renew', entityType: 'contract', entityId: id, details: { from: c.endDate, to: end, terms } });
      await notify(trx, await usersWithAccess(trx, c, interested(c)), {
        type: 'auto_renewed',
        title: `Auto-renewed: ${c.title}`,
        body: `${c.referenceNumber} passed its end date and renewed automatically until ${end}.`,
        link: `/contracts/${id}`,
        contractId: id,
        dedupeKey: `autorenew-${id}-${end}`,
      });
      counts.renewed++;
    });
  }

  const activateIds = await db('contracts').whereNull('deleted_at').where({ status: 'signed' }).whereNotNull('start_date').where('start_date', '<=', today).select('id');
  for (const { id } of activateIds) {
    await db.transaction(async (trx) => {
      const c = (await trx('contracts').where({ id }).forUpdate().first()) as ContractRow;
      if (c.status !== 'signed' || !c.startDate || c.startDate > today) return;
      await applyStatus(trx, c, 'active', SYSTEM, { comment: 'Start date reached' });
      counts.activated++;
    });
  }

  const expireIds = await db('contracts')
    .whereNull('deleted_at')
    .whereIn('status', LIVE_STATUSES)
    .whereNotNull('end_date')
    .where('end_date', '<', today)
    .select('id');
  for (const { id } of expireIds) {
    await db.transaction(async (trx) => {
      const c = (await trx('contracts').where({ id }).forUpdate().first()) as ContractRow;
      if (!LIVE_STATUSES.includes(c.status as never) || !c.endDate || c.endDate >= today) return;
      if (c.autoRenew && c.renewalTermMonths) return; // will be renewed on the next pass
      await applyStatus(trx, c, 'expired', SYSTEM, { comment: `End date ${c.endDate} passed` });
      await notify(trx, await usersWithAccess(trx, c, interested(c)), {
        type: 'expired',
        title: `Expired: ${c.title}`,
        body: `${c.referenceNumber} reached its end date (${c.endDate}) and is now expired.`,
        link: `/contracts/${id}`,
        contractId: id,
        dedupeKey: `expired-${id}-${c.endDate}`,
      });
      counts.expired++;
    });
  }
  return counts;
}
