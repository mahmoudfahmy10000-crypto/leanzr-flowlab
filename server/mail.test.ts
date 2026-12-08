/**
 * Password reset and email verification. The point of these tests is the honesty of the answer:
 * when mail cannot be sent the route says so, and a link works exactly once.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildApp } from './app.ts';
import { createDb, migrate } from './db/index.ts';
import { memoryMailer, smtpMailer, type Mailer } from './mail.ts';

const cookieOf = (response: { headers: Record<string, unknown> }) => {
  const raw = response.headers['set-cookie'];
  return (Array.isArray(raw) ? raw[0] : String(raw ?? '')).split(';')[0];
};

const mailApp = async (options: { mailer?: Mailer } = {}) => {
  const db = await createDb('pglite:memory://');
  await migrate(db);
  const app = await buildApp({
    db, jwtSecret: 'mail-secret', cookieSecure: false, appUrl: 'https://app.leanzr.test',
    mailer: options.mailer ?? smtpMailer({}),
  });
  return { app, db };
};

const signUp = async (app: Awaited<ReturnType<typeof mailApp>>['app'], email: string) => {
  const response = await app.inject({
    method: 'POST', url: '/api/auth/register',
    payload: { orgName: 'مصنع البريد', name: 'منى', email, password: 'first-pass-1' },
  });
  assert.equal(response.statusCode, 201, response.body);
  return cookieOf(response);
};

const tokenFrom = (text: string) => {
  const match = text.match(/token=([A-Za-z0-9_-]+)/);
  assert.ok(match, 'the mail carries a token');
  return match[1];
};

test('with no mail configured the reset says so instead of pretending', async () => {
  const { app, db } = await mailApp();
  try {
    const response = await app.inject({ method: 'POST', url: '/api/auth/forgot-password', payload: { email: 'nobody@test.local' } });
    assert.equal(response.statusCode, 503, response.body);
    assert.equal(JSON.parse(response.body).error, 'mail_not_configured');
    const tokens = await db.query('SELECT id FROM email_tokens');
    assert.equal(tokens.rows.length, 0, 'no token is minted for a link that cannot be sent');
  } finally {
    await app.close();
  }
});

test('a reset link works once, and the new password signs in', async () => {
  const mailer = memoryMailer();
  const { app } = await mailApp({ mailer });
  try {
    await signUp(app, 'owner@reset.test');
    const asked = await app.inject({ method: 'POST', url: '/api/auth/forgot-password', payload: { email: 'owner@reset.test' } });
    assert.equal(asked.statusCode, 202, asked.body);
    assert.equal(mailer.sent.length, 1);
    assert.equal(mailer.sent[0].to, 'owner@reset.test');
    const token = tokenFrom(mailer.sent[0].text);

    const short = await app.inject({ method: 'POST', url: '/api/auth/reset-password', payload: { token, password: 'short' } });
    assert.equal(short.statusCode, 400, short.body);

    const done = await app.inject({ method: 'POST', url: '/api/auth/reset-password', payload: { token, password: 'second-pass-2' } });
    assert.equal(done.statusCode, 200, done.body);

    const oldPassword = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { email: 'owner@reset.test', password: 'first-pass-1' } });
    assert.equal(oldPassword.statusCode, 401, oldPassword.body);
    const newPassword = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { email: 'owner@reset.test', password: 'second-pass-2' } });
    assert.equal(newPassword.statusCode, 200, newPassword.body);

    const again = await app.inject({ method: 'POST', url: '/api/auth/reset-password', payload: { token, password: 'third-pass-3' } });
    assert.equal(again.statusCode, 400, again.body);
    assert.equal(JSON.parse(again.body).error, 'token_invalid');
  } finally {
    await app.close();
  }
});

test('an unknown address gets the same answer and no mail', async () => {
  const mailer = memoryMailer();
  const { app } = await mailApp({ mailer });
  try {
    const response = await app.inject({ method: 'POST', url: '/api/auth/forgot-password', payload: { email: 'ghost@test.local' } });
    assert.equal(response.statusCode, 202, response.body);
    assert.equal(mailer.sent.length, 0, 'nobody is mailed, and the caller cannot tell');
  } finally {
    await app.close();
  }
});

test('an expired link is refused', async () => {
  const mailer = memoryMailer();
  const { app, db } = await mailApp({ mailer });
  try {
    await signUp(app, 'owner@expired.test');
    await app.inject({ method: 'POST', url: '/api/auth/forgot-password', payload: { email: 'owner@expired.test' } });
    const token = tokenFrom(mailer.sent[0].text);
    await db.query("UPDATE email_tokens SET expires_at = now() - interval '1 minute'");
    const response = await app.inject({ method: 'POST', url: '/api/auth/reset-password', payload: { token, password: 'second-pass-2' } });
    assert.equal(response.statusCode, 400, response.body);
  } finally {
    await app.close();
  }
});

test('verifying an address is recorded, and asking twice says it is already done', async () => {
  const mailer = memoryMailer();
  const { app, db } = await mailApp({ mailer });
  try {
    const cookie = await signUp(app, 'owner@verify.test');
    const asked = await app.inject({ method: 'POST', url: '/api/auth/resend-verification', headers: { cookie } });
    assert.equal(asked.statusCode, 200, asked.body);
    const token = tokenFrom(mailer.sent[0].text);
    const confirmed = await app.inject({ method: 'POST', url: '/api/auth/verify-email', payload: { token } });
    assert.equal(confirmed.statusCode, 200, confirmed.body);
    const row = await db.query<{ email_verified_at: string | null }>('SELECT email_verified_at FROM users WHERE email = $1', ['owner@verify.test']);
    assert.ok(row.rows[0].email_verified_at, 'the timestamp is written');
    const twice = await app.inject({ method: 'POST', url: '/api/auth/resend-verification', headers: { cookie } });
    assert.equal(JSON.parse(twice.body).alreadyVerified, true);
  } finally {
    await app.close();
  }
});
