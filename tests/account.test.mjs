import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { toSnapshot } from '../app/js/account/live.js';
import {
  liveSocketUrl, AccountError, savedToken, rememberToken, forgetToken,
} from '../app/js/account/api.js';
import { bridgeNextPath, pairConnectUrl, isPrivateBridgeUrl } from '../app/js/account/discovery.js';
import {
  esc, initials, formatDuration, formatHours, formatNumber,
  passwordScore, safeNext,
} from '../app/js/account/ui.js';

test('account: the bridge telemetry becomes the one snapshot shape the service stores', () => {
  const snapshot = toSnapshot({
    lat: 51.4706,
    lon: -0.4619,
    alt: 12400,
    gs: 452,
    ias: 276,
    tas: 451,
    hdg: 268,
    hdgMag: 270,
    trk: 263,
    bank: 12,
    pitch: 2.5,
    windDir: 300,
    windSpd: 40,
    oat: -52,
    vs: -1200,
    flightPhase: 'cruise',
    aircraftType: 'B738',
    registration: 'G-TEST',
    callsign: 'SHT1A',
    currentFlight: { depAirport: 'egll', arrAirport: 'kjfk', progress: 0.42, remainingNm: 1800 },
  });
  assert.ok(snapshot, 'a real position produces a snapshot');
  assert.equal(snapshot.telemetry.lat, 51.4706);
  assert.equal(snapshot.telemetry.lon, -0.4619);
  assert.equal(snapshot.telemetry.alt, 12400);
  assert.equal(snapshot.telemetry.gs, 452);
  assert.equal(snapshot.telemetry.hdg, 268);
  assert.equal(snapshot.telemetry.ias, 276);
  assert.equal(snapshot.telemetry.tas, 451);
  assert.equal(snapshot.telemetry.hdgMag, 270);
  assert.equal(snapshot.telemetry.trk, 263);
  assert.notEqual(snapshot.telemetry.hdgMag, snapshot.telemetry.trk, 'heading and track stay separate');
  assert.equal(snapshot.telemetry.bank, 12);
  assert.equal(snapshot.telemetry.pitch, 2.5);
  assert.equal(snapshot.telemetry.windDir, 300);
  assert.equal(snapshot.telemetry.windSpd, 40);
  assert.equal(snapshot.telemetry.oat, -52);
  assert.equal(snapshot.telemetry.vs, -1200);
  assert.equal(snapshot.aircraft.type, 'B738');
  assert.equal(snapshot.aircraft.registration, 'G-TEST');
  assert.equal(snapshot.route.dep, 'EGLL');
  assert.equal(snapshot.route.dest, 'KJFK');
  assert.equal(snapshot.route.progress, 0.42);
  assert.equal(snapshot.phase, 'cruise');
});

test('account: a snapshot without a usable position is refused, not published', () => {
  assert.equal(toSnapshot(null), null);
  assert.equal(toSnapshot({}), null);
  assert.equal(toSnapshot({ lat: 0, lon: 0 }), null, 'null island is not a position');
  assert.equal(toSnapshot({ lat: 'north', lon: 4 }), null);
  assert.equal(toSnapshot({ lat: 200, lon: 4 }), null, 'out-of-range latitudes are refused');
});

test('account: missing bridge values stay empty instead of becoming zero', () => {
  const snapshot = toSnapshot({ lat: 40.6, lon: -73.7 });
  assert.equal(snapshot.telemetry.alt, null);
  assert.equal(snapshot.telemetry.gs, null);
  assert.equal(snapshot.telemetry.ias, null);
  assert.equal(snapshot.telemetry.hdg, null);
  assert.equal(snapshot.telemetry.trk, null);
  assert.equal(snapshot.telemetry.bank, null);
  assert.equal(snapshot.telemetry.oat, null);
  assert.equal(snapshot.aircraft.type, '');
});

test('account: the live socket keeps https off the wire', () => {
  assert.equal(
    liveSocketUrl('abc 123', 'https://relay.example.com/'),
    'wss://relay.example.com/api/live/ws?ticket=abc%20123',
  );
  assert.equal(
    liveSocketUrl('t', 'http://127.0.0.1:8788'),
    'ws://127.0.0.1:8788/api/live/ws?ticket=t',
  );
});

test('account: an error carries the status the caller switches on', () => {
  const error = new AccountError(401, 'nope');
  assert.equal(error.status, 401);
  assert.equal(error.message, 'nope');
  assert.ok(error instanceof Error);
});

