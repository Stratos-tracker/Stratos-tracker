/* Stratos EFB: the tablet a crew opens before a flight.
 *
 * The shell owns the home screen, the lock, routing, preferences, the clocks
 * and the connection state, and loads each app when it is opened. An app owns
 * its own data and says plainly when a source is unavailable.
 *
 * Nothing here invents data: the flight comes from the route and the stored
 * SimBrief plan, the numbers from the bridge, and "Before you go" from what the
 * other apps really worked out for this flight. homeData() gathers all of it
 * once for the home screen's widgets (efb/homescreen.js, efb/widgets.js).
 */

import {
  esc, fmtFl, connectionText, loadPrefs, savePrefs, currentPlan,
  loadRoute, loadRouteMeta, loadTakeoff, loadWbUplink, onLive, onPlanChange, flightPhase,
  refreshPlan, weatherFor,
} from './efb/common.js';
import { displayVersion } from './lib/version.js';
import { needsPro, hasPro, offSale, proGateHtml, refreshPro } from './pro.js';
import { applyAirline, resolveAirline } from './lib/airlines.js';
import { currentFor, flightProgress, photoSteps, isLight, plainColour, wallpaperFor, wallpaperHtml, wallpaperImages } from './efb/homewidgets.js';
import { createHomeScreen } from './efb/homescreen.js';
import { utc } from './efb/widgets.js';
import { appIcon, glyph } from './efb/icons.js';
import { airlineMark } from './data/airline-marks.js';
import { findAirport } from './data/airports.js';
import { normalizeRegistration } from './lib/aircraftphoto.js';
import { registrationFromTitle } from './lib/aircraftreg.js';
import { findAircraftPhoto } from './lib/aircraftgallery.js';
import { identifyAircraft, IMAGES as AIRCRAFT_IMAGES } from './lib/aircraft.js';
import { CHECKLIST_PROFILES, GENERIC_PROFILE, detectAircraft, progressOf } from './lib/checklists.js';
import { distanceNm } from './lib/geo.js';
import { routeProgress } from './lib/planner.js';
import { parseMetar } from './lib/routeweather.js';
import { getFlights } from './lib/store.js';
import { sunElevation } from './lib/sun.js';

/* The list of apps, the home screen, the router and the page titles all read this list,
   in the order a flight uses it. */
export const APPS = [
  { id: 'briefing', name: 'Flight', subtitle: 'Operational flight plan', module: './efb/briefing.js' },
  { id: 'simbrief', name: 'SimBrief', subtitle: 'Plan a flight', module: './efb/simbrief.js' },
  { id: 'navigator', name: 'Map', subtitle: 'Moving map', module: './efb/navigator.js' },
  { id: 'charts', name: 'Charts', subtitle: 'Airport and procedure charts', module: './efb/charts.js' },
  { id: 'performance', name: 'Performance', subtitle: 'Takeoff and landing', module: './efb/performance.js' },
  { id: 'weightbalance', name: 'Loadsheet', subtitle: 'Weight and balance', module: './efb/weightbalance.js' },
  { id: 'fuel', name: 'Fuel', subtitle: 'Block fuel and reserves', module: './efb/fuel.js' },
  { id: 'weather', name: 'Weather', subtitle: 'METAR, TAF, winds and SIGMETs', module: './efb/weather.js' },
  { id: 'checklists', name: 'Checklists', subtitle: 'Normal and emergency procedures', module: './efb/checklists.js' },
  { id: 'airport', name: 'Airports', subtitle: 'Runways, frequencies and ground chart', module: './efb/airport.js' },
  { id: 'flightplan', name: 'Route Builder', subtitle: 'Build a route and send it to the map', module: './efb/flightplan.js' },
  { id: 'routes', name: 'Route Finder', subtitle: 'Real flights to fly', module: './efb/routes.js' },
  { id: 'cabin', name: 'Cabin', subtitle: 'Passenger announcements', module: './efb/cabin.js' },
  { id: 'ground', name: 'GSX', subtitle: 'Boarding, fuel, catering and pushback', module: './efb/ground.js' },
  { id: 'online', name: 'Online', subtitle: 'VATSIM controllers and phraseology', module: './efb/online.js' },
  { id: 'tools', name: 'Tools', subtitle: 'Descent, holding, crosswind and conversions', module: './efb/tools.js' },
  { id: 'notepad', name: 'Scratchpad', subtitle: 'Kept on this device', module: './efb/notepad.js' },
  { id: 'logbook', name: 'Logbook', subtitle: 'Recorded flights', module: './efb/logbook.js' },
  { id: 'settings', name: 'Settings', subtitle: 'Preferences and connections', module: './efb/settings.js' },
];

const HOME = 'home';
const DOCK = ['briefing', 'charts', 'navigator', 'weather', 'performance'];
/* These need the width: the list of apps folds to its icons beside them. */
const WIDE = ['navigator', 'charts', 'flightplan', 'simbrief'];

/* Addresses from earlier versions: bookmarks, installed icons and phone links
   still land on the app that does that job now. */
