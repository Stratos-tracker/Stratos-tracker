import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { parseIvaoPilots } from '../app/js/lib/vatsim.js';
import { compactMetar, parseBbox } from '../api/weather.js';

const page = fs.readFileSync(new URL('../app/index.html', import.meta.url), 'utf8');

test('IVAO pilots arrive in the same shape as VATSIM pilots', () => {
  // The real whazzup v2 record shape (trimmed).
  const feed = { clients: { pilots: [
    { callsign: 'uae449', lastTrack: { latitude: 24.36, longitude: 56.74, altitude: 32009, groundSpeed: 478, heading: 305 },
      flightPlan: { aircraftId: 'A388', departureId: 'NZAA', arrivalId: 'OMDB', level: 'F320', route: 'UPLAR A464 RIGMI' } },
    { callsign: 'NOTRACK' },
    { callsign: 'BAD', lastTrack: { latitude: 99, longitude: 0 } },
  ] } };
  const [p, ...rest] = parseIvaoPilots(feed);
  assert.equal(rest.length, 0, 'records without a usable position are dropped');
  assert.deepEqual(p, { id: 'UAE449', source: 'ivao', lat: 24.36, lon: 56.74, alt: 32009, gs: 478, hdg: 305,
    aircraft: 'A388', dep: 'NZAA', arr: 'OMDB', cruiseFt: 32000, route: 'UPLAR A464 RIGMI' });
  assert.deepEqual(parseIvaoPilots(null), []);
});

test('the area METAR query validates its box and reduces each station', () => {
  assert.deepEqual(parseBbox('24,54,26,56'), [24, 54, 26, 56]);
  assert.equal(parseBbox('24,54,60,56'), null, 'more than 30 degrees a side');
  assert.equal(parseBbox('26,54,24,56'), null, 'min above max');
  assert.equal(parseBbox('a,b,c,d'), null);
  const station = compactMetar({ icaoId: 'EGLL', lat: 51.48, lon: -0.45, fltCat: 'MVFR', wdir: 240, wspd: 12, wgst: 22,
    visib: '6+', clouds: [{ cover: 'FEW', base: 1200 }, { cover: 'BKN', base: 2400 }, { cover: 'OVC', base: 3800 }], temp: 9, dewp: 6, rawOb: 'METAR EGLL' });
  assert.equal(station.cat, 'MVFR');
  assert.equal(station.ceiling, 2400, 'the lowest broken or overcast layer');
  assert.equal(compactMetar({ icaoId: 'X', clouds: [{ cover: 'SCT', base: 900 }] }).ceiling, null, 'scattered is no ceiling');
});

test('the map offers the new layers and keeps their state', () => {
  for (const [key, label] of [['wxapt', 'Airport weather'], ['faavfr', 'FAA Sectional'], ['faatac', 'FAA Terminal'], ['faalo', 'FAA IFR Low'], ['faahi', 'FAA IFR High']]) {
    assert.ok(page.includes(`data-l="${key}">${label}</button>`), `${label} is a layer chip`);
    assert.ok(page.includes(`${key}:!!L.${key}`), `${label} is remembered`);
  }
  assert.match(page, /drawFaaCharts\(\);drawAirspaces\(\);drawWeather\(\);drawDayNight\(\);drawAirportWx\(\);/, 'FAA charts and airspaces under the weather, stations on top');
  for (const id of ['vatsim', 'ivao', 'opensky', 'stratos']) assert.ok(page.includes(`['${id}',`), `${id} is a traffic source`);
  assert.match(page, /TRS\.add\(id\);else TRS\.delete\(id\)/, 'several sources can be on at once');
  assert.ok(!page.includes('data-l="trl"'), 'the all-trails layer is gone');
  assert.match(page, /window\.VATSIM\.parseIvaoPilots\(feed\)/);
  assert.ok(page.includes('FAA Aeronautical Information Services (public domain)'), 'the charts are credited');
});

