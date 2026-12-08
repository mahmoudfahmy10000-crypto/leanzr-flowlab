/**
 * Sharing one line with somebody from another factory. The factory itself never widens, and a
 * line that was not shared must not even be acknowledged.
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
  const app = await buildApp({ db, jwtSecret: 'shares-secret', cookieSecure: false });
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

const newProject = async (app: App, cookie: string, name: string) => {
  const created = await app.inject({ method: 'POST', url: '/api/projects', headers: { cookie }, payload: { name } });
  assert.equal(created.statusCode, 201, created.body);
  return JSON.parse(created.body).project.id as string;
};

test('a shared line is visible to that one person and to nobody else in their factory', async () => {
  const { app } = await fresh();
  try {
    const owner = await register(app, 'المصنع الأصلي', 'owner@share.test');
    const guest = await register(app, 'مصنع تاني', 'guest@share.test');
    const colleague = await register(app, 'مصنع تالت', 'colleague@share.test');
    const id = await newProject(app, owner, 'خط مشترك');

    const shared = await app.inject({ method: 'POST', url: `/api/projects/${id}/share`, headers: { cookie: owner }, payload: { email: 'guest@share.test', access: 'read' } });
    assert.equal(shared.statusCode, 201, shared.body);

    const list = JSON.parse((await app.inject({ method: 'GET', url: '/api/projects', headers: { cookie: guest } })).body).projects as { id: string; shared: boolean; access: string }[];
    assert.equal(list.length, 1);
    assert.equal(list[0].id, id);
    assert.equal(list[0].shared, true);
    assert.equal(list[0].access, 'read');

    const opened = await app.inject({ method: 'GET', url: `/api/projects/${id}`, headers: { cookie: guest } });
    assert.equal(opened.statusCode, 200, opened.body);

    const wrote = await app.inject({ method: 'PUT', url: `/api/projects/${id}`, headers: { cookie: guest }, payload: { revision: 1, data: { tasks: [] } } });
    assert.equal(wrote.statusCode, 403, wrote.body);

    // somebody else in a third factory sees nothing and is told nothing
    const stranger = await app.inject({ method: 'GET', url: `/api/projects/${id}`, headers: { cookie: colleague } });
    assert.equal(stranger.statusCode, 404, stranger.body);
    assert.equal(JSON.parse((await app.inject({ method: 'GET', url: '/api/projects', headers: { cookie: colleague } })).body).projects.length, 0);
  } finally {
    await app.close();
  }
});

test('a write share lets that person save, and the line still belongs to its own factory', async () => {
  const { app } = await fresh();
  try {
    const owner = await register(app, 'المصنع الأصلي', 'owner@write.test');
    const guest = await register(app, 'مصنع تاني', 'guest@write.test');
    const id = await newProject(app, owner, 'خط');

    await app.inject({ method: 'POST', url: `/api/projects/${id}/share`, headers: { cookie: owner }, payload: { email: 'guest@write.test', access: 'write' } });

    const saved = await app.inject({ method: 'PUT', url: `/api/projects/${id}`, headers: { cookie: guest }, payload: { revision: 1, data: { tasks: [{ id: 'x' }] } } });
    assert.equal(saved.statusCode, 200, saved.body);
    assert.equal(JSON.parse(saved.body).project.revision, 2);

    // the owning factory sees the new revision; the guest's own factory still has no lines
    const ownerView = JSON.parse((await app.inject({ method: 'GET', url: `/api/projects/${id}`, headers: { cookie: owner } })).body).project;
    assert.equal(ownerView.revision, 2);
    assert.equal(JSON.parse((await app.inject({ method: 'GET', url: '/api/projects', headers: { cookie: guest } })).body).projects.length, 1);

    // and the guest cannot pass it on
    const reshare = await app.inject({ method: 'POST', url: `/api/projects/${id}/share`, headers: { cookie: guest }, payload: { email: 'someone@else.test', access: 'read' } });
    assert.equal(reshare.statusCode, 403, reshare.body);
  } finally {
    await app.close();
  }
});

test('unsharing takes the line away, and a member of the same factory cannot be "shared" with', async () => {
  const { app } = await fresh();
  try {
    const owner = await register(app, 'المصنع الأصلي', 'owner@revoke.test');
    const guest = await register(app, 'مصنع تاني', 'guest@revoke.test');
    const id = await newProject(app, owner, 'خط');

    await app.inject({ method: 'POST', url: `/api/projects/${id}/share`, headers: { cookie: owner }, payload: { email: 'guest@revoke.test', access: 'read' } });
    const list = JSON.parse((await app.inject({ method: 'GET', url: `/api/projects/${id}/shares`, headers: { cookie: owner } })).body).shares as { user_id: string; email: string }[];
    assert.equal(list.length, 1);
    assert.equal(list[0].email, 'guest@revoke.test');

    const removed = await app.inject({ method: 'DELETE', url: `/api/projects/${id}/share/${list[0].user_id}`, headers: { cookie: owner } });
    assert.equal(removed.statusCode, 200, removed.body);
    const after = await app.inject({ method: 'GET', url: `/api/projects/${id}`, headers: { cookie: guest } });
    assert.equal(after.statusCode, 404, after.body);

    const invite = await app.inject({
      method: 'POST', url: '/api/users/invite', headers: { cookie: owner },
      payload: { name: 'زميل', email: 'mate@revoke.test', role: 'engineer' },
    });
    const sameFactory = await app.inject({ method: 'POST', url: `/api/projects/${id}/share`, headers: { cookie: owner }, payload: { email: 'mate@revoke.test', access: 'read' } });
    assert.equal(sameFactory.statusCode, 400, sameFactory.body);
    assert.equal(JSON.parse(sameFactory.body).error, 'already_in_factory');
    assert.equal(invite.statusCode, 201);
  } finally {
    await app.close();
  }
});