const LEGACY_ROUTES = {
  live: 'navigator', map: 'navigator', store: 'tools', vatsim: 'online', phraseology: 'online?tab=phraseology',
  descent: 'tools', holding: 'tools?tab=holding', crosswind: 'tools?tab=crosswind', converter: 'tools?tab=converter',
  chrono: 'tools?tab=chrono', aircraftref: 'tools?tab=aircraftref', briefcard: 'tools?tab=briefcard',
};

const state = {
  prefs: loadPrefs(), app: null, query: '', cleanup: null, plan: null, route: [], live: null,
  liveCallsign: '', airline: null, clockTimer: null, weather: {}, flights: null, photo: null, photoKey: '', drawnAt: 0,
};
const dom = {};
const byId = id => document.getElementById(id);
const setText = (id, text) => { const el = byId(id); if (el && el.textContent !== text) el.textContent = text; };

/* ── the flight ─────────────────────────────────────────────────────── */

/* A route built in Route Builder carries the plan it came from in the shared
   record, so it names its own airports and cruise. The SimBrief plan supplies
   the callsign and the aircraft, and only while it is this route's own city
   pair: a plan left from an earlier flight is never read as this one. */
function flightParts(plan) {
  const ofp = plan && plan.ofp;
  const meta = loadRouteMeta();
  const own = meta.plan || null;
  if (!own) {
    if (!ofp) return null;
    const origin = (ofp.origin && ofp.origin.icao) || '';
    const destination = (ofp.destination && ofp.destination.icao) || '';
    if (!origin && !destination && !(ofp.flight && ofp.flight.callsign)) return null;
    return {
      callsign: (ofp.flight && ofp.flight.callsign) || '',
      origin,
      destination,
      aircraft: (ofp.aircraft && (ofp.aircraft.icao || ofp.aircraft.type)) || '',
      cruise: ofp.flight && ofp.flight.cruiseFt ? fmtFl(ofp.flight.cruiseFt) : '',
      alternate: (ofp.alternate && ofp.alternate.icao) || '',
    };
  }
  const origin = (own.origin && own.origin.id) || '';
  const destination = (own.destination && own.destination.id) || '';
  if (!origin && !destination) return null;
  const sameFlight = Boolean(ofp && origin && destination
    && ((ofp.origin && ofp.origin.icao) || '') === origin
    && ((ofp.destination && ofp.destination.icao) || '') === destination);
  return {
    callsign: sameFlight ? (ofp.flight && ofp.flight.callsign) || '' : '',
    origin,
    destination,
    aircraft: sameFlight ? (ofp.aircraft && (ofp.aircraft.icao || ofp.aircraft.type)) || '' : '',
    cruise: meta.cruiseAlt ? fmtFl(meta.cruiseAlt) : (sameFlight && ofp.flight && ofp.flight.cruiseFt ? fmtFl(ofp.flight.cruiseFt) : ''),
    alternate: (own.alternate && own.alternate.id) || (sameFlight && ofp.alternate ? ofp.alternate.icao : '') || '',
  };
}

/* The SimBrief plan describes this flight only while its airports match. */
function planOfp(parts) {
  const ofp = state.plan && state.plan.ofp;
  if (!ofp || !parts) return null;
  const same = (ofp.origin && ofp.origin.icao) === parts.origin && (ofp.destination && ofp.destination.icao) === parts.destination;
  return same ? ofp : null;
}

const located = p => p && Number.isFinite(Number(p.lat)) && Number.isFinite(Number(p.lon)) && p.lat !== null && p.lat !== '';

/** Everything the widgets draw from, gathered once per update. */
function homeData() {
  const now = Date.now();
  const parts = flightParts(state.plan);
  const ofp = planOfp(parts);
  const snapshot = state.live && state.live.status === 'live' ? state.live.snapshot : null;
  const t = (snapshot && snapshot.telemetry) || null;
  const airborne = Boolean(t && !t.onGround);
  const from = [ofp && ofp.origin, state.route[0]].find(located);
  const to = [ofp && ofp.destination, state.route[state.route.length - 1]].find(located);
  // The plan's own route length, else the great circle between the airports.
  const total = (ofp && ofp.distanceNm) || (from && to ? distanceNm(from, to) : null);
  // SimBrief's own fixes stand in until a route is loaded.
  const route = state.route.length > 1 ? state.route : (ofp ? [ofp.origin, ...(ofp.fixes || []), ofp.destination] : []).filter(located).map(f => ({ id: f.ident || f.icao, lat: Number(f.lat), lon: Number(f.lon), altFt: f.altFt }))
    .filter((f, i, all) => !i || f.id !== all[i - 1].id);
  const along = t ? routeProgress(route, t) : null;
  const togo = !t || !to ? null : along && along.onRoute ? along.remainingNm : distanceNm(t, to);
  const progress = flightProgress(total, togo);
  const moving = airborne && t.gs > 50;
  const fix = along && along.onRoute ? route[along.legIndex] : null;
  const name = airport => String((airport && airport.name) || '').replace(/ (Intl|International|Airport)\b\.?/g, '');
  const cities = parts ? [[parts.origin, ofp && ofp.origin], [parts.destination, ofp && ofp.destination]].map(([icao, a]) => name(a) || name(findAirport(icao)) || icao || '----') : [];
  const source = photoSources(parts, ofp, t);
  const airline = state.airline && state.airline.airline;
  return {
    now, parts, ofp, t, airborne, total, airline, names: cities,
    phase: t ? flightPhase(snapshot) : null,
    route,
    along: along && along.onRoute ? along : null,
    left: progress ? progress.left : null,
    fraction: progress ? progress.fraction : null,
    dep: ofp && ofp.times && ofp.times.depUtc,
    arr: ofp && ofp.times && ofp.times.arrUtc,
    eta: moving && togo != null ? now + (togo / t.gs) * 3600000 : null,
    next: fix ? { id: fix.id, eta: moving ? now + (distanceNm(t, fix) / t.gs) * 3600000 : null } : null,
    callsign: (parts && parts.callsign) || state.liveCallsign || 'Your flight',
    reg: source.title || source.sim || source.ofp || source.own || (state.photo && state.photo.reg) || '',
    type: source.type || '',
    connection: connectionText(state.live ? state.live.status : 'offline'),
    stations: parts ? [...new Set([parts.origin, parts.destination, parts.alternate].filter(Boolean))] : [],
    weather: state.weather,
    ready: readiness(parts, ofp),
    flights: state.flights,
    photo: state.photo,
    mark: airline ? airlineMark(airline.icao) || airline.logo || '' : '',
  };
}

