import bcrypt from 'bcryptjs';
import crypto from 'node:crypto';
import QRCode from 'qrcode';
import { db, type DbExecutor } from '../../db/knex';
import { badRequest, conflict } from '../../lib/errors';
import { open, seal } from '../../lib/secretBox';
import { generateSecret, otpauthUri, verifyCode } from '../../lib/totp';
import { writeAudit } from '../audit/audit.service';
import { hashRecoveryCode, revokeAllSessions } from './auth.service';

const ISSUER = 'CLM';
const RECOVERY_CODES = 10;

interface Who {
  id: number;
  email: string;
}

export async function status(userId: number) {
  const u = await db('users').where({ id: userId }).first('mfa_enabled_at');
  const [{ n }] = await db('mfa_recovery_codes').where({ user_id: userId }).whereNull('used_at').count({ n: '*' });
  return { enabled: Boolean(u?.mfaEnabledAt), enabledAt: u?.mfaEnabledAt ?? null, recoveryCodesLeft: Number(n) };
}

/** Creates a new secret but does not switch MFA on until a code from the app proves it was saved. */
export async function beginSetup(user: Who) {
  const u = await db('users').where({ id: user.id }).first('mfa_enabled_at');
  if (u?.mfaEnabledAt) throw conflict('Two-step sign-in is already on. Turn it off first to set up a new device.');
  const secret = generateSecret();
  await db('users').where({ id: user.id }).update({ mfa_pending_secret_enc: seal(secret) });
  const uri = otpauthUri(secret, user.email, ISSUER);
  return { secret: secret.replace(/(.{4})/g, '$1 ').trim(), otpauthUri: uri, qrDataUrl: await QRCode.toDataURL(uri, { margin: 1, width: 220 }) };
}

/** Readable one-time codes, e.g. "k7m2-9xqp". Only their hashes are stored. */
function newRecoveryCodes(): string[] {
  const alphabet = 'abcdefghjkmnpqrstuvwxyz23456789';
  return Array.from({ length: RECOVERY_CODES }, () => {
    const chars = Array.from(crypto.randomBytes(8), (b) => alphabet[b % alphabet.length]).join('');
    return `${chars.slice(0, 4)}-${chars.slice(4)}`;
  });
}

async function storeRecoveryCodes(exec: DbExecutor, userId: number, codes: string[]) {
  await exec('mfa_recovery_codes').where({ user_id: userId }).delete();
  await exec('mfa_recovery_codes').insert(codes.map((c) => ({ user_id: userId, code_hash: hashRecoveryCode(c) })));
}

export async function enable(user: Who, code: string, ip: string | null) {
  const u = await db('users').where({ id: user.id }).first('mfa_pending_secret_enc', 'mfa_enabled_at');
  if (u?.mfaEnabledAt) throw conflict('Two-step sign-in is already on.');
  if (!u?.mfaPendingSecretEnc) throw badRequest('Start the setup first.');
  const secret = open(u.mfaPendingSecretEnc);
  const counter = verifyCode(secret, code, null);
  if (counter === null) throw badRequest('That code is not valid. Check the time on your phone and try again.');

  const codes = newRecoveryCodes();
  await db.transaction(async (trx) => {
    await trx('users').where({ id: user.id }).update({ mfa_secret_enc: seal(secret), mfa_pending_secret_enc: null, mfa_enabled_at: new Date(), mfa_last_counter: counter });
    await storeRecoveryCodes(trx, user.id, codes);
    // Other signed-in devices must now sign in again with the second factor.
    await revokeAllSessions(trx, user.id);
    await writeAudit(trx, { userId: user.id, userEmail: user.email, action: 'auth.mfa_enabled', ip });
  });
  return { recoveryCodes: codes };
}

async function checkPassword(userId: number, password: string) {
  const u = await db('users').where({ id: userId }).first('password_hash');
  if (!u || !(await bcrypt.compare(password, u.passwordHash))) throw badRequest('Your password is incorrect.');
}

export async function regenerateRecoveryCodes(user: Who, password: string, ip: string | null) {
  await checkPassword(user.id, password);
  if (!(await status(user.id)).enabled) throw conflict('Two-step sign-in is not on.');
  const codes = newRecoveryCodes();
  await db.transaction(async (trx) => {
    await storeRecoveryCodes(trx, user.id, codes);
    await writeAudit(trx, { userId: user.id, userEmail: user.email, action: 'auth.mfa_recovery_regenerated', ip });
  });
  return { recoveryCodes: codes };
}

export async function clearMfa(exec: DbExecutor, userId: number) {
  await exec('users').where({ id: userId }).update({ mfa_secret_enc: null, mfa_pending_secret_enc: null, mfa_enabled_at: null, mfa_last_counter: null });
  await exec('mfa_recovery_codes').where({ user_id: userId }).delete();
}

export async function disable(user: Who, password: string, ip: string | null) {
  await checkPassword(user.id, password);
  await db.transaction(async (trx) => {
    await clearMfa(trx, user.id);
    await writeAudit(trx, { userId: user.id, userEmail: user.email, action: 'auth.mfa_disabled', ip });
  });
}
