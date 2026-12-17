import bcrypt from 'bcryptjs';
import crypto from 'node:crypto';
import { env } from '../../config/env';
import { db, type DbExecutor } from '../../db/knex';
import { AppError, unauthorized } from '../../lib/errors';
import jwt from 'jsonwebtoken';
import { open as openSecret } from '../../lib/secretBox';
import { verifyCode } from '../../lib/totp';
import { MFA_AUDIENCE, signAccessToken } from '../../middleware/auth';
import { writeAudit } from '../audit/audit.service';

const MAX_FAILED_ATTEMPTS = 5;
const LOCK_MINUTES = 15;
// Compared against when the email is unknown so response time does not reveal valid accounts.
const DUMMY_HASH = bcrypt.hashSync('not-a-real-password', env.BCRYPT_ROUNDS);

const sha256 = (s: string) => crypto.createHash('sha256').update(s).digest('hex');
const newRefreshToken = () => crypto.randomBytes(48).toString('base64url');
const refreshExpiry = () => new Date(Date.now() + env.REFRESH_TOKEN_TTL_HOURS * 3600 * 1000);

export const hashPassword = (password: string) => bcrypt.hash(password, env.BCRYPT_ROUNDS);

export interface PublicUser {
  id: number;
  email: string;
  name: string;
  role: string;
}

const toPublic = (u: PublicUser): PublicUser => ({ id: u.id, email: u.email, name: u.name, role: u.role });

export async function login(email: string, password: string, ip: string | null) {
  const normalized = email.trim().toLowerCase();
  const user = await db('users').where({ email: normalized }).first();

  if (!user || !user.isActive) {
    await bcrypt.compare(password, DUMMY_HASH);
    await writeAudit(db, { userEmail: normalized, action: 'auth.login_failed', details: { reason: 'unknown_or_inactive' }, ip });
    throw unauthorized('Invalid email or password');
  }

  if (user.lockedUntil && new Date(user.lockedUntil) > new Date()) {
    await writeAudit(db, { userId: user.id, userEmail: user.email, action: 'auth.login_blocked', details: { reason: 'locked' }, ip });
    throw new AppError(423, 'ACCOUNT_LOCKED', `Too many failed attempts. Try again in ${LOCK_MINUTES} minutes.`);
  }

  const ok = await bcrypt.compare(password, user.passwordHash);
  if (!ok) {
    await db.transaction(async (trx) => {
      await trx('users').where({ id: user.id }).increment('failed_attempts', 1);
      const fresh = await trx('users').where({ id: user.id }).first('failed_attempts');
      const locked = fresh.failedAttempts >= MAX_FAILED_ATTEMPTS;
      if (locked) {
        await trx('users')
          .where({ id: user.id })
          .update({ failed_attempts: 0, locked_until: new Date(Date.now() + LOCK_MINUTES * 60_000) });
      }
      await writeAudit(trx, {
        userId: user.id,
        userEmail: user.email,
        action: locked ? 'auth.account_locked' : 'auth.login_failed',
        details: { reason: 'bad_password' },
        ip,
      });
    });
    throw unauthorized('Invalid email or password');
  }

  if (user.mfaEnabledAt) {
    // Password is right; the second factor is still needed. The failed-attempt counter is not reset
    // until the code is right, so guessing codes still leads to a lockout.
    const mfaToken = jwt.sign({ sub: String(user.id) }, env.JWT_SECRET, { algorithm: 'HS256', audience: MFA_AUDIENCE, expiresIn: 5 * 60 });
    await writeAudit(db, { userId: user.id, userEmail: user.email, action: 'auth.mfa_challenge', ip });
    return { mfaRequired: true as const, mfaToken };
  }
  return issueSession(user, ip, 'password');
}

async function issueSession(user: PublicUser & { email: string }, ip: string | null, method: 'password' | 'mfa' | 'recovery_code') {
  const refreshToken = newRefreshToken();
  await db.transaction(async (trx) => {
    await trx('users').where({ id: user.id }).update({ failed_attempts: 0, locked_until: null, last_login_at: new Date() });
    await trx('refresh_tokens').insert({ user_id: user.id, token_hash: sha256(refreshToken), expires_at: refreshExpiry() });
    await writeAudit(trx, { userId: user.id, userEmail: user.email, action: 'auth.login', details: method === 'password' ? undefined : { method }, ip });
  });
  return { mfaRequired: false as const, user: toPublic(user), accessToken: signAccessToken(user.id), refreshToken };
}

export const hashRecoveryCode = (code: string) => sha256(code.replace(/[\s-]/g, '').toLowerCase());

