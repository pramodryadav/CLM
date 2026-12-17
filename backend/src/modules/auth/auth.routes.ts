import { Router, type NextFunction, type Request, type Response } from 'express';
import { AppError } from '../../lib/errors';
import { rateLimit } from 'express-rate-limit';
import { z } from 'zod';
import { env } from '../../config/env';
import { parse } from '../../lib/http';
import { authenticate } from '../../middleware/auth';
import * as service from './auth.service';
import * as mfa from './mfa.service';

export const passwordSchema = z.string().min(10, 'Use at least 10 characters').max(128);

const COOKIE = 'clm_refresh';

function setRefreshCookie(res: Response, token: string) {
  res.cookie(COOKIE, token, {
    httpOnly: true,
    secure: env.COOKIE_SECURE,
    sameSite: 'strict',
    path: '/api/auth',
    maxAge: env.REFRESH_TOKEN_TTL_HOURS * 3600 * 1000,
  });
}

const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: env.NODE_ENV === 'test' ? 10_000 : 30,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { error: { code: 'RATE_LIMITED', message: 'Too many login attempts. Try again later.' } },
});

export const authRouter = Router();

/**
 * The refresh cookie is SameSite=Strict, which already stops cross-site requests from sending it.
 * As a second layer, the endpoints that act on the cookie reject requests whose Origin is not ours.
 */
const allowedOrigins = new Set(env.CORS_ORIGIN.split(',').map((o) => o.trim()));
function sameOrigin(req: Request, _res: Response, next: NextFunction) {
  const origin = req.headers.origin;
  const host = req.headers.host;
  if (origin && !allowedOrigins.has(origin) && origin !== `${req.protocol}://${host}`) {
    throw new AppError(403, 'FORBIDDEN', 'Request origin not allowed');
  }
  next();
}

authRouter.post('/login', loginLimiter, async (req, res) => {
  const body = parse(z.object({ email: z.string().email().max(255), password: z.string().min(1).max(128) }), req.body);
  const result = await service.login(body.email, body.password, req.ip ?? null);
  if (result.mfaRequired) {
    res.json({ mfaRequired: true, mfaToken: result.mfaToken });
    return;
  }
  setRefreshCookie(res, result.refreshToken);
  res.json({ user: result.user, accessToken: result.accessToken });
});

authRouter.post('/mfa/verify', loginLimiter, async (req, res) => {
  const body = parse(z.object({ mfaToken: z.string().min(1).max(2000), code: z.string().trim().min(6).max(20) }), req.body);
  const result = await service.verifyMfaLogin(body.mfaToken, body.code, req.ip ?? null);
  if (result.mfaRequired) throw new Error('unexpected MFA state');
  setRefreshCookie(res, result.refreshToken);
  res.json({ user: result.user, accessToken: result.accessToken });
});

authRouter.post('/refresh', sameOrigin, async (req, res) => {
  const token = req.cookies?.[COOKIE] as string | undefined;
  if (!token) {
    res.status(401).json({ error: { code: 'UNAUTHORIZED', message: 'No session' } });
    return;
  }
  try {
    const result = await service.refresh(token, req.ip ?? null);
    setRefreshCookie(res, result.refreshToken);
    res.json({ user: result.user, accessToken: result.accessToken });
  } catch (e) {
    res.clearCookie(COOKIE, { path: '/api/auth' });
    throw e;
  }
});

authRouter.post('/logout', sameOrigin, async (req, res) => {
  await service.logout(req.cookies?.[COOKIE], undefined, req.ip);
  res.clearCookie(COOKIE, { path: '/api/auth' });
  res.status(204).end();
});

authRouter.get('/me', authenticate, (req, res) => {
  res.json({ user: req.user });
});

// ---------- MFA setup for the signed-in user ----------

authRouter.get('/mfa', authenticate, async (req, res) => {
  res.json(await mfa.status(req.user!.id));
});

authRouter.post('/mfa/setup', authenticate, async (req, res) => {
  res.json(await mfa.beginSetup(req.user!));
});

authRouter.post('/mfa/enable', authenticate, async (req, res) => {
  const { code } = parse(z.object({ code: z.string().trim().regex(/^\d{6}$/, 'Enter the 6-digit code') }), req.body);
  res.json(await mfa.enable(req.user!, code, req.ip ?? null));
});

authRouter.post('/mfa/recovery-codes', authenticate, async (req, res) => {
  const { password } = parse(z.object({ password: z.string().min(1).max(128) }), req.body);
  res.json(await mfa.regenerateRecoveryCodes(req.user!, password, req.ip ?? null));
});

authRouter.post('/mfa/disable', authenticate, async (req, res) => {
  const { password } = parse(z.object({ password: z.string().min(1).max(128) }), req.body);
  await mfa.disable(req.user!, password, req.ip ?? null);
  res.status(204).end();
});

authRouter.post('/change-password', authenticate, async (req, res) => {
  const body = parse(z.object({ currentPassword: z.string().min(1), newPassword: passwordSchema }), req.body);
  await service.changePassword(req.user!.id, body.currentPassword, body.newPassword, req.ip ?? null);
  res.clearCookie(COOKIE, { path: '/api/auth' });
  res.status(204).end();
});
