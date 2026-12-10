/**
 * The API. Every tenant read and write goes through `scoped`, which refuses a query
 * that has no org_id. Roles are checked at the route, tenancy at the database layer.
 */
import Fastify, { type FastifyInstance, type FastifyRequest } from 'fastify';
import cookie from '@fastify/cookie';
import helmet from '@fastify/helmet';
import {
  BillingError, onTrialClock, planForPrice, planForSubscription, stripeGateway, trialEndsAt, trialExpired, TRIAL_DAYS,
  type BillingGateway, type PlanId, type SubscriptionStatus,
} from './billing.ts';
import fastifyStatic from '@fastify/static';
import { resolve } from 'node:path';
import rateLimit from '@fastify/rate-limit';
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { createDb, migrate, newId, tenantQuery, withOrgLock, type Db } from './db/index.ts';
import { PayloadError, crossOriginWrite, projectData, studyElements } from './http.ts';
import { AccountError, accounts } from './accounts.ts';
import { MailError, smtpMailer, type Mailer } from './mail.ts';
import { AiDraftError, geminiAiDraftGateway, validateVideoDraftRequest, type AiDraftGateway } from './ai-draft.ts';
import {
  COOKIE, canAdminister, canWrite, clearSessionCookie, hashPassword, issueToken, planLimits,
  sessionOf, setSessionCookie, verifyPassword, type Role, type Session,
} from './auth.ts';

export interface AppOptions {
  db?: Db;
  databaseUrl?: string;
  jwtSecret?: string;
  cookieSecure?: boolean;
  trustProxy?: boolean;
  stripeWebhookSecret?: string;
  stripeSecretKey?: string;
  stripePrices?: Partial<Record<PlanId, string>>;
  billingGateway?: BillingGateway;
  geminiApiKey?: string;
  aiDraftGateway?: AiDraftGateway;
  mailer?: Mailer;
  appUrl?: string;
  superAdminEmails?: string;
  trialDays?: number;
  siteDir?: string;
  logger?: boolean;
}


