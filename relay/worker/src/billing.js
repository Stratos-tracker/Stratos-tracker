/* Stratos Pro billing on Stripe.
 *
 * Checkout and the customer portal are Stripe-hosted pages: Stratos never sees a
 * card. The account API asks Stripe for a session URL and sends the pilot there;
 * Stripe's signed webhooks then tell us when a subscription starts, renews or ends,
 * and the user's `pro_until` follows the subscription's current period.
 *
 * Secrets (set with `wrangler secret put`, never in code):
 *   STRIPE_SECRET_KEY      sk_live_… / sk_test_…
 *   STRIPE_WEBHOOK_SECRET  whsec_… for the endpoint …/api/billing/webhook
 * Vars (wrangler.toml):
 *   STRIPE_PRICE_MONTHLY, STRIPE_PRICE_YEARLY  price_… ids
 */

const STRIPE_API = 'https://api.stripe.com/v1';
const TOLERANCE_S = 300;
const ACTIVE = new Set(['active', 'trialing', 'past_due']);

/** Stripe's form encoding, including nested keys: { a: { b: 1 } } → a[b]=1. */
export function formEncode(obj, prefix = '') {
  const out = [];
  for (const [k, v] of Object.entries(obj)) {
    if (v == null) continue;
    const key = prefix ? `${prefix}[${k}]` : k;
    if (typeof v === 'object') out.push(formEncode(v, key));
    else out.push(`${encodeURIComponent(key)}=${encodeURIComponent(String(v))}`);
  }
  return out.filter(Boolean).join('&');
}

const hex = buf => [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');
async function hmac(secret, text) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return hex(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(text)));
}
function safeEqual(a, b) {
  if (a.length !== b.length) return false;
  let d = 0; for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}

/** True only for a body signed by Stripe with `secret`, within five minutes of `now`. */
export async function verifyStripeSignature(payload, header, secret, now = Date.now()) {
  if (!secret || !header) return false;
  const parts = Object.fromEntries(String(header).split(',').map(p => p.split('=')).filter(p => p.length === 2).map(([k, v]) => [k.trim(), v.trim()]));
  const sigs = String(header).split(',').filter(p => p.trim().startsWith('v1=')).map(p => p.trim().slice(3));
  const t = Number(parts.t);
  if (!Number.isFinite(t) || !sigs.length || Math.abs(now / 1000 - t) > TOLERANCE_S) return false;
  const expected = await hmac(secret, `${t}.${payload}`);
  return sigs.some(s => safeEqual(s, expected));
}

/** The ms a subscription keeps Pro unlocked until (0 when it no longer does). */
export function proUntilFor(sub) {
  if (!sub || !ACTIVE.has(sub.status)) return 0;
  const end = Number(sub.current_period_end || (sub.items && sub.items.data && sub.items.data[0] && sub.items.data[0].current_period_end));
  return Number.isFinite(end) && end > 0 ? end * 1000 : 0;
}

export async function stripe(env, path, body) {
  if (!env.STRIPE_SECRET_KEY) throw Object.assign(new Error('Stripe is not set up on this server yet.'), { status: 503 });
  const r = await fetch(`${STRIPE_API}${path}`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${env.STRIPE_SECRET_KEY}`, 'Content-Type': 'application/x-www-form-urlencoded' },
    body: formEncode(body),
  });
  const data = await r.json();
  if (!r.ok) throw Object.assign(new Error((data.error && data.error.message) || `Stripe answered ${r.status}`), { status: 502 });
  return data;
}

/** True when a subscription is for a Stratos Pro price (the account sells other products too). */
export function isStratosSubscription(env, sub) {
  const ours = [env.STRIPE_PRICE_MONTHLY, env.STRIPE_PRICE_YEARLY].filter(Boolean);
  return ((sub && sub.items && sub.items.data) || []).some(i => i.price && ours.includes(i.price.id));
}

/** The early supporter coupon for an account made before EARLY_SUPPORTER_BEFORE that has never paid, else ''.
 * Applied by the relay at checkout, so it cannot be shared like a public code. */
export function earlySupporterCoupon(env, user) {
  const before = Number(env && env.EARLY_SUPPORTER_BEFORE);
  if (!env || !env.STRIPE_EARLY_COUPON || !before || !user) return '';
  if (!(Number(user.created_at) < before) || user.stripe_customer || Number(user.pro_until) > 0) return '';
  return env.STRIPE_EARLY_COUPON;
}

export function priceFor(env, plan) {
  return plan === 'yearly' ? env.STRIPE_PRICE_YEARLY : plan === 'monthly' ? env.STRIPE_PRICE_MONTHLY : null;
}
