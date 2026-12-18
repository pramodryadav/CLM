import type { Knex } from 'knex';

/**
 * File contents for STORAGE_DRIVER=database, used on hosts without a lasting disk (the Vercel demo).
 * With the default local driver the table stays empty.
 */
export async function up(knex: Knex): Promise<void> {
  await knex.schema.createTable('file_blobs', (t) => {
    t.string('storage_key', 100).primary();
    t.specificType('data', 'LONGBLOB').notNullable();
    t.bigInteger('size_bytes').unsigned().notNullable();
    t.timestamp('created_at').notNullable().defaultTo(knex.fn.now());
  });
}

export async function down(knex: Knex): Promise<void> {
  await knex.schema.dropTableIfExists('file_blobs');
}
