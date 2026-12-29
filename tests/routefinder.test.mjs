import test from 'node:test';
import assert from 'node:assert/strict';
import {
  parkedAt, standAt, standQuery,
  parseCallsign, cruiseKt, blockMinutes, matchesDuration, fromAdsbdb, candidatesFrom, simbriefUrl, findRoutes,
} from '../app/js/lib/routefinder.js';

// Real adsbdb shape (BAW117, trimmed).
const BAW117 = { response: { flightroute: {
  callsign: 'BAW117', airline: { name: 'British Airways', icao: 'BAW' },
  origin: { icao_code: 'EGLL', iata_code: 'LHR', name: 'London Heathrow Airport', municipality: 'London', country_iso_name: 'GB', latitude: 51.4706, longitude: -0.46194 },
  destination: { icao_code: 'KJFK', iata_code: 'JFK', name: 'John F Kennedy International Airport', municipality: 'New York', country_iso_name: 'US', latitude: 40.6398, longitude: -73.7789 },
} } };

test('only airline callsigns are route candidates', () => {
  assert.deepEqual(parseCallsign(' baw117 '), { callsign: 'BAW117', airline: 'BAW', number: '117' });
  assert.deepEqual(parseCallsign('EZY45LP'), { callsign: 'EZY45LP', airline: 'EZY', number: '45LP' });
  assert.equal(parseCallsign('N413FR'), null, 'a registration is not an airline flight');
  assert.equal(parseCallsign('GABCD'), null);
  assert.equal(parseCallsign(''), null);
});

test('block time grows with distance and depends on the aircraft class', () => {
  assert.equal(cruiseKt('AT76'), 270);
  assert.equal(cruiseKt('E75L'), 420);
  assert.equal(cruiseKt('B77W'), 485);
  assert.equal(cruiseKt('A20N'), 450);
  assert.equal(blockMinutes(450, 'A20N'), 85);
  assert.ok(blockMinutes(450, 'AT76') > blockMinutes(450, 'A20N'));
  assert.ok(matchesDuration(85, '60-120'));
  assert.ok(!matchesDuration(85, '-60'));
  assert.ok(matchesDuration(600, '480-') && matchesDuration(600, '-'));
});

test('adsbdb routes become airports with coordinates; broken ones are dropped', () => {
  const r = fromAdsbdb(BAW117);
  assert.equal(r.airlineName, 'British Airways');
  assert.equal(r.origin.icao, 'EGLL');
  assert.equal(r.destination.city, 'New York');
  assert.equal(fromAdsbdb({ response: 'unknown callsign' }), null);
  assert.equal(fromAdsbdb({ response: { flightroute: { ...BAW117.response.flightroute, destination: BAW117.response.flightroute.origin } } }), null, 'a round trip to itself is not a route');
});

test('candidates are airline flights, de-duplicated and filtered by airline', () => {
  const payloads = [
    { ac: [{ flight: 'BAW117  ', t: 'B77W', r: 'G-STBA' }, { flight: 'N413FR', t: 'A20N' }, { flight: 'DLH400', t: 'B748' }] },
    { ac: [{ flight: 'BAW117', t: 'B77W' }] },
    null,
  ];
  assert.deepEqual(candidatesFrom(payloads).map(c => c.callsign), ['BAW117', 'DLH400']);
  assert.deepEqual(candidatesFrom(payloads, { airline: 'dlh' }).map(c => c.callsign), ['DLH400']);
});

test('the SimBrief uplink carries callsign, type and both airports', () => {
  const url = new URL(simbriefUrl({ airline: 'BAW', number: '117', type: 'B77W', origin: { icao: 'EGLL' }, destination: { icao: 'KJFK' } }));
  assert.equal(url.origin + url.pathname, 'https://dispatch.simbrief.com/options/custom');
  assert.deepEqual(Object.fromEntries(url.searchParams), { airline: 'BAW', fltnum: '117', type: 'B77W', orig: 'EGLL', dest: 'KJFK' });
});

