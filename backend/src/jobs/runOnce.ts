import { db } from '../db/knex';
import { processPendingTexts } from '../modules/documents/textExtraction';
import { processOutbox } from '../modules/notifications/mailer';
import { runDailyTasks } from './scheduler';

/** Runs the date-driven jobs and the email outbox once, then exits. Handy for checking reminders without waiting. */
async function main() {
  const tasks = await runDailyTasks();
  const mail = await processOutbox(1000);
  const texts = await processPendingTexts(1000);
  console.log(JSON.stringify({ ...tasks, emails: mail, documentTexts: texts }, null, 2));
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => db.destroy());
