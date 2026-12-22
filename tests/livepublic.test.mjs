import test from 'node:test';
import assert from 'node:assert/strict';
import { publicLiveRow } from '../relay/worker/src/live.js';

test('the public Stratos traffic row keeps only map fields, cleaned', () => {
  const row = publicLiveRow({
    telemetry: { lat: 45.47, lon: -73.74, alt: 3200, gs: 180, hdg: 240, trk: 238, ias: 170 },
    aircraft: { icao: 'a20n', registration: 'C-FXYZ', name: 'My A320' },
    route: { dep: 'cyul', dest: 'kjfk', progress: 12 },
    callsign: 'aca123<script>',
  });
  assert.deepEqual(row, { callsign: 'ACA123SCRIPT', type: 'A20N', dep: 'CYUL', dest: 'KJFK', lat: 45.47, lon: -73.74, alt: 3200, gs: 180, hdg: 238 });
  assert.equal('registration' in row, false, 'the registration stays private');
});

test('a snapshot without a real position is not published', () => {
  assert.equal(publicLiveRow(null), null);
  assert.equal(publicLiveRow({ telemetry: { lat: null, lon: 10 } }), null);
  assert.equal(publicLiveRow({ telemetry: { lat: 95, lon: 10 } }), null);
});

test('the flown path from the bridge is cleaned and capped', async () => {
  const { cleanTrack, cleanSnapshot } = await import('../relay/worker/src/live.js');
  const track = cleanTrack({ flightId: 'f1', points: [[45.123456, -73.5, 300, 1000, 20], ['x', 1, 2, 3], [91, 0, 0, 5], [45.2, -73.4, null, 2000]] });
  assert.equal(track.flightId, 'f1');
  assert.deepEqual(track.points, [[45.12346, -73.5, 300, 1000, 20], [45.2, -73.4, 0, 2000, null]]);
  const long = cleanTrack({ points: Array.from({ length: 2000 }, (_, i) => [10, 10, 0, i]) });
  assert.equal(long.points.length, 1500);
  assert.equal(long.points[0][3], 500, 'the newest points are kept');
  assert.throws(() => cleanTrack({}));
  assert.equal(cleanSnapshot({ telemetry: { lat: 1, lon: 2 }, flightId: 'abc' }).flightId, 'abc');
});

test('a PC on a live connection writes the public row rarely, and must sign in again after an hour', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: 1_800_000_000_000 });
  globalThis.WebSocketRequestResponsePair = class {}; // built into Workers, not Node
  const { AccountLive } = await import('../relay/worker/src/live.js');
  const rows = []; let stored = 0; let closed = null;
  const room = new AccountLive({
    storage: { get: async () => undefined, put: async () => { stored += 1; } },
    blockConcurrencyWhile: fn => fn(),
    setWebSocketAutoResponse() {},
    getWebSockets: () => [],
  }, { DB: { prepare: () => ({ bind: (...values) => ({ run: async () => { rows.push(values); } }) }) } });
  const pc = { deserializeAttachment: () => ({ userId: 'u1', since: 1_800_000_000_000 }), send() {}, close: code => { closed = code; } };
  const push = lat => room.webSocketMessage(pc, JSON.stringify({ type: 'ingest', snapshot: { telemetry: { lat, lon: 8 } } }));
  for (let i = 0; i < 60; i += 1) { await push(47 + i / 1000); t.mock.timers.tick(5000); }
  assert.equal(room.snapshot.telemetry.lat, 47.059, 'every message updates the live flight');
  assert.equal(rows.length, 10, 'five minutes of flight: one public row per 30 s');
  assert.ok(rows[0].includes('u1'), 'under the signed-in account, never a name from the message');
  assert.equal(stored, 10);
  t.mock.timers.tick(60 * 60 * 1000);
  await push(50);
  assert.equal(closed, 4000);
  assert.notEqual(room.snapshot.telemetry.lat, 50, 'nothing is accepted after the hour');
});
