-- Idempotency log for Stripe webhook events so replayed deliveries are never applied twice.
CREATE TABLE IF NOT EXISTS stripe_events (
  id text PRIMARY KEY,
  event_type text NOT NULL,
  received_at timestamptz NOT NULL DEFAULT now()
);
