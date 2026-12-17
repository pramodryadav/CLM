import type { Knex } from 'knex';

export async function up(knex: Knex): Promise<void> {
  await knex.schema.createTable('notifications', (t) => {
    t.increments('id');
    t.integer('user_id').unsigned().notNullable().references('id').inTable('users').onDelete('CASCADE');
    t.string('type', 50).notNullable();
    t.string('title', 300).notNullable();
    t.text('body').nullable();
    t.string('link', 255).nullable();
    t.integer('contract_id').unsigned().nullable().references('id').inTable('contracts').onDelete('CASCADE');
    t.string('dedupe_key', 150).nullable();
    t.timestamp('read_at').nullable();
    t.timestamp('created_at').notNullable().defaultTo(knex.fn.now());
    t.unique(['user_id', 'dedupe_key']); // NULL keys never collide
    t.index(['user_id', 'read_at']);
  });

  // Emails are queued in the same transaction as the event, then sent by a job with retries.
  await knex.schema.createTable('email_outbox', (t) => {
    t.increments('id');
    t.string('to_email', 255).notNullable();
    t.string('subject', 300).notNullable();
    t.text('body_text').notNullable();
    t.enu('status', ['pending', 'sending', 'sent', 'failed']).notNullable().defaultTo('pending');
    t.integer('attempts').unsigned().notNullable().defaultTo(0);
    t.timestamp('next_attempt_at').notNullable().defaultTo(knex.fn.now());
    t.timestamp('claimed_at').nullable();
    t.string('last_error', 500).nullable();
    t.timestamp('created_at').notNullable().defaultTo(knex.fn.now());
    t.timestamp('sent_at').nullable();
    t.index(['status', 'next_attempt_at']);
  });

  // One row per reminder already sent, so reruns and restarts never duplicate a reminder.
  await knex.schema.createTable('reminder_log', (t) => {
    t.increments('id');
    t.integer('contract_id').unsigned().notNullable().references('id').inTable('contracts').onDelete('CASCADE');
    t.enu('kind', ['notice', 'end', 'notice_missed']).notNullable();
    t.integer('days_before').unsigned().notNullable();
    t.date('target_date').notNullable();
    t.timestamp('sent_at').notNullable().defaultTo(knex.fn.now());
    t.unique(['contract_id', 'kind', 'days_before', 'target_date']);
  });

  // Lease so only one app instance runs scheduled work at a time.
  await knex.schema.createTable('job_locks', (t) => {
    t.string('name', 100).primary();
    t.timestamp('locked_until').notNullable();
  });
}

export async function down(knex: Knex): Promise<void> {
  await knex.schema.dropTableIfExists('job_locks');
  await knex.schema.dropTableIfExists('reminder_log');
  await knex.schema.dropTableIfExists('email_outbox');
  await knex.schema.dropTableIfExists('notifications');
}
