import type { Knex } from 'knex';

/**
 * Almost every contract has deleted_at = NULL, so an index on it does not narrow anything down.
 * MySQL still chose it and then fetched each row by primary key, which made full-list counts about
 * eight times slower at 50,000 contracts (measured with scripts/perf.ts).
 */
export async function up(knex: Knex): Promise<void> {
  await knex.schema.alterTable('contracts', (t) => t.dropIndex(['deleted_at']));
}

export async function down(knex: Knex): Promise<void> {
  await knex.schema.alterTable('contracts', (t) => t.index(['deleted_at']));
}
