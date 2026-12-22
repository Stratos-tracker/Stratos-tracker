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
  assert.equal(holdingEntry(90, 180), 'teardrop');
  assert.equal(holdingEntry(90, 290), 'parallel');
  assert.equal(holdingEntry(90, 0, false), 'teardrop', 'left turns mirror the sectors');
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
