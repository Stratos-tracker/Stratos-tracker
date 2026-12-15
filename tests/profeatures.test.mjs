import test from 'node:test';
import assert from 'node:assert/strict';
import { handleAccountApi } from '../relay/worker/src/accounts.js';
import { sha256 } from '../relay/worker/src/auth.js';

// Just enough D1 for the overlay routes: one user, one session.
function fakeEnv({ pro = true } = {}) {
  const user = { id: 'abc123', email: 'p@example.com', username: 'pilot', prefs: '{}', pro_until: pro ? Date.now() + 86400000 : 0, created_at: 1 };
  const DB = {
    prepare(sql) {
      let args = [];
      const stmt = {
        bind(...a) { args = a; return stmt; },
        async first() {
          if (sql.includes('FROM sessions')) return args[0] === await sha256('t'.repeat(32)) ? { ...user, session_id: 's', expires_at: Date.now() + 1e9, last_seen_at: Date.now(), session_created_at: Date.now() } : null;
          if (sql.includes('FROM users WHERE id')) return args.at(-1) === user.id ? user : null;
          return null;
        },
        async run() { if (sql.startsWith('UPDATE users SET prefs')) user.prefs = args[0]; return {}; },
      };
      return stmt;
    },
  };
  const LIVE = { idFromName: n => n, get: () => ({ fetch: async () => new Response(JSON.stringify({ ok: true, live: true, stale: false, snapshot: { callsign: 'ACA1' } })) }) };
  return { env: { DB, LIVE }, user };
}

const call = (env, path, init = {}) => handleAccountApi(new Request(`https://relay.test${path}`, init), env, new URL(`https://relay.test${path}`));
const signedIn = { method: 'POST', headers: { authorization: `Bearer ${'t'.repeat(32)}` } };

test('a Pro pilot makes an overlay link that reads their live flight', async () => {
  const { env, user } = fakeEnv();
  const made = await (await call(env, '/api/overlay/key', signedIn)).json();
  assert.match(made.key, /^abc123\.[\w-]{20,}$/);
  assert.notEqual(JSON.parse(user.prefs).overlayKey, made.key.split('.')[1], 'only a hash is stored');

  const res = await call(env, `/api/overlay?key=${encodeURIComponent(made.key)}`);
  assert.equal(res.status, 200);
  assert.equal((await res.json()).snapshot.callsign, 'ACA1');

  const again = await (await call(env, '/api/overlay/key', signedIn)).json();
  assert.equal((await call(env, `/api/overlay?key=${encodeURIComponent(made.key)}`)).status, 401, 'a new link retires the old one');
  assert.equal((await call(env, `/api/overlay?key=${encodeURIComponent(again.key)}`)).status, 200);
});

test('the overlay refuses bad links and pilots without Pro', async () => {
  const { env } = fakeEnv();
  assert.equal((await call(env, '/api/overlay?key=abc123.wrongwrongwrongwrongwrong')).status, 401);
  assert.equal((await call(env, '/api/overlay')).status, 401);

  const free = fakeEnv({ pro: false });
  assert.equal((await call(free.env, '/api/overlay/key', signedIn)).status, 403);
  free.user.prefs = JSON.stringify({ overlayKey: await sha256('s'.repeat(24)) });
  assert.equal((await call(free.env, `/api/overlay?key=abc123.${'s'.repeat(24)}`)).status, 403, 'a lapsed subscription turns the overlay off');
});

test('a PIREP lists the fields VA forms ask for', async () => {
  const { pirepText } = await import('../app/js/lib/pirep.js');
  const t0 = Date.UTC(2026, 11, 14, 10, 0);
  const text = pirepText({ callsign: 'ACA123', depAirport: 'CYUL', arrAirport: 'KJFK', aircraft: 'A320', startTime: t0, takeoffTime: t0 + 15 * 60000, landingTime: t0 + 95 * 60000, endTime: t0 + 105 * 60000, distanceNm: 287.4, maxAlt: 35000, landing: { vsFpm: -142, runway: { id: '04R' } }, sim: 'MSFS' });
  assert.match(text, /Departure: CYUL/);
  assert.match(text, /Block off: 2026-12-14 10:00Z/);
  assert.match(text, /Flight time: 1:20/);
  assert.match(text, /Block time: 1:45/);
  assert.match(text, /Cruise: FL350/);
  assert.match(text, /Landing rate: -142 fpm/);
  assert.match(text, /Landing runway: 04R/);
  assert.match(pirepText({}), /Flight time: —/);
});