test('account: a next= target can only be a path on this site', () => {
  const withSearch = search => {
    const previous = globalThis.location;
    globalThis.location = new URL(`https://stratos.test/app/auth${search}`);
    const value = safeNext();
    if (previous === undefined) delete globalThis.location;
    else globalThis.location = previous;
    return value;
  };
  assert.equal(withSearch('?next=account.html'), 'account.html');
  assert.equal(withSearch('?next=logbook.html%3Ftab%3Dcareer'), 'logbook.html?tab=career');
  assert.equal(withSearch(''), 'index.html', 'a plain sign-in lands on the map');
  assert.equal(withSearch('?next=https%3A%2F%2Fevil.example'), 'index.html');
  assert.equal(withSearch('?next=%2F%2Fevil.example'), 'index.html');
  assert.equal(withSearch('?next=javascript%3Aalert(1)'), 'index.html');
  for (const bad of ['/\\evil.example', '\\\\evil.example', '/\t/evil.example', ' https://evil.example', '\thttps://evil.example', 'https:/evil.example', 'data:text/html,x']) {
    assert.equal(withSearch(`?next=${encodeURIComponent(bad)}`), 'index.html', JSON.stringify(bad));
  }
});

test('account: the sign-in gate keeps the whole destination, and lets the demo through', () => {
  const gate = readFileSync(new URL('../app/js/account/gate.js', import.meta.url), 'utf8');
  const open = href => {
    let sentTo = '';
    const store = { getItem: () => null };
    const location = Object.assign(new URL(href), { replace: url => { sentTo = url; } });
    new Function('location', 'localStorage', 'sessionStorage', gate)(location, store, store);
    return sentTo;
  };
  const back = sentTo => {
    const previous = globalThis.location;
    globalThis.location = new URL(sentTo, 'https://stratos.test/app/');
    try { return safeNext(); } finally { if (previous === undefined) delete globalThis.location; else globalThis.location = previous; }
  };
  assert.equal(open('https://stratos.test/app/#demo'), '', 'no sign-in page before the demo');
  const sentTo = open('https://stratos.test/app/pilot?tab=a%20b#settings?panel=phone');
  assert.match(sentTo, /^auth\.html\?next=/);
  assert.equal(back(sentTo), '/app/pilot?tab=a%20b#settings?panel=phone');
});

test('account: a remembered session outlives the tab, a short one does not', () => {
  const make = () => {
    const map = new Map();
    return {
      getItem: key => (map.has(key) ? map.get(key) : null),
      setItem: (key, value) => map.set(key, String(value)),
      removeItem: key => map.delete(key),
    };
  };
  const previous = { local: globalThis.localStorage, session: globalThis.sessionStorage };
  globalThis.localStorage = make();
  globalThis.sessionStorage = make();
  try {
    rememberToken('remembered-token', { remember: true });
    assert.equal(savedToken(), 'remembered-token');
    assert.equal(globalThis.sessionStorage.getItem('stratos.account.token'), null);

    rememberToken('tab-token', { remember: false });
    assert.equal(savedToken(), 'tab-token', 'the short session is still found');
    assert.equal(globalThis.localStorage.getItem('stratos.account.token'), null, 'but not written to the persistent store');

    forgetToken();
    assert.equal(savedToken(), '');
  } finally {
    if (previous.local === undefined) delete globalThis.localStorage; else globalThis.localStorage = previous.local;
    if (previous.session === undefined) delete globalThis.sessionStorage; else globalThis.sessionStorage = previous.session;
  }
});

test('account: durations, counts and initials read like the rest of the app', () => {
  assert.equal(formatDuration(0), '0m');
  assert.equal(formatDuration(1500), '25m');
  assert.equal(formatDuration(9000), '2h 30m');
  assert.equal(formatHours(9000), '2.5');
  assert.equal(formatHours(0), '0.0');
  assert.equal(formatNumber(1234.6), '1,235');
  assert.equal(formatNumber(null), '—');
  assert.equal(initials('Jamie Rivers'), 'JR');
  assert.equal(initials('pilot', 'pilot@example.com'), 'PI');
  assert.equal(esc('<script>&"'), '&lt;script&gt;&amp;&quot;');
});

