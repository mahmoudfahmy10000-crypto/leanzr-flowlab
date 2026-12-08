/** Passwords, session cookies and role checks. One implementation, used by every route. */
import bcrypt from 'bcryptjs';
import { SignJWT, jwtVerify } from 'jose';
import type { FastifyReply, FastifyRequest } from 'fastify';

export type Role = 'owner' | 'engineer' | 'viewer';
export interface Session {
  userId: string; orgId: string; role: Role; email: string; mustChangePassword: boolean;
  /** Bumped whenever every existing session for this account must stop working. */
  tokenVersion?: number;
}

export const COOKIE = 'leanzr_session';
const secret = (value?: string) => new TextEncoder().encode(value || process.env.JWT_SECRET || 'dev-only-change-me');

export const hashPassword = (plain: string) => bcrypt.hash(plain, 10);
export const verifyPassword = (plain: string, hash: string) => bcrypt.compare(plain, hash);

export async function issueToken(session: Session, jwtSecret?: string) {
  return new SignJWT({ ...session, tv: session.tokenVersion ?? 0 })
    .setProtectedHeader({ alg: 'HS256' })
    .setIssuedAt()
    .setExpirationTime('12h')
    .sign(secret(jwtSecret));
}

export async function readToken(token: string, jwtSecret?: string): Promise<Session | null> {
  try {
    const { payload } = await jwtVerify(token, secret(jwtSecret));
    if (!payload.userId || !payload.orgId || !payload.role) return null;
    return {
      userId: String(payload.userId), orgId: String(payload.orgId), role: payload.role as Role,
      email: String(payload.email ?? ''), mustChangePassword: Boolean(payload.mustChangePassword),
      tokenVersion: Number(payload.tv ?? 0),
    };
  } catch { return null; }
}

export function setSessionCookie(reply: FastifyReply, token: string, secure: boolean) {
  reply.setCookie(COOKIE, token, { httpOnly: true, sameSite: 'lax', secure, path: '/', maxAge: 60 * 60 * 12 });
}

export function clearSessionCookie(reply: FastifyReply) {
  reply.clearCookie(COOKIE, { path: '/' });
}

/** The caller, or null. Never throws: routes decide what an anonymous visitor may do. */
export async function sessionOf(request: FastifyRequest, jwtSecret?: string): Promise<Session | null> {
  const token = (request as FastifyRequest & { cookies?: Record<string, string> }).cookies?.[COOKIE];
  return token ? readToken(token, jwtSecret) : null;
}

export function canWrite(role: Role) { return role === 'owner' || role === 'engineer'; }
export function canAdminister(role: Role) { return role === 'owner'; }

export const PLAN_LIMITS: Record<string, { lines: number; members: number }> = {
  trial: { lines: 3, members: 3 },
  starter: { lines: 3, members: 5 },
  pro: { lines: Number.POSITIVE_INFINITY, members: Number.POSITIVE_INFINITY },
  past_due: { lines: 3, members: 3 },
  canceled: { lines: 0, members: 0 },
};

export const planLimits = (plan: string) => PLAN_LIMITS[plan] ?? PLAN_LIMITS.trial;
