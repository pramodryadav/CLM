/**
 * Load check for NFR-3 (list and search under 2 seconds with 50,000 contracts).
 *
 *   docker exec clm-mvp-mysql mysql -uroot -prootpass -e "CREATE DATABASE clm_perf; GRANT ALL ON clm_perf.* TO 'clm'@'%'"
 *   DB_NAME=clm_perf npx tsx scripts/perf.ts [contracts=50000]
 *
 * Refuses to run against a database that is not named *_perf, because it inserts bulk test data.
 */
import bcrypt from 'bcryptjs';
import request from 'supertest';

async function main() {
  const dbName = process.env.DB_NAME ?? '';
  if (!dbName.endsWith('_perf')) throw new Error('Set DB_NAME to a scratch database ending in _perf');
  process.env.SCHEDULER_ENABLED = 'false';
  process.env.API_RATE_LIMIT_PER_MIN = '1000000';

  const { db } = await import('../src/db/knex');
  const { migrateLatest } = await import('../src/db/migrate');
  const { seed } = await import('../src/db/seed');
  const { createApp } = await import('../src/app');
  const total = Number(process.argv[2] ?? 50_000);

  await migrateLatest(db);
  await seed(db);

  // ---- data
  const [{ n }] = await db('contracts').count({ n: '*' });
  if (Number(n) < total) {
    console.log(`Generating ${total - Number(n)} contracts ...`);
    const hash = await bcrypt.hash('Perf-Password-123', 4);
    const roles = ['legal', 'requester', 'requester', 'requester', 'approver', 'viewer'];
    for (let i = 0; i < 60; i++) {
      await db('users').insert({ email: `perf${i}@perf.test`, name: `Perf User ${i}`, role: roles[i % roles.length], password_hash: hash }).onConflict('email').ignore();
    }
    const userIds = (await db('users').pluck('id')) as number[];
    const types = (await db('contract_types').pluck('id')) as number[];
    const words = ['supply', 'services', 'licence', 'hosting', 'consulting', 'maintenance', 'logistics', 'marketing', 'research', 'support', 'facilities', 'software'];
    const parties: number[] = [];
    for (let i = 0; i < 2000; i += 500) {
      const batch = Array.from({ length: 500 }, (_, j) => ({ name: `Perf Company ${i + j} ${words[(i + j) % words.length]}`, name_normalized: `perf company ${i + j} ${words[(i + j) % words.length]}` }));
      await db('parties').insert(batch);
    }
    parties.push(...((await db('parties').pluck('id')) as number[]));
    const statuses = ['draft', 'in_review', 'approved', 'signed', 'active', 'active', 'active', 'active', 'expired', 'terminated'];
    const day = (offset: number) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);
    const start = Number(n);
    for (let i = start; i < total; i += 1000) {
      const rows = Array.from({ length: Math.min(1000, total - i) }, (_, j) => {
        const k = i + j;
        const end = (k % 900) - 200;
        const notice = k % 3 === 0 ? 30 : k % 3 === 1 ? 60 : null;
        return {
          reference_number: `PERF-${String(k).padStart(6, '0')}`,
          title: `${words[k % words.length]} agreement ${k} ${words[(k * 7) % words.length]}`,
          contract_type_id: types[k % types.length],
          status: statuses[k % statuses.length],
          party_id: parties[k % parties.length],
          business_owner_id: userIds[k % userIds.length],
          legal_owner_id: k % 2 ? userIds[(k + 3) % userIds.length] : null,
          start_date: day(end - 365),
          end_date: day(end),
          notice_period_days: notice,
          notice_deadline: notice === null ? null : day(end - notice),
          value: (k % 500) * 1000 + 99.5,
          currency: k % 10 === 0 ? 'EUR' : 'USD',
          description: `Generated contract number ${k} covering ${words[(k * 3) % words.length]} and ${words[(k * 5) % words.length]}.`,
          is_restricted: k % 25 === 0,
          created_by: userIds[k % userIds.length],
        };
      });
      await db('contracts').insert(rows);
      process.stdout.write(`\r  ${Math.min(i + 1000, total)} / ${total}`);
    }
    // Searchable document text for every 5th contract.
    const sample = (await db('contracts').whereRaw('id % 5 = 0').pluck('id')) as number[];
    for (let i = 0; i < sample.length; i += 1000) {
      const ids = sample.slice(i, i + 1000);
      const docIds: number[] = [];
      for (const cid of ids) docIds.push(((await db('documents').insert({ contract_id: cid, name: 'Agreement', created_by: userIds[0] })) as number[])[0]);
      const versions = ids.map((cid, j) => ({ document_id: docIds[j], contract_id: cid, version_number: 1, original_name: 'agreement.pdf', storage_key: `perf/${cid}`, mime_type: 'application/pdf', size_bytes: 1000, sha256: '0'.repeat(64), uploaded_by: userIds[0] }));
      await db('document_versions').insert(versions);
      const vids = (await db('document_versions').whereIn('contract_id', ids).select('id', 'contract_id')) as Array<{ id: number; contractId: number }>;
      await db('document_texts').insert(vids.map((v) => ({ version_id: v.id, contract_id: v.contractId, status: 'done', content: `Clause ${v.contractId}: limitation of liability, indemnification and governing law. ${words[v.contractId % words.length]} obligations apply. Termination for convenience on ninety days notice.`.repeat(20) })));
    }
    console.log(`\n  + ${sample.length} documents with text`);
  }

  // ---- measure
  const app = createApp();
  const tokenFor = async (email: string, password: string) => (await request(app).post('/api/auth/login').send({ email, password })).body.accessToken as string;
  const adminToken = await tokenFor(process.env.ADMIN_EMAIL ?? 'admin@example.com', process.env.ADMIN_PASSWORD ?? 'ChangeMe-Admin-123');
  const requesterToken = await tokenFor('perf1@perf.test', 'Perf-Password-123');

  const cases: Array<[string, string, string]> = [
    ['admin', 'List, default sort (updated)', '/api/contracts'],
    ['requester', 'List as requester (restricted filter applied)', '/api/contracts'],
    ['requester', 'Sort by end date', '/api/contracts?sort=endDate&dir=asc'],
    ['requester', 'Last page', '/api/contracts?page=400'],
    ['requester', 'Search title words', '/api/contracts?q=hosting%20licence'],
    ['requester', 'Search reference', '/api/contracts?q=PERF-012345'],
    ['requester', 'Search inside documents', '/api/contracts?q=indemnification'],
    ['requester', 'Filter status + end date range', `/api/contracts?status=active&endFrom=2027-01-01&endTo=2027-06-30`],
    ['requester', 'Filter value range + type', '/api/contracts?valueMin=100000&valueMax=200000&typeId=2'],
    ['requester', 'Dashboard', '/api/dashboard'],
    ['requester', 'Counterparty list', '/api/parties?q=perf%20company%201'],
    ['requester', 'Value report by counterparty', '/api/reports/value-summary?groupBy=party'],
    ['admin', 'Audit log', '/api/audit'],
    ['admin', 'CSV export, 1 status (~20k rows)', '/api/exports/contracts.csv?status=active'],
  ];

  console.log(`\n${'Endpoint'.padEnd(52)} median   worst   rows`);
  const results: Array<{ name: string; median: number; worst: number }> = [];
  for (const [who, name, url] of cases) {
    const token = who === 'admin' ? adminToken : requesterToken;
    const times: number[] = [];
    let info = '';
    for (let i = 0; i < 5; i++) {
      const t = performance.now();
      const res = await request(app).get(url).set('Authorization', `Bearer ${token}`);
      times.push(performance.now() - t);
      if (res.status !== 200) throw new Error(`${url} -> ${res.status} ${JSON.stringify(res.body).slice(0, 200)}`);
      info = res.body?.total !== undefined ? String(res.body.total) : res.headers['content-type']?.includes('csv') ? `${(res.text.match(/\n/g) ?? []).length - 1}` : '';
    }
    times.sort((a, b) => a - b);
    results.push({ name, median: times[2], worst: times[4] });
    console.log(`${name.padEnd(52)} ${String(Math.round(times[2])).padStart(5)} ms ${String(Math.round(times[4])).padStart(5)} ms  ${info}`);
  }
  const slow = results.filter((r) => !r.name.startsWith('CSV') && r.worst > 2000);
  console.log(slow.length ? `\nOver 2 s: ${slow.map((s) => s.name).join(', ')}` : '\nAll list, search and dashboard requests are under 2 s.');
  await db.destroy();
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
