import test from 'node:test';
import assert from 'node:assert/strict';
import { sunTimes, sunElevation } from '../app/js/lib/sun.js';

const near = (ms, iso, mins = 3) => assert.ok(Math.abs(ms - Date.parse(iso)) < mins * 60000, `${new Date(ms).toISOString()} vs ${iso}`);

test('Toronto in December: sunrise about 12:39Z, sunset about 21:42Z', () => {
  const s = sunTimes(Date.parse('2026-12-10T15:00:00Z'), 43.68, -79.63);
  near(s.rise, '2026-12-10T12:39:00Z', 4);
  near(s.set, '2026-12-10T21:42:00Z', 4);
});

test('London at the June solstice: sunrise about 03:43Z, sunset about 20:21Z', () => {
  const s = sunTimes(Date.parse('2026-06-21T12:00:00Z'), 51.47, -0.45);
  near(s.rise, '2026-06-21T03:43:00Z', 4);
  near(s.set, '2026-06-21T20:21:00Z', 4);
});

test('polar day and night', () => {
  assert.equal(sunTimes(Date.parse('2026-06-21T12:00:00Z'), 78.2, 15.6).polar, 'day');
  assert.equal(sunTimes(Date.parse('2026-12-21T12:00:00Z'), 78.2, 15.6).polar, 'night');
});

test('elevation is high at local noon and negative at midnight', () => {
  assert.ok(sunElevation(Date.parse('2026-06-21T12:00:00Z'), 51.47, 0) > 60);
  assert.ok(sunElevation(Date.parse('2026-06-21T00:00:00Z'), 51.47, 0) < -10);
});
