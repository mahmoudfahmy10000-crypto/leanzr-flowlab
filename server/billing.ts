/**
 * Stripe is the only payment rail. This module owns the parts that touch money: who the customer
 * is, what a subscription status means for a factory's limits, and when a trial has run out.
 *
 * The gateway is an interface so the tests can drive the whole checkout and webhook path without
 * a network or a live Stripe account, and so a different rail could be swapped in later without
 * touching a route.
 */
import Stripe from 'stripe';

export type PlanId = 'starter' | 'pro';
export type SubscriptionStatus =
  | 'trialing' | 'active' | 'past_due' | 'canceled'
  | 'unpaid' | 'incomplete' | 'incomplete_expired' | 'paused';

/** Every status Stripe can send. The database constraint accepts exactly this set, so a real
 *  Stripe event can never be rejected by our own schema. */
export const SUBSCRIPTION_STATUSES: SubscriptionStatus[] = [
  'trialing', 'active', 'past_due', 'canceled', 'unpaid', 'incomplete', 'incomplete_expired', 'paused',
];

export const TRIAL_DAYS = 14;

export interface BillingGateway {
  createCustomer(input: { orgId: string; orgName: string; email: string }): Promise<string>;
  createCheckout(input: { customerId: string; plan: PlanId; successUrl: string; cancelUrl: string; orgId: string }): Promise<string>;
  createPortal(input: { customerId: string; returnUrl: string }): Promise<string>;
}

export class BillingError extends Error {
  constructor(public status: number, public code: string) { super(code); }
}

/** The real gateway. Only built when a secret key is configured; nothing pretends to work without one. */
export function stripeGateway(config: { secretKey: string; prices: Partial<Record<PlanId, string>> }): BillingGateway {
  const stripe = new Stripe(config.secretKey);
  const priceFor = (plan: PlanId) => {
    const price = config.prices[plan];
    if (!price) throw new BillingError(503, 'price_not_configured');
    return price;
  };
  return {
    async createCustomer({ orgId, orgName, email }) {
      const customer = await stripe.customers.create({ name: orgName, email, metadata: { org_id: orgId } });
      return customer.id;
    },
    async createCheckout({ customerId, plan, successUrl, cancelUrl, orgId }) {
      const session = await stripe.checkout.sessions.create({
        mode: 'subscription',
        customer: customerId,
        line_items: [{ price: priceFor(plan), quantity: 1 }],
        success_url: successUrl,
        cancel_url: cancelUrl,
        client_reference_id: orgId,
        subscription_data: { metadata: { org_id: orgId, plan } },
        metadata: { org_id: orgId, plan },
      });
      if (!session.url) throw new BillingError(502, 'checkout_url_missing');
      return session.url;
    },
    async createPortal({ customerId, returnUrl }) {
      const session = await stripe.billingPortal.sessions.create({ customer: customerId, return_url: returnUrl });
      return session.url;
    },
  };
}

/**
 * What a subscription status means for a factory. Stripe's vocabulary is bigger than the plan
 * column's, so every status maps onto a plan whose limits make sense: a factory that has not paid
 * keeps reading and stops growing, and a cancelled one keeps its data.
 */
export function planForSubscription(status: SubscriptionStatus, paidPlan: PlanId): { plan: string; status: SubscriptionStatus } {
  switch (status) {
    case 'active':
    case 'trialing':
      return { plan: paidPlan, status };
    case 'past_due':
    case 'unpaid':
    case 'incomplete':
    case 'paused':
      return { plan: 'past_due', status };
    case 'canceled':
    case 'incomplete_expired':
      return { plan: 'canceled', status };
    default:
      return { plan: 'past_due', status };
  }
}

/** The plan a Stripe price belongs to, by configured price id first and metadata as a fallback. */
export function planForPrice(input: { priceId?: string | null; metadataPlan?: string | null; prices: Partial<Record<PlanId, string>> }): PlanId | null {
  const { priceId, metadataPlan, prices } = input;
  if (priceId && prices.pro && priceId === prices.pro) return 'pro';
  if (priceId && prices.starter && priceId === prices.starter) return 'starter';
  if (metadataPlan === 'pro' || metadataPlan === 'starter') return metadataPlan;
  return null;
}

export const trialEndsAt = (createdAt: string, days = TRIAL_DAYS) =>
  new Date(new Date(createdAt).getTime() + days * 86_400_000).toISOString();

/** Plans a factory pays for. Their access is not on the signup clock. */
const PAID_PLANS = new Set(['starter', 'pro']);

/** Is this factory on our signup trial at all? A paid plan is not, whatever its status says. */
export const onTrialClock = (plan: string) => !PAID_PLANS.has(plan);

/**
 * A trial that has run out stops writes. It never hides or deletes anything.
 *
 * Only the trial plan expires this way. A paid plan whose subscription row still says `trialing` is
 * not on our signup trial: that status belongs to a Stripe-managed subscription trial, and its end
 * arrives as a webhook status change. Judging it against created_at + TRIAL_DAYS stopped every
 * write on a Pro factory 14 days after signup, which is a plan he pays for.
 */
export function trialExpired(input: { plan: string; status: string; createdAt: string; now?: Date; days?: number }): boolean {
  if (input.status !== 'trialing') return false;
  if (!onTrialClock(input.plan)) return false;
  const ends = new Date(trialEndsAt(input.createdAt, input.days));
  return (input.now ?? new Date()).getTime() > ends.getTime();
}
