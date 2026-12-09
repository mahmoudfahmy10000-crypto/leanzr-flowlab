/** The line list is a list: it carries what a list shows, not every line's whole data. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildApp } from './app.ts';

const cookieOf = (response: { headers: Record<string, unknown> }) => {
  const raw = response.headers['set-cookie'];
  const value = Array.isArray(raw) ? raw[0] : String(raw ?? '');
  return value.split(';')[0];
};

test('the line list returns summaries and the line itself still carries its data', async () => {
  const app = await buildApp({ jwtSecret: 'list-secret', cookieSecure: false, databaseUrl: 'pglite:memory://' });
  try {
    const registered = await app.inject({
      method: 'POST', url: '/api/auth/register',
      payload: { orgName: 'مصنع القائمة', name: 'مالك', email: 'list@test.local', password: 'strong-pass-1' },
    });
    assert.equal(registered.statusCode, 201, registered.body);
    const cookie = cookieOf(registered);
    const data = {
      id: 'prj_x', name: 'خط', partNumber: 'P-1', plantLocation: 'المصنع', lastModified: '2026-12-09T00:00:00.000Z',
      operatingParams: { demandUnitsPerPeriod: 300, demandPeriodDays: 1, shiftsPerDay: 1, hoursPerShift: 8, plannedDowntimeMinutesPerShift: 0, oeeTargetPercent: 85, targetBufferPercent: 5 },
      stations: [{ id: 'st-1', code: 'ST-01', name: 'قص', operatorCount: 1 }],
      tasks: [{ id: 't-1', code: 'OP-010', name: 'قص', duration: 40, category: 'VA', predecessors: [], assignedStationId: 'st-1', ergonomics: 'moderate' }],
      models: [], scenarios: [],
    };
    const created = await app.inject({
      method: 'POST', url: '/api/projects', headers: { cookie }, payload: { name: 'خط القائمة', data },
    });
    assert.equal(created.statusCode, 201, created.body);
    const projectId = JSON.parse(created.body).project.id as string;

    const list = await app.inject({ method: 'GET', url: '/api/projects', headers: { cookie } });
    assert.equal(list.statusCode, 200, list.body);
    const rows = JSON.parse(list.body).projects as Record<string, unknown>[];
    assert.equal(rows.length, 1);
    assert.equal('data' in rows[0], false, 'a list row must not carry the line data');
    for (const field of ['id', 'name', 'revision', 'updated_at']) assert.ok(field in rows[0], `list row is missing ${field}`);

    const one = await app.inject({ method: 'GET', url: `/api/projects/${projectId}`, headers: { cookie } });
    assert.equal(one.statusCode, 200, one.body);
    assert.equal(JSON.parse(one.body).project.data.stations[0].code, 'ST-01', 'opening the line still brings its data');
  } finally {
    await app.close();
  }
});
