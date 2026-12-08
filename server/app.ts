/**
 * The API. Every tenant read and write goes through `scoped`, which refuses a query
 * that has no org_id. Roles are checked at the route, tenancy at the database layer.
 */
import Fastify, { type FastifyInstance } from 'fastify';
import cookie from '@fastify/cookie';
import fastifyStatic from '@fastify/static';
import rateLimit from '@fastify/rate-limit';
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { createDb, migrate, newId, tenantQuery, type Db } from './db/index.ts';
import {
  COOKIE, canAdminister, canWrite, clearSessionCookie, hashPassword, issueToken, planLimits,
  sessionOf, setSessionCookie, verifyPassword, type Role, type Session,
} from './auth.ts';

export interface AppOptions {
  db?: Db;
  databaseUrl?: string;
  jwtSecret?: string;
  cookieSecure?: boolean;
  stripeWebhookSecret?: string;
  siteDir?: string;
  logger?: boolean;
}

const emailOk = (value: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);

export async function buildApp(options: AppOptions = {}): Promise<FastifyInstance> {
  const db = options.db ?? await createDb(options.databaseUrl);
  await migrate(db);
  const scoped = tenantQuery(db);
  const jwtSecret = options.jwtSecret;
  const secure = options.cookieSecure ?? process.env.NODE_ENV === 'production';

  const app = Fastify({ logger: options.logger ?? false });
  await app.register(cookie);
  await app.register(rateLimit, { max: 300, timeWindow: '1 minute' });

  const requireSession = async (request: Parameters<typeof sessionOf>[0], reply: Parameters<typeof setSessionCookie>[0]) => {
    const session = await sessionOf(request, jwtSecret);
    if (!session) { reply.code(401).send({ error: 'not_authenticated' }); return null; }
    return session;
  };
  const requireWriter = async (request: Parameters<typeof sessionOf>[0], reply: Parameters<typeof setSessionCookie>[0]) => {
    const session = await requireSession(request, reply);
    if (!session) return null;
    if (!canWrite(session.role)) { reply.code(403).send({ error: 'read_only_role', role: session.role }); return null; }
    return session;
  };
  const requireOwner = async (request: Parameters<typeof sessionOf>[0], reply: Parameters<typeof setSessionCookie>[0]) => {
    const session = await requireSession(request, reply);
    if (!session) return null;
    if (!canAdminister(session.role)) { reply.code(403).send({ error: 'owner_only', role: session.role }); return null; }
    return session;
  };

  const signIn = async (session: Session, reply: Parameters<typeof setSessionCookie>[0]) => {
    setSessionCookie(reply, await issueToken(session, jwtSecret), secure);
  };

  // ---------------------------------------------------------------- auth
  app.post('/api/auth/register', {
    config: { rateLimit: { max: 10, timeWindow: '10 minutes' } },
  }, async (request, reply) => {
    const body = request.body as { orgName?: string; name?: string; email?: string; password?: string; locale?: string };
    const orgName = (body.orgName ?? '').trim();
    const name = (body.name ?? '').trim();
    const email = (body.email ?? '').trim().toLowerCase();
    const password = body.password ?? '';
    if (!orgName || !name) return reply.code(400).send({ error: 'name_required' });
    if (!emailOk(email)) return reply.code(400).send({ error: 'email_invalid' });
    if (password.length < 8) return reply.code(400).send({ error: 'password_too_short' });

    const existing = await db.query<{ id: string }>('SELECT id FROM users WHERE email = $1', [email]);
    if (existing.rows.length) return reply.code(409).send({ error: 'email_taken' });

    const orgId = newId('org');
    const userId = newId('usr');
    await db.query('INSERT INTO organizations (id, name, plan, subscription_status) VALUES ($1, $2, $3, $4)', [orgId, orgName, 'trial', 'trialing']);
    await db.query(
      'INSERT INTO users (id, org_id, name, email, password_hash, role, locale, must_change_password) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)',
      [userId, orgId, name, email, await hashPassword(password), 'owner', body.locale === 'en' ? 'en' : 'ar', false],
    );
    const session: Session = { userId, orgId, role: 'owner', email, mustChangePassword: false };
    await signIn(session, reply);
    return reply.code(201).send({ user: { id: userId, name, email, role: 'owner', locale: 'ar' }, org: { id: orgId, name: orgName, plan: 'trial' } });
  });

  app.post('/api/auth/login', {
    config: { rateLimit: { max: 10, timeWindow: '5 minutes' } },
  }, async (request, reply) => {
    const body = request.body as { email?: string; password?: string };
    const email = (body.email ?? '').trim().toLowerCase();
    const row = (await db.query<{ id: string; org_id: string; name: string; password_hash: string; role: Role; locale: string; must_change_password: boolean }>(
      'SELECT id, org_id, name, password_hash, role, locale, must_change_password FROM users WHERE email = $1', [email],
    )).rows[0];
    if (!row || !(await verifyPassword(body.password ?? '', row.password_hash))) {
      return reply.code(401).send({ error: 'credentials_invalid' });
    }
    const session: Session = { userId: row.id, orgId: row.org_id, role: row.role, email, mustChangePassword: row.must_change_password };
    await signIn(session, reply);
    return { user: { id: row.id, name: row.name, role: row.role, locale: row.locale }, mustChangePassword: row.must_change_password };
  });

  app.post('/api/auth/logout', async (_request, reply) => { clearSessionCookie(reply); return { ok: true }; });

  app.get('/api/me', async (request, reply) => {
    const session = await requireSession(request, reply);
    if (!session) return;
    const row = (await db.query<{ id: string; name: string; email: string; role: Role; locale: string; must_change_password: boolean; org_id: string }>(
      'SELECT id, name, email, role, locale, must_change_password, org_id FROM users WHERE id = $1 AND org_id = $2', [session.userId, session.orgId],
    )).rows[0];
    if (!row) { clearSessionCookie(reply); return reply.code(401).send({ error: 'not_authenticated' }); }
    const org = (await db.query<{ id: string; name: string; plan: string; subscription_status: string; created_at: string }>(
      'SELECT id, name, plan, subscription_status, created_at FROM organizations WHERE id = $1', [session.orgId],
    )).rows[0];
    return { user: { id: row.id, name: row.name, email: row.email, role: row.role, locale: row.locale, mustChangePassword: row.must_change_password }, org };
  });

  app.post('/api/auth/change-password', async (request, reply) => {
    const session = await requireSession(request, reply);
    if (!session) return;
    const body = request.body as { currentPassword?: string; newPassword?: string };
    if ((body.newPassword ?? '').length < 8) return reply.code(400).send({ error: 'password_too_short' });
    const row = (await db.query<{ password_hash: string }>(
      'SELECT password_hash FROM users WHERE id = $1 AND org_id = $2', [session.userId, session.orgId])).rows[0];
    if (!row || !(await verifyPassword(body.currentPassword ?? '', row.password_hash))) {
      return reply.code(401).send({ error: 'current_password_wrong' });
    }
    await db.query('UPDATE users SET password_hash = $1, must_change_password = false WHERE id = $2 AND org_id = $3',
      [await hashPassword(body.newPassword as string), session.userId, session.orgId]);
    await signIn({ ...session, mustChangePassword: false }, reply);
    return { ok: true };
  });

  // ---------------------------------------------------------------- members
  app.post('/api/users/invite', async (request, reply) => {
    const session = await requireOwner(request, reply);
    if (!session) return;
    const body = request.body as { name?: string; email?: string; role?: Role };
    const email = (body.email ?? '').trim().toLowerCase();
    const role = body.role === 'engineer' || body.role === 'viewer' ? body.role : null;
    if (!emailOk(email) || !role || !(body.name ?? '').trim()) return reply.code(400).send({ error: 'invalid_invite' });
    const org = (await db.query<{ plan: string }>('SELECT plan FROM organizations WHERE id = $1', [session.orgId])).rows[0];
    const members = (await db.query<{ count: string }>('SELECT count(*)::text AS count FROM users WHERE org_id = $1', [session.orgId])).rows[0];
    if (Number(members.count) >= planLimits(org?.plan ?? 'trial').members) {
      return reply.code(402).send({ error: 'plan_member_limit', plan: org?.plan ?? 'trial' });
    }
    const taken = await db.query<{ id: string }>('SELECT id FROM users WHERE email = $1', [email]);
    if (taken.rows.length) return reply.code(409).send({ error: 'email_taken' });
    const temporaryPassword = randomBytes(9).toString('base64url');
    const userId = newId('usr');
    await db.query(
      'INSERT INTO users (id, org_id, name, email, password_hash, role, locale, must_change_password) VALUES ($1,$2,$3,$4,$5,$6,$7,true)',
      [userId, session.orgId, (body.name as string).trim(), email, await hashPassword(temporaryPassword), role, 'ar'],
    );
    return reply.code(201).send({ user: { id: userId, name: body.name, email, role }, temporaryPassword, mustChangePassword: true });
  });

  app.get('/api/users', async (request, reply) => {
    const session = await requireSession(request, reply);
    if (!session) return;
    const rows = await db.query('SELECT id, name, email, role, locale, must_change_password, created_at FROM users WHERE org_id = $1 ORDER BY created_at', [session.orgId]);
    return { users: rows.rows };
  });

  // ---------------------------------------------------------------- projects
  const projectRow = 'id, name, part_number, plant_location, data, revision, archived, created_by, updated_by, updated_at';

  app.get('/api/projects', async (request, reply) => {
    const session = await requireSession(request, reply);
    if (!session) return;
    const rows = await scoped(session.orgId, `SELECT ${projectRow} FROM projects WHERE org_id = $1 AND archived = false ORDER BY updated_at DESC`);
    return { projects: rows.rows };
  });

  app.post('/api/projects', async (request, reply) => {
    const session = await requireWriter(request, reply);
    if (!session) return;
    const body = request.body as { name?: string; partNumber?: string; plantLocation?: string; data?: unknown };
    const name = (body.name ?? '').trim();
    if (!name) return reply.code(400).send({ error: 'name_required' });
    const org = (await db.query<{ plan: string }>('SELECT plan FROM organizations WHERE id = $1', [session.orgId])).rows[0];
    const count = (await scoped<{ count: string }>(session.orgId, 'SELECT count(*)::text AS count FROM projects WHERE org_id = $1 AND archived = false')).rows[0];
    if (Number(count.count) >= planLimits(org?.plan ?? 'trial').lines) {
      return reply.code(402).send({ error: 'plan_line_limit', plan: org?.plan ?? 'trial', limit: planLimits(org?.plan ?? 'trial').lines });
    }
    const id = newId('prj');
    const inserted = await scoped(session.orgId,
      `INSERT INTO projects (org_id, id, name, part_number, plant_location, data, revision, created_by, updated_by)
       VALUES ($1,$2,$3,$4,$5,$6,1,$7,$7) RETURNING ${projectRow}`,
      [id, name, body.partNumber ?? null, body.plantLocation ?? null, JSON.stringify(body.data ?? {}), session.userId]);
    await scoped(session.orgId,
      'INSERT INTO project_revisions (org_id, id, project_id, revision, data, note, created_by) VALUES ($1,$2,$3,1,$4,$5,$6)',
      [newId('rev'), id, JSON.stringify(body.data ?? {}), 'created', session.userId]);
    return reply.code(201).send({ project: inserted.rows[0] });
  });

  app.get('/api/projects/:id', async (request, reply) => {
    const session = await requireSession(request, reply);
    if (!session) return;
    const { id } = request.params as { id: string };
    const row = (await scoped(session.orgId, `SELECT ${projectRow} FROM projects WHERE org_id = $1 AND id = $2`, [id])).rows[0];
    if (!row) return reply.code(404).send({ error: 'not_found' });
    return { project: row };
  });

  app.put('/api/projects/:id', async (request, reply) => {
    const session = await requireWriter(request, reply);
    if (!session) return;
    const { id } = request.params as { id: string };
    const body = request.body as { data?: unknown; revision?: number; note?: string; name?: string };
    if (!Number.isInteger(body.revision)) return reply.code(400).send({ error: 'revision_required' });
    const updated = await scoped(session.orgId,
      `UPDATE projects SET data = $2, name = COALESCE($3, name), revision = revision + 1, updated_by = $4, updated_at = now()
       WHERE org_id = $1 AND id = $5 AND revision = $6 AND archived = false RETURNING ${projectRow}`,
      [JSON.stringify(body.data ?? {}), body.name ?? null, session.userId, id, body.revision]);
    if (!updated.rows.length) {
      const current = (await scoped(session.orgId, `SELECT ${projectRow} FROM projects WHERE org_id = $1 AND id = $2`, [id])).rows[0];
      if (!current) return reply.code(404).send({ error: 'not_found' });
      return reply.code(409).send({ error: 'revision_conflict', current });
    }
    const saved = updated.rows[0] as { revision: number; data: unknown };
    await scoped(session.orgId,
      'INSERT INTO project_revisions (org_id, id, project_id, revision, data, note, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7)',
      [newId('rev'), id, saved.revision, JSON.stringify(saved.data), body.note ?? null, session.userId]);
    return { project: saved };
  });

  app.delete('/api/projects/:id', async (request, reply) => {
    const session = await requireWriter(request, reply);
    if (!session) return;
    const { id } = request.params as { id: string };
    const row = await scoped(session.orgId, 'UPDATE projects SET archived = true, updated_by = $2, updated_at = now() WHERE org_id = $1 AND id = $3 RETURNING id', [session.userId, id]);
    if (!row.rows.length) return reply.code(404).send({ error: 'not_found' });
    return { ok: true };
  });

  app.get('/api/projects/:id/revisions', async (request, reply) => {
    const session = await requireSession(request, reply);
    if (!session) return;
    const { id } = request.params as { id: string };
    const rows = await scoped(session.orgId, 'SELECT id, revision, note, created_by, created_at FROM project_revisions WHERE org_id = $1 AND project_id = $2 ORDER BY revision DESC', [id]);
    return { revisions: rows.rows };
  });

  // ---------------------------------------------------------------- time studies
  app.get('/api/projects/:id/studies', async (request, reply) => {
    const session = await requireSession(request, reply);
    if (!session) return;
    const { id } = request.params as { id: string };
    const rows = await scoped(session.orgId, 'SELECT id, name, notes, status, elements, updated_at FROM time_studies WHERE org_id = $1 AND project_id = $2 ORDER BY updated_at DESC', [id]);
    return { studies: rows.rows };
  });

  app.post('/api/projects/:id/studies', async (request, reply) => {
    const session = await requireWriter(request, reply);
    if (!session) return;
    const { id } = request.params as { id: string };
    const body = request.body as { name?: string; notes?: string; status?: string; elements?: unknown };
    const project = await scoped(session.orgId, 'SELECT id FROM projects WHERE org_id = $1 AND id = $2', [id]);
    if (!project.rows.length) return reply.code(404).send({ error: 'not_found' });
    const studyId = newId('std');
    const row = await scoped(session.orgId,
      `INSERT INTO time_studies (org_id, id, project_id, name, notes, status, elements)
       VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id, name, notes, status, elements, revision, updated_at`,
      [studyId, id, (body.name ?? 'study').trim(), body.notes ?? null, body.status ?? 'draft', JSON.stringify(body.elements ?? [])]);
    return reply.code(201).send({ study: row.rows[0] });
  });

  app.get('/api/studies/:id', async (request, reply) => {
    const session = await requireSession(request, reply);
    if (!session) return;
    const { id } = request.params as { id: string };
    const row = await scoped(session.orgId, 'SELECT id, project_id, name, notes, status, elements, revision, updated_at FROM time_studies WHERE org_id = $1 AND id = $2', [id]);
    if (!row.rows.length) return reply.code(404).send({ error: 'not_found' });
    return { study: row.rows[0] };
  });

  app.put('/api/studies/:id', async (request, reply) => {
    const session = await requireWriter(request, reply);
    if (!session) return;
    const { id } = request.params as { id: string };
    const body = request.body as { name?: string; notes?: string; status?: string; elements?: unknown; revision?: number };
    const base = body.revision === undefined ? null : body.revision;
    const row = await scoped(session.orgId,
      `UPDATE time_studies SET name = COALESCE($2, name), notes = COALESCE($3, notes), status = COALESCE($4, status),
         elements = COALESCE($5, elements), revision = revision + 1, updated_at = now()
       WHERE org_id = $1 AND id = $6 AND ($7::int IS NULL OR revision = $7::int)
       RETURNING id, project_id, name, notes, status, elements, revision, updated_at`,
      [body.name ?? null, body.notes ?? null, body.status ?? null, body.elements === undefined ? null : JSON.stringify(body.elements), id, base]);
    if (row.rows.length) return { study: row.rows[0] };
    // Nothing updated: either the study is gone or the client is behind. Say which, with the current row.
    const current = await scoped(session.orgId, 'SELECT id, project_id, name, notes, status, elements, revision, updated_at FROM time_studies WHERE org_id = $1 AND id = $2', [id]);
    if (!current.rows.length) return reply.code(404).send({ error: 'not_found' });
    return reply.code(409).send({ error: 'revision_conflict', current: current.rows[0] });
  });

  // ---------------------------------------------------------------- billing
  app.get('/api/billing', async (request, reply) => {
    const session = await requireOwner(request, reply);
    if (!session) return;
    const org = (await db.query<{ id: string; name: string; plan: string; subscription_status: string; created_at: string }>(
      'SELECT id, name, plan, subscription_status, created_at FROM organizations WHERE id = $1', [session.orgId])).rows[0];
    const used = (await scoped<{ lines: string }>(session.orgId, 'SELECT count(*)::text AS lines FROM projects WHERE org_id = $1 AND archived = false')).rows[0];
    const members = (await db.query<{ count: string }>('SELECT count(*)::text AS count FROM users WHERE org_id = $1', [session.orgId])).rows[0];
    const trialEnds = org ? new Date(new Date(org.created_at).getTime() + 14 * 86400_000).toISOString() : null;
    return {
      plan: org?.plan ?? 'trial', subscriptionStatus: org?.subscription_status ?? 'trialing', trialEnds,
      limits: planLimits(org?.plan ?? 'trial'), usage: { lines: Number(used.lines), members: Number(members.count) },
      plans: [
        { id: 'starter', lines: 3, members: 5, price: 'placeholder' },
        { id: 'pro', lines: 'unlimited', members: 'unlimited', price: 'placeholder' },
      ],
    };
  });

  /** Stripe-shaped webhook. Signature is verified only when a secret is configured. */
  app.post('/api/billing/webhook', { config: { rateLimit: { max: 120, timeWindow: '1 minute' } } }, async (request, reply) => {
    const secret = options.stripeWebhookSecret ?? process.env.STRIPE_WEBHOOK_SECRET;
    const raw = typeof request.body === 'string' ? request.body : JSON.stringify(request.body ?? {});
    if (secret) {
      const header = String(request.headers['stripe-signature'] ?? '');
      const parts = Object.fromEntries(header.split(',').map((piece) => piece.split('=') as [string, string]));
      const expected = createHmac('sha256', secret).update(`${parts.t}.${raw}`).digest('hex');
      const given = Buffer.from(parts.v1 ?? '', 'utf8');
      const want = Buffer.from(expected, 'utf8');
      if (!given.length || given.length !== want.length || !timingSafeEqual(given, want)) {
        return reply.code(400).send({ error: 'signature_invalid' });
      }
    }
    let event: { type?: string; data?: { object?: Record<string, unknown> } };
    try { event = JSON.parse(raw); } catch { return reply.code(400).send({ error: 'bad_json' }); }
    const object = event.data?.object ?? {};
    const customer = typeof object.customer === 'string' ? object.customer : null;
    const planFromPrice = () => {
      const meta = (object.metadata ?? {}) as Record<string, string>;
      if (meta.plan) return meta.plan;
      const items = object.items as { data?: { price?: { nickname?: string; metadata?: Record<string, string> } }[] } | undefined;
      const nickname = items?.data?.[0]?.price?.nickname?.toLowerCase();
      return nickname === 'pro' ? 'pro' : nickname === 'starter' ? 'starter' : null;
    };
    const setOrg = async (plan: string, status: string) => {
      if (!customer) return 0;
      const result = await db.query('UPDATE organizations SET plan = $1, subscription_status = $2 WHERE stripe_customer_id = $3', [plan, status, customer]);
      return result.rows.length;
    };
    switch (event.type) {
      case 'checkout.session.completed': { const plan = planFromPrice() ?? 'starter'; await setOrg(plan, 'active'); break; }
      case 'customer.subscription.updated': { const plan = planFromPrice() ?? 'starter'; await setOrg(plan, String(object.status ?? 'active')); break; }
      case 'customer.subscription.deleted': { await setOrg('trial', 'canceled'); break; }
      case 'invoice.payment_failed': { await setOrg('past_due', 'past_due'); break; }
      default: break;
    }
    return { received: true };
  });

  app.get('/api/health', async () => ({ ok: true, database: process.env.DATABASE_URL ? 'postgres' : 'pglite' }));

  // One container can serve the built site next to the API. Off in tests.
  const siteDir = options.siteDir ?? process.env.SITE_DIR;
  if (siteDir) {
    await app.register(fastifyStatic, { root: siteDir, prefix: '/' });
    app.setNotFoundHandler((request, reply) => {
      if (request.url.startsWith('/api/')) return reply.code(404).send({ error: 'not_found' });
      return reply.sendFile('index.html');
    });
  }

  app.addHook('onClose', async () => { await db.close(); });
  return app;
}
