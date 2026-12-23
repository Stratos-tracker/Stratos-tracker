/* The EFB home screen's pure parts, so the page and the tests read them the
 * same way. Nothing here touches the DOM.
 */

import { airlineByIcao } from '../lib/airlines.js';

/** SimBrief's airport UTC offset in hours as a clock label: +1, -9, +5:30. */
export function offsetLabel(hours) {
  const h = Number(hours);
  if (hours == null || hours === '' || !Number.isFinite(h)) return '';
  const sign = h < 0 ? '-' : '+';
  const whole = Math.trunc(Math.abs(h));
  const minutes = Math.round((Math.abs(h) - whole) * 60);
  return `${sign}${whole}${minutes ? `:${String(minutes).padStart(2, '0')}` : ''}`;
}

/** HH:MM at an airport `hours` from UTC, or UTC itself when the offset is unknown. */
export function airportTime(now, hours) {
  const h = Number(hours);
  const shift = hours != null && hours !== '' && Number.isFinite(h) ? h * 3600000 : 0;
  return new Date(Number(now) + shift).toISOString().slice(11, 16);
}

/** Flown and remaining distance along a total, clamped, with the fraction flown. */
export function flightProgress(totalNm, remainingNm) {
  const total = Number(totalNm);
  if (!Number.isFinite(total) || total <= 0) return null;
  const known = remainingNm != null && remainingNm !== '' && Number.isFinite(Number(remainingNm));
  const left = known ? Math.min(total, Math.max(0, Number(remainingNm))) : total;
  return { total, left, flown: total - left, fraction: (total - left) / total };
}

/** Where the flight card looks for the aircraft, in order. A `reg` step is a
 *  registration to try; a `find` step is a live lookup (the aircraft flying
 *  this callsign, or a similar aircraft of the same airline and type). */
export function photoSteps({ title = '', sim = '', ofp = '', own = '' } = {}) {
  return [
    title && { reg: title },
    sim && { reg: sim },
    ofp && { reg: ofp },
    { find: 'callsign' },
    own && { reg: own },
    { find: 'similar' },
    { find: 'type' },
  ].filter(Boolean);
}

/* ── wallpaper ──────────────────────────────────────────────────────── */

/** Airlines with their own aircraft picture in images/wallpapers/<ICAO>.webp. */
export const WALLPAPER_AIRLINES = new Set(('ACA AAL BAW DAL DLH EZY KLM QFA RYR UAL AFR SWR AUA IBE AEA TAP SAS FIN NAX WZZ VLG EIN LOT AEE THY UAE ETD QTR SVA MEA '
  + 'SIA CPA JAL ANA KAL CCA CES CSN THA MAS GIA EVA AIC ETH TAM AVA AMX JBU SWA ASA WJA FDX UPS TOM').split(' '));

/** What the home screen can show. The two airline choices show the airline of the flight, or `wallAirline`. */
export const WALLPAPERS = [
  { key: 'auto', label: 'Airline of your flight' },
  { key: 'STRATOS', label: 'Stratos' },
  { key: 'plain', label: 'Plain' },
  { key: 'stratos-logo', label: 'Stratos logo only' },
  { key: 'airline-logo', label: 'Airline logo only' },
];

/** What to draw for these preferences: the kind, and the airline it is for. */
export function wallpaperFor(prefs, flightAirline = '') {
  const choice = WALLPAPERS.some(wall => wall.key === prefs.wallpaper) ? prefs.wallpaper : 'auto';
  if (choice === 'plain') return { kind: 'plain', code: '' };
  const airline = choice === 'STRATOS' || choice === 'stratos-logo' ? '' : prefs.wallAirline || flightAirline;
  if (choice.endsWith('logo')) return { kind: 'logo', code: airlineByIcao(airline) ? airline : 'STRATOS' };
  return { kind: 'picture', code: WALLPAPER_AIRLINES.has(airline) ? airline : 'STRATOS' };
}

