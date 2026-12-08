-- 001: the checks the application relies on, and the columns added after the first release.
--
-- The baseline only creates tables that do not exist yet, so a database made before this file
-- existed keeps its older, narrower checks and is missing these columns. The change has to be
-- made in place, once. Every statement is safe to run twice, so a database that already has the
-- wider checks loses nothing by running it.
ALTER TABLE projects ADD COLUMN IF NOT EXISTS revision integer NOT NULL DEFAULT 1;
ALTER TABLE time_studies ADD COLUMN IF NOT EXISTS revision integer NOT NULL DEFAULT 1;
ALTER TABLE users ADD COLUMN IF NOT EXISTS token_version integer NOT NULL DEFAULT 0;
ALTER TABLE users ADD COLUMN IF NOT EXISTS disabled_at timestamptz;
ALTER TABLE users ADD COLUMN IF NOT EXISTS email_verified_at timestamptz;
ALTER TABLE users ADD COLUMN IF NOT EXISTS is_super_admin boolean NOT NULL DEFAULT false;

-- A bad row is refused by the database, not only by the route that happened to be called.
ALTER TABLE users DROP CONSTRAINT IF EXISTS users_role_check;
ALTER TABLE users ADD CONSTRAINT users_role_check CHECK (role IN ('owner', 'engineer', 'viewer'));
ALTER TABLE organizations DROP CONSTRAINT IF EXISTS organizations_plan_check;
ALTER TABLE organizations ADD CONSTRAINT organizations_plan_check CHECK (plan IN ('trial', 'starter', 'pro', 'past_due', 'canceled'));
-- Stripe's own statuses, all of them: a real webhook must never be refused by our schema.
ALTER TABLE organizations DROP CONSTRAINT IF EXISTS organizations_status_check;
ALTER TABLE organizations ADD CONSTRAINT organizations_status_check CHECK (subscription_status IN ('trialing', 'active', 'past_due', 'canceled', 'unpaid', 'incomplete', 'incomplete_expired', 'paused'));
ALTER TABLE projects DROP CONSTRAINT IF EXISTS projects_revision_check;
ALTER TABLE projects ADD CONSTRAINT projects_revision_check CHECK (revision >= 1);
ALTER TABLE time_studies DROP CONSTRAINT IF EXISTS studies_revision_check;
ALTER TABLE time_studies ADD CONSTRAINT studies_revision_check CHECK (revision >= 1);
