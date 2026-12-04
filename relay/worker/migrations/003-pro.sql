-- Stratos Pro: how long Pro is unlocked (ms, 0 = free) and the Stripe customer.
-- A fresh database gets both from schema.sql.
--
--   npx wrangler d1 execute stratos-accounts --remote \
--     --config relay/worker/wrangler.toml --file relay/worker/migrations/003-pro.sql

ALTER TABLE users ADD COLUMN pro_until INTEGER NOT NULL DEFAULT 0;
ALTER TABLE users ADD COLUMN stripe_customer TEXT;
CREATE INDEX IF NOT EXISTS users_stripe_customer ON users(stripe_customer);
