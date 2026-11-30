import test from 'node:test';
import assert from 'node:assert/strict';

test('App Store: install and remove are a flag on this device', async () => {
  const { install, uninstall, installedIds, STORE_APPS } = await import('../app/js/efb/store/catalog.js');
  const mem = new Map();
  const storage = { getItem: k => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, v) };
  assert.equal(STORE_APPS.length, 12);
  install('descent', storage); install('quiz', storage); install('nonsense', storage);
  assert.deepEqual([...installedIds(storage)].sort(), ['descent', 'quiz'], 'unknown ids are ignored');
  uninstall('descent', storage);
  assert.deepEqual([...installedIds(storage)], ['quiz']);
});

test('Descent Planner: 3-to-1 rule and the 3° path', async () => {
  const { todDistance, pathVs, profileAlt } = await import('../app/js/efb/store/descent.js');
  assert.equal(todDistance(35000, 3000, 10), 106);
  assert.equal(todDistance(35000, 3000, 0), 96);
  assert.equal(pathVs(300), 1590);
  assert.equal(profileAlt(10, 35000, 3000, 10), 3000);
  assert.equal(profileAlt(500, 35000, 3000, 10), 35000);
});

test('Holding Calculator: entry sectors and triple drift', async () => {
  const { holdingEntry, holdingWind } = await import('../app/js/efb/store/holding.js');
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
  const { runwayWinds } = await import('../app/js/efb/store/crosswind.js');
  const rows = runwayWinds([{ id: '16/34', lengthFt: 9000 }, { id: '09/27', lengthFt: 7000 }], 170, 20);
  assert.equal(rows[0].id, '16');
  assert.equal(rows[0].headwindKt, 20);
  assert.ok(rows.find(r => r.id === '34').headwindKt < 0, 'the opposite end is a tailwind');
});

test('Converter, Landing grades, Flight School and Career ranks', async () => {
  const { convert } = await import('../app/js/efb/store/converter.js');
  assert.equal(Math.round(convert({ a: 'kg', b: 'lb', f: 2.20462 }, 1000)), 2205);
  assert.equal(convert({ to: c => c * 9 / 5 + 32, from: f => (f - 32) * 5 / 9 }, 100), 212);
  const { grade } = await import('../app/js/efb/store/landings.js');
  assert.equal(grade(-45).label, 'Butter');
  assert.equal(grade(-500).label, 'Very hard');
  const { todaysSet, BANK } = await import('../app/js/efb/store/quiz.js');
  assert.ok(BANK.length >= 40);
  const set = todaysSet('2026-11-28');
  assert.equal(set.length, 10);
  assert.deepEqual(set, todaysSet('2026-11-28'), 'the same day gives the same questions');
  for (const q of set) assert.ok(q.answer >= 0 && q.answer < q.options.length);
  const { rankFor } = await import('../app/js/efb/store/career.js');
  assert.equal(rankFor(0), 'Second Officer');
  assert.equal(rankFor(260), 'Captain');
});

test('Phraseology speaks numbers the radio way', async () => {
  const { spokenRunway, spokenLevel, spokenDigits } = await import('../app/js/efb/store/phraseology.js');
  assert.equal(spokenRunway('21L'), 'two one left');
  assert.equal(spokenRunway('9'), 'zero niner');
  assert.equal(spokenLevel(35000), 'flight level three five zero');
  assert.equal(spokenDigits('4721'), 'four seven two one');
});
