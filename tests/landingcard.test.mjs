import test from 'node:test';
import assert from 'node:assert/strict';
import { landingFacts } from '../app/js/landingcard.js';

const runway = { id: '25L/07R', threshold: '25L', farEnd: '07R', lengthFt: 11095, distanceFromThresholdFt: 1384 };
const flight = { depAirport: 'KSFO', arrAirport: 'KLAX', aircraft: 'A20N', registration: 'N123AB', callsign: 'UAL123', startTime: Date.UTC(2026, 11, 22, 12), landing: { vsFpm: -142, gsKt: 138.4, runway, classification: { key: 'smooth' } } };

test('the landing picture says what was recorded, without the callsign or registration', () => {
  const facts = landingFacts(flight);
  assert.equal(facts.rate, '\u2212142');
  assert.equal(facts.grade.label, 'Smooth');
  assert.equal(facts.route, 'KSFO to KLAX');
  assert.equal(facts.speed, '138 kt at touchdown');
  assert.deepEqual(facts.runway, { name: '25L', farEnd: '07R', length: 11095, at: 1384 });
  assert.doesNotMatch(JSON.stringify(facts), /UAL123|N123AB/);
});

test('a missing value is left out, never drawn as zero', () => {
  const old = landingFacts({ depAirport: 'LFPG', landingVS: -96.4 });
  assert.deepEqual([old.rate, old.speed, old.route, old.runway], ['\u221296', '', 'LFPG', null]);
  assert.equal(landingFacts({ ...flight, landing: { ...flight.landing, runway: { ...runway, distanceFromThresholdFt: null } } }).runway, null);
  assert.equal(landingFacts({ ...flight, landing: { ...flight.landing, runway: { ...runway, distanceFromThresholdFt: 12000 } } }).runway, null);
  assert.equal(landingFacts({ ...flight, landing: { ...flight.landing, classification: { key: 'unclassified' } } }).grade, null);
  for (const none of [null, {}, { landingVS: null }, { landing: { vsFpm: null } }]) assert.equal(landingFacts(none), null);
});
