import type { Knex } from 'knex';

export async function up(knex: Knex): Promise<void> {
  await knex.schema.createTable('audit_log', (t) => {
    t.bigIncrements('id');
    t.integer('user_id').unsigned().nullable(); // no FK: log must outlive users
    t.string('user_email', 255).nullable();
    t.string('action', 80).notNullable();
    t.string('entity_type', 50).nullable();
    t.string('entity_id', 50).nullable();
    t.json('details').nullable();
    t.string('ip_address', 64).nullable();
    t.timestamp('created_at', { precision: 3 }).notNullable().defaultTo(knex.raw('CURRENT_TIMESTAMP(3)'));
    t.index(['created_at']);
    t.index(['entity_type', 'entity_id']);
    t.index(['user_id']);
    t.index(['action']);
  });

  // Insert-only: the database itself rejects edits and deletes (BRD FR-10.2).
  await knex.raw(`
    CREATE TRIGGER audit_log_no_update BEFORE UPDATE ON audit_log
    FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'audit_log is insert-only'
  `);
  await knex.raw(`
    CREATE TRIGGER audit_log_no_delete BEFORE DELETE ON audit_log
    FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'audit_log is insert-only'
  `);
}

export async function down(knex: Knex): Promise<void> {
  await knex.raw('DROP TRIGGER IF EXISTS audit_log_no_update');
  await knex.raw('DROP TRIGGER IF EXISTS audit_log_no_delete');
  await knex.schema.dropTableIfExists('audit_log');
}
