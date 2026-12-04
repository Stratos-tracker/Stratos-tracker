import test from 'node:test';
import assert from 'node:assert/strict';
import { fbCell, buildTable } from '../api/winds.js';
import { parseWindsAloft } from '../app/js/lib/windsaloft.js';

test('FB cells encode light, normal, 100+ kt winds and both temperature styles', () => {
  assert.equal(fbCell(270, 3, null, null), '9900');
  assert.equal(fbCell(274, 45, -12, 'signed'), '2745-12');
  assert.equal(fbCell(250, 135, -48, 'negative'), '753548');
  assert.equal(fbCell(2, 20, 4, 'signed'), '3620+04', 'north is 36, never 00');
});

test('a table built from Open-Meteo data parses with the app’s own FB decoder', () => {
  const now = new Date(Date.UTC(2026, 11, 3, 12));
  const time = Array.from({ length: 30 }, (_, i) => new Date(now.getTime() + i * 36e5).toISOString().slice(0, 16));
  const hourly = { time };
  for (const lv of [900, 800, 700, 650, 500, 400, 300, 250, 200]) {
    hourly[`wind_speed_${lv}hPa`] = time.map(() => 60 + lv / 20);
    hourly[`wind_direction_${lv}hPa`] = time.map(() => 260);
    hourly[`temperature_${lv}hPa`] = time.map(() => 15 - (1000 - lv) / 10);
  }
  const text = buildTable([{ hourly }, { hourly }], '06', now);
  const parsed = parseWindsAloft(text, now.getTime() + 3 * 36e5);
  assert.ok(parsed.stations.BOS && parsed.stations.JFK, 'stations decode');
  const fl300 = parsed.stations.JFK.find(l => l.ft == 30000);
  assert.equal(fl300.dirDeg, 260);
  assert.equal(fl300.speedKt, 75);
  assert.equal(fl300.tempC, -55);
});
