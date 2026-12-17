import { Router } from 'express';
import { z } from 'zod';
import { db } from '../../db/knex';
import { likeEscape, pageQuery, pageResult, parse } from '../../lib/http';
import type { Actor } from '../../lib/permissions';
import { authenticate, requirePermission } from '../../middleware/auth';
import { grantsAccess } from '../contracts/visibility';

export const auditRouter = Router();
auditRouter.use(authenticate, requirePermission('audit:read'));

const empty = (v: unknown) => (v === '' ? undefined : v);
export const auditFilterSchema = z.object({
  action: z.preprocess(empty, z.string().max(80).optional()),
  userId: z.preprocess(empty, z.coerce.number().int().positive().optional()),
  entityType: z.preprocess(empty, z.string().max(50).optional()),
  entityId: z.preprocess(empty, z.string().max(50).optional()),
  from: z.preprocess(empty, z.coerce.date().optional()),
  to: z.preprocess(empty, z.coerce.date().optional()),
});

/** Audit entries the actor may read, narrowed by the filters. Shared by the list and the CSV export. */
export function filteredAudit(actor: Actor, f: z.infer<typeof auditFilterSchema>) {
  const q = db('audit_log');
  if (actor.role !== 'admin') {
    // Entries about a restricted contract are hidden from anyone who could not open that contract.
    q.whereNotExists(function () {
      this.select(db.raw('1'))
        .from('contracts as c')
        .whereRaw("audit_log.entity_type = 'contract' AND CAST(audit_log.entity_id AS UNSIGNED) = c.id")
        .where('c.is_restricted', true)
        .whereNot(grantsAccess(actor));
    });
  }
  if (f.action) q.where('action', 'like', `${likeEscape(f.action)}%`);
  if (f.userId) q.where('user_id', f.userId);
  if (f.entityType) q.where('entity_type', f.entityType);
  if (f.entityId) q.where('entity_id', f.entityId);
  if (f.from) q.where('created_at', '>=', f.from);
  if (f.to) q.where('created_at', '<=', f.to);
  return q;
}

export const AUDIT_COLUMNS = ['id', 'user_id', 'user_email', 'action', 'entity_type', 'entity_id', 'details', 'ip_address', 'created_at'];

auditRouter.get('/', async (req, res) => {
  const f = parse(pageQuery.merge(auditFilterSchema), req.query);
  const q = filteredAudit(req.user!, f);
  const [{ total }] = await q.clone().count({ total: '*' });
  const items = await q
    .clone()
    .orderBy('id', 'desc')
    .limit(f.pageSize)
    .offset((f.page - 1) * f.pageSize)
    .select(AUDIT_COLUMNS);
  res.json(pageResult(items, Number(total), f.page, f.pageSize));
});