test('a search returns matching real flights and honours the flight-time filter', async () => {
  const fetchTraffic = async url => (url.endsWith('/B77W') ? { ac: [{ flight: 'BAW117', t: 'B77W' }, { flight: 'BAW5', t: 'B77W' }] } : { ac: [] });
  const fetchRoute = async cs => (cs === 'BAW117' ? BAW117 : { response: 'unknown callsign' });
  const long = await findRoutes({ type: 'B77W', duration: '240-480', fetchTraffic, fetchRoute });
  assert.equal(long.results.length, 1);
  assert.equal(long.results[0].callsign, 'BAW117');
  assert.ok(long.results[0].distanceNm > 2900 && long.results[0].distanceNm < 3000, `${long.results[0].distanceNm} nm`);
  const short = await findRoutes({ type: 'B77W', duration: '-60', fetchTraffic, fetchRoute });
  assert.equal(short.results.length, 0);
  await assert.rejects(findRoutes({ type: 'B77W', fetchTraffic: async () => { throw new Error('down'); }, fetchRoute }), /unavailable/);
});

test('a refused live request is retried once, and a failed route lookup is tried again later', async () => {
  let trafficCalls = 0;
  const fetchTraffic = async () => { trafficCalls += 1; if (trafficCalls === 1) throw new Error('429'); return { ac: [{ flight: 'BAW777', t: 'B77W' }] }; };
  let routeCalls = 0;
  const fetchRoute = async () => { routeCalls += 1; if (routeCalls === 1) throw new Error('503'); return BAW117; };
  const first = await findRoutes({ type: 'B77W', fetchTraffic, fetchRoute });
  assert.equal(trafficCalls, 2, 'the refused request was retried');
  assert.equal(first.results.length, 0, 'the lookup failed this time');
  const second = await findRoutes({ type: 'B77W', fetchTraffic, fetchRoute });
  assert.equal(second.results.length, 1, 'the failure was not remembered as "no route"');
  assert.equal(routeCalls, 2);
});

test('VRS route files become legs; multi-stop flights split, junk dropped', async () => {
  const { parseVrsRoutes, parseVrsAirports, typeCanFly } = await import('../app/js/lib/routefinder.js');
  const legs = parseVrsRoutes('﻿Callsign,Code,Number,AirlineCode,AirportCodes\r\nBAW1,BAW,1,BAW,EGLL-KJFK\r\nQFA1,QFA,1,QFA,YSSY-WSSS-EGLL\r\nN123,,,,KJFK-KBOS\r\n');
  assert.deepEqual(legs.map(l => `${l.callsign} ${l.from}-${l.to}`), ['BAW1 EGLL-KJFK', 'QFA1 YSSY-WSSS', 'QFA1 WSSS-EGLL']);
  const apts = parseVrsAirports('Code,Name,ICAO,IATA,Location,CountryISO2,Latitude,Longitude,AltitudeFeet\nEGLL,Heathrow,EGLL,LHR,London,GB,51.4706,-0.4619,83\nXX,bad,,,,,,,\n');
  assert.equal(apts.get('EGLL').city, 'London');
  assert.equal(apts.size, 1);
  assert.ok(typeCanFly('', 9000) && typeCanFly('A388', 4500) && !typeCanFly('A388', 300) && !typeCanFly('AT76', 2000));
});

test('an all-flights search filters by departure and arrival without live traffic', async () => {
  const { findAllRoutes } = await import('../app/js/lib/routefinder.js');
  const files = {
    'BAW-all.csv': 'h\nBAW1,BAW,1,BAW,EGLL-KJFK\nBAW2,BAW,2,BAW,KJFK-EGLL\nBAW3,BAW,3,BAW,EGLL-LFPG\n',
    'EG.csv': 'h\nEGLL,Heathrow,EGLL,LHR,London,GB,51.47,-0.46,83\n',
    'KJ.csv': 'h\nKJFK,JFK,KJFK,JFK,New York,US,40.64,-73.78,13\n',
    'LF.csv': 'h\nLFPG,CDG,LFPG,CDG,Paris,FR,49.01,2.55,392\n',
  };
  const fetchText = async url => files[url.split('/').pop()] ?? null;
  const { results } = await findAllRoutes({ airline: 'BAW', from: 'EGLL', fetchText });
  assert.deepEqual(results.map(r => r.callsign).sort(), ['BAW1', 'BAW3']);
  const long = await findAllRoutes({ airline: 'BAW', from: 'EGLL', duration: '240-480', fetchText });
  assert.deepEqual(long.results.map(r => `${r.origin.icao}-${r.destination.icao}`), ['EGLL-KJFK']);
});

