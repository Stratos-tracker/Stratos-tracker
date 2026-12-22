import test from 'node:test';
import assert from 'node:assert/strict';
import { offsetLabel, airportTime, flightProgress, photoSteps, isLight, plainColour, wallpaperFor, wallpaperHtml, WALLPAPERS, currentFor, DEFAULT_HOME, moveWidget, normaliseHome, placeWidget, removeWidget, resizeWidget, WIDGETS } from '../app/js/efb/homewidgets.js';
import { parseOfp } from '../app/js/lib/flightsummary.js';

test('airport clocks label the UTC offset SimBrief publishes', () => {
  assert.equal(offsetLabel(1), '+1');
  assert.equal(offsetLabel(-9), '-9');
  assert.equal(offsetLabel(0), '+0');
  assert.equal(offsetLabel(5.5), '+5:30');
  assert.equal(offsetLabel(null), '', 'an unknown zone has no label, never a guess');
  const noon = Date.UTC(2026, 10, 18, 12, 0);
  assert.equal(airportTime(noon, -9), '03:00');
  assert.equal(airportTime(noon, 5.5), '17:30');
  assert.equal(airportTime(noon, null), '12:00', 'an unknown zone shows UTC');
});

test('the OFP keeps each airport time zone', () => {
  const ofp = parseOfp({
    origin: { icao_code: 'EGLL', timezone: '0' },
    destination: { icao_code: 'LSZH', timezone: '1' },
    general: {}, times: {}, aircraft: {}, fuel: {}, weights: {}, navlog: { fix: [] },
  });
  assert.equal(ofp.origin.timezone, 0);
  assert.equal(ofp.destination.timezone, 1);
});

test('flight progress is clamped to the trip', () => {
  assert.deepEqual(flightProgress(400, 100), { total: 400, left: 100, flown: 300, fraction: 0.75 });
  assert.equal(flightProgress(400, 900).flown, 0, 'farther than the trip means nothing flown yet');
  assert.equal(flightProgress(400, null).fraction, 0, 'no position means no progress');
  assert.equal(flightProgress(0, 10), null);
});

test('the aircraft photo is searched in the agreed order', () => {
  assert.deepEqual(photoSteps({ title: 'N8312C', sim: 'C-GTLZ', ofp: 'HB-JHK', own: 'HB-JHA' }), [
    { reg: 'N8312C' }, { reg: 'C-GTLZ' }, { reg: 'HB-JHK' }, { find: 'callsign' }, { reg: 'HB-JHA' }, { find: 'similar' }, { find: 'type' },
  ], 'title, livery tail, SimBrief, live callsign, the backup entry, a similar aircraft, then the type alone');
  assert.deepEqual(photoSteps({}), [{ find: 'callsign' }, { find: 'similar' }, { find: 'type' }], 'with nothing known it still detects');
});

test('five wallpapers: the airline, Stratos, a colour, and either logo on its own', () => {
  assert.deepEqual(WALLPAPERS.map(wall => wall.key), ['auto', 'STRATOS', 'plain', 'stratos-logo', 'airline-logo']);
  const wall = (prefs, flown = 'BAW') => { const { kind, code } = wallpaperFor(prefs, flown); return [kind, code].join(' ').trim(); };
  assert.equal(wall({ wallpaper: 'auto' }), 'picture BAW');
  assert.equal(wall({ wallpaper: 'auto' }, ''), 'picture STRATOS');
  assert.equal(wall({ wallpaper: 'auto' }, 'XXX'), 'picture STRATOS', 'an airline without a picture gets the Stratos one');
  assert.equal(wall({ wallpaper: 'auto', wallAirline: 'DLH' }), 'picture DLH', 'the pilot can keep one airline');
  assert.equal(wall({ wallpaper: 'STRATOS' }), 'picture STRATOS');
  assert.equal(wall({ wallpaper: 'plain' }), 'plain');
  assert.equal(wall({ wallpaper: 'stratos-logo' }), 'logo STRATOS');
  assert.equal(wall({ wallpaper: 'airline-logo' }), 'logo BAW');
  assert.equal(wall({ wallpaper: 'airline-logo', wallAirline: 'THY' }), 'logo THY');
  assert.equal(wall({ wallpaper: 'mountains' }), 'picture BAW', 'a wallpaper from an old version follows the flight');
});

