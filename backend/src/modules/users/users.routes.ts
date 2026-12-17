import { Router } from 'express';
import { z } from 'zod';
import { db } from '../../db/knex';
import { badRequest, conflict, notFound } from '../../lib/errors';
import { idParam, parse } from '../../lib/http';
import { ROLES } from '../../lib/permissions';
import { authenticate, requirePermission } from '../../middleware/auth';
import { auditFor, writeAudit } from '../audit/audit.service';
import { passwordSchema } from '../auth/auth.routes';
import { hashPassword, revokeAllSessions } from '../auth/auth.service';
import { clearMfa } from '../auth/mfa.service';

export const usersRouter = Router();
usersRouter.use(authenticate);

const userColumns = ['id', 'email', 'name', 'role', 'is_active', 'last_login_at', 'created_at', 'mfa_enabled_at'] as const;

/** Minimal list for owner pickers; available to every signed-in user. */
usersRouter.get('/lookup', async (_req, res) => {
  const items = await db('users').where({ is_active: true }).orderBy('name').select('id', 'name', 'role');
  res.json({ items });
});

usersRouter.get('/', requirePermission('user:manage'), async (_req, res) => {
  const items = await db('users').orderBy('name').select(...userColumns);
  res.json({ items });
});

const createSchema = z.object({
  email: z.string().email().max(255),
  name: z.string().trim().min(1).max(200),
  role: z.enum(ROLES),
  password: passwordSchema,
});

usersRouter.post('/', requirePermission('user:manage'), async (req, res) => {
  const body = parse(createSchema, req.body);
  const email = body.email.trim().toLowerCase();
  if (await db('users').where({ email }).first()) throw conflict('A user with this email already exists');

  const passwordHash = await hashPassword(body.password);
  const id = await db.transaction(async (trx) => {
    const [newId] = await trx('users').insert({ email, name: body.name, role: body.role, password_hash: passwordHash });
    await writeAudit(trx, auditFor(req, { action: 'user.create', entityType: 'user', entityId: newId, details: { email, role: body.role } }));
    return newId;
  });
  res.status(201).json(await db('users').where({ id }).first(...userColumns));
});

const updateSchema = z
  .object({
    name: z.string().trim().min(1).max(200),
    role: z.enum(ROLES),
    isActive: z.boolean(),
    password: passwordSchema,
  })
  .partial();

usersRouter.patch('/:id', requirePermission('user:manage'), async (req, res) => {
  const id = idParam(req);
  const body = parse(updateSchema, req.body);
  const existing = await db('users').where({ id }).first();
  if (!existing) throw notFound('User');

  // Prevent an admin from locking themselves out of administration.
  if (id === req.user!.id && (body.role && body.role !== 'admin')) throw badRequest('You cannot change your own role');
  if (id === req.user!.id && body.isActive === false) throw badRequest('You cannot deactivate your own account');

  // Deactivating someone who still owns contracts would leave them without an owner or reminders.
  if (body.isActive === false && existing.isActive) {
    const [{ n }] = await db('contracts')
      .whereNull('deleted_at')
      .where((b) => b.where('business_owner_id', id).orWhere('legal_owner_id', id))
      .count({ n: '*' });
    if (Number(n) > 0) {
      throw conflict(`This user still owns ${n} contract(s). Transfer their ownership before deactivating the account.`, { code: 'OWNS_CONTRACTS', count: Number(n) });
    }
  }

  const update: Record<string, unknown> = {};
  if (body.name !== undefined) update.name = body.name;
  if (body.role !== undefined) update.role = body.role;
  if (body.isActive !== undefined) update.is_active = body.isActive;
  if (body.password !== undefined) update.password_hash = await hashPassword(body.password);
  if (Object.keys(update).length === 0) throw badRequest('Nothing to update');

  await db.transaction(async (trx) => {
    await trx('users').where({ id }).update({ ...update, ...(body.password ? { failed_attempts: 0, locked_until: null } : {}) });
    if (body.password || body.isActive === false) await revokeAllSessions(trx, id);
    const { password_hash: _omit, ...loggable } = update;
    await writeAudit(
      trx,
      auditFor(req, {
        action: 'user.update',
        entityType: 'user',
        entityId: id,
        details: { changes: loggable, passwordReset: Boolean(body.password) },
      }),
    );
  });
  res.json(await db('users').where({ id }).first(...userColumns));
});

/** For a user who lost their phone and recovery codes. They sign in with the password only and can set MFA up again. */
usersRouter.post('/:id/mfa/reset', requirePermission('user:manage'), async (req, res) => {
  const id = idParam(req);
  const user = await db('users').where({ id }).first('id', 'email', 'mfa_enabled_at');
  if (!user) throw notFound('User');
  if (!user.mfaEnabledAt) throw badRequest('Two-step sign-in is not on for this user.');
  await db.transaction(async (trx) => {
    await clearMfa(trx, id);
    await revokeAllSessions(trx, id);
    await writeAudit(trx, auditFor(req, { action: 'user.mfa_reset', entityType: 'user', entityId: id, details: { email: user.email } }));
  });
  res.json(await db('users').where({ id }).first(...userColumns));
});
