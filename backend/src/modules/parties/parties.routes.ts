import { Router } from 'express';
import { z } from 'zod';
import { db } from '../../db/knex';
import { conflict, notFound } from '../../lib/errors';
import { idParam, likeEscape, pageQuery, pageResult, parse } from '../../lib/http';
import { authenticate, requirePermission } from '../../middleware/auth';
import { auditFor, writeAudit } from '../audit/audit.service';
import { visibleContracts } from '../contracts/visibility';

export const partiesRouter = Router();
partiesRouter.use(authenticate);

/** Lowercase, strip punctuation and common company suffixes so "Acme, Inc." matches "ACME Inc". */
export function normalizeName(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .split(/\s+/)
    .filter((w) => w && !['inc', 'llc', 'ltd', 'limited', 'corp', 'corporation', 'co', 'gmbh', 'plc', 'the'].includes(w))
    .join(' ');
}

async function findDuplicates(name: string, excludeId?: number) {
  const n = normalizeName(name);
  if (!n) return [];
  const q = db('parties')
    .whereNull('deleted_at')
    .where((b) => {
      b.where('name_normalized', n);
      if (n.length >= 4) {
        b.orWhere('name_normalized', 'like', `%${likeEscape(n)}%`);
        b.orWhereRaw("CHAR_LENGTH(name_normalized) >= 4 AND ? LIKE CONCAT('%', name_normalized, '%')", [n]);
      }
    })
    .limit(5)
    .select('id', 'name');
  if (excludeId) q.whereNot({ id: excludeId });
  return q;
}

const partyFields = {
  name: z.string().trim().min(1).max(255),
  address: z.string().trim().max(500).nullish(),
  registrationId: z.string().trim().max(100).nullish(),
  notes: z.string().trim().max(5000).nullish(),
};
const createSchema = z.object({ ...partyFields, confirmDuplicate: z.boolean().optional() });
const updateSchema = z.object(partyFields).partial();
const contactSchema = z.object({
  name: z.string().trim().min(1).max(200),
  email: z.string().trim().email().max(255).nullish().or(z.literal('')),
  phone: z.string().trim().max(50).nullish(),
  jobTitle: z.string().trim().max(200).nullish(),
});

const partyRow = (id: number) =>
  db('parties').where({ id }).whereNull('deleted_at').first('id', 'name', 'address', 'registration_id', 'notes', 'created_at', 'updated_at');

partiesRouter.get('/', async (req, res) => {
  const { page, pageSize } = parse(pageQuery, req.query);
  const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';

  const base = db('parties as p').whereNull('p.deleted_at');
  if (q) {
    const like = `%${likeEscape(q)}%`;
    base.where((b) => b.where('p.name', 'like', like).orWhere('p.registration_id', 'like', like));
  }
  const [{ total }] = await base.clone().count({ total: '*' });
  const items = await base
    .clone()
    .select('p.id', 'p.name', 'p.registration_id', 'p.address')
    .select(visibleContracts(req.user!).whereRaw('c.party_id = p.id').count('*').as('contract_count'))
    .orderBy('p.name')
    .limit(pageSize)
    .offset((page - 1) * pageSize);

  res.json(pageResult(items, Number(total), page, pageSize));
});

partiesRouter.get('/check-duplicate', async (req, res) => {
  const name = typeof req.query.name === 'string' ? req.query.name : '';
  res.json({ duplicates: await findDuplicates(name) });
});

partiesRouter.get('/:id', async (req, res) => {
  const id = idParam(req);
  const party = await partyRow(id);
  if (!party) throw notFound('Counterparty');

  const [contacts, contracts] = await Promise.all([
    db('party_contacts').where({ party_id: id }).orderBy('name').select('id', 'name', 'email', 'phone', 'job_title'),
    visibleContracts(req.user!)
      .where('c.party_id', id)
      .join('contract_types as t', 't.id', 'c.contract_type_id')
      .orderBy('c.updated_at', 'desc')
      .select('c.id', 'c.reference_number', 'c.title', 'c.status', 'c.end_date', 't.name as type_name'),
  ]);
  res.json({ ...party, contacts, contracts });
});

