/**
 * Everything about accounts: who a person is, which factory they belong to, what they may do,
 * and what it takes to invite one more. The routes above this only turn HTTP into these calls
 * and these results back into HTTP, so the rules live in one place instead of inside handlers.
 */
import { randomBytes } from 'node:crypto';
import { newId, type Db } from './db/index.ts';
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
}

const isUniqueViolation = (problem: unknown) =>
  typeof problem === 'object' && problem !== null && (problem as { code?: string }).code === '23505';

export function accounts(db: Db) {
  const userByEmail = async (email: string) =>
    (await db.query<UserRow>('SELECT id, org_id, name, email, password_hash, role, locale, must_change_password, token_version FROM users WHERE lower(email) = $1', [email])).rows[0];

  const orgById = async (orgId: string) =>
    (await db.query<OrgRow>('SELECT id, name, plan, subscription_status, created_at FROM organizations WHERE id = $1', [orgId])).rows[0];

  return {
    /** A new factory and its first owner in one step. */
    async register(input: { orgName: string; name: string; email: string; password: string; locale?: string }) {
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
      try {
        // Both rows or neither: a factory that exists with no owner can never be signed into
        // and blocks its own name.
        await db.transaction(async (q) => {
          await q('INSERT INTO organizations (id, name, plan, subscription_status) VALUES ($1, $2, $3, $4)', [orgId, orgName, 'trial', 'trialing']);
          await q(
            'INSERT INTO users (id, org_id, name, email, password_hash, role, locale, must_change_password) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)',
            [userId, orgId, name, email, await hashPassword(input.password), 'owner', locale, false],
          );
        });
      } catch (problem) {
        if (isUniqueViolation(problem)) throw new AccountError(409, 'email_taken');
        throw problem;
      }
      const session: Session = { userId, orgId, role: 'owner', email, mustChangePassword: false, tokenVersion: 0 };
      return {
        session,
        user: { id: userId, name, email, role: 'owner' as Role, locale },
        org: { id: orgId, name: orgName, plan: 'trial' },
      };
    },

    /** Who this is, if the password is right. */
    async signIn(email: string, password: string) {
      const row = await userByEmail(email.trim().toLowerCase());
      if (!row || !(await verifyPassword(password, row.password_hash))) throw new AccountError(401, 'credentials_invalid');
      const session: Session = {
        userId: row.id, orgId: row.org_id, role: row.role, email: row.email,
        mustChangePassword: row.must_change_password, tokenVersion: row.token_version ?? 0,
      };
      return {
        session,
        user: { id: row.id, name: row.name, role: row.role, locale: row.locale },
        mustChangePassword: row.must_change_password,
      };
    },

    /** The signed-in person and their factory, or a refusal if the account is gone. */
    async profile(session: Session) {
      const row = (await db.query<UserRow>(
        'SELECT id, org_id, name, email, password_hash, role, locale, must_change_password FROM users WHERE id = $1 AND org_id = $2',
        [session.userId, session.orgId])).rows[0];
      if (!row) throw new AccountError(401, 'not_authenticated');
      const org = await orgById(session.orgId);
      return {
        user: { id: row.id, name: row.name, email: row.email, role: row.role, locale: row.locale, mustChangePassword: row.must_change_password },
        org: org ? { id: org.id, name: org.name, plan: org.plan, subscriptionStatus: org.subscription_status, createdAt: org.created_at } : null,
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
        'UPDATE users SET password_hash = $1, must_change_password = false, token_version = token_version + 1 WHERE id = $2 AND org_id = $3 RETURNING token_version',
        [await hashPassword(newPassword), session.userId, session.orgId])).rows[0];
      return { session: { ...session, mustChangePassword: false, tokenVersion: bumped?.token_version ?? (session.tokenVersion ?? 0) + 1 } };
    },

    /** One more member, on a temporary password they must replace on first sign-in. */
    async invite(session: Session, input: { name: string; email: string; role: Role | null }) {
      const email = input.email.trim().toLowerCase();
      const name = input.name.trim();
      if (!validEmail(email) || !input.role || !name) throw new AccountError(400, 'invalid_invite');

      const org = await orgById(session.orgId);
      const members = (await db.query<{ count: string }>('SELECT count(*)::text AS count FROM users WHERE org_id = $1', [session.orgId])).rows[0];
      const plan = org?.plan ?? 'trial';
      if (Number(members.count) >= planLimits(plan).members) throw new AccountError(402, 'plan_member_limit');
      if (await userByEmail(email)) throw new AccountError(409, 'email_taken');

      const temporaryPassword = randomBytes(9).toString('base64url');
      const userId = newId('usr');
      try {
        await db.query(
          'INSERT INTO users (id, org_id, name, email, password_hash, role, locale, must_change_password) VALUES ($1,$2,$3,$4,$5,$6,$7,true)',
          [userId, session.orgId, name, email, await hashPassword(temporaryPassword), input.role, 'ar'],
        );
      } catch (problem) {
        if (isUniqueViolation(problem)) throw new AccountError(409, 'email_taken');
        throw problem;
      }
      return { user: { id: userId, name, email, role: input.role }, temporaryPassword, mustChangePassword: true };
    },

    async members(orgId: string) {
      return (await db.query('SELECT id, name, email, role, locale, must_change_password, created_at FROM users WHERE org_id = $1 ORDER BY created_at', [orgId])).rows;
    },
  };
}
