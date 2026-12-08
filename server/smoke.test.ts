/**
 * The end-to-end check the owner can run himself: sign up, create, save, a stale save
 * refused, a viewer refused a write, an engineer allowed one, and a second organisation
 * unable to see the first one's project.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildApp } from './app.ts';
import { createDb, migrate, tenantQuery } from './db/index.ts';

const cookieOf = (response: { headers: Record<string, unknown> }) => {
  const raw = response.headers['set-cookie'];
  const value = Array.isArray(raw) ? raw[0] : String(raw ?? '');
  return value.split(';')[0];
};

test('the whole tenant story holds together', async () => {
  // Its own throwaway database: the smoke test must never write into the dev database,
  // and a rerun must not collide with the accounts an earlier run created.
  const app = await buildApp({ jwtSecret: 'smoke-secret', cookieSecure: false, databaseUrl: 'pglite:memory://' });
  try {
    // 1. sign up creates the organisation and its owner
    const signup = await app.inject({
      method: 'POST', url: '/api/auth/register',
      payload: { orgName: 'مصنع النور', name: 'محمود', email: 'owner@nour.test', password: 'strong-pass-1' },
    });
    assert.equal(signup.statusCode, 201, signup.body);
    const ownerCookie = cookieOf(signup);
    assert.match(ownerCookie, /^leanzr_session=/);

    // 2. create a project
    const created = await app.inject({
      method: 'POST', url: '/api/projects', headers: { cookie: ownerCookie },
      payload: { name: 'خط المروحة', partNumber: 'FAN-400', data: { tasks: [] } },
    });
    assert.equal(created.statusCode, 201, created.body);
    const project = JSON.parse(created.body).project;
    assert.equal(project.revision, 1);

    // 3. save with the current revision
    const saved = await app.inject({
      method: 'PUT', url: `/api/projects/${project.id}`, headers: { cookie: ownerCookie },
      payload: { revision: 1, data: { tasks: [{ id: 't1' }] } },
    });
    assert.equal(saved.statusCode, 200, saved.body);
    assert.equal(JSON.parse(saved.body).project.revision, 2);

    // 4. the same save again is stale and is refused with the server's version
    const stale = await app.inject({
      method: 'PUT', url: `/api/projects/${project.id}`, headers: { cookie: ownerCookie },
      payload: { revision: 1, data: { tasks: [{ id: 'lost' }] } },
    });
    assert.equal(stale.statusCode, 409, stale.body);
    const conflict = JSON.parse(stale.body);
    assert.equal(conflict.error, 'revision_conflict');
    assert.equal(conflict.current.revision, 2);
    assert.deepEqual(conflict.current.data, { tasks: [{ id: 't1' }] });

    // 5. the owner invites a viewer, who may read but not write
    const inviteViewer = await app.inject({
      method: 'POST', url: '/api/users/invite', headers: { cookie: ownerCookie },
      payload: { name: 'سارة', email: 'viewer@nour.test', role: 'viewer' },
    });
    assert.equal(inviteViewer.statusCode, 201, inviteViewer.body);
    const viewerPassword = JSON.parse(inviteViewer.body).temporaryPassword;
    assert.equal(typeof viewerPassword, 'string', 'a new account gets a temporary password');
    assert.equal(JSON.parse(inviteViewer.body).existingAccount, false);
    const viewerLogin = await app.inject({
      method: 'POST', url: '/api/auth/login', payload: { email: 'viewer@nour.test', password: viewerPassword },
    });
    assert.equal(viewerLogin.statusCode, 200, viewerLogin.body);
    assert.equal(JSON.parse(viewerLogin.body).mustChangePassword, true);
    const viewerCookie = cookieOf(viewerLogin);
    // 5a. a temporary password opens nothing but the password screen
    const beforeChange = await app.inject({ method: 'GET', url: `/api/projects/${project.id}`, headers: { cookie: viewerCookie } });
    assert.equal(beforeChange.statusCode, 403, beforeChange.body);
    assert.equal(JSON.parse(beforeChange.body).error, 'password_change_required');
    const viewerChanged = await app.inject({
      method: 'POST', url: '/api/auth/change-password', headers: { cookie: viewerCookie },
      payload: { currentPassword: '', newPassword: 'viewer-pass-77' },
    });
    assert.equal(viewerChanged.statusCode, 200, viewerChanged.body);
    const viewerAfterCookie = cookieOf(viewerChanged);
    const viewerRead = await app.inject({ method: 'GET', url: `/api/projects/${project.id}`, headers: { cookie: viewerAfterCookie } });
    assert.equal(viewerRead.statusCode, 200);
    const viewerWrite = await app.inject({
      method: 'PUT', url: `/api/projects/${project.id}`, headers: { cookie: viewerAfterCookie },
      payload: { revision: 2, data: { tasks: [] } },
    });
    assert.equal(viewerWrite.statusCode, 403, viewerWrite.body);
    assert.equal(JSON.parse(viewerWrite.body).error, 'read_only_role');

    // 6. an engineer may write, and the forced password change clears
    const inviteEngineer = await app.inject({
      method: 'POST', url: '/api/users/invite', headers: { cookie: ownerCookie },
      payload: { name: 'كريم', email: 'engineer@nour.test', role: 'engineer' },
    });
    const engineerPassword = JSON.parse(inviteEngineer.body).temporaryPassword;
    const engineerLogin = await app.inject({
      method: 'POST', url: '/api/auth/login', payload: { email: 'engineer@nour.test', password: engineerPassword },
    });
    const engineerCookie = cookieOf(engineerLogin);
    const engineerChanged = await app.inject({
      method: 'POST', url: '/api/auth/change-password', headers: { cookie: engineerCookie },
      payload: { currentPassword: '', newPassword: 'brand-new-pass-9' },
    });
    assert.equal(engineerChanged.statusCode, 200, engineerChanged.body);
    const engineerWrite = await app.inject({
      method: 'PUT', url: `/api/projects/${project.id}`, headers: { cookie: cookieOf(engineerChanged) },
      payload: { revision: 2, data: { tasks: [{ id: 't2' }] } },
    });
    assert.equal(engineerWrite.statusCode, 200, engineerWrite.body);
    assert.equal(JSON.parse(engineerWrite.body).project.revision, 3);
    const me = await app.inject({ method: 'GET', url: '/api/me', headers: { cookie: cookieOf(engineerChanged) } });
    assert.equal(JSON.parse(me.body).user.role, 'engineer');

    // 7. a second organisation sees nothing of the first
    const otherSignup = await app.inject({
      method: 'POST', url: '/api/auth/register',
      payload: { orgName: 'مصنع تاني', name: 'حسن', email: 'owner@other.test', password: 'strong-pass-2' },
    });
    const otherCookie = cookieOf(otherSignup);
    const otherRead = await app.inject({ method: 'GET', url: `/api/projects/${project.id}`, headers: { cookie: otherCookie } });
    assert.equal(otherRead.statusCode, 404, otherRead.body);
    const otherWrite = await app.inject({
      method: 'PUT', url: `/api/projects/${project.id}`, headers: { cookie: otherCookie },
      payload: { revision: 3, data: { tasks: [] } },
    });
    assert.equal(otherWrite.statusCode, 404);
    const otherList = await app.inject({ method: 'GET', url: '/api/projects', headers: { cookie: otherCookie } });
    assert.deepEqual(JSON.parse(otherList.body).projects, []);

    // 8. an anonymous visitor gets nothing
    const anon = await app.inject({ method: 'GET', url: '/api/projects' });
    assert.equal(anon.statusCode, 401);

    // 9. the plan limit is enforced, not advertised
    for (let index = 0; index < 2; index += 1) {
      const extra = await app.inject({
        method: 'POST', url: '/api/projects', headers: { cookie: ownerCookie }, payload: { name: `خط ${index + 2}` },
      });
      assert.equal(extra.statusCode, 201, extra.body);
    }
    const overLimit = await app.inject({
      method: 'POST', url: '/api/projects', headers: { cookie: ownerCookie }, payload: { name: 'خط رابع' },
    });
    assert.equal(overLimit.statusCode, 402, overLimit.body);
    assert.equal(JSON.parse(overLimit.body).error, 'plan_line_limit');
  } finally {
    await app.close();
  }
});

test('a query that forgets its organisation is refused before it reaches the database', async () => {
  const db = await createDb('pglite:memory://');
  await migrate(db);
  const scoped = tenantQuery(db);
  await assert.rejects(() => scoped('org_1', 'SELECT * FROM projects'), /missing its org_id scope/);
  await assert.rejects(() => scoped('', 'SELECT * FROM projects WHERE org_id = $1'), /without an organisation/);
  await db.close();
});