test('a big airline whose routes are split by first digit is still found', async () => {
  const { findAllRoutes } = await import('../app/js/lib/routefinder.js');
  const files = {
    'RYR-1.csv': 'h\nRYR12,RYR,12,RYR,EIDW-EPWA\n', 'RYR-8.csv': 'h\nRYR81,RYR,81,RYR,EPWA-EIDW\n',
    'EI.csv': 'h\nEIDW,Dublin,EIDW,DUB,Dublin,IE,53.42,-6.27,242\n', 'EP.csv': 'h\nEPWA,Chopin,EPWA,WAW,Warsaw,PL,52.17,20.97,362\n',
  };
  const { results } = await findAllRoutes({ airline: 'RYR', fetchText: async url => files[url.split('/').pop()] ?? null });
  assert.deepEqual(results.map(r => r.callsign).sort(), ['RYR12', 'RYR81']);
});

test('a live feed that never answers does not hold up the flights', async () => {
  const { findAllRoutes } = await import('../app/js/lib/routefinder.js');
  const files = {
    'DLH-all.csv': 'h\nDLH400,DLH,400,DLH,EDDF-KJFK\n',
    'ED.csv': 'h\nEDDF,Frankfurt,EDDF,FRA,Frankfurt,DE,50.03,8.57,364\n',
    'KJ.csv': 'h\nKJFK,JFK,KJFK,JFK,New York,US,40.64,-73.78,13\n',
  };
  const started = Date.now();
  const { results } = await findAllRoutes({ airline: 'DLH', fetchText: async url => files[url.split('/').pop()] ?? null, fetchTraffic: () => new Promise(() => {}) });
  assert.deepEqual(results.map(r => [r.callsign, r.type, r.typical]), [['DLH400', 'A359', true]], 'the usual aircraft stands in');
  assert.ok(Date.now() - started < 3000, `${Date.now() - started} ms`);
});

test('flights are told of as they are found, and a second search brings new ones', async () => {
  const { findAllRoutes } = await import('../app/js/lib/routefinder.js');
  const rows = Array.from({ length: 30 }, (_, i) => `TST${i + 1},TST,${i + 1},TST,ENXX-${['LZAA', 'LZBB', 'LZCC'][i % 3]}`).join('\n');
  const files = { 'TST-all.csv': `h\n${rows}\n`, 'EN.csv': 'h\nX,X,ENXX,,X,GB,51,0,0\n', 'LZ.csv': 'h\nA,A,LZAA,,A,SK,48,17,0\nB,B,LZBB,,B,SK,49,20,0\nC,C,LZCC,,C,SK,47,19,0\n' };
  const seen = [], fetchText = async url => files[url.split('/').pop()] ?? null;
  const { results } = await findAllRoutes({ airline: 'TST', fetchText, onFound: f => seen.push(f.callsign) });
  assert.equal(results.length, 12);
  assert.deepEqual(seen, results.map(f => f.callsign));
  assert.equal(new Set(results.slice(0, 3).map(f => f.destination.icao)).size, 3, 'different places before repeats');
  const more = await findAllRoutes({ airline: 'TST', skip: seen, fetchText });
  assert.equal(more.results.length, 12);
  assert.ok(more.results.every(f => !seen.includes(f.callsign)));
});

