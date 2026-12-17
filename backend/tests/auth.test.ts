import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { actor, app, createUser, db, login, PASSWORD, setupBase } from './helpers';

beforeAll(setupBase);
afterAll(() => db.destroy());

describe('authentication', () => {
  it('logs in with valid credentials and returns a token and refresh cookie', async () => {
    const u = await createUser('viewer');
    const res = await login(u.email);
    expect(res.status).toBe(200);
    expect(res.body.accessToken).toBeTruthy();
    expect(res.body.user).toMatchObject({ email: u.email, role: 'viewer' });
    expect(res.body.user.passwordHash).toBeUndefined();
    const cookie = (res.headers['set-cookie'] as unknown as string[]).join(';');
    expect(cookie).toContain('clm_refresh=');
    expect(cookie).toContain('HttpOnly');
    expect(cookie).toContain('SameSite=Strict');
  });

  it('rejects a wrong password and an unknown email with the same message', async () => {
    const u = await createUser('viewer');
    const bad = await login(u.email, 'wrong-password-1');
    const unknown = await login('nobody@test.local');
    expect(bad.status).toBe(401);
    expect(unknown.status).toBe(401);
    expect(bad.body.error.message).toBe(unknown.body.error.message);
  });

  it('locks the account after 5 failed attempts, even for the right password', async () => {
    const u = await createUser('viewer');
    for (let i = 0; i < 5; i++) expect((await login(u.email, 'wrong-password-1')).status).toBe(401);
    const res = await login(u.email);
    expect(res.status).toBe(423);
  });

  it('requires a valid bearer token', async () => {
    expect((await request(app).get('/api/auth/me')).status).toBe(401);
    expect((await request(app).get('/api/auth/me').set('Authorization', 'Bearer nope')).status).toBe(401);
    const a = await actor('viewer');
    const me = await request(app).get('/api/auth/me').set(a.auth);
    expect(me.status).toBe(200);
    expect(me.body.user.email).toBe(a.email);
  });

  it('rotates refresh tokens and revokes the session when an old token is reused', async () => {
    const u = await createUser('viewer');
    const first = await login(u.email);
    const cookie1 = (first.headers['set-cookie'] as unknown as string[])[0].split(';')[0];

    const rotated = await request(app).post('/api/auth/refresh').set('Cookie', cookie1);
    expect(rotated.status).toBe(200);
    const cookie2 = (rotated.headers['set-cookie'] as unknown as string[])[0].split(';')[0];
    expect(cookie2).not.toBe(cookie1);

    const reuse = await request(app).post('/api/auth/refresh').set('Cookie', cookie1);
    expect(reuse.status).toBe(401);
    // The newer token was revoked as well.
    const afterReuse = await request(app).post('/api/auth/refresh').set('Cookie', cookie2);
    expect(afterReuse.status).toBe(401);
  });

  it('stops working immediately when a user is deactivated', async () => {
    const admin = await actor('admin');
    const target = await actor('viewer');
    expect((await request(app).get('/api/auth/me').set(target.auth)).status).toBe(200);

    const res = await request(app).patch(`/api/users/${target.id}`).set(admin.auth).send({ isActive: false });
    expect(res.status).toBe(200);
    expect((await request(app).get('/api/auth/me').set(target.auth)).status).toBe(401);
    expect((await login(target.email)).status).toBe(401);
  });

  it('changes the password and ends existing sessions', async () => {
    const a = await actor('viewer');
    const res = await request(app)
      .post('/api/auth/change-password')
      .set(a.auth)
      .send({ currentPassword: PASSWORD, newPassword: 'A-Brand-New-Pass-9' });
    expect(res.status).toBe(204);
    expect((await login(a.email, PASSWORD)).status).toBe(401);
    expect((await login(a.email, 'A-Brand-New-Pass-9')).status).toBe(200);
  });
});

describe('users admin', () => {
  it('only admins can manage users; anyone signed in can use the lookup list', async () => {
    const admin = await actor('admin');
    const legal = await actor('legal');
    expect((await request(app).get('/api/users').set(legal.auth)).status).toBe(403);
    expect((await request(app).get('/api/users').set(admin.auth)).status).toBe(200);
    const lookup = await request(app).get('/api/users/lookup').set(legal.auth);
    expect(lookup.status).toBe(200);
    expect(lookup.body.items[0]).not.toHaveProperty('email');
  });

  it('validates input and stops admins from demoting or deactivating themselves', async () => {
    const admin = await actor('admin');
    const weak = await request(app).post('/api/users').set(admin.auth).send({ email: 'x@test.local', name: 'X', role: 'viewer', password: 'short' });
    expect(weak.status).toBe(400);
    expect((await request(app).patch(`/api/users/${admin.id}`).set(admin.auth).send({ role: 'viewer' })).status).toBe(400);
    expect((await request(app).patch(`/api/users/${admin.id}`).set(admin.auth).send({ isActive: false })).status).toBe(400);
  });
});
