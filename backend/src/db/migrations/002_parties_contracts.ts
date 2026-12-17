import type { Knex } from 'knex';

export async function up(knex: Knex): Promise<void> {
  await knex.schema.createTable('legal_entities', (t) => {
    t.increments('id');
    t.string('name', 200).notNullable().unique();
    t.boolean('is_active').notNullable().defaultTo(true);
    t.timestamp('created_at').notNullable().defaultTo(knex.fn.now());
  });

  await knex.schema.createTable('contract_types', (t) => {
    t.increments('id');
    t.string('name', 100).notNullable().unique();
    t.boolean('is_active').notNullable().defaultTo(true);
    t.timestamp('created_at').notNullable().defaultTo(knex.fn.now());
  });

  await knex.schema.createTable('parties', (t) => {
    t.increments('id');
    t.string('name', 255).notNullable();
    t.string('name_normalized', 255).notNullable().index();
    t.string('address', 500).nullable();
    t.string('registration_id', 100).nullable();
    t.text('notes').nullable();
    t.integer('created_by').unsigned().nullable().references('id').inTable('users');
    t.timestamp('created_at').notNullable().defaultTo(knex.fn.now());
    t.timestamp('updated_at').notNullable().defaultTo(knex.raw('CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP'));
    t.timestamp('deleted_at').nullable();
  });

  await knex.schema.createTable('party_contacts', (t) => {
    t.increments('id');
    t.integer('party_id').unsigned().notNullable().references('id').inTable('parties').onDelete('CASCADE');
    t.string('name', 200).notNullable();
    t.string('email', 255).nullable();
    t.string('phone', 50).nullable();
    t.string('job_title', 200).nullable();
    t.timestamp('created_at').notNullable().defaultTo(knex.fn.now());
    t.index(['party_id']);
  });

  await knex.schema.createTable('contracts', (t) => {
    t.increments('id');
    t.string('reference_number', 64).notNullable().unique();
    t.string('title', 300).notNullable();
    t.integer('contract_type_id').unsigned().notNullable().references('id').inTable('contract_types');
    t.enu('status', ['draft', 'in_review', 'approved', 'signed', 'active', 'expired', 'terminated'])
      .notNullable()
      .defaultTo('draft');
    t.integer('party_id').unsigned().notNullable().references('id').inTable('parties');
    t.integer('legal_entity_id').unsigned().nullable().references('id').inTable('legal_entities');
    t.integer('business_owner_id').unsigned().notNullable().references('id').inTable('users');
    t.integer('legal_owner_id').unsigned().nullable().references('id').inTable('users');
    t.date('start_date').nullable();
    t.date('end_date').nullable();
    t.date('executed_date').nullable();
    t.decimal('value', 18, 2).nullable();
    t.string('currency', 3).notNullable().defaultTo('USD');
    t.text('description').nullable();
    t.integer('created_by').unsigned().notNullable().references('id').inTable('users');
    t.timestamp('created_at').notNullable().defaultTo(knex.fn.now());
    t.timestamp('updated_at').notNullable().defaultTo(knex.raw('CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP'));
    t.timestamp('deleted_at').nullable();

    t.index(['status']);
    t.index(['end_date']);
    t.index(['party_id']);
    t.index(['business_owner_id']);
    t.index(['legal_owner_id']);
    t.index(['contract_type_id']);
  });
  await knex.raw('ALTER TABLE contracts ADD FULLTEXT INDEX ft_contracts (title, description)');

  await knex.schema.createTable('tags', (t) => {
    t.increments('id');
    t.string('name', 50).notNullable().unique();
  });

  await knex.schema.createTable('contract_tags', (t) => {
    t.integer('contract_id').unsigned().notNullable().references('id').inTable('contracts').onDelete('CASCADE');
    t.integer('tag_id').unsigned().notNullable().references('id').inTable('tags').onDelete('CASCADE');
    t.primary(['contract_id', 'tag_id']);
  });
}

export async function down(knex: Knex): Promise<void> {
  await knex.schema.dropTableIfExists('contract_tags');
  await knex.schema.dropTableIfExists('tags');
  await knex.schema.dropTableIfExists('contracts');
  await knex.schema.dropTableIfExists('party_contacts');
  await knex.schema.dropTableIfExists('parties');
  await knex.schema.dropTableIfExists('contract_types');
  await knex.schema.dropTableIfExists('legal_entities');
}
