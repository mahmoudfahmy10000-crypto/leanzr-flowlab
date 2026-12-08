/**
 * A first organisation so the app is not empty on first run.
 * Prints the one-time password; change it on first sign in.
 */
import 'dotenv/config';
import { createDb, migrate, newId } from './db/index.ts';
import { hashPassword } from './auth.ts';

const email = process.env.SEED_EMAIL ?? 'owner@leanzr.local';
const password = process.env.SEED_PASSWORD ?? 'leanzr-first-run';
const orgName = process.env.SEED_ORG ?? 'مصنع تجريبي';
const name = process.env.SEED_NAME ?? 'مالك المصنع';

const db = await createDb();
await migrate(db);
const existing = await db.query<{ id: string }>('SELECT id FROM users WHERE email = $1', [email]);
if (existing.rows.length) {
  console.log('seed skipped: user already exists:', email);
} else {
  const orgId = newId('org');
  const userId = newId('usr');
  await db.query('INSERT INTO organizations (id, name, plan, subscription_status) VALUES ($1,$2,$3,$4)', [orgId, orgName, 'trial', 'trialing']);
  await db.query(
    'INSERT INTO users (id, org_id, name, email, password_hash, role, locale, must_change_password) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)',
    [userId, orgId, name, email, await hashPassword(password), 'owner', 'ar', true],
  );
  const projectId = newId('prj');
  await db.query(
    'INSERT INTO projects (org_id, id, name, part_number, plant_location, data, revision, created_by, updated_by) VALUES ($1,$2,$3,$4,$5,$6,1,$7,$7)',
    [orgId, projectId, 'خط تجميع المروحة', 'FAN-400', 'خط 1', JSON.stringify({ tasks: [], stations: [], models: [] }), userId],
  );
  console.log('seeded organisation', orgName);
  console.log('sign in with:', email, '/', password, '(you will be asked to change it)');
}
await db.close();
