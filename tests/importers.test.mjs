import test from 'node:test';
import assert from 'node:assert/strict';
import { deflateRawSync } from 'node:zlib';
import {
  readFlightFile, readFlightFiles, flightsFromCsv, flightsFromJson, parseCsv, parseDate, parseDuration, detectSource,
} from '../app/js/lib/importers.js';

const VOLANTA = `Origin,Destination,DepartureTime,Duration,Airline,Callsign,FlightNumber,AircraftType,AircraftRegistration,Route,ArrivalTime,Distance,Fuel
EGLL,KBOS,2026-03-01T09:30:00Z,6:45,BAW,BAW117,BA117,B77W,G-STBA,DCT,2026-03-01T16:15:00Z,2980nm,42000
KJFK,KLAX,2026-03-02T14:00:00Z,5:50,DAL,DAL410,DAL410,A320,N410DA,"DCT JFK, DCT LAX",2026-03-02T19:50:00Z,2150,18000
`;

const ELEVATEX = `departure_airport,destination_airport,departure_time,duration_minutes,aircraft,tail,flight,distance
EGLL,EDDF,15/03/2026 08:20,1:05,A320,G-EUUU,BA902,355
KJFK,CYYZ,16/03/2026 18:05,95,B738,C-GEJW,AC881,295
`;

test('a Volanta CSV is read by column meaning, not position', () => {
  const flights = flightsFromCsv(VOLANTA, 'Volanta');
  assert.equal(flights.length, 2, 'both flights are kept');

  const first = flights[0];
  assert.equal(first.depAirport, 'EGLL');
  assert.equal(first.arrAirport, 'KBOS');
  assert.equal(first.aircraft, 'B77W');
  assert.equal(first.registration, 'G-STBA');
  assert.equal(first.callsign, 'BAW117');
  assert.equal(first.distanceNm, 2980);
  assert.equal(first.recordedBy, 'import');
  assert.equal(first.source, 'Volanta');
  assert.equal(first.startTime, Date.parse('2026-03-01T09:30:00Z'));
  assert.equal(first.endTime, Date.parse('2026-03-01T16:15:00Z'));
  assert.ok(!('landing' in first) && !('track' in first), 'nothing the export did not state is invented');
  assert.match(first.notes, /Imported from Volanta/);
});

test('an ELEVATEX flights CSV with its own headers and DD/MM/YYYY works', () => {
  const flights = flightsFromCsv(ELEVATEX, 'ELEVATEX');
  assert.equal(flights.length, 2);
  assert.equal(flights[0].depAirport, 'EGLL');
  assert.equal(flights[0].arrAirport, 'EDDF');
  assert.equal(flights[0].startTime, Date.UTC(2026, 2, 15, 8, 20), 'day-first dates are read as written');
  assert.equal(flights[0].endTime - flights[0].startTime, 65 * 60000, 'a clock duration fills the end time');
  assert.equal(flights[1].distanceNm, 295);
});

test('quoted fields keep their commas and empty rows are ignored', () => {
  const flights = flightsFromCsv(VOLANTA, 'Volanta');
  assert.match(flights[1].notes, /DCT JFK, DCT LAX/, 'the quoted route survives');
  assert.equal(parseCsv('a,b\n"x, y",z\n').length, 2);
  const rows = parseCsv('Origin,Destination\nEGLL,KBOS\n\n,\n');
  const kept = flightsFromCsv('Origin,Destination\nEGLL,KBOS\n,\n', 'Volanta');
  assert.equal(rows.length, 2, 'a blank line and an all-empty row are dropped');
  assert.equal(kept.length, 1, 'a row with no airport is not turned into a flight');
});

test('a Volanta-style JSON export is read too', () => {
  const flights = flightsFromJson(JSON.stringify({
    flights: [
      { origin: { icao: 'KJFK' }, destination: { icao: 'KLAX' }, departureTime: '2026-04-02T10:00:00Z', duration: '5h 40m', aircraft: 'A320', callsign: 'DAL410' },
      { origin: 'EGPH', destination: 'EGLL', departureTime: '2026-04-03T07:00:00Z', arrivalTime: '2026-04-03T08:15:00Z', aircraft: 'A21N' },
    ],
  }), 'Volanta');
  assert.equal(flights.length, 2);
  assert.equal(flights[0].depAirport, 'KJFK');
  assert.equal(flights[0].arrAirport, 'KLAX');
  assert.equal(flights[0].endTime - flights[0].startTime, 340 * 60000, 'an hours-and-minutes duration is understood');
  assert.equal(flights[1].arrAirport, 'EGLL');
});

