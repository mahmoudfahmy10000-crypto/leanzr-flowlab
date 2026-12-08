import test from 'node:test';
import assert from 'node:assert/strict';
import { openDatabase } from './db.mjs';
import { createApp } from './app.mjs';

async function startServer() {
  const db = openDatabase(':memory:');
  const app = createApp({ db, distDir: '/nonexistent-dist', logger: { error() {} } });
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  return {
    db,
    base,
    close: () => new Promise((resolve) => server.close(() => { try { db.close(); } catch { /* closed */ } resolve(); })),
  };
}

function makeClient(base) {
  let cookie = '';
  const call = async (method, path, body, headers = {}) => {
    const response = await fetch(base + path, {
      method,
      headers: {
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
        ...(cookie ? { cookie } : {}),
        ...headers,
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    for (const entry of response.headers.getSetCookie?.() ?? []) {
      const pair = entry.split(';')[0];
      if (pair.startsWith('lz_session=')) cookie = pair;
    }
    const text = await response.text();
    let parsed = null;
    try { parsed = text ? JSON.parse(text) : null; } catch { parsed = text; }
    return { status: response.status, body: parsed };
  };
  return { call, get cookie() { return cookie; } };
}

const projectData = (overrides = {}) => ({
  id: 'local-1',
  name: 'خط التجميع أ',
  partNumber: 'PN-1',
  plantLocation: 'المصنع',
  lastModified: new Date().toISOString(),
  operatingParams: {
    demandUnitsPerPeriod: 400, demandPeriodDays: 1, shiftsPerDay: 1, hoursPerShift: 8,
    plannedDowntimeMinutesPerShift: 40, oeeTargetPercent: 85, targetBufferPercent: 5,
  },
  stations: [{ id: 's1', code: 'ST-01', name: 'محطة 1', operatorCount: 1 }],
  tasks: [
    { id: 't1', code: 'T1', name: 'مهمة 1', duration: 20, category: 'VA', predecessors: [], assignedStationId: 's1', ergonomics: 'low' },
    { id: 't2', code: 'T2', name: 'مهمة 2', duration: 15, category: 'VA', predecessors: ['t1'], assignedStationId: 's1', ergonomics: 'low' },
  ],
  scenarios: [],
  ...overrides,
});

const registerOwner = async (client, email = 'owner@factory.test') => {
  const result = await client.call('POST', '/api/auth/register', {
    email, name: 'محمود', password: 'strongpass123', orgName: 'مصنع النور',
  });
  assert.equal(result.status, 201, JSON.stringify(result.body));
  return result.body;
};

test('register, session, me, logout', async (t) => {
  const server = await startServer();
  t.after(() => server.close());
  const client = makeClient(server.base);

  const registered = await registerOwner(client);
  assert.equal(registered.user.email, 'owner@factory.test');
  assert.equal(registered.org.role, 'owner');
  assert.ok(client.cookie.startsWith('lz_session='));

  const me = await client.call('GET', '/api/auth/me');
  assert.equal(me.status, 200);
  assert.equal(me.body.user.name, 'محمود');

  const duplicate = await client.call('POST', '/api/auth/register', {
    email: 'owner@factory.test', name: 'x', password: 'strongpass123', orgName: 'x',
  });
  assert.equal(duplicate.status, 409);

  const loggedOut = await client.call('POST', '/api/auth/logout');
  assert.equal(loggedOut.status, 200);
  const afterLogout = await client.call('GET', '/api/auth/me');
  assert.equal(afterLogout.status, 401);
});

test('login rejects a wrong password and accepts the right one', async (t) => {
  const server = await startServer();
  t.after(() => server.close());
  const client = makeClient(server.base);
  await registerOwner(client);
  await client.call('POST', '/api/auth/logout');

  const wrong = await client.call('POST', '/api/auth/login', { email: 'owner@factory.test', password: 'nope' });
  assert.equal(wrong.status, 401);
  assert.equal(wrong.body.error, 'invalid_credentials');

  const right = await client.call('POST', '/api/auth/login', { email: 'owner@factory.test', password: 'strongpass123' });
  assert.equal(right.status, 200);
  assert.equal(right.body.user.email, 'owner@factory.test');
});

test('saving a project appends revisions instead of overwriting history', async (t) => {
  const server = await startServer();
  t.after(() => server.close());
  const client = makeClient(server.base);
  await registerOwner(client);

  const created = await client.call('POST', '/api/projects', { data: projectData() });
  assert.equal(created.status, 201);
  const projectId = created.body.project.id;
  assert.equal(created.body.project.revision, 1);

  const saved = await client.call('PUT', `/api/projects/${projectId}`, {
    data: projectData({ tasks: [{ ...projectData().tasks[0], duration: 25 }] }), baseRevision: 1, note: 'زمن جديد',
  });
  assert.equal(saved.status, 200);
  assert.equal(saved.body.project.revision, 2);

  const revisions = await client.call('GET', `/api/projects/${projectId}/revisions`);
  assert.equal(revisions.body.revisions.length, 2);
  assert.equal(revisions.body.revisions[0].revision, 2);
  assert.equal(revisions.body.revisions[0].note, 'زمن جديد');

  const old = await client.call('GET', `/api/projects/${projectId}/revisions/1`);
  assert.equal(old.body.data.tasks.length, 2);
  assert.equal(old.body.data.tasks[0].duration, 20);

  const restored = await client.call('POST', `/api/projects/${projectId}/revisions/1/restore`, {});
  assert.equal(restored.status, 200);
  assert.equal(restored.body.project.revision, 3);
  assert.equal(restored.body.data.tasks[0].duration, 20);
});

test('a stale base revision is refused with the current data, never overwritten', async (t) => {
  const server = await startServer();
  t.after(() => server.close());
  const client = makeClient(server.base);
  await registerOwner(client);
  const created = await client.call('POST', '/api/projects', { data: projectData() });
  const projectId = created.body.project.id;

  await client.call('PUT', `/api/projects/${projectId}`, { data: projectData(), baseRevision: 1 });
  const stale = await client.call('PUT', `/api/projects/${projectId}`, { data: projectData(), baseRevision: 1 });
  assert.equal(stale.status, 409);
  assert.equal(stale.body.error, 'revision_conflict');
  assert.equal(stale.body.current.revision, 2);
  assert.ok(stale.body.current.data.tasks.length > 0);
});

test('a viewer cannot write to the project', async (t) => {
  const server = await startServer();
  t.after(() => server.close());
  const owner = makeClient(server.base);
  await registerOwner(owner);
  const created = await owner.call('POST', '/api/projects', { data: projectData() });
  const projectId = created.body.project.id;

  const invited = await owner.call('POST', '/api/org/members', { email: 'viewer@factory.test', name: 'سامي', role: 'viewer' });
  assert.equal(invited.status, 201);
  assert.ok(invited.body.temporaryPassword.length >= 8);

  const viewer = makeClient(server.base);
  const login = await viewer.call('POST', '/api/auth/login', { email: 'viewer@factory.test', password: invited.body.temporaryPassword });
  assert.equal(login.status, 200);
  assert.equal(login.body.user.mustChangePassword, true);

  const read = await viewer.call('GET', `/api/projects/${projectId}`);
  assert.equal(read.status, 200);
  assert.equal(read.body.project.access, 'read');

  const write = await viewer.call('PUT', `/api/projects/${projectId}`, { data: projectData(), baseRevision: 1 });
  assert.equal(write.status, 403);
  assert.equal(write.body.error, 'read_only_access');
});

test('a new member changes the temporary password on first sign-in', async (t) => {
  const server = await startServer();
  t.after(() => server.close());
  const owner = makeClient(server.base);
  await registerOwner(owner);
  const invited = await owner.call('POST', '/api/org/members', { email: 'eng@factory.test', name: 'هندسة', role: 'engineer' });
  const member = makeClient(server.base);
  await member.call('POST', '/api/auth/login', { email: 'eng@factory.test', password: invited.body.temporaryPassword });

  const changed = await member.call('POST', '/api/auth/password', { currentPassword: '', newPassword: 'anotherpass1' });
  assert.equal(changed.status, 200);
  const me = await member.call('GET', '/api/auth/me');
  assert.equal(me.body.user.mustChangePassword, false);

  const relogin = await member.call('POST', '/api/auth/login', { email: 'eng@factory.test', password: 'anotherpass1' });
  assert.equal(relogin.status, 200);
});

test('a time study writes measured standard times into the project as a new revision', async (t) => {
  const server = await startServer();
  t.after(() => server.close());
  const client = makeClient(server.base);
  await registerOwner(client);
  const created = await client.call('POST', '/api/projects', { data: projectData() });
  const projectId = created.body.project.id;

  const study = await client.call('POST', `/api/projects/${projectId}/studies`, { name: 'دراسة الوردية الصبح' });
  assert.equal(study.status, 201);
  const studyId = study.body.study.id;

  const elements = [
    { id: 'e1', name: 'تغليف', taskId: 't1', rating: 100, allowance: 10, frequency: 1, cycles: [12, 12, 12, 12] },
    { id: 'e2', name: 'لحام', taskId: 't2', rating: 100, allowance: 0, frequency: 1, cycles: [] },
  ];
  const saved = await client.call('PUT', `/api/studies/${studyId}`, { elements });
  assert.equal(saved.status, 200);
  assert.equal(saved.body.computed.elements[0].complete, true);
  assert.equal(saved.body.computed.elements[1].complete, false);

  const applied = await client.call('POST', `/api/studies/${studyId}/apply`, {
    mappings: [{ elementId: 'e1', taskId: 't1' }, { elementId: 'e2', taskId: 't2' }],
  });
  assert.equal(applied.status, 200);
  assert.equal(applied.body.applied.length, 1);
  assert.equal(applied.body.skipped.length, 1);
  assert.equal(applied.body.skipped[0].reason, 'element_has_no_observations');
  assert.equal(applied.body.project.revision, 2);

  const task = applied.body.data.tasks.find((entry) => entry.id === 't1');
  assert.ok(Math.abs(task.duration - 13.2) < 1e-9, `expected 13.2, got ${task.duration}`);
  const untouched = applied.body.data.tasks.find((entry) => entry.id === 't2');
  assert.equal(untouched.duration, 15);
});

test('applying a study with no observations is refused instead of writing zeros', async (t) => {
  const server = await startServer();
  t.after(() => server.close());
  const client = makeClient(server.base);
  await registerOwner(client);
  const created = await client.call('POST', '/api/projects', { data: projectData() });
  const study = await client.call('POST', `/api/projects/${created.body.project.id}/studies`, { name: 'فاضي' });
  await client.call('PUT', `/api/studies/${study.body.study.id}`, {
    elements: [{ id: 'e1', name: 'x', taskId: 't1', rating: 100, allowance: 0, frequency: 1, cycles: [] }],
  });
  const applied = await client.call('POST', `/api/studies/${study.body.study.id}/apply`, {
    mappings: [{ elementId: 'e1', taskId: 't1' }],
  });
  assert.equal(applied.status, 409);
  assert.equal(applied.body.error, 'nothing_to_apply');
});

test('cross-origin writes are blocked and unauthenticated reads are refused', async (t) => {
  const server = await startServer();
  t.after(() => server.close());
  const client = makeClient(server.base);
  const anonymous = await client.call('GET', '/api/projects');
  assert.equal(anonymous.status, 401);

  await registerOwner(client);
  const blocked = await client.call('POST', '/api/projects', { data: projectData() }, { origin: 'https://evil.example' });
  assert.equal(blocked.status, 403);
  assert.equal(blocked.body.error, 'cross_origin_write_blocked');
});

test('project payloads that are not a project are rejected', async (t) => {
  const server = await startServer();
  t.after(() => server.close());
  const client = makeClient(server.base);
  await registerOwner(client);
  const bad = await client.call('POST', '/api/projects', { data: { id: 'x', name: 'no stations' } });
  assert.equal(bad.status, 400);
  assert.equal(bad.body.error, 'stations_must_be_array');
});

test('health endpoint reports the storage driver', async (t) => {
  const server = await startServer();
  t.after(() => server.close());
  const response = await fetch(`${server.base}/api/health`);
  const body = await response.json();
  assert.equal(body.ok, true);
  assert.ok(['better-sqlite3', 'node:sqlite'].includes(body.driver));
});
