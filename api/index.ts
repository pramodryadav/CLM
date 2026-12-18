/**
 * Vercel entry point. Vercel runs the whole Express API as this one function; vercel.json sends every
 * /api/* request here. The Express app is the same one used on a normal server (backend/src/app.ts);
 * only server.ts (listening on a port and the always-on scheduler) is not used on Vercel. Scheduled jobs
 * run through GET /api/cron/daily instead (see vercel.json "crons").
 */
/// <reference path="../backend/src/types/express.d.ts" />
import { createApp } from '../backend/src/app';

export default createApp();
