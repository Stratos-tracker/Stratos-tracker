import test from 'node:test';
import assert from 'node:assert/strict';
import { parseHTML } from 'linkedom';
import fs from 'node:fs';

test('EFB conditions: pressure altitude, ISA and density altitude', async () => {
  const {
    pressureAltitudeFt, isaTemperatureC, isaDeviationC, densityAltitudeFt, analyseConditions,
  } = await import('../app/js/lib/aircraftperformance.js');

  assert.equal(pressureAltitudeFt(0, 1013.25), 0, 'sea level on a standard day is zero');
  assert.ok(pressureAltitudeFt(1000, 1013.25) > 995 && pressureAltitudeFt(1000, 1013.25) < 1005,
    'elevation is carried through the standard atmosphere');
  assert.ok(pressureAltitudeFt(0, 1000) > 100, 'a low QNH raises the pressure altitude');
  assert.ok(pressureAltitudeFt(0, 1030) < 0, 'a high QNH lowers it');
  assert.equal(pressureAltitudeFt(0, 500), null, 'an impossible QNH is refused');
  assert.equal(pressureAltitudeFt('x', 1013), null);

  assert.equal(isaTemperatureC(0), 15);
  assert.ok(Math.abs(isaTemperatureC(10000) - 15 + 19.8) < 0.01, 'ISA loses 1.98 °C per 1000 ft');
  assert.equal(isaDeviationC(30, 0), 15, 'ISA+15 at sea level');
  assert.ok(densityAltitudeFt(0, 15) === 0, 'a standard day has no density-altitude correction');
  assert.ok(densityAltitudeFt(0, 35) > 2000, 'a hot day raises the density altitude');

  const wet = analyseConditions({
    elevationFt: 0, qnhHpa: 1000, oatC: 30,
    runwayHeadingDeg: 90, windFromDeg: 120, windKt: 20, gustKt: 30,
  });
  assert.ok(wet.pressureAltitudeFt > 300, 'QNH is applied');
  assert.ok(wet.densityAltitudeFt > wet.pressureAltitudeFt, 'heat is applied');
  assert.equal(wet.wind.headwindKt, 17.3, 'a 30° offset leaves 17.3 kt of headwind');
  assert.equal(wet.wind.crosswindSide, 'right');
  assert.equal(wet.wind.crosswindKt, 10, 'and 10 kt across the runway');
  assert.equal(wet.wind.gustCrosswindKt, 15);
});

test('EFB conditions: wind components keep their sign and side', async () => {
  const { windComponents } = await import('../app/js/lib/aircraftperformance.js');
  const direct = windComponents(270, 270, 20);
  assert.equal(direct.headwindKt, 20);
  assert.equal(direct.crosswindKt, 0);
  assert.equal(direct.crosswindSide, 'none');

  const tail = windComponents(90, 270, 12);
  assert.equal(tail.headwindKt, -12);
  assert.equal(tail.tailwindKt, 12);

  const left = windComponents(0, 345, 20);
  assert.equal(left.crosswindSide, 'left');
  assert.ok(left.crosswindKt > 4 && left.crosswindKt < 6);

  assert.equal(windComponents(null, 270, 10), null);
  assert.equal(windComponents(270, 270, -3), null);
  assert.equal(windComponents(270, 270, ''), null);
});

test('EFB weight and balance: sums, limits and the missing-CG truth', async () => {
  const { computeLoadSheet, limitsFromOfp, parseCg } = await import('../app/js/lib/weightbalance.js');
  const sheet = computeLoadSheet({
    oew: 48000,
    pax: 180,
    paxWeight: 84,
    crew: 400,
    cargo: 3000,
    fuel: 15000,
    taxiFuel: 200,
    tripFuel: 9000,
    limits: { unit: 'kg', mzfw: 75000, mtow: 93000, mlw: 77800 },
  });
  assert.equal(sheet.payload, 18520, 'passengers, crew and cargo');
  assert.equal(sheet.zfw, 66520);
  assert.equal(sheet.tow, 81520);
  assert.equal(sheet.lw, 72520);
  assert.equal(sheet.overLimit, false);
  assert.equal(sheet.checks.find(c => c.key === 'tow').margin, 11480);
  assert.equal(sheet.cg, null, 'no CG is invented');
  assert.match(sheet.notes.join(' '), /no centre of gravity/i);

  const heavy = computeLoadSheet({
    oew: 48000, pax: 230, paxWeight: 84, cargo: 8000, fuel: 20000,
    limits: { unit: 'kg', mzfw: 75000, mtow: 93000, mlw: 77800 },
  });
  assert.equal(heavy.overLimit, true, 'MTOW is checked');
  assert.equal(heavy.checks.find(c => c.key === 'zfw').over, true, 'MZFW is checked');

  const partial = computeLoadSheet({ oew: 48000, pax: 100, cargo: null, fuel: 5000 });
  assert.equal(partial.zfw, null, 'an incomplete payload does not become a number');
  assert.equal(partial.checks.find(c => c.key === 'zfw').checked, false);

  assert.equal(parseCg('25.4% MAC'), 25.4);
  assert.equal(parseCg('not stated'), null);
  assert.equal(parseCg('120'), null);
  const limits = limitsFromOfp({
    units: 'lb',
    weights: { oew: 100000, mzfw: 140000, mtow: 170000, mlw: 148000, cg: '31.2' },
  });
  assert.equal(limits.unit, 'lb');
  assert.equal(limits.cg, 31.2);
});

