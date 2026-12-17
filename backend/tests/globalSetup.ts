import knex from 'knex';
import { migrateLatest } from '../src/db/migrate';

/** Recreates the clm_test database from migrations before every run. */
export default async function setup() {
  const conn = {
    host: process.env.DB_HOST ?? '127.0.0.1',
    port: Number(process.env.DB_PORT ?? 3307),
    user: process.env.DB_USER ?? 'clm',
    password: process.env.DB_PASSWORD ?? 'clm_pass',
    allowPublicKeyRetrieval: true,
  };
  const admin = knex({ client: 'mysql2', connection: conn as never });
  await admin.raw('DROP DATABASE IF EXISTS clm_test');
  await admin.raw('CREATE DATABASE clm_test CHARACTER SET utf8mb4');
  await admin.destroy();

  const db = knex({ client: 'mysql2', connection: { ...conn, database: 'clm_test' } as never });
  await migrateLatest(db);
  await db.destroy();
}
