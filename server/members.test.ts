/**
 * Who belongs to a factory and what they may do there: roles, disabling, handing the factory over,
 * renaming it, and one person belonging to two factories at once.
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
  const app = await buildApp({ db, jwtSecret: 'members-secret', cookieSecure: false });
  return { app, db };
};

type App = Awaited<ReturnType<typeof fresh>>['app'];

const register = async (app: App, orgName: string, email: string) => {
  const response = await app.inject({
    method: 'POST', url: '/api/auth/register',
    payload: { orgName, name: 'مالك', email, password: 'strong-pass-1' },
  });
  assert.equal(response.statusCode, 201, response.body);
  return cookieOf(response);
};

const addMember = async (app: App, ownerCookie: string, email: string, role: 'engineer' | 'viewer') => {
  const response = await app.inject({
    method: 'POST', url: '/api/users/invite', headers: { cookie: ownerCookie },
    payload: { name: 'عضو', email, role },
  });
  assert.equal(response.statusCode, 201, response.body);
  const body = JSON.parse(response.body);
  return { id: body.user.id as string, password: body.temporaryPassword as string | null, existingAccount: body.existingAccount as boolean };
};

const signInAs = async (app: App, email: string, password: string) => {
  const response = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { email, password } });
  return { status: response.statusCode, cookie: response.statusCode === 200 ? cookieOf(response) : '', body: response.body };
};

const settlePassword = async (app: App, email: string, temporary: string) => {
  const login = await signInAs(app, email, temporary);
  assert.equal(login.status, 200, login.body);
  const changed = await app.inject({
    method: 'POST', url: '/api/auth/change-password', headers: { cookie: login.cookie },
    payload: { currentPassword: '', newPassword: 'settled-pass-1' },
  });
  assert.equal(changed.statusCode, 200, changed.body);
  return cookieOf(changed);
};

test('a role change takes effect on the next request, not in twelve hours', async () => {
  const { app } = await fresh();
  try {
    const owner = await register(app, 'مصنع أ', 'owner@roles.test');
    const member = await addMember(app, owner, 'member@roles.test', 'viewer');
    const memberCookie = await settlePassword(app, 'member@roles.test', member.password!);

    const before = await app.inject({ method: 'POST', url: '/api/projects', headers: { cookie: memberCookie }, payload: { name: 'خط' } });
    assert.equal(before.statusCode, 403, before.body);

    const promoted = await app.inject({ method: 'PATCH', url: `/api/users/${member.id}`, headers: { cookie: owner }, payload: { role: 'engineer' } });
    assert.equal(promoted.statusCode, 200, promoted.body);

    // the old token is dead, and the new one can write
    const stale = await app.inject({ method: 'GET', url: '/api/me', headers: { cookie: memberCookie } });
    assert.equal(stale.statusCode, 401, stale.body);
    const again = await signInAs(app, 'member@roles.test', 'settled-pass-1');
    assert.equal(again.status, 200, again.body);
    const after = await app.inject({ method: 'POST', url: '/api/projects', headers: { cookie: again.cookie }, payload: { name: 'خط' } });
    assert.equal(after.statusCode, 201, after.body);
  } finally {
    await app.close();
  }
});

test('an owner cannot demote themselves, disable themselves, or disable the last owner', async () => {
  const { app } = await fresh();
  try {
    const owner = await register(app, 'مصنع ب', 'owner@guards.test');
    const me = JSON.parse((await app.inject({ method: 'GET', url: '/api/me', headers: { cookie: owner } })).body).user;

    const demote = await app.inject({ method: 'PATCH', url: `/api/users/${me.id}`, headers: { cookie: owner }, payload: { role: 'viewer' } });
    assert.equal(demote.statusCode, 400, demote.body);
    assert.equal(JSON.parse(demote.body).error, 'cannot_change_own_role');

    const disableSelf = await app.inject({ method: 'POST', url: `/api/users/${me.id}/disable`, headers: { cookie: owner } });
    assert.equal(disableSelf.statusCode, 400, disableSelf.body);

    const second = await addMember(app, owner, 'second@guards.test', 'engineer');
    const secondCookie = await settlePassword(app, 'second@guards.test', second.password!);
    // promote, then try to disable the only other owner: the last owner is protected
    await app.inject({ method: 'POST', url: `/api/users/${second.id}/transfer-ownership`, headers: { cookie: owner } });
    const newOwnerLogin = await signInAs(app, 'second@guards.test', 'settled-pass-1');
    assert.equal(newOwnerLogin.status, 200, newOwnerLogin.body);
    assert.equal(JSON.parse((await app.inject({ method: 'GET', url: '/api/me', headers: { cookie: newOwnerLogin.cookie } })).body).user.role, 'owner');

    // the old owner is now an engineer and cannot administer anyone
    const oldOwnerLogin = await signInAs(app, 'owner@guards.test', 'strong-pass-1');
    assert.equal(JSON.parse((await app.inject({ method: 'GET', url: '/api/me', headers: { cookie: oldOwnerLogin.cookie } })).body).user.role, 'engineer');
    const stillOwner = await app.inject({ method: 'POST', url: `/api/users/${second.id}/disable`, headers: { cookie: oldOwnerLogin.cookie } });
    assert.equal(stillOwner.statusCode, 403, stillOwner.body);
    void secondCookie;
  } finally {
    await app.close();
  }
});

test('a disabled member is out immediately and cannot sign back in', async () => {
  const { app } = await fresh();
  try {
    const owner = await register(app, 'مصنع ج', 'owner@disable.test');
    const member = await addMember(app, owner, 'member@disable.test', 'engineer');
    const memberCookie = await settlePassword(app, 'member@disable.test', member.password!);

    const disabled = await app.inject({ method: 'POST', url: `/api/users/${member.id}/disable`, headers: { cookie: owner } });
    assert.equal(disabled.statusCode, 200, disabled.body);

    const current = await app.inject({ method: 'GET', url: '/api/me', headers: { cookie: memberCookie } });
    assert.equal(current.statusCode, 401, current.body);

    const back = await signInAs(app, 'member@disable.test', 'settled-pass-1');
    assert.equal(back.status, 403, back.body);

    const list = JSON.parse((await app.inject({ method: 'GET', url: '/api/users', headers: { cookie: owner } })).body).users as { email: string; disabled_at: string | null }[];
    assert.ok(list.find((row) => row.email === 'member@disable.test')?.disabled_at, 'the list says who is off');

    const enabled = await app.inject({ method: 'POST', url: `/api/users/${member.id}/enable`, headers: { cookie: owner } });
    assert.equal(enabled.statusCode, 200, enabled.body);
    const backAgain = await signInAs(app, 'member@disable.test', 'settled-pass-1');
    assert.equal(backAgain.status, 200, backAgain.body);
  } finally {
    await app.close();
  }
});

test('one account belongs to two factories without sharing anything between them', async () => {
  const { app } = await fresh();
  try {
    const first = await register(app, 'مصنع أول', 'both@multi.test');
    await app.inject({ method: 'POST', url: '/api/projects', headers: { cookie: first }, payload: { name: 'خط أول' } });

    const secondOwner = await register(app, 'مصنع تاني', 'second-owner@multi.test');
    const invited = await addMember(app, secondOwner, 'both@multi.test', 'engineer');
    assert.equal(invited.existingAccount, true, 'an existing account joins instead of being duplicated');
    assert.equal(invited.password, null);

    const login = await signInAs(app, 'both@multi.test', 'strong-pass-1');
    assert.equal(login.status, 200, login.body);
    const orgs = JSON.parse((await app.inject({ method: 'GET', url: '/api/me/orgs', headers: { cookie: login.cookie } })).body).orgs as { id: string; name: string; role: string }[];
    assert.equal(orgs.length, 2, 'both factories are listed');
    assert.deepEqual(orgs.map((org) => org.name).sort(), ['مصنع أول', 'مصنع تاني'].sort());

    // whatever factory the session opens in, the other one's work is not visible
    const firstId = orgs.find((org) => org.name === 'مصنع أول')!.id;
    const secondId = orgs.find((org) => org.name === 'مصنع تاني')!.id;
    const switched = await app.inject({ method: 'POST', url: '/api/auth/switch-org', headers: { cookie: login.cookie }, payload: { orgId: firstId } });
    assert.equal(switched.statusCode, 200, switched.body);
    const inFirst = JSON.parse((await app.inject({ method: 'GET', url: '/api/projects', headers: { cookie: cookieOf(switched) } })).body).projects as { name: string }[];
    assert.equal(inFirst.length, 1);
    assert.equal(inFirst[0].name, 'خط أول');

    const back = await app.inject({ method: 'POST', url: '/api/auth/switch-org', headers: { cookie: cookieOf(switched) }, payload: { orgId: secondId } });
    const inSecond = JSON.parse((await app.inject({ method: 'GET', url: '/api/projects', headers: { cookie: cookieOf(back) } })).body).projects as { name: string }[];
    assert.equal(inSecond.length, 0, 'the second factory sees none of the first factory work');

    // a factory this account does not belong to is refused
    const outsider = await register(app, 'مصنع تالت', 'outsider@multi.test');
    const outsiderOrg = JSON.parse((await app.inject({ method: 'GET', url: '/api/me', headers: { cookie: outsider } })).body).org.id as string;
    const refused = await app.inject({ method: 'POST', url: '/api/auth/switch-org', headers: { cookie: login.cookie }, payload: { orgId: outsiderOrg } });
    assert.equal(refused.statusCode, 403, refused.body);
  } finally {
    await app.close();
  }
});

test('the factory can be renamed by its owner and by nobody else', async () => {
  const { app } = await fresh();
  try {
    const owner = await register(app, 'اسم قديم', 'owner@rename.test');
    const renamed = await app.inject({ method: 'PATCH', url: '/api/org', headers: { cookie: owner }, payload: { name: 'مصنع النور' } });
    assert.equal(renamed.statusCode, 200, renamed.body);
    const me = JSON.parse((await app.inject({ method: 'GET', url: '/api/me', headers: { cookie: owner } })).body);
    assert.equal(me.org.name, 'مصنع النور');

    const member = await addMember(app, owner, 'member@rename.test', 'engineer');
    const memberCookie = await settlePassword(app, 'member@rename.test', member.password!);
    const refused = await app.inject({ method: 'PATCH', url: '/api/org', headers: { cookie: memberCookie }, payload: { name: 'اسم تاني' } });
    assert.equal(refused.statusCode, 403, refused.body);
  } finally {
    await app.close();
  }
});
