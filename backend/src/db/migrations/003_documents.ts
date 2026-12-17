import type { Knex } from 'knex';

export async function up(knex: Knex): Promise<void> {
  await knex.schema.createTable('documents', (t) => {
    t.increments('id');
    t.integer('contract_id').unsigned().notNullable().references('id').inTable('contracts').onDelete('CASCADE');
    t.string('name', 255).notNullable();
    t.integer('created_by').unsigned().notNullable().references('id').inTable('users');
    t.timestamp('created_at').notNullable().defaultTo(knex.fn.now());
    t.index(['contract_id']);
  });

  await knex.schema.createTable('document_versions', (t) => {
    t.increments('id');
    t.integer('document_id').unsigned().notNullable().references('id').inTable('documents').onDelete('CASCADE');
    // Denormalised so "one executed copy per contract" is a simple query.
    t.integer('contract_id').unsigned().notNullable().references('id').inTable('contracts').onDelete('CASCADE');
    t.integer('version_number').unsigned().notNullable();
    t.string('original_name', 255).notNullable();
    t.string('storage_key', 255).notNullable().unique();
    t.string('mime_type', 100).notNullable();
    t.bigInteger('size_bytes').unsigned().notNullable();
    t.string('sha256', 64).notNullable();
    t.boolean('is_executed').notNullable().defaultTo(false);
    t.integer('uploaded_by').unsigned().notNullable().references('id').inTable('users');
    t.timestamp('created_at').notNullable().defaultTo(knex.fn.now());
    t.unique(['document_id', 'version_number']);
    t.index(['contract_id']);
  });
}

export async function down(knex: Knex): Promise<void> {
  await knex.schema.dropTableIfExists('document_versions');
  await knex.schema.dropTableIfExists('documents');
}
