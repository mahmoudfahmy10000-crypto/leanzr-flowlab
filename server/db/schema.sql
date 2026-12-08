-- LEANZR FlowLab - multi-tenant schema (PostgreSQL)
CREATE TABLE IF NOT EXISTS organizations (
  id text PRIMARY KEY,
  name text NOT NULL,
  plan text NOT NULL DEFAULT 'trial',
  subscription_status text NOT NULL DEFAULT 'trialing',
  stripe_customer_id text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS users (
  id text PRIMARY KEY,
  org_id text NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  name text NOT NULL,
  email text NOT NULL,
  password_hash text NOT NULL,
  role text NOT NULL CHECK (role IN ('owner','engineer','viewer')),
  locale text NOT NULL DEFAULT 'ar',
  must_change_password boolean NOT NULL DEFAULT false,
  token_version integer NOT NULL DEFAULT 0,
  disabled_at timestamptz,
  email_verified_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (email)
);

CREATE TABLE IF NOT EXISTS projects (
  id text PRIMARY KEY,
  org_id text NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  name text NOT NULL,
  part_number text,
  plant_location text,
  data jsonb NOT NULL DEFAULT '{}'::jsonb,
  revision integer NOT NULL DEFAULT 1,
  archived boolean NOT NULL DEFAULT false,
  created_by text,
  updated_by text,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS project_revisions (
  id text PRIMARY KEY,
  project_id text NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  org_id text NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  revision integer NOT NULL,
  data jsonb NOT NULL,
  note text,
  created_by text,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (project_id, revision)
);

CREATE TABLE IF NOT EXISTS time_studies (
  id text PRIMARY KEY,
  project_id text NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  org_id text NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  name text NOT NULL,
  notes text,
  status text NOT NULL DEFAULT 'draft',
  elements jsonb NOT NULL DEFAULT '[]'::jsonb,
  revision integer NOT NULL DEFAULT 1,
  updated_at timestamptz NOT NULL DEFAULT now()
);
-- Existing databases created before studies carried a revision.
ALTER TABLE time_studies ADD COLUMN IF NOT EXISTS revision integer NOT NULL DEFAULT 1;

CREATE INDEX IF NOT EXISTS projects_org_idx ON projects (org_id);
CREATE INDEX IF NOT EXISTS studies_org_idx ON time_studies (org_id);
CREATE INDEX IF NOT EXISTS revisions_org_idx ON project_revisions (org_id);

-- Constraints and indexes the application relies on: a bad row is refused by the database,
-- not only by the route that happened to be called. Written to be safe to run on every boot.
ALTER TABLE users DROP CONSTRAINT IF EXISTS users_role_check;
ALTER TABLE users ADD CONSTRAINT users_role_check CHECK (role IN ('owner', 'engineer', 'viewer'));
ALTER TABLE organizations DROP CONSTRAINT IF EXISTS organizations_plan_check;
ALTER TABLE organizations ADD CONSTRAINT organizations_plan_check CHECK (plan IN ('trial', 'starter', 'pro', 'past_due', 'canceled'));
ALTER TABLE organizations DROP CONSTRAINT IF EXISTS organizations_status_check;
-- Stripe's own statuses, all of them: a real webhook must never be refused by our schema.
ALTER TABLE organizations ADD CONSTRAINT organizations_status_check CHECK (subscription_status IN ('trialing', 'active', 'past_due', 'canceled', 'unpaid', 'incomplete', 'incomplete_expired', 'paused'));
ALTER TABLE projects DROP CONSTRAINT IF EXISTS projects_revision_check;
ALTER TABLE projects ADD CONSTRAINT projects_revision_check CHECK (revision >= 1);
ALTER TABLE time_studies DROP CONSTRAINT IF EXISTS studies_revision_check;
ALTER TABLE time_studies ADD CONSTRAINT studies_revision_check CHECK (revision >= 1);

-- One account per email address across the whole service, case-insensitively.
CREATE UNIQUE INDEX IF NOT EXISTS users_email_unique ON users (lower(email));
CREATE INDEX IF NOT EXISTS users_org_idx ON users (org_id, created_at);
CREATE INDEX IF NOT EXISTS projects_org_updated_idx ON projects (org_id, updated_at DESC);
CREATE INDEX IF NOT EXISTS studies_project_idx ON time_studies (org_id, project_id, updated_at DESC);
CREATE INDEX IF NOT EXISTS revisions_project_idx ON project_revisions (org_id, project_id, revision DESC);

-- Columns added after the first release. CREATE TABLE IF NOT EXISTS leaves an existing
-- database alone, so each new column also has to be added in place.
ALTER TABLE users ADD COLUMN IF NOT EXISTS token_version integer NOT NULL DEFAULT 0;
ALTER TABLE users ADD COLUMN IF NOT EXISTS disabled_at timestamptz;
ALTER TABLE users ADD COLUMN IF NOT EXISTS email_verified_at timestamptz;
ALTER TABLE users ADD COLUMN IF NOT EXISTS is_super_admin boolean NOT NULL DEFAULT false;

-- Single-use links for password reset and email verification. Only the hash is stored: a copy of
-- this table is not a set of working links.
CREATE TABLE IF NOT EXISTS email_tokens (
  id text PRIMARY KEY,
  user_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('reset', 'verify')),
  token_hash text NOT NULL UNIQUE,
  expires_at timestamptz NOT NULL,
  used_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS email_tokens_user_idx ON email_tokens (user_id, kind, created_at DESC);

-- Who belongs to which factory. A person is one account (users) and can belong to more than one
-- factory, with a different role in each. Authority for every request comes from here, not from
-- users.role, which is kept only as the primary membership for older code paths.
CREATE TABLE IF NOT EXISTS memberships (
  id text PRIMARY KEY,
  user_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  org_id text NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  role text NOT NULL CHECK (role IN ('owner', 'engineer', 'viewer')),
  disabled_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, org_id)
);
CREATE INDEX IF NOT EXISTS memberships_org_idx ON memberships (org_id, created_at);

-- Existing accounts become their first membership.
INSERT INTO memberships (id, user_id, org_id, role)
SELECT 'mem_' || u.id, u.id, u.org_id, u.role FROM users u
WHERE NOT EXISTS (SELECT 1 FROM memberships m WHERE m.user_id = u.id AND m.org_id = u.org_id);

-- A line shared with somebody outside its factory. org_id is the factory that owns the line, so a
-- shared read is still a tenanted read: the row says which organisation the data belongs to.
CREATE TABLE IF NOT EXISTS project_shares (
  id text PRIMARY KEY,
  project_id text NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  org_id text NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  user_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  access text NOT NULL CHECK (access IN ('read', 'write')),
  created_by text,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (project_id, user_id)
);
CREATE INDEX IF NOT EXISTS project_shares_user_idx ON project_shares (user_id);
