/** How a plan and a Stripe status are said in the interface, in both languages. */
export const PLAN_WORDS: Record<string, string> = {
  trial: 'Trial', starter: 'Starter', pro: 'Pro', past_due: 'Payment late', canceled: 'Cancelled',
};

export const STATUS_WORDS: Record<string, string> = {
  trialing: 'On trial', active: 'Active', past_due: 'Payment late', unpaid: 'Unpaid',
  incomplete: 'Payment not finished', incomplete_expired: 'Payment expired', canceled: 'Cancelled', paused: 'Paused',
};
