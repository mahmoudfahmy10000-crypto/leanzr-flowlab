/** SQLite persistence. better-sqlite3 when installed, node:sqlite as a fallback. */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS orgs (
     id TEXT PRIMARY KEY,
     name TEXT NOT NULL,
     created_at TEXT NOT NULL
   )`,
  `CREATE TABLE IF NOT EXISTS users (
     id TEXT PRIMARY KEY,
     email TEXT NOT NULL UNIQUE,
     name TEXT NOT NULL,
     password_hash TEXT NOT NULL,
     locale TEXT NOT NULL DEFAULT 'ar',
     must_change_password INTEGER NOT NULL DEFAULT 0,
     created_at TEXT NOT NULL,
     last_login_at TEXT
   )`,
  `CREATE TABLE IF NOT EXISTS org_members (
     org_id TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
     user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
     role TEXT NOT NULL CHECK (role IN ('owner','engineer','viewer')),
     created_at TEXT NOT NULL,
     PRIMARY KEY (org_id, user_id)
   )`,
  `CREATE TABLE IF NOT EXISTS sessions (
     token_hash TEXT PRIMARY KEY,
     user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
     created_at TEXT NOT NULL,
     expires_at TEXT NOT NULL,
     user_agent TEXT
   )`,
  `CREATE TABLE IF NOT EXISTS projects (
     id TEXT PRIMARY KEY,
     org_id TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
     name TEXT NOT NULL,
     part_number TEXT,
     plant_location TEXT,
     data_json TEXT NOT NULL,
     revision INTEGER NOT NULL DEFAULT 1,
     created_at TEXT NOT NULL,
     created_by TEXT NOT NULL,
     updated_at TEXT NOT NULL,
     updated_by TEXT NOT NULL,
     archived INTEGER NOT NULL DEFAULT 0
   )`,
  `CREATE TABLE IF NOT EXISTS project_revisions (
     id TEXT PRIMARY KEY,
     project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
     revision INTEGER NOT NULL,
     data_json TEXT NOT NULL,
     note TEXT,
     created_at TEXT NOT NULL,
     created_by TEXT NOT NULL,
     UNIQUE (project_id, revision)
   )`,
  `CREATE TABLE IF NOT EXISTS project_members (
     project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
     user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
     role TEXT NOT NULL CHECK (role IN ('editor','viewer')),
     created_at TEXT NOT NULL,
     PRIMARY KEY (project_id, user_id)
   )`,
  `CREATE TABLE IF NOT EXISTS studies (
     id TEXT PRIMARY KEY,
     project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
     org_id TEXT NOT NULL,
     name TEXT NOT NULL,
     notes TEXT,
     status TEXT NOT NULL DEFAULT 'draft',
     elements_json TEXT NOT NULL DEFAULT '[]',
     created_at TEXT NOT NULL,
     created_by TEXT NOT NULL,
     updated_at TEXT NOT NULL
   )`,
  `CREATE TABLE IF NOT EXISTS audit_log (
     id TEXT PRIMARY KEY,
     org_id TEXT,
     user_id TEXT,
     action TEXT NOT NULL,
     subject TEXT,
     detail_json TEXT,
     created_at TEXT NOT NULL
   )`,
  `CREATE INDEX IF NOT EXISTS idx_projects_org ON projects(org_id, archived)`,
  `CREATE INDEX IF NOT EXISTS idx_revisions_project ON project_revisions(project_id, revision)`,
  `CREATE INDEX IF NOT EXISTS idx_studies_project ON studies(project_id)`,
  `CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id)`,
];

function openHandle(file) {
  try {
    const Database = require('better-sqlite3');
    return { handle: new Database(file), driver: 'better-sqlite3' };
  } catch (error) {
    const { DatabaseSync } = require('node:sqlite');
    return { handle: new DatabaseSync(file), driver: 'node:sqlite' };
  }
}

/** Thin wrapper so both drivers are used through one API. Positional params only. */
export function openDatabase(file = 'data/leanzr.db') {
  if (file !== ':memory:') fs.mkdirSync(path.dirname(path.resolve(file)), { recursive: true });
  const { handle, driver } = openHandle(file);
  handle.exec('PRAGMA foreign_keys = ON');
  handle.exec('PRAGMA busy_timeout = 5000');
  if (file !== ':memory:') {
    try { handle.exec('PRAGMA journal_mode = WAL'); } catch { /* WAL unsupported on some filesystems */ }
  }
  for (const statement of SCHEMA) handle.exec(statement);
  const db = {
    driver,
    file,
    exec: (sql) => handle.exec(sql),
    run: (sql, params = []) => handle.prepare(sql).run(...params),
    get: (sql, params = []) => handle.prepare(sql).get(...params),
    all: (sql, params = []) => handle.prepare(sql).all(...params),
    transaction(fn) {
      handle.exec('BEGIN');
      try {
        const result = fn();
        handle.exec('COMMIT');
        return result;
      } catch (error) {
        try { handle.exec('ROLLBACK'); } catch { /* already rolled back */ }
        throw error;
      }
    },
    close: () => handle.close(),
  };
  return db;
}
