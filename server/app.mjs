/**
 * LEANZR FlowLab API.
 *
 * Rules this file keeps:
 *  - A project is never overwritten in place: every save appends an immutable
 *    revision, so a bad edit is always recoverable.
 *  - Concurrent edits are detected (baseRevision) instead of silently lost.
 *  - Nothing is written that fails shape checks, and no endpoint invents data.
 */
import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as auth from './auth.mjs';
import { studyStandardTime } from '../shared/study-math.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');

const nowIso = () => new Date().toISOString();

class ApiError extends Error {
  constructor(status, code, message) {
    super(message ?? code);
    this.status = status;
    this.code = code;
  }
}

const wrap = (handler) => (req, res, next) => {
  Promise.resolve(handler(req, res, next)).catch(next);
};

function publicUser(row) {
  return {
    id: row.id,
    email: row.email,
    name: row.name,
    locale: row.locale,
    mustChangePassword: Boolean(row.must_change_password),
  };
}

function checkProjectData(data) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return 'project_data_must_be_object';
  if (typeof data.id !== 'string' || !data.id.trim()) return 'project_id_required';
  if (typeof data.name !== 'string' || !data.name.trim()) return 'project_name_required';
  if (!Array.isArray(data.stations)) return 'stations_must_be_array';
  if (!Array.isArray(data.tasks)) return 'tasks_must_be_array';
  if (!data.operatingParams || typeof data.operatingParams !== 'object') return 'operating_params_required';
  return null;
}