test('a search with nothing chosen mixes airlines', async () => {
  const { findAllRoutes } = await import('../app/js/lib/routefinder.js');
  const fetchText = async url => {
    const [, airline] = /([A-Z]{3})-all\.csv$/.exec(url) || [];
    if (airline) return `h\n${Array.from({ length: 40 }, (_, i) => `${airline}${i + 1},${airline},${i + 1},${airline},EHAA-E${'BDFGH'[i % 5]}${'ABCDEFGH'[i % 8]}A`).join('\n')}`;
    const [, prefix] = /\/([A-Z]{2})\.csv$/.exec(url) || [];
    return prefix ? `h\n${[...'ABCDEFGH'].map((c, i) => `x,x,${prefix}${c}A,,x,XX,${45 + i},${5 + i},0`).join('\n')}` : null;
  };
  const { results } = await findAllRoutes({ fetchText });
  const by = {};
  results.forEach(f => { by[f.airline] = (by[f.airline] || 0) + 1; });
  assert.equal(results.length, 12);
  assert.ok(Object.keys(by).length >= 4 && Math.max(...Object.values(by)) <= 4, JSON.stringify(by));
});

test('region and kind of flight narrow the legs and the airlines', async () => {
  const { legFilter, airlinesFor } = await import('../app/js/lib/routefinder.js');
  const { CARRIERS, KINDS, regionOf } = await import('../app/js/data/carriers.js');
  assert.deepEqual(['EGLL', 'KJFK', 'PANC', 'PHNL', 'MMMX', 'SBGR', 'OMDB', 'OPKC', 'LLBG', 'FACT', 'RJTT', 'UUEE', 'YSSY', 'GCTS'].map(regionOf),
    ['eu', 'na', 'na', 'oc', 'la', 'la', 'me', 'as', 'me', 'af', 'as', 'eu', 'oc', 'eu']);
  const island = legFilter({ kind: 'island', region: 'eu' });
  assert.ok(island('EGLL', 'LPMA') && island('LPMA', 'EGLL') && !island('EGLL', 'LFPG') && !island('KJFK', 'LPMA'));
  const cargo = KINDS.find(k => k.id === 'cargo').airlines;
  assert.deepEqual([...airlinesFor({ kind: 'cargo' })].sort(), [...cargo].sort());
  assert.equal(CARRIERS.get(airlinesFor({ from: 'YSSY' })[0]).region, 'oc', 'local airlines are read first');
  assert.ok(airlinesFor({ type: 'A388' }).every(a => CARRIERS.get(a).types.includes('A388')));
  for (const k of KINDS) for (const a of k.airlines || []) assert.ok(CARRIERS.has(a), a);
  for (const c of CARRIERS.values()) assert.ok(c.types.length >= 2 && c.name && c.types.every(t => /^[A-Z0-9]{3,4}$/.test(t)) && c.bases.length && c.bases.every(a => /^[A-Z]{4}$/.test(a)), c.icao);
});

test('fictional flights are marked, flyable and keep to the filters', async () => {
  const { inventRoutes, typeCanFly } = await import('../app/js/lib/routefinder.js');
  const offline = async () => { throw new Error('offline'); };
  const any = await inventRoutes({ fetchText: offline });
  assert.equal(any.results.length, 12, 'needs no connection');
  assert.ok(any.results.every(f => f.fictional && typeCanFly(f.type, f.distanceNm) && parseCallsign(f.callsign)));
  const { CARRIERS } = await import('../app/js/data/carriers.js');
  assert.ok(any.results.every(f => [f.origin.icao, f.destination.icao].some(a => CARRIERS.get(f.airline).bases.includes(a))), 'from or to a base of the airline');
  const pair = await inventRoutes({ from: 'EGLL', to: 'KJFK', fetchText: offline });
  assert.ok(pair.results.length > 1 && new Set(pair.results.map(f => f.airline)).size === pair.results.length, 'several airlines on a chosen pair');
  const chosen = await inventRoutes({ airline: 'RYR', from: 'EGLL', duration: '120-240', fetchText: offline });
  assert.ok(chosen.results.length > 0 && chosen.results.every(f => f.airline === 'RYR' && f.origin.icao === 'EGLL' && f.blockMinutes >= 120 && f.blockMinutes <= 240));
  assert.ok((await inventRoutes({ type: 'A388', fetchText: offline })).results.every(f => f.type === 'A388'));
  assert.equal((await inventRoutes({ from: 'ZZZZ', fetchText: offline })).results.length, 0);
});

