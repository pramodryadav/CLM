import knex, { Knex } from 'knex';
import { env } from '../config/env';

const camel = (s: string) => s.replace(/_([a-z0-9])/g, (_, c: string) => c.toUpperCase());

function isRow(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !(v instanceof Date) && !Buffer.isBuffer(v) && !Array.isArray(v);
}

// TINYINT(1) flag columns are returned as booleans (MySQL has no boolean type).
const BOOLEAN_KEYS = new Set(['isActive', 'isExecuted', 'isRestricted', 'autoRenew', 'legalHold']);

function camelKeys(row: Record<string, unknown>) {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(row)) {
    const key = camel(k);
    out[key] = BOOLEAN_KEYS.has(key) && (v === 0 || v === 1) ? v === 1 : v;
  }
  return out;
}

export const knexConfig: Knex.Config = {
  client: 'mysql2',
  connection: {
    host: env.DB_HOST,
    port: env.DB_PORT,
    user: env.DB_USER,
    password: env.DB_PASSWORD,
    database: env.DB_NAME,
    charset: 'utf8mb4',
    timezone: 'Z',
    // DATE columns stay as 'YYYY-MM-DD' strings; DATETIME/TIMESTAMP become JS Dates (UTC).
    dateStrings: ['DATE'] as unknown as boolean,
    decimalNumbers: true,
    allowPublicKeyRetrieval: env.DB_ALLOW_PUBLIC_KEY_RETRIEVAL,
    ...(env.DB_SSL ? { ssl: { rejectUnauthorized: true } } : {}),
  } as Knex.MySql2ConnectionConfig,
  pool: { min: 0, max: 10 },
  // Rows are returned in camelCase so the API and the code use one naming style.
  postProcessResponse: (result: unknown) => {
    if (Array.isArray(result)) return result.map((r) => (isRow(r) ? camelKeys(r) : r));
    return isRow(result) ? camelKeys(result) : result;
  },
};

export const db = knex(knexConfig);
export type DbExecutor = Knex | Knex.Transaction;
