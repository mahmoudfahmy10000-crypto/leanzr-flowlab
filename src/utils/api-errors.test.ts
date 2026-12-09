/**
 * What a person reads when a call fails. No screen may print a bare server code: every code the
 * server can send has a sentence, in both languages, and the plan limit names its number.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { apiErrorMessage } from '../api-errors.ts';
import { ApiRequestError } from '../api-error.ts';
import { ar } from '../i18n/messages.ts';

/** The English contract of t(): the key itself, with {placeholders} filled. */
const t = (key: string, params?: Record<string, string | number>) => (params
  ? key.replace(/\{(\w+)\}/g, (match, name) => (params[name] !== undefined ? String(params[name]) : match))
  : key);

const fail = (status: number, code: string, body: unknown = null) => new ApiRequestError(status, code, code, body);

test('the line limit names the plan limit instead of the code', () => {
  const message = apiErrorMessage(fail(402, 'plan_line_limit', { plan: 'trial', limit: 3 }), t);
  assert.match(message, /3 active lines/);
  assert.match(message, /upgrade/i);
  assert.ok(!message.includes('plan_line_limit'), `raw code leaked: ${message}`);
});

test('the line limit still reads as a sentence when the body carries no number', () => {
  const message = apiErrorMessage(fail(402, 'plan_line_limit'), t);
  assert.match(message, /3 active lines/);
  assert.ok(!message.includes('plan_line_limit'));
});

test('every code the screens can surface becomes a sentence, never the code', () => {
  const cases: Array<[number, string]> = [
    [402, 'trial_expired'],
    [402, 'subscription_canceled'],
    [409, 'revision_conflict'],
    [409, 'revision_required'],
    [401, 'not_authenticated'],
    [401, 'session_revoked'],
    [403, 'read_only_role'],
    [403, 'owner_only'],
    [403, 'not_super_admin'],
    [404, 'not_found'],
    [429, 'too_many_attempts'],
    [500, 'server_error'],
    [0, 'network_unreachable'],
  ];
  for (const [status, code] of cases) {
    const message = apiErrorMessage(fail(status, code), t);
    assert.ok(message.length > 10, `${code} produced no sentence`);
    assert.ok(!message.includes(code), `${code} leaked its raw code: ${message}`);
    assert.ok(!/\b[A-Za-z]+_[A-Za-z_]+\b/.test(message), `${code} produced a snake_case code: ${message}`);
  }
});

test('a status with no mapped code still explains itself', () => {
  assert.match(apiErrorMessage(fail(429, 'rate_limited'), t), /too many requests/i);
  assert.match(apiErrorMessage(fail(500, 'unexpected_thing'), t), /server failed/i);
  assert.match(apiErrorMessage(fail(0, 'boom'), t), /could not be reached/i);
});

test('a failure with no code at all reads as a lost connection', () => {
  assert.match(apiErrorMessage(new TypeError('Failed to fetch'), t), /could not be reached/i);
});

test('plain facts kept by the caller work as well as the thrown error', () => {
  assert.match(apiErrorMessage({ code: 'network_unreachable' }, t), /could not be reached/i);
  assert.match(apiErrorMessage({ code: 'not_authenticated', status: 401 }, t), /session ended/i);
  assert.match(apiErrorMessage({ code: 'plan_line_limit', body: { plan: 'trial', limit: 3 } }, t), /3 active lines/);
});

test('a caller can add its own wording without losing the shared map', () => {
  const overrides = { invalid_credentials: 'Wrong email or password.' };
  assert.equal(apiErrorMessage(fail(401, 'invalid_credentials'), t, overrides), 'Wrong email or password.');
  assert.match(apiErrorMessage(fail(402, 'plan_line_limit'), t, overrides), /3 active lines/);
});

test('every sentence the API errors use has an Arabic version', () => {
  const codes = ['plan_line_limit', 'trial_expired', 'subscription_canceled', 'revision_conflict',
    'revision_required', 'not_authenticated', 'session_revoked', 'password_change_required',
    'read_only_role', 'owner_only', 'not_super_admin', 'not_your_project', 'not_shared', 'not_found',
    'user_not_found', 'already_in_factory', 'email_invalid', 'invalid_email', 'name_required',
    'password_too_short', 'token_invalid', 'too_many_attempts', 'stripe_not_configured',
    'mail_not_configured', 'invalid_share', 'invalid_role', 'server_error', 'body_missing', 'bad_json',
    'cross_origin_write_blocked', 'no_project'];
  const english = new Set(codes.map((code) => apiErrorMessage(fail(400, code), t)));
  english.add(apiErrorMessage(new TypeError('x'), t));
  english.add(apiErrorMessage(fail(429, 'rate_limited'), t));
  english.add(apiErrorMessage(fail(402, 'something_else'), t));
  english.add(apiErrorMessage(fail(403, 'something_else'), t));
  english.add(apiErrorMessage(fail(404, 'something_else'), t));
  english.add(apiErrorMessage(fail(409, 'something_else'), t));
  for (const sentence of english) {
    if (sentence.includes('(')) continue; // the unmapped-code fallback is built around the code
    if (sentence.includes('active lines')) continue; // the one sentence with a number in it, checked below
    assert.ok(ar[sentence], `no Arabic for: ${sentence}`);
  }
});

test('the Arabic line-limit sentence keeps the number', () => {
  const key = 'This plan allows {limit} active lines. Archive a line or upgrade the plan to start another one.';
  assert.ok(ar[key], 'missing Arabic line-limit sentence');
  assert.ok(ar[key].includes('{limit}'), 'Arabic sentence lost the {limit} placeholder');
});
