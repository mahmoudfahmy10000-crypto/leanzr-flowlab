/**
 * Everything about accounts: who a person is, which factory they belong to, what they may do,
 * and what it takes to invite one more. The routes above this only turn HTTP into these calls
 * and these results back into HTTP, so the rules live in one place instead of inside handlers.
 */
import { randomBytes } from 'node:crypto';
import { newId, withOrgLock, type Db, type QueryFn } from './db/index.ts';
import { hashPassword, planLimits, verifyPassword, type Role, type Session } from './auth.ts';
import { validEmail } from './http.ts';

export class AccountError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string) {
    super(code);
    this.status = status;
    this.code = code;
  }
}

export interface PublicUser {
  id: string;
  name: string;
  email: string;
  role: Role;
  locale: string;
  mustChangePassword?: boolean;
}

export interface PublicOrg {
  id: string;
  name: string;
  plan: string;
  subscriptionStatus?: string;
  createdAt?: string;
}

interface UserRow {
  id: string;
  org_id: string;
  name: string;
  email: string;
  password_hash: string;
  role: Role;
  locale: string;
  must_change_password: boolean;
  token_version: number;
  disabled_at?: string | null;
}

interface OrgRow {
  id: string;
  name: string;
  plan: string;
  subscription_status: string;
  created_at: string;
  /** The sector this factory picked at sign-up, or null when it skipped the question. */
  sector: string | null;
}

const isUniqueViolation = (problem: unknown) =>
  typeof problem === 'object' && problem !== null && (problem as { code?: string }).code === '23505';

