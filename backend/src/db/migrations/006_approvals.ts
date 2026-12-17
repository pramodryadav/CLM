import type { Knex } from 'knex';

const APPROVER_ROLES = ['admin', 'legal', 'approver'];

export async function up(knex: Knex): Promise<void> {
  await knex.schema.createTable('approval_rules', (t) => {
    t.increments('id');
    t.string('name', 150).notNullable();
    t.integer('contract_type_id').unsigned().nullable().references('id').inTable('contract_types'); // null = any type
    t.decimal('min_value', 18, 2).nullable();
    t.decimal('max_value', 18, 2).nullable();
    t.integer('priority').notNullable().defaultTo(0); // higher wins when several rules match
    t.boolean('is_active').notNullable().defaultTo(true);
    t.timestamp('created_at').notNullable().defaultTo(knex.fn.now());
    t.timestamp('updated_at').notNullable().defaultTo(knex.raw('CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP'));
  });

  // Steps sharing a step_order run in parallel; groups run in ascending order.
  await knex.schema.createTable('approval_rule_steps', (t) => {
    t.increments('id');
    t.integer('rule_id').unsigned().notNullable().references('id').inTable('approval_rules').onDelete('CASCADE');
    t.integer('step_order').unsigned().notNullable();
    t.integer('approver_user_id').unsigned().nullable().references('id').inTable('users');
    t.enu('approver_role', APPROVER_ROLES).nullable();
    t.index(['rule_id']);
  });

  await knex.schema.createTable('approval_requests', (t) => {
    t.increments('id');
    t.integer('contract_id').unsigned().notNullable().references('id').inTable('contracts').onDelete('CASCADE');
    t.enu('status', ['pending', 'approved', 'rejected', 'canceled']).notNullable().defaultTo('pending');
    t.integer('submitted_by').unsigned().notNullable().references('id').inTable('users');
    t.integer('rule_id').unsigned().nullable().references('id').inTable('approval_rules').onDelete('SET NULL');
    t.string('rule_name', 150).notNullable(); // snapshot, rules can change later
    t.timestamp('submitted_at').notNullable().defaultTo(knex.fn.now());
    t.timestamp('completed_at').nullable();
    t.index(['contract_id']);
    t.index(['status']);
  });

  await knex.schema.createTable('approval_steps', (t) => {
    t.increments('id');
    t.integer('request_id').unsigned().notNullable().references('id').inTable('approval_requests').onDelete('CASCADE');
    t.integer('step_order').unsigned().notNullable();
    t.integer('approver_user_id').unsigned().nullable().references('id').inTable('users');
    t.enu('approver_role', APPROVER_ROLES).nullable();
    t.enu('status', ['waiting', 'pending', 'approved', 'rejected', 'canceled']).notNullable().defaultTo('waiting');
    t.timestamp('activated_at').nullable();
    t.integer('decided_by').unsigned().nullable().references('id').inTable('users');
    t.enu('decided_via', ['direct', 'delegate', 'admin_override']).nullable();
    t.timestamp('decided_at').nullable();
    t.text('comment').nullable();
    t.timestamp('last_reminded_at').nullable();
    t.timestamp('escalated_at').nullable();
    t.index(['request_id']);
    t.index(['status']);
  });

  await knex.schema.createTable('delegations', (t) => {
    t.increments('id');
    t.integer('from_user_id').unsigned().notNullable().references('id').inTable('users').onDelete('CASCADE');
    t.integer('to_user_id').unsigned().notNullable().references('id').inTable('users').onDelete('CASCADE');
    t.date('starts_on').notNullable();
    t.date('ends_on').notNullable();
    t.timestamp('revoked_at').nullable();
    t.timestamp('created_at').notNullable().defaultTo(knex.fn.now());
    t.index(['to_user_id']);
    t.index(['from_user_id']);
  });
}

export async function down(knex: Knex): Promise<void> {
  await knex.schema.dropTableIfExists('delegations');
  await knex.schema.dropTableIfExists('approval_steps');
  await knex.schema.dropTableIfExists('approval_requests');
  await knex.schema.dropTableIfExists('approval_rule_steps');
  await knex.schema.dropTableIfExists('approval_rules');
}
