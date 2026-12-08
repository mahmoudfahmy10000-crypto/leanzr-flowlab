/**
 * How a database gets to the current schema.
 *
 * Every boot used to rewrite the check constraints on four tables. That takes a lock on each of
 * them to re-apply a rule that was already there, and it left no record of which change had
 * landed, so there was no way to tell a database that was up to date from one that was not. The
 * baseline now creates what is missing and the numbered files carry each change, once.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import { createDb, migrate, migrationsDir, schemaSql } from './db/index.ts';
import type { Db } from './db/index.ts';

const files = readdirSync(migrationsDir).filter((name) => name.endsWith('.sql')).sort();
const versions = async (db: Db) =>
  (await db.query<{ version: string }>('SELECT version FROM schema_migrations ORDER BY version')).rows.map((row) => row.version);

test('the baseline only creates what is missing and never rewrites a check on every boot', () => {
  assert.ok(files.length >= 2, 'the changes made after the first release are numbered files');
  assert.match(schemaSql, /CREATE TABLE IF NOT EXISTS schema_migrations/, 'the record of applied changes exists from the start');
  assert.doesNotMatch(schemaSql, /DROP CONSTRAINT/i, 'the baseline must not drop a constraint on every boot');
  assert.doesNotMatch(schemaSql, /ADD CONSTRAINT/i, 'the baseline must not re-add a constraint on every boot');
});

test('a fresh database gets every change once, and the next boot applies nothing', async () => {
  const db = await createDb('pglite:memory://');
  const first = await migrate(db);
  assert.deepEqual(first.applied, files, 'every numbered file is applied in order');
  assert.deepEqual(await versions(db), files, 'and recorded');

  const second = await migrate(db);
  assert.deepEqual(second.applied, [], 'a second boot has nothing to do');
  assert.deepEqual(await versions(db), files, 'and records nothing new');
  await db.close();
});

test('an older database catches up in place and keeps the rows it already had', async () => {
  const db = await createDb('pglite:memory://');
  await migrate(db);

  // Put it back to how it looked before the numbered files: the narrow Stripe check, no
  // super-admin column, and no record of either change having run.
  await db.exec(`
    DELETE FROM schema_migrations;
    ALTER TABLE organizations DROP CONSTRAINT IF EXISTS organizations_status_check;
    ALTER TABLE organizations ADD CONSTRAINT organizations_status_check
      CHECK (subscription_status IN ('trialing', 'active', 'canceled'));
    ALTER TABLE users DROP COLUMN IF EXISTS is_super_admin;
    INSERT INTO organizations (id, name, plan, subscription_status) VALUES ('org_old', 'مصنع قديم', 'trial', 'active');
  `);

  // The fixture really is the old database: it refuses a status Stripe sends.
  await assert.rejects(
    () => db.query("INSERT INTO organizations (id, name, plan, subscription_status) VALUES ('org_x', 'x', 'trial', 'unpaid')"),
    'the old check refuses a status Stripe actually sends',
  );

  const again = await migrate(db);
  assert.deepEqual(again.applied, files, 'the changes it is missing run');

  const column = await db.query<{ column_name: string }>(
    "SELECT column_name FROM information_schema.columns WHERE table_name = 'users' AND column_name = 'is_super_admin'",
  );
  assert.equal(column.rows.length, 1, 'the late column is back');

  const kept = await db.query<{ name: string }>("SELECT name FROM organizations WHERE id = 'org_old'");
  assert.equal(kept.rows[0]?.name, 'مصنع قديم', 'the factory that was already there is untouched');

  await db.query("INSERT INTO organizations (id, name, plan, subscription_status) VALUES ('org_x', 'x', 'trial', 'unpaid')");
  await db.query("INSERT INTO organizations (id, name, plan, subscription_status) VALUES ('org_y', 'y', 'trial', 'incomplete_expired')");
  await assert.rejects(
    () => db.query("INSERT INTO organizations (id, name, plan, subscription_status) VALUES ('org_z', 'z', 'trial', 'made_up')"),
    'a status that does not exist is still refused',
  );
  await db.close();
});