/** Second sign-in step: a code from the authenticator app, or a one-time recovery code. */
export async function verifyMfaLogin(mfaToken: string, code: string, ip: string | null) {
  let userId: number;
  try {
    userId = Number((jwt.verify(mfaToken, env.JWT_SECRET, { algorithms: ['HS256'], audience: MFA_AUDIENCE }) as { sub: string }).sub);
  } catch {
    throw unauthorized('The sign-in took too long. Enter your password again.');
  }
  const user = await db('users').where({ id: userId, is_active: true }).first();
  if (!user || !user.mfaEnabledAt || !user.mfaSecretEnc) throw unauthorized('Sign-in failed. Enter your password again.');
  if (user.lockedUntil && new Date(user.lockedUntil) > new Date()) {
    throw new AppError(423, 'ACCOUNT_LOCKED', `Too many failed attempts. Try again in ${LOCK_MINUTES} minutes.`);
  }

  const cleaned = code.replace(/\s/g, '');
  if (/^\d{6}$/.test(cleaned)) {
    const counter = verifyCode(openSecret(user.mfaSecretEnc), cleaned, user.mfaLastCounter === null ? null : Number(user.mfaLastCounter));
    if (counter !== null) {
      // Conditional update: two requests racing with the same code cannot both win.
      const won = await db('users')
        .where({ id: user.id })
        .where((b) => b.whereNull('mfa_last_counter').orWhere('mfa_last_counter', '<', counter))
        .update({ mfa_last_counter: counter });
      if (won) return issueSession(user, ip, 'mfa');
    }
  } else {
    const used = await db('mfa_recovery_codes').where({ user_id: user.id, code_hash: hashRecoveryCode(cleaned) }).whereNull('used_at').update({ used_at: new Date() });
    if (used) {
      await writeAudit(db, { userId: user.id, userEmail: user.email, action: 'auth.recovery_code_used', ip });
      return issueSession(user, ip, 'recovery_code');
    }
  }

  await db.transaction(async (trx) => {
    await trx('users').where({ id: user.id }).increment('failed_attempts', 1);
    const fresh = await trx('users').where({ id: user.id }).first('failed_attempts');
    const locked = fresh.failedAttempts >= MAX_FAILED_ATTEMPTS;
    if (locked) await trx('users').where({ id: user.id }).update({ failed_attempts: 0, locked_until: new Date(Date.now() + LOCK_MINUTES * 60_000) });
    await writeAudit(trx, { userId: user.id, userEmail: user.email, action: locked ? 'auth.account_locked' : 'auth.mfa_failed', ip });
  });
  throw unauthorized('That code is not valid.');
}

/** Rotates the refresh token. Reuse of an already-rotated token revokes the whole session family. */
export async function refresh(token: string, ip: string | null) {
  const hash = sha256(token);
  const row = await db('refresh_tokens').where({ token_hash: hash }).first();
  if (!row) throw unauthorized('Session expired');

  if (row.revokedAt) {
    await db('refresh_tokens').where({ user_id: row.userId, revoked_at: null }).update({ revoked_at: new Date() });
    await writeAudit(db, { userId: row.userId, action: 'auth.refresh_reuse_detected', ip });
    throw unauthorized('Session expired');
  }
  if (new Date(row.expiresAt) < new Date()) throw unauthorized('Session expired');

  const user = await db('users').where({ id: row.userId, is_active: true }).first();
  if (!user) throw unauthorized('Session expired');

  const next = newRefreshToken();
  await db.transaction(async (trx) => {
    await trx('refresh_tokens').where({ id: row.id }).update({ revoked_at: new Date() });
    await trx('refresh_tokens').insert({ user_id: user.id, token_hash: sha256(next), expires_at: refreshExpiry() });
  });

  return { user: toPublic(user), accessToken: signAccessToken(user.id), refreshToken: next };
}

export async function logout(token: string | undefined, userId?: number, ip?: string | null) {
  if (!token) return;
  const updated = await db('refresh_tokens')
    .where({ token_hash: sha256(token), revoked_at: null })
    .update({ revoked_at: new Date() });
  if (updated) await writeAudit(db, { userId: userId ?? null, action: 'auth.logout', ip: ip ?? null });
}

export const revokeAllSessions = (exec: DbExecutor, userId: number) =>
  exec('refresh_tokens').where({ user_id: userId, revoked_at: null }).update({ revoked_at: new Date() });

export async function changePassword(userId: number, current: string, next: string, ip: string | null) {
  const user = await db('users').where({ id: userId }).first();
  if (!user || !(await bcrypt.compare(current, user.passwordHash))) {
    throw new AppError(400, 'BAD_REQUEST', 'Current password is incorrect');
  }
  if (current === next) throw new AppError(400, 'BAD_REQUEST', 'New password must differ from the current one');

  await db.transaction(async (trx) => {
    await trx('users').where({ id: userId }).update({ password_hash: await hashPassword(next) });
    await revokeAllSessions(trx, userId);
    await writeAudit(trx, { userId, userEmail: user.email, action: 'auth.password_changed', ip });
  });
}
