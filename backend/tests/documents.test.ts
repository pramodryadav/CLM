import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { actor, app, createContract, createParty, db, DOCX, PDF, setupBase } from './helpers';

beforeAll(setupBase);
afterAll(() => db.destroy());

const upload = (auth: Record<string, string>, contractId: number, file: Buffer, filename: string, fields: Record<string, string> = {}) => {
  const req = request(app).post(`/api/contracts/${contractId}/documents`).set(auth);
  for (const [k, v] of Object.entries(fields)) req.field(k, v);
  return req.attach('file', file, filename);
};

describe('documents and versions', () => {
  it('creates version 1, then new versions of the same document, and keeps old versions', async () => {
    const legal = await actor('legal');
    const c = await createContract(legal.auth);
    const id = c.body.id;

    const v1 = await upload(legal.auth, id, PDF, 'Master Agreement.pdf');
    expect(v1.status).toBe(201);
    expect(v1.body.versionNumber).toBe(1);

    const v2 = await upload(legal.auth, id, Buffer.concat([PDF, Buffer.from('edit')]), 'Master Agreement v2.pdf', { documentId: String(v1.body.documentId) });
    expect(v2.status).toBe(201);
    expect(v2.body.versionNumber).toBe(2);
    expect(v2.body.documentId).toBe(v1.body.documentId);

    const other = await upload(legal.auth, id, DOCX, 'Side letter.docx', { name: 'Side letter' });
    expect(other.body.versionNumber).toBe(1);
    expect(other.body.documentId).not.toBe(v1.body.documentId);

    const detail = await request(app).get(`/api/contracts/${id}`).set(legal.auth);
    expect(detail.body.documents).toHaveLength(2);
    const master = detail.body.documents.find((d: { id: number }) => d.id === v1.body.documentId);
    expect(master.versions.map((v: { versionNumber: number }) => v.versionNumber)).toEqual([2, 1]);
    expect(master.versions[0]).not.toHaveProperty('storageKey'); // internal paths are not exposed
  });

  it('rejects wrong types, mismatched content, empty files and missing files', async () => {
    const legal = await actor('legal');
    const id = (await createContract(legal.auth)).body.id;
    expect((await upload(legal.auth, id, Buffer.from('MZ binary'), 'evil.exe')).status).toBe(400);
    expect((await upload(legal.auth, id, Buffer.from('<html>not a pdf</html>'), 'fake.pdf')).status).toBe(400);
    expect((await upload(legal.auth, id, Buffer.alloc(0), 'empty.pdf')).status).toBe(400);
    expect((await request(app).post(`/api/contracts/${id}/documents`).set(legal.auth)).status).toBe(400);
  });

  it('only lets people who can edit the contract upload', async () => {
    const legal = await actor('legal');
    const viewer = await actor('viewer');
    const r1 = await actor('requester');
    const r2 = await actor('requester');
    const party = await createParty(legal.auth);
    const mine = (await createContract(r1.auth, { partyId: party.id })).body.id;

    expect((await upload(viewer.auth, mine, PDF, 'a.pdf')).status).toBe(403);
    expect((await upload(r2.auth, mine, PDF, 'a.pdf')).status).toBe(403);
    expect((await upload(r1.auth, mine, PDF, 'a.pdf')).status).toBe(201);
  });

  it('downloads the exact bytes with safe headers and writes an audit entry', async () => {
    const legal = await actor('legal');
    const viewer = await actor('viewer');
    const id = (await createContract(legal.auth)).body.id;
    await upload(legal.auth, id, PDF, 'Contract "final".pdf').expect(201);
    const detail = await request(app).get(`/api/contracts/${id}`).set(legal.auth);
    const versionId = detail.body.documents[0].versions[0].id;

    const res = await request(app).get(`/api/document-versions/${versionId}/download`).set(viewer.auth).buffer(true).parse((r, cb) => {
      const chunks: Buffer[] = [];
      r.on('data', (c: Buffer) => chunks.push(c));
      r.on('end', () => cb(null, Buffer.concat(chunks)));
    });
    expect(res.status).toBe(200);
    expect(Buffer.compare(res.body as Buffer, PDF)).toBe(0);
    expect(res.headers['content-type']).toBe('application/pdf');
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['content-disposition']).toMatch(/^attachment;/);
    expect(res.headers['cache-control']).toContain('no-store');

    const log = await db('audit_log').where({ action: 'document.download', user_id: viewer.id, entity_id: String(id) }).first();
    expect(log).toBeTruthy();

    const anon = await request(app).get(`/api/document-versions/${versionId}/download`);
    expect(anon.status).toBe(401);
  });

  it('keeps exactly one executed copy per contract, and only legal/admin can set it', async () => {
    const legal = await actor('legal');
    const requester = await actor('requester');
    const party = await createParty(legal.auth);
    const c = await createContract(requester.auth, { partyId: party.id });
    const id = c.body.id;
    const a = await upload(requester.auth, id, PDF, 'draft.pdf');
    const b = await upload(requester.auth, id, PDF, 'signed.pdf', { name: 'Signed copy' });
    const detail = await request(app).get(`/api/contracts/${id}`).set(legal.auth);
    const versionIds = detail.body.documents.flatMap((d: { versions: { id: number }[] }) => d.versions.map((v) => v.id));
    expect(versionIds).toHaveLength(2);
    expect(a.status).toBe(201);
    expect(b.status).toBe(201);

    expect((await request(app).put(`/api/document-versions/${versionIds[0]}/executed`).set(requester.auth)).status).toBe(403);
    await request(app).put(`/api/document-versions/${versionIds[0]}/executed`).set(legal.auth).expect(200);
    await request(app).put(`/api/document-versions/${versionIds[1]}/executed`).set(legal.auth).expect(200);

    const after = await request(app).get(`/api/contracts/${id}`).set(legal.auth);
    const executed = after.body.documents.flatMap((d: { versions: { id: number; isExecuted: boolean }[] }) => d.versions).filter((v: { isExecuted: boolean }) => v.isExecuted);
    expect(executed).toHaveLength(1);
    expect(executed[0].id).toBe(versionIds[1]);
  });

  it('returns 404 for unknown versions', async () => {
    const legal = await actor('legal');
    expect((await request(app).get('/api/document-versions/99999999/download').set(legal.auth)).status).toBe(404);
  });
});
