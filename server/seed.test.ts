/**
 * The first run the README promises: seed a factory, sign in with the printed account, and land
 * on a real line. The seed used to create the owner without a membership, so sign-in answered
 * 403 no_factory and the documented first login could not be completed.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createDb, newId } from './db/index.ts';
import { buildApp } from './app.ts';
import { seedDemo } from './seed.ts';
import { hashPassword } from './auth.ts';
import { validateProject } from '../src/utils/project-validation.ts';

const cookieOf = (response: { headers: Record<string, unknown> }) => {
  const raw = response.headers['set-cookie'];
  const value = Array.isArray(raw) ? raw[0] : String(raw ?? '');
  return value.split(';')[0];
};

test('the seeded owner can sign in and finds a real line waiting', async () => {
  const db = await createDb('pglite:memory://');
  const seeded = await seedDemo(db, { email: 'owner@seed.test', password: 'seed-pass-1' });
  assert.equal(seeded.created, true);
  assert.ok(seeded.orgId && seeded.userId && seeded.projectId);

  const app = await buildApp({ db, jwtSecret: 'seed-secret', cookieSecure: false });
  try {
    const login = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { email: seeded.email, password: seeded.password } });
    assert.equal(login.statusCode, 200, login.body);
    assert.equal(JSON.parse(login.body).mustChangePassword, true, 'the first sign-in still forces a new password');
    // The forced change is part of the documented first run: the owner sets a password, then works.
    const changed = await app.inject({
      method: 'POST', url: '/api/auth/change-password', headers: { cookie: cookieOf(login) },
      payload: { currentPassword: seeded.password, newPassword: 'seed-pass-2' },
    });
    assert.equal(changed.statusCode, 200, changed.body);
    const cookie = cookieOf(changed);

    const me = await app.inject({ method: 'GET', url: '/api/me', headers: { cookie } });
    assert.equal(me.statusCode, 200, me.body);
    assert.equal(JSON.parse(me.body).org.id, seeded.orgId);

    const list = await app.inject({ method: 'GET', url: '/api/projects', headers: { cookie } });
    assert.equal(list.statusCode, 200, list.body);
    const projects = JSON.parse(list.body).projects as { id: string }[];
    assert.equal(projects.length, 1, 'the factory starts with one line, not an empty workspace');

    const detail = await app.inject({ method: 'GET', url: `/api/projects/${projects[0].id}`, headers: { cookie } });
    assert.equal(detail.statusCode, 200, detail.body);
    // The route returns the stored record: its meta, and the line itself under data.
    const project = JSON.parse(detail.body).project.data;
    assert.deepEqual(validateProject(project).issues, [], 'and that line is a valid project the studio can open');
    assert.ok(project.stations.length >= 5, 'with the sample stages on it');
    assert.ok(project.tasks.length >= 8, 'and the operations');
  } finally {
    await app.close();
  }
});

test('seeding twice leaves the first factory alone', async () => {
  const db = await createDb('pglite:memory://');
  const first = await seedDemo(db, { email: 'twice@seed.test', password: 'seed-pass-1' });
  const second = await seedDemo(db, { email: 'twice@seed.test', password: 'seed-pass-1' });
  assert.equal(first.created, true);
  assert.equal(second.created, false);
  const users = await db.query<{ count: string }>('SELECT count(*)::text AS count FROM users WHERE email = $1', ['twice@seed.test']);
  assert.equal(users.rows[0].count, '1');
  await db.close();
});

test('an account with no factory is refused, which is why the membership row is not optional', async () => {
  const db = await createDb('pglite:memory://');
  const app = await buildApp({ db, jwtSecret: 'seed-secret', cookieSecure: false });
  try {
    // Exactly the shape the seed used to leave behind: a user, an organisation, no membership.
    const orgId = newId('org');
    const userId = newId('usr');
    await db.query('INSERT INTO organizations (id, name, plan, subscription_status) VALUES ($1,$2,$3,$4)', [orgId, 'مصنع', 'trial', 'trialing']);
    await db.query(
      'INSERT INTO users (id, org_id, name, email, password_hash, role, locale, must_change_password) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)',
      [userId, orgId, 'مالك', 'orphan@seed.test', await hashPassword('seed-pass-1'), 'owner', 'ar', false],
    );
    const login = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { email: 'orphan@seed.test', password: 'seed-pass-1' } });
    assert.equal(login.statusCode, 403, login.body);
    assert.equal(JSON.parse(login.body).error, 'no_factory');
  } finally {
    await app.close();
  }
});
