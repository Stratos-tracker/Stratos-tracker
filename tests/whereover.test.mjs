import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { whereOver } from '../app/js/lib/whereover.js';

globalThis.window = globalThis;
createRequire(import.meta.url)('../app/js/data/world.js');
const W = globalThis.STRATOS_WORLD;

test('land: country and continent', () => {
  assert.deepEqual(whereOver(W, 45.5, -73.6), { kind: 'land', country: 'Canada', continent: 'North America' });
  assert.equal(whereOver(W, 48.85, 2.35).country, 'France');
  assert.equal(whereOver(W, -23.5, 133).country, 'Australia');
});

test('water: oceans and seas', () => {
  assert.equal(whereOver(W, 52, -30).name, 'North Atlantic Ocean');
  assert.equal(whereOver(W, 30, -150).name, 'North Pacific Ocean');
  assert.equal(whereOver(W, -20, 75).name, 'Indian Ocean');
  assert.equal(whereOver(W, -30, -20).name, 'South Atlantic Ocean');
  assert.equal(whereOver(W, 36, 18).name, 'Mediterranean Sea');
  assert.equal(whereOver(W, 25, -90).name, 'Gulf of Mexico');
  assert.equal(whereOver(W, 80, 0).name, 'Arctic Ocean');
});

test('no position, no answer', () => {
  assert.equal(whereOver(W, NaN, 0), null);
});