/* ── preferences, airline, wallpaper ────────────────────────────────── */

function applyPreferences() {
  document.documentElement.dataset.efbMotion = state.prefs.motion === 'reduced' ? 'reduced' : 'full';
  applyAirlineState();
}

/* A resolved airline is always a record from the airline table, or none at
   all: never a name invented from a three-letter string. */
function applyAirlineState() {
  state.airline = resolveAirline(state.prefs, state.plan, state.liveCallsign);
  applyAirline(state.airline.airline);
  syncWallpaper();
  syncHome();
  window.dispatchEvent(new CustomEvent('stratos:efb-airline', { detail: state.airline }));
}

/* Day or night over the departure airport, else where the aircraft is,
   else by this device's own clock. */
function sunHeight() {
  const ofp = planOfp(flightParts(state.plan));
  const live = state.live && state.live.status === 'live' && state.live.snapshot && state.live.snapshot.telemetry;
  const place = [live, ofp && ofp.origin, state.route[0]].find(located);
  if (place) return sunElevation(Date.now(), Number(place.lat), Number(place.lon));
  const hour = new Date().getHours();
  return hour >= 7 && hour < 18 ? 30 : (hour >= 5 && hour < 7) || (hour >= 18 && hour < 20) ? 0 : -30;
}

function syncWallpaper() {
  if (!dom.wall) return;
  const airline = state.airline && state.airline.airline;
  const wall = wallpaperFor(state.prefs, airline ? airline.icao : '');
  const plain = wall.kind === 'plain' ? plainColour(state.prefs) : '';
  document.body.classList.toggle('on-light-wall', Boolean(plain) && isLight(plain));
  dom.wall.dataset.sky = sunHeight() < -4 ? 'night' : 'day';
  dom.wall.dataset.kind = wall.kind;
  const name = [wall.kind, wall.code, plain].join(' ');
  if (dom.wall.dataset.wall === name) return;
  dom.wall.dataset.wall = name;
  Promise.all(wallpaperImages(wall).map(src => { const image = new Image(); image.src = src; return image.decode().catch(() => {}); })).then(() => {
    if (dom.wall.dataset.wall !== name) return;
    const old = [...dom.wall.children];
    dom.wall.insertAdjacentHTML('beforeend', wallpaperHtml(wall, state.prefs));
    setTimeout(() => old.forEach(el => el.remove()), 900);
  });
}

/* The EFB has its own display setting: a tablet by the window is read by day
   while the Flight Deck map beside it stays dark. */
const THEME_KEY = 'stratos.efb.theme';
const THEMES = ['day', 'night', 'contrast'];
export function setTheme(name) {
  const theme = THEMES.includes(name) ? name : 'night';
  try { localStorage.setItem(THEME_KEY, theme); } catch (_) { /* private mode */ }
  document.documentElement.dataset.theme = theme;
  syncThemeButtons();
  window.dispatchEvent(new CustomEvent('stratos:efb-theme', { detail: theme }));
}
/* The desktop window itself, so it stays full screen from page to page; in a browser, this page. */
function toggleFullscreen() {
  if (window.stratosDesktop?.toggleFullscreen) window.stratosDesktop.toggleFullscreen();
  else if (document.fullscreenElement) document.exitFullscreen();
  else document.documentElement.requestFullscreen().catch(() => {});
}
function syncThemeButtons() {
  const day = document.documentElement.dataset.theme === 'day';
  for (const button of document.querySelectorAll('[data-theme-toggle]')) {
    button.innerHTML = glyph(day ? 'night' : 'day');
    button.title = day ? 'Night display' : 'Day display';
    button.setAttribute('aria-label', button.title);
  }
}

/* ── the aircraft's photograph ───────────────────────────────────────── */

