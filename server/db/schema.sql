-- LEANZR FlowLab - multi-tenant schema (PostgreSQL)
--
-- This file is the baseline: it describes every table, column, index and constraint as they are
-- today, so a brand new database is correct after one run. Everything here is written with
-- IF NOT EXISTS, so a database that already exists is left alone.
--
-- A change made after the first release does not go in here. It goes in server/db/migrations as a
-- numbered file, which runs once and is recorded in schema_migrations. Rewriting constraints on
-- every boot takes a lock on every table and hides the history of the schema inside one growing
-- script.
CREATE TABLE IF NOT EXISTS schema_migrations (
  version text PRIMARY KEY,
  applied_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS organizations (
  id text PRIMARY KEY,
  name text NOT NULL,
  plan text NOT NULL DEFAULT 'trial',
  subscription_status text NOT NULL DEFAULT 'trialing',
  stripe_customer_id text,
  sector text,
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
  is_super_admin boolean NOT NULL DEFAULT false,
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

CREATE INDEX IF NOT EXISTS projects_org_idx ON projects (org_id);
CREATE INDEX IF NOT EXISTS studies_org_idx ON time_studies (org_id);
CREATE INDEX IF NOT EXISTS revisions_org_idx ON project_revisions (org_id);

-- One account per email address across the whole service, case-insensitively. A person is one
-- account and can belong to more than one factory through memberships below.
CREATE UNIQUE INDEX IF NOT EXISTS users_email_unique ON users (lower(email));
CREATE INDEX IF NOT EXISTS users_org_idx ON users (org_id, created_at);
CREATE INDEX IF NOT EXISTS projects_org_updated_idx ON projects (org_id, updated_at DESC);
CREATE INDEX IF NOT EXISTS studies_project_idx ON time_studies (org_id, project_id, updated_at DESC);
CREATE INDEX IF NOT EXISTS revisions_project_idx ON project_revisions (org_id, project_id, revision DESC);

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

CREATE TABLE IF NOT EXISTS stripe_events (
  id text PRIMARY KEY,
  event_type text NOT NULL,
  received_at timestamptz NOT NULL DEFAULT now()
);

-- A named element template: the engineer names the elements of an operation once, and every later
-- video of the same operation gets those names in order. Org-scoped, so a new phone finds them.
CREATE TABLE IF NOT EXISTS element_templates (
  id text PRIMARY KEY,
  org_id text NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  operation_name text NOT NULL,
  entries jsonb NOT NULL,
  motion jsonb NOT NULL DEFAULT '{}'::jsonb,
  source_study_id text,
  saved_at timestamptz NOT NULL DEFAULT now(),
  created_by text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS element_templates_org_idx ON element_templates (org_id, operation_name);
