import 'dotenv/config';
import { z } from 'zod';

const bool = z
  .string()
  .optional()
  .transform((v) => v === 'true' || v === '1');

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().default(4000),

  DB_HOST: z.string().default('127.0.0.1'),
  DB_PORT: z.coerce.number().int().default(3307),
  DB_USER: z.string().default('clm'),
  DB_PASSWORD: z.string().default('clm_pass'),
  DB_NAME: z.string().default('clm'),
  // Local Docker MySQL only. Use TLS (DB_SSL) outside local development.
  DB_ALLOW_PUBLIC_KEY_RETRIEVAL: bool,
  DB_SSL: bool,

  JWT_SECRET: z.string().min(32, 'JWT_SECRET must be at least 32 characters'),
  ACCESS_TOKEN_TTL_MIN: z.coerce.number().int().positive().default(15),
  REFRESH_TOKEN_TTL_HOURS: z.coerce.number().int().positive().default(8),
  BCRYPT_ROUNDS: z.coerce.number().int().min(4).max(15).default(12),

  CORS_ORIGIN: z.string().default('http://localhost:5173'),
  COOKIE_SECURE: bool,

  STORAGE_DIR: z.string().default('./storage'),
  MAX_UPLOAD_MB: z.coerce.number().positive().default(25),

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

  // 32 bytes, base64 or hex. Encrypts MFA secrets. Derived from JWT_SECRET when unset (development only).
  DATA_ENCRYPTION_KEY: z.string().optional(),
  // Requests per minute per IP across the whole API (login has its own stricter limit).
  API_RATE_LIMIT_PER_MIN: z.coerce.number().int().positive().default(600),

  ADMIN_EMAIL: z.string().default('admin@example.com'),
  ADMIN_PASSWORD: z.string().default('ChangeMe-Admin-123'),
});

const parsed = schema.safeParse(process.env);
if (!parsed.success) {
  // eslint-disable-next-line no-console
  console.error('Invalid environment configuration:', parsed.error.flatten().fieldErrors);
  process.exit(1);
}

export const env = parsed.data;

if (env.NODE_ENV === 'production') {
  if (!env.CLAMAV_HOST) {
    // eslint-disable-next-line no-console
    console.error('CLAMAV_HOST is required in production so uploads are virus scanned.');
    process.exit(1);
  }
  if (!env.DATA_ENCRYPTION_KEY) {
    // eslint-disable-next-line no-console
    console.error('DATA_ENCRYPTION_KEY is required in production (32 random bytes, base64 or hex).');
    process.exit(1);
  }
  if (!env.SMTP_HOST) {
    // eslint-disable-next-line no-console
    console.error('SMTP_HOST is required in production so reminder emails are delivered.');
    process.exit(1);
  }
  if (!env.COOKIE_SECURE) {
    // eslint-disable-next-line no-console
    console.error('COOKIE_SECURE=true is required in production.');
    process.exit(1);
  }
}
