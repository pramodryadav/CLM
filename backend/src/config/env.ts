import 'dotenv/config';
import { z } from 'zod';

/** Vercel sets VERCEL=1 during its builds and inside its functions. */
export const onVercel = Boolean(process.env.VERCEL);

/** "true"/"1" or "false"/"0"; unset falls back to the given default. */
const flag = (fallback: boolean) =>
  z
    .string()
    .optional()
    .transform((v) => (v === undefined || v === '' ? fallback : v === 'true' || v === '1'));

const bool = flag(false);

/**
 * DATABASE_URL (mysql://user:password@host:port/database), the form hosted databases hand out, fills in
 * the separate DB_* settings. Explicit DB_* values still win.
 */
function withDatabaseUrl(source: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const raw = source.DATABASE_URL;
  if (!raw) return source;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    // eslint-disable-next-line no-console
    console.error('DATABASE_URL is not a valid URL (expected mysql://user:password@host:port/database).');
    process.exit(1);
  }
  const fromUrl: Record<string, string | undefined> = {
    DB_HOST: url.hostname,
    DB_PORT: url.port || '3306',
    DB_USER: decodeURIComponent(url.username),
    DB_PASSWORD: decodeURIComponent(url.password),
    DB_NAME: url.pathname.replace(/^\//, '') || undefined,
  };
  const merged: NodeJS.ProcessEnv = { ...source };
  for (const [k, v] of Object.entries(fromUrl)) if (!merged[k] && v !== undefined) merged[k] = v;
  return merged;
}

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().default(4000),

  DB_HOST: z.string().default('127.0.0.1'),
  DB_PORT: z.coerce.number().int().default(3307),
  DB_USER: z.string().default('clm'),
  DB_PASSWORD: z.string().default('clm_pass'),
  DB_NAME: z.string().default('clm'),
  // For MySQL without TLS (local Docker, or a hosted database reached over its plain TCP proxy).
  DB_ALLOW_PUBLIC_KEY_RETRIEVAL: bool,
  DB_SSL: bool,
  // false only for a database with a self-signed certificate: traffic stays encrypted, but the server's
  // identity is not checked.
  DB_SSL_REJECT_UNAUTHORIZED: flag(true),
  DB_POOL_MAX: z.coerce.number().int().min(1).max(50).default(onVercel ? 3 : 10),

  JWT_SECRET: z.string().min(32, 'JWT_SECRET must be at least 32 characters'),
  ACCESS_TOKEN_TTL_MIN: z.coerce.number().int().positive().default(15),
  REFRESH_TOKEN_TTL_HOURS: z.coerce.number().int().positive().default(8),
  BCRYPT_ROUNDS: z.coerce.number().int().min(4).max(15).default(12),

  CORS_ORIGIN: z.string().default('http://localhost:5173'),
  COOKIE_SECURE: flag(onVercel),

  // Where uploaded files live: a folder on disk, or the database (for hosts without a lasting disk, like Vercel).
  STORAGE_DRIVER: z.enum(['local', 'database']).default(onVercel ? 'database' : 'local'),
  STORAGE_DIR: z.string().default('./storage'),
  // Vercel accepts request bodies up to 4.5 MB, so the demo there allows 4 MB files.
  MAX_UPLOAD_MB: z.coerce.number().positive().default(onVercel ? 4 : 25),

  CLAMAV_HOST: z.string().optional(),
  CLAMAV_PORT: z.coerce.number().int().default(3310),

  APP_URL: z.string().default('http://localhost:5173'),
  SMTP_HOST: z.string().optional(),
  SMTP_PORT: z.coerce.number().int().default(1026),
  SMTP_SECURE: bool,
  SMTP_USER: z.string().optional(),
  SMTP_PASS: z.string().optional(),
  MAIL_FROM: z.string().default('CLM <no-reply@clm.local>'),
  // Set SCHEDULER_ENABLED=false to run the API without background jobs.
  SCHEDULER_ENABLED: z.string().optional().transform((v) => v !== 'false'),
  // When set, GET /api/cron/daily runs the scheduled jobs for callers sending "Authorization: Bearer <secret>".
  // Vercel Cron sends that header automatically.
  CRON_SECRET: z.string().min(16, 'CRON_SECRET must be at least 16 characters').optional(),

  // Demo deployment (on by default on Vercel): production mode without a virus scanner, mail server or
  // separate encryption key. Never use it for real contracts.
  DEMO_MODE: flag(onVercel),

  // 32 bytes, base64 or hex. Encrypts MFA secrets. Derived from JWT_SECRET when unset (development and demo only).
  DATA_ENCRYPTION_KEY: z.string().optional(),
  // Requests per minute per IP across the whole API (login has its own stricter limit).
  API_RATE_LIMIT_PER_MIN: z.coerce.number().int().positive().default(600),

  ADMIN_EMAIL: z.string().default('admin@example.com'),
  ADMIN_PASSWORD: z.string().default('ChangeMe-Admin-123'),
});

const parsed = schema.safeParse(withDatabaseUrl(process.env));
if (!parsed.success) {
  // eslint-disable-next-line no-console
  console.error('Invalid environment configuration:', parsed.error.flatten().fieldErrors);
  process.exit(1);
}

export const env = parsed.data;

/** Production needs these; a demo deployment only warns. */
function requiredInProduction(present: unknown, message: string) {
  if (present) return;
  if (env.DEMO_MODE) {
    // eslint-disable-next-line no-console
    console.warn(`[demo mode] ${message} Continuing because DEMO_MODE is on.`);
    return;
  }
  // eslint-disable-next-line no-console
  console.error(message);
  process.exit(1);
}

if (env.NODE_ENV === 'production') {
  requiredInProduction(env.CLAMAV_HOST, 'CLAMAV_HOST is required in production so uploads are virus scanned.');
  requiredInProduction(env.DATA_ENCRYPTION_KEY, 'DATA_ENCRYPTION_KEY is required in production (32 random bytes, base64 or hex).');
  requiredInProduction(env.SMTP_HOST, 'SMTP_HOST is required in production so reminder emails are delivered.');
  if (!env.COOKIE_SECURE) {
    // eslint-disable-next-line no-console
    console.error('COOKIE_SECURE=true is required in production.');
    process.exit(1);
  }
}
