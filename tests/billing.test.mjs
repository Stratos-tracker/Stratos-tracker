import test from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { formEncode, verifyStripeSignature, proUntilFor, priceFor, isStratosSubscription } from '../relay/worker/src/billing.js';

const secret = 'whsec_test_secret';
const sign = (body, t) => `t=${t},v1=${createHmac('sha256', secret).update(`${t}.${body}`).digest('hex')}`;

test('Stripe form encoding handles nested line items', () => {
  assert.equal(formEncode({ mode: 'subscription', line_items: { 0: { price: 'price_1', quantity: 1 } }, skip: null }),
    'mode=subscription&line_items%5B0%5D%5Bprice%5D=price_1&line_items%5B0%5D%5Bquantity%5D=1');
});

test('webhook signatures: valid, tampered, stale and missing', async () => {
  const body = '{"type":"customer.subscription.updated"}', now = 1_800_000_000_000, t = now / 1000;
  assert.equal(await verifyStripeSignature(body, sign(body, t), secret, now), true);
  assert.equal(await verifyStripeSignature(body + ' ', sign(body, t), secret, now), false, 'tampered body');
  assert.equal(await verifyStripeSignature(body, sign(body, t - 600), secret, now), false, 'older than five minutes');
  assert.equal(await verifyStripeSignature(body, sign(body, t), 'whsec_other', now), false, 'wrong secret');
  assert.equal(await verifyStripeSignature(body, '', secret, now), false);
});

test('Pro lasts until the period end only while the subscription is live', () => {
  assert.equal(proUntilFor({ status: 'active', current_period_end: 1_900_000_000 }), 1_900_000_000_000);
  assert.equal(proUntilFor({ status: 'past_due', items: { data: [{ current_period_end: 1_900_000_000 }] } }), 1_900_000_000_000);
  assert.equal(proUntilFor({ status: 'canceled', current_period_end: 1_900_000_000 }), 0);
  assert.equal(priceFor({ STRIPE_PRICE_MONTHLY: 'm', STRIPE_PRICE_YEARLY: 'y' }, 'yearly'), 'y');
  assert.equal(priceFor({}, 'lifetime'), null);
});

test('only Stratos prices count: another product on the same Stripe account never grants Pro', () => {
  const env = { STRIPE_PRICE_MONTHLY: 'price_m', STRIPE_PRICE_YEARLY: 'price_y' };
  const sub = id => ({ items: { data: [{ price: { id } }] } });
  assert.equal(isStratosSubscription(env, sub('price_y')), true);
  assert.equal(isStratosSubscription(env, sub('price_purseward')), false);
  assert.equal(isStratosSubscription(env, {}), false);
  assert.equal(isStratosSubscription({}, sub(undefined)), false, 'unset prices match nothing');
});