test('re-importing the same export produces the same record ids', () => {
  const a = flightsFromCsv(VOLANTA, 'Volanta');
  const b = flightsFromCsv(VOLANTA, 'Volanta');
  assert.deepEqual(a.map(f => f.id), b.map(f => f.id), 'ids are stable, so a second import merges instead of duplicating');
  assert.notEqual(a[0].id, a[1].id);
});

test('duration, distance units, dates and source naming are understood honestly', () => {
  assert.equal(parseDuration('6:45'), 405);
  assert.equal(parseDuration('1:05:30'), 66);
  assert.equal(parseDuration('95'), 95);
  assert.equal(parseDuration('2h 10m'), 130);
  assert.equal(parseDuration(''), null);
  assert.equal(parseDate('2026-03-01T09:30:00Z'), Date.parse('2026-03-01T09:30:00Z'));
  assert.equal(parseDate('15/03/2026 08:20'), Date.UTC(2026, 2, 15, 8, 20));
  assert.equal(parseDate('not a date'), null);
  const km = flightsFromCsv('Origin,Destination,DepartureTime,Distance\nEGLL,KBOS,2026-03-01T09:30:00Z,5500 km\n', 'Volanta');
  assert.equal(km[0].distanceNm, 2970, 'kilometres are converted to nautical miles');
  assert.equal(detectSource('volanta-flights.csv'), 'Volanta');
  assert.equal(detectSource('ELEVATEX_flights.csv'), 'ELEVATEX');
  assert.equal(detectSource('flights.csv'), 'flight log');
});

test('a file that cannot be a flight log says so instead of importing nothing quietly', () => {
  assert.throws(() => flightsFromCsv('Name,Age\nAlice,30\n', 'Volanta'), /no origin or destination column/);
  assert.throws(() => flightsFromJson('not json', 'Volanta'), /not valid JSON/);
  assert.throws(() => flightsFromJson('{"profile":{}}', 'Volanta'), /No flight list/);
  assert.equal(readFlightFile('Volanta.csv', VOLANTA).length, 2);
  assert.equal(readFlightFile('export.json', '{"flights":[{"origin":"EGLL","destination":"KBOS"}]}').length, 1);
});

/* A Volanta account export, made up but shaped like the real one. */
const point = (minute, ground, alt = 30000) => ({
  'north.south': `45° 30' ${minute}.00" N`, 'east.west': `73° 30' ${minute}.00" W`, time: `2026-05-01T10:${String(minute).padStart(2, '0')}:00.000Z`,
  'is.on.ground': ground, altitude: alt, 'ground.speed': 440.4, 'vertical.speed': -10.2, 'height.agl': 29000, 'heading.true': -90,
});
const volanta = (id, state, extra = {}) => ({
  id, 'flight.state': state, 'source.icao': 'CYUL', 'target.icao': 'KJFK', 'aircraft.icao': 'A320', 'tail.number': 'C-TEST', callsign: 'TST1',
  'flight.distance': 290.4, 'is.diverted': false, divert: { icaoCode: 'KBOS' }, 'flight.path': [], 'event.list': [], ...extra,
});
const FLOWN = volanta('aaa', 'Completed', {
  'block.off.time': '2026-05-01T10:00:00.000', 'on.blocks.time': '2026-05-01T10:30:00.000', 'air.time': 900,
  'flight.path': [point(1, true, 100), point(5, false), point(25, false), point(28, true, 20)],
  'event.list': [
    { rate: 1, time: '2026-05-01T10:02:00.0' },
    { landingRate: -900, time: '2026-05-01T10:10:00.0' },
    { landingRate: -180, groundSpeed: 130, latitude: 40.6, longitude: -73.7, time: '2026-05-01T10:25:30.0' },
    { landingRate: -210, groundSpeed: 128, latitude: 40.6, longitude: -73.7, time: '2026-05-01T10:25:33.0' },
    { landingRate: 40, time: '2026-05-01T10:25:35.0' },
  ],
});

