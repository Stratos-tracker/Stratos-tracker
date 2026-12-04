import test from 'node:test';
import assert from 'node:assert/strict';
import { shareData, encodeShare, decodeShare, discordMessage, setDiscordWebhook, postFlightToDiscord } from '../app/js/community.js';

const store = new Map();
globalThis.localStorage = { getItem: k => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: k => store.delete(k) };
globalThis.location = { origin: 'https://www.stratos-tracker.com' };

const t0 = Date.UTC(2026, 11, 3, 9);
const flight = {
  id: 'f1', depAirport: 'EGLL', arrAirport: 'KJFK', aircraft: 'A35K', registration: 'G-XWBA', callsign: 'BAW117',
  startTime: t0 - 6e5, takeoffTime: t0, landingTime: t0 + 7.8 * 36e5, distanceNm: 3010.4, maxAlt: 38000,
  landing: { vsFpm: -94 },
  track: Array.from({ length: 900 }, (_, i) => ({ lat: 51.47 - i * 0.012, lon: -0.46 - i * 0.081, alt: Math.min(38000, i * 400) })),
};

test('a share link round-trips the route and stats, downsampled', async () => {
  const data = shareData(flight);
  assert.ok(data.p.length <= 161 && data.p.length > 100, 'track is downsampled');
  assert.equal(data.du, 28080);
  const token = await encodeShare(data);
  assert.ok(token.length < 4000, `link stays short (${token.length})`);
  const back = await decodeShare(token);
  assert.equal(back.d, 'EGLL'); assert.equal(back.vs, -94); assert.deepEqual(back.p.at(-1), data.p.at(-1));
  await assert.rejects(decodeShare('bm90IGEgbGluaw'));
});

test('the Discord message names the route, time and landing', () => {
  const m = discordMessage(flight, 'https://x');
  assert.equal(m.embeds[0].title, 'BAW117 · EGLL → KJFK');
  const f = Object.fromEntries(m.embeds[0].fields.map(x => [x.name, x.value]));
  assert.equal(f['Flight time'], '7:48'); assert.equal(f.Landing, '-94 fpm · butter');
});

test('only real Discord webhooks are accepted, and a flight posts once', async () => {
  assert.throws(() => setDiscordWebhook('https://evil.example/api/webhooks/1/abc'));
  setDiscordWebhook('https://discord.com/api/webhooks/123/abc-DEF_9');
  const calls = [];
  const fetchImpl = async (url, init) => { calls.push([url, JSON.parse(init.body)]); return { ok: true }; };
  assert.equal(await postFlightToDiscord(flight, { fetchImpl }), true);
  assert.equal(await postFlightToDiscord(flight, { fetchImpl }), false, 'second time is skipped');
  assert.equal(calls.length, 1);
  assert.equal(await postFlightToDiscord({ ...flight, id: 'f2', landingTime: 0 }, { fetchImpl }), false, 'unfinished flights do not post');
});