test('account: automatic PC discovery only accepts a private bridge and keeps the hand-off out of the bridge query', () => {
  assert.equal(isPrivateBridgeUrl('http://192.168.1.20:8765'), true);
  assert.equal(isPrivateBridgeUrl('http://10.0.0.4:8765'), true);
  assert.equal(isPrivateBridgeUrl('http://stratos.local:8765'), true);
  assert.equal(isPrivateBridgeUrl('https://192.168.1.20:8765'), false, 'a TLS URL is not a local bridge');
  assert.equal(isPrivateBridgeUrl('http://203.0.113.9:8765'), false, 'a public address is refused');
  assert.equal(isPrivateBridgeUrl('http://192.168.1.20:8765/other'), false, 'only an origin is accepted');

  assert.equal(bridgeNextPath(), '/index.html');
  assert.equal(bridgeNextPath('abc 123'), '/index.html#account=abc%20123');
  assert.equal(
    pairConnectUrl('http://192.168.1.20:8765', 'abc123'),
    'http://192.168.1.20:8765/pair/connect?next=%2Findex.html%23account%3Dabc123',
  );
});

test('account: password strength never calls a one-character password strong', () => {
  assert.equal(passwordScore(''), 0);
  assert.equal(passwordScore('a'), 1);
  assert.ok(passwordScore('Str0ng-Passphrase!') >= 3);
  assert.ok(passwordScore('correct horse battery staple') >= 2);
});

test('accounts from before sign-up asked are asked once about Stratos traffic, and the answer sticks', async () => {
  const { parseHTML } = await import('linkedom');
  const vm = await import('node:vm');
  const fs = await import('node:fs');
  const code = fs.readFileSync(new URL('../app/js/account/gate.js', import.meta.url), 'utf8');
  const run = async (user, local = {}) => {
    const { document } = parseHTML('<!doctype html><html><body></body></html>');
    const store = { 'stratos.account.token': 'tok', ...local };
    const localStorage = { getItem: k => store[k] ?? null, setItem: (k, v) => { store[k] = String(v); }, removeItem: k => { delete store[k]; } };
    const puts = [];
    const fetch = async (url, init = {}) => {
      if (init.method === 'PUT') { puts.push(JSON.parse(init.body)); return { ok: true, status: 200, json: async () => ({}) }; }
      return { ok: true, status: 200, json: async () => ({ ok: true, user }) };
    };
    const location = { protocol: 'https:', hostname: 'stratos-tracker.com', port: '', pathname: '/app/', search: '', replace() {} };
    vm.runInNewContext(code, { window: {}, document, localStorage, sessionStorage: localStorage, fetch, location, encodeURIComponent, JSON, String, Number });
    await new Promise(r => setTimeout(r, 0));
    return { document, puts, store };
  };
  const old = { id: 'u1', createdAt: 1790000000000, prefs: {} };

  const first = await run(old);
  const ask = first.document.getElementById('share-ask');
  assert.ok(ask, 'an older account that never chose is asked');
  assert.equal(ask.getAttribute('role'), 'dialog');
  ask.querySelector('[data-share="0"]').click();
  assert.equal(first.document.getElementById('share-ask'), null, 'the question closes');
  assert.deepEqual(first.puts, [{ prefs: { shareAsked: 1, publicLive: 0 } }], 'the answer is saved to the account');

  const yes = await run(old);
  yes.document.querySelector('[data-share="1"]').click();
  assert.deepEqual(yes.puts, [{ prefs: { shareAsked: 1, publicLive: 1 } }]);

  assert.equal((await run({ ...old, prefs: { shareAsked: 1, publicLive: 0 } })).document.getElementById('share-ask'), null, 'never asked twice');
  assert.equal((await run(old, first.store)).document.getElementById('share-ask'), null, 'not again on this device even if the save failed');
  assert.equal((await run({ ...old, prefs: { publicLive: 1 } })).document.getElementById('share-ask'), null, 'already sharing');
  assert.equal((await run({ ...old, createdAt: 1797000000000 })).document.getElementById('share-ask'), null, 'chose at sign-up');
});