test('every route gets an aircraft: seen today exactly, else the airline\'s typical type', async () => {
  const { typeIndex, typeForLeg } = await import('../app/js/lib/routefinder.js');
  const index = typeIndex([{ ac: [
    { flight: 'BAW117', t: 'B77W' }, { flight: 'BAW1326', t: 'A320' }, { flight: 'BAW1444', t: 'A320' }, { flight: 'BAW15', t: 'A388' },
  ] }]);
  assert.deepEqual(typeForLeg({ callsign: 'BAW117', airline: 'BAW' }, 3000, index), { type: 'B77W', typical: false });
  assert.deepEqual(typeForLeg({ callsign: 'BAW900', airline: 'BAW' }, 500, index), { type: 'A320', typical: true });
  assert.equal(typeForLeg({ callsign: 'BAW901', airline: 'BAW' }, 4500, index).type, 'B77W', 'long haul takes the usual widebody');
  const other = typeIndex([{ ac: [{ flight: 'VIR1', t: 'B789' }, { flight: 'VIR2', t: 'A339' }, { flight: 'VIR3', t: 'B789' }] }]);
  assert.equal(typeForLeg({ callsign: 'VIR9', airline: 'VIR' }, 4000, other).type, 'B789', 'other airlines use the live fleet of today');
  assert.equal(typeForLeg({ callsign: 'BAW117', airline: 'BAW' }, 3000, index, 'A388'), null, 'a chosen type must match what was seen');
  assert.deepEqual(typeForLeg({ callsign: 'BAW902', airline: 'BAW' }, 6000, index, 'A388'), { type: 'A388', typical: true });
  const night = typeIndex([{ ac: [{ flight: 'BAW117', t: 'B77W' }] }]);
  assert.deepEqual(typeForLeg({ callsign: 'BAW900', airline: 'BAW' }, 500, night, 'A320'), { type: 'A320', typical: true }, 'its usual short-haul type, though none is in the air');
  assert.equal(typeForLeg({ callsign: 'BAW900', airline: 'BAW' }, 500, night, 'B738'), null, 'a type it does not fly');
  assert.equal(typeForLeg({ callsign: 'XYZ1', airline: 'XYZ' }, 500, null).type, 'A320', 'an unknown airline gets a generic type');
  assert.equal(typeForLeg({ callsign: 'UAE1', airline: 'UAE' }, 6000, null).type, 'A388');
});

// Real geometry: JetBlue's JFK stand 521, where JBU225 was parked during testing.
const JFK = { icao: 'KJFK', lat: 40.6398, lon: -73.7789 };
const TPA = { icao: 'KTPA', lat: 27.9755, lon: -82.5332 };

test('a stopped aircraft is parked at the end of its route it is standing at', () => {
  const flight = { onGround: true, gs: 0, lat: 40.64633, lon: -73.775082, origin: JFK, destination: TPA };
  assert.equal(parkedAt(flight), 'origin', 'still at the departure gate');
  assert.equal(parkedAt({ ...flight, origin: TPA, destination: JFK }), 'destination', 'just arrived');
  assert.equal(parkedAt({ ...flight, gs: 18 }), null, 'taxiing is not parked');
  assert.equal(parkedAt({ ...flight, onGround: false }), null, 'airborne is not parked');
  assert.equal(parkedAt({ ...flight, lat: 41.5 }), null, 'on the ground somewhere else');
});

