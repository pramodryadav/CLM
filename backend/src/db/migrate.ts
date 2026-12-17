import path from 'node:path';
import type { Knex } from 'knex';

export const migrationConfig: Knex.MigratorConfig = {
  directory: path.join(__dirname, 'migrations'),
  loadExtensions: ['.ts', '.js'],
};

export const migrateLatest = (db: Knex) => db.migrate.latest(migrationConfig);
export const migrateRollback = (db: Knex) => db.migrate.rollback(migrationConfig, true);
