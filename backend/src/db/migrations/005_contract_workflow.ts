import type { Knex } from 'knex';

export async function up(knex: Knex): Promise<void> {
  await knex.schema.alterTable('contracts', (t) => {
    t.boolean('auto_renew').notNullable().defaultTo(false);
    t.integer('renewal_term_months').unsigned().nullable();
    t.integer('notice_period_days').unsigned().nullable();
    t.date('notice_deadline').nullable().index(); // derived: end_date - notice_period_days
    t.boolean('is_restricted').notNullable().defaultTo(false);
    t.timestamp('status_changed_at').nullable();
  });

  await knex.schema.createTable('contract_status_history', (t) => {
    t.increments('id');
    t.integer('contract_id').unsigned().notNullable().references('id').inTable('contracts').onDelete('CASCADE');
    t.string('from_status', 20).nullable();
    t.string('to_status', 20).notNullable();
    t.integer('changed_by').unsigned().nullable().references('id').inTable('users'); // null = system
    t.text('comment').nullable();
    t.timestamp('created_at').notNullable().defaultTo(knex.fn.now());
    t.index(['contract_id']);
  });

  await knex.schema.createTable('contract_access', (t) => {
    t.integer('contract_id').unsigned().notNullable().references('id').inTable('contracts').onDelete('CASCADE');
    t.integer('user_id').unsigned().notNullable().references('id').inTable('users').onDelete('CASCADE');
    t.integer('granted_by').unsigned().nullable().references('id').inTable('users');
    t.timestamp('created_at').notNullable().defaultTo(knex.fn.now());
    t.primary(['contract_id', 'user_id']);
  });

  // Extra people who receive deadline reminders besides the owners.
  await knex.schema.createTable('contract_watchers', (t) => {
    t.integer('contract_id').unsigned().notNullable().references('id').inTable('contracts').onDelete('CASCADE');
    t.integer('user_id').unsigned().notNullable().references('id').inTable('users').onDelete('CASCADE');
    t.primary(['contract_id', 'user_id']);
  });

  // source is the amendment / renewal / child; target is the parent. "related" is symmetric.
  await knex.schema.createTable('contract_links', (t) => {
    t.increments('id');
    t.integer('source_contract_id').unsigned().notNullable().references('id').inTable('contracts').onDelete('CASCADE');
    t.integer('target_contract_id').unsigned().notNullable().references('id').inTable('contracts').onDelete('CASCADE');
    t.enu('link_type', ['amendment_of', 'renewal_of', 'child_of', 'related']).notNullable();
    t.integer('created_by').unsigned().nullable().references('id').inTable('users');
    t.timestamp('created_at').notNullable().defaultTo(knex.fn.now());
    t.unique(['source_contract_id', 'target_contract_id']);
    t.index(['target_contract_id']);
  });

  await knex.schema.createTable('comments', (t) => {
    t.increments('id');
    t.integer('contract_id').unsigned().notNullable().references('id').inTable('contracts').onDelete('CASCADE');
    t.integer('user_id').unsigned().notNullable().references('id').inTable('users');
    t.text('body').notNullable();
    t.timestamp('created_at').notNullable().defaultTo(knex.fn.now());
    t.index(['contract_id']);
  });

  await knex.schema.createTable('settings', (t) => {
    t.string('key', 100).primary();
    t.json('value').notNullable();
    t.timestamp('updated_at').notNullable().defaultTo(knex.raw('CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP'));
  });
}

export async function down(knex: Knex): Promise<void> {
  await knex.schema.dropTableIfExists('settings');
  await knex.schema.dropTableIfExists('comments');
  await knex.schema.dropTableIfExists('contract_links');
  await knex.schema.dropTableIfExists('contract_watchers');
  await knex.schema.dropTableIfExists('contract_access');
  await knex.schema.dropTableIfExists('contract_status_history');
  await knex.schema.alterTable('contracts', (t) => {
    t.dropColumn('auto_renew');
    t.dropColumn('renewal_term_months');
    t.dropColumn('notice_period_days');
    t.dropColumn('notice_deadline');
    t.dropColumn('is_restricted');
    t.dropColumn('status_changed_at');
  });
}
