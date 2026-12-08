/**
 * The view across factories. It is named in configuration, it is read-only, and a normal owner
 * never reaches it.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildApp } from './app.ts';
import { createDb, migrate } from './db/index.ts';

const cookieOf = (response: { headers: Record<string, unknown> }) => {
  const raw = response.headers['set-cookie'];
  return (Array.isArray(raw) ? raw[0] : String(raw ?? '')).split(';')[0];
};

const adminApp = async () => {
  const db = await createDb('pglite:memory://');
  await migrate(db);
  const app = await buildApp({ db, jwtSecret: 'admin-secret', cookieSecure: false, superAdminEmails: 'boss@admin.test' });
  return { app, db };
};

const register = async (app: Awaited<ReturnType<typeof adminApp>>['app'], orgName: string, email: string) => {
  const response = await app.inject({
    method: 'POST', url: '/api/auth/register',
    payload: { orgName, name: 'مالك', email, password: 'strong-pass-1' },
  });
  assert.equal(response.statusCode, 201, response.body);
  return cookieOf(response);
};

test('the configured super admin sees every factory, and only they do', async () => {
  const { app } = await adminApp();
  try {
    const boss = await register(app, 'مصنع الإدارة', 'boss@admin.test');
    const other = await register(app, 'مصنع تاني', 'owner@admin.test');
    await app.inject({ method: 'POST', url: '/api/projects', headers: { cookie: other }, payload: { name: 'خط' } });

    const me = JSON.parse((await app.inject({ method: 'GET', url: '/api/me', headers: { cookie: boss } })).body);
    assert.equal(me.user.isSuperAdmin, true);

    const list = await app.inject({ method: 'GET', url: '/api/admin/orgs', headers: { cookie: boss } });
    assert.equal(list.statusCode, 200, list.body);
    const orgs = JSON.parse(list.body).orgs as { id: string; name: string; members: string; projects: string }[];
    assert.equal(orgs.length, 2, 'both factories are listed');
    const second = orgs.find((org) => org.name === 'مصنع تاني')!;
    assert.equal(Number(second.members), 1);
    assert.equal(Number(second.projects), 1);

    const detail = await app.inject({ method: 'GET', url: `/api/admin/orgs/${second.id}`, headers: { cookie: boss } });
    assert.equal(detail.statusCode, 200, detail.body);
    const body = JSON.parse(detail.body);
    assert.equal(body.members[0].email, 'owner@admin.test');
    assert.equal(body.projects[0].name, 'خط');

    const refused = await app.inject({ method: 'GET', url: '/api/admin/orgs', headers: { cookie: other } });
    assert.equal(refused.statusCode, 403, refused.body);
    assert.equal(JSON.parse(refused.body).error, 'not_super_admin');

    const anonymous = await app.inject({ method: 'GET', url: '/api/admin/orgs' });
    assert.equal(anonymous.statusCode, 401, anonymous.body);

    const missing = await app.inject({ method: 'GET', url: '/api/admin/orgs/org_nope', headers: { cookie: boss } });
    assert.equal(missing.statusCode, 404, missing.body);
  } finally {
    await app.close();
  }
});
