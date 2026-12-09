/**
 * One place that turns a failed API call into a sentence a person can act on.
 * The server's codes are for the client; the screen has to say what happened and what to do.
 */
import { ApiRequestError } from './api-error.ts';
import { localeNumber, type Translate } from './i18n/index.tsx';

/** The plan limit rides in the body of the 402, so the sentence can name it. */
function planLimit(body: unknown): { plan: string | null; limit: number | null } {
  const record = (body ?? {}) as { plan?: unknown; limit?: unknown };
  return {
    plan: typeof record.plan === 'string' ? record.plan : null,
    limit: typeof record.limit === 'number' && Number.isFinite(record.limit) ? record.limit : null,
  };
}

interface ProblemFacts { status: number; code: string; body: unknown }

/** A failure is either the error the client threw or the plain facts the caller kept. */
function factsOf(problem: unknown): ProblemFacts | null {
  if (problem instanceof ApiRequestError) return { status: problem.status, code: problem.code, body: problem.body };
  const record = problem as { status?: unknown; code?: unknown; body?: unknown } | null;
  if (record && typeof record.code === 'string') {
    return { status: typeof record.status === 'number' ? record.status : 0, code: record.code, body: record.body };
  }
  return null;
}

export function apiErrorMessage(problem: unknown, t: Translate, overrides?: Record<string, string>): string {
  const facts = factsOf(problem);
  if (!facts) {
    return t('The server could not be reached. Your work stays on this screen; do not close the tab.');
  }
  const { limit } = planLimit(facts.body);
  const byCode: Record<string, string> = {
    plan_line_limit: t('This plan allows {limit} active lines. Archive a line or upgrade the plan to start another one.', {
      limit: localeNumber(limit ?? 3),
    }),
    trial_expired: t('The trial has ended. Choose a plan to keep working on this factory.'),
    subscription_canceled: t('The subscription is not active. Restore it to edit lines again.'),
    revision_conflict: t('Someone else saved this line before you. Reload to see their version.'),
    revision_required: t('This copy is out of step with the server. Reload the page.'),
    not_authenticated: t('Your session ended. Sign in again to continue.'),
    session_revoked: t('Your session ended. Sign in again to continue.'),
    password_change_required: t('Change your password first, then carry on.'),
    read_only_role: t('Your role can read this line but not change it.'),
    owner_only: t('Only the factory owner can do this.'),
    not_super_admin: t('Only the administrator can do this.'),
    not_your_project: t('This line belongs to another factory.'),
    not_shared: t('This line is not shared with you any more.'),
    not_found: t('That item no longer exists. Go back to the list and try again.'),
    user_not_found: t('No account with that address yet.'),
    already_in_factory: t('That person already works in this factory.'),
    email_invalid: t('Enter a valid email address.'),
    invalid_email: t('Enter a valid email address.'),
    name_required: t('Enter the name.'),
    password_too_short: t('Password must be at least 8 characters.'),
    token_invalid: t('That link has expired or was already used. Ask for a new one.'),
    too_many_attempts: t('Too many attempts. Wait a few minutes and try again.'),
    stripe_not_configured: t('Payments are not set up on this installation yet. Ask the factory owner.'),
    mail_not_configured: t('This installation cannot send email yet, so the message was not delivered.'),
    invalid_share: t('That sharing permission is not one this line accepts.'),
    invalid_role: t('That role is not one this factory accepts.'),
    no_project: t('This line is not open. Go back to the list and open it again.'),
    server_error: t('The server failed while handling this. Nothing was saved; try again in a moment.'),
    body_missing: t('The request arrived incomplete. Try again.'),
    bad_json: t('The request arrived incomplete. Try again.'),
    cross_origin_write_blocked: t('This change was blocked because it came from another site. Reload and try again.'),
  };
  if (overrides?.[facts.code]) return overrides[facts.code];
  if (byCode[facts.code]) return byCode[facts.code];
  if (facts.status === 0 || facts.code === 'network_unreachable') {
    return t('The server could not be reached. Your work stays on this screen; do not close the tab.');
  }
  if (facts.status === 429) return t('Too many requests in a short time. Wait a minute and try again.');
  if (facts.status === 401) return t('Your session ended. Sign in again to continue.');
  if (facts.status === 402) return t('This needs an active plan. Check the subscription and try again.');
  if (facts.status === 403) return t('Your role does not allow this action.');
  if (facts.status === 404) return t('That item no longer exists. Go back to the list and try again.');
  if (facts.status === 409) return t('Someone else saved this before you. Reload to see their version.');
  if (facts.status >= 500) return t('The server failed while handling this. Nothing was saved; try again in a moment.');
  // An unmapped code still names itself, so a support call has something to quote.
  return `${t('Something went wrong. Nothing was saved.')} (${facts.code})`;
}