test('the plain wallpaper takes any colour, and its text stays readable', () => {
  assert.equal(plainColour({ wallColor: '#4b1d29' }), '#4b1d29');
  assert.equal(plainColour({ wallColor: 'red;}' }), '', 'anything but a colour is ignored');
  assert.match(wallpaperHtml(wallpaperFor({ wallpaper: 'plain' }, 'BAW'), { wallColor: '#4b1d29' }), /#4b1d29/);
  assert.ok(isLight('#eef0f1') && isLight('#cbbfa9'), 'white and sand need dark text');
  assert.ok(!isLight('#24272b') && !isLight('#4b1d29') && !isLight(''), 'the dark colours keep white text');
});

test('a logo wallpaper is the logo on the airline colour, never a plain page', () => {
  const html = wallpaperHtml(wallpaperFor({ wallpaper: 'airline-logo' }, 'BAW'), {});
  assert.match(html, /class="is-logo"/);
  assert.match(html, /<img[^>]+BAW\.svg/);
  assert.match(wallpaperHtml(wallpaperFor({ wallpaper: 'airline-logo' }, 'UAL'), {}), /<b>United Airlines<\/b>/, 'without a logo file the name is set in type');
});

test('widgets are added, moved, resized and removed, each on the home screen once', () => {
  const names = home => [home.left, home.right].map(side => side.map(item => item.id));
  let home = normaliseHome(null);
  assert.deepEqual(names(home), [['flight', 'weather'], []]);
  home = placeWidget(placeWidget(home, { id: 'map', size: 'large' }), { id: 'charts', size: 'medium' });
  assert.deepEqual(names(home), [['flight', 'weather'], ['map', 'charts']]);
  assert.deepEqual(names(placeWidget(home, { id: 'map', size: 'large' }, 'left', 0)), [['map', 'flight', 'weather'], ['charts']], 'a moved widget leaves its old place');
  assert.deepEqual(names(moveWidget(home, 'weather', 1)), [['flight'], ['weather', 'map', 'charts']], 'the arrows cross to the other side');
  assert.deepEqual(names(moveWidget(home, 'map', -1)), [['flight', 'weather', 'map'], ['charts']]);
  assert.deepEqual(names(moveWidget(home, 'flight', -1)), names(home), 'the first one stays first');
  assert.equal(resizeWidget(home, 'flight').left[0].size, 'large');
  assert.equal(resizeWidget(resizeWidget(home, 'flight'), 'flight').left[0].size, 'medium', 'sizes go round');
  assert.deepEqual(names(removeWidget(home, 'map')), [['flight', 'weather'], ['charts']]);
  assert.deepEqual(names(home), [['flight', 'weather'], ['map', 'charts']], 'a change never edits the old layout');
  assert.deepEqual(names(normaliseHome(null)), [DEFAULT_HOME.left.map(item => item.id), []], 'or the default');
});

test('a damaged saved home screen is repaired, and an emptied one stays empty', () => {
  assert.deepEqual(normaliseHome({ left: [{ id: 'map', size: 'huge' }, { id: 'gone' }, null], right: [{ id: 'map', size: 'large' }] }),
    { left: [{ id: 'map', size: 'large' }], right: [] });
  assert.deepEqual(normaliseHome({ left: [], right: [] }), { left: [], right: [] });
  assert.deepEqual(normaliseHome({ left: 'x' }), normaliseHome(null));
  assert.equal(new Set(WIDGETS.map(widget => widget.id)).size, WIDGETS.length);
});

test('a saved takeoff or loadsheet counts for this departure only, for 12 hours', () => {
  const now = Date.UTC(2026, 11, 21, 12);
  assert.equal(currentFor({ at: now - 3600000, icao: 'KJFK' }, 'KJFK', now), true);
  assert.equal(currentFor({ at: now - 3600000, icao: 'KJFK' }, 'EGLL', now), false);
  assert.equal(currentFor({ at: now - 13 * 3600000, icao: 'KJFK' }, 'KJFK', now), false);
  assert.equal(currentFor(null, 'KJFK', now), false);
});
