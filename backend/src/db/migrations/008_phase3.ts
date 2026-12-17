import type { Knex } from 'knex';

export async function up(knex: Knex): Promise<void> {
  // ---- soft delete, legal hold, retention
  await knex.schema.alterTable('contracts', (t) => {
    t.boolean('legal_hold').notNullable().defaultTo(false);
    t.string('legal_hold_reason', 500).nullable();
    t.integer('deleted_by').unsigned().nullable().references('id').inTable('users');
    t.string('delete_reason', 500).nullable();
    t.index(['deleted_at']);
    t.index(['updated_at']);
  });
  await knex.schema.alterTable('contract_types', (t) => {
    // Years to keep a finished contract after it ends. NULL = no rule.
    t.integer('retention_years').unsigned().nullable();
  });

  // ---- searchable document text (FR-4.5)
  await knex.schema.createTable('document_texts', (t) => {
    t.integer('version_id').unsigned().primary().references('id').inTable('document_versions').onDelete('CASCADE');
    t.integer('contract_id').unsigned().notNullable().references('id').inTable('contracts').onDelete('CASCADE');
    t.enu('status', ['pending', 'done', 'no_text', 'failed', 'unsupported']).notNullable().defaultTo('pending');
    t.specificType('content', 'MEDIUMTEXT').nullable();
    t.integer('attempts').unsigned().notNullable().defaultTo(0);
    t.timestamp('updated_at').notNullable().defaultTo(knex.raw('CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP'));
    t.index(['contract_id']);
    t.index(['status']);
  });
  await knex.raw('ALTER TABLE document_texts ADD FULLTEXT INDEX ft_document_texts (content)');
  // Queue every existing version for extraction.
  await knex.raw("INSERT INTO document_texts (version_id, contract_id, status) SELECT id, contract_id, 'pending' FROM document_versions");

  // ---- multi-factor authentication (FR-1.3)
  await knex.schema.alterTable('users', (t) => {
    t.string('mfa_secret_enc', 255).nullable();
    t.string('mfa_pending_secret_enc', 255).nullable();
    t.timestamp('mfa_enabled_at').nullable();
    t.bigInteger('mfa_last_counter').nullable(); // stops a code being used twice
  });
  await knex.schema.createTable('mfa_recovery_codes', (t) => {
    t.increments('id');
    t.integer('user_id').unsigned().notNullable().references('id').inTable('users').onDelete('CASCADE');
    t.string('code_hash', 64).notNullable();
    t.timestamp('used_at').nullable();
    t.index(['user_id']);
  });

  // ---- bulk import history (FR-9)
  await knex.schema.createTable('import_jobs', (t) => {
    t.increments('id');
    t.integer('created_by').unsigned().notNullable().references('id').inTable('users');
    t.string('file_name', 255).notNullable();
    t.integer('total_rows').unsigned().notNullable();
    t.integer('imported_rows').unsigned().notNullable();
    t.integer('failed_rows').unsigned().notNullable();
    t.integer('files_attached').unsigned().notNullable().defaultTo(0);
    t.json('report').notNullable(); // [{ row, status, contractId?, errors[] }]
    t.timestamp('created_at').notNullable().defaultTo(knex.fn.now());
  });
}

export async function down(knex: Knex): Promise<void> {
  await knex.schema.dropTableIfExists('import_jobs');
  await knex.schema.dropTableIfExists('mfa_recovery_codes');
  await knex.schema.alterTable('users', (t) => {
    t.dropColumn('mfa_secret_enc');
    t.dropColumn('mfa_pending_secret_enc');
    t.dropColumn('mfa_enabled_at');
    t.dropColumn('mfa_last_counter');
  });
  await knex.schema.dropTableIfExists('document_texts');
  await knex.schema.alterTable('contract_types', (t) => t.dropColumn('retention_years'));
  await knex.schema.alterTable('contracts', (t) => {
    t.dropForeign(['deleted_by']);
    t.dropIndex(['updated_at']);
    t.dropColumn('legal_hold');
    t.dropColumn('legal_hold_reason');
    t.dropColumn('deleted_by');
    t.dropColumn('delete_reason');
  });
}
