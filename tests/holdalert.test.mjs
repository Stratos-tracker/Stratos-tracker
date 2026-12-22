import test from 'node:test';
import assert from 'node:assert/strict';
import { holdAlert } from '../app/js/efb/groundchart.js';

test('the hold-short alert appears only near the next holding point on the route', () => {
  assert.equal(holdAlert([]), '');
  assert.equal(holdAlert([{ ref: '04L', alongM: 450 }]), '', 'too far away');
  assert.equal(holdAlert([{ ref: '04l', alongM: 143 }, { ref: '31R', alongM: 20 }]), 'HOLD SHORT 04L in 140 m', 'the first hold along the route, rounded');
  assert.equal(holdAlert([{ alongM: 4 }]), 'HOLD SHORT in 0 m');
});