test('EFB fuel: components reconcile, nothing is double counted, units are explicit', async () => {
  const { fuelFromOfp, manualSheet, arrivalSummary } = await import('../app/js/lib/fuelfigures.js');
  const ofp = {
    units: 'kg',
    fuel: { block: 20000, taxi: 400, trip: 15000, contingency: 600, alternate: 1500, reserve: 2500, extra: 0, takeoff: 19600, landing: 4600 },
  };
  const plan = fuelFromOfp(ofp);
  assert.equal(plan.sum, 20000, 'the stated components add up to the stated block');
  assert.equal(plan.difference, 0);
  assert.equal(plan.balanced, true);
  assert.equal(plan.unit, 'kg');
  assert.equal(plan.rows.find(r => r.key === 'trip').value, 15000);
  assert.equal(plan.takeoff, 19600);
  assert.equal(plan.landing, 4600);

  const mismatch = fuelFromOfp({ units: 'kg', fuel: { block: 21000, taxi: 400, trip: 15000, reserve: 2500 } });
  assert.equal(mismatch.difference, 3100);
  assert.equal(mismatch.balanced, false, 'a plan that does not add up is reported, not repaired');

  const missing = fuelFromOfp({ units: 'kg', fuel: { block: null, taxi: 400 } });
  assert.equal(missing.block, null);
  assert.match(missing.notes.join(' '), /block fuel/i);
  assert.equal(fuelFromOfp(null), null);

  const manual = manualSheet({ unit: 'lb', taxi: 300, trip: 12000, reserve: 2000, alternate: 1000 });
  assert.equal(manual.block, 15300);
  assert.equal(manual.unit, 'lb');
  assert.equal(manual.balanced, true);
  assert.equal(manual.rows.find(r => r.key === 'extra').source, null, 'an unstated component is not given a source');

  const arrival = arrivalSummary(plan);
  assert.equal(arrival.landing, 4600);
  assert.equal(arrival.reservePlusAlternate, 4000);
});

test('EFB TAF decoder reads validity, wind, visibility and change groups', async () => {
  const { decodeTaf } = await import('../app/js/lib/taf.js');
  const now = Date.UTC(2026, 0, 23, 18, 0, 0);
  const raw = 'TAF KJFK 231730Z 2318/2424 24012G20KT P6SM SCT040 BKN080 FM240000 25008KT 4SM -RA BKN025 TEMPO 2400/2404 2SM RA BR OVC008';
  const taf = decodeTaf(raw, now);
  assert.equal(taf.station, 'KJFK');
  assert.equal(taf.initial.wind.speedKt, 12);
  assert.equal(taf.initial.wind.gustKt, 20);
  assert.equal(taf.initial.visibility.sm, 6);
  assert.equal(taf.initial.clouds.length, 2);
  assert.equal(taf.initial.clouds[1].cover, 'broken');
  assert.equal(taf.initial.clouds[1].baseFt, 8000);
  assert.ok(taf.validFromMs < taf.validToMs, 'the validity window runs forwards');
  assert.equal(taf.changes.length, 2);
  assert.equal(taf.changes[0].type, 'FM');
  assert.equal(taf.changes[0].wind.direction, 250);
  assert.deepEqual(taf.changes[0].weather, ['light rain']);
  assert.equal(taf.changes[1].type, 'TEMPO');
  assert.equal(taf.changes[1].visibility.sm, 2);
  assert.equal(decodeTaf(''), null);
});

test('EFB TAF decoder handles metric visibility and CAVOK without inventing values', async () => {
  const { decodeTaf } = await import('../app/js/lib/taf.js');
  const taf = decodeTaf('TAF LFPG 231700Z 2318/2424 27010KT 9999 SCT035 BECMG 2320/2322 CAVOK');
  assert.equal(taf.station, 'LFPG');
  assert.ok(taf.initial.visibility.metres >= 9000);
  assert.equal(taf.initial.wind.direction, 270);
  assert.equal(taf.changes[0].type, 'BECMG');
  assert.equal(taf.changes[0].cavok, true);
  assert.equal(taf.changes[0].unknown.length, 0, 'a known group leaves nothing unexplained');
  const junk = decodeTaf('TAF XXXX 231700Z 2318/2424 27010KT QQQQ');
  assert.ok(junk.initial.unknown.includes('QQQQ'), 'unrecognised groups are kept, not guessed');
});

