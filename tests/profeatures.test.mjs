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

test('only accounts made before the cutoff that never paid count as early supporters', async () => {
  const { earlySupporter } = await import('../relay/worker/src/billing.js');
  const env = { EARLY_SUPPORTER_BEFORE: '1000' };
  assert.equal(earlySupporter(env, { created_at: 999, pro_until: 0 }), true);
  assert.equal(earlySupporter(env, { created_at: 1000 }), false, 'made on or after the cutoff');
  assert.equal(earlySupporter(env, { created_at: 5, stripe_customer: 'cus_1' }), false, 'already a customer');
  assert.equal(earlySupporter(env, { created_at: 5, pro_until: 1 }), false, 'had Pro before');
  assert.equal(earlySupporter({}, { created_at: 5 }), false, 'switched off');
});

test('the app remembers who is an early supporter, and offers the discount only to them and only in time', async t => {
  const kept = new Map(), before = globalThis.localStorage;
  globalThis.localStorage = { getItem: k => kept.get(k) ?? null, setItem: (k, v) => kept.set(k, v), removeItem: k => kept.delete(k) };
  t.after(() => { if (before === undefined) delete globalThis.localStorage; else globalThis.localStorage = before; });
  const { rememberUser, savedUser } = await import('../app/js/account/api.js');
  const { earlyOffer } = await import('../app/js/pro.js');
  const day = Date.UTC(2027, 0, 10), late = Date.UTC(2027, 0, 17), user = { username: 'pilot', email: 'p@example.com', proUntil: 0 };
  rememberUser({ ...user, earlySupporter: true });
  assert.equal(earlyOffer(savedUser(), day), true, 'the mark survives being saved');
  assert.equal(earlyOffer(savedUser(), late), false, 'over after January 15');
  assert.equal(earlyOffer({ ...savedUser(), proUntil: Date.now() + 1e9 }, day), false, 'already has Pro');
  rememberUser({ ...user, earlySupporter: false });
  assert.equal(earlyOffer(savedUser(), day), false);
  assert.equal(earlyOffer(null, day), false, 'signed out');
});

test('every Pro app on sale has a preview, and Cabin is off sale but kept by people with Pro', async () => {
  const fs = await import('node:fs');
  const { PRO_APPS, PREVIEWS, offSale, proGateHtml } = await import('../app/js/pro.js');
  assert.deepEqual([...PRO_APPS].filter(id => !offSale(id, false)).sort(), Object.keys(PREVIEWS).sort());
  assert.deepEqual([offSale('cabin', false), offSale('cabin', true), offSale('fuel', false)], [true, false, false]);
  for (const id of Object.keys(PREVIEWS)) {
    assert.ok(fs.existsSync(new URL(`../app/images/pro/${id}.webp`, import.meta.url)), `${id} has a picture`);
    assert.match(proGateHtml({ id, name: 'X' }), /href="pro\.html"/);
  }
});

test('checkout shows the promotion code box (EARLYPILOT) only to early supporters', async () => {
  const { env, user } = fakeEnv({ pro: false });
  user.created_at = 5;
  Object.assign(env, { STRIPE_SECRET_KEY: 'sk_test_x', STRIPE_PRICE_MONTHLY: 'price_m', EARLY_SUPPORTER_BEFORE: '1000' });
  const bodies = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (_url, init) => {
    bodies.push(decodeURIComponent(String(init.body)));
    return new Response(JSON.stringify({ url: 'https://checkout.stripe.com/x' }));
  };
  try {
    const go = () => call(env, '/api/billing/checkout', { ...signedIn, body: JSON.stringify({ plan: 'monthly' }) });
    assert.equal((await go()).status, 200);
    assert.match(bodies[0], /allow_promotion_codes=true/);
    user.created_at = 2000;
    assert.equal((await go()).status, 200);
    assert.doesNotMatch(bodies[1], /allow_promotion_codes|discounts/, 'newer accounts get no code box');
  } finally { globalThis.fetch = realFetch; }
});

test('the Pro page buy buttons are switched on', async () => {
  const { readFileSync } = await import('node:fs');
  const html = readFileSync(new URL('../app/pro.html', import.meta.url), 'utf8');
  const buttons = html.match(/<button class="buy"[^>]*>[^<]*/g);
  assert.equal(buttons.length, 2);
  for (const b of buttons) assert.doesNotMatch(b, /disabled|unavailable/i);
});

test('forgot password never hands the reset link back in production', async () => {
  const issued = [];
  const DB = { prepare(sql) { let args = []; const st = {
    bind(...a) { args = a; return st; },
    async first() { if (sql.includes('FROM users WHERE email_norm')) return { id: 'u1', email: 'victim@example.com' }; if (sql.includes('FROM email_tokens')) return issued.length ? {} : null; return null; },
    async run() { if (sql.startsWith('INSERT INTO email_tokens')) issued.push(args); return {}; },
  }; return st; } };
  const ask = env => handleAccountApi(new Request('https://relay.test/api/auth/forgot', { method: 'POST', body: JSON.stringify({ email: 'victim@example.com' }) }), env, new URL('https://relay.test/api/auth/forgot'));
  const prod = await (await ask({ DB })).json();
  assert.equal(prod.devLink, undefined);
  assert.doesNotMatch(JSON.stringify(prod), /reset/i);
  assert.equal(issued.length, 1);
  await ask({ DB });
  assert.equal(issued.length, 1, 'a second request within a minute sends nothing');
  issued.length = 0;
  const dev = await (await ask({ DB, APP_BASE_URL: 'http://localhost:8123' })).json();
  assert.match(dev.devLink, /reset/, 'a local dev relay still shows the link');
});

test('the logbook escapes flight fields before putting them in the page', async () => {
  const { readFileSync } = await import('node:fs');
  const html = readFileSync(new URL('../app/logbook.html', import.meta.url), 'utf8');
  for (const raw of ["'${f.id}'", '${f.aircraft', '${f.callsign}', '${f.registration}', '${f.sim', '<b>${landing.runway ? landing.runway.id']) {
    assert.equal(html.includes(raw), false, `unescaped ${raw}`);
  }
});

test('a crafted share link cannot put markup in the page', async () => {
  const { readFileSync } = await import('node:fs');
  const html = readFileSync(new URL('../app/share.html', import.meta.url), 'utf8');
  assert.match(html, /d\.vs = num\(d\.vs\); d\.nm = num\(d\.nm\)/);
});