test('account: the page publisher sends a flight over one connection, and signs in again when it closes', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: 1_000_000 });
  const keep = { EventSource: globalThis.EventSource, WebSocket: globalThis.WebSocket, fetch: globalThis.fetch, location: globalThis.location };
  let source; let socket; let closed = 0; const requests = []; const messages = [];
  globalThis.location = { protocol: 'file:', hostname: '' };
  globalThis.EventSource = class extends EventTarget { constructor() { super(); source = this; } close() {} };
  const say = frame => { const event = new Event('message'); event.data = JSON.stringify(frame); socket.dispatchEvent(event); };
  globalThis.WebSocket = class extends EventTarget {
    constructor(url) { super(); this.url = url; this.readyState = 1; socket = this; setImmediate(() => say({ type: 'publishing', viewers: 0 })); }
    send(text) { messages.push(JSON.parse(text)); }
    close() { closed += 1; }
  };
  globalThis.fetch = async url => { requests.push(new URL(url).pathname); return new Response('{"ok":true,"ticket":"t1"}', { status: 200 }); };
  const during = async seconds => {
    messages.length = 0;
    for (let i = 0; i < seconds; i += 1) {
      const event = new Event('message');
      event.data = JSON.stringify({ lat: 45, lon: -73, alt: 1000, gs: 200 });
      source.dispatchEvent(event);
      for (let turn = 0; turn < 5; turn += 1) await new Promise(resolve => setImmediate(resolve));
      t.mock.timers.tick(1000);
    }
    return messages.filter(message => message.type === 'ingest').length;
  };
  try {
    const { startPublisher } = await import('../app/js/account/live.js');
    const stop = startPublisher('http://127.0.0.1:8765');
    assert.equal(await during(60), 12, 'every five seconds');
    assert.match(socket.url, /ticket=t1&role=publish$/);
    assert.equal(messages[0].snapshot.telemetry.lat, 45);
    say({ type: 'viewers', viewers: 1 });
    assert.ok(await during(60) >= 28, 'watched: every two seconds');
    assert.deepEqual(requests, ['/api/live/ticket'], 'the whole flight costs one request');
    socket.dispatchEvent(new Event('close'));
    assert.ok(await during(10) >= 2, 'it carries on after the hourly close');
    assert.deepEqual(requests, ['/api/live/ticket', '/api/live/ticket']);
    const before = closed;
    stop();
    assert.equal(closed, before + 1, 'stopping closes the connection');
  } finally { Object.assign(globalThis, keep); }
});

test('account: without a live connection the page publisher slows down when nobody watches or the service refuses', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: 1_000_000 });
  const keep = { EventSource: globalThis.EventSource, WebSocket: globalThis.WebSocket, fetch: globalThis.fetch, location: globalThis.location };
  globalThis.WebSocket = class { constructor() { throw new Error('blocked'); } };
  let source; let sent = 0; let reply = { ok: true, viewers: 0 }; let status = 200;
  globalThis.location = { protocol: 'file:', hostname: '' };
  globalThis.EventSource = class extends EventTarget { constructor() { super(); source = this; } close() {} };
  globalThis.fetch = async url => { if (String(url).endsWith('/ingest')) sent += 1; return new Response(JSON.stringify(reply), { status, headers: { 'Content-Type': 'application/json' } }); };
  const during = async seconds => {
    sent = 0;
    for (let i = 0; i < seconds; i += 1) {
      const event = new Event('message');
      event.data = JSON.stringify({ lat: 45, lon: -73, alt: 1000, gs: 200 });
      source.dispatchEvent(event);
      await new Promise(resolve => setImmediate(resolve));
      t.mock.timers.tick(1000);
    }
    return sent;
  };
  try {
    const { startPublisher } = await import('../app/js/account/live.js');
    const stop = startPublisher('http://127.0.0.1:8765');
    assert.equal(await during(60), 12, 'nobody watching: every five seconds');
    reply = { ok: true, viewers: 1 };
    assert.ok(await during(60) >= 28, 'watched: every two seconds');
    status = 429;
    assert.ok(await during(120) <= 3, 'refused: once a minute');
    stop();
  } finally { Object.assign(globalThis, keep); }
});

test('account: a logbook with long tracks is sent in requests the server accepts', async () => {
  const { syncFlights } = await import('../app/js/account/api.js');
  const keep = { fetch: globalThis.fetch, location: globalThis.location };
  globalThis.location = { protocol: 'https:', hostname: 'example.com', origin: 'https://example.com', search: '', hash: '' };
  const sent = [];
  globalThis.fetch = async (url, init) => { sent.push(init.body); return new Response('{"ok":true,"total":60}', { status: 200, headers: { 'Content-Type': 'application/json' } }); };
  try {
    const flights = Array.from({ length: 60 }, (_, i) => ({ id: `f${i}`, track: 'x'.repeat(100000) }));
    assert.equal((await syncFlights(flights)).received, 60);
  } finally { Object.assign(globalThis, keep); }
  assert.ok(sent.length > 1 && sent.every(body => body.length < 3 * 1024 * 1024));
  assert.deepEqual(sent.flatMap(body => JSON.parse(body).flights.map(f => f.id)), Array.from({ length: 60 }, (_, i) => `f${i}`), 'each flight once, in order');
});
