-- 002: every account that existed before memberships gets its first membership, so authority is
-- read from one place from now on. Runs once; a fresh database has nothing to backfill.
INSERT INTO memberships (id, user_id, org_id, role)
SELECT 'mem_' || u.id, u.id, u.org_id, u.role FROM users u
WHERE NOT EXISTS (SELECT 1 FROM memberships m WHERE m.user_id = u.id AND m.org_id = u.org_id);