/** What is known about the aircraft, from the simulator first and then the plan. */
function photoSources(parts, ofp, t) {
  const livery = String((t && t.aircraft) || (parts && parts.aircraft) || '').trim();
  state.livery = livery;
  return {
    own: normalizeRegistration(manualRegs()[livery]),
    ofp: normalizeRegistration(ofp && ofp.aircraft && ofp.aircraft.reg),
    title: normalizeRegistration(registrationFromTitle(t && t.aircraft)),
    sim: normalizeRegistration(t && t.registration),
    callsign: (parts && parts.callsign) || (t && t.callsign) || '',
    // The simulator's own type (X-Plane acf_ICAO, MSFS ATC MODEL), then the plan's.
    type: (t && t.aircraftType) || (parts && parts.aircraft) || '',
  };
}

/* Registrations the pilot typed, per simulator aircraft (its livery title):
   a backup for when detection finds no aircraft. */
const REG_KEY = 'stratos.efb.registrations';
function manualRegs() {
  try { return JSON.parse(localStorage.getItem(REG_KEY) || '{}') || {}; } catch (_) { return {}; }
}
function askRegistration() {
  const livery = state.livery;
  if (!livery) { window.alert('Load a flight or connect the simulator first, so Stratos knows which aircraft this is.'); return; }
  const all = manualRegs();
  const typed = window.prompt(`Registration for ${livery}, used when Stratos cannot detect the aircraft (leave empty to clear):`, all[livery] || '');
  if (typed === null) return;
  const reg = normalizeRegistration(typed);
  if (typed.trim() && !reg) { window.alert(`${typed.trim()} is not a registration Stratos can look up.`); return; }
  if (reg) all[livery] = reg; else delete all[livery];
  try { localStorage.setItem(REG_KEY, JSON.stringify(all)); } catch (_) { /* private mode */ }
  loadPhoto(true);
}

/* The exact airframe when Stratos can find it, else a labelled stand-in, else an
   illustration. The photographer's credit and the Planespotters link are
   required by their terms. Nothing is looked up until a widget shows it. */
function loadPhoto(force = false) {
  if (!dom.screen || !dom.screen.has('aircraft')) return;
  const parts = flightParts(state.plan);
  const live = state.live && state.live.status === 'live' && state.live.snapshot;
  const sources = photoSources(parts, planOfp(parts), live && live.telemetry);
  const key = JSON.stringify(sources);
  if (!sources.type && !sources.callsign) return;
  if (key === state.photoKey && !force) return;
  state.photoKey = key;
  const silhouette = identifyAircraft({ simulator: sources.type }).image || AIRCRAFT_IMAGES.generic;
  const drawing = { src: silhouette, alt: 'Drawing of the aircraft type: no photo found', silhouette: true };
  findAircraftPhoto(photoSteps(sources), {
    callsign: sources.callsign, type: sources.type, silhouette, identity: key,
  }, { force }).then(answer => {
    if (state.photoKey !== key) return;
    const by = answer.photo && (answer.photo.photographer || 'Planespotters contributor');
    state.photo = answer.kind === 'silhouette' ? drawing : {
      src: answer.photo.src,
      alt: `${answer.registration}, photographed by ${by}`,
      link: answer.photo.link,
      credit: `${answer.kind === 'exact' ? '' : `${answer.label}, `}${answer.registration} © ${by}, planespotters.net`,
      reg: answer.kind === 'exact' ? answer.registration : '',
    };
    syncHome();
  }).catch(() => { if (state.photoKey === key) { state.photo = drawing; syncHome(); } });
}

/* ── home: weather, what is ready, the apps ─────────────────────────── */

/* Weather for the flight's airports: asked when the flight or the home screen
   changes, and weatherFor keeps each answer for five minutes. */
function loadHomeWeather() {
  const parts = flightParts(state.plan);
  if (!parts || state.app !== HOME) return;
  for (const icao of new Set([parts.origin, parts.destination, parts.alternate].filter(Boolean))) {
    const known = state.weather[icao];
    if (known && Date.now() - known.at < (known.failed ? 5 : 10) * 60000) continue;
    state.weather[icao] = { ...known, at: Date.now() };
    weatherFor(icao).then(record => {
      const metar = record && record.metar ? parseMetar(record.metar) : null;
      state.weather[icao] = { at: Date.now(), metar, failed: !metar };
      syncHome();
    });
  }
}

function loadFlights() {
  getFlights().then(flights => {
    state.flights = (flights || []).sort((a, b) => (Number(b.startTime) || 0) - (Number(a.startTime) || 0)).slice(0, 4);
  }).catch(() => { state.flights = []; }).then(syncHome);
}

/* What the other apps have worked out for this flight. `short` is the same
   answer in the space the list of apps has. */