function zip(files, { stored = false } = {}) {
  const local = [], central = [];
  let offset = 0;
  for (const [name, content] of Object.entries(files)) {
    const label = Buffer.from(name), body = stored ? Buffer.from(content) : deflateRawSync(Buffer.from(content));
    const head = Buffer.alloc(30), dir = Buffer.alloc(46);
    head.writeUInt32LE(0x04034b50); head.writeUInt16LE(label.length, 26);
    dir.writeUInt32LE(0x02014b50); dir.writeUInt16LE(stored ? 0 : 8, 10); dir.writeUInt32LE(body.length, 20); dir.writeUInt16LE(label.length, 28); dir.writeUInt32LE(offset, 42);
    local.push(head, label, body); central.push(dir, label); offset += 30 + label.length + body.length;
  }
  const end = Buffer.alloc(22), directory = Buffer.concat(central);
  end.writeUInt32LE(0x06054b50); end.writeUInt16LE(Object.keys(files).length, 10); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...local, directory, end]);
}
const EXPORT = {
  'volanta-export/account.json': '{"email":"x"}',
  'volanta-export/flights/aaa.json': JSON.stringify(FLOWN),
  'volanta-export/flights/bbb.json': JSON.stringify(volanta('bbb', 'Cancelled', { 'flight.path': [point(5, false), point(9, false)] })),
  'volanta-export/flights/ccc.json': JSON.stringify(volanta('ccc', 'TimedOut')),
};

test('the zip Volanta gives you is read as it is, with hours, landing and track', async () => {
  const { flights, files, empty } = await readFlightFiles([new File([zip(EXPORT)], '01a268a0-2026-12-12.zip')]);
  assert.equal(files, 3, 'only the flights are opened, not the account');
  assert.equal(empty, 1, 'a plan that never took off is left out and counted');
  const [flown, cut] = flights;
  assert.equal(flown.id, 'import-volanta-aaa');
  assert.equal(flown.source, 'Volanta', 'whatever the file is called');
  assert.deepEqual([flown.depAirport, flown.arrAirport, flown.aircraft, flown.registration, flown.distanceNm], ['CYUL', 'KJFK', 'A320', 'C-TEST', 290]);
  assert.equal(flown.complete, true);
  assert.equal(flown.takeoffTime, Date.UTC(2026, 4, 1, 10, 5));
  assert.equal(flown.landingTime - flown.takeoffTime, 900000, 'the hours are the air time Volanta states');
  assert.equal(flown.landing.vsFpm, -210, 'the hardest touch of the final landing, not the touch and go');
  assert.equal(flown.maxAlt, 30000);
  assert.equal(flown.track.length, 4);
  assert.deepEqual(flown.track[1], { lat: 45.50139, lon: -73.50139, t: Date.UTC(2026, 4, 1, 10, 5), alt: 30000, gs: 440, vs: -10, agl: 29000, hdg: 270 });
  assert.equal(cut.complete, false, 'a flight that was really flown but never finished is kept as unfinished');
  assert.equal(cut.incomplete, true);
  assert.ok(!('landingTime' in cut), 'and it claims no landing');
});

test('flights can also be chosen one by one, or as a zip inside a zip', async () => {
  const one = new File([JSON.stringify(FLOWN)], 'aaa.json');
  assert.equal((await readFlightFiles([one, new File([VOLANTA], 'volanta.csv')])).flights.length, 3);
  const inner = zip({ 'flights/aaa.json': JSON.stringify(FLOWN) });
  assert.equal((await readFlightFiles([new File([zip({ 'flights.zip': inner }, { stored: true })], 'x.zip')])).flights.length, 1);
  await assert.rejects(readFlightFiles([new File([zip(EXPORT).subarray(0, 300)], 'x.zip')]), /damaged/);
  await assert.rejects(readFlightFiles([new File(['{"email":"x"}'], 'account.json')]), /No flight list/);
});

test('a CSV flight counts in the logbook, and a long track still fits the account', async () => {
  const [flight] = flightsFromCsv(VOLANTA, 'Volanta');
  assert.equal(flight.complete, true);
  assert.equal(flight.landingTime - flight.takeoffTime, 405 * 60000);
  const path = Array.from({ length: 4000 }, (_, i) => ({ ...point(5, false), time: new Date(Date.UTC(2026, 4, 1) + i * 1000).toISOString() }));
  const [long] = flightsFromJson(JSON.stringify({ ...FLOWN, 'flight.path': path }));
  assert.ok(JSON.stringify(long).length < 110 * 1024, 'the server skips a flight over 110 KB');
});