partiesRouter.post('/', requirePermission('party:write'), async (req, res) => {
  const body = parse(createSchema, req.body);
  if (!body.confirmDuplicate) {
    const duplicates = await findDuplicates(body.name);
    if (duplicates.length) {
      throw conflict('A similar counterparty already exists', { code: 'POSSIBLE_DUPLICATE', duplicates });
    }
  }
  const id = await db.transaction(async (trx) => {
    const [newId] = await trx('parties').insert({
      name: body.name,
      name_normalized: normalizeName(body.name),
      address: body.address ?? null,
      registration_id: body.registrationId ?? null,
      notes: body.notes ?? null,
      created_by: req.user!.id,
    });
    await writeAudit(trx, auditFor(req, { action: 'party.create', entityType: 'party', entityId: newId, details: { name: body.name } }));
    return newId;
  });
  res.status(201).json(await partyRow(id));
});

partiesRouter.patch('/:id', requirePermission('party:write'), async (req, res) => {
  const id = idParam(req);
  const body = parse(updateSchema, req.body);
  if (!(await partyRow(id))) throw notFound('Counterparty');

  const update: Record<string, unknown> = {};
  if (body.name !== undefined) {
    update.name = body.name;
    update.name_normalized = normalizeName(body.name);
  }
  if (body.address !== undefined) update.address = body.address;
  if (body.registrationId !== undefined) update.registration_id = body.registrationId;
  if (body.notes !== undefined) update.notes = body.notes;

  if (Object.keys(update).length) {
    await db.transaction(async (trx) => {
      await trx('parties').where({ id }).update(update);
      await writeAudit(trx, auditFor(req, { action: 'party.update', entityType: 'party', entityId: id, details: { fields: Object.keys(body) } }));
    });
  }
  res.json(await partyRow(id));
});

partiesRouter.post('/:id/contacts', requirePermission('party:write'), async (req, res) => {
  const id = idParam(req);
  const body = parse(contactSchema, req.body);
  if (!(await partyRow(id))) throw notFound('Counterparty');
  const contactId = await db.transaction(async (trx) => {
    const [newId] = await trx('party_contacts').insert({
      party_id: id,
      name: body.name,
      email: body.email || null,
      phone: body.phone ?? null,
      job_title: body.jobTitle ?? null,
    });
    await writeAudit(trx, auditFor(req, { action: 'party.contact_add', entityType: 'party', entityId: id, details: { contactId: newId } }));
    return newId;
  });
  res.status(201).json(await db('party_contacts').where({ id: contactId }).first('id', 'name', 'email', 'phone', 'job_title'));
});

partiesRouter.patch('/:id/contacts/:contactId', requirePermission('party:write'), async (req, res) => {
  const id = idParam(req);
  const contactId = idParam(req, 'contactId');
  const body = parse(contactSchema.partial(), req.body);
  const existing = await db('party_contacts').where({ id: contactId, party_id: id }).first();
  if (!existing) throw notFound('Contact');
  const update: Record<string, unknown> = {};
  if (body.name !== undefined) update.name = body.name;
  if (body.email !== undefined) update.email = body.email || null;
  if (body.phone !== undefined) update.phone = body.phone;
  if (body.jobTitle !== undefined) update.job_title = body.jobTitle;
  if (Object.keys(update).length) {
    await db.transaction(async (trx) => {
      await trx('party_contacts').where({ id: contactId }).update(update);
      await writeAudit(trx, auditFor(req, { action: 'party.contact_update', entityType: 'party', entityId: id, details: { contactId } }));
    });
  }
  res.json(await db('party_contacts').where({ id: contactId }).first('id', 'name', 'email', 'phone', 'job_title'));
});

partiesRouter.delete('/:id/contacts/:contactId', requirePermission('party:write'), async (req, res) => {
  const id = idParam(req);
  const contactId = idParam(req, 'contactId');
  const existing = await db('party_contacts').where({ id: contactId, party_id: id }).first();
  if (!existing) throw notFound('Contact');
  await db.transaction(async (trx) => {
    await trx('party_contacts').where({ id: contactId }).delete();
    await writeAudit(trx, auditFor(req, { action: 'party.contact_remove', entityType: 'party', entityId: id, details: { contactId, name: existing.name } }));
  });
  res.status(204).end();
});