function readiness(parts, ofp) {
  const locked = id => needsPro({ id }) && !hasPro();
  const rows = [];
  rows.push(ofp ? { app: 'briefing', task: 'Flight plan', state: `Received ${utc(ofp.fetchedAt)}`, tone: 'ok' }
    : { app: 'briefing', task: 'Flight plan', state: parts ? 'Your own route' : 'Open', tone: parts ? 'ok' : '' });

  const ends = parts ? [parts.origin, parts.destination].filter(Boolean) : [];
  const known = ends.map(icao => [icao, state.weather[icao] || {}]);
  const low = known.filter(([, w]) => w.metar && /IFR/.test(w.metar.flightCategory) && w.metar.flightCategory !== 'MVFR').map(([icao, w]) => `${icao} ${w.metar.flightCategory}`);
  const read = known.length > 0 && known.every(([, w]) => w.metar || w.failed);
  rows.push({ app: 'weather', task: 'Weather', state: !ends.length ? 'Open' : !read ? 'Reading' : low.length ? low.join(', ') : known.some(([, w]) => w.failed) ? 'No report' : 'Good at both ends',
    short: low.length ? low[0] : '', tone: read && !low.length && !known.some(([, w]) => w.failed) ? 'ok' : '' });

  const takeoff = loadTakeoff();
  const speeds = !locked('performance') && currentFor(takeoff, parts && parts.origin) ? `V1 ${takeoff.v1}` : '';
  rows.push({ app: 'performance', task: 'Take-off speeds', state: locked('performance') ? 'Stratos Pro' : speeds ? `${speeds}, VR ${takeoff.vr}, V2 ${takeoff.v2}` : 'Open', short: speeds, tone: speeds ? 'ok' : '' });

  const sheet = loadWbUplink();
  const sent = !locked('weightbalance') && sheet && currentFor(sheet, '') && sheet.towKg;
  const weight = sent ? (state.prefs.units === 'lb' ? `${(sheet.towKg * 2.20462 / 1000).toFixed(1)} klb` : `${(sheet.towKg / 1000).toFixed(1)} t`) : '';
  rows.push({ app: 'weightbalance', task: 'Loadsheet', state: locked('weightbalance') ? 'Stratos Pro' : weight ? `Take-off ${weight}` : 'Open', short: weight, tone: weight ? 'ok' : '' });

  const matched = detectAircraft({ aircraft: (parts && parts.aircraft) || '' });
  const profile = CHECKLIST_PROFILES.find(item => item.key === matched.profileKey) || GENERIC_PROFILE;
  let checks = {};
  try { checks = JSON.parse(localStorage.getItem(`stratos.efb.checklist.${profile.key}`) || '{}') || {}; } catch (_) { /* damaged: none ticked */ }
  const done = progressOf(profile, checks);
  rows.push({ app: 'checklists', task: 'Checklist', state: `${done.done} of ${done.total}`, short: done.done ? `${done.done} of ${done.total}` : '', tone: done.complete ? 'ok' : '' });
  return rows;
}

const tile = (app, extra = '') => `<a class="hi${extra}" href="#/${app.id}" data-open="${app.id}"><i>${appIcon(app.id)}</i><span>${esc(app.name)}</span></a>`;

function renderApps() {
  const apps = APPS.filter(app => !offSale(app.id));
  dom.nav.innerHTML = apps.map(app => `<a class="en-item" href="#/${app.id}" data-open="${app.id}" title="${esc(app.name)}">${appIcon(app.id, 21)}<span>${esc(app.name)}</span><small></small></a>`).join('');
  // A phone has the tab bar instead of the dock, so there the grid shows every app.
  dom.grid.innerHTML = apps.map(app => tile(app, DOCK.includes(app.id) ? ' in-dock' : '')).join('');
  dom.dock.innerHTML = DOCK.map(id => tile(APPS.find(app => app.id === id))).join('');
}

function syncHome() {
  state.drawnAt = Date.now();
  if (dom.screen && state.app === HOME) dom.screen.sync();
  renderSide();
  updateLock();
}

function showHome() {
  const from = state.app;
  closeApp();
  state.app = HOME;
  document.body.classList.add('view-home');
  document.body.classList.toggle('from-app', Boolean(from && from !== HOME));
  dom.home.hidden = false;
  markActive(HOME);
  document.title = 'Stratos EFB';
  syncWallpaper();
  syncHome();
  loadHomeWeather();
  loadFlights();
  loadPhoto();
}

/* ── beside an app: the flight and the other apps ───────────────────── */

function renderSide() {
  if (!dom.side) return;
  const parts = flightParts(state.plan);
  const ofp = planOfp(parts);
  const airline = state.airline && state.airline.airline;
  const mark = airline ? airlineMark(airline.icao) || airline.logo : '';
  dom.side.innerHTML = `${mark ? `<img src="${esc(mark)}" alt="${esc(airline.name)}">` : ''}<span>${parts
    ? `<b>${esc(parts.callsign || 'Your flight')}</b><small>${esc(parts.origin || '----')} to ${esc(parts.destination || '----')}</small>`
    : '<b>Stratos EFB</b><small>No flight loaded</small>'}</span>`;
  setText('side-foot', ofp ? `Flight plan received ${utc(ofp.fetchedAt)}` : `EFB ${displayVersion()}`);
  const short = Object.fromEntries(readiness(parts, ofp).map(row => [row.app, row.short || '']));
  for (const item of dom.nav.children) {
    const status = item.lastElementChild;
    const text = short[item.dataset.open] || '';
    if (status.textContent !== text) status.textContent = text;
  }
}