test('the stand is the labelled one under the aircraft, or none', () => {
  const entries = [
    ['parking_position', '521', [[40.646, -73.7754]]],
    ['gate', '21', [[40.6461, -73.7752]]],
    ['parking_position', '', [[40.64633, -73.775082]]],      // unlabelled: never a stand
    ['parking_position', 'H2', [[40.6419, -73.7739], [40.6420, -73.7738]]], // a way: its centre
  ];
  const at = { lat: 40.64633, lon: -73.775082 };
  const stand = standAt(entries, at);
  assert.equal(stand.ref, '521', 'a parking position beats a nearby gate');
  assert.equal(stand.kind, 'parking_position');
  assert.ok(stand.metres > 0 && stand.metres <= 60, 'and the distance is reported');
  assert.equal(standAt([entries[1]], at).kind, 'gate', 'a gate when no stand is charted');
  assert.equal(standAt(entries, { lat: 40.6309, lon: -73.7733 }), null, 'nothing within 60 m: no stand is guessed');
  assert.equal(standAt(entries, { lat: 40.64195, lon: -73.77385 }).ref, 'H2');
  assert.equal(standAt(null, at), null);
  assert.match(standQuery(40.6398, -73.7789), /parking_position\|gate[\s\S]*\["ref"\]/, 'only labelled stands are asked for');
});

test('LHBP: an aircraft on remote stand R275 is on R275, never the bus gate A18 beside it', () => {
  // OpenStreetMap at Budapest: remote stands R274-R276 (nodes and outlines) next to terminal gates A16-A19.
  const R275 = [[47.434473, 19.265285], [47.434213, 19.265705], [47.434622, 19.266241], [47.434875, 19.265855], [47.434473, 19.265285]];
  const gates = [['gate', 'A16', [[47.434445, 19.265008]]], ['gate', 'A17', [[47.434049, 19.264836]]],
    ['gate', 'A18', [[47.434187, 19.265422]]], ['gate', 'A19', [[47.434085, 19.265101]]]];
  const lhbp = [...gates,
    ['parking_position', 'R274', [[47.434648, 19.265121]]], ['parking_position', 'R275', [[47.434399, 19.265561]]],
    ['parking_position', 'R276', [[47.434105, 19.266033]]], ['parking_position', 'R275', R275]];
  assert.equal(standAt(lhbp, { lat: 47.43460, lon: 19.26600 }).ref, 'R275', 'deep inside the stand outline');
  assert.equal(standAt(lhbp, { lat: 47.43460, lon: 19.26600 }).metres, 0);
  assert.equal(standAt(lhbp, { lat: 47.43442, lon: 19.26554 }).ref, 'R275', 'at the stop mark, 26 m from A18');
  // A stand charted as a long lead-in line: the aircraft at its stop end is on it, though the line's middle is 70 m off.
  const line = [...gates, ['parking_position', 'R275', [[47.4355, 19.2645], [47.43440, 19.26556]]]];
  assert.equal(standAt(line, { lat: 47.43442, lon: 19.26554 }).ref, 'R275');
  assert.equal(standAt(lhbp, { lat: 47.43360, lon: 19.26510 }), null, 'on no stand: nothing, not the nearest terminal gate');
});

test('an exact flight time keeps its two ends in order', async () => {
  const { withLimit, matchesDuration: fits, TIME_STEPS, DURATIONS, durationRange } = await import('../app/js/lib/routefinder.js');
  assert.equal(withLimit('-', 'min', 90), '90-');
  assert.equal(withLimit('90-', 'max', 135), '90-135');
  assert.ok(fits(90, '90-135') && fits(135, '90-135') && !fits(136, '90-135') && !fits(89, '90-135'));
  assert.equal(withLimit('60-120', 'min', 240), '240-300', 'the other end moves along');
  assert.equal(withLimit('240-480', 'max', 300), '240-300');
  assert.equal(withLimit('240-300', 'max', 120), '60-120');
  assert.equal(withLimit('-120', 'min', 1080), '1080-', 'past the longest time: no maximum');
  assert.equal(withLimit('90-135', 'min', 0), '-135');
  assert.equal(withLimit('90-135', 'max', 0), '90-');
  assert.ok(DURATIONS.every(d => durationRange(d.id).every(t => !t || t === Infinity || TIME_STEPS.includes(t))));
});
