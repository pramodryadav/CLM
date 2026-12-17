import { db } from './knex';
import { migrateLatest, migrateRollback } from './migrate';
import { seed, seedRecommendedDefaults } from './seed';
import { env } from '../config/env';

async function main() {
  const cmd = process.argv[2];
  if (cmd === 'migrate') {
    const [batch, files] = await migrateLatest(db);
    console.log(files.length ? `Batch ${batch}: ${files.join(', ')}` : 'Already up to date');
  } else if (cmd === 'rollback') {
    const [batch, files] = await migrateRollback(db);
    console.log(`Rolled back batch ${batch}: ${files.join(', ') || 'nothing'}`);
  } else if (cmd === 'seed') {
    const { adminCreated } = await seed(db);
    console.log(adminCreated ? `Created admin ${env.ADMIN_EMAIL}` : 'Admin already exists; contract types ensured');
    const d = await seedRecommendedDefaults(db);
    console.log(d.applied ? `Recommended defaults applied: ${d.rules} approval rules, retention set on ${d.retention} contract types` : 'Recommended defaults were applied before; left unchanged');
  } else {
    console.error('Usage: cli.ts <migrate|rollback|seed>');
    process.exitCode = 1;
  }
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => db.destroy());