function setConnection(status) {
  const name = status.status === 'live' ? 'live' : status.status === 'offline' ? 'offline' : 'connecting';
  for (const el of document.querySelectorAll('[data-conn]')) {
    el.dataset.state = name;
    el.querySelector('span').textContent = connectionText(status.status);
    el.title = status.detail || (status.health ? `Bridge ${status.health.version || ''}` : 'Simulator connection');
  }
}

function updateClock() {
  const time = new Date().toISOString().slice(11, 16);
  for (const el of document.querySelectorAll('[data-utc]')) el.textContent = time;
  setText('home-date', new Date().toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' }));
  syncWallpaper();
  syncHome();
}

/* ── lock screen ────────────────────────────────────────────────────── */

function updateLock() {
  if (!dom.lock || dom.lock.hidden) return;
  const now = new Date();
  setText('lk-date', now.toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' }));
  setText('lk-time', now.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }));
  const parts = flightParts(state.plan);
  const ofp = planOfp(parts);
  const dep = ofp && ofp.times && ofp.times.depUtc;
  byId('lk-flight').innerHTML = parts ? `<b>${esc(parts.callsign || 'Your flight')}</b>
    <span>${esc(parts.origin || '----')} to ${esc(parts.destination || '----')}${dep ? `, ${utc(dep)} UTC` : ''}</span>` : '';
}

