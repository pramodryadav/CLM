import cookieParser from 'cookie-parser';
import cors from 'cors';
import express from 'express';
import { rateLimit } from 'express-rate-limit';
import helmet from 'helmet';
import { env } from './config/env';
import { db } from './db/knex';
import { cronRouter } from './jobs/cron.routes';
import { errorHandler, notFoundHandler } from './middleware/errorHandler';
import { auditRouter } from './modules/audit/audit.routes';
import { approvalsRouter } from './modules/approvals/approvals.routes';
import { authRouter } from './modules/auth/auth.routes';
import { configRouter } from './modules/config/config.routes';
import { contractsRouter } from './modules/contracts/contracts.routes';
import { trashRouter } from './modules/contracts/retention';
import { dashboardRouter } from './modules/dashboard/dashboard.routes';
import { documentsRouter } from './modules/documents/documents.routes';
import { importsRouter } from './modules/imports/imports.routes';
import { notificationsRouter } from './modules/notifications/notifications.routes';
import { partiesRouter } from './modules/parties/parties.routes';
import { exportsRouter, reportsRouter } from './modules/reports/reports.routes';
import { settingsRouter } from './modules/settings/settings.routes';
import { usersRouter } from './modules/users/users.routes';

export function createApp() {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);

  app.use(helmet());
  // Broad limit per IP so one client cannot overload the API; login and MFA have stricter limits.
  app.use(
    '/api',
    rateLimit({
      windowMs: 60_000,
      limit: env.NODE_ENV === 'test' ? 100_000 : env.API_RATE_LIMIT_PER_MIN,
      standardHeaders: 'draft-7',
      legacyHeaders: false,
      message: { error: { code: 'RATE_LIMITED', message: 'Too many requests. Slow down and try again shortly.' } },
    }),
  );
  app.use(cors({ origin: env.CORS_ORIGIN.split(',').map((s) => s.trim()), credentials: true }));
  app.use(express.json({ limit: '1mb' }));
  app.use(cookieParser());

  app.get('/api/health', async (_req, res) => {
    try {
      await db.raw('select 1');
      res.json({ status: 'ok' });
    } catch {
      res.status(503).json({ status: 'degraded' });
    }
  });

  app.use('/api/auth', authRouter);
  app.use('/api/users', usersRouter);
  app.use('/api/config', configRouter);
  app.use('/api/parties', partiesRouter);
  app.use('/api/contracts', contractsRouter);
  app.use('/api/trash', trashRouter);
  app.use('/api/audit', auditRouter);
  app.use('/api/approvals', approvalsRouter);
  app.use('/api/dashboard', dashboardRouter);
  app.use('/api/notifications', notificationsRouter);
  app.use('/api/settings', settingsRouter);
  app.use('/api/exports', exportsRouter);
  app.use('/api/reports', reportsRouter);
  app.use('/api/imports', importsRouter);
  if (env.CRON_SECRET) app.use('/api/cron', cronRouter); // scheduled jobs on hosts without a running scheduler (Vercel)
  app.use('/api', documentsRouter); // /contracts/:id/documents and /document-versions/...

  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}