function checkElements(elements) {
  if (!Array.isArray(elements)) return 'elements_must_be_array';
  if (elements.length > 500) return 'too_many_elements';
  for (const element of elements) {
    if (!element || typeof element !== 'object' || Array.isArray(element)) return 'element_must_be_object';
    if (typeof element.id !== 'string' || !element.id.trim()) return 'element_id_required';
    if (typeof element.name !== 'string') return 'element_name_required';
    if (!Array.isArray(element.cycles)) return 'cycles_must_be_array';
    if (element.cycles.length > 5000) return 'too_many_cycles';
    if (!element.cycles.every((value) => Number.isFinite(value) && value >= 0)) return 'cycle_must_be_non_negative_number';
    for (const key of ['rating', 'allowance', 'frequency']) {
      if (element[key] !== undefined && !Number.isFinite(element[key])) return `${key}_must_be_number`;
    }
  }
  return null;
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function createApp({ db, distDir = path.join(ROOT, 'dist'), logger = console } = {}) {
  const app = express();
  const limiter = auth.createLimiter({ limit: 15, windowMs: 10 * 60 * 1000 });

  const audit = (entry) => {
    db.run(
      'INSERT INTO audit_log (id, org_id, user_id, action, subject, detail_json, created_at) VALUES (?,?,?,?,?,?,?)',
      [auth.newId(), entry.orgId ?? null, entry.userId ?? null, entry.action, entry.subject ?? null,
        entry.detail ? JSON.stringify(entry.detail) : null, nowIso()],
    );
  };

  app.disable('x-powered-by');
  app.use(express.json({ limit: '12mb' }));

  // Reject cross-site writes. SameSite=Lax already withholds the cookie; this is belt and braces.
  app.use((req, res, next) => {
    if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method)) {
      const origin = req.headers.origin;
      if (origin) {
        try {
          if (new URL(origin).host !== req.headers.host) {
            return res.status(403).json({ error: 'cross_origin_write_blocked' });
          }
        } catch {
          return res.status(403).json({ error: 'cross_origin_write_blocked' });
        }
      }
    }
    next();
  });

  const readUser = (req) => {
    const token = auth.parseCookies(req.headers.cookie)[auth.SESSION_COOKIE];
    if (!token) return null;
    const hash = auth.tokenHash(token);
    const row = db.get(
      `SELECT u.id, u.email, u.name, u.locale, u.must_change_password, s.expires_at
         FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ?`, [hash],
    );
    if (!row) return null;
    if (Date.parse(row.expires_at) <= Date.now()) {
      db.run('DELETE FROM sessions WHERE token_hash = ?', [hash]);
      return null;
    }
    return row;
  };

  const requireUser = (req, res, next) => {
    const user = readUser(req);
    if (!user) return res.status(401).json({ error: 'not_signed_in' });
    const membership = db.get(
      'SELECT * FROM org_members WHERE user_id = ? ORDER BY created_at LIMIT 1', [user.id],
    );
    req.user = user;
    req.membership = membership ?? null;
    next();
  };

  const projectAccess = (user, projectId) => {
    const project = db.get('SELECT * FROM projects WHERE id = ?', [projectId]);
    if (!project) return null;
    const membership = db.get('SELECT * FROM org_members WHERE user_id = ? AND org_id = ?', [user.id, project.org_id]);
    const share = db.get('SELECT * FROM project_members WHERE project_id = ? AND user_id = ?', [projectId, user.id]);
    let level = null;
    if (membership) level = membership.role === 'viewer' ? 'read' : 'write';
    if (share) {
      if (share.role === 'viewer') level = 'read';
      else if (level !== 'write') level = 'write';
    }
    return { project, level, membership, share };
  };

  const needProject = (req, projectId, needed = 'read') => {
    const access = projectAccess(req.user, projectId);
    if (!access) throw new ApiError(404, 'project_not_found');
    if (!access.level) throw new ApiError(403, 'no_access_to_project');
    if (needed === 'write' && access.level !== 'write') throw new ApiError(403, 'read_only_access');
    return access;
  };

  const projectMeta = (row) => ({
    id: row.id,
    name: row.name,
    partNumber: row.part_number ?? '',
    plantLocation: row.plant_location ?? '',
    revision: row.revision,
    archived: Boolean(row.archived),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    updatedBy: row.updated_by,
    createdBy: row.created_by,
  });

  const displayNames = (ids) => {
    const unique = [...new Set(ids.filter(Boolean))];
    if (!unique.length) return new Map();
    const rows = db.all(
      `SELECT id, name FROM users WHERE id IN (${unique.map(() => '?').join(',')})`, unique,
    );
    return new Map(rows.map((row) => [row.id, row.name]));
  };

  const insertRevision = (projectId, revision, data, note, userId) => {
    db.run(
      `INSERT INTO project_revisions (id, project_id, revision, data_json, note, created_at, created_by)
       VALUES (?,?,?,?,?,?,?)`,
      [auth.newId(), projectId, revision, JSON.stringify(data), note ?? null, nowIso(), userId],
    );
  };

  // ---------------------------------------------------------------- health
  app.get('/api/health', (req, res) => {
    res.json({ ok: true, service: 'leanzr-flowlab', time: nowIso(), driver: db.driver });
  });

  // ------------------------------------------------------------------ auth
  app.post('/api/auth/register', wrap(async (req, res) => {
    const email = String(req.body?.email ?? '').trim().toLowerCase();
    const name = String(req.body?.name ?? '').trim();
    const password = String(req.body?.password ?? '');
    const orgName = String(req.body?.orgName ?? '').trim() || name;
    if (!EMAIL.test(email)) throw new ApiError(400, 'invalid_email');
    if (db.get('SELECT id FROM users WHERE email = ?', [email])) throw new ApiError(409, 'email_already_registered');
    if (name.length < 2) throw new ApiError(400, 'name_too_short');
    if (password.length < 8) throw new ApiError(400, 'password_too_short');

    const userId = auth.newId();
    const orgId = auth.newId();
    const createdAt = nowIso();
    const hash = await auth.hashPassword(password);
    db.transaction(() => {
      db.run('INSERT INTO orgs (id, name, created_at) VALUES (?,?,?)', [orgId, orgName, createdAt]);
      db.run(
        `INSERT INTO users (id, email, name, password_hash, locale, must_change_password, created_at)
         VALUES (?,?,?,?,?,?,?)`,
        [userId, email, name, hash, 'ar', 0, createdAt],
      );
      db.run('INSERT INTO org_members (org_id, user_id, role, created_at) VALUES (?,?,?,?)',
        [orgId, userId, 'owner', createdAt]);
    });
    const token = auth.newToken();
    db.run('INSERT INTO sessions (token_hash, user_id, created_at, expires_at, user_agent) VALUES (?,?,?,?,?)',
      [auth.tokenHash(token), userId, createdAt, new Date(Date.now() + auth.SESSION_DAYS * 864e5).toISOString(),
        String(req.headers['user-agent'] ?? '').slice(0, 200)]);
    audit({ orgId, userId, action: 'org.created', subject: orgId });
    res.setHeader('Set-Cookie', auth.sessionCookie(token, { secure: req.protocol === 'https' }));
    res.status(201).json({ user: publicUser(db.get('SELECT * FROM users WHERE id = ?', [userId])), org: { id: orgId, name: orgName, role: 'owner' } });
  }));

  app.post('/api/auth/login', wrap(async (req, res) => {
    const email = String(req.body?.email ?? '').trim().toLowerCase();
    const password = String(req.body?.password ?? '');
    const key = `${req.ip}|${email}`;
    if (!limiter.check(key).allowed) throw new ApiError(429, 'too_many_attempts');
    const row = db.get('SELECT * FROM users WHERE email = ?', [email]);
    const ok = row ? await auth.verifyPassword(password, row.password_hash) : false;
    if (!row || !ok) throw new ApiError(401, 'invalid_credentials');
    limiter.reset(key);
    const token = auth.newToken();
    const createdAt = nowIso();
    db.run('INSERT INTO sessions (token_hash, user_id, created_at, expires_at, user_agent) VALUES (?,?,?,?,?)',
      [auth.tokenHash(token), row.id, createdAt, new Date(Date.now() + auth.SESSION_DAYS * 864e5).toISOString(),
        String(req.headers['user-agent'] ?? '').slice(0, 200)]);
    db.run('UPDATE users SET last_login_at = ? WHERE id = ?', [createdAt, row.id]);
    const membership = db.get('SELECT * FROM org_members WHERE user_id = ? ORDER BY created_at LIMIT 1', [row.id]);
    const org = membership ? db.get('SELECT id, name FROM orgs WHERE id = ?', [membership.org_id]) : null;
    res.setHeader('Set-Cookie', auth.sessionCookie(token, { secure: req.protocol === 'https' }));
    res.json({
      user: publicUser(db.get('SELECT * FROM users WHERE id = ?', [row.id])),
      org: org ? { ...org, role: membership.role } : null,
    });
  }));

  app.post('/api/auth/logout', (req, res) => {
    const token = auth.parseCookies(req.headers.cookie)[auth.SESSION_COOKIE];
    if (token) db.run('DELETE FROM sessions WHERE token_hash = ?', [auth.tokenHash(token)]);
    res.setHeader('Set-Cookie', auth.clearCookie());
    res.json({ ok: true });
  });

  app.get('/api/auth/me', requireUser, (req, res) => {
    const org = req.membership
      ? db.get('SELECT id, name FROM orgs WHERE id = ?', [req.membership.org_id])
      : null;
    res.json({
      user: publicUser(req.user),
      org: org ? { ...org, role: req.membership.role } : null,
    });
  });

  app.post('/api/auth/password', requireUser, wrap(async (req, res) => {
    const currentPassword = String(req.body?.currentPassword ?? '');
    const newPassword = String(req.body?.newPassword ?? '');
    if (newPassword.length < 8) throw new ApiError(400, 'password_too_short');
    const row = db.get('SELECT * FROM users WHERE id = ?', [req.user.id]);
    if (!row.must_change_password && !(await auth.verifyPassword(currentPassword, row.password_hash))) {
      throw new ApiError(403, 'current_password_wrong');
    }
    const hash = await auth.hashPassword(newPassword);
    db.run('UPDATE users SET password_hash = ?, must_change_password = 0 WHERE id = ?', [hash, req.user.id]);
    const keep = auth.parseCookies(req.headers.cookie)[auth.SESSION_COOKIE];
    db.run('DELETE FROM sessions WHERE user_id = ? AND token_hash != ?', [req.user.id, auth.tokenHash(keep ?? '')]);
    audit({ orgId: req.membership?.org_id, userId: req.user.id, action: 'user.password_changed' });
    res.json({ ok: true });
  }));

  // ------------------------------------------------------------------- org
  app.get('/api/org', requireUser, (req, res) => {
    if (!req.membership) throw new ApiError(404, 'no_org');
    const org = db.get('SELECT id, name FROM orgs WHERE id = ?', [req.membership.org_id]);
    const members = db.all(
      `SELECT u.id, u.name, u.email, u.last_login_at, m.role
         FROM org_members m JOIN users u ON u.id = m.user_id
        WHERE m.org_id = ? ORDER BY m.created_at`, [req.membership.org_id],
    );
    res.json({ org: { ...org, role: req.membership.role }, members, role: req.membership.role });
  });

  app.post('/api/org/members', requireUser, wrap(async (req, res) => {
    if (!req.membership) throw new ApiError(404, 'no_org');
    if (req.membership.role !== 'owner') throw new ApiError(403, 'owner_only');
    const email = String(req.body?.email ?? '').trim().toLowerCase();
    const name = String(req.body?.name ?? '').trim();
    const role = ['engineer', 'viewer'].includes(req.body?.role) ? req.body.role : 'engineer';
    if (!EMAIL.test(email)) throw new ApiError(400, 'invalid_email');
    if (name.length < 2) throw new ApiError(400, 'name_too_short');
    if (db.get('SELECT id FROM users WHERE email = ?', [email])) throw new ApiError(409, 'email_already_registered');
    const password = auth.temporaryPassword();
    const hash = await auth.hashPassword(password);
    const userId = auth.newId();
    const createdAt = nowIso();
    db.transaction(() => {
      db.run(
        `INSERT INTO users (id, email, name, password_hash, locale, must_change_password, created_at)
         VALUES (?,?,?,?,?,?,?)`, [userId, email, name, hash, 'ar', 1, createdAt],
      );
      db.run('INSERT INTO org_members (org_id, user_id, role, created_at) VALUES (?,?,?,?)',
        [req.membership.org_id, userId, role, createdAt]);
    });
    audit({ orgId: req.membership.org_id, userId: req.user.id, action: 'member.added', subject: userId, detail: { role } });
    res.status(201).json({
      member: { id: userId, email, name, role },
      temporaryPassword: password,
      note: 'temporary_password_shown_once',
    });
  }));

  app.patch('/api/org/members/:userId', requireUser, (req, res) => {
    if (!req.membership || req.membership.role !== 'owner') throw new ApiError(403, 'owner_only');
    const role = req.body?.role;
    if (!['owner', 'engineer', 'viewer'].includes(role)) throw new ApiError(400, 'invalid_role');
    const target = db.get('SELECT * FROM org_members WHERE org_id = ? AND user_id = ?',
      [req.membership.org_id, req.params.userId]);
    if (!target) throw new ApiError(404, 'member_not_found');
    if (target.role === 'owner' && role !== 'owner') {
      const owners = db.get("SELECT COUNT(*) AS c FROM org_members WHERE org_id = ? AND role = 'owner'",
        [req.membership.org_id]);
      if ((owners?.c ?? 0) <= 1) throw new ApiError(409, 'last_owner_cannot_be_demoted');
    }
    db.run('UPDATE org_members SET role = ? WHERE org_id = ? AND user_id = ?',
      [role, req.membership.org_id, req.params.userId]);
    audit({ orgId: req.membership.org_id, userId: req.user.id, action: 'member.role_changed', subject: req.params.userId, detail: { role } });
    res.json({ ok: true });
  });

  // -------------------------------------------------------------- projects
  app.get('/api/projects', requireUser, (req, res) => {
    if (!req.membership) return res.json({ projects: [] });
    const rows = db.all(
      `SELECT p.*, pm.role AS share_role
         FROM projects p
         LEFT JOIN project_members pm ON pm.project_id = p.id AND pm.user_id = ?
        WHERE (p.org_id = ? OR pm.user_id IS NOT NULL) AND p.archived = 0
        ORDER BY p.updated_at DESC`,
      [req.user.id, req.membership.org_id],
    );
    const names = displayNames(rows.map((row) => row.updated_by));
    res.json({
      projects: rows.map((row) => ({
        ...projectMeta(row),
        updatedByName: names.get(row.updated_by) ?? '',
        shared: Boolean(row.share_role) || row.org_id !== req.membership.org_id,
      })),
    });
  });

  app.post('/api/projects', requireUser, (req, res) => {
    if (!req.membership) throw new ApiError(403, 'no_org');
    if (req.membership.role === 'viewer') throw new ApiError(403, 'read_only_access');
    const data = req.body?.data;
    const problem = checkProjectData(data);
    if (problem) throw new ApiError(400, problem);
    const id = auth.newId();
    const createdAt = nowIso();
    const stored = { ...data, id };
    db.transaction(() => {
      db.run(
        `INSERT INTO projects (id, org_id, name, part_number, plant_location, data_json, revision, created_at, created_by, updated_at, updated_by)
         VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
        [id, req.membership.org_id, String(data.name).slice(0, 200), data.partNumber ?? '', data.plantLocation ?? '',
          JSON.stringify(stored), 1, createdAt, req.user.id, createdAt, req.user.id],
      );
      insertRevision(id, 1, stored, 'created', req.user.id);
    });
    audit({ orgId: req.membership.org_id, userId: req.user.id, action: 'project.created', subject: id });
    res.status(201).json({ project: { id, name: stored.name, revision: 1 }, data: stored });
  });

  app.get('/api/projects/:id', requireUser, (req, res) => {
    const { project, level } = needProject(req, req.params.id, 'read');
    const names = displayNames([project.updated_by, project.created_by]);
    const shares = db.all(
      `SELECT u.id, u.name, u.email, pm.role FROM project_members pm
         JOIN users u ON u.id = pm.user_id WHERE pm.project_id = ?`, [project.id],
    );
    res.json({
      project: {
        ...projectMeta(project),
        updatedByName: names.get(project.updated_by) ?? '',
        createdByName: names.get(project.created_by) ?? '',
        access: level,
        shares,
      },
      data: JSON.parse(project.data_json),
    });
  });

  app.put('/api/projects/:id', requireUser, (req, res) => {
    const { project } = needProject(req, req.params.id, 'write');
    const data = req.body?.data;
    const problem = checkProjectData(data);
    if (problem) throw new ApiError(400, problem);
    const baseRevision = Number(req.body?.baseRevision);
    if (Number.isFinite(baseRevision) && baseRevision !== project.revision) {
      return res.status(409).json({
        error: 'revision_conflict',
        current: { revision: project.revision, updatedAt: project.updated_at, data: JSON.parse(project.data_json) },
      });
    }
    const nextRevision = project.revision + 1;
    const updatedAt = nowIso();
    const stored = { ...data, id: project.id };
    db.transaction(() => {
      db.run(
        `UPDATE projects SET name = ?, part_number = ?, plant_location = ?, data_json = ?, revision = ?, updated_at = ?, updated_by = ?
          WHERE id = ?`,
        [String(data.name).slice(0, 200), data.partNumber ?? '', data.plantLocation ?? '', JSON.stringify(stored),
          nextRevision, updatedAt, req.user.id, project.id],
      );
      insertRevision(project.id, nextRevision, stored, String(req.body?.note ?? '').slice(0, 500) || null, req.user.id);
    });
    audit({ orgId: project.org_id, userId: req.user.id, action: 'project.saved', subject: project.id, detail: { revision: nextRevision } });
    res.json({ project: { id: project.id, revision: nextRevision, updatedAt }, data: stored });
  });

  app.post('/api/projects/:id/duplicate', requireUser, (req, res) => {
    const { project } = needProject(req, req.params.id, 'read');
    if (!req.membership || req.membership.role === 'viewer') throw new ApiError(403, 'read_only_access');
    const source = JSON.parse(project.data_json);
    const id = auth.newId();
    const createdAt = nowIso();
    const name = String(req.body?.name ?? `${project.name} (copy)`).slice(0, 200);
    const stored = { ...source, id, name };
    db.transaction(() => {
      db.run(
        `INSERT INTO projects (id, org_id, name, part_number, plant_location, data_json, revision, created_at, created_by, updated_at, updated_by)
         VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
        [id, req.membership.org_id, name, project.part_number ?? '', project.plant_location ?? '',
          JSON.stringify(stored), 1, createdAt, req.user.id, createdAt, req.user.id],
      );
      insertRevision(id, 1, stored, `copied from ${project.id}`, req.user.id);
    });
    audit({ orgId: req.membership.org_id, userId: req.user.id, action: 'project.duplicated', subject: id });
    res.status(201).json({ project: { id, name, revision: 1 }, data: stored });
  });

  app.delete('/api/projects/:id', requireUser, (req, res) => {
    const { project } = needProject(req, req.params.id, 'write');
    if (!req.membership || req.membership.role === 'viewer') throw new ApiError(403, 'read_only_access');
    db.run('UPDATE projects SET archived = 1, updated_at = ? WHERE id = ?', [nowIso(), project.id]);
    audit({ orgId: project.org_id, userId: req.user.id, action: 'project.archived', subject: project.id });
    res.json({ ok: true });
  });

  app.get('/api/projects/:id/revisions', requireUser, (req, res) => {
    const { project } = needProject(req, req.params.id, 'read');
    const rows = db.all(
      `SELECT revision, note, created_at, created_by FROM project_revisions
        WHERE project_id = ? ORDER BY revision DESC LIMIT 200`, [project.id],
    );
    const names = displayNames(rows.map((row) => row.created_by));
    res.json({
      revisions: rows.map((row) => ({
        revision: row.revision,
        note: row.note ?? '',
        createdAt: row.created_at,
        createdByName: names.get(row.created_by) ?? '',
      })),
    });
  });

  app.get('/api/projects/:id/revisions/:revision', requireUser, (req, res) => {
    const { project } = needProject(req, req.params.id, 'read');
    const row = db.get('SELECT * FROM project_revisions WHERE project_id = ? AND revision = ?',
      [project.id, Number(req.params.revision)]);
    if (!row) throw new ApiError(404, 'revision_not_found');
    res.json({ revision: row.revision, note: row.note ?? '', createdAt: row.created_at, data: JSON.parse(row.data_json) });
  });

  app.post('/api/projects/:id/revisions/:revision/restore', requireUser, (req, res) => {
    const { project } = needProject(req, req.params.id, 'write');
    const row = db.get('SELECT * FROM project_revisions WHERE project_id = ? AND revision = ?',
      [project.id, Number(req.params.revision)]);
    if (!row) throw new ApiError(404, 'revision_not_found');
    const data = { ...JSON.parse(row.data_json), id: project.id };
    const nextRevision = project.revision + 1;
    const updatedAt = nowIso();
    db.transaction(() => {
      db.run(
        `UPDATE projects SET name = ?, part_number = ?, plant_location = ?, data_json = ?, revision = ?, updated_at = ?, updated_by = ?
          WHERE id = ?`,
        [data.name ?? project.name, data.partNumber ?? '', data.plantLocation ?? '', JSON.stringify(data),
          nextRevision, updatedAt, req.user.id, project.id],
      );
      insertRevision(project.id, nextRevision, data, `restored from revision ${row.revision}`, req.user.id);
    });
    audit({ orgId: project.org_id, userId: req.user.id, action: 'project.restored', subject: project.id, detail: { from: row.revision } });
    res.json({ project: { id: project.id, revision: nextRevision, updatedAt }, data });
  });

  app.post('/api/projects/:id/members', requireUser, (req, res) => {
    const { project } = needProject(req, req.params.id, 'write');
    if (!req.membership) throw new ApiError(403, 'no_org');
    const email = String(req.body?.email ?? '').trim().toLowerCase();
    const role = req.body?.role === 'viewer' ? 'viewer' : 'editor';
    const target = db.get('SELECT * FROM users WHERE email = ?', [email]);
    if (!target) throw new ApiError(404, 'no_account_with_that_email');
    if (target.id === req.user.id) throw new ApiError(409, 'cannot_share_with_self');
    const existing = db.get('SELECT * FROM project_members WHERE project_id = ? AND user_id = ?', [project.id, target.id]);
    if (existing) {
      db.run('UPDATE project_members SET role = ? WHERE project_id = ? AND user_id = ?', [role, project.id, target.id]);
    } else {
      db.run('INSERT INTO project_members (project_id, user_id, role, created_at) VALUES (?,?,?,?)',
        [project.id, target.id, role, nowIso()]);
    }
    audit({ orgId: project.org_id, userId: req.user.id, action: 'project.shared', subject: project.id, detail: { with: target.id, role } });
    res.json({ ok: true, member: { id: target.id, name: target.name, email: target.email, role } });
  });

  app.delete('/api/projects/:id/members/:userId', requireUser, (req, res) => {
    const { project } = needProject(req, req.params.id, 'write');
    db.run('DELETE FROM project_members WHERE project_id = ? AND user_id = ?', [project.id, req.params.userId]);
    audit({ orgId: project.org_id, userId: req.user.id, action: 'project.unshared', subject: project.id, detail: { with: req.params.userId } });
    res.json({ ok: true });
  });

  // --------------------------------------------------------------- studies
  const studyRow = (row) => ({
    id: row.id,
    projectId: row.project_id,
    name: row.name,
    notes: row.notes ?? '',
    status: row.status,
    elements: JSON.parse(row.elements_json),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  });

  app.get('/api/projects/:id/studies', requireUser, (req, res) => {
    const { project } = needProject(req, req.params.id, 'read');
    const rows = db.all('SELECT * FROM studies WHERE project_id = ? ORDER BY updated_at DESC', [project.id]);
    res.json({ studies: rows.map(studyRow) });
  });

  app.post('/api/projects/:id/studies', requireUser, (req, res) => {
    const { project } = needProject(req, req.params.id, 'write');
    const name = String(req.body?.name ?? '').trim() || 'Time study';
    const id = auth.newId();
    const createdAt = nowIso();
    db.run(
      `INSERT INTO studies (id, project_id, org_id, name, notes, status, elements_json, created_at, created_by, updated_at)
       VALUES (?,?,?,?,?,?,?,?,?,?)`,
      [id, project.id, project.org_id, name.slice(0, 200), String(req.body?.notes ?? '').slice(0, 2000),
        'draft', '[]', createdAt, req.user.id, createdAt],
    );
    audit({ orgId: project.org_id, userId: req.user.id, action: 'study.created', subject: id });
    res.status(201).json({ study: studyRow(db.get('SELECT * FROM studies WHERE id = ?', [id])) });
  });

  const needStudy = (req, studyId, needed = 'read') => {
    const row = db.get('SELECT * FROM studies WHERE id = ?', [studyId]);
    if (!row) throw new ApiError(404, 'study_not_found');
    const access = needProject(req, row.project_id, needed);
    return { row, access };
  };

  app.get('/api/studies/:studyId', requireUser, (req, res) => {
    const { row } = needStudy(req, req.params.studyId, 'read');
    const study = studyRow(row);
    res.json({ study, computed: studyStandardTime(study.elements) });
  });

  app.put('/api/studies/:studyId', requireUser, (req, res) => {
    const { row, access } = needStudy(req, req.params.studyId, 'write');
    const elements = req.body?.elements ?? JSON.parse(row.elements_json);
    const problem = checkElements(elements);
    if (problem) throw new ApiError(400, problem);
    const status = ['draft', 'complete'].includes(req.body?.status) ? req.body.status : row.status;
    db.run('UPDATE studies SET name = ?, notes = ?, elements_json = ?, status = ?, updated_at = ? WHERE id = ?', [
      String(req.body?.name ?? row.name).slice(0, 200),
      String(req.body?.notes ?? row.notes ?? '').slice(0, 2000),
      JSON.stringify(elements), status, nowIso(), row.id,
    ]);
    const study = studyRow(db.get('SELECT * FROM studies WHERE id = ?', [row.id]));
    audit({ orgId: access.project.org_id, userId: req.user.id, action: 'study.saved', subject: row.id });
    res.json({ study, computed: studyStandardTime(study.elements) });
  });

  app.delete('/api/studies/:studyId', requireUser, (req, res) => {
    const { row } = needStudy(req, req.params.studyId, 'write');
    db.run('DELETE FROM studies WHERE id = ?', [row.id]);
    res.json({ ok: true });
  });

  /**
   * Write measured standard times into the project as a new revision.
   * Only elements with observations are written; the response says what was skipped.
   */
  app.post('/api/studies/:studyId/apply', requireUser, (req, res) => {
    const { row, access } = needStudy(req, req.params.studyId, 'write');
    const project = access.project;
    const study = studyRow(row);
    const computed = studyStandardTime(study.elements);
    const mappings = Array.isArray(req.body?.mappings) ? req.body.mappings : [];
    const data = JSON.parse(project.data_json);
    const byId = new Map(computed.elements.map((element) => [element.id, element]));
    const applied = [];
    const skipped = [];
    const tasks = data.tasks.map((task) => {
      const mapping = mappings.find((entry) => entry?.taskId === task.id);
      if (!mapping) return task;
      const element = byId.get(mapping.elementId);
      if (!element || !element.complete || !(element.perCycleStandardTime > 0)) {
        skipped.push({ taskId: task.id, reason: 'element_has_no_observations' });
        return task;
      }
      const duration = Math.round(element.perCycleStandardTime * 100) / 100;
      applied.push({ taskId: task.id, taskCode: task.code, elementId: element.id, duration });
      return { ...task, duration };
    });
    if (!applied.length) {
      return res.status(409).json({ error: 'nothing_to_apply', skipped });
    }
    const nextRevision = project.revision + 1;
    const updatedAt = nowIso();
    const stored = { ...data, tasks };
    db.transaction(() => {
      db.run(
        `UPDATE projects SET data_json = ?, revision = ?, updated_at = ?, updated_by = ? WHERE id = ?`,
        [JSON.stringify(stored), nextRevision, updatedAt, req.user.id, project.id],
      );
      insertRevision(project.id, nextRevision, stored,
        `standard times from study "${study.name}"`, req.user.id);
      db.run('UPDATE studies SET status = ?, updated_at = ? WHERE id = ?', ['applied', updatedAt, study.id]);
    });
    audit({ orgId: project.org_id, userId: req.user.id, action: 'study.applied', subject: study.id, detail: { revision: nextRevision, applied: applied.length } });
    res.json({ project: { id: project.id, revision: nextRevision, updatedAt }, data: stored, applied, skipped });
  });

  // ------------------------------------------------------------- static app
  const indexFile = path.join(distDir, 'index.html');
  if (fs.existsSync(indexFile)) {
    app.use(express.static(distDir, {
      index: false,
      setHeaders: (res) => {
        res.setHeader('X-Content-Type-Options', 'nosniff');
        res.setHeader('Referrer-Policy', 'same-origin');
        res.setHeader('X-Frame-Options', 'SAMEORIGIN');
      },
    }));
    app.get(/^(?!\/api\/).*/, (req, res) => {
      res.setHeader('Content-Security-Policy',
        "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; script-src 'self'; connect-src 'self'; font-src 'self' data:; object-src 'none'; base-uri 'self'");
      res.sendFile(indexFile);
    });
  } else {
    app.get('/', (req, res) => {
      res.status(503).type('text/plain').send('The app has not been built yet. Run: npm install && npm run build');
    });
  }

  app.use((req, res) => res.status(404).json({ error: 'not_found' }));
  // eslint-disable-next-line no-unused-vars
  app.use((error, req, res, next) => {
    if (error instanceof ApiError) return res.status(error.status).json({ error: error.code, message: error.message });
    if (error?.type === 'entity.too.large') return res.status(413).json({ error: 'payload_too_large' });
    if (error instanceof SyntaxError) return res.status(400).json({ error: 'invalid_json' });
    logger.error?.('[api]', error);
    return res.status(500).json({ error: 'server_error' });
  });

  return app;
}
