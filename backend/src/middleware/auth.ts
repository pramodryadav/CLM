import type { NextFunction, Request, Response } from 'express';
import jwt from 'jsonwebtoken';
import { env } from '../config/env';
import { db } from '../db/knex';
import { forbidden, unauthorized } from '../lib/errors';
import { can, type Permission } from '../lib/permissions';

export interface AccessTokenPayload {
  sub: string;
}

// Audiences keep token kinds apart: a half-finished MFA sign-in token is never accepted as an access token.
export const ACCESS_AUDIENCE = 'clm-api';
export const MFA_AUDIENCE = 'clm-mfa';

export function signAccessToken(userId: number): string {
  return jwt.sign({ sub: String(userId) }, env.JWT_SECRET, {
    algorithm: 'HS256',
    audience: ACCESS_AUDIENCE,
    expiresIn: env.ACCESS_TOKEN_TTL_MIN * 60,
  });
}

/** Verifies the bearer token, then loads the user so deactivation and role changes apply immediately. */
export async function authenticate(req: Request, _res: Response, next: NextFunction) {
  const header = req.headers.authorization;
  if (!header?.startsWith('Bearer ')) throw unauthorized();

  let payload: AccessTokenPayload;
  try {
    payload = jwt.verify(header.slice(7), env.JWT_SECRET, { algorithms: ['HS256'], audience: ACCESS_AUDIENCE }) as AccessTokenPayload;
  } catch {
    throw unauthorized('Invalid or expired token');
  }

  const user = await db('users').where({ id: Number(payload.sub), is_active: true }).first('id', 'email', 'name', 'role');
  if (!user) throw unauthorized('Account not available');

  req.user = user;
  next();
}

export const requirePermission =
  (permission: Permission) => (req: Request, _res: Response, next: NextFunction) => {
    if (!req.user) throw unauthorized();
    if (!can(req.user.role, permission)) throw forbidden();
    next();
  };
