/**
 * A first organisation so the app is not empty on first run.
 *
 * The account it creates is a full member of the factory it creates: without the membership row
 * the owner could sign in and then be refused with no_factory, which is how the documented first
 * run used to break.
 */
import 'dotenv/config';
import { createDb, migrate, newId, type Db } from './db/index.ts';
import { hashPassword } from './auth.ts';
import { egyptianSampleProject } from '../src/utils/sample-line.ts';

export interface SeedOptions {
  email?: string;
  password?: string;
  orgName?: string;
  name?: string;
}

export interface SeedResult {
  created: boolean;
  email: string;
  password: string;
  orgId: string | null;
  userId: string | null;
  projectId: string | null;
}

export async function seedDemo(db: Db, options: SeedOptions = {}): Promise<SeedResult> {
  const email = options.email ?? process.env.SEED_EMAIL ?? 'owner@leanzr.local';
  const password = options.password ?? process.env.SEED_PASSWORD ?? 'leanzr-first-run';
  const orgName = options.orgName ?? process.env.SEED_ORG ?? 'مصنع تجريبي';
  const name = options.name ?? process.env.SEED_NAME ?? 'مالك المصنع';

  await migrate(db);
  const existing = await db.query<{ id: string; org_id: string }>('SELECT id, org_id FROM users WHERE email = $1', [email]);
  if (existing.rows.length) {
    return { created: false, email, password, orgId: existing.rows[0].org_id, userId: existing.rows[0].id, projectId: null };
  }

  const orgId = newId('org');
  const userId = newId('usr');
  const projectId = newId('prj');
  // The same starting line the app offers a new factory, so the first screen is a real line with
  // stations, times and a takt rather than an empty shell.
  const line = egyptianSampleProject();
  const data = { ...line, id: projectId, lastModified: new Date().toISOString() };

  await db.transaction(async (q) => {
    await q('INSERT INTO organizations (id, name, plan, subscription_status) VALUES ($1,$2,$3,$4)', [orgId, orgName, 'trial', 'trialing']);
    await q(
      'INSERT INTO users (id, org_id, name, email, password_hash, role, locale, must_change_password) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)',
      [userId, orgId, name, email, await hashPassword(password), 'owner', 'ar', true],
    );
    // The membership is what makes the account belong to the factory: sign-in looks it up.
    await q('INSERT INTO memberships (id, user_id, org_id, role) VALUES ($1,$2,$3,$4)', [newId('mem'), userId, orgId, 'owner']);
    await q(
      'INSERT INTO projects (org_id, id, name, part_number, plant_location, data, revision, created_by, updated_by) VALUES ($1,$2,$3,$4,$5,$6,1,$7,$7)',
      [orgId, projectId, data.name, data.partNumber, data.plantLocation, JSON.stringify(data), userId],
    );
  });

  return { created: true, email, password, orgId, userId, projectId };
}

const invokedDirectly = process.argv[1] !== undefined && /seed\.(ts|js|mjs)$/.test(process.argv[1]);
if (invokedDirectly) {
  const db = await createDb();
  const result = await seedDemo(db);
  if (result.created) {
    console.log('seeded organisation with a starter line');
    console.log('sign in with:', result.email, '/', result.password, '(you will be asked to change it)');
  } else {
    console.log('seed skipped: user already exists:', result.email);
  }
  await db.close();
}