export function accounts(db: Db) {
  const userByEmail = async (email: string) =>
    (await db.query<UserRow>('SELECT id, org_id, name, email, password_hash, role, locale, must_change_password, token_version FROM users WHERE lower(email) = $1', [email])).rows[0];

  const orgById = async (orgId: string) =>
    (await db.query<OrgRow>('SELECT id, name, plan, subscription_status, created_at, sector FROM organizations WHERE id = $1', [orgId])).rows[0];

  return {
    /** A new factory and its first owner in one step. */
    async register(input: { orgName: string; name: string; email: string; password: string; locale?: string; sector?: string | null }) {
      const orgName = input.orgName.trim();
      const name = input.name.trim();
      const email = input.email.trim().toLowerCase();
      if (!orgName || !name) throw new AccountError(400, 'name_required');
      if (!validEmail(email)) throw new AccountError(400, 'email_invalid');
      if (input.password.length < 8) throw new AccountError(400, 'password_too_short');
      if (await userByEmail(email)) throw new AccountError(409, 'email_taken');

      const orgId = newId('org');
      const userId = newId('usr');
      const locale = input.locale === 'en' ? 'en' : 'ar';
      // A sector id is a slug the client picked from its own catalogue. Anything else is dropped
      // rather than stored: a wrong sector would seed the wrong line, and a missing one costs
      // nothing because the factory can pick again when it creates a project.
      const sector = typeof input.sector === 'string' && /^[a-z][a-z0-9-]{1,30}$/.test(input.sector) ? input.sector : null;
      try {
        // Both rows or neither: a factory that exists with no owner can never be signed into
        // and blocks its own name.
        await db.transaction(async (q) => {
          await q('INSERT INTO organizations (id, name, plan, subscription_status, sector) VALUES ($1, $2, $3, $4, $5)', [orgId, orgName, 'trial', 'trialing', sector]);
          await q(
            'INSERT INTO users (id, org_id, name, email, password_hash, role, locale, must_change_password) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)',
            [userId, orgId, name, email, await hashPassword(input.password), 'owner', locale, false],
          );
          await q('INSERT INTO memberships (id, user_id, org_id, role) VALUES ($1,$2,$3,$4)', [newId('mem'), userId, orgId, 'owner']);
        });
      } catch (problem) {
        if (isUniqueViolation(problem)) throw new AccountError(409, 'email_taken');
        throw problem;
      }
      const session: Session = { userId, orgId, role: 'owner', email, mustChangePassword: false, tokenVersion: 0 };
      return {
        session,
        user: { id: userId, name, email, role: 'owner' as Role, locale },
        org: { id: orgId, name: orgName, plan: 'trial', sector },
      };
    },

    /** Who this is, if the password is right. */
    async signIn(email: string, password: string) {
      const row = await userByEmail(email.trim().toLowerCase());
      if (!row || !(await verifyPassword(password, row.password_hash))) throw new AccountError(401, 'credentials_invalid');
      if (row.disabled_at) throw new AccountError(403, 'account_disabled');
      // One account, possibly several factories. The most recent membership is the one that
      // opens; switching is a separate, explicit act.
      const membership = (await db.query<{ org_id: string; role: Role }>(
        'SELECT org_id, role FROM memberships WHERE user_id = $1 AND disabled_at IS NULL ORDER BY created_at DESC LIMIT 1', [row.id])).rows[0];
      if (!membership) throw new AccountError(403, 'no_factory');
      const session: Session = {
        userId: row.id, orgId: membership.org_id, role: membership.role, email: row.email,
        mustChangePassword: row.must_change_password, tokenVersion: row.token_version ?? 0,
      };
      return {
        session,
        user: { id: row.id, name: row.name, role: membership.role, locale: row.locale },
        mustChangePassword: row.must_change_password,
      };
    },

    /** Every factory this account belongs to, for the switcher. */
    async factories(userId: string) {
      return (await db.query<{ id: string; name: string; role: Role }>(
        `SELECT o.id, o.name, m.role FROM memberships m JOIN organizations o ON o.id = m.org_id
         WHERE m.user_id = $1 AND m.disabled_at IS NULL ORDER BY m.created_at`, [userId])).rows;
    },

    /** Move the session into another factory this account belongs to. */
    async switchTo(session: Session, orgId: string) {
      const membership = (await db.query<{ role: Role }>(
        'SELECT role FROM memberships WHERE user_id = $1 AND org_id = $2 AND disabled_at IS NULL', [session.userId, orgId])).rows[0];
      if (!membership) throw new AccountError(403, 'not_a_member');
      return { session: { ...session, orgId, role: membership.role } };
    },

    /** The signed-in person and their factory, or a refusal if the account is gone. */
    async profile(session: Session) {
      const row = (await db.query<UserRow>(
        'SELECT id, org_id, name, email, password_hash, role, locale, must_change_password, disabled_at, is_super_admin FROM users WHERE id = $1',
        [session.userId])).rows[0];
      if (!row) throw new AccountError(401, 'not_authenticated');
      const org = await orgById(session.orgId);
      return {
        user: {
          id: row.id, name: row.name, email: row.email, role: session.role, locale: row.locale,
          mustChangePassword: row.must_change_password,
          isSuperAdmin: (row as UserRow & { is_super_admin?: boolean }).is_super_admin ?? false,
        },
        // The role travels with the factory: the screens need to know what this person may do
        // here without asking a second question.
        org: org ? {
          id: org.id, name: org.name, plan: org.plan, subscriptionStatus: org.subscription_status,
          createdAt: org.created_at, role: session.role,
          sector: org.sector ?? null,
        } : null,
      };
    },

    /**
     * Changing the password clears the forced change, so the session is reissued.
     *
     * A forced change (the account was created by the owner, who handed over a temporary
     * password) does not ask for that temporary password again: the session already proves the
     * person holding it signed in with it a moment ago, and the screen hides the field.
     */
    async changePassword(session: Session, currentPassword: string, newPassword: string) {
      if (newPassword.length < 8) throw new AccountError(400, 'password_too_short');
      if (!session.mustChangePassword) {
        const row = (await db.query<{ password_hash: string }>(
          'SELECT password_hash FROM users WHERE id = $1 AND org_id = $2', [session.userId, session.orgId])).rows[0];
        if (!row || !(await verifyPassword(currentPassword, row.password_hash))) throw new AccountError(401, 'current_password_wrong');
      }
      // Every other session for this account dies with the old password. The caller gets a
      // token for the new one, so the person who just changed it stays signed in.
      const bumped = (await db.query<{ token_version: number }>(
        'UPDATE users SET password_hash = $1, must_change_password = false, token_version = token_version + 1 WHERE id = $2 RETURNING token_version',
        [await hashPassword(newPassword), session.userId])).rows[0];
      return { session: { ...session, mustChangePassword: false, tokenVersion: bumped?.token_version ?? (session.tokenVersion ?? 0) + 1 } };
    },

    /**
     * One more member. A brand new account gets a temporary password it must replace on first
     * sign-in; an address that already has an account simply gains a membership in this factory
     * and keeps its own password, because it is the same person.
     */
    async invite(session: Session, input: { name: string; email: string; role: Role | null }) {
      const email = input.email.trim().toLowerCase();
      const name = input.name.trim();
      if (!validEmail(email) || !input.role || !name) throw new AccountError(400, 'invalid_invite');

      const org = await orgById(session.orgId);
      const plan = org?.plan ?? 'trial';
      const existing = await userByEmail(email);

      // The count and the write happen with the factory's row locked, so two owners inviting at
      // the same moment, one seat apart, cannot both find the seat free.
      const roomForOneMore = async (q: QueryFn) => {
        const members = (await q<{ count: string }>(
          'SELECT count(*)::text AS count FROM memberships WHERE org_id = $1 AND disabled_at IS NULL', [session.orgId])).rows[0];
        if (Number(members.count) >= planLimits(plan).members) throw new AccountError(402, 'plan_member_limit');
      };

      if (existing) {
        await withOrgLock(db, session.orgId, async (q) => {
          await roomForOneMore(q);
          const already = (await q('SELECT id FROM memberships WHERE user_id = $1 AND org_id = $2', [existing.id, session.orgId])).rows;
          if (already.length) throw new AccountError(409, 'already_member');
          await q('INSERT INTO memberships (id, user_id, org_id, role) VALUES ($1,$2,$3,$4)',
            [newId('mem'), existing.id, session.orgId, input.role]);
        });
        return {
          user: { id: existing.id, name: existing.name, email: existing.email, role: input.role, disabled: false },
          existingAccount: true as const,
          temporaryPassword: null,
        };
      }

      const temporaryPassword = randomBytes(9).toString('base64url');
      const userId = newId('usr');
      const passwordHash = await hashPassword(temporaryPassword);
      try {
        await withOrgLock(db, session.orgId, async (q) => {
          await roomForOneMore(q);
          await q(
            'INSERT INTO users (id, org_id, name, email, password_hash, role, locale, must_change_password) VALUES ($1,$2,$3,$4,$5,$6,$7,true)',
            [userId, session.orgId, name, email, passwordHash, input.role, 'ar'],
          );
          await q('INSERT INTO memberships (id, user_id, org_id, role) VALUES ($1,$2,$3,$4)',
            [newId('mem'), userId, session.orgId, input.role]);
        });
      } catch (problem) {
        if (isUniqueViolation(problem)) throw new AccountError(409, 'email_taken');
        throw problem;
      }
      return {
        user: { id: userId, name, email, role: input.role, disabled: false },
        existingAccount: false as const,
        temporaryPassword,
      };
    },

    /** Everyone in this factory, with the membership that says what they may do. */
    async members(orgId: string) {
      return (await db.query(
        `SELECT u.id, u.name, u.email, u.locale, m.role, m.disabled_at, u.must_change_password, m.created_at
         FROM memberships m JOIN users u ON u.id = m.user_id
         WHERE m.org_id = $1 ORDER BY m.created_at`, [orgId])).rows;
    },

    /** The membership row for one person in one factory, or nothing. */
    async membership(orgId: string, userId: string) {
      return (await db.query<{ role: Role; disabled_at: string | null }>(
        'SELECT role, disabled_at FROM memberships WHERE org_id = $1 AND user_id = $2', [orgId, userId])).rows[0];
    },

    /**
     * A role change takes effect on the next request: the session version is bumped so the old
     * token cannot keep the old permissions.
     */
    async setRole(session: Session, userId: string, role: Role) {
      if (userId === session.userId) throw new AccountError(400, 'cannot_change_own_role');
      const target = await this.membership(session.orgId, userId);
      if (!target) throw new AccountError(404, 'not_a_member');
      if (target.role === 'owner') throw new AccountError(400, 'owner_role_locked');
      await db.transaction(async (q) => {
        await q('UPDATE memberships SET role = $1 WHERE org_id = $2 AND user_id = $3', [role, session.orgId, userId]);
        await q('UPDATE users SET role = $1, token_version = token_version + 1 WHERE id = $2 AND org_id = $3', [role, userId, session.orgId]);
      });
      return { userId, role };
    },

    /** Turning a member off is a membership state, not an account deletion: their other factories are untouched. */
    async setDisabled(session: Session, userId: string, disabled: boolean) {
      if (userId === session.userId) throw new AccountError(400, 'cannot_disable_self');
      const target = await this.membership(session.orgId, userId);
      if (!target) throw new AccountError(404, 'not_a_member');
      if (disabled && target.role === 'owner') {
        const owners = (await db.query<{ count: string }>(
          "SELECT count(*)::text AS count FROM memberships WHERE org_id = $1 AND role = 'owner' AND disabled_at IS NULL", [session.orgId])).rows[0];
        if (Number(owners.count) <= 1) throw new AccountError(400, 'last_owner');
      }
      await db.transaction(async (q) => {
        await q('UPDATE memberships SET disabled_at = CASE WHEN $1 THEN now() ELSE NULL END WHERE org_id = $2 AND user_id = $3',
          [disabled, session.orgId, userId]);
        await q('UPDATE users SET token_version = token_version + 1 WHERE id = $1', [userId]);
      });
      return { userId, disabled };
    },

    /** Handing the factory over: both roles change together or neither does. */
    async transferOwnership(session: Session, userId: string) {
      if (userId === session.userId) throw new AccountError(400, 'already_owner');
      const target = await this.membership(session.orgId, userId);
      if (!target || target.disabled_at) throw new AccountError(404, 'not_a_member');
      await db.transaction(async (q) => {
        await q("UPDATE memberships SET role = 'owner' WHERE org_id = $1 AND user_id = $2", [session.orgId, userId]);
        await q("UPDATE memberships SET role = 'engineer' WHERE org_id = $1 AND user_id = $2", [session.orgId, session.userId]);
        await q("UPDATE users SET role = 'owner', token_version = token_version + 1 WHERE id = $1", [userId]);
        await q("UPDATE users SET role = 'engineer', token_version = token_version + 1 WHERE id = $1", [session.userId]);
      });
      return { ownerId: userId, previousOwnerId: session.userId };
    },

    async renameOrg(orgId: string, name: string) {
      const trimmed = name.trim();
      if (!trimmed) throw new AccountError(400, 'name_required');
      const row = (await db.query<{ id: string; name: string }>(
        'UPDATE organizations SET name = $1 WHERE id = $2 RETURNING id, name', [trimmed, orgId])).rows[0];
      if (!row) throw new AccountError(404, 'not_found');
      return row;
    },
  };
}