function setupLock() {
  const lock = byId('efb-lock');
  if (!lock) return;
  // Once per visit, and only when the bag itself is opened: moving between
  // Stratos pages, or following a link to one app, goes straight in.
  try {
    if (sessionStorage.getItem('stratos.efb.unlocked')) return;
    sessionStorage.setItem('stratos.efb.unlocked', '1');
    const from = document.referrer ? new URL(document.referrer) : null;
    if (from && from.origin === location.origin && /\/(app|phone)(\/|$)/.test(from.pathname)) return;
  } catch (_) { /* no storage or an unreadable referrer: show the lock */ }
  if (/^#\/(?!home)[a-z]/i.test(location.hash || '')) return;
  dom.lock = lock;
  document.body.classList.add('efb-locked');
  lock.hidden = false;
  updateLock();

  const onKey = event => {
    if (event.key === 'Tab' || event.metaKey || event.ctrlKey || event.altKey) return;
    event.preventDefault();
    event.stopPropagation();
    open();
  };
  const drag = swipeUp(lock, {
    move(rise, height) {
      lock.style.transform = `translate3d(0, ${-rise}px, 0)`;
      lock.style.opacity = String(1 - Math.max(0, Math.min(1, rise / height)) * 0.6);
    },
    start() { lock.classList.add('lk-drag'); },
    end(done) {
      lock.classList.remove('lk-drag');
      if (done) { open(); return; }
      lock.style.transform = '';
      lock.style.opacity = '';
    },
  });
  function open() {
    if (lock.dataset.opening) return;
    lock.dataset.opening = '1';
    document.removeEventListener('keydown', onKey, true);
    drag.detach();
    lock.style.transform = 'translate3d(0, -100%, 0)';
    lock.style.opacity = '0';
    document.body.classList.remove('efb-locked');
    setTimeout(() => { lock.hidden = true; lock.removeAttribute('style'); }, 480);
  }
  document.addEventListener('keydown', onKey, true);
  byId('lk-open').focus({ preventScroll: true });
}

/* An upward swipe followed by the finger: `move(rise, height)` while dragging,
   `end(done)` on release, where done is a swipe past 15% of the screen, a quick
   flick, or a tap. Pulling down meets resistance. */
function swipeUp(el, { move, start, end }) {
  let from = null, lastY = 0, lastT = 0, speed = 0;
  const height = () => window.innerHeight || el.clientHeight || 800;
  const down = event => {
    from = event.clientY; lastY = from; lastT = event.timeStamp; speed = 0;
    try { el.setPointerCapture(event.pointerId); } catch (_) { /* synthetic event */ }
    start();
  };
  const moveTo = event => {
    if (from == null) return;
    speed = (lastY - event.clientY) / Math.max(1, event.timeStamp - lastT);
    lastY = event.clientY; lastT = event.timeStamp;
    const raw = from - event.clientY;
    move(raw >= 0 ? raw : -Math.min(40, Math.sqrt(-raw) * 3), height());
  };
  const up = event => {
    if (from == null) return;
    const rise = from - event.clientY;
    from = null;
    end(rise > height() * 0.15 || (rise > 12 && speed > 0.45) || Math.abs(rise) < 8);
  };
  const cancel = () => { if (from != null) { from = null; end(false); } };
  const handlers = { pointerdown: down, pointermove: moveTo, pointerup: up, pointercancel: cancel };
  for (const [name, fn] of Object.entries(handlers)) el.addEventListener(name, fn);
  return { detach() { for (const [name, fn] of Object.entries(handlers)) el.removeEventListener(name, fn); } };
}

/* ── routing ────────────────────────────────────────────────────────── */

function markActive(id) {
  for (const item of document.querySelectorAll('#efb-nav [data-open]')) {
    if (item.dataset.open === id) {
      item.setAttribute('aria-current', 'page');
      item.scrollIntoView({ block: 'nearest' });
    } else item.removeAttribute('aria-current');
  }
}

function parseRoute() {
  const [id, query] = location.hash.replace(/^#\/?/, '').split('?');
  return { id: id || '', params: new URLSearchParams(query || '') };
}

export function closeApp() {
  if (state.cleanup) {
    try { state.cleanup(); } catch (_) { /* an app must not block the shell */ }
    state.cleanup = null;
  }
  state.app = null;
  state.query = '';
  if (dom.body) dom.body.innerHTML = '';
  if (dom.actions) dom.actions.innerHTML = '';
}

async function openApp(id, params = new URLSearchParams()) {
  const app = APPS.find(item => item.id === id);
  // Same app and same query: nothing to do. A new query (#/airport?icao=EGLL
  // while KSEA is open) remounts it, since each app reads ctx.params once.
  const query = params.toString();
  if (state.app === app.id && state.query === query) return;
  closeApp();
  if (dom.screen) dom.screen.pause();
  document.body.classList.remove('view-home', 'from-app');
  document.body.classList.toggle('is-wide', WIDE.includes(app.id));
  dom.home.hidden = true;
  state.app = app.id;
  state.query = query;
  markActive(app.id);
  dom.title.textContent = app.name;
  dom.sub.textContent = app.subtitle;
  renderSide();
  document.body.dataset.app = app.id;
  document.title = `${app.name}, Stratos EFB`;
  dom.body.scrollTop = 0;
  if (needsPro(app) && !hasPro()) {
    dom.body.innerHTML = proGateHtml(app);
    refreshPro().then(pro => { if (pro && state.app === app.id) { state.app = null; openApp(app.id, params); } });
    return;
  }

  const ctx = {
    params,
    prefs: () => loadPrefs(),
    setPrefs(patch) { state.prefs = savePrefs(patch); applyPreferences(); },
    setTheme,
    go(destination, search = {}) {
      const suffix = new URLSearchParams(search).toString();
      location.hash = `#/${destination}${suffix ? `?${suffix}` : ''}`;
    },
    home: () => { location.hash = `#/${HOME}`; },
    setActions(html) { dom.actions.innerHTML = html || ''; },
    setSubtitle(text) { dom.sub.textContent = text || ''; },
    plan: () => state.plan,
    route: () => state.route,
    refreshPlan,
    notify(message, tone = '') {
      const notice = document.createElement('div');
      notice.className = `e-notice ${tone}`.trim();
      notice.setAttribute('role', 'status');
      notice.textContent = message;
      dom.body.prepend(notice);
      setTimeout(() => notice.remove(), 6000);
    },
  };

  try {
    const module = await import(app.module);
    // Another app may have been opened while this one was loading.
    if (state.app !== app.id || state.query !== query) return;
    const result = await module.mount(dom.body, ctx);
    if (result && typeof result.destroy === 'function') {
      if (state.app === app.id && state.query === query) state.cleanup = result.destroy;
      else result.destroy();
    }
  } catch (error) {
    console.error(error);
    if (state.app !== app.id) return;
    dom.body.innerHTML = `<div class="e-notice bad"><div><b>${esc(app.name)} could not start.</b><br>${esc(error.message)}</div></div>
      <button class="e-btn" type="button" data-retry>Retry</button>`;
    dom.body.querySelector('[data-retry]').addEventListener('click', () => { state.app = null; openApp(app.id, params); });
  }
}

function route() {
  const { id, params } = parseRoute();
  if (LEGACY_ROUTES[id]) {
    // Rewrite the address too, so a reload or a shared link uses the current name.
    const [target, own] = LEGACY_ROUTES[id].split('?');
    const search = new URLSearchParams(own || '');
    for (const [key, value] of params) search.set(key, value);
    history.replaceState(null, '', `#/${target}${search.toString() ? `?${search}` : ''}`);
    openApp(target, search);
    return;
  }
  if (APPS.some(app => app.id === id) && !offSale(id)) { openApp(id, params); return; }
  if (id !== HOME) history.replaceState(null, '', `#/${HOME}`);
  showHome();
}

/* ── start ──────────────────────────────────────────────────────────── */

function bindEvents() {
  document.addEventListener('click', event => {
    const open = event.target.closest('[data-open]');
    if (open) {
      // The app grows out of the icon that was pressed.
      const box = open.getBoundingClientRect();
      dom.shell.style.transformOrigin = `${box.left + box.width / 2}px ${box.top + box.height / 2}px`;
    }
    if (event.target.closest('[data-fullscreen]')) toggleFullscreen();
    if (event.target.closest('[data-theme-toggle]')) setTheme(document.documentElement.dataset.theme === 'day' ? 'night' : 'day');
    if (event.target.closest('[data-import]')) importPlan(true);
    if (event.target.closest('[data-photo-find]')) loadPhoto(true);
    if (event.target.closest('[data-photo-reg]')) askRegistration();
    const edit = event.target.closest('[data-edit]');
    if (edit) editHome(edit.dataset.edit);
  });
  window.addEventListener('hashchange', route);
  window.addEventListener('storage', event => { if (event.key === THEME_KEY && event.newValue) setTheme(event.newValue); });
  document.addEventListener('keydown', event => {
    if (event.key !== 'Escape') return;
    if (/^(INPUT|TEXTAREA|SELECT)$/.test(event.target.tagName || '')) { event.target.blur(); return; }
    if (document.querySelector('dialog[open]')) return;
    if (state.app && state.app !== HOME) location.hash = `#/${HOME}`;
    else if (dom.screen) dom.screen.setEditing(false);
  });
}

/* The buttons over the home screen while it is being edited. */
function editHome(what) {
  if (what === 'start') { location.hash = `#/${HOME}`; dom.screen.setEditing(true); }
  if (what === 'done') dom.screen.setEditing(false);
  if (what === 'add') { dom.screen.setEditing(true); dom.screen.openGallery(); }
  if (what === 'reset' && window.confirm('Put back the widgets Stratos started with?')) dom.screen.reset();
}

/* The latest SimBrief plan: on open, every five minutes, and on request. */
async function importPlan(manual) {
  const prefs = loadPrefs();
  if (!prefs.simbriefId && !localStorage.getItem('stratos.simbriefId')) {
    if (manual) location.hash = '#/settings';
    return;
  }
  const label = (text, busy) => {
    for (const button of document.querySelectorAll('[data-import]')) {
      button.disabled = busy;
      button.classList.toggle('is-busy', busy);
      const b = button.querySelector('b');
      if (b) b.textContent = text;
    }
  };
  label('Importing…', true);
  const result = await refreshPlan();
  label(result.error ? 'Import failed' : 'Import plan', false);
  if (result.error && manual) location.hash = '#/settings';
}

export async function boot() {
  Object.assign(dom, {
    wall: byId('efb-wall'), home: byId('efb-home'), shell: byId('efb-shell'), nav: byId('efb-nav'), body: byId('efb-body'),
    actions: byId('efb-actions'), title: byId('efb-page-title'), sub: byId('efb-page-sub'), side: byId('tb-flight'),
    grid: byId('home-grid'), dock: byId('home-dock'),
  });
  for (const el of document.querySelectorAll('[data-fullscreen]')) el.hidden = !document.fullscreenEnabled;
  for (const el of document.querySelectorAll('[data-glyph]')) el.innerHTML = glyph(el.dataset.glyph);
  state.route = loadRoute();
  state.plan = currentPlan();
  syncThemeButtons();
  renderApps();
  dom.screen = createHomeScreen({
    sides: { left: byId('home-left'), right: byId('home-right') },
    gallery: byId('home-gallery'),
    data: homeData,
    load: () => state.prefs.home,
    save(home) { state.prefs = savePrefs({ home }); loadPhoto(); },
    onEdit(on) {
      byId('home-bar').hidden = on;
      byId('home-editbar').hidden = !on;
      dom.grid.inert = on;
      dom.dock.inert = on;
      if (state.app === HOME) (on ? byId('home-done') : byId('home-edit')).focus({ preventScroll: true });
    },
  });
  setupLock();
  applyPreferences();
  updateClock();
  if (state.clockTimer) clearInterval(state.clockTimer);
  state.clockTimer = setInterval(updateClock, 5000);

  importPlan(false);
  setInterval(() => { if (!document.hidden) importPlan(false); }, 5 * 60 * 1000);

  onPlanChange(plan => {
    state.plan = plan;
    state.route = loadRoute();
    // A new plan can mean a new callsign, and so a different airline.
    applyAirlineState();
    loadHomeWeather();
    loadPhoto();
  });

  onLive(status => {
    state.live = status;
    setConnection(status);
    // The simulator reports several times a second; reading once is enough.
    if (state.app === HOME && Date.now() - state.drawnAt > 900) { syncHome(); loadPhoto(); }
    // Detection falls back to the callsign the simulator reports, and only
    // re-resolves when it actually changes.
    const flight = status.snapshot && (status.snapshot.currentFlight || status.snapshot.flight);
    const callsign = String((flight && flight.callsign) || '').trim().toUpperCase();
    if (callsign !== state.liveCallsign) {
      state.liveCallsign = callsign;
      applyAirlineState();
    }
  });

  bindEvents();
  route();
}

if (typeof document !== 'undefined' && document.getElementById('efb-nav')) {
  boot().catch(error => {
    console.error(error);
    const body = byId('efb-body');
    if (body) body.innerHTML = `<div class="e-notice bad"><div><b>Stratos EFB could not start.</b><br>${esc(error.message)}</div></div>`;
  });
}

if (typeof window !== 'undefined') {
  window.StratosEFB = {
    apps: APPS,
    open: id => { location.hash = `#/${id}`; },
    home: () => { location.hash = `#/${HOME}`; },
    prefs: () => loadPrefs(),
  };
}

// The update prompt belongs to every surface. The check is background work and
// never blocks the first frame.
import('./update-ui.js')
  .then(({ initAppUpdates }) => initAppUpdates({ desktop: window.stratosDesktop || null }))
  .catch(() => { /* the Settings update centre still works on demand */ });
