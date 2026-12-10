/**
 * Element templates belong to the factory, not the phone: an engineer who names the elements of an
 * operation on one device finds the same names on the next one, and another factory never sees them.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildApp } from './app.ts';

const cookieOf = (response: { headers: Record<string, unknown> }) => {
  const raw = response.headers['set-cookie'];
  const value = Array.isArray(raw) ? raw[0] : String(raw ?? '');
  return value.split(';')[0];
};

const entries = [
  { name: 'فتح الباب', typicalSeconds: 2.4 },
  { name: 'شيك', typicalSeconds: 4.1 },
  { name: 'قفل', typicalSeconds: 1.8 },
];

test('a named operation is saved once and found again from the factory, and not by another factory', async () => {
  const app = await buildApp({ jwtSecret: 'tpl-secret', cookieSecure: false, databaseUrl: 'pglite:memory://' });
  try {
    const owner = await app.inject({
      method: 'POST', url: '/api/auth/register',
      payload: { orgName: 'مصنع القوالب', name: 'مالك', email: 'tpl@test.local', password: 'strong-pass-1' },
    });
    assert.equal(owner.statusCode, 201, owner.body);
    const cookie = cookieOf(owner);

    const saved = await app.inject({
      method: 'POST', url: '/api/element-templates', headers: { cookie },
      payload: { operationName: 'تجهيز ماكينة غسيل', entries, motion: { elementCount: 3, mean: [0.12, 0.31, 0.18], peak: [0.4, 0.9, 0.5] } },
    });
    assert.equal(saved.statusCode, 201, saved.body);
    const templateId = JSON.parse(saved.body).template.id as string;

    const listed = await app.inject({ method: 'GET', url: '/api/element-templates', headers: { cookie } });
    assert.equal(listed.statusCode, 200, listed.body);
    const rows = JSON.parse(listed.body).templates as Array<Record<string, unknown>>;
    assert.equal(rows.length, 1);
    assert.equal(rows[0].operation_name, 'تجهيز ماكينة غسيل');
    const savedEntries = rows[0].entries as Array<{ name: string; typicalSeconds: number }>;
    assert.deepEqual(savedEntries.map((item) => item.name), ['فتح الباب', 'شيك', 'قفل'], 'the order is the meaning');
    assert.equal(savedEntries[1].typicalSeconds, 4.1);

    const other = await app.inject({
      method: 'POST', url: '/api/auth/register',
      payload: { orgName: 'مصنع تاني', name: 'مالك', email: 'tpl2@test.local', password: 'strong-pass-1' },
    });
    const otherCookie = cookieOf(other);
    const otherList = await app.inject({ method: 'GET', url: '/api/element-templates', headers: { cookie: otherCookie } });
    assert.equal(JSON.parse(otherList.body).templates.length, 0, 'another factory sees nothing of this one');

    const foreignDelete = await app.inject({ method: 'DELETE', url: `/api/element-templates/${templateId}`, headers: { cookie: otherCookie } });
    assert.equal(foreignDelete.statusCode, 404, 'and cannot delete it either');

    const deleted = await app.inject({ method: 'DELETE', url: `/api/element-templates/${templateId}`, headers: { cookie } });
    assert.equal(deleted.statusCode, 200, deleted.body);
    const after = await app.inject({ method: 'GET', url: '/api/element-templates', headers: { cookie } });
    assert.equal(JSON.parse(after.body).templates.length, 0);
  } finally {
    await app.close();
  }
});

test('a template with no operation name, no elements or an unnamed element is refused', async () => {
  const app = await buildApp({ jwtSecret: 'tpl-secret', cookieSecure: false, databaseUrl: 'pglite:memory://' });
  try {
    const registered = await app.inject({
      method: 'POST', url: '/api/auth/register',
      payload: { orgName: 'مصنع الرفض', name: 'مالك', email: 'tpl3@test.local', password: 'strong-pass-1' },
    });
    const cookie = cookieOf(registered);
    for (const payload of [
      { operationName: '', entries },
      { operationName: 'تجهيز', entries: [] },
      { operationName: 'تجهيز', entries: [{ name: '  ', typicalSeconds: 2 }] },
      { operationName: 'تجهيز', entries: [{ name: 'فتح', typicalSeconds: 0 }] },
    ]) {
      const response = await app.inject({ method: 'POST', url: '/api/element-templates', headers: { cookie }, payload });
      assert.equal(response.statusCode, 400, `accepted an unusable template: ${JSON.stringify(payload)}`);
      assert.equal(JSON.parse(response.body).error, 'element_template_invalid');
    }
  } finally {
    await app.close();
  }
});
