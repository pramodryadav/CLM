import { Router } from 'express';
import { z } from 'zod';
import { db } from '../../db/knex';
import { notFound } from '../../lib/errors';
import { idParam, pageQuery, pageResult, parse } from '../../lib/http';
import { authenticate } from '../../middleware/auth';

export const notificationsRouter = Router();
notificationsRouter.use(authenticate);

notificationsRouter.get('/', async (req, res) => {
  const { page, pageSize } = parse(pageQuery, req.query);
  const { unread } = parse(z.object({ unread: z.enum(['true', 'false']).optional() }), req.query);
  const q = db('notifications').where({ user_id: req.user!.id });
  if (unread === 'true') q.whereNull('read_at');
  const [{ total }] = await q.clone().count({ total: '*' });
  const items = await q
    .clone()
    .orderBy('id', 'desc')
    .limit(pageSize)
    .offset((page - 1) * pageSize)
    .select('id', 'type', 'title', 'body', 'link', 'contract_id', 'read_at', 'created_at');
  res.json(pageResult(items, Number(total), page, pageSize));
});

notificationsRouter.get('/unread-count', async (req, res) => {
  const [{ n }] = await db('notifications').where({ user_id: req.user!.id }).whereNull('read_at').count({ n: '*' });
  res.json({ count: Number(n) });
});

notificationsRouter.post('/read-all', async (req, res) => {
  await db('notifications').where({ user_id: req.user!.id }).whereNull('read_at').update({ read_at: new Date() });
  res.status(204).end();
});

notificationsRouter.post('/:id/read', async (req, res) => {
  const id = idParam(req);
  const updated = await db('notifications').where({ id, user_id: req.user!.id }).update({ read_at: db.fn.now() });
  if (!updated) throw notFound('Notification');
  res.status(204).end();
});