test('flight alerts fire once each: top of descent, 10,000 ft, landed with rate', async () => {
  const { flightAlerts } = await import('../app/js/lib/flightalerts.js');
  const memo = {};
  const snap = (alt, vs, onGround = false) => ({ flightId: 'f1', callsign: 'ACA1', onGround, route: { dep: 'CYUL', dest: 'KJFK' }, telemetry: { alt, vs } });
  const fired = [];
  const feed = s => fired.push(...flightAlerts(memo, s).map(a => a.title));
  feed(snap(0, 0, true));
  for (const alt of [5000, 20000, 35000, 35000]) feed(snap(alt, alt < 35000 ? 2000 : 0));
  assert.deepEqual(fired, [], 'climb and cruise are quiet');
  for (const alt of [34500, 33800, 33000, 32000]) feed(snap(alt, -1800));
  assert.deepEqual(fired, ['Top of descent']);
  feed(snap(12000, -2000)); feed(snap(9800, -1500)); feed(snap(9000, -1500));
  feed(snap(40, -160)); feed(snap(10, 0, true)); feed(snap(10, 0, true));
  assert.deepEqual(fired, ['Top of descent', 'Passing 10,000 ft', 'Landed']);
  assert.match(flightAlerts({ ...memo, landed: false, wasAirborne: true, lastVs: -163 }, snap(10, 0, true))[0].body, /about -160 fpm/);
});

test('only accounts made before the cutoff that never paid get the early supporter coupon', async () => {
  const { earlySupporterCoupon } = await import('../relay/worker/src/billing.js');
  const env = { STRIPE_EARLY_COUPON: 'EARLY', EARLY_SUPPORTER_BEFORE: '1000' };
  assert.equal(earlySupporterCoupon(env, { created_at: 999, pro_until: 0 }), 'EARLY');
  assert.equal(earlySupporterCoupon(env, { created_at: 1000 }), '', 'made on or after the cutoff');
  assert.equal(earlySupporterCoupon(env, { created_at: 5, stripe_customer: 'cus_1' }), '', 'already a customer');
  assert.equal(earlySupporterCoupon(env, { created_at: 5, pro_until: 1 }), '', 'had Pro before');
  assert.equal(earlySupporterCoupon({}, { created_at: 5 }), '', 'switched off');
});

test('checkout applies the early supporter coupon, and falls back when Stripe refuses it', async () => {
  const { env, user } = fakeEnv({ pro: false });
  user.created_at = 5;
  Object.assign(env, { STRIPE_SECRET_KEY: 'sk_test_x', STRIPE_PRICE_MONTHLY: 'price_m', STRIPE_EARLY_COUPON: 'EARLY', EARLY_SUPPORTER_BEFORE: '1000' });
  const bodies = [];
  const realFetch = globalThis.fetch;
  let refuse = false;
  globalThis.fetch = async (_url, init) => {
    bodies.push(decodeURIComponent(String(init.body)));
    if (refuse && bodies.at(-1).includes('discounts')) return new Response(JSON.stringify({ error: { message: 'coupon used up' } }), { status: 400 });
    return new Response(JSON.stringify({ url: 'https://checkout.stripe.com/x' }));
  };
  try {
    const go = () => call(env, '/api/billing/checkout', { ...signedIn, body: JSON.stringify({ plan: 'monthly' }) });
    assert.equal((await go()).status, 200);
    assert.match(bodies[0], /discounts\[0\]\[coupon\]=EARLY/);
    assert.doesNotMatch(bodies[0], /allow_promotion_codes/);
    refuse = true; bodies.length = 0;
    assert.equal((await go()).status, 200);
    assert.equal(bodies.length, 2);
    assert.match(bodies[1], /allow_promotion_codes=true/);
    user.created_at = 2000; bodies.length = 0; refuse = false;
    await go();
    assert.doesNotMatch(bodies[0], /discounts/, 'newer accounts pay full price');
  } finally { globalThis.fetch = realFetch; }
});
