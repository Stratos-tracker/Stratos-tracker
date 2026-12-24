import test from 'node:test';
import assert from 'node:assert/strict';

test('Descent Planner: 3-to-1 rule and the 3° path', async () => {
  const { todDistance, pathVs, profileAlt } = await import('../app/js/efb/tools.js');
  assert.equal(todDistance(35000, 3000, 10), 106);
  assert.equal(todDistance(35000, 3000, 0), 96);
  assert.equal(pathVs(300), 1590);
  assert.equal(profileAlt(10, 35000, 3000, 10), 3000);
  assert.equal(profileAlt(500, 35000, 3000, 10), 35000);
});

test('Holding Calculator: entry sectors and triple drift', async () => {
  const { holdingEntry, holdingWind } = await import('../app/js/efb/tools.js');
  assert.equal(holdingEntry(90, 90), 'direct', 'already on the inbound course');
  // Direct is 180° wide, parallel 110° and teardrop 70° (FAA AIM 5-3-8, ICAO Doc 8168).
  const wide = { direct: 0, parallel: 0, teardrop: 0 };
  for (let heading = 0; heading < 360; heading++) wide[holdingEntry(90, heading + 0.5)] += 1;
  assert.deepEqual(wide, { direct: 180, parallel: 110, teardrop: 70 });
  assert.equal(holdingEntry(90, 180), 'direct');
  assert.equal(holdingEntry(90, 220), 'teardrop');
  assert.equal(holdingEntry(90, 290), 'parallel');
  assert.equal(holdingEntry(90, 340), 'parallel');
  assert.equal(holdingEntry(90, 320, false), 'teardrop', 'left turns mirror the sectors');
  const w = holdingWind(360, 90, 20, 200); // wind from the right of a north inbound course
  assert.ok(w.inboundHdg > 0 && w.inboundHdg < 10, 'inbound heading turns into the wind');
  assert.ok(w.outboundHdg > 150 && w.outboundHdg < 180, 'outbound uses triple the correction, into the wind');
  assert.ok(holdingWind(360, 360, 30, 200).outSec < 60, 'a headwind inbound shortens the outbound leg');
});

test('Crosswind: every runway end, best first', async () => {
  const { runwayWinds } = await import('../app/js/efb/tools.js');
  const rows = runwayWinds([{ id: '16/34', lengthFt: 9000 }, { id: '09/27', lengthFt: 7000 }], 170, 20);
  assert.equal(rows[0].id, '16');
  assert.equal(rows[0].headwindKt, 20);
  assert.ok(rows.find(r => r.id === '34').headwindKt < 0, 'the opposite end is a tailwind');
  const [into, away] = ['26L', '08R'].map(id => runwayWinds([{ id: '08R/26L', trueHeading: 85 }], 240, 18, 29).find(end => end.id === id));
  assert.equal(into.course, 265, 'the surveyed heading beats the painted number');
  assert.equal(into.headwindKt, 16, 'a gust is no help down the runway');
  assert.ok(Math.abs(into.gustCrosswindKt) > Math.abs(into.crosswindKt));
  assert.equal(away.headwindKt, -26, 'but it counts as tailwind');
});

test('Runway drawing: surveyed where known, laid out from the numbers where not', async () => {
  const { runwayPlan } = await import('../app/js/efb/tools.js');
  const nice = runwayPlan({ rws: [['04L', '22R', 43.651798, 7.20404, 43.669498, 7.22851, 8622, 148], ['H1', 'H1', 43.6, 7.2, 43.61, 7.21, 100, 100]] });
  assert.equal(nice.exact, true);
  assert.deepEqual(nice.lines.map(line => line.id), ['04L/22R'], 'helipads are left out');
  assert.ok(Math.abs(nice.lines[0].trueHeading - 45) < 2);
  const { a, b } = nice.lines[0];
  assert.ok(b[0] > a[0] && b[1] < a[1], 'the far end is up and to the right');
  const guess = runwayPlan({ rw: ['16/34', '09/27'], len: [9000, 7000] });
  assert.equal(guess.exact, false);
  assert.equal(guess.lines.length, 2);
  assert.ok([nice, guess].every(plan => plan.lines.every(line => [...line.a, ...line.b].every(value => Math.abs(value) <= 101))));
  const boxed = runwayPlan({ rw: ['16/34', '09/27'], len: [9000, 7000] }, 100, 30).lines.flatMap(line => [line.a, line.b]);
  assert.ok(boxed.every(([x, y]) => Math.abs(x) <= 100.1 && Math.abs(y) <= 30.1), 'fits a low, wide box');
  assert.deepEqual(runwayPlan(null).lines, []);
});

test('The − and + keys land on round figures and stay in range', async () => {
  const { stepped, spread } = await import('../app/js/efb/tools.js');
  assert.equal(stepped(243, 5), 245);
  assert.equal(stepped(243, -5), 240);
  assert.equal(stepped(0.8, 0.01), 0.81);
  assert.equal(stepped(360, 10, { wrap: true }), 10);
  assert.equal(stepped(10, -10, { wrap: true }), 360);
  assert.equal(stepped(0, -5), 0);
  assert.equal(stepped(NaN, 10), 10);
  const labels = spread([100, 103, 200], 20);
  assert.ok(labels[1] - labels[0] >= 20 && labels[2] - labels[1] >= 20, 'labels do not overlap');
});

test('Converter turns values both ways', async () => {
  const { convert } = await import('../app/js/efb/tools.js');
  assert.equal(Math.round(convert({ a: 'kg', b: 'lb', f: 2.20462 }, 1000)), 2205);
  assert.equal(convert({ to: c => c * 9 / 5 + 32, from: f => (f - 32) * 5 / 9 }, 100), 212);
});

test('Phraseology speaks numbers the radio way', async () => {
  const { spokenRunway, spokenLevel, spokenDigits } = await import('../app/js/efb/online.js');
  assert.equal(spokenRunway('21L'), 'two one left');
  assert.equal(spokenRunway('9'), 'zero niner');
  assert.equal(spokenLevel(35000), 'flight level three five zero');
  assert.equal(spokenDigits('4721'), 'four seven two one');
});
