import test from 'node:test';
import assert from 'node:assert/strict';
import { monthRange, leaderboardTables } from '../relay/worker/src/accounts.js';

test('month ranges are UTC calendar months and reject bad input', () => {
  assert.deepEqual(monthRange('2026-12'), { month: '2026-12', from: Date.UTC(2026, 11, 1), to: Date.UTC(2027, 0, 1) });
  assert.equal(monthRange('2026-13'), null);
  assert.equal(monthRange('Dec'), null);
  assert.equal(monthRange('', Date.UTC(2026, 1, 9)).month, '2026-02', 'empty means the current month');
});

test('leaderboard ranks hours, flights and the smoothest landing (closest to zero)', () => {
  const t = leaderboardTables([
    { pilot: 'ace', flights: 3, secs: 36000, nm: 2100.4, best_vs: -61 },
    { pilot: 'bob', flights: 9, secs: 18000, nm: 900, best_vs: -240 },
    { pilot: 'cat', flights: 1, secs: 50400, nm: 3400, best_vs: null },
  ]);
  assert.deepEqual(t.hours.map(x => x.pilot), ['cat', 'ace', 'bob']);
  assert.equal(t.hours[0].hours, 14);
  assert.deepEqual(t.flights.map(x => x.pilot), ['bob', 'ace', 'cat']);
  assert.deepEqual(t.smoothest.map(x => [x.pilot, x.bestVs]), [['ace', -61], ['bob', -240]], 'pilots without a landing are left out');
});
