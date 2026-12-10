/**
 * The checks that sit in front of the database: where a write came from, what shape its payload
 * has, and what a session means after signing out. Ported from the suite that covered the old
 * Express server, against the Fastify app that replaced it.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildApp } from './app.ts';
import { createDb, migrate } from './db/index.ts';

const cookieOf = (response: { headers: Record<string, unknown> }) => {
  const raw = response.headers['set-cookie'];
  const value = Array.isArray(raw) ? raw[0] : String(raw ?? '');
  return value.split(';')[0];
};

const fresh = () => buildApp({ jwtSecret: 'http-secret', cookieSecure: false, databaseUrl: 'pglite:memory://' });

const signUp = async (app: Awaited<ReturnType<typeof fresh>>, email: string) => {
  const response = await app.inject({
    method: 'POST', url: '/api/auth/register',
    payload: { orgName: 'مصنع الاختبار', name: 'محمود', email, password: 'strong-pass-1' },
  });
  assert.equal(response.statusCode, 201, response.body);
  return cookieOf(response);
};

test('a write from another origin is refused before any route sees it', async () => {
  const app = await fresh();
  try {
    const cookie = await signUp(app, 'origin@test.local');
    const crossSite = await app.inject({
      method: 'POST', url: '/api/projects',
      headers: { cookie, host: 'app.leanzr.test', origin: 'https://evil.test' },
      payload: { name: 'خط مسروق' },
    });
    assert.equal(crossSite.statusCode, 403, crossSite.body);
    assert.equal(JSON.parse(crossSite.body).error, 'cross_origin_write_blocked');

    const sameSite = await app.inject({
      method: 'POST', url: '/api/projects',
      headers: { cookie, host: 'app.leanzr.test', origin: 'https://app.leanzr.test' },
      payload: { name: 'خط سليم' },
    });
    assert.equal(sameSite.statusCode, 201, sameSite.body);

    const noOrigin = await app.inject({
      method: 'POST', url: '/api/projects', headers: { cookie }, payload: { name: 'خط من سكربت' },
    });
    assert.equal(noOrigin.statusCode, 201, noOrigin.body);
  } finally {
    await app.close();
  }
});

test('a payload that is not a project is refused instead of stored', async () => {
  const app = await fresh();
  try {
    const cookie = await signUp(app, 'payload@test.local');
    const notAnObject = await app.inject({
      method: 'POST', url: '/api/projects', headers: { cookie }, payload: { name: 'خط', data: ['not', 'a', 'project'] },
    });
    assert.equal(notAnObject.statusCode, 400, notAnObject.body);
    assert.equal(JSON.parse(notAnObject.body).error, 'project_data_invalid');

    const tasksNotArray = await app.inject({
      method: 'POST', url: '/api/projects', headers: { cookie }, payload: { name: 'خط', data: { tasks: 'five' } },
    });
    assert.equal(tasksNotArray.statusCode, 400, tasksNotArray.body);
    assert.equal(JSON.parse(tasksNotArray.body).error, 'project_tasks_invalid');
  } finally {
    await app.close();
  }
});

test('a measured cycle that is not a number is refused', async () => {
  const app = await fresh();
  try {
    const cookie = await signUp(app, 'cycles@test.local');
    const project = await app.inject({ method: 'POST', url: '/api/projects', headers: { cookie }, payload: { name: 'خط' } });
    const projectId = JSON.parse(project.body).project.id;
    const study = await app.inject({ method: 'POST', url: `/api/projects/${projectId}/studies`, headers: { cookie }, payload: { name: 'دراسة' } });
    const studyId = JSON.parse(study.body).study.id;
    const bad = await app.inject({
      method: 'PUT', url: `/api/studies/${studyId}`, headers: { cookie },
      payload: { elements: [{ id: 'el-1', name: 'عنصر', cycles: [4.2, 'fast'] }] },
    });
    assert.equal(bad.statusCode, 400, bad.body);
    assert.equal(JSON.parse(bad.body).error, 'study_cycles_invalid');

    const negative = await app.inject({
      method: 'PUT', url: `/api/studies/${studyId}`, headers: { cookie },
      payload: { elements: [{ id: 'el-1', name: 'عنصر', cycles: [-1] }] },
    });
    assert.equal(negative.statusCode, 400, negative.body);

    const good = await app.inject({
      method: 'PUT', url: `/api/studies/${studyId}`, headers: { cookie },
      payload: { elements: [{ id: 'el-1', name: 'عنصر', cycles: [4.2, 4.4] }] },
    });
    assert.equal(good.statusCode, 200, good.body);
  } finally {
    await app.close();
  }
});

test('the wrong password is refused and the right one signs in', async () => {
  const app = await fresh();
  try {
    await signUp(app, 'login@test.local');
    const wrong = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { email: 'login@test.local', password: 'not-the-password' } });
    assert.equal(wrong.statusCode, 401, wrong.body);
    const right = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { email: 'login@test.local', password: 'strong-pass-1' } });
    assert.equal(right.statusCode, 200, right.body);
    assert.match(cookieOf(right), /^leanzr_session=/);
  } finally {
    await app.close();
  }
});

test('signing out ends the session', async () => {
  const app = await fresh();
  try {
    const cookie = await signUp(app, 'logout@test.local');
    const before = await app.inject({ method: 'GET', url: '/api/me', headers: { cookie } });
    assert.equal(before.statusCode, 200, before.body);
    const out = await app.inject({ method: 'POST', url: '/api/auth/logout', headers: { cookie } });
    assert.equal(out.statusCode, 200, out.body);
    const cleared = cookieOf(out);
    const after = await app.inject({ method: 'GET', url: '/api/me', headers: { cookie: cleared || cookie } });
    assert.equal(after.statusCode, 401, after.body);
  } finally {
    await app.close();
  }
});

test('every save lands in the revision history', async () => {
  const app = await fresh();
  try {
    const cookie = await signUp(app, 'history@test.local');
    const created = await app.inject({ method: 'POST', url: '/api/projects', headers: { cookie }, payload: { name: 'خط', data: { tasks: [] } } });
    const projectId = JSON.parse(created.body).project.id;
    for (const revision of [1, 2]) {
      const saved = await app.inject({
        method: 'PUT', url: `/api/projects/${projectId}`, headers: { cookie },
        payload: { data: { tasks: [], note: revision }, revision },
      });
      assert.equal(saved.statusCode, 200, saved.body);
    }
    const history = await app.inject({ method: 'GET', url: `/api/projects/${projectId}/revisions`, headers: { cookie } });
    assert.equal(history.statusCode, 200, history.body);
    const revisions = JSON.parse(history.body).revisions.map((entry: { revision: number }) => entry.revision);
    assert.deepEqual(revisions, [3, 2, 1], 'create plus two saves, newest first');
  } finally {
    await app.close();
  }
});

test('the health endpoint says which database is behind it', async () => {
  const app = await fresh();
  try {
    const health = await app.inject({ method: 'GET', url: '/api/health' });
    assert.equal(health.statusCode, 200);
    assert.equal(JSON.parse(health.body).ok, true);
    assert.ok(['pglite', 'postgres'].includes(JSON.parse(health.body).database));
    // The commit is reported when the host tells us which one is running, and stays null when it does not.
    assert.ok(JSON.parse(health.body).commit === null || typeof JSON.parse(health.body).commit === 'string');
  } finally {
    await app.close();
  }
});

test('a forced password change does not ask for the temporary password again', async () => {
  const app = await fresh();
  try {
    const ownerCookie = await signUp(app, 'owner-force@test.local');
    const invite = await app.inject({
      method: 'POST', url: '/api/users/invite', headers: { cookie: ownerCookie },
      payload: { name: 'سارة', email: 'invited@test.local', role: 'engineer' },
    });
    assert.equal(invite.statusCode, 201, invite.body);
    const temporaryPassword = JSON.parse(invite.body).temporaryPassword;

    const login = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { email: 'invited@test.local', password: temporaryPassword } });
    assert.equal(login.statusCode, 200, login.body);
    assert.equal(JSON.parse(login.body).mustChangePassword, true);

    // The screen hides the current-password field for a forced change, so the server must not demand it.
    const changed = await app.inject({
      method: 'POST', url: '/api/auth/change-password', headers: { cookie: cookieOf(login) },
      payload: { currentPassword: '', newPassword: 'brand-new-pass' },
    });
    assert.equal(changed.statusCode, 200, changed.body);

    const me = await app.inject({ method: 'GET', url: '/api/me', headers: { cookie: cookieOf(changed) } });
    assert.equal(JSON.parse(me.body).user.mustChangePassword, false);
  } finally {
    await app.close();
  }
});

test('production refuses to start without a JWT secret', async () => {
  const previous = process.env.NODE_ENV;
  const previousSecret = process.env.JWT_SECRET;
  process.env.NODE_ENV = 'production';
  delete process.env.JWT_SECRET;
  try {
    await assert.rejects(() => buildApp({ databaseUrl: 'pglite:memory://' }), /JWT_SECRET/);
  } finally {
    process.env.NODE_ENV = previous;
    if (previousSecret !== undefined) process.env.JWT_SECRET = previousSecret;
  }
});

test('an account on a temporary password can only change it, not use the API', async () => {
  const app = await fresh();
  try {
    const ownerCookie = await signUp(app, 'owner-forced@test.local');
    const invite = await app.inject({
      method: 'POST', url: '/api/users/invite', headers: { cookie: ownerCookie },
      payload: { name: 'كريم', email: 'forced@test.local', role: 'engineer' },
    });
    const temporaryPassword = JSON.parse(invite.body).temporaryPassword;
    const login = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { email: 'forced@test.local', password: temporaryPassword } });
    const forcedCookie = cookieOf(login);

    const project = await app.inject({ method: 'GET', url: '/api/projects', headers: { cookie: forcedCookie } });
    assert.equal(project.statusCode, 403, project.body);
    assert.equal(JSON.parse(project.body).error, 'password_change_required');

    const me = await app.inject({ method: 'GET', url: '/api/me', headers: { cookie: forcedCookie } });
    assert.equal(me.statusCode, 200, me.body);
    assert.equal(JSON.parse(me.body).user.mustChangePassword, true);

    const changed = await app.inject({
      method: 'POST', url: '/api/auth/change-password', headers: { cookie: forcedCookie },
      payload: { currentPassword: '', newPassword: 'brand-new-pass' },
    });
    assert.equal(changed.statusCode, 200, changed.body);

    const after = await app.inject({ method: 'GET', url: '/api/projects', headers: { cookie: cookieOf(changed) } });
    assert.equal(after.statusCode, 200, after.body);
  } finally {
    await app.close();
  }
});

test('changing a password revokes every other session for that account', async () => {
  const app = await fresh();
  try {
    const signup = await app.inject({ method: 'POST', url: '/api/auth/register', payload: { orgName: 'مصنع', name: 'منى', email: 'revoke@test.local', password: 'first-pass-1' } });
    const laptop = cookieOf(signup);
    const login = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { email: 'revoke@test.local', password: 'first-pass-1' } });
    const phone = cookieOf(login);

    assert.equal((await app.inject({ method: 'GET', url: '/api/me', headers: { cookie: phone } })).statusCode, 200);

    const changed = await app.inject({
      method: 'POST', url: '/api/auth/change-password', headers: { cookie: laptop },
      payload: { currentPassword: 'first-pass-1', newPassword: 'second-pass-2' },
    });
    assert.equal(changed.statusCode, 200, changed.body);

    // the device that made the change stays in, the other one is out
    assert.equal((await app.inject({ method: 'GET', url: '/api/me', headers: { cookie: cookieOf(changed) } })).statusCode, 200);
    const stale = await app.inject({ method: 'GET', url: '/api/me', headers: { cookie: phone } });
    assert.equal(stale.statusCode, 401, stale.body);
    assert.equal(JSON.parse(stale.body).error, 'session_revoked');
    // and so is a token from before the change, replayed
    assert.equal((await app.inject({ method: 'GET', url: '/api/me', headers: { cookie: laptop } })).statusCode, 401);
  } finally {
    await app.close();
  }
});

test('a registration that fails half way leaves no orphan factory', async () => {
  const db = await createDb('pglite:memory://');
  await migrate(db);
  try {
    await assert.rejects(() => db.transaction(async (q) => {
      await q('INSERT INTO organizations (id, name) VALUES ($1, $2)', ['org_half', 'نصف مصنع']);
      await q('INSERT INTO users (id, org_id, name, email, password_hash, role) VALUES ($1,$2,$3,$4,$5,$6)', ['usr_half', 'org_half', 'x', 'x@test.local', 'h', 'owner']);
      throw new Error('boom');
    }), /boom/);
    const orgs = await db.query('SELECT id FROM organizations WHERE id = $1', ['org_half']);
    assert.equal(orgs.rows.length, 0, 'the factory should have been rolled back');
  } finally {
    await db.close();
  }
});

test('every response carries the security headers, and the app still loads its own bundle', async () => {
  const app = await fresh();
  try {
    const page = await app.inject({ method: 'GET', url: '/api/health' });
    assert.match(String(page.headers['content-security-policy']), /default-src 'self'/);
    assert.match(String(page.headers['content-security-policy']), /frame-ancestors 'none'/);
    assert.equal(page.headers['x-content-type-options'], 'nosniff');
    assert.ok(page.headers['strict-transport-security'], 'HSTS should be set');
    // the policy must not block the built app's own script
    assert.match(String(page.headers['content-security-policy']), /script-src 'self'/);
    // the video study plays a file from the engineer's device through a blob URL; without this the
    // browser refuses to load the video and the whole video path is dead in production only.
    assert.match(String(page.headers['content-security-policy']), /media-src 'self' blob:/);
  } finally {
    await app.close();
  }
});

test('restoring an old revision moves it forward instead of rewriting history', async () => {
  const app = await fresh();
  try {
    const cookie = await signUp(app, 'owner@restore.test');
    const created = await app.inject({ method: 'POST', url: '/api/projects', headers: { cookie }, payload: { name: 'خط' } });
    assert.equal(created.statusCode, 201, created.body);
    const id = JSON.parse(created.body).project.id as string;

    const first = await app.inject({ method: 'PUT', url: `/api/projects/${id}`, headers: { cookie }, payload: { revision: 1, data: { tasks: [{ id: 'a' }] } } });
    assert.equal(first.statusCode, 200, first.body);
    const second = await app.inject({ method: 'PUT', url: `/api/projects/${id}`, headers: { cookie }, payload: { revision: 2, data: { tasks: [{ id: 'b' }] } } });
    assert.equal(second.statusCode, 200, second.body);

    const restored = await app.inject({ method: 'POST', url: `/api/projects/${id}/restore`, headers: { cookie }, payload: { revision: 2 } });
    assert.equal(restored.statusCode, 200, restored.body);
    const body = JSON.parse(restored.body);
    assert.equal(body.project.revision, 4, 'the restore is a new revision, not a rewrite');
    assert.deepEqual(body.data, { tasks: [{ id: 'a' }] });

    const revisions = await app.inject({ method: 'GET', url: `/api/projects/${id}/revisions`, headers: { cookie } });
    const numbers = JSON.parse(revisions.body).revisions.map((entry: { revision: number }) => entry.revision).sort();
    assert.deepEqual(numbers, [1, 2, 3, 4], "the creation, both saves and the restore are all still there");

    const missing = await app.inject({ method: 'POST', url: `/api/projects/${id}/restore`, headers: { cookie }, payload: { revision: 99 } });
    assert.equal(missing.statusCode, 404, missing.body);
  } finally {
    await app.close();
  }
});

test('a viewer is told by the server that they can read and not write', async () => {
  const app = await fresh();
  try {
    const ownerCookie = await signUp(app, 'owner@access.test');
    const created = await app.inject({ method: 'POST', url: '/api/projects', headers: { cookie: ownerCookie }, payload: { name: 'خط' } });
    const id = JSON.parse(created.body).project.id as string;
    const ownerView = await app.inject({ method: 'GET', url: `/api/projects/${id}`, headers: { cookie: ownerCookie } });
    assert.equal(JSON.parse(ownerView.body).project.access, 'write');

    const invite = await app.inject({
      method: 'POST', url: '/api/users/invite', headers: { cookie: ownerCookie },
      payload: { name: 'سارة', email: 'viewer@access.test', role: 'viewer' },
    });
    const temporary = JSON.parse(invite.body).temporaryPassword;
    const login = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { email: 'viewer@access.test', password: temporary } });
    const viewerCookie = cookieOf(login);
    await app.inject({
      method: 'POST', url: '/api/auth/change-password', headers: { cookie: viewerCookie },
      payload: { currentPassword: '', newPassword: 'viewer-pass-1' },
    });
    const relogin = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { email: 'viewer@access.test', password: 'viewer-pass-1' } });
    const viewerView = await app.inject({ method: 'GET', url: `/api/projects/${id}`, headers: { cookie: cookieOf(relogin) } });
    assert.equal(JSON.parse(viewerView.body).project.access, 'read');
    const list = await app.inject({ method: 'GET', url: '/api/projects', headers: { cookie: cookieOf(relogin) } });
    assert.equal(JSON.parse(list.body).projects[0].access, 'read');
  } finally {
    await app.close();
  }
});

test('the sector a factory picks at sign-up is kept, and a made-up one is dropped', async () => {
  const app = await fresh();
  try {
    const register = async (email: string, sector?: string) => {
      const response = await app.inject({
        method: 'POST', url: '/api/auth/register',
        payload: { orgName: 'مصنع الأجهزة', name: 'منى', email, password: 'strong-pass-1', ...(sector === undefined ? {} : { sector }) },
      });
      assert.equal(response.statusCode, 201, response.body);
      const cookie = cookieOf(response);
      const me = await app.inject({ method: 'GET', url: '/api/me', headers: { cookie } });
      assert.equal(me.statusCode, 200, me.body);
      const profile = JSON.parse(me.body);
      // 'absent' means the field was not answered at all; null means answered with no sector.
      return profile.org && 'sector' in profile.org ? profile.org.sector : 'absent';
    };

    assert.equal(await register('sector-a@test.local', 'home-appliances'), 'home-appliances');
    assert.equal(await register('sector-b@test.local', 'not a sector!'), null, 'a junk id is stored as no answer, not as a wrong sector');
    assert.equal(await register('sector-c@test.local'), null, 'a client that never sends a sector still registers');
  } finally {
    await app.close();
  }
});
