import { createApp } from './app';
import { env } from './config/env';
import { logger } from './config/logger';
import { db } from './db/knex';
import { startScheduler } from './jobs/scheduler';

const app = createApp();
const server = app.listen(env.PORT, () => logger.info(`CLM API listening on :${env.PORT}`));

const stopScheduler = env.SCHEDULER_ENABLED ? startScheduler() : () => undefined;

function shutdown() {
  stopScheduler();
  server.close(() => db.destroy().finally(() => process.exit(0)));
}
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