test('EFB charts: a real d-TPP payload becomes a catalogue the viewer can group', async () => {
  const { catalogueFromPayload } = await import('../app/js/efb/common.js');
  // The shape the FAA endpoint answers with: records under `charts`, cycle on top.
  const payload = {
    source: 'faa-dtpp', sourceName: 'FAA Digital Terminal Procedures',
    icao: 'KEWR', cycle: '2610', effective: 1790845260000, expires: 1793264460000,
    checkedAt: 1792945004297,
    charts: [
      { code: 'APD', title: 'AIRPORT DIAGRAM', pdf: '00285AD.PDF', amended: null },
      { code: 'IAP', title: 'ILS OR LOC RWY 04R', pdf: '00285I4R.PDF', amended: null },
      { code: 'XX', title: 'NO DOCUMENT', pdf: null, amended: null },
    ],
  };
  const catalogue = catalogueFromPayload(payload, 'KEWR');
  assert.ok(catalogue, 'a payload with documents is a catalogue');
  assert.equal(catalogue.icao, 'KEWR');
  assert.equal(catalogue.cycle, '2610');
  assert.equal(catalogue.source, 'faa-dtpp');
  assert.equal(catalogue.charts.length, 2, 'the record with no PDF is dropped, not shown as a chart');
  assert.equal(catalogue.charts[0].category, 'diagram', 'records are grouped in publication order');
  assert.match(catalogue.charts[1].url, /^https:\/\/aeronav\.faa\.gov\/d-tpp\/2610\//, 'the document URL stays on the publisher');
  // Anything empty or malformed is an honest "no catalogue", never an empty list drawn as charts.
  assert.equal(catalogueFromPayload({ charts: [] }, 'KEWR'), null);
  assert.equal(catalogueFromPayload(null, 'KEWR'), null);
  assert.equal(catalogueFromPayload({ charts: [{ code: 'APD', title: 'X', pdf: null }] }, 'KEWR'), null);
});

test('Navigator is the Flight Deck map, embedded without its own rail and bar', async () => {
  const fs = await import('node:fs');
  const page = fs.readFileSync(new URL('../app/js/efb/navigator.js', import.meta.url), 'utf8');
  const deck = fs.readFileSync(new URL('../app/index.html', import.meta.url), 'utf8');
  assert.match(page, /export const NAVIGATOR_SRC = 'index\.html\?embed=efb';/, 'Navigator loads the Flight Deck page itself');
  assert.match(page, /<iframe class="map-frame" src="\$\{NAVIGATOR_SRC\}"/, 'in a frame that fills the page');
  assert.match(deck, /embed=efb\(&\|\$\)/, 'the Flight Deck recognises the embedded mode');
  assert.match(deck, /\.embed-efb #tabs,\.embed-efb #appbar/, 'and hides its rail and top bar there');
});

test('the EFB installs as its own app on a tablet or phone home screen', async () => {
  const fs = await import('node:fs');
  const root = new URL('../', import.meta.url);
  const read = file => fs.readFileSync(new URL(file, root), 'utf8');
  const manifest = JSON.parse(read('app/manifest-efb.webmanifest'));
  assert.equal(manifest.name, 'Stratos EFB');
  assert.equal(manifest.start_url, './efb.html#/home', 'an installed bag starts on its own deck, never on the tracker');
  assert.equal(manifest.display, 'standalone', 'it launches without browser chrome');
  assert.notEqual(manifest.id, './', 'the bag is a separate install from the Flight Deck, which uses ./');
  const sizes = manifest.icons.map(icon => icon.sizes);
  assert.ok(sizes.includes('192x192') && sizes.includes('512x512'), 'the sizes an installable app needs');
  assert.ok(manifest.icons.some(icon => icon.purpose === 'maskable'), 'a maskable icon for a shaped home screen');

  const page = read('app/efb.html');
  assert.match(page, /<link rel="manifest" href="manifest-efb\.webmanifest">/, 'the page names its own manifest');
  assert.match(page, /<meta name="apple-mobile-web-app-capable" content="yes">/, 'iOS launches it standalone');
  assert.match(page, /<meta name="apple-mobile-web-app-title" content="Stratos EFB">/, 'the home-screen label');
  assert.match(page, /navigator\.serviceWorker\.register\('sw\.js'\)/, 'the bag registers the same shell worker');
  assert.match(page, /display-mode: standalone/, 'it knows when it is running from a home screen');

  const sw = read('app/sw.js');
  for (const file of ['efb.html', 'efb.css', 'manifest-efb.webmanifest', 'js/efb.js']) {
    assert.ok(sw.includes(`'${file}'`), `${file} is part of the offline shell`);
  }
  assert.match(sw, /wantsEfb/, 'an offline launch of the bag returns the bag, not the Flight Deck');
  assert.match(read('vercel.json'), /manifest-efb\.webmanifest/, 'the deployment serves it as a manifest');

  // Same origin, so the tracker's manifest and the bag's must stay different apps.
  const tracker = JSON.parse(read('app/manifest.webmanifest'));
  assert.notEqual(tracker.start_url, manifest.start_url);
  assert.notEqual(tracker.id, manifest.id);
});

test('the EFB opens on a deck of apps, and Checklists is its own app', async () => {
  const fs = await import('node:fs');
  const root = new URL('../', import.meta.url);
  // Line endings normalised: a checkout on Windows may hand us CRLF where the
  // repository holds LF, and these tests match the source line by line.
  const shell = fs.readFileSync(new URL('app/js/efb.js', root), 'utf8').replace(/\r\n/g, '\n');
  const page = fs.readFileSync(new URL('app/efb.html', root), 'utf8');

  assert.match(shell, /const HOME = 'home'/, 'the home screen is a route, not a splash screen');
  assert.match(shell, /id: 'checklists'/, 'Checklists is an app of its own');
  assert.match(shell, /module: '\.\/efb\/checklists\.js'/, 'and loads its own module');
  assert.doesNotMatch(shell, /efb\/documents\.js/, 'the document library is not shipped as an app');
  assert.ok(fs.existsSync(new URL('app/js/efb/checklists.js', root)), 'the checklists module exists where the shell loads it');

  assert.match(page, /id="efb-home"/, 'the deck is in the page');
  assert.match(page, /id="home-grid"/, 'with a grid of apps');
  assert.match(page, /id="home-dock"/, 'and a dock');
  assert.match(page, /href="#\/home"/, 'every app view can come back to the deck');
});

test('the flight phase comes from the bridge, or from the position when there is no record', async () => {
  const { flightPhase, phaseLabel } = await import('../app/js/efb/common.js');
  const at = telemetry => ({ telemetry, currentFlight: null });

  assert.equal(flightPhase(null), null, 'no snapshot is no phase');
  assert.equal(flightPhase({ telemetry: null }), null);

  const parked = flightPhase(at({ gs: 0, alt: 495, agl: 0, vs: 0, onGround: true }));
  assert.equal(parked.code, 'PARKED');
  assert.equal(parked.derived, true, 'a phase read from the position says so');
  assert.equal(flightPhase(at({ gs: 14, agl: 0, onGround: true })).code, 'TAXI');
  assert.equal(flightPhase(at({ gs: 120, agl: 0, onGround: true })).code, 'TAKEOFF');
  assert.equal(flightPhase(at({ gs: 250, alt: 12000, agl: 11500, vs: 2200, onGround: false })).code, 'CLIMB');
  assert.equal(flightPhase(at({ gs: 472, alt: 35000, agl: 34500, vs: 0, onGround: false })).code, 'CRUISE');
  assert.equal(flightPhase(at({ gs: 300, alt: 20000, agl: 19500, vs: -1800, onGround: false })).code, 'DESCENT');
  assert.equal(flightPhase(at({ gs: 150, alt: 1800, agl: 1500, vs: -700, onGround: false })).code, 'APPROACH');
  assert.equal(flightPhase(at({ gs: 180, alt: 1200, agl: 900, vs: 0, onGround: false })).code, 'LEVEL',
    'level at low height is not called cruise');

  const recorded = flightPhase({ telemetry: { gs: 0, onGround: true }, currentFlight: { phase: 'LANDED' } });
  assert.equal(recorded.code, 'LANDED');
  assert.equal(recorded.derived, false, 'a recorded phase is not marked as derived');
  assert.equal(recorded.label, 'Landed');
  assert.equal(phaseLabel('TAXI'), 'Taxiing');
  assert.equal(phaseLabel(''), '');
  assert.equal(phaseLabel('SOMETHING'), 'SOMETHING', 'an unknown code is shown as it arrived');
});

test('Navigator replaced Live: one map app, planned route, chart conventions', async () => {
  const fs = await import('node:fs');
  const root = new URL('../', import.meta.url);
  // Line endings normalised: a checkout on Windows may hand us CRLF where the
  // repository holds LF, and these tests match the source line by line.
  const shell = fs.readFileSync(new URL('app/js/efb.js', root), 'utf8').replace(/\r\n/g, '\n');
  const page = fs.readFileSync(new URL('app/js/efb/navigator.js', root), 'utf8');
  const html = fs.readFileSync(new URL('app/efb.html', root), 'utf8');

  assert.match(shell, /id: 'navigator', name: 'Map'/, 'the moving map is an app');
  assert.match(shell, /module: '\.\/efb\/navigator\.js'/, 'and loads its own module');
  assert.equal(fs.existsSync(new URL('app/js/efb/live.js', root)), false, 'the old Live module is gone');
  assert.doesNotMatch(shell, /name: 'Live'/, 'no app is still called Live');
  assert.match(shell, /live: 'navigator', map: 'navigator'/, 'old links land on it');
  assert.match(shell, /const DOCK = \[[^\]]*'navigator'/, 'and it is in the dock');
  const manifest = JSON.parse(fs.readFileSync(new URL('app/manifest-efb.webmanifest', root), 'utf8'));
  assert.ok(manifest.shortcuts.some(shortcut => shortcut.url.endsWith('#/navigator')), 'the install shortcut too');

  // The map is the Flight Deck's own, so the two can never drift apart.
  assert.match(page, /index\.html\?embed=efb/, 'the page shows the Flight Deck map');

  // The map is its own view: the content region is the chart, edge to edge.
  assert.match(html, /<body class="efb"/, 'the page is the bag shell');
  const css = fs.readFileSync(new URL('app/efb.css', root), 'utf8');
  assert.match(css, /body\.efb\.view-map \.efb-body \{[^}]*padding: 0/, 'the map view removes the page padding');
  assert.match(css, /\.map-frame \{[^}]*height: 100%/, 'the embedded map fills the content region');
});

test('the map engine draws route points as chart symbols without label pile-ups', async () => {
  const fs = await import('node:fs');
  const source = fs.readFileSync(new URL('../app/js/minimap.js', import.meta.url), 'utf8');

  assert.match(source, /function drawNavPoint/, 'one symbol per point type');
  assert.match(source, /ctx\.arc\(0, 0, 5\.4/, 'an airport is a ringed dot');
  assert.match(source, /Math\.PI \/ 3/, 'a VOR is a hexagon');
  assert.match(source, /DME\|TAC/, 'a VOR with a DME is boxed');
  assert.match(source, /family === 'ndb'/, 'an NDB is its own dotted symbol');
  assert.match(source, /ctx\.moveTo\(0, -4\.2\)/, 'a fix is a triangle');
  assert.match(source, /const taken = \[\]/, 'labels share one occupancy list');
  assert.match(source, /if \(clash\)/, 'a label that would collide is dropped');
  assert.match(source, /important\.forEach\(labelFor\)/, 'endpoints and the next waypoint are placed first');
  assert.match(source, /legNm/, 'leg distances come from the plan');
  assert.match(source, /chartTheme === 'day'/, 'a page can choose a day chart');
  assert.match(source, /panBy\(dx, dy\)/, 'the chart pans');
  assert.match(source, /zoomAt\(x, y,/, 'wheel zoom keeps the point under the pointer');
});

test('navaids are inked by family, as on an enroute chart', async () => {
  const { navFamily, navInk } = await import('../app/js/minimap.js');
  assert.equal(navFamily('nav', 'NDB'), 'ndb');
  assert.equal(navFamily('nav', 'VOR-DME'), 'vor');
  assert.equal(navFamily('fix', ''), 'fix');
  assert.equal(navFamily('apt', 'AIRPORT'), 'apt');
  const inks = ['vor', 'ndb', 'fix', 'apt'].map(f => navInk(f).stroke);
  assert.equal(new Set(inks).size, 4, 'each family has its own colour');
  assert.notEqual(navInk('vor', true).stroke, navInk('vor').stroke, 'the light theme has its own, deeper ink');
});

test('airline callsigns are parsed strictly and only a known designator is applied', async () => {
  const {
    AIRLINES, airlineByIcao, airlineVars, detectAirline, parseCallsign, resolveAirline, searchAirlines,
  } = await import('../app/js/lib/airlines.js');

  assert.equal(parseCallsign('ACA123').designator, 'ACA');
  assert.equal(parseCallsign(' aca 123 ').designator, 'ACA');
  assert.equal(parseCallsign('UAL123').designator, 'UAL');
  assert.equal(parseCallsign('ACA123A').designator, 'ACA', 'a suffix letter is part of the flight number');
  assert.equal(parseCallsign('C-FACA'), null, 'a registration is not a callsign');
  assert.equal(parseCallsign('KJFK'), null, 'an airport is not a callsign');
  assert.equal(parseCallsign('1234'), null);
  assert.equal(parseCallsign(''), null);
  assert.equal(parseCallsign('AC1234KJFK'), null);

  // A designator the table does not know is not an airline, however plausible.
  assert.equal(detectAirline({ ofp: { flight: { callsign: 'ZZZ123', airline: 'ZZZ' } } }).airline, null);
  assert.equal(detectAirline({ ofp: { flight: { callsign: 'ACA123' } } }).airline.name, 'Air Canada');
  assert.equal(detectAirline({ ofp: { flight: { callsign: 'EZY456' } } }).airline.icao, 'EZY');
  assert.equal(detectAirline({ ofp: { flight: { callsign: 'AAL789' } } }).airline.icao, 'AAL');
  assert.equal(detectAirline({ ofp: { flight: { callsign: 'UAL123' } } }).airline.icao, 'UAL');
  assert.equal(detectAirline({ ofp: { flight: { airline: 'DLH', callsign: null } } }).source, 'plan',
    'the plan\'s airline field is authoritative');
  assert.equal(detectAirline({ ofp: { flight: { callsign: 'ACA123' } } }).source, 'callsign');
  assert.equal(detectAirline({ ofp: { flight: { callsign: 'C-FACA' } } }).airline, null,
    'a registration never picks an airline');
  assert.equal(detectAirline(null).airline, null);

  // Manual beats automatic; a manual code outside the table falls back to detection.
  const plan = { ofp: { flight: { callsign: 'ACA123' } } };
  assert.equal(resolveAirline({ airlineMode: 'manual', airline: 'UAL' }, plan).airline.icao, 'UAL');
  assert.equal(resolveAirline({ airlineMode: 'auto', airline: 'UAL' }, plan).airline.icao, 'ACA');
  assert.equal(resolveAirline({ airlineMode: 'manual', airline: 'ACA' }, null).airline.icao, 'ACA');
  assert.equal(resolveAirline({ airlineMode: 'auto' }, null).airline, null, 'nothing detected means house colours');
  assert.equal(resolveAirline({ airlineMode: 'manual', airline: 'ZZZ' }, null).airline, null);

  // Every profile is complete, and its tokens keep the interface readable.
  for (const airline of AIRLINES) {
    assert.match(airline.icao, /^[A-Z]{3}$/);
    assert.match(airline.accent, /^#[0-9a-f]{6}$/i);
    assert.match(airline.deep, /^#[0-9a-f]{6}$/i);
    assert.ok(airline.name.length > 2);
    const vars = airlineVars(airline);
    assert.equal(vars['--efb-accent'], airline.accent);
    assert.match(vars['--efb-accent-soft'], /^rgba\(/);
    assert.match(vars['--efb-accent-ink'], /^#[0-9a-f]{6}$/i);
  }
  // A pilot can pick from a real list: at least thirty operators, each one a
  // distinct designator with its own colours, and no duplicate keys to shadow
  // another in the lookup map.
  assert.ok(AIRLINES.length >= 30, `the table offers at least thirty airlines (${AIRLINES.length})`);
  const designators = new Set(AIRLINES.map(airline => airline.icao));
  assert.equal(designators.size, AIRLINES.length, 'every designator appears once');
  const iataCodes = AIRLINES.map(airline => airline.iata).filter(Boolean);
  assert.equal(new Set(iataCodes).size, iataCodes.length, 'every IATA code appears once');
  assert.equal(airlineByIcao('UAE').name, 'Emirates');
  assert.equal(airlineByIcao('SIA').name, 'Singapore Airlines');
  assert.equal(searchAirlines('singapore')[0].icao, 'SIA', 'the selector searches by name');
  assert.equal(airlineByIcao('aca').name, 'Air Canada', 'lookups are case-insensitive');
  assert.equal(airlineByIcao('ZZZ'), null);
  assert.equal(searchAirlines('easy').length, 1);
  assert.equal(searchAirlines('UAL')[0].name, 'United Airlines');
  assert.equal(searchAirlines('').length, AIRLINES.length);
  assert.equal(airlineVars(null)['--efb-accent'], '#e58ae0', 'the house default is the Stratos orchid');
});

test('the SimBrief plan carries the airline, the codesign and the point types', async () => {
  const { plannedRouteFromOfp, fixKind } = await import('../app/js/efb/common.js');
  const ofp = {
    origin: { icao: 'CYUL' },
    destination: { icao: 'LFPG' },
    flight: { callsign: 'ACA880', airline: 'ACA', flightNumber: '880' },
    fixes: [
      { ident: 'CYUL', lat: 45.47, lon: -73.74, altFt: 0, type: 'apt' },
      { ident: 'FAWNS', lat: 45.1, lon: -72.2, altFt: 24000, type: 'wpt' },
      { ident: 'YQB', lat: 46.79, lon: -71.4, altFt: 33000, type: 'vor' },
      { ident: 'LFPG', lat: 49.01, lon: 2.55, altFt: 0, type: 'apt' },
    ],
  };
  const route = plannedRouteFromOfp(ofp);
  assert.deepEqual(route.map(point => point.kind), ['apt', 'fix', 'nav', 'apt']);
  assert.equal(route[1].altFt, 24000, 'the planned level comes through');
  assert.equal(fixKind({ ident: 'CYUL', type: '' }, ofp), 'apt', 'an untagged endpoint is still the airport');
  assert.equal(fixKind({ ident: 'ABCD', type: '' }, ofp), 'fix', 'an untagged enroute point is not promoted');
});

test('the Scratchpad keeps one drawing per paper', async () => {
  const { drawingPages } = await import('../app/js/efb/notepad.js');
  const stroke = { c: '#f4f7f9', w: 2, e: false, pts: [[0.1, 0.1], [0.2, 0.2]] };
  const blank = { plain: [], clearance: [], atis: [] };
  assert.deepEqual(drawingPages('{}', 'plain'), blank);
  const saved = { ...blank, atis: [stroke] };
  assert.deepEqual(drawingPages(JSON.stringify(saved), 'plain'), saved, 'the ATIS drawing stays on the ATIS page');
  assert.deepEqual(drawingPages(JSON.stringify([stroke]), 'clearance'), { ...blank, clearance: [stroke] }, 'a drawing from an older version is kept');
  assert.deepEqual(drawingPages('{broken', 'plain'), blank);
});

test('the Notepad types and draws, and keeps neither secret nor synced', async () => {
  const fs = await import('node:fs');
  const root = new URL('../', import.meta.url);
  // Line endings normalised: a checkout on Windows may hand us CRLF where the
  // repository holds LF, and these tests match the source line by line.
  const shell = fs.readFileSync(new URL('app/js/efb.js', root), 'utf8').replace(/\r\n/g, '\n');
  const module = fs.readFileSync(new URL('app/js/efb/notepad.js', root), 'utf8');

  assert.match(shell, /id: 'notepad'/, 'the notepad is an app on the deck');
  assert.match(shell, /module: '\.\/efb\/notepad\.js'/, 'with its own module');
  assert.ok(fs.existsSync(new URL('app/js/efb/notepad.js', root)));

  assert.match(module, /localStorage\.getItem\(key\)/, 'notes are read from this device');
  assert.match(module, /stratos\.efb\.notepad\.text/, 'the typed note has its own key');
  assert.match(module, /stratos\.efb\.notepad\.strokes/, 'and the drawing its own');
  assert.match(module, /addEventListener\('pointerdown'/, 'drawing starts with a pointer, pen or finger');
  assert.match(module, /canvas\.setPointerCapture\(event\.pointerId\)/, 'a stroke keeps tracking outside the canvas');
  assert.match(module, /const ERASERS = \[\[2, 'Thin'\], \[5, 'Medium'\], \[10, 'Thick'\]\]/, 'the eraser has three sizes');
  assert.match(module, /canvas\.addEventListener\('touchstart', event => event\.preventDefault\(\), \{ passive: false \}\)/, 'a quick stroke does not swallow the next tap');
  assert.match(module, /point\[0\] \* w/, 'strokes are stored in normalised coordinates');
  assert.match(module, /destination-out/, 'the eraser rubs out rather than painting black');
  assert.match(module, /data-undo/, 'undo is offered');
  assert.match(module, /window\.confirm\(`Clear the drawing on the \$\{paper\[1\]\} page\?`\)/, 'clearing a drawing asks first');
  assert.match(module, /It stays on this device\./, 'the page says where the note lives');
  assert.doesNotMatch(module, /fetch\(|bridgeHealth|syncLogbook/, 'the pad never leaves the device');
});

test('every app has its own icon and its own module, and old links still open something', async () => {
  const fs = await import('node:fs');
  const root = new URL('../', import.meta.url);
  const shell = fs.readFileSync(new URL('app/js/efb.js', root), 'utf8').replace(/\r\n/g, '\n');
  const { ICON_IDS, appIcon } = await import('../app/js/efb/icons.js');
  const { needsPro } = await import('../app/js/pro.js');
  const apps = [...shell.match(/export const APPS = \[([\s\S]*?)\n\];/)[1].matchAll(/id: '([a-z]+)'.*module: '\.\/([^']+)'/g)];
  const ids = apps.map(match => match[1]);
  assert.equal(ids.length, 19);
  assert.deepEqual([...ICON_IDS].sort(), [...ids].sort(), 'one icon per app, and nothing else');
  for (const [, id, module] of apps) {
    assert.match(appIcon(id), /<svg/, `${id} is drawn, not a picture file`);
    assert.ok(fs.existsSync(new URL(`app/js/${module}`, root)), `${id} has a module`);
  }
  const legacy = [...shell.match(/const LEGACY_ROUTES = \{([\s\S]*?)\};/)[1].matchAll(/: '([a-z]+)/g)].map(match => match[1]);
  for (const id of legacy) assert.ok(ids.includes(id), `an old link opens ${id}`);
  // What the App Store apps cost before is what the apps that replaced them cost.
  assert.deepEqual(ids.filter(id => needsPro({ id })).sort(), ['cabin', 'fuel', 'online', 'performance', 'routes', 'tools', 'weightbalance']);
});

test('the flight card reports the real flight and only shows numbers it has', async () => {
  const fs = await import('node:fs');
  const root = new URL('../', import.meta.url);
  const shell = fs.readFileSync(new URL('app/js/efb.js', root), 'utf8').replace(/\r\n/g, '\n');
  const page = fs.readFileSync(new URL('app/efb.html', root), 'utf8');
  const widgets = fs.readFileSync(new URL('app/js/efb/widgets.js', root), 'utf8');
  const { DEFAULT_HOME } = await import('../app/js/efb/homewidgets.js');
  assert.match(page, /id="home-left"/, 'widgets have a place on the home screen');
  assert.equal(DEFAULT_HOME.left[0].id, 'flight', 'and the flight is the first one');
  assert.match(page, /id="tb-flight"/, 'and in the bar of every app');
  // Telemetry is read from the bridge snapshot, never from stored state.
  assert.match(shell, /state\.live\.status === 'live' \? state\.live\.snapshot : null/, 'numbers come from a live snapshot only');
  assert.match(widgets, /fmtFl\(d\.t\.alt\)/, 'altitude is the reported altitude');
  assert.match(widgets, /fmtKt\(d?\.?t\.gs\)/, 'ground speed is the reported ground speed');
});

test('the airline dresses the whole bag, with a preview and a manual override', async () => {
  const fs = await import('node:fs');
  const root = new URL('../', import.meta.url);
  // Line endings normalised: a checkout on Windows may hand us CRLF where the
  // repository holds LF, and these tests match the source line by line.
  const shell = fs.readFileSync(new URL('app/js/efb.js', root), 'utf8').replace(/\r\n/g, '\n');
  const settings = fs.readFileSync(new URL('app/js/efb/settings.js', root), 'utf8');
  const css = fs.readFileSync(new URL('app/efb.css', root), 'utf8');

  // The shell resolves the airline once and writes the tokens every section reads.
  assert.match(shell, /function applyAirlineState\(\)/, 'one place resolves the airline');
  assert.match(shell, /resolveAirline\(state\.prefs, state\.plan, state\.liveCallsign\)/, 'from preference, plan and live callsign');
  assert.match(shell, /applyAirline\(state\.airline\.airline\)/, 'which writes the accent tokens');
  assert.match(shell, /applyAirlineState\(\);\n\}/, 'applying preferences reapplies the airline');
  assert.match(css, /var\(--efb-accent\)/, 'and the accent marks the interface');

  const { AIRLINES: profiles } = await import('../app/js/lib/airlines.js');
  for (const airline of profiles.filter(entry => entry.logo)) {
    assert.ok(fs.existsSync(new URL(`app/${airline.logo}`, root)), `${airline.icao} has the mark it names`);
    assert.ok(airline.logo.endsWith(`/${airline.icao}.svg`), `${airline.icao} names its own file`);
  }
  assert.ok(fs.existsSync(new URL('app/images/airlines/ATTRIBUTION.md', root)), 'every bundled mark has its source recorded');
  assert.equal(profiles.find(entry => entry.icao === 'UAL').logo, null, 'an unlicensed mark is not bundled or imitated');

  // Settings: a search, one tap to choose, and a way back to the flight plan.
  assert.match(settings, /searchAirlines\(query\)/, 'the selector searches the table');
  assert.match(settings, /airlineMode: 'manual', airline: dataset\.air/, 'a choice writes both mode and airline');
  assert.match(settings, /airlineMode: 'auto', airline: ''/, 'and automatic detection can be restored');
});

test('EFB weather: statute-mile visibility is not shown as 0 m', async () => {
  const { fmtVisibility } = await import('../app/js/efb/common.js');
  const { parseMetar } = await import('../app/js/lib/routeweather.js');
  // Real KSFO observation: 10SM leaves the metric field null.
  const decoded = parseMetar('KSFO 132256Z 28016KT 10SM FEW017 FEW045 SCT100 SCT150 16/11 A2961');
  assert.equal(fmtVisibility(decoded), '10 SM');
  assert.equal(fmtVisibility(parseMetar('EGLL 132250Z 24012KT 9999 FEW030 12/08 Q1012')), '10 km or more');
  assert.equal(fmtVisibility(parseMetar('LFPG 132250Z 24012KT 0800 FG VV002 08/08 Q1012')), '800 m');
  assert.equal(fmtVisibility({ visibilityM: null, visibilitySm: null }), '—');
});

test('the Airport page reads procedures under the keys the navigation data uses', async () => {
  const { readFileSync } = await import('node:fs');
  const root = new URL('..', import.meta.url);
  const sample = JSON.parse(readFileSync(new URL('navdata/cifp/KSEA.json', root), 'utf8'));
  const keys = Object.keys(sample.procedures).sort();
  assert.deepEqual(keys, ['approach', 'sid', 'star']);
  const page = readFileSync(new URL('app/js/efb/airport.js', root), 'utf8');
  for (const key of keys) assert.ok(page.includes(`['${key}', `), `airport.js looks ${key} up by the same key`);
});

test('opening the same app with a different query remounts it', () => {
  const shell = fs.readFileSync(new URL('../app/js/efb.js', import.meta.url), 'utf8');
  assert.ok(shell.includes('if (state.app === app.id && state.query === query) return;'),
    'an app is skipped only when both the app and its query are unchanged');
  assert.ok(shell.includes('state.query = query;'), 'the open query is remembered');
});

test('the bag opens on a lock screen over its own wallpaper, and never between Stratos pages', async () => {
  const fs = await import('node:fs');
  const root = new URL('../', import.meta.url);
  const html = fs.readFileSync(new URL('app/efb.html', root), 'utf8');
  const shell = fs.readFileSync(new URL('app/js/efb.js', root), 'utf8').replace(/\r\n/g, '\n');
  const { WALLPAPER_AIRLINES } = await import('../app/js/efb/homewidgets.js');
  assert.match(html, /<div class="efb-lock" id="efb-lock" hidden role="dialog"/, 'the lock screen is part of the page');
  assert.match(html, /id="lk-time"/, 'with the time');
  assert.match(html, /id="lk-flight"/, 'and the flight');
  assert.match(html, /<button[^>]*id="lk-open"/, 'a real button opens it, so a keyboard can too');
  assert.match(shell, /setupLock\(\);[\s\S]*\n\s*route\(\);/, 'it is set up before the first route');
  assert.ok(shell.includes('from.origin === location.origin && /\\/(app|phone)(\\/|$)/.test(from.pathname)'), 'moving between Stratos pages skips it');
  const files = fs.readdirSync(new URL('app/images/wallpapers/', root)).filter(name => name.endsWith('.webp'));
  assert.deepEqual(files.sort(), [...WALLPAPER_AIRLINES, 'STRATOS'].map(name => `${name}.webp`).sort(), 'every airline offered has its picture, and no picture is left over');
  assert.ok(fs.existsSync(new URL('app/images/wallpapers/logo/skin.webp', root)), 'the logo wallpapers have their aircraft skin');
  assert.match(fs.readFileSync(new URL('app/sw.js', root), 'utf8'), /wallpapers\/logo\/skin\.webp/, 'which also works offline');
});

test('the home screen leads back to the Flight Deck', async () => {
  const fs = await import('node:fs');
  const html = fs.readFileSync(new URL('../app/efb.html', import.meta.url), 'utf8');
  assert.match(html, /href="index\.html"/);
});

test('a bundled runway length stays with its own runway', async () => {
  const { airportRunways } = await import('../app/js/efb/common.js');
  const { findAirport } = await import('../app/js/data/airports.js');
  const rows = airportRunways(findAirport('KJFK')).map(row => [row.id, row.lengthFt]);
  // 14,511 ft is 13R/31L; it was once shown against 04/22.
  assert.deepEqual(rows, [['04/22', 12079], ['13/31', 14511]]);
});

const GROUND = {
  provider: 'GSX', simulator: 'MSFS', status: 'ready', message: '', question: null,
  services: [
    { id: 'boarding', state: 'active', canRequest: false, waiting: false, waitingFor: [], operator: 'Swissport', text: '',
      progress: [{ what: 'passengers', hold: '', done: 45, total: 180, unit: '' }, { what: 'cargo', hold: 'front', done: 5, total: 14, unit: 'ULDs' }] },
    { id: 'refuelling', state: 'available', canRequest: true, waiting: false, waitingFor: [], operator: '', text: '', progress: [] },
    { id: 'pushback', state: 'requested', canRequest: false, waiting: true, waitingFor: ['doors'], operator: '', text: '', progress: [] },
  ],
};

test('the Ground page shows six services, their progress and a button only where one works', async () => {
  const { groundPage } = await import('../app/js/efb/ground.js');
  const draw = view => parseHTML(`<html><body>${groundPage(view)}</body></html>`).document;
  const page = draw({ ground: GROUND });
  const rows = [...page.querySelectorAll('.gnd-row')];
  assert.equal(rows.length, 6);
  assert.deepEqual([...page.querySelectorAll('button')].map(button => button.dataset.service), ['refuelling'], 'only what GSX accepts now');
  assert.deepEqual(rows.map(row => row.querySelector('.e-badge')?.textContent), ['Not available', undefined, 'Not available', 'In progress', 'Not available', 'Waiting'], 'the others say why not');
  const boarding = rows.find(row => /^Boarding/.test(row.textContent.trim()));
  assert.match(boarding.textContent, /45 of 180/);
  assert.match(boarding.textContent, /Cargo, front\s*5 of 14 ULDs/);
  assert.match(boarding.querySelector('.e-bar b').getAttribute('style'), /width:25%/);
  assert.match(page.body.textContent, /Waiting for doors/);
  assert.equal(draw({ ground: GROUND, busy: true }).querySelectorAll('button:not([disabled])').length, 0, 'one request at a time');

  const asked = draw({ ground: { ...GROUND, question: { title: '<img src=x>', subtitle: '', options: [{ text: 'Left', disabled: false }, { text: '', disabled: false }, { text: 'Right', disabled: true }] } } });
  assert.equal(asked.querySelector('img[src="x"]'), null, 'text from GSX is never markup');
  assert.deepEqual([...asked.querySelectorAll('[data-answer]')].map(button => [button.dataset.answer, button.textContent]), [['0', 'Left'], ['2', 'Right']], 'an answer keeps its own place in the menu');
});

test('the Ground stand shows the crew at work round the right aircraft', async () => {
  const { groundPage } = await import('../app/js/efb/ground.js');
  const draw = view => parseHTML(`<html><body>${groundPage(view)}</body></html>`).document;
  const page = draw({ ground: GROUND, type: 'A20N', ofp: { units: 'kg', flight: { callsign: 'AFR1680' }, origin: { icao: 'LFPG' }, destination: { icao: 'EGLL' }, weights: { pax: 174 } } });
  const states = spot => [...new Set([...page.querySelectorAll(`.gnd-car[data-spot="${spot}"]`)].map(car => car.dataset.state))];
  assert.deepEqual(['boarding', 'refuelling', 'pushback', 'deice'].map(states), [['active'], ['available'], ['requested'], ['unavailable']]);
  assert.match(page.querySelector('.gnd-flight').textContent, /AFR1680\s*LFPG to EGLL\s*Passengers\s*174/);
  assert.doesNotMatch(page.querySelector('.gnd-flight').textContent, /Block fuel|Departure/, 'a figure the plan lacks is left out');
  const sources = view => [...draw(view).querySelectorAll('.gnd-stand img')].map(image => image.getAttribute('src'));
  const own = { '': 'a320neo', A19N: 'a319', A21N: 'a321', B738: 'b737', B38M: 'b737', B752: 'b757', B763: 'b767', B764: 'b764', B77W: 'b777', B789: 'b787', B78X: 'b78x', B744: 'b747', BCS3: 'a220', A333: 'a330', A343: 'a340', A359: 'a350', A35K: 'a35k', A388: 'a380', E190: 'e190', AT76: 'at72', DH8D: 'dh8d' };
  for (const [type, picture] of Object.entries(own)) assert.ok(sources({ type }).includes(`images/ground/${picture}.webp`), type);
  assert.match(sources({ type: 'MD11' }).join(), /aircraft\/generic-widebody\.svg/, 'a type without a picture keeps its silhouette');
  for (const src of [...Object.keys(own), 'MD11'].flatMap(type => sources({ type }))) assert.ok(fs.existsSync(new URL(`../app/${src}`, import.meta.url)), src);
  const stairs = type => sources({ type }).filter(src => src.includes('stairs')).length / 2; // once to leave, once to board
  assert.deepEqual(['A20N', 'B77W', 'AT76'].map(stairs), [2, 3, 1], 'stairs stand at the doors that aircraft has');
});

test('the Ground page says plainly why there is nothing to show', async () => {
  const { groundPage } = await import('../app/js/efb/ground.js');
  const { BridgeAuthError } = await import('../app/js/bridge.js');
  const off = (status, simulator = 'MSFS') => groundPage({ ground: { ...GROUND, status, simulator } });
  assert.match(off('no-sim', ''), /No simulator connected/);
  assert.match(off('wrong-sim', 'X-Plane'), /Not available in X-Plane/);
  assert.match(off('offline'), /GSX is not running/);
  assert.match(off('starting'), /GSX is starting/);
  assert.match(off('outdated'), /not supported yet/);
  assert.match(groundPage({ ground: GROUND, error: new TypeError('Failed to fetch') }), /The PC is not answering/);
  assert.match(groundPage({ error: new Error('Bridge returned 404 (text/html).') }), /needs an update/);
  assert.match(groundPage({ error: new BridgeAuthError() }), /not paired/);
  for (const status of ['no-sim', 'wrong-sim', 'offline', 'starting', 'outdated']) assert.doesNotMatch(off(status), /<button/, status);
});

test('SimBrief opens on the chosen flight, and only a new briefing is imported', async () => {
  const { simbriefStart, isNewBriefing } = await import('../app/js/efb/simbrief.js');
  assert.equal(simbriefStart(new URLSearchParams()), 'https://dispatch.simbrief.com/options/new');
  assert.equal(simbriefStart(new URLSearchParams('orig=EGLL&dest=LFPG&other=1')), 'https://dispatch.simbrief.com/options/custom?orig=EGLL&dest=LFPG');
  assert.equal(isNewBriefing('https://dispatch.simbrief.com/briefing/latest'), true);
  for (const url of ['https://dispatch.simbrief.com/briefing/123', 'https://dispatch.simbrief.com/options/new', 'https://example.com/briefing/latest', '']) assert.equal(isNewBriefing(url), false, url);
});
