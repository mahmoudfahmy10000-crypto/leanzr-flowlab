/**
 * The plan limits, and where the count is taken.
 *
 * A limit counted in one query and written in another lets two requests that arrive together both
 * find the last seat free: a trial factory ends up with four members and the owner never sees a
 * refusal. The count and the write now happen inside one transaction with the factory's row
 * locked, so the second request waits for the first to commit and then counts what it wrote.
 *
 * That lock cannot be observed from here. The in-process database the tests run on holds one
 * connection and does not put a second reader behind a row lock, so a concurrent test would pass
 * whether or not the lock exists. What is asserted below is the gate itself, in order, and that a
 * refusal writes nothing.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildApp } from './app.ts';
import { createDb, migrate } from './db/index.ts';

const cookieOf = (response: { headers: Record<string, unknown> }) => {
  const raw = response.headers['set-cookie'];
  return (Array.isArray(raw) ? raw[0] : String(raw ?? '')).split(';')[0];
};

const fresh = async () => {
  const db = await createDb('pglite:memory://');
  await migrate(db);
  const app = await buildApp({ db, jwtSecret: 'limits-secret', cookieSecure: false });
  return { app, db };
};
type App = Awaited<ReturnType<typeof fresh>>['app'];

const register = async (app: App) => {
  const response = await app.inject({
    method: 'POST', url: '/api/auth/register',
    payload: { orgName: 'مصنع الحدود', name: 'مالك', email: 'owner@limits.test', password: 'strong-pass-1' },
  });
  assert.equal(response.statusCode, 201, response.body);
  return cookieOf(response);
};

const invite = (app: App, cookie: string, email: string) =>
  app.inject({
    method: 'POST', url: '/api/users/invite', headers: { cookie },
    payload: { name: 'عضو', email, role: 'viewer' },
  });

const newProject = (app: App, cookie: string, name: string) =>
  app.inject({ method: 'POST', url: '/api/projects', headers: { cookie }, payload: { name } });

test('a trial factory gets three lines and the fourth is refused with the limit named', async () => {
  const { app, db } = await fresh();
  const cookie = await register(app);

  for (const name of ['خط ١', 'خط ٢', 'خط ٣']) {
    const made = await newProject(app, cookie, name);
    assert.equal(made.statusCode, 201, made.body);
  }

  const fourth = await newProject(app, cookie, 'خط ٤');
  assert.equal(fourth.statusCode, 402);
  const refusal = JSON.parse(fourth.body);
  assert.equal(refusal.error, 'plan_line_limit');
  assert.equal(refusal.limit, 3, 'the refusal says what the limit is, not just that it was hit');

  const list = await app.inject({ method: 'GET', url: '/api/projects', headers: { cookie } });
  assert.equal(JSON.parse(list.body).projects.length, 3, 'the refused line was not written');
  await db.close();
});

test('a trial factory gets three members and the fourth is refused, with nothing written', async () => {
  const { app, db } = await fresh();
  const cookie = await register(app);

  for (const email of ['a@limits.test', 'b@limits.test']) {
    const added = await invite(app, cookie, email);
    assert.equal(added.statusCode, 201, added.body);
  }

  const fourth = await invite(app, cookie, 'c@limits.test');
  assert.equal(fourth.statusCode, 402);
  assert.equal(JSON.parse(fourth.body).error, 'plan_member_limit');

  const members = await app.inject({ method: 'GET', url: '/api/users', headers: { cookie } });
  const people = JSON.parse(members.body).users as { email: string }[];
  assert.equal(people.length, 3, 'the refused member was not written');
  assert.equal(people.some((person) => person.email === 'c@limits.test'), false, 'and no account was left behind for that address');
  await db.close();
});

test('the seat a disabled member frees is usable again', async () => {
  const { app, db } = await fresh();
  const cookie = await register(app);

  const first = await invite(app, cookie, 'a@limits.test');
  await invite(app, cookie, 'b@limits.test');
  const firstId = JSON.parse(first.body).user.id as string;

  const disabled = await app.inject({ method: 'POST', url: `/api/users/${firstId}/disable`, headers: { cookie } });
  assert.equal(disabled.statusCode, 200, disabled.body);

  const refill = await invite(app, cookie, 'c@limits.test');
  assert.equal(refill.statusCode, 201, 'a disabled member does not hold a seat: ' + refill.body);
  await db.close();
});