/** The colour of the plain wallpaper, or '' for the airline's own. */
export const plainColour = prefs => (/^#[0-9a-f]{6}$/i.test(prefs.wallColor || '') ? prefs.wallColor : '');

/** True when dark text reads better on this colour than white does. */
export function isLight(hex) {
  const [r, g, b] = [1, 3, 5].map(at => parseInt(hex.slice(at, at + 2), 16) / 255).map(v => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.19;
}

/** The pictures a wallpaper is made of. */
export function wallpaperImages({ kind, code }) {
  if (kind === 'picture') return [`images/wallpapers/${code}.webp`];
  if (kind === 'logo') return ['images/wallpapers/logo/skin.webp', code === 'STRATOS' ? 'images/stratos-wing.png' : airlineByIcao(code).logo].filter(Boolean);
  return [];
}

/** One wallpaper as markup, for the screen and for its small preview in Settings. A logo
 *  is white paint on an aircraft skin in the airline's colour: skin.webp is only light. */
export function wallpaperHtml(wall, prefs) {
  if (wall.kind === 'plain') return `<i style="background:${plainColour(prefs) || 'var(--efb-ink)'}"></i>`;
  const [first, logo] = wallpaperImages(wall);
  if (wall.kind === 'picture') return `<i style="background-image:url(${first})"></i>`;
  const airline = airlineByIcao(wall.code);
  return `<i class="is-logo" style="background-color:${airline?.ink || '#1b2a3a'}">${logo ? `<img src="${logo}" alt="">` : `<b>${airline.name}</b>`}</i>`;
}

/* ── the widgets on the home screen ─────────────────────────────────── */

/* Small is one cell, medium two side by side, large two by two. A widget is on
   the home screen once: `left` sits above the apps, `right` over the picture. */
export const WIDGETS = [
  { id: 'flight', name: 'Flight', about: 'Times, aircraft and level. Large adds the weather.', sizes: ['medium', 'large'] },
  { id: 'weather', name: 'Weather', about: 'Your departure, then your arrival once airborne.', sizes: ['small', 'medium'] },
  { id: 'todo', name: 'Before you go', about: 'What is done and what is still open.', sizes: ['medium', 'large', 'small'] },
  { id: 'map', name: 'Map', about: 'Your route and your aircraft.', sizes: ['large', 'medium'] },
  { id: 'live', name: 'Flight data', about: 'Speed, altitude, wind and the next waypoint.', sizes: ['medium', 'small'] },
  { id: 'profile', name: 'Vertical profile', about: 'Planned altitude and when to descend.', sizes: ['medium'] },
  { id: 'flights', name: 'Your flights', about: 'This flight and the last ones you flew.', sizes: ['large', 'medium'] },
  { id: 'charts', name: 'Flight charts', about: 'The charts for each part of this flight.', sizes: ['medium'] },
  { id: 'status', name: 'Status', about: 'Chart cycle, flight plan and simulator.', sizes: ['small', 'medium'] },
  { id: 'clocks', name: 'Clocks', about: 'UTC and the time at both airports.', sizes: ['medium', 'small'] },
  { id: 'aircraft', name: 'Aircraft', about: 'A photo of the aircraft you are flying.', sizes: ['medium', 'large'] },
];

export const DEFAULT_HOME = { left: [{ id: 'flight', size: 'medium' }, { id: 'weather', size: 'small' }], right: [] };

const kindOf = id => WIDGETS.find(widget => widget.id === id);
const copy = home => ({ left: [...home.left], right: [...home.right] });

/** A stored layout made safe: known widgets only, each once, in a size it has. */
export function normaliseHome(raw) {
  if (!raw || !Array.isArray(raw.left) || !Array.isArray(raw.right)) return copy(DEFAULT_HOME);
  const seen = new Set();
  const clean = list => list.filter(item => item && kindOf(item.id) && !seen.has(item.id) && seen.add(item.id))
    .map(({ id, size }) => ({ id, size: kindOf(id).sizes.includes(size) ? size : kindOf(id).sizes[0] }));
  return { left: clean(raw.left), right: clean(raw.right) };
}

export function removeWidget(home, id) {
  const keep = item => item.id !== id;
  return { left: home.left.filter(keep), right: home.right.filter(keep) };
}

/** Put a widget on one side at a position; it leaves the place it had. */
export function placeWidget(home, { id, size }, side = 'right', index = Infinity) {
  const next = removeWidget(home, id);
  next[side].splice(index, 0, { id, size });
  return next;
}

/** The next size the widget has, going round. */
export function resizeWidget(home, id) {
  const { sizes } = kindOf(id);
  const turn = item => (item.id === id ? { id, size: sizes[(sizes.indexOf(item.size) + 1) % sizes.length] } : item);
  return { left: home.left.map(turn), right: home.right.map(turn) };
}

/** One place earlier (-1) or later (+1), crossing from one side to the other. */
export function moveWidget(home, id, step) {
  const side = home.left.some(item => item.id === id) ? 'left' : 'right';
  const at = home[side].findIndex(item => item.id === id);
  const to = at + step;
  if (at < 0) return home;
  if (to >= 0 && to < home[side].length) return placeWidget(home, home[side][at], side, to);
  if (side === 'left' && step > 0) return placeWidget(home, home.left[at], 'right', 0);
  if (side === 'right' && step < 0) return placeWidget(home, home.right[at], 'left');
  return home;
}

/** A saved result counts for this departure only: same airport, last 12 hours. */
export function currentFor(record, icao, now = Date.now()) {
  if (!record || !(now - Number(record.at) < 12 * 3600000)) return false;
  return !record.icao || !icao || record.icao === icao;
}