export async function buildApp(options: AppOptions = {}): Promise<FastifyInstance> {
  const db = options.db ?? await createDb(options.databaseUrl);
  await migrate(db);
  const scoped = tenantQuery(db);
  const accountsApi = accounts(db);
  const trialDays = options.trialDays ?? TRIAL_DAYS;
  const stripePrices = options.stripePrices ?? {
    starter: process.env.STRIPE_PRICE_STARTER,
    pro: process.env.STRIPE_PRICE_PRO,
  };
  const stripeKey = options.stripeSecretKey ?? process.env.STRIPE_SECRET_KEY;
  // No key, no gateway: billing routes say so instead of pretending to charge anyone.
  const billing = options.billingGateway ?? (stripeKey ? stripeGateway({ secretKey: stripeKey, prices: stripePrices }) : null);
  const geminiKey = options.geminiApiKey ?? process.env.GEMINI_API_KEY;
  const aiDraft = options.aiDraftGateway ?? (geminiKey ? geminiAiDraftGateway({ apiKey: geminiKey }) : null);
  // Who may look across every factory. Named in configuration, not granted through a screen.
  const superAdmins = (options.superAdminEmails ?? process.env.SUPER_ADMIN_EMAILS ?? '')
    .split(',').map((value) => value.trim().toLowerCase()).filter(Boolean);
  const syncSuperAdmin = async (userId: string, email: string) => {
    if (!superAdmins.length) return;
    await db.query('UPDATE users SET is_super_admin = $1 WHERE id = $2', [superAdmins.includes(email.toLowerCase()), userId]);
  };
  const jwtSecret = options.jwtSecret;
  const secure = options.cookieSecure ?? process.env.NODE_ENV === 'production';

  // A default secret would let anyone mint an owner session for any factory, so production
  // refuses to start without one instead of quietly falling back.
  if (process.env.NODE_ENV === 'production' && !jwtSecret && !process.env.JWT_SECRET) {
    throw new Error('JWT_SECRET is required in production');
  }

  // Behind Nginx, Cloudflare or a PaaS router every factory arrives from the proxy's address,
  // so the rate limit has to see the forwarded one.
  const app = Fastify({ logger: options.logger ?? false, trustProxy: options.trustProxy ?? process.env.TRUST_PROXY === '1', bodyLimit: 8 * 1024 * 1024 });

  // A payload that fails the shape checks is a 400 with a code the client already understands;
  // anything else keeps its own status instead of being flattened into a generic failure.
  app.setErrorHandler((error, _request, reply) => {
    if (error instanceof PayloadError) return reply.code(400).send({ error: error.code });
    if (error instanceof AccountError) return reply.code(error.status).send({ error: error.code });
    if (error instanceof BillingError) return reply.code(error.status).send({ error: error.code });
    if (error instanceof MailError) return reply.code(error.status).send({ error: error.code });
    if (error instanceof AiDraftError) return reply.code(error.status).send({ error: error.code });
    const status = (error as { statusCode?: number }).statusCode;
    if (status && status >= 400 && status < 500) {
      return reply.code(status).send({ error: (error as { code?: string }).code ?? (error as Error).message });
    }
    return reply.code(500).send({ error: 'server_error' });
  });

  // Stripe signs the exact bytes it sent, so the raw body is kept for the webhook. Re-serialising
  // the parsed object would produce a different string and every real event would fail.
  app.addContentTypeParser('application/json', { parseAs: 'buffer' }, (request, body, done) => {
    (request as FastifyRequest & { rawBody?: Buffer }).rawBody = body as Buffer;
    if (!body || !(body as Buffer).length) return done(null, {});
    try { done(null, JSON.parse((body as Buffer).toString('utf8'))); }
    catch (problem) { done(problem as Error); }
  });

  // Writes from another origin are refused before any route sees them.
  app.addHook('onRequest', async (request, reply) => {
    if (request.method === 'GET' || request.method === 'HEAD' || request.method === 'OPTIONS') return;
    if (crossOriginWrite(request.headers.origin, request.headers.host)) {
      return reply.code(403).send({ error: 'cross_origin_write_blocked' });
    }
  });

  // Security headers. The content policy is written for this app rather than left at the
  // default: the bundle is same-origin, styles are inline by design (Tailwind), and there is
  // no third-party script on any page, so nothing else needs allowing.
  await app.register(helmet, {
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        // The in-browser pose model is WebAssembly: Chrome refuses to compile wasm under a policy
        // without this, and the whole on-device path would silently fall back to frame difference.
        scriptSrc: ["'self'", "'wasm-unsafe-eval'"],
        workerSrc: ["'self'", 'blob:'],
        styleSrc: ["'self'", "'unsafe-inline'"],
        imgSrc: ["'self'", 'data:'],
        // The video study plays a file from the engineer's own device through a blob URL, which is
        // same-origin and generated by this app. Without blob: here the browser refuses to load the
        // video at all ("media load rejected by URL safety check") and the whole video path is dead.
        mediaSrc: ["'self'", 'blob:'],
        fontSrc: ["'self'", 'data:'],
        connectSrc: ["'self'"],
        objectSrc: ["'none'"],
        frameAncestors: ["'none'"],
        baseUri: ["'self'"],
        formAction: ["'self'"],
      },
    },
    crossOriginEmbedderPolicy: false,
    hsts: { maxAge: 15552000, includeSubDomains: true },
  });
  await app.register(cookie);
  await app.register(rateLimit, { max: 300, timeWindow: '1 minute' });

  const requireSession = async (
    request: Parameters<typeof sessionOf>[0],
    reply: Parameters<typeof setSessionCookie>[0],
    options: { allowPendingChange?: boolean } = {},
  ) => {
    const session = await sessionOf(request, jwtSecret);
    if (!session) { reply.code(401).send({ error: 'not_authenticated' }); return null; }
    // The token is only a claim. Who the account is now, and whether it is still allowed in,
    // comes from the database on every request: that is what makes a disabled account, a role
    // change and a password change take effect immediately instead of in twelve hours.
    // The account and the membership in this particular factory, both live. A disabled account,
    // a disabled membership, a role change and a password change all land here on the next
    // request instead of waiting for a token to expire.
    const row = (await db.query<{
      token_version: number; must_change_password: boolean; account_disabled: string | null;
      role: Role; membership_disabled: string | null;
    }>(
      `SELECT u.token_version, u.must_change_password, u.disabled_at AS account_disabled,
              m.role, m.disabled_at AS membership_disabled
       FROM users u JOIN memberships m ON m.user_id = u.id AND m.org_id = $2
       WHERE u.id = $1`, [session.userId, session.orgId])).rows[0];
    if (!row || row.account_disabled || row.membership_disabled || (session.tokenVersion ?? 0) !== row.token_version) {
      reply.code(401).send({ error: 'session_revoked' });
      return null;
    }
    session.role = row.role;
    session.mustChangePassword = row.must_change_password;
    // An account still on its temporary password can see itself and change that password, and
    // nothing else. The screen enforces this; the server has to as well, because the screen is
    // only a client.
    if (session.mustChangePassword && !options.allowPendingChange) {
      reply.code(403).send({ error: 'password_change_required' });
      return null;
    }
    return session;
  };
  const requireWriter = async (request: Parameters<typeof sessionOf>[0], reply: Parameters<typeof setSessionCookie>[0]) => {
    const session = await requireSession(request, reply);
    if (!session) return null;
    if (!canWrite(session.role)) { reply.code(403).send({ error: 'read_only_role', role: session.role }); return null; }
    // A finished trial stops writes, keeps every read. Nothing is hidden or deleted.
    const org = (await db.query<{ plan: string; subscription_status: string; created_at: string }>(
      'SELECT plan, subscription_status, created_at FROM organizations WHERE id = $1', [session.orgId])).rows[0];
    if (org && org.plan === 'canceled') {
      reply.code(402).send({ error: 'subscription_canceled' });
      return null;
    }
    if (org && trialExpired({ plan: org.plan, status: org.subscription_status, createdAt: org.created_at, days: trialDays })) {
      reply.code(402).send({ error: 'trial_expired', trialEndsAt: trialEndsAt(org.created_at, trialDays) });
      return null;
    }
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
    const body = request.body as { orgName?: string; name?: string; email?: string; password?: string; locale?: string; sector?: string | null };
    const registered = await accountsApi.register({
      orgName: body.orgName ?? '', name: body.name ?? '', email: body.email ?? '', password: body.password ?? '', locale: body.locale,
      sector: body.sector ?? null,
    });
    await syncSuperAdmin(registered.session.userId, registered.session.email);
    await signIn(registered.session, reply);
    return reply.code(201).send({ user: registered.user, org: registered.org });
  });

  app.post('/api/auth/login', {
    config: { rateLimit: { max: 10, timeWindow: '5 minutes' } },
  }, async (request, reply) => {
    const body = request.body as { email?: string; password?: string };
    const result = await accountsApi.signIn(body.email ?? '', body.password ?? '');
    await syncSuperAdmin(result.session.userId, result.session.email);
    await signIn(result.session, reply);
    return { user: result.user, mustChangePassword: result.mustChangePassword };
  });

  app.post('/api/auth/logout', async (_request, reply) => { clearSessionCookie(reply); return { ok: true }; });

  app.get('/api/me', async (request, reply) => {
    const session = await requireSession(request, reply, { allowPendingChange: true });
    if (!session) return;
    try {
      return await accountsApi.profile(session);
    } catch (problem) {
      if (problem instanceof AccountError) { clearSessionCookie(reply); throw problem; }
      throw problem;
    }
  });

  app.post('/api/auth/change-password', async (request, reply) => {
    const session = await requireSession(request, reply, { allowPendingChange: true });
    if (!session) return;
    const body = request.body as { currentPassword?: string; newPassword?: string };
    const result = await accountsApi.changePassword(session, body.currentPassword ?? '', body.newPassword ?? '');
    await signIn(result.session, reply);
    return { ok: true };
  });

  // ---------------------------------------------------------------- members
  app.post('/api/users/invite', async (request, reply) => {
    const session = await requireOwner(request, reply);
    if (!session) return;
    const orgState = (await db.query<{ plan: string; subscription_status: string; created_at: string }>('SELECT plan, subscription_status, created_at FROM organizations WHERE id = $1', [session.orgId])).rows[0];
    if (orgState && orgState.plan === 'canceled') return reply.code(402).send({ error: 'subscription_canceled' });
    if (orgState && trialExpired({ plan: orgState.plan, status: orgState.subscription_status, createdAt: orgState.created_at, days: trialDays })) {
      return reply.code(402).send({ error: 'trial_expired', trialEndsAt: trialEndsAt(orgState.created_at, trialDays) });
    }
    const body = request.body as { name?: string; email?: string; role?: Role };
    const role = body.role === 'engineer' || body.role === 'viewer' ? body.role : null;
    const result = await accountsApi.invite(session, { name: body.name ?? '', email: body.email ?? '', role });
    return reply.code(201).send(result);
  });

  app.get('/api/users', async (request, reply) => {
    const session = await requireSession(request, reply);
    if (!session) return;
    return { users: await accountsApi.members(session.orgId) };
  });

  // ---------------------------------------------------------------- projects
  const projectRow = 'id, name, part_number, plant_location, data, revision, archived, created_by, updated_by, updated_at';
  // A list row carries what a list shows. The line's data is fetched when the line is opened, so a
  // hundred lines cannot weigh the list down.
  const projectListRow = 'id, name, part_number, plant_location, revision, archived, created_by, updated_by, updated_at';

  /**
   * A line this person may open, and what they may do with it: one from their own factory, or one
   * shared with them from another. Every cross-factory read goes through here and carries the
   * owning organisation with it, so the tenant scope is never guessed.
   */
  const projectFor = async (session: Session, id: string) => {
    const own = (await scoped<Record<string, unknown>>(session.orgId, `SELECT ${projectRow} FROM projects WHERE org_id = $1 AND id = $2`, [id])).rows[0];
    if (own) return { row: own, access: (canWrite(session.role) ? 'write' : 'read') as 'read' | 'write', ownerOrg: session.orgId, shared: false };
    const share = (await db.query<{ org_id: string; access: 'read' | 'write' }>(
      'SELECT org_id, access FROM project_shares WHERE project_id = $1 AND user_id = $2', [id, session.userId])).rows[0];
    if (!share) return null;
    const row = (await scoped<Record<string, unknown>>(share.org_id, `SELECT ${projectRow} FROM projects WHERE org_id = $1 AND id = $2`, [id])).rows[0];
    return row ? { row, access: share.access, ownerOrg: share.org_id, shared: true } : null;
  };

  app.get('/api/projects', async (request, reply) => {
    const session = await requireSession(request, reply);
    if (!session) return;
    const rows = await scoped(session.orgId, `SELECT ${projectListRow} FROM projects WHERE org_id = $1 AND archived = false ORDER BY updated_at DESC`);
    // What this person may do with each line, decided by the server: a viewer's screen must not
    // have to guess, and must not guess "write".
    const access = canWrite(session.role) ? 'write' : 'read';
    // Lines from other factories that were shared with this person, marked as shared so the
    // screen can say where they came from.
    const shared = await db.query<Record<string, unknown>>(
      `SELECT ${projectListRow.split(', ').map((column) => `p.${column}`).join(', ')}, s.access
       FROM project_shares s JOIN projects p ON p.id = s.project_id
       WHERE s.user_id = $1 AND p.archived = false ORDER BY p.updated_at DESC`, [session.userId]);
    return {
      projects: [
        ...rows.rows.map((row) => ({ ...row, access, shared: false })),
        ...shared.rows.map((row) => ({ ...row, shared: true })),
      ],
    };
  });

  app.post('/api/projects', async (request, reply) => {
    const session = await requireWriter(request, reply);
    if (!session) return;
    const body = request.body as { name?: string; partNumber?: string; plantLocation?: string; data?: unknown };
    const name = (body.name ?? '').trim();
    if (!name) return reply.code(400).send({ error: 'name_required' });
    const org = (await db.query<{ plan: string }>('SELECT plan FROM organizations WHERE id = $1', [session.orgId])).rows[0];
    const plan = org?.plan ?? 'trial';
    const data = projectData(body.data);
    // Counted and written with the factory's row locked: two requests that arrive one line short of
    // the plan limit must not both find room for one more.
    const created = await withOrgLock(db, session.orgId, async (q) => {
      const tx = tenantQuery({ query: q });
      const count = (await tx<{ count: string }>(session.orgId, 'SELECT count(*)::text AS count FROM projects WHERE org_id = $1 AND archived = false')).rows[0];
      if (Number(count.count) >= planLimits(plan).lines) return null;
      const id = newId('prj');
      const inserted = await tx(session.orgId,
        `INSERT INTO projects (org_id, id, name, part_number, plant_location, data, revision, created_by, updated_by)
         VALUES ($1,$2,$3,$4,$5,$6,1,$7,$7) RETURNING ${projectRow}`,
        [id, name, body.partNumber ?? null, body.plantLocation ?? null, JSON.stringify(data), session.userId]);
      await tx(session.orgId,
        'INSERT INTO project_revisions (org_id, id, project_id, revision, data, note, created_by) VALUES ($1,$2,$3,1,$4,$5,$6)',
        [newId('rev'), id, JSON.stringify(data), 'created', session.userId]);
      return inserted.rows[0];
    });
    if (!created) {
      return reply.code(402).send({ error: 'plan_line_limit', plan, limit: planLimits(plan).lines });
    }
    return reply.code(201).send({ project: created });
  });

  app.get('/api/projects/:id', async (request, reply) => {
    const session = await requireSession(request, reply);
    if (!session) return;
    const { id } = request.params as { id: string };
    const project = await projectFor(session, id);
    if (!project) return reply.code(404).send({ error: 'not_found' });
    return { project: { ...project.row, access: project.access, shared: project.shared } };
  });

  app.put('/api/projects/:id', async (request, reply) => {
    const session = await requireWriter(request, reply);
    if (!session) return;
    const { id } = request.params as { id: string };
    const body = request.body as { data?: unknown; revision?: number; note?: string; name?: string };
    if (!Number.isInteger(body.revision)) return reply.code(400).send({ error: 'revision_required' });
    const project = await projectFor(session, id);
    if (!project) return reply.code(404).send({ error: 'not_found' });
    if (project.access !== 'write') return reply.code(403).send({ error: 'read_only_role', role: session.role });
    // A shared write still belongs to the factory that owns the line: that is the organisation the
    // row is written under, whatever factory the writer came from.
    const ownerOrg = project.ownerOrg;
    const data = projectData(body.data);
    const updated = await scoped(ownerOrg,
      `UPDATE projects SET data = $2, name = COALESCE($3, name), revision = revision + 1, updated_by = $4, updated_at = now()
       WHERE org_id = $1 AND id = $5 AND revision = $6 AND archived = false RETURNING ${projectRow}`,
      [JSON.stringify(data), body.name ?? null, session.userId, id, body.revision]);
    if (!updated.rows.length) {
      const current = (await scoped(ownerOrg, `SELECT ${projectRow} FROM projects WHERE org_id = $1 AND id = $2`, [id])).rows[0];
      if (!current) return reply.code(404).send({ error: 'not_found' });
      return reply.code(409).send({ error: 'revision_conflict', current });
    }
    const saved = updated.rows[0] as { revision: number; data: unknown };
    await scoped(ownerOrg,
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

  /**
   * Put an old revision back. It does not rewrite history: the old data becomes the newest
   * revision, so the version it replaced is still there to go back to.
   */
  app.post('/api/projects/:id/restore', async (request, reply) => {
    const session = await requireWriter(request, reply);
    if (!session) return;
    const { id } = request.params as { id: string };
    const body = request.body as { revision?: number };
    if (!Number.isInteger(body.revision)) return reply.code(400).send({ error: 'revision_required' });
    const wanted = (await scoped<{ data: unknown; note: string | null }>(
      session.orgId, 'SELECT data, note FROM project_revisions WHERE org_id = $1 AND project_id = $2 AND revision = $3', [id, body.revision])).rows[0];
    if (!wanted) return reply.code(404).send({ error: 'revision_not_found' });
    const current = (await scoped<{ revision: number }>(session.orgId, 'SELECT revision FROM projects WHERE org_id = $1 AND id = $2 AND archived = false', [id])).rows[0];
    if (!current) return reply.code(404).send({ error: 'not_found' });
    const updated = await scoped<{ revision: number; data: unknown }>(session.orgId,
      `UPDATE projects SET data = $2, revision = revision + 1, updated_by = $3, updated_at = now()
       WHERE org_id = $1 AND id = $4 AND revision = $5 RETURNING revision, data`,
      [JSON.stringify(wanted.data), session.userId, id, current.revision]);
    if (!updated.rows.length) return reply.code(409).send({ error: 'revision_conflict' });
    const saved = updated.rows[0];
    await scoped(session.orgId,
      'INSERT INTO project_revisions (org_id, id, project_id, revision, data, note, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7)',
      [newId('rev'), id, saved.revision, JSON.stringify(saved.data), `restored from revision ${body.revision}`, session.userId]);
    return { project: { revision: saved.revision }, data: saved.data };
  });

  /** Sharing hands one line to a person in another factory. It never widens the factory itself. */
  app.post('/api/projects/:id/share', async (request, reply) => {
    const session = await requireWriter(request, reply);
    if (!session) return;
    const { id } = request.params as { id: string };
    const body = request.body as { email?: string; access?: string };
    const access = body.access === 'write' ? 'write' : body.access === 'read' ? 'read' : null;
    const email = String(body.email ?? '').trim().toLowerCase();
    if (!access || !email) return reply.code(400).send({ error: 'invalid_share' });
    const project = await projectFor(session, id);
    if (!project) return reply.code(404).send({ error: 'not_found' });
    if (project.ownerOrg !== session.orgId || project.access !== 'write') return reply.code(403).send({ error: 'not_your_project' });

    const target = (await db.query<{ id: string }>('SELECT id FROM users WHERE lower(email) = $1 AND disabled_at IS NULL', [email])).rows[0];
    if (!target) return reply.code(404).send({ error: 'user_not_found' });
    const member = (await db.query('SELECT id FROM memberships WHERE user_id = $1 AND org_id = $2', [target.id, session.orgId])).rows[0];
    if (member) return reply.code(400).send({ error: 'already_in_factory' });

    await db.query(
      `INSERT INTO project_shares (id, project_id, org_id, user_id, access, created_by) VALUES ($1,$2,$3,$4,$5,$6)
       ON CONFLICT (project_id, user_id) DO UPDATE SET access = EXCLUDED.access`,
      [newId('shr'), id, session.orgId, target.id, access, session.userId]);
    return reply.code(201).send({ shared: { userId: target.id, email, access } });
  });

  app.get('/api/projects/:id/shares', async (request, reply) => {
    const session = await requireWriter(request, reply);
    if (!session) return;
    const { id } = request.params as { id: string };
    const project = await projectFor(session, id);
    if (!project || project.ownerOrg !== session.orgId) return reply.code(404).send({ error: 'not_found' });
    const shares = (await db.query(
      `SELECT s.user_id, u.name, u.email, s.access FROM project_shares s JOIN users u ON u.id = s.user_id
       WHERE s.project_id = $1 ORDER BY s.created_at`, [id])).rows;
    return { shares };
  });

  app.delete('/api/projects/:id/share/:userId', async (request, reply) => {
    const session = await requireWriter(request, reply);
    if (!session) return;
    const { id, userId } = request.params as { id: string; userId: string };
    const project = await projectFor(session, id);
    if (!project) return reply.code(404).send({ error: 'not_found' });
    if (project.ownerOrg !== session.orgId || project.access !== 'write') return reply.code(403).send({ error: 'not_your_project' });
    const removed = await db.query('DELETE FROM project_shares WHERE project_id = $1 AND user_id = $2 RETURNING id', [id, userId]);
    if (!removed.rows.length) return reply.code(404).send({ error: 'not_shared' });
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
      [studyId, id, (body.name ?? 'study').trim(), body.notes ?? null, body.status ?? 'draft', JSON.stringify(studyElements(body.elements))]);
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
      [body.name ?? null, body.notes ?? null, body.status ?? null,
        body.elements === undefined ? null : JSON.stringify(studyElements(body.elements)), id, base]);
    if (row.rows.length) return { study: row.rows[0] };
    // Nothing updated: either the study is gone or the client is behind. Say which, with the current row.
    const current = await scoped(session.orgId, 'SELECT id, project_id, name, notes, status, elements, revision, updated_at FROM time_studies WHERE org_id = $1 AND id = $2', [id]);
    if (!current.rows.length) return reply.code(404).send({ error: 'not_found' });
    return reply.code(409).send({ error: 'revision_conflict', current: current.rows[0] });
  });

  // ---------------------------------------------------------------- passwords and mail
  const mailer = options.mailer ?? smtpMailer();
  const appUrl = (options.appUrl ?? process.env.APP_URL ?? '').replace(/\/$/, '');
  const hashToken = (token: string) => createHash('sha256').update(token).digest('hex');
  const linkTo = (path: string) => `${appUrl || 'http://localhost:8787'}/#${path}`;

  /** A single-use token, stored only as a hash: a copy of the table is not a set of live links. */
  const mintToken = async (userId: string, kind: 'reset' | 'verify', minutes: number) => {
    const token = randomBytes(32).toString('base64url');
    await db.query(
      'INSERT INTO email_tokens (id, user_id, kind, token_hash, expires_at) VALUES ($1,$2,$3,$4, now() + make_interval(mins => $5::int))',
      [newId('tok'), userId, kind, hashToken(token), minutes],
    );
    return token;
  };

  const spendToken = async (token: string, kind: 'reset' | 'verify') => {
    if (!token) return null;
    const row = (await db.query<{ id: string; user_id: string }>(
      `UPDATE email_tokens SET used_at = now()
       WHERE token_hash = $1 AND kind = $2 AND used_at IS NULL AND expires_at > now()
       RETURNING id, user_id`, [hashToken(token), kind])).rows[0];
    return row ?? null;
  };

  /**
   * Asks for a reset link. The reply never says whether the address exists, but it does say when
   * this installation cannot send mail at all, because a silent success would leave the person
   * waiting for a message that was never going to arrive.
   */
  app.post('/api/auth/forgot-password', { config: { rateLimit: { max: 5, timeWindow: '15 minutes' } } }, async (request, reply) => {
    if (!mailer.configured) return reply.code(503).send({ error: 'mail_not_configured' });
    const body = request.body as { email?: string };
    const email = String(body.email ?? '').trim().toLowerCase();
    if (!email) return reply.code(400).send({ error: 'email_invalid' });
    const user = (await db.query<{ id: string; name: string }>(
      'SELECT id, name FROM users WHERE lower(email) = $1 AND disabled_at IS NULL', [email])).rows[0];
    if (user) {
      const token = await mintToken(user.id, 'reset', 30);
      await mailer.send({
        to: email,
        subject: 'LEANZR FlowLab: إعادة تعيين كلمة السر',
        text: `${user.name},\n\nلإعادة تعيين كلمة السر افتح الرابط (صالح 30 دقيقة):\n${linkTo(`/reset?token=${token}`)}\n\nلو ما طلبتش ده، تجاهل الرسالة.\n\nTo reset your password open the link above (valid for 30 minutes). If you did not ask for this, ignore this message.`,
      });
    }
    return reply.code(202).send({ ok: true });
  });

  app.post('/api/auth/reset-password', { config: { rateLimit: { max: 10, timeWindow: '15 minutes' } } }, async (request, reply) => {
    const body = request.body as { token?: string; password?: string };
    if ((body.password ?? '').length < 8) return reply.code(400).send({ error: 'password_too_short' });
    const spent = await spendToken(String(body.token ?? ''), 'reset');
    if (!spent) return reply.code(400).send({ error: 'token_invalid' });
    await db.query(
      'UPDATE users SET password_hash = $1, must_change_password = false, token_version = token_version + 1 WHERE id = $2',
      [await hashPassword(String(body.password)), spent.user_id],
    );
    return { ok: true };
  });

  app.post('/api/auth/verify-email', { config: { rateLimit: { max: 10, timeWindow: '15 minutes' } } }, async (request, reply) => {
    const body = request.body as { token?: string };
    const spent = await spendToken(String(body.token ?? ''), 'verify');
    if (!spent) return reply.code(400).send({ error: 'token_invalid' });
    await db.query('UPDATE users SET email_verified_at = now() WHERE id = $1', [spent.user_id]);
    return { ok: true };
  });

  app.post('/api/auth/resend-verification', { config: { rateLimit: { max: 3, timeWindow: '15 minutes' } } }, async (request, reply) => {
    const session = await requireSession(request, reply, { allowPendingChange: true });
    if (!session) return;
    if (!mailer.configured) return reply.code(503).send({ error: 'mail_not_configured' });
    const row = (await db.query<{ email_verified_at: string | null }>('SELECT email_verified_at FROM users WHERE id = $1', [session.userId])).rows[0];
    if (row?.email_verified_at) return { ok: true, alreadyVerified: true };
    const token = await mintToken(session.userId, 'verify', 7 * 24 * 60);
    await mailer.send({
      to: session.email,
      subject: 'LEANZR FlowLab: تأكيد البريد',
      text: `افتح الرابط لتأكيد بريدك (صالح 7 أيام):\n${linkTo(`/verify?token=${token}`)}\n\nOpen the link above to confirm your address (valid for 7 days).`,
    });
    return { ok: true };
  });

  // ---------------------------------------------------------------- members and the factory
  app.patch('/api/users/:id', async (request, reply) => {
    const session = await requireOwner(request, reply);
    if (!session) return;
    const { id } = request.params as { id: string };
    const body = request.body as { role?: string };
    if (body.role !== 'engineer' && body.role !== 'viewer') return reply.code(400).send({ error: 'invalid_role' });
    return accountsApi.setRole(session, id, body.role);
  });

  app.post('/api/users/:id/disable', async (request, reply) => {
    const session = await requireOwner(request, reply);
    if (!session) return;
    const { id } = request.params as { id: string };
    return accountsApi.setDisabled(session, id, true);
  });

  app.post('/api/users/:id/enable', async (request, reply) => {
    const session = await requireOwner(request, reply);
    if (!session) return;
    const { id } = request.params as { id: string };
    return accountsApi.setDisabled(session, id, false);
  });

  app.post('/api/users/:id/transfer-ownership', async (request, reply) => {
    const session = await requireOwner(request, reply);
    if (!session) return;
    const { id } = request.params as { id: string };
    return accountsApi.transferOwnership(session, id);
  });

  app.patch('/api/org', async (request, reply) => {
    const session = await requireOwner(request, reply);
    if (!session) return;
    const body = request.body as { name?: string };
    return accountsApi.renameOrg(session.orgId, String(body.name ?? ''));
  });

  /** Every factory this account belongs to. One account, several factories, one session at a time. */
  app.get('/api/me/orgs', async (request, reply) => {
    const session = await requireSession(request, reply);
    if (!session) return;
    return { orgs: await accountsApi.factories(session.userId) };
  });

  app.post('/api/auth/switch-org', async (request, reply) => {
    const session = await requireSession(request, reply);
    if (!session) return;
    const body = request.body as { orgId?: string };
    const result = await accountsApi.switchTo(session, String(body.orgId ?? ''));
    await signIn(result.session, reply);
    return { ok: true, orgId: result.session.orgId, role: result.session.role };
  });

  // ---------------------------------------------------------------- across factories
  const requireSuperAdmin = async (request: Parameters<typeof sessionOf>[0], reply: Parameters<typeof setSessionCookie>[0]) => {
    const session = await requireSession(request, reply);
    if (!session) return null;
    const row = (await db.query<{ is_super_admin: boolean }>('SELECT is_super_admin FROM users WHERE id = $1', [session.userId])).rows[0];
    if (!row?.is_super_admin) { reply.code(403).send({ error: 'not_super_admin' }); return null; }
    return session;
  };

  /** Every factory, with what it is paying and how much it uses. Read-only: this view never acts on a factory. */
  app.get('/api/admin/orgs', async (request, reply) => {
    const session = await requireSuperAdmin(request, reply);
    if (!session) return;
    const rows = await db.query(
      `SELECT o.id, o.name, o.plan, o.subscription_status, o.created_at,
              (SELECT count(*) FROM memberships m WHERE m.org_id = o.id AND m.disabled_at IS NULL) AS members,
              (SELECT count(*) FROM projects p WHERE p.org_id = o.id AND p.archived = false) AS projects,
              (SELECT max(p.updated_at) FROM projects p WHERE p.org_id = o.id) AS last_activity
       FROM organizations o ORDER BY o.created_at DESC`);
    return { orgs: rows.rows };
  });

  app.get('/api/admin/orgs/:id', async (request, reply) => {
    const session = await requireSuperAdmin(request, reply);
    if (!session) return;
    const { id } = request.params as { id: string };
    const org = (await db.query<{ id: string; name: string; plan: string; subscription_status: string; created_at: string }>(
      'SELECT id, name, plan, subscription_status, created_at FROM organizations WHERE id = $1', [id])).rows[0];
    if (!org) return reply.code(404).send({ error: 'not_found' });
    const members = (await db.query(
      'SELECT u.name, u.email, m.role, m.disabled_at FROM memberships m JOIN users u ON u.id = m.user_id WHERE m.org_id = $1 ORDER BY m.created_at', [id])).rows;
    const projects = (await db.query(
      'SELECT id, name, revision, updated_at FROM projects WHERE org_id = $1 AND archived = false ORDER BY updated_at DESC', [id])).rows;
    return { org, members, projects };
  });

  /** Manual B2B plan activation (for invoice / bank-transfer factory contracts). */
  app.patch('/api/admin/orgs/:id/plan', async (request, reply) => {
    const session = await requireSuperAdmin(request, reply);
    if (!session) return;
    const { id } = request.params as { id: string };
    const body = (request.body ?? {}) as { plan?: string; subscriptionStatus?: string };
    const allowedPlans = new Set(['trial', 'starter', 'pro', 'past_due', 'canceled']);
    const allowedStatuses = new Set(['trialing', 'active', 'past_due', 'canceled']);
    if (!body.plan || !allowedPlans.has(body.plan)) {
      return reply.code(400).send({ error: 'invalid_plan' });
    }
    const status = body.subscriptionStatus ?? (body.plan === 'trial' ? 'trialing' : body.plan === 'canceled' ? 'canceled' : body.plan === 'past_due' ? 'past_due' : 'active');
    if (!allowedStatuses.has(status)) {
      return reply.code(400).send({ error: 'invalid_subscription_status' });
    }
    const updated = (await db.query<{ id: string; name: string; plan: string; subscription_status: string; created_at: string }>(
      'UPDATE organizations SET plan = $1, subscription_status = $2 WHERE id = $3 RETURNING id, name, plan, subscription_status, created_at',
      [body.plan, status, id],
    )).rows[0];
    if (!updated) return reply.code(404).send({ error: 'not_found' });
    return { org: updated };
  });

  // ---------------------------------------------------------------- billing
  const orgBilling = async (orgId: string) =>
    (await db.query<{ id: string; name: string; plan: string; subscription_status: string; created_at: string; stripe_customer_id: string | null }>(
      'SELECT id, name, plan, subscription_status, created_at, stripe_customer_id FROM organizations WHERE id = $1', [orgId])).rows[0];

  /** The Stripe customer for this factory, created on first use and remembered from then on. */
  const ensureCustomer = async (session: Session): Promise<string> => {
    if (!billing) throw new BillingError(503, 'stripe_not_configured');
    const org = await orgBilling(session.orgId);
    if (!org) throw new BillingError(404, 'not_found');
    if (org.stripe_customer_id) return org.stripe_customer_id;
    const customerId = await billing.createCustomer({ orgId: org.id, orgName: org.name, email: session.email });
    await db.query('UPDATE organizations SET stripe_customer_id = $1 WHERE id = $2', [customerId, org.id]);
    return customerId;
  };

  const originOf = (request: Parameters<typeof sessionOf>[0]) => {
    const origin = String(request.headers.origin ?? '');
    if (/^https?:\/\//.test(origin)) return origin.replace(/\/$/, '');
    return `${request.protocol}://${request.headers.host ?? 'localhost'}`;
  };

  app.get('/api/billing', async (request, reply) => {
    const session = await requireOwner(request, reply);
    if (!session) return;
    const org = await orgBilling(session.orgId);
    const used = (await scoped<{ lines: string }>(session.orgId, 'SELECT count(*)::text AS lines FROM projects WHERE org_id = $1 AND archived = false')).rows[0];
    const members = (await db.query<{ count: string }>('SELECT count(*)::text AS count FROM memberships WHERE org_id = $1 AND disabled_at IS NULL', [session.orgId])).rows[0];
    const plan = org?.plan ?? 'trial';
    const status = org?.subscription_status ?? 'trialing';
    // A paid factory is not on a trial, so the screen must not show it a trial end date or a countdown.
    const trialEnd = org && onTrialClock(plan) ? trialEndsAt(org.created_at, trialDays) : null;
    const expired = org ? trialExpired({ plan, status, createdAt: org.created_at, days: trialDays }) : false;
    return {
      plan,
      subscriptionStatus: status,
      trialEnds: trialEnd,
      trialDaysLeft: trialEnd && status === 'trialing'
        ? Math.max(0, Math.ceil((new Date(trialEnd).getTime() - Date.now()) / 86_400_000))
        : 0,
      trialExpired: expired,
      // What is actually available, so the screen can say "not configured" instead of showing a
      // button that cannot work.
      checkoutAvailable: Boolean(billing && (stripePrices.starter || stripePrices.pro)),
      portalAvailable: Boolean(billing && org?.stripe_customer_id),
      limits: planLimits(plan),
      usage: { lines: Number(used.lines), members: Number(members.count) },
      plans: [
        // null means no limit. A string would be rendered as a number's neighbour and read wrong.
        { id: 'starter', lines: 3, members: 5, configured: Boolean(stripePrices.starter) },
        { id: 'pro', lines: null, members: null, configured: Boolean(stripePrices.pro) },
      ],
    };
  });

  app.post('/api/billing/checkout', async (request, reply) => {
    const session = await requireOwner(request, reply);
    if (!session) return;
    if (!billing) return reply.code(503).send({ error: 'stripe_not_configured' });
    const body = request.body as { plan?: string };
    const plan: PlanId = body.plan === 'pro' ? 'pro' : 'starter';
    const base = originOf(request);
    const customerId = await ensureCustomer(session);
    const url = await billing.createCheckout({
      customerId, plan, orgId: session.orgId,
      successUrl: `${base}/#/billing?checkout=done`,
      cancelUrl: `${base}/#/billing?checkout=cancelled`,
    });
    return { url };
  });

  app.post('/api/billing/portal', async (request, reply) => {
    const session = await requireOwner(request, reply);
    if (!session) return;
    if (!billing) return reply.code(503).send({ error: 'stripe_not_configured' });
    const customerId = await ensureCustomer(session);
    const url = await billing.createPortal({ customerId, returnUrl: `${originOf(request)}/#/billing` });
    return { url };
  });

  /**
   * Stripe's webhook. Three things this route refuses to do: accept anything without a configured
   * secret, trust a signature computed over a re-serialised body, and accept an old signed body
   * replayed later. The raw bytes are what Stripe signed, so the raw bytes are what is checked.
   */
  app.post('/api/billing/webhook', { config: { rateLimit: { max: 120, timeWindow: '1 minute' } } }, async (request, reply) => {
    const secret = options.stripeWebhookSecret ?? process.env.STRIPE_WEBHOOK_SECRET;
    if (!secret) return reply.code(503).send({ error: 'webhook_not_configured' });
    const raw = (request as FastifyRequest & { rawBody?: Buffer }).rawBody;
    if (!raw || !raw.length) return reply.code(400).send({ error: 'body_missing' });

    const header = String(request.headers['stripe-signature'] ?? '');
    const parts = Object.fromEntries(header.split(',').map((piece) => piece.split('=') as [string, string]));
    const timestamp = Number(parts.t ?? 0);
    if (!timestamp || Math.abs(Date.now() / 1000 - timestamp) > 300) return reply.code(400).send({ error: 'signature_stale' });
    const expected = createHmac('sha256', secret).update(`${parts.t}.${raw.toString('utf8')}`).digest('hex');
    const given = Buffer.from(parts.v1 ?? '', 'utf8');
    const want = Buffer.from(expected, 'utf8');
    if (!given.length || given.length !== want.length || !timingSafeEqual(given, want)) {
      return reply.code(400).send({ error: 'signature_invalid' });
    }

    let event: { id?: string; type?: string; data?: { object?: Record<string, unknown> } };
    try { event = JSON.parse(raw.toString('utf8')); } catch { return reply.code(400).send({ error: 'bad_json' }); }
    if (typeof event.id === 'string' && event.id) {
      const recorded = await db.query<{ id: string }>('INSERT INTO stripe_events (id, event_type) VALUES ($1, $2) ON CONFLICT (id) DO NOTHING RETURNING id', [event.id, event.type ?? 'unknown']);
      if (!recorded.rows.length) return { received: true, duplicate: true };
    }
    const object = (event.data?.object ?? {}) as Record<string, unknown>;
    const customer = typeof object.customer === 'string' ? object.customer : null;
    const metadata = (object.metadata ?? {}) as Record<string, string>;
    const firstPrice = (object.items as { data?: { price?: { id?: string; nickname?: string } }[] } | undefined)?.data?.[0]?.price;
    const paidPlan = planForPrice({
      priceId: firstPrice?.id ?? null,
      metadataPlan: metadata.plan ?? firstPrice?.nickname ?? null,
      prices: stripePrices,
    }) ?? 'starter';

    const apply = async (status: SubscriptionStatus, plan: PlanId) => {
      if (!customer) return { matched: false };
      const mapped = planForSubscription(status, plan);
      const result = await db.query<{ id: string }>(
        'UPDATE organizations SET plan = $1, subscription_status = $2 WHERE stripe_customer_id = $3 RETURNING id',
        [mapped.plan, mapped.status, customer],
      );
      return { matched: result.rows.length > 0, plan: mapped.plan, status: mapped.status };
    };

    switch (event.type) {
      case 'checkout.session.completed':
        return { received: true, ...(await apply('active', paidPlan)) };
      case 'customer.subscription.created':
      case 'customer.subscription.updated':
        return { received: true, ...(await apply(String(object.status ?? 'active') as SubscriptionStatus, paidPlan)) };
      case 'customer.subscription.deleted':
        return { received: true, ...(await apply('canceled', paidPlan)) };
      case 'invoice.payment_failed':
        return { received: true, ...(await apply('past_due', paidPlan)) };
      case 'invoice.paid':
        return { received: true, ...(await apply('active', paidPlan)) };
      default:
        return { received: true, ignored: event.type ?? 'unknown' };
    }
  });

  app.post('/api/ai/video-draft', {
    config: { rateLimit: { max: 10, timeWindow: '1 minute' } },
  }, async (request, reply) => {
    const session = await sessionOf(request, jwtSecret);
    if (!session) return reply.code(401).send({ error: 'not_signed_in' });
    if (!canWrite(session.role)) return reply.code(403).send({ error: 'read_only_role' });
    if (!aiDraft) return reply.code(503).send({ error: 'ai_not_configured' });
    const payload = validateVideoDraftRequest(request.body);
    const result = await aiDraft.suggestElements(payload);
    // operationName is empty when the model could not tell what the operation is; the screen shows
    // "اسم العملية غير واضح" for it rather than a made-up name.
    return result;
  });

  // ------------------------------------------------- element templates (name an operation once)
  app.get('/api/element-templates', async (request, reply) => {
    const session = await sessionOf(request, jwtSecret);
    if (!session) return reply.code(401).send({ error: 'not_signed_in' });
    const rows = await scoped(
      session.orgId,
      'SELECT id, operation_name, entries, motion, source_study_id, saved_at FROM element_templates WHERE org_id = $1 ORDER BY saved_at DESC',
      [],
    );
    return { templates: rows.rows };
  });

  app.post('/api/element-templates', async (request, reply) => {
    const session = await sessionOf(request, jwtSecret);
    if (!session) return reply.code(401).send({ error: 'not_signed_in' });
    if (!canWrite(session.role)) return reply.code(403).send({ error: 'read_only_role' });
    const body = (request.body ?? {}) as Record<string, unknown>;
    const operationName = typeof body.operationName === 'string' ? body.operationName.trim().slice(0, 120) : '';
    const rawEntries = Array.isArray(body.entries) ? body.entries : [];
    const entries: Array<{ name: string; typicalSeconds: number }> = [];
    for (const item of rawEntries) {
      if (!item || typeof item !== 'object') continue;
      const rec = item as Record<string, unknown>;
      const name = typeof rec.name === 'string' ? rec.name.trim().slice(0, 120) : '';
      const typicalSeconds = Number(rec.typicalSeconds);
      if (!name || !Number.isFinite(typicalSeconds) || typicalSeconds <= 0) {
        return reply.code(400).send({ error: 'element_template_invalid' });
      }
      entries.push({ name, typicalSeconds: Math.round(typicalSeconds * 10) / 10 });
    }
    // A template with no operation name or no named elements cannot be assigned to anything later.
    if (!operationName || !entries.length || entries.length > 60) {
      return reply.code(400).send({ error: 'element_template_invalid' });
    }
    const motion = body.motion && typeof body.motion === 'object' ? body.motion : { elementCount: entries.length, mean: [], peak: [] };
    const id = globalThis.crypto.randomUUID();
    const sourceStudyId = typeof body.sourceStudyId === 'string' ? body.sourceStudyId : null;
    await scoped(
      session.orgId,
      `INSERT INTO element_templates (org_id, id, operation_name, entries, motion, source_study_id, created_by)
       VALUES ($1, $2, $3, $4::jsonb, $5::jsonb, $6, $7)`,
      [id, operationName, JSON.stringify(entries), JSON.stringify(motion), sourceStudyId, session.userId],
    );
    return reply.code(201).send({ template: { id, operationName, entries, motion, sourceStudyId } });
  });

  app.delete('/api/element-templates/:id', async (request, reply) => {
    const session = await sessionOf(request, jwtSecret);
    if (!session) return reply.code(401).send({ error: 'not_signed_in' });
    if (!canWrite(session.role)) return reply.code(403).send({ error: 'read_only_role' });
    const { id } = request.params as { id: string };
    const deleted = await scoped(session.orgId, 'DELETE FROM element_templates WHERE org_id = $1 AND id = $2 RETURNING id', [id]);
    if (!deleted.rows.length) return reply.code(404).send({ error: 'element_template_not_found' });
    return { deleted: id };
  });

  app.get('/api/health', async (_request, reply) => {
    try {
      await db.query('SELECT 1');
      // The commit the running server was built from, so a deploy can be checked from outside:
      // a server-only change leaves the static bundle hash untouched. Null when the host does not say.
      return {
        ok: true,
        database: process.env.DATABASE_URL ? 'postgres' : 'pglite',
        commit: process.env.RENDER_GIT_COMMIT ?? process.env.GIT_COMMIT ?? null,
      };
    } catch {
      return reply.code(503).send({ ok: false, database: 'unreachable' });
    }
  });

  // One container can serve the built site next to the API. Off in tests.
  // A relative path is resolved against the working directory: the documented command
  // (SITE_DIR=./dist-site npm run api) used to hand Fastify a relative root and crash on boot.
  const configuredSiteDir = options.siteDir ?? process.env.SITE_DIR;
  const siteDir = configuredSiteDir ? resolve(configuredSiteDir) : undefined;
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
