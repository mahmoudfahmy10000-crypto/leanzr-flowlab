/**
 * The money path: who the customer is, what a Stripe event is allowed to change, and what happens
 * when Stripe is not configured at all. Nothing here touches the network.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { buildApp } from './app.ts';
import { createDb, migrate } from './db/index.ts';
import { SUBSCRIPTION_STATUSES, planForSubscription, trialEndsAt, trialExpired, type BillingGateway } from './billing.ts';

const cookieOf = (response: { headers: Record<string, unknown> }) => {
  const raw = response.headers['set-cookie'];
  return (Array.isArray(raw) ? raw[0] : String(raw ?? '')).split(';')[0];
};

const fakeGateway = (): BillingGateway & { calls: string[]; successUrl: string } => {
  const calls: string[] = [];
  const gateway: BillingGateway & { calls: string[]; successUrl: string } = {
    calls,
    successUrl: '',
    async createCustomer() { calls.push('customer'); return 'cus_test123'; },
    async createCheckout(input) { calls.push(`checkout:${input.plan}`); gateway.successUrl = input.successUrl; return 'https://checkout.stripe.test/session'; },
    async createPortal() { calls.push('portal'); return 'https://billing.stripe.test/portal'; },
  };
  return gateway;
};

const sign = (payload: string, secret: string, timestamp = Math.floor(Date.now() / 1000)) =>
  `t=${timestamp},v1=${createHmac('sha256', secret).update(`${timestamp}.${payload}`).digest('hex')}`;

const billingApp = async (options: { secret?: string; gateway?: BillingGateway } = {}) => {
  const db = await createDb('pglite:memory://');
  await migrate(db);
  const app = await buildApp({
    db, jwtSecret: 'billing-secret', cookieSecure: false,
    stripeWebhookSecret: options.secret, billingGateway: options.gateway,
    stripePrices: { starter: 'price_starter', pro: 'price_pro' },
  });
  return { app, db };
};

const signUp = async (app: Awaited<ReturnType<typeof billingApp>>['app'], email: string) => {
  const response = await app.inject({
    method: 'POST', url: '/api/auth/register',
    payload: { orgName: 'مصنع الفاتورة', name: 'منى', email, password: 'strong-pass-1' },
  });
  assert.equal(response.statusCode, 201, response.body);
  return cookieOf(response);
};

test('every status Stripe can send is accepted by the database', async () => {
  const db = await createDb('pglite:memory://');
  await migrate(db);
  try {
    for (const status of SUBSCRIPTION_STATUSES) {
      await db.query('INSERT INTO organizations (id, name, subscription_status) VALUES ($1, $2, $3)', [`org_${status}`, 'x', status]);
    }
    const rows = await db.query<{ count: string }>('SELECT count(*)::text AS count FROM organizations');
    assert.equal(Number(rows.rows[0].count), SUBSCRIPTION_STATUSES.length);
  } finally {
    await db.close();
  }
});

test('a status maps onto limits that make sense for a factory', () => {
  assert.deepEqual(planForSubscription('active', 'pro'), { plan: 'pro', status: 'active' });
  assert.deepEqual(planForSubscription('past_due', 'pro'), { plan: 'past_due', status: 'past_due' });
  assert.deepEqual(planForSubscription('unpaid', 'pro'), { plan: 'past_due', status: 'unpaid' });
  assert.deepEqual(planForSubscription('incomplete', 'starter'), { plan: 'past_due', status: 'incomplete' });
  assert.deepEqual(planForSubscription('canceled', 'starter'), { plan: 'canceled', status: 'canceled' });
  assert.deepEqual(planForSubscription('incomplete_expired', 'starter'), { plan: 'canceled', status: 'incomplete_expired' });
});

test('a trial ends after its window and only then', () => {
  const created = '2026-01-01T00:00:00.000Z';
  assert.equal(trialEndsAt(created, 14), '2026-01-15T00:00:00.000Z');
  assert.equal(trialExpired({ plan: 'trial', status: 'trialing', createdAt: created, now: new Date('2026-01-10T00:00:00.000Z'), days: 14 }), false);
  assert.equal(trialExpired({ plan: 'trial', status: 'trialing', createdAt: created, now: new Date('2026-01-20T00:00:00.000Z'), days: 14 }), true);
  // a paying factory is never on a trial clock
  assert.equal(trialExpired({ plan: 'pro', status: 'active', createdAt: created, now: new Date('2027-01-20T00:00:00.000Z'), days: 14 }), false);
});

test('a paid plan is not an expired trial, whatever its subscription status says', () => {
  const created = '2026-01-01T00:00:00.000Z';
  const longAfter = new Date('2026-03-01T00:00:00.000Z');
  // A Pro factory whose subscription row still carries the trialing status: the status is Stripe's,
  // the end of it comes as a webhook, and our signup clock has no say over it.
  assert.equal(trialExpired({ plan: 'pro', status: 'trialing', createdAt: created, now: longAfter, days: 14 }), false);
  assert.equal(trialExpired({ plan: 'starter', status: 'trialing', createdAt: created, now: longAfter, days: 14 }), false);
  // The trial plan itself still runs out exactly as before.
  assert.equal(trialExpired({ plan: 'trial', status: 'trialing', createdAt: created, now: longAfter, days: 14 }), true);
  // An unknown plan is not a licence to keep writing: it falls back to the trial clock.
  assert.equal(trialExpired({ plan: 'free', status: 'trialing', createdAt: created, now: longAfter, days: 14 }), true);
});

test('a webhook with no secret configured is refused instead of trusted', async () => {
  const { app } = await billingApp();
  try {
    const response = await app.inject({
      method: 'POST', url: '/api/billing/webhook',
      headers: { 'content-type': 'application/json' },
      payload: JSON.stringify({ type: 'checkout.session.completed', data: { object: { customer: 'cus_x' } } }),
    });
    assert.equal(response.statusCode, 503, response.body);
    assert.equal(JSON.parse(response.body).error, 'webhook_not_configured');
  } finally {
    await app.close();
  }
});

test('a webhook with a bad signature changes nothing', async () => {
  const { app } = await billingApp({ secret: 'whsec_test' });
  try {
    const payload = JSON.stringify({ type: 'customer.subscription.updated', data: { object: { customer: 'cus_x', status: 'active' } } });
    const forged = await app.inject({
      method: 'POST', url: '/api/billing/webhook',
      headers: { 'content-type': 'application/json', 'stripe-signature': sign(payload, 'whsec_wrong') },
      payload,
    });
    assert.equal(forged.statusCode, 400, forged.body);
    assert.equal(JSON.parse(forged.body).error, 'signature_invalid');

    // a correctly signed body from an hour ago is a replay
    const stale = await app.inject({
      method: 'POST', url: '/api/billing/webhook',
      headers: { 'content-type': 'application/json', 'stripe-signature': sign(payload, 'whsec_test', Math.floor(Date.now() / 1000) - 3600) },
      payload,
    });
    assert.equal(stale.statusCode, 400, stale.body);
    assert.equal(JSON.parse(stale.body).error, 'signature_stale');
  } finally {
    await app.close();
  }
});

test('checkout without Stripe configured fails loudly, and with it moves the factory onto the plan', async () => {
  const unconfigured = await billingApp();
  try {
    const cookie = await signUp(unconfigured.app, 'owner@billing.test');
    const refused = await unconfigured.app.inject({ method: 'POST', url: '/api/billing/checkout', headers: { cookie }, payload: { plan: 'pro' } });
    assert.equal(refused.statusCode, 503, refused.body);
    assert.equal(JSON.parse(refused.body).error, 'stripe_not_configured');
  } finally {
    await unconfigured.app.close();
  }

  const gateway = fakeGateway();
  const { app } = await billingApp({ secret: 'whsec_test', gateway });
  try {
    const cookie = await signUp(app, 'owner@billing.test');
    const checkout = await app.inject({ method: 'POST', url: '/api/billing/checkout', headers: { cookie, origin: 'https://app.leanzr.test', host: 'app.leanzr.test' }, payload: { plan: 'pro' } });
    assert.equal(checkout.statusCode, 200, checkout.body);
    assert.equal(JSON.parse(checkout.body).url, 'https://checkout.stripe.test/session');
    assert.deepEqual(gateway.calls, ['customer', 'checkout:pro']);
    // the app routes on the hash, so the return address has to carry it
    assert.equal(gateway.successUrl, 'https://app.leanzr.test/#/billing?checkout=done');

    // the customer id was written down, so the webhook can find the factory and the portal can open
    const before = JSON.parse((await app.inject({ method: 'GET', url: '/api/billing', headers: { cookie } })).body);
    assert.equal(before.portalAvailable, true);
    assert.equal(before.plan, 'trial');

    const event = JSON.stringify({
      type: 'customer.subscription.updated',
      data: { object: { customer: 'cus_test123', status: 'active', items: { data: [{ price: { id: 'price_pro' } }] } } },
    });
    const delivered = await app.inject({
      method: 'POST', url: '/api/billing/webhook',
      headers: { 'content-type': 'application/json', 'stripe-signature': sign(event, 'whsec_test') },
      payload: event,
    });
    assert.equal(delivered.statusCode, 200, delivered.body);
    assert.equal(JSON.parse(delivered.body).matched, true);

    const after = JSON.parse((await app.inject({ method: 'GET', url: '/api/billing', headers: { cookie } })).body);
    assert.equal(after.plan, 'pro');
    assert.equal(after.subscriptionStatus, 'active');
  } finally {
    await app.close();
  }
});

test('a Pro factory whose status still says trialing keeps writing after the signup window', async () => {
  const { app, db } = await billingApp();
  try {
    const cookie = await signUp(app, 'owner@pro-trial.test');
    // What the temporary Pro flag left on his org: plan pro, status trialing, signed up 30 days ago.
    await db.query("UPDATE organizations SET plan = 'pro', subscription_status = 'trialing', created_at = now() - interval '30 days'");

    const write = await app.inject({ method: 'POST', url: '/api/projects', headers: { cookie }, payload: { name: 'خط مدفوع' } });
    assert.equal(write.statusCode, 201, write.body);

    const billing = await app.inject({ method: 'GET', url: '/api/billing', headers: { cookie } });
    assert.equal(billing.statusCode, 200, billing.body);
    const state = JSON.parse(billing.body);
    assert.equal(state.trialExpired, false, 'the billing screen must not call a Pro factory expired');
    assert.equal(state.trialEnds, null, 'and must not show it a trial end date');
    assert.equal(state.trialDaysLeft, 0, 'nor a countdown');
  } finally {
    await app.close();
  }
});

test('a finished trial stops writes and keeps every read', async () => {
  const { app, db } = await billingApp();
  try {
    const cookie = await signUp(app, 'owner@trial.test');
    await db.query("UPDATE organizations SET created_at = now() - interval '30 days'");

    const write = await app.inject({ method: 'POST', url: '/api/projects', headers: { cookie }, payload: { name: 'خط' } });
    assert.equal(write.statusCode, 402, write.body);
    assert.equal(JSON.parse(write.body).error, 'trial_expired');

    const read = await app.inject({ method: 'GET', url: '/api/projects', headers: { cookie } });
    assert.equal(read.statusCode, 200, read.body);

    const billing = await app.inject({ method: 'GET', url: '/api/billing', headers: { cookie } });
    assert.equal(billing.statusCode, 200, billing.body);
    assert.equal(JSON.parse(billing.body).trialExpired, true);
  } finally {
    await app.close();
  }
});
