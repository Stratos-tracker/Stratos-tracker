import { createRequire } from 'node:module';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

import { handleAccountApi } from '../relay/worker/src/accounts.js';

// Just enough D1 for the OAuth state table: start inserts a row, the callback reads and deletes it.
function fakeDb() {
  const states = new Map();
  return {
    prepare(sql) {
      let args = [];
      const stmt = {
        bind(...values) { args = values; return stmt; },
        async first() { return /SELECT \* FROM oauth_states/.test(sql) ? states.get(args[0]) || null : null; },
        async run() {
          if (/INSERT INTO oauth_states/.test(sql)) {
            const [state_hash, provider, nonce, intent, expires_at] = args;
            states.set(state_hash, { state_hash, provider, nonce, intent, expires_at });
          } else if (/DELETE FROM oauth_states WHERE state_hash/.test(sql)) states.delete(args[0]);
          return {};
        },
      };
      return stmt;
    },
  };
}

const env = { DB: fakeDb(), DISCORD_CLIENT_ID: 'id', DISCORD_CLIENT_SECRET: 'secret', APP_BASE: 'https://stratos-tracker.com' };
const call = path => handleAccountApi(new Request(`https://relay.test${path}`), env, new URL(`https://relay.test${path}`));

async function cancelledSignIn(extra) {
  const start = await call(`/api/auth/oauth/start?provider=discord&intent=login${extra}`);
  assert.equal(start.status, 302);
  const state = new URL(start.headers.get('location')).searchParams.get('state');
  const back = await call(`/api/auth/oauth/callback/discord?state=${encodeURIComponent(state)}&error=access_denied`);
  assert.equal(back.status, 302);
  return back.headers.get('location');
}

test('ios app: a sign-in started in the iPhone app returns to the app, not the website', async () => {
  const location = await cancelledSignIn('&app=ios');
  assert.match(location, /^stratosapp:\/\/open\/app\/login\.html#oauth_error=/);
});

test('ios app: a sign-in started on the website still returns to the website', async () => {
  const location = await cancelledSignIn('');
  assert.match(location, /^https:\/\/[^/]+\/app\/login\.html#oauth_error=/);
});

test('demo flight: leaves KSFO, cruises at FL340 and lands on KLAX 25L without jumps', async () => {
  const { buildDemoFlight } = await import('../app/js/account/demo.js');
  const { samples, seconds } = buildDemoFlight();
  const first = samples[0], last = samples[samples.length - 1];
  assert.equal(first.alt, 0);
  assert.ok(Math.abs(first.lat - 37.6135) < 0.001 && Math.abs(first.lon + 122.3572) < 0.001, 'starts on 28R');
  assert.equal(last.alt, 0);
  assert.ok(Math.abs(last.lat - 33.935) < 0.01 && Math.abs(last.lon + 118.40) < 0.03, 'stops on 25L');
  assert.equal(Math.max(...samples.map(s => s.alt)), 34000);
  assert.ok(seconds > 40 * 60 && seconds < 90 * 60, `about an hour of flying, got ${Math.round(seconds / 60)} min`);
  for (let i = 1; i < samples.length; i += 1) {
    const a = samples[i - 1], b = samples[i];
    assert.ok(b.d > a.d, 'always moves forward');
    assert.ok(Math.abs(b.alt - a.alt) < 120, `no altitude jump at ${i}`);
    assert.ok(Math.abs(b.turn) < 6, `no heading snap at ${i}: ${b.turn}`);
  }
});

test('demo flight: plays through the same frames the relay sends, marked as a demo', async () => {
  const { DemoFeed } = await import('../app/js/account/demo.js');
  const frames = [];
  const feed = new DemoFeed({ onState: f => frames.push(f) });
  feed.start();
  feed.stop();
  const state = frames.find(f => f.type === 'state');
  assert.equal(state.demo, true);
  assert.equal(state.snapshot.route.dep, 'KSFO');
  assert.equal(state.snapshot.route.dest, 'KLAX');
  assert.equal(state.snapshot.onGround, true);
  assert.ok(frames.some(f => f.type === 'track'), 'sends the trail too');
});

test('every hosted page loads the iPhone app script once, including pages that tag their own analytics', async () => {
  execFileSync(process.execPath, [fileURLToPath(new URL('../cloudflare/build.mjs', import.meta.url))], { stdio: 'ignore' });
  const app = fileURLToPath(new URL('../cloudflare/public/app/', import.meta.url));
  const pages = fs.readdirSync(app).filter(f => f.endsWith('.html') && !/^google/.test(f));
  assert.ok(pages.includes('index.html'));
  for (const page of pages) {
    const html = fs.readFileSync(app + page, 'utf8');
    if (!html.includes('</head>')) continue;
    assert.equal((html.match(/native-app\.js"/g) || []).length, 1, `${page} loads native-app.js once`);
  }
  // The desktop app strips only the analytics tag before checking a page, so every
  // served file must match its hash in web-manifest.json, or desktop web updates stop.
  const { createHash } = await import('node:crypto');
  const { WEB_TAG } = createRequire(import.meta.url)('../electron-webupdate.cjs');
  const manifest = JSON.parse(fs.readFileSync(app + 'web-manifest.json', 'utf8'));
  for (const [rel, hash] of Object.entries(manifest.files)) {
    let buf = fs.readFileSync(app + rel);
    if (rel.endsWith('.html')) buf = Buffer.from(buf.toString('utf8').replace(WEB_TAG, '').replace(/<!--\/?email_off-->/g, ''), 'utf8'); // as Cloudflare serves it
    assert.equal(createHash('sha256').update(buf).digest('hex'), hash, `${rel} matches the desktop web manifest`);
  }
});

test('Pro is locked on the web but stays open inside the iPhone app, which cannot sell it yet', async () => {
  const store = new Map();
  globalThis.localStorage = { getItem: k => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: k => store.delete(k) };
  const web = await import('../app/js/pro.js?web');
  assert.equal(web.PRO_LOCKED, true);
  assert.equal(web.hasPro(), false);
  const ua = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  Object.defineProperty(globalThis, 'navigator', { value: { userAgent: 'Mozilla/5.0 (iPhone) StratosApp/iOS' }, configurable: true });
  try {
    const ios = await import('../app/js/pro.js?ios');
    assert.equal(ios.hasPro(), true);
  } finally {
    if (ua) Object.defineProperty(globalThis, 'navigator', ua); else delete globalThis.navigator;
  }
});

test('ios app: the screen stays on in the EFB and the live map, at the address with or without .html', () => {
  const source = fs.readFileSync(new URL('../app/js/native-app.js', import.meta.url), 'utf8');
  const keptOn = pathname => {
    const calls = [];
    const window = { addEventListener() {}, Capacitor: { nativePromise: async plugin => { calls.push(plugin); }, nativeCallback() {} } };
    const document = { documentElement: { classList: { add() {} } }, head: { appendChild() {} }, createElement: () => ({}) };
    vm.runInNewContext(source, { window, document, location: { pathname }, navigator: { userAgent: 'Mozilla/5.0 (iPad) StratosApp/iOS' } });
    return calls.includes('KeepAwake');
  };
  for (const path of ['/app/efb', '/app/efb.html', '/app/live', '/app/live.html']) assert.equal(keptOn(path), true, path);
  for (const path of ['/app/', '/app/logbook', '/app/efb-guide']) assert.equal(keptOn(path), false, path);
});