test('live chart tracking: the next fix on a route chart offers "Continue track on {chart}?"', async () => {
  const fs = await import('node:fs');
  const page = fs.readFileSync(new URL('../app/index.html', import.meta.url), 'utf8');
  assert.match(page, /<div id="ctAsk" role="dialog"/, 'the prompt has a place on the map');
  assert.match(page, /Continue track on '\+esc\(item\.title\)\+'\?/, 'it names the chart');
  assert.match(page, /data-ct="yes">Yes<\/button><button type="button" data-ct="no">No/, 'it asks yes or no');
  assert.match(page, /if\(ok\)\{telHideEmpty\(\);ctTick\(\)\}/, 'it is checked only while your own aircraft is live');
  assert.match(page, /if\(hit\.names\.has\(fix\)\)\{ctAsk/, 'a fix printed anywhere on the chart counts, scaled or not');
  assert.match(page, /location\.href='efb\.html#\/charts\?icao='\+encodeURIComponent\(item\.icao\)\+'&chart='/, 'yes opens that chart in Charts');
  const charts = fs.readFileSync(new URL('../app/js/efb/charts.js', import.meta.url), 'utf8');
  assert.match(charts, /ctx\.params\.get\('chart'\)/, 'Charts opens the chart a link names');
});

test('the aircraft is placed on a chart from the fixes it prints, even when not to scale', async () => {
  const { placeOnChart } = await import('../app/js/lib/chartfit.js');
  const refs = new Map([['AAAAA', { lat: 47, lon: -122 }], ['BBBBB', { lat: 47.5, lon: -122 }], ['CCCCC', { lat: 47, lon: -121.5 }], ['DDDDD', { lat: 47.5, lon: -121.5 }]]);
  const labels = [...refs].map(([text, r]) => ({ text, x: (r.lon + 123) * 100, y: (48 - r.lat) * 100 }));
  const on = placeOnChart(labels, refs, 47.001, -122.001);
  assert.equal(on.on, 'AAAAA', 'over a fix, the aircraft sits on that fix');
  assert.deepEqual([on.x, on.y], [100, 100]);
  const mid = placeOnChart(labels, refs, 47.25, -121.75);
  assert.ok(Math.abs(mid.x - 125) < 1 && Math.abs(mid.y - 75) < 1, 'between fixes it is interpolated');
  assert.ok(Math.abs(mid.rot) < .01, 'north up on a north-up chart');
  assert.equal(placeOnChart(labels, refs, 10, 10), null, 'far from every printed fix, it is not shown');
});

test('on a chart not drawn to scale, the aircraft stays on the printed leg and fixes sit on their symbols', async () => {
  const { placeOnChart } = await import('../app/js/lib/chartfit.js');
  // Three fixes in a line on the ground, printed as a dog-leg on the sheet.
  const refs = new Map([['AAAAA', { lat: 47, lon: -122 }], ['BBBBB', { lat: 47.5, lon: -122 }], ['CCCCC', { lat: 48, lon: -122 }]]);
  const labels = [{ text: 'AAAAA', x: 130, y: 500 }, { text: 'BBBBB', x: 330, y: 300 }, { text: 'CCCCC', x: 130, y: 100 }];
  // Each symbol is printed 25 units left of its name.
  const symbols = [{ x: 105, y: 500 }, { x: 305, y: 300 }, { x: 105, y: 100 }];
  const route = ['AAAAA', 'BBBBB', 'CCCCC'];
  const half = placeOnChart(labels, refs, 47.25, -122, { symbols, route });
  assert.ok(half.leg, 'it follows the leg being flown');
  assert.ok(Math.abs(half.x - 205) < 1 && Math.abs(half.y - 400) < 1, 'halfway along the first printed leg, between the two symbols');
  const at = placeOnChart(labels, refs, 47.5, -122, { symbols, route });
  assert.ok(Math.abs(at.x - 305) < 1 && Math.abs(at.y - 300) < 1, 'over a fix it sits on the symbol, not the name');
  const off = placeOnChart(labels, refs, 47.25, -119, { symbols, route });
  assert.ok(!off || !off.leg, 'far off the route it does not pretend to be on a leg');
});

test('on an approach chart the aircraft is placed by the map, not by the side view that repeats its fixes', async () => {
  const { placeOnChart, sheetOverlay } = await import('../app/js/lib/chartfit.js');
  // A 1:500 000 sheet, north up: the plan view is drawn to scale around (200, 250).
  const perDeg = 6371000 * Math.PI / 180 / (500000 * 0.0254 / 72), kx = Math.cos(36 * Math.PI / 180);
  const spot = (lat, lon) => [200 + (lon + 4) * perDeg * kx, 250 - (lat - 36) * perDeg];
  const refs = new Map([['AAAAA', { lat: 36, lon: -4 }], ['BBBBB', { lat: 36.1, lon: -4.15 }], ['CCCCC', { lat: 36.25, lon: -4.1 }]]);
  const plan = [...refs].map(([text, r]) => ({ text, r, at: spot(r.lat, r.lon) }));
  const labels = [
    { text: '1:500 000', x: 60, y: 540 },
    ...plan.map((p, i) => ({ text: p.text, x: 100 + i * 80, y: 700 })), // the side view, printed first
    ...plan.map(p => ({ text: p.text, x: p.at[0] + 25, y: p.at[1] - 8 })),
  ];
  const symbols = [...plan.map(p => ({ x: p.at[0], y: p.at[1] })), ...plan.map((p, i) => ({ x: 100 + i * 80, y: 712 })), { x: 215, y: 262 }];
  for (const [lat, lon] of [[36, -4], [36.1, -4.15], [36.15, -4.05]]) {
    const at = placeOnChart(labels, refs, lat, lon, { symbols }), want = spot(lat, lon);
    assert.ok(Math.hypot(at.x - want[0], at.y - want[1]) < 1, `${lat} ${lon} is on the map view`);
    assert.ok(Math.abs(at.rot) < .01);
  }
  assert.equal(placeOnChart(labels, refs, 38, -4, { symbols }), null, 'off the sheet, it is not shown');
  const project = (lat, lon) => [lon, -Math.log(Math.tan(Math.PI / 4 + lat * Math.PI / 360)) * 180 / Math.PI];
  const layer = sheetOverlay(labels.map(l => ({ ...l, x: l.x * 2, y: l.y * 2 })), symbols, refs, project, 2);
  const [px, py] = spot(36.25, -4.1).map(v => v * 2), [wx, wy] = project(36.25, -4.1);
  assert.ok(Math.hypot(layer.a * px - layer.b * py + layer.tx - wx, layer.b * px + layer.a * py + layer.ty - wy) < .003, 'the same map lines up as a layer');
});

test('the scale bar is as long as the distance it names, whatever the map', () => {
  const page = fs.readFileSync(new URL('../app/index.html', import.meta.url), 'utf8');
  const source = page.match(/^function mapScale\(\)\{.*$/m)[0];
  // A map on which one pixel is `nmPerPx` nautical miles, along a line of latitude on the equator.
  for (const nmPerPx of [0.0004, 0.003, 0.02, 0.09, 0.4, 3, 11]) {
    const bar = { style: {} }, txt = {};
    new Function('document', 'V', 'W', 'H', 'unvis', 'dist', `${source};mapScale()`)(
      { getElementById: id => (id === 'msBar' ? bar : txt) }, { z: 5 }, 1000, 600,
      x => [x * nmPerPx / 60, 0], (a, b) => Math.abs(a.lon - b.lon) * 60);
    const [, value, unit] = txt.textContent.match(/^([\d.]+) (NM|ft)$/), px = parseFloat(bar.style.width);
    const named = unit === 'ft' ? value / 6076.12 : Number(value);
    assert.ok(px >= 30 && px <= 84, `${txt.textContent} is ${px}px long`);
    assert.ok(Math.abs(px * nmPerPx / named - 1) < 0.02, `${txt.textContent} covers ${px * nmPerPx} NM`);
  }
});

test('aircraft from the bridge obey the traffic sources, and full screen is allowed', () => {
  const read = file => fs.readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');
  const page = read('app/index.html');
  assert.match(page, /if\(trAdsb\(\)&&live\.d\.trt!==live\.trt\)\{live\.trt=live\.d\.trt;wtMerge\(/, 'OpenSky switched off, no OpenSky aircraft');
  assert.match(page, /<button class="tel-fol" id="tFol" type="button" aria-pressed="false" aria-label="Follow the aircraft"/, 'following the aircraft is an icon in the tracking panel');
  assert.match(read('electron-main.cjs'), /const allowed = new Set\(\[[^\]]*'fullscreen'/);
  assert.match(read('app/js/efb/navigator.js'), /allow="fullscreen \*"/, 'a page opened from disk has no origin to match');
});
