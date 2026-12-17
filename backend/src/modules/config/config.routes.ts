import { Router } from 'express';
import type { Knex } from 'knex';
import { z } from 'zod';
import { db } from '../../db/knex';
import { conflict, notFound } from '../../lib/errors';
import { idParam, parse } from '../../lib/http';
import { authenticate, requirePermission } from '../../middleware/auth';
import { auditFor, writeAudit } from '../audit/audit.service';

/**
 * Admin-managed reference lists with the same shape: contract types and legal entities.
 * Rows are deactivated rather than deleted so existing contracts keep their references.
 */
function referenceList(table: 'contract_types' | 'legal_entities', entityType: string) {
  const router = Router();
  const isTypes = table === 'contract_types';
  const retention = z.number().int().min(1).max(100).nullable();
  const schema = z.object({ name: z.string().trim().min(1).max(isTypes ? 100 : 200), ...(isTypes ? { retentionYears: retention.optional() } : {}) }).strict();
  const patchSchema = z.object({ name: z.string().trim().min(1).max(isTypes ? 100 : 200), isActive: z.boolean(), ...(isTypes ? { retentionYears: retention } : {}) }).partial().strict();
  const cols = isTypes ? ['id', 'name', 'is_active', 'retention_years'] : ['id', 'name', 'is_active'];

  router.get('/', async (req, res) => {
    const includeInactive = req.query.includeInactive === 'true' && req.user!.role === 'admin';
    const q: Knex.QueryBuilder = db(table).orderBy('name').select(cols);
    if (!includeInactive) q.where({ is_active: true });
    res.json({ items: await q });
  });

  router.post('/', requirePermission('config:manage'), async (req, res) => {
    const body = parse(schema, req.body) as { name: string; retentionYears?: number | null };
    const name = body.name;
    if (await db(table).where({ name }).first()) throw conflict('That name already exists');
    const id = await db.transaction(async (trx) => {
      const [newId] = await trx(table).insert({ name, ...(isTypes && body.retentionYears !== undefined ? { retention_years: body.retentionYears } : {}) });
      await writeAudit(trx, auditFor(req, { action: `${entityType}.create`, entityType, entityId: newId, details: { name } }));
      return newId;
    });
    res.status(201).json(await db(table).where({ id }).first(cols));
  });

  router.patch('/:id', requirePermission('config:manage'), async (req, res) => {
    const id = idParam(req);
    const body = parse(patchSchema, req.body) as { name?: string; isActive?: boolean; retentionYears?: number | null };
    if (!(await db(table).where({ id }).first())) throw notFound(entityType);
    if (body.name && (await db(table).where({ name: body.name }).whereNot({ id }).first())) {
      throw conflict('That name already exists');
    }
    const update: Record<string, unknown> = {};
    if (body.name !== undefined) update.name = body.name;
    if (body.isActive !== undefined) update.is_active = body.isActive;
    if (isTypes && body.retentionYears !== undefined) update.retention_years = body.retentionYears;
    if (Object.keys(update).length) {
      await db.transaction(async (trx) => {
        await trx(table).where({ id }).update(update);
        await writeAudit(trx, auditFor(req, { action: `${entityType}.update`, entityType, entityId: id, details: { changes: update } }));
      });
    }
    res.json(await db(table).where({ id }).first(cols));
  });

  return router;
}

export const configRouter = Router();
configRouter.use(authenticate);
configRouter.use('/contract-types', referenceList('contract_types', 'contract_type'));
configRouter.use('/legal-entities', referenceList('legal_entities', 'legal_entity'));

configRouter.get('/tags', async (_req, res) => {
  res.json({ items: await db('tags').orderBy('name').select('id', 'name') });
});
