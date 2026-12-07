import test from 'node:test';
import assert from 'node:assert/strict';
import { publicLiveRow } from '../relay/worker/src/live.js';

test('the public Stratos traffic row keeps only map fields, cleaned', () => {
  const row = publicLiveRow({
    telemetry: { lat: 45.47, lon: -73.74, alt: 3200, gs: 180, hdg: 240, trk: 238, ias: 170 },
    aircraft: { icao: 'a20n', registration: 'C-FXYZ', name: 'My A320' },
    route: { dep: 'cyul', dest: 'kjfk', progress: 12 },
    callsign: 'aca123<script>',
  });
  assert.deepEqual(row, { callsign: 'ACA123SCRIPT', type: 'A20N', dep: 'CYUL', dest: 'KJFK', lat: 45.47, lon: -73.74, alt: 3200, gs: 180, hdg: 238 });
  assert.equal('registration' in row, false, 'the registration stays private');
});

test('a snapshot without a real position is not published', () => {
  assert.equal(publicLiveRow(null), null);
  assert.equal(publicLiveRow({ telemetry: { lat: null, lon: 10 } }), null);
  assert.equal(publicLiveRow({ telemetry: { lat: 95, lon: 10 } }), null);
});
