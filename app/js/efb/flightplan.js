/* EFB · Flight Planner.
 *
 * A guided IFR flight-plan workspace: choose a departure, build the route on a
 * chart or from search, choose the arrival, apply the procedures the navigation
 * data actually publishes, plan fuel and a diversion, then review and send the
 * plan to the Navigator or the Flight Deck.
 *
 * The page owns the draft and the interaction; `lib/routeplan.js` owns the
 * model and every rule that decides what a plan may contain. Data comes from
 * what Stratos already has:
 *   airports  — the bundled OurAirports snapshot plus the bridge's database
 *   navaids   — OurAirports navaids through the bridge, or the bundled snapshot
 *   fixes     — the simulator's own nav data through the bridge, or the fixes a
 *               published procedure names. A chart tap resolves to a real record
 *               or to nothing at all; it never invents an identifier
 *   procedures— /procedures.json (X-Plane CIFP, or the shipped FAA CIFP dataset)
 *   weather   — the same NOAA feed the Weather app reads
 * An en-route airway database is not shipped with Stratos, so airways are not
 * offered rather than being drawn from memory. The page says so where it matters.
 *
 * Nothing is invented: a procedure the data does not publish is reported as
 * unavailable, a fuel figure names its source, and an unverified value is shown
 * as missing.
 */

import {
  airportDirectory, esc, fmtFl, fmtMinutes, fmtNum, loadRoute, loadRouteMeta,
  currentPlan, ensureLive, liveStatus, onLive, refreshPlan, searchAirports, weatherFor,
} from './common.js';
import { glyph } from './icons.js';
import { CATEGORY_TONE, metarRows } from './ui.js';
import { defaultBridgeBase, isHostedPage } from '../bridge.js';
import { MiniMap } from '../minimap.js';
import * as RP from '../lib/routeplan.js';
import { buildFromSimbrief, storageFromPlan } from '../lib/simbriefroute.js';
import { endpointsFor } from '../lib/procdeck.js';
import { parseWaypointText } from '../lib/planner.js';
import { bearingDeg, distanceNm, formatLatLon } from '../lib/geo.js';
import { formatAltitude } from '../lib/telemetry.js';
import {
  DEFAULT_RADIUS_NM, MAX_RADIUS_NM, NavPointIndex, coordinateIdent, coverageText, fetchNear,
  formatRadius,
} from '../lib/navnear.js';
import { BUNDLED_AIRPORTS, BUNDLED_NAVAIDS, nearbyAirports } from '../data/airports.js';
import { getSavedRoutes, saveRoutes } from '../lib/store.js';
import { parseMetar } from '../lib/routeweather.js';
import { decodeTaf } from '../lib/taf.js';
import { EARTH_STYLES, GIBS, TERRAIN, earthStyle } from '../lib/earthview.js';

const DRAFT_KEY = 'stratos.efb.builder';
const MAX_UNDO = 25;
const WEATHER_REFRESH_MS = 5 * 60 * 1000;


/** Airport designators a pilot can select: the suffix is only used when known. */
function runwayOptions(airport) {
  if (!airport) return [];
  const rows = [];
  const seen = new Set();
  const add = (designator, lengthFt) => {
    const id = String(designator || '').trim().toUpperCase();
    if (!/^\d{1,2}[LRC]?$/.test(id) || seen.has(id)) return;
    seen.add(id);
    rows.push({ id, lengthFt: Number(lengthFt) > 0 ? Number(lengthFt) : null });
  };
  if (Array.isArray(airport.rws)) {
    airport.rws.forEach(row => {
      if (!Array.isArray(row) || row.length < 7) return;
      add(row[0], row[6]);
      add(row[1], row[6]);
    });
  }
  if (!rows.length && Array.isArray(airport.rw)) {
    airport.rw.forEach((number, index) => {
      const low = Number(number);
      if (!Number.isFinite(low) || low < 1) return;
      const high = low <= 18 ? low + 18 : low - 18;
      const length = (airport.len || [])[index];
      add(String(low).padStart(2, '0'), length);
      add(String(high === 36 ? 36 : high).padStart(2, '0'), length);
    });
  }
  return rows.sort((a, b) => a.id.localeCompare(b.id, 'en', { numeric: true }));
}

/** A published transition runway matches a selected designator, suffix included. */
function runwayMatches(published, selected) {
  const a = String(published || '').toUpperCase();
  const b = String(selected || '').toUpperCase();
  if (!a || !b) return false;
  return a === b || a.startsWith(b) || b.startsWith(a);
}

/** Sub-2 nm separations are the same place on a chart; keep the list readable. */
function dedupeByIdent(points) {
  const seen = new Set();
  return (points || []).filter(point => {
    const key = String(point.id || '').toUpperCase();
    if (!key || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function readDraft() {
  try {
    const raw = JSON.parse(localStorage.getItem(DRAFT_KEY) || 'null');
    if (!raw) return null;
    const stored = raw.plan && Array.isArray(raw.plan.points) ? raw.plan : raw;
    const plan = RP.planFromStored(stored);
    if (!plan) return null;
    return { plan, step: RP.STEP_IDS.includes(raw.step) ? raw.step : 'departure' };
  } catch (_) {
    return null;
  }
}

export async function mount(root, ctx) {
  let destroyed = false;

  /* ── state ───────────────────────────────────────────────────────────── */

  let plan;
  let step = 'departure';
  let selection = null;
  let panelOpen = true;
  let undoStack = [];
  let savedRoutes = [];
  let notice = { text: '', tone: '', at: 0 };
  let chartTheme = document.documentElement.dataset.theme === 'day' ? 'day' : 'night';
  // IFR en-route layer: off, low (victor/T routes, airspace, MORA) or high (jet/Q routes).
  let enrouteLevel = ['low', 'high'].includes(ctx.prefs().enroute) ? ctx.prefs().enroute : 'off';
  let enrouteKey = '';

  const searches = {
    dep: { rows: [], token: 0 },
    arr: { rows: [], token: 0 },
    route: { rows: [], token: 0 },
    alt: { rows: [], token: 0 },
  };
  const searchTimers = {};
  const navaids = { status: 'idle', rows: [], reason: '' };
  const procedures = {
    sid: { status: 'idle', payload: null, error: '' },
    star: { status: 'idle', payload: null, error: '' },
    approach: { status: 'idle', payload: null, error: '' },
  };
  const choice = {
    sid: { ident: '', runwayTransition: '', enrouteTransition: '', showAll: false },
    star: { ident: '', runwayTransition: '', enrouteTransition: '', showAll: false },
    approach: { ident: '', runwayTransition: '', enrouteTransition: '', showAll: false },
  };
  let weather = { status: 'idle', rows: [], error: '', fetchedAt: 0 };
  let alternates = { status: 'idle', rows: [], error: '', maxNm: 250, minRunwayFt: 6000 };

  /* The real navigation points around the chart. The centre is the middle of the
     view — never the aircraft's position — so this answers for the place the
     pilot is looking at, with or without a simulator running. */
  const navNear = {
    status: 'idle',        // idle | loading | ready | empty
    radiusNm: DEFAULT_RADIUS_NM,
    // Fit view: the radius follows the zoom, so the points fill the chart the
    // pilot is looking at instead of a small circle in its middle.
    auto: true,
    center: null,
    rows: [],              // what the chart is drawing for this query
    total: 0,              // every record inside the radius, before the draw cap
    hidden: 0,
    coverage: null,
    reason: '',
    key: '',
    at: 0,
  };
  const navIndex = new NavPointIndex();
  let navIndexPromise = null;
  let nearTimer = 0;

  const seeded = readDraft();
  // A stored route from the Flight Deck or SimBrief belongs to the flight that
  // filed it. Changing the departure airport on such a plan must drop the route
  // with it; a route the pilot is building here keeps its fixes.
  let adoptedRoute = false;
  if (seeded) {
    plan = seeded.plan;
    step = seeded.step;
  } else {
    // First visit: adopt the route the Flight Deck or a SimBrief import left in
    // the shared store, so the pilot is not asked to retype a plan.
    const stored = loadRoute();
    const meta = loadRouteMeta();
    plan = stored.length
      ? RP.planFromStored({ ...meta, points: stored }) || RP.createPlan({ cruiseKts: meta.cruiseKts || 450, cruiseAlt: meta.cruiseAlt || 35000 })
      : RP.createPlan({ cruiseKts: meta.cruiseKts || 450, cruiseAlt: meta.cruiseAlt || 35000 });
    adoptedRoute = Boolean(stored.length && plan.points.length > 1);
  }
  if (!RP.STEP_IDS.includes(step)) step = 'departure';

  getSavedRoutes().then(routes => { savedRoutes = Array.isArray(routes) ? routes : []; }).catch(() => {});

  /* ── map ─────────────────────────────────────────────────────────────── */

  const canvas = document.createElement('canvas');
  canvas.id = 'fp-canvas';
  canvas.setAttribute('aria-label', 'Flight plan chart');
  let map = null;
  // The map is light or dark with the rest of the screen; its own button turns it over.
  function setChart(theme) {
    chartTheme = theme;
    if (!map) return;
    map.options.chartTheme = theme;
    map.options.tint = theme === 'night' ? 'rgba(6, 10, 18, .42)' : null;
    map.draw();
  }
  const onTheme = event => setChart(event.detail === 'day' ? 'day' : 'night');
  window.addEventListener('stratos:efb-theme', onTheme);
  const accentNow = () => getComputedStyle(document.documentElement).getPropertyValue('--efb-accent').trim() || '#e58ae0';

  try {
    map = new MiniMap(canvas, {
      padding: 40,
      /* The radius circle is off unless the pilot asks for it: the query radius
         is what decides which real points are drawn, and a circle across the
         chart is not needed to read that. */
      layers: { tiles: true, route: true, track: false, traffic: false, nav: true, range: false, scale: true },
      routeStyle: 'nav',
      routeInk: '#ff4fd8', // the magenta planned route of a flight planner chart
      accent: accentNow(),
      chartTheme,
      tint: chartTheme === 'night' ? 'rgba(6, 10, 18, .42)' : null,
      pannable: true,
      attribution: false,
      rangeNm: navNear.radiusNm,
      showRange: false,
      showScale: true,
      onSelect: hit => {
        if (!hit) { select(null); return; }
        select({ type: hit.kind === 'segment' ? 'leg' : 'wp', index: hit.index });
      },
      onDragWaypoint: (index, position, meta) => {
        if (!plan.points[index]) return;
        if (meta && meta.committed) {
          pushUndo();
          plan = RP.movePointPosition(plan, index, position);
          select({ type: 'wp', index });
          afterChange({ fit: false });
          return;
        }
        // Live preview: redraw the line without re-rendering the panel.
        const preview = plan.points.map((point, i) => (i === index ? { ...point, lat: position.lat, lon: position.lon } : point));
        map?.setRoute(preview.map(point => ({ id: point.id, lat: point.lat, lon: point.lon, kind: point.kind })));
      },
      onPick: position => handleChartPick(position),
      onViewChange: () => {
        // Panned or zoomed: the query radius now covers a different piece of the
        // world, so the points are re-read and the scale and centre are redrawn.
        scheduleNear();
        paintReadout();
      },
    });
  } catch (error) {
    map = null;
    notice = { text: `The chart could not start: ${error.message}`, tone: 'bad', at: Date.now() };
  }

  /* ── shell markup ────────────────────────────────────────────────────── */

  root.innerHTML = `
    <div class="fp">
      <!-- The route bar: departure, the route as text, arrival. Typing here and
           clicking the chart edit the same plan. -->
      <form class="fp-bar" id="fp-bar" autocomplete="off">
        <label><span>From</span><input class="e-input" id="fp-bar-dep" maxlength="6" spellcheck="false" placeholder="ICAO" aria-label="Departure airport"></label>
        <label class="fp-bar-route"><span>Route</span><input class="e-input" id="fp-bar-route" spellcheck="false" placeholder="Tap the map or type points, like BPK UMLAT" aria-label="Route"></label>
        <label><span>To</span><input class="e-input" id="fp-bar-arr" maxlength="6" spellcheck="false" placeholder="ICAO" aria-label="Arrival airport"></label>
        <button type="submit" hidden></button>
        <span class="e-badge" id="fp-chip">Draft</span>
        <button class="e-btn small ghost" type="button" data-act="reset-plan">Start over</button>
      </form>
      <aside class="fp-panel" id="fp-panel" aria-label="Flight plan" ${panelOpen ? '' : 'hidden'}>
        <div class="tabs" id="fp-steps" role="tablist" aria-label="Flight plan pages"></div>
        <div class="fp-scroll" id="fp-scroll"></div>
        <footer class="fp-actions" id="fp-actions"></footer>
      </aside>
      <section class="fp-chart">
        <div class="fp-map" id="fp-map"></div>
        <div class="fp-banner" id="fp-banner" hidden></div>
        <div class="cx-float" role="group" aria-label="Map controls">
          <button type="button" data-act="zoom" data-dir="in" title="Zoom in" aria-label="Zoom in">${glyph('plus')}</button>
          <button type="button" data-act="zoom" data-dir="out" title="Zoom out" aria-label="Zoom out">${glyph('minus')}</button>
          <button type="button" data-act="fit" title="Show the whole route" aria-label="Show the whole route">${glyph('fit')}</button>
          <button type="button" data-act="chart" title="Day or night map" aria-label="Day or night map">${glyph('day')}</button>
          <button type="button" class="fp-ifr" data-act="enroute" aria-pressed="${enrouteLevel !== 'off'}" title="IFR en-route chart: off, low, high" aria-label="IFR en-route chart">${enrouteLevel === 'high' ? 'HI' : enrouteLevel === 'low' ? 'LO' : 'IFR'}</button>
          <button type="button" data-act="globe" aria-pressed="false" title="Flat map or globe" aria-label="Globe">${glyph('globe')}</button>
          <button type="button" data-act="panel" aria-pressed="${panelOpen}" title="Flight plan panel" aria-label="Flight plan panel">${glyph('list')}</button>
        </div>
        <details class="fp-readout" id="fp-readout">
          <summary>Map data</summary>
          <div class="fp-readout-body">
            <div class="e-row">
              <label class="e-field"><span class="e-label">Show points within</span>
                <select class="e-select" data-act="radius" aria-label="Distance from the middle of the map">
                  <option value="auto" selected>Fit view</option>
                  <option value="20">20 NM</option>
                  <option value="40">40 NM</option>
                  <option value="80">80 NM</option>
                  <option value="160">160 NM</option>
                  <option value="320">320 NM</option>
                </select>
              </label>
              <button class="e-btn" type="button" data-act="ring" aria-pressed="false">Circle</button>
            </div>
            <div class="fp-globe" id="fp-globe-tools" hidden></div>
            <dl class="e-kv" id="fp-readout-facts"></dl>
            <p class="e-small e-muted" id="fp-readout-note"></p>
          </div>
        </details>
        <p class="fp-credit">© Esri, HERE, Garmin, OpenStreetMap contributors, OurAirports</p>
      </section>
      <div class="fp-strip" id="fp-strip"></div>
    </div>`;

  const el = {
    mapHost: root.querySelector('#fp-map'),
    steps: root.querySelector('#fp-steps'),
    bar: root.querySelector('#fp-bar'),
    barDep: root.querySelector('#fp-bar-dep'),
    barRoute: root.querySelector('#fp-bar-route'),
    barArr: root.querySelector('#fp-bar-arr'),
    chip: root.querySelector('#fp-chip'),
    banner: root.querySelector('#fp-banner'),
    readout: root.querySelector('#fp-readout'),
    panel: root.querySelector('#fp-panel'),
    scroll: root.querySelector('#fp-scroll'),
    actions: root.querySelector('#fp-actions'),
    strip: root.querySelector('#fp-strip'),
  };

  if (map) el.mapHost.replaceChildren(canvas);

  /* ── small helpers ───────────────────────────────────────────────────── */


  function setNotice(text, tone = '') {
    notice = text ? { text, tone, at: Date.now() } : { text: '', tone: '', at: 0 };
    paintBanner();
    if (text) setTimeout(() => {
      if (notice.text === text) { notice = { text: '', tone: '', at: 0 }; paintBanner(); }
    }, 9000);
  }

  function paintBanner() {
    if (!el.banner) return;
    el.banner.hidden = !notice.text;
    el.banner.innerHTML = notice.text
      ? `<div class="e-notice ${['bad', 'warn', 'good'].includes(notice.tone) ? notice.tone : ''}" role="status"><div>${esc(notice.text)}</div><button class="cx-icon" type="button" data-act="dismiss" aria-label="Dismiss">${glyph('close')}</button></div>`
      : '';
  }

  function pushUndo() {
    undoStack.push(plan);
    if (undoStack.length > MAX_UNDO) undoStack.shift();
  }

  function saveDraft() {
    try {
      localStorage.setItem(DRAFT_KEY, JSON.stringify({ version: 1, step, plan: RP.storedRoute(plan) }));
    } catch (_) { /* private mode: the draft simply is not kept */ }
  }

  function afterChange({ fit = true, nextStep = null } = {}) {
    if (nextStep) step = nextStep;
    saveDraft();
    if (fit) map?.fitRoute();
    render();
  }

  /** Undo restores the whole plan: points, procedures, fuel and alternate. */
  function undo() {
    const previous = undoStack.pop();
    if (!previous) { setNotice('Nothing to undo.', 'warn'); return; }
    plan = previous;
    selection = null;
    afterChange();
  }

  function confirmDiscard(message) {
    return !plan.dirty || window.confirm(message);
  }

  /** The unit the fuel figures are in: the plan's own when its burn is used. */
  function fuelUnit() {
    const burn = plan.fuel.mode !== 'manual' && plan.fuel.burnSource === 'plan' ? burnFromPlan() : null;
    if (burn && plan.fuel.burnSource === 'plan') return burn.unit === 'lb' ? 'lb' : 'kg';
    return plan.fuel.unit === 'lb' ? 'lb' : 'kg';
  }

  function select(next) {
    selection = next && Number.isInteger(Number(next.index)) ? { type: next.type, index: Number(next.index) } : null;
    if (map) {
      if (!selection) map.setSelection({});
      else if (selection.type === 'wp') map.setSelection({ waypointIndex: selection.index });
      else map.setSelection({ segmentIndex: selection.index });
    }
    paintDetail();
    paintReadout();
  }

  /* ── map interaction ─────────────────────────────────────────────────── */

  /**
   * The published half of the index: airports and radio navaids. The bridge
   * serves the worldwide OurAirports lists and the bundled snapshot answers
   * offline. En-route fixes are not here — they are the simulator's own
   * navigation data, which only the bridge can read, and `refreshNear` asks it.
   */
  function ensureNavIndex() {
    if (!navIndexPromise) {
      navIndexPromise = (async () => {
        const directory = await airportDirectory().catch(() => []);
        await loadNavaids().catch(() => {});
        navIndex.setPublished(directory && directory.length ? directory : BUNDLED_AIRPORTS, navaidPool());
        return navIndex;
      })();
    }
    return navIndexPromise;
  }

  /**
   * How far a chart tap reaches for a record: a fraction of what is on screen,
   * clamped. A tap at a wide zoom therefore does not silently grab a fix 30 NM
   * away, and a tap on a local chart still finds the symbol it landed on.
   */
  function snapRadiusNm() {
    const span = map ? map.viewSpanNm() : null;
    if (!Number.isFinite(span) || span <= 0) return 5;
    return Math.max(2, Math.min(20, span / 40));
  }

  function scheduleNear(delay = 260) {
    clearTimeout(nearTimer);
    nearTimer = setTimeout(() => { refreshNear(); refreshEnroute(); }, delay);
  }

  /** Airways, airspace and MORA for the view, from the simulator's data via the bridge. */
  async function refreshEnroute() {
    if (destroyed || !map) return;
    if (enrouteLevel === 'off') { enrouteKey = ''; map.setEnroute(null); return; }
    const bridge = isHostedPage() ? '' : defaultBridgeBase().replace(/\/+$/, '');
    const center = map.viewCenter();
    if (!center) return; // no view yet: the next view change asks again
    if (!bridge) { setNotice('The IFR chart needs the Stratos bridge with X-Plane 11 or 12 nav data.', 'warn'); return; }
    const span = map.viewSpanNm() || 160;
    const nm = Math.max(30, Math.min(600, Math.round(span * 0.75)));
    const key = `${enrouteLevel}|${center.lat.toFixed(2)}|${center.lon.toFixed(2)}|${nm}`;
    if (key === enrouteKey) return;
    enrouteKey = key;
    try {
      const response = await fetch(`${bridge}/navdata/enroute?lat=${center.lat}&lon=${center.lon}&nm=${nm}&level=${enrouteLevel}`, { cache: 'no-store' });
      const data = await response.json();
      if (destroyed || enrouteKey !== key) return;
      map.setEnroute(data);
      if (data && data.ok && !data.available) setNotice('There is no X-Plane navigation data on this PC, so the IFR chart is not available.', 'warn');
    } catch (_) {
      if (destroyed || enrouteKey !== key) return;
      enrouteKey = '';
      setNotice('The IFR chart needs Stratos running on your PC.', 'warn');
    }
  }

  /**
   * The real points inside the query radius of the chart's centre — the middle
   * of the view, not the aircraft — so the chart is useful before the simulator
   * is even started. Every record is measured against a true great-circle
   * radius: the ring is a distance on the ground, never a count of pixels, so it
   * draws the same real size at every latitude.
   */
  /** An empty plan still opens on a chart: the aircraft, else the last chart airport, else an overview. */
  function ensureStartView() {
    if (!map || map.viewCenter()) return;
    // A plan in progress opens where it starts, not over the default map.
    if (plan.origin) { map.centerOn(plan.origin.lat, plan.origin.lon, 8); return; }
    const live = liveStatus().snapshot;
    const t = live && live.telemetry;
    if (t && Number.isFinite(t.lat) && Number.isFinite(t.lon)) { map.centerOn(t.lat, t.lon, 8); return; }
    let recent = '';
    try { recent = (JSON.parse(localStorage.getItem('stratos.efb.charts.recent') || '[]')[0] || {}).icao || ''; } catch (_) { /* none */ }
    const known = recent && BUNDLED_AIRPORTS.find(a => String(a.id || a[0]).toUpperCase() === recent.toUpperCase());
    const lat = known ? Number(known.lat ?? known[2]) : NaN;
    const lon = known ? Number(known.lon ?? known[3]) : NaN;
    if (Number.isFinite(lat) && Number.isFinite(lon)) map.centerOn(lat, lon, 8);
    else map.centerOn(39.5, -98.35, 4);
  }

  async function refreshNear({ force = false } = {}) {
    if (destroyed || !map) return;
    ensureStartView();
    const center = map.viewCenter();
    if (!center) return;
    navNear.center = center;
    const span = map.viewSpanNm() || 0;
    if (navNear.auto) navNear.radiusNm = Math.max(20, Math.min(MAX_RADIUS_NM, Math.round(span * 0.6)));
    // Zoomed out past this a busy area holds tens of thousands of fixes: airports
    // and navaids only, as on a planner chart, until the pilot zooms in.
    const fixesHidden = navNear.auto && span > 350;
    const key = `${center.lat.toFixed(3)}|${center.lon.toFixed(3)}|${navNear.radiusNm}`;
    if (!force && key === navNear.key && (navNear.status === 'ready' || navNear.status === 'empty')) return;
    navNear.key = key;
    navNear.status = 'loading';
    paintReadout();
    await ensureNavIndex();
    if (destroyed || navNear.key !== key) return;

    /* Fixes are the simulator's own navigation data (Navigraph/Jeppesen,
       licensed to that pilot and never bundled with Stratos). Without the
       bridge they are simply absent, and the readout says so. */
    const bridge = isHostedPage() ? '' : defaultBridgeBase();
    const fixNote = 'En-route fixes need the simulator\u2019s own navigation data: connect the bridge to read them.';
    let fixes = [];
    let fixesRead = false;
    if (bridge && !fixesHidden) {
      const answer = await fetchNear(bridge, center.lat, center.lon, navNear.radiusNm, { kinds: ['fix'], limit: 3000 });
      if (answer) {
        fixes = Array.isArray(answer.points) ? answer.points : [];
        fixesRead = true;
      }
    }
    if (destroyed || navNear.key !== key) return;
    navIndex.setSimulator(fixes);

    const answer = navIndex.near(center.lat, center.lon, navNear.radiusNm, { limit: 3500 });
    const rows = answer.ok ? answer.points : [];
    navNear.rows = rows;
    navNear.total = answer.count || rows.length;
    navNear.hidden = Math.max(0, (answer.count || 0) - rows.length);
    navNear.coverage = answer.coverage || navIndex.coverage;
    navNear.status = rows.length ? 'ready' : 'empty';
    navNear.reason = fixesHidden
      ? 'Zoom in to see the waypoints.'
      : rows.length
      ? (fixesRead ? '' : fixNote)
      : `No record in the loaded navigation data is within ${formatRadius(navNear.radiusNm)} of the chart centre. ${fixesRead ? '' : fixNote}`.trim();
    navNear.at = Date.now();
    map.setNavPoints(rows);
    paintReadout();
  }

  /**
   * What the chart is showing, in the units a pilot reads: the centre, the query
   * radius with the number of real records inside it, the visible span in NM,
   * the selected point, and the two altitudes that are actually known — the
   * aircraft's, from the simulator, and the nearest airport's elevation, from
   * the airport database. There is no terrain elevation dataset, and the card
   * says so rather than showing a number it does not have.
   */
  function paintReadout() {
    const host = el.readout;
    if (!host) return;
    const select = host.querySelector('[data-act="radius"]');
    const shown = navNear.auto ? 'auto' : String(navNear.radiusNm);
    if (select && select.value !== shown) select.value = shown;
    const ring = host.querySelector('[data-act="ring"]');
    if (ring && map) ring.setAttribute('aria-pressed', String(Boolean(map.showRange)));
    paintGlobeTools(host.querySelector('#fp-globe-tools'));
    const facts = host.querySelector('#fp-readout-facts');
    const globeKey = root.querySelector('[data-act="globe"]');
    if (globeKey && map) globeKey.setAttribute('aria-pressed', String(map.mode === 'globe'));
    if (!facts) return;

    const center = navNear.center || (map ? map.viewCenter() : null);
    const span = map ? map.viewSpanNm() : null;
    const status = liveStatus();
    const parsed = status.snapshot && status.snapshot.parsed ? status.snapshot.parsed : null;
    const count = navNear.status === 'ready'
      ? `${fmtNum(navNear.total)} point${navNear.total === 1 ? '' : 's'}`
      : navNear.status === 'loading' ? 'reading the data…'
        : navNear.status === 'empty' ? 'none in the loaded data' : '—';

    const rows = [];
    rows.push(['Centre', center ? formatLatLon(center.lat, center.lon, 2) : '—', 'the middle of the chart, not the aircraft']);
    rows.push(['Radius', `${formatRadius(navNear.radiusNm)}, ${count}`, 'great-circle distance from the centre']);
    if (span) rows.push(['Across', `${fmtNum(span, 0)} NM`, 'visible span at this zoom']);
    if (selection && selection.type === 'wp' && plan.points[selection.index]) {
      const point = plan.points[selection.index];
      const bits = [formatLatLon(point.lat, point.lon, 3)];
      if (center) bits.push(`${fmtNum(distanceNm(center, point), 1)} NM from centre`);
      if (point.elev) bits.push(`${fmtNum(point.elev)} ft elev`);
      rows.push([
        'Selected',
        `${point.id}, ${bits.join(', ')}`,
        point.kind === 'apt' ? 'airport' : point.kind === 'nav' ? 'navaid' : 'fix',
      ]);
    }
    rows.push([
      'Aircraft',
      parsed && Number.isFinite(parsed.alt) ? formatAltitude(parsed.alt) : 'not connected',
      'aircraft altitude comes from the simulator',
    ]);
    const nearestApt = navNear.rows
      .filter(point => point.kind === 'apt' && point.elev != null)
      .sort((a, b) => a.distanceNm - b.distanceNm)[0];
    rows.push([
      'Ground',
      nearestApt ? `${nearestApt.id} ${fmtNum(nearestApt.elev)} ft` : 'not available',
      nearestApt ? 'nearest airport elevation' : 'no airport elevation in range',
    ]);

    /* Real terrain elevation, once any has been read: the height of the ground
       under the centre and the highest ground inside the query radius, from the
       same elevation tiles. The row states how complete the sample is instead of
       implying it covered every metre, and says what would produce a reading
       when there is none — it never shows a number it does not have. */
    if (map && map.mode === 'globe') {
      const earth = map.earth;
      const feet = metres => Math.round(metres * 3.280839895);
      const here = earth && center ? earth.elevationAt(center.lat, center.lon) : null;
      rows.push([
        'Terrain',
        here == null ? 'not read' : `${fmtNum(feet(here))} ft`,
        here == null
          ? (earth && earth.stats().waiting ? 'terrain tiles are still loading' : 'choose Relief or Elevation, or press Read terrain')
          : 'ground elevation at the centre, from the terrain tiles',
      ]);
      const highest = earth && center ? earth.highestNear(center.lat, center.lon, navNear.radiusNm) : null;
      if (highest) {
        rows.push([
          'Highest',
          `${fmtNum(feet(highest.maxMetres))} ft`,
          `highest of ${highest.read} samples inside the radius${highest.partial ? `, ${highest.total - highest.read} unread` : ''}, display only`,
        ]);
      }
    }

    const note = [
      navNear.rows.length ? `${coverageText(navNear.coverage)} in the index.` : '',
      navNear.reason,
      navNear.hidden ? `${fmtNum(navNear.hidden)} further points are inside the radius.` : '',
      map && map.mode === 'globe' && map.earth ? map.earth.notes().join(' ') : '',
      map && map.mode === 'globe' && !map.earth
        ? 'Globe surface: outlines from Natural Earth 1:110m. No imagery or terrain is loaded, so nothing has been fetched.'
        : '',
    ].filter(Boolean).join(' ');
    facts.innerHTML = rows.map(([label, value, hint]) => `<dt>${esc(label)}</dt><dd title="${esc(hint)}">${esc(value)}</dd>`).join('');
    host.querySelector('#fp-readout-note').textContent = note;
  }

  /**
   * The globe's own controls, shown only while the chart is a globe: what its
   * surface is drawn from, and how to get the camera back to the route. Every
   * style is real data — bundled outlines, NASA imagery, or elevations read from
   * the terrain tiles — and the one showing is named underneath it.
   */
  function paintGlobeTools(host) {
    if (!host) return;
    if (!map || map.mode !== 'globe') { host.hidden = true; host.innerHTML = ''; return; }
    const current = earthStyle(map.globeStyleId);
    const buttons = EARTH_STYLES.map(entry =>
      `<button type="button" data-act="globe-style" data-style="${esc(entry.id)}" aria-pressed="${entry.id === current.id}" title="${esc(entry.hint)}">${esc(entry.label)}</button>`).join('');
    host.hidden = false;
    host.innerHTML = `
      <div class="e-seg wide" role="group" aria-label="Globe surface">${buttons}</div>
      <div class="e-row">
        <button class="e-btn small" type="button" data-act="globe-reset">Back to the route</button>
        <button class="e-btn small" type="button" data-act="terrain-read">Read terrain</button>
      </div>
      <p class="e-small e-muted">${esc(current.hint)}</p>`;
  }

  /**
   * Choose what the globe's surface is drawn from. A style that reads tiles says
   * who publishes them, in the notice the pilot is already looking at.
   */
  function setGlobeStyle(id) {
    if (!map) return;
    const style = earthStyle(id);
    map.setGlobeStyle(style.id);
    if (style.source === 'nasa') setNotice(`${style.hint} ${GIBS.attribution}. ${GIBS.terms}`, '');
    else if (style.source === 'terrain') setNotice(`${style.hint} ${TERRAIN.attribution}. ${TERRAIN.displayOnly}`, '');
    else setNotice('', '');
    paintReadout();
  }

  /**
   * The chart as a flat plan or as a movable globe. Both draw the same route and
   * the same real navigation points, and the globe's camera target is the centre
   * the radius query is measured from, so the two modes answer identically.
   */
  function toggleGlobe() {
    if (!map) return;
    const mode = map.setMode(map.mode === 'globe' ? 'plane' : 'globe');
    if (mode === 'globe' && map.globeLandState === 'unavailable') {
      setNotice('The globe is drawing its graticule, the route and the navigation points, but the bundled world outline could not be loaded, so no coastlines are shown.', 'warn');
    }
    paintReadout();
    refreshNear({ force: true });
  }

  /** A record from the navigation index, shaped for the route model. */
  function planPointFrom(record) {
    return {
      id: record.id,
      name: record.name || record.id,
      lat: record.lat,
      lon: record.lon,
      elev: Number.isFinite(record.elev) ? record.elev : 0,
      kind: record.kind === 'apt' ? 'apt' : record.kind === 'nav' ? 'nav' : 'fix',
      source: record.source || '',
    };
  }

  /** Which record type a navigation point is, in words. */
  function pointKindLabel(point) {
    if (point.kind === 'apt') return 'airport';
    if (point.kind === 'nav') return String(point.type || 'navaid').toLowerCase() || 'navaid';
    return 'fix';
  }

  /** Put a real record, or a custom coordinate, on the route. */
  function addRecord(record, note = '') {
    const point = planPointFrom(record);
    const result = RP.addPoint(plan, point);
    if (!result.ok) {
      if (result.blocked === 'no-departure') {
        step = 'departure';
        setNotice(RP.NO_DEPARTURE, 'warn');
        render();
      } else {
        setNotice(result.error || 'That point could not be added.', 'bad');
      }
      return;
    }
    pushUndo();
    plan = result.plan;
    const index = plan.points.findIndex(entry => entry.id === point.id);
    selection = index >= 0 ? { type: 'wp', index } : null;
    afterChange({ fit: false });
    setNotice(note || `${point.id} added from the navigation data.`, '');
  }

  async function handleChartPick(position) {
    if (!position || !Number.isFinite(position.lat) || !Number.isFinite(position.lon)) return;
    // A plan is built from its departure outwards, so the first tap on an empty
    // plan names the nearest airport as the departure; every later tap extends
    // the route line from the last point.
    if (!plan.origin) {
      const directory = await airportDirectory();
      const nearest = directory
        .map(airport => ({ airport, nm: distanceNm(position, airport) }))
        .filter(entry => Number.isFinite(entry.nm) && entry.nm <= 60)
        .sort((a, b) => a.nm - b.nm)[0]
        || nearbyAirports(position.lat, position.lon, 1, 60)[0];
      if (!nearest) {
        setNotice(`${RP.NO_DEPARTURE} No airport is within 60 nm of that click.`, 'warn');
        return;
      }
      chooseDeparture(nearest.airport || nearest);
      setNotice(`${plan.origin ? plan.origin.id : 'The airport'} is the departure. Click fixes, navaids and the arrival airport to draw the route.`, '');
      return;
    }
    await ensureNavIndex();
    if (destroyed) return;
    const reach = snapRadiusNm();
    const answer = navIndex.pick(position.lat, position.lon, reach);
    if (!answer.ok) {
      // Nothing published there: the click still draws the leg, to a user
      // waypoint named by its coordinates so it never passes for a real fix.
      const id = coordinateIdent(position.lat, position.lon);
      addRecord({
        id,
        name: `User waypoint ${formatLatLon(position.lat, position.lon, 3)}`,
        lat: position.lat,
        lon: position.lon,
        kind: 'fix',
        elev: null,
        source: 'chart position',
      }, `${id} added as a user waypoint: no published fix within ${formatRadius(reach)} of the click.`);
      return;
    }
    // Several records under the click: the closest one wins, the way a planner
    // click works; the others are named so a wrong pick is one Undo away.
    const others = answer.options.filter(option => option !== answer.point).map(option => option.id);
    addRecord(answer.point, others.length ? `${answer.point.id} added. Also at that spot: ${others.join(', ')}. Undo to pick again.` : '');
  }

  /* ── entry points that must respect the departure rule ───────────────── */

  function attemptAdd(point) {
    const result = RP.addPoint(plan, point);
    if (!result.ok) {
      if (result.blocked === 'no-departure') {
        step = 'departure';
        setNotice(RP.NO_DEPARTURE, 'warn');
        render();
      } else {
        setNotice(result.error || 'That point could not be added.', 'bad');
      }
      return;
    }
    pushUndo();
    plan = result.plan;
    afterChange();
  }

  function chooseDeparture(airport) {
    pushUndo();
    const keepRoute = !(adoptedRoute && plan.points.length > 1);
    const result = RP.setDeparture(plan, airport, { keepRoute });
    if (!result.ok) { setNotice(result.error, 'bad'); return; }
    adoptedRoute = false;
    plan = result.plan;
    choice.sid = { ident: '', runwayTransition: '', enrouteTransition: '', showAll: false };
    procedures.sid = { status: 'idle', payload: null, error: '' };
    weather = { status: 'idle', rows: [], error: '', fetchedAt: 0 };
    if (!keepRoute) {
      choice.star = { ident: '', runwayTransition: '', enrouteTransition: '', showAll: false };
      choice.approach = { ident: '', runwayTransition: '', enrouteTransition: '', showAll: false };
      procedures.star = { status: 'idle', payload: null, error: '' };
      procedures.approach = { status: 'idle', payload: null, error: '' };
      alternates = { ...alternates, status: 'idle', rows: [] };
      setNotice('The previous flight\'s route was cleared with its departure. Build the new route from this airport.', '');
    }
    map?.centerOn(Number(airport.lat), Number(airport.lon), 8);
    afterChange({ fit: false, nextStep: plan.destination ? 'route' : 'route' });
  }

  function chooseArrival(airport) {
    pushUndo();
    const result = RP.setArrival(plan, airport);
    if (!result.ok) {
      if (result.blocked === 'no-departure') {
        step = 'departure';
        setNotice(RP.NO_DEPARTURE, 'warn');
        render();
      } else setNotice(result.error, 'bad');
      return;
    }
    plan = result.plan;
    choice.star = { ident: '', runwayTransition: '', enrouteTransition: '', showAll: false };
    choice.approach = { ident: '', runwayTransition: '', enrouteTransition: '', showAll: false };
    procedures.star = { status: 'idle', payload: null, error: '' };
    procedures.approach = { status: 'idle', payload: null, error: '' };
    weather = { status: 'idle', rows: [], error: '', fetchedAt: 0 };
    afterChange();
  }

  /* ── search ──────────────────────────────────────────────────────────── */

  async function loadNavaids() {
    if (navaids.status !== 'idle') return;
    if (isHostedPage()) {
      navaids.status = 'bundled';
      navaids.reason = 'The bridge navaid database lives on the simulator PC; this hosted page searches the bundled snapshot.';
      return;
    }
    navaids.status = 'loading';
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 12000);
      const response = await fetch(`${defaultBridgeBase().replace(/\/+$/, '')}/navaids.json`, {
        cache: 'no-store',
        credentials: location.protocol === 'file:' ? 'omit' : 'include',
        signal: controller.signal,
      });
      clearTimeout(timer);
      if (!response.ok) throw new Error(`The bridge answered ${response.status}.`);
      const rows = await response.json();
      navaids.rows = (Array.isArray(rows) ? rows : [])
        .filter(row => Array.isArray(row) && row.length >= 6)
        .map(row => ({
          id: String(row[0] || '').toUpperCase(),
          name: String(row[1] || ''),
          type: String(row[2] || ''),
          lat: Number(row[3]),
          lon: Number(row[4]),
          freq: String(row[5] || ''),
          source: 'bridge',
        }))
        .filter(row => row.id && Number.isFinite(row.lat) && Number.isFinite(row.lon));
      navaids.status = navaids.rows.length ? 'ready' : 'bundled';
      if (!navaids.rows.length) navaids.reason = 'The bridge has no navaid database loaded; the bundled snapshot is used.';
    } catch (error) {
      navaids.status = 'bundled';
      navaids.reason = `The bridge navaid database could not be read (${error.message}); the bundled snapshot is used.`;
    }
  }

  function navaidPool() {
    const bundled = BUNDLED_NAVAIDS.map(row => ({
      id: String(row.id || '').toUpperCase(),
      name: row.name || '',
      type: row.type || 'VOR',
      lat: Number(row.lat),
      lon: Number(row.lon),
      freq: row.freq || '',
      source: 'bundled',
    }));
    const seen = new Set(bundled.map(row => `${row.id}@${row.lat.toFixed(2)},${row.lon.toFixed(2)}`));
    const extra = navaids.rows.filter(row => !seen.has(`${row.id}@${row.lat.toFixed(2)},${row.lon.toFixed(2)}`));
    return [...bundled, ...extra];
  }

  function searchNavaids(query, limit = 6) {
    const q = String(query || '').trim().toUpperCase();
    if (!q) return [];
    const scored = [];
    for (const row of navaidPool()) {
      let score = 0;
      if (row.id === q) score = 100;
      else if (row.id.startsWith(q)) score = 75;
      else if (row.name.toUpperCase().startsWith(q)) score = 40;
      else if (row.name.toUpperCase().includes(q) && q.length >= 3) score = 15;
      if (score) scored.push({ score, row });
    }
    scored.sort((a, b) => b.score - a.score || a.row.id.localeCompare(b.row.id));
    return scored.slice(0, limit).map(entry => entry.row);
  }

  /** Fixes the published procedures already named, with their real coordinates. */
  function knownFixes(limit = 6) {
    const seen = new Set();
    const out = [];
    for (const kind of ['sid', 'star', 'approach']) {
      const payload = procedures[kind].payload;
      if (!payload || !payload.ok) continue;
      for (const list of Object.values(payload.procedures || {})) {
        for (const procedure of Array.isArray(list) ? list : []) {
          for (const transition of procedure.transitions || []) {
            for (const point of transition.points || []) {
              const id = String(point.id || '').toUpperCase();
              if (!id || seen.has(id) || !Number.isFinite(Number(point.lat))) continue;
              if (id === String(plan.origin && plan.origin.id) || id === String(plan.destination && plan.destination.id)) continue;
              seen.add(id);
              out.push({ id, name: `Procedure fix, ${procedure.id}`, lat: Number(point.lat), lon: Number(point.lon), kind: 'fix', source: 'procedure' });
            }
          }
        }
      }
    }
    return out.slice(0, limit);
  }

  function renderSearchResults(kind) {
    const host = root.querySelector(`#fp-results-${kind}`);
    if (!host) return;
    const rows = searches[kind].rows;
    const typed = String(root.querySelector(`#fp-search-${kind}`)?.value || '').trim();
    host.hidden = !typed;
    host.innerHTML = rows.length
      ? rows.map((row, index) => `<button class="cx-row" type="button" data-act="pick" data-kind="${kind}" data-index="${index}">
        <span><b><strong>${esc(row.id)}</strong> ${esc(row.name && row.name !== row.id ? row.name : '')}</b><small>${esc(row.detail || '')}</small></span>
        <em>${esc(row.type)}</em>
      </button>`).join('')
      : '<p class="cx-note">No airport, navaid or fix matches.</p>';
  }

  async function runSearch(kind) {
    const input = root.querySelector(`#fp-search-${kind}`);
    if (!input) return;
    const query = String(input.value || '').trim();
    const token = ++searches[kind].token;
    if (!query) {
      searches[kind].rows = [];
      renderSearchResults(kind);
      return;
    }
    if (kind === 'route') loadNavaids().then(() => { if (!destroyed) renderSearchResults(kind); });
    const rows = [];
    const coord = parseWaypointText(query);
    if (coord && !coord.error && Number.isFinite(coord.lat)) {
      rows.push({
        id: coord.id,
        name: 'Position you entered',
        detail: formatLatLon(coord.lat, coord.lon, 4),
        type: 'Point',
        tone: '',
        point: { ...coord, kind: 'fix', source: 'entered' },
      });
    }
    try {
      const airports = await searchAirports(query, 8);
      for (const airport of airports) {
        rows.push({
          id: String(airport.id || '').toUpperCase(),
          name: airport.name || airport.id,
          detail: [airport.elev != null ? `${fmtNum(airport.elev)} ft` : '', airport.source === 'bridge' ? 'airport database' : 'bundled'].filter(Boolean).join(', '),
          type: 'Airport',
          tone: 'accent',
          point: {
            id: airport.id,
            name: airport.name,
            lat: Number(airport.lat),
            lon: Number(airport.lon),
            elev: Number(airport.elev) || 0,
            kind: 'apt',
            source: airport.source || '',
          },
        });
      }
    } catch (_) { /* the navaid and coordinate results still stand */ }
    if (token !== searches[kind].token) return;
    if (kind === 'route') {
      for (const nav of searchNavaids(query)) {
        rows.push({
          id: nav.id,
          name: nav.name,
          detail: [nav.type, nav.freq, nav.source === 'bridge' ? 'navaid database' : 'bundled snapshot'].filter(Boolean).join(', '),
          type: 'Navaid',
          tone: '',
          point: { id: nav.id, name: nav.name, lat: nav.lat, lon: nav.lon, kind: 'nav', source: nav.source },
        });
      }
      for (const fix of knownFixes()) {
        if (!fix.id.startsWith(query.toUpperCase())) continue;
        rows.push({
          id: fix.id,
          name: fix.name,
          detail: `${formatLatLon(fix.lat, fix.lon, 3)}, published procedure fix`,
          type: 'Fix',
          tone: '',
          point: fix,
        });
      }
      // The real records around the chart, by identifier or name. This is the
      // same index the chart draws, so a search result and a map symbol agree
      // on the identifier, the position and the source.
      await ensureNavIndex();
      if (token !== searches[kind].token || destroyed) return;
      const centre = navNear.center || (map ? map.viewCenter() : null);
      const around = centre ? navIndex.near(centre.lat, centre.lon, navNear.radiusNm, { limit: 600 }) : null;
      for (const point of (around && around.ok ? around.points : [])) {
        const id = String(point.id || '').toUpperCase();
        const name = String(point.name || '').toUpperCase();
        const q = query.toUpperCase();
        if (id !== q && !id.startsWith(q) && !(q.length >= 4 && name.includes(q))) continue;
        rows.push({
          id,
          name: point.name || id,
          detail: [
            pointKindLabel(point),
            point.type,
            point.freq,
            centre ? `${fmtNum(point.distanceNm, 1)} NM from centre` : '',
            point.source,
          ].filter(Boolean).join(', '),
          type: point.kind === 'apt' ? 'Airport' : point.kind === 'nav' ? 'Navaid' : 'Fix',
          tone: '',
          point: planPointFrom(point),
        });
      }
    }
    const seen = new Set();
    searches[kind].rows = rows.filter(row => {
      const key = `${row.type}:${row.id}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    }).slice(0, 14);
    renderSearchResults(kind);
  }

  function pickResult(kind, index) {
    const row = searches[kind].rows[Number(index)];
    if (!row) return;
    const input = root.querySelector(`#fp-search-${kind}`);
    if (input) input.value = '';
    searches[kind].rows = [];
    renderSearchResults(kind);
    if (kind === 'dep') { chooseDeparture(row.point); return; }
    if (kind === 'arr') { chooseArrival(row.point); return; }
    if (kind === 'alt') {
      const result = RP.setAlternate(plan, row.point);
      plan = result;
      alternates = { ...alternates, status: 'picked' };
      afterChange({ fit: true });
      return;
    }
    attemptAdd(row.point);
  }

  /* ── procedures ──────────────────────────────────────────────────────── */

  function procedureUrls(code) {
    // The bridge's own CIFP first, then the bundled/website API. They answer
    // with the same payload shape, so local, hosted and offline previews all
    // resolve the same published geometry.
    return endpointsFor(code);
  }

  async function loadProcedures(kind) {
    const airport = kind === 'sid' ? plan.origin : plan.destination;
    if (!airport) return;
    const expected = airport.id;
    const current = procedures[kind];
    if (current.status === 'loading') return;
    if (current.payload && current.payload.airport === expected) return;
    procedures[kind] = { status: 'loading', payload: null, error: '' };
    paintStep();
    const urls = procedureUrls(expected);
    // The pilot can change the airport while a request is in flight; a payload
    // for the airport that is no longer in the plan is discarded.
    const stillCurrent = () => String((kind === 'sid' ? plan.origin : plan.destination)?.id || '') === expected;
    if (!urls.length) {
      procedures[kind] = {
        status: 'unavailable',
        payload: null,
        error: 'Procedure data comes from the Stratos bridge on the simulator PC. This hosted page cannot read it.',
      };
      paintStep();
      return;
    }
    let lastError = 'The procedure data could not be read.';
    for (const url of urls) {
      try {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 15000);
        const response = await fetch(url, {
          cache: 'no-store',
          credentials: location.protocol === 'file:' ? 'omit' : 'include',
          signal: controller.signal,
        });
        clearTimeout(timer);
        const payload = await response.json().catch(() => null);
        if (payload && payload.ok) {
          if (!stillCurrent()) return;
          procedures[kind] = { status: 'ready', payload, error: '' };
          paintStep();
          return;
        }
        lastError = (payload && (payload.error || payload.reason)) || `The bridge answered ${response.status}.`;
        if (payload && payload.reason) lastError = payload.error || payload.reason;
      } catch (error) {
        lastError = error.name === 'AbortError' ? 'The procedure request timed out.' : error.message;
      }
    }
    if (!stillCurrent()) return;
    procedures[kind] = { status: 'unavailable', payload: null, error: lastError };
    paintStep();
  }

  function selectedProcedure(kind) {
    const payload = procedures[kind].payload;
    if (!payload || !payload.ok) return null;
    return RP.procedureList(payload, kind).find(procedure => String(procedure.id || '').toUpperCase() === choice[kind].ident) || null;
  }

  /**
   * A plan stored by an older build has procedure points but no geometry
   * version. Re-resolve its SID once the current CIFP data is in hand, so an
   * existing draft gains the runway centreline and climb turn instead of
   * keeping geometry the code no longer draws.
   */
  async function refreshLegacyProcedureGeometry() {
    const before = plan;
    const sid = before.sid;
    if (!sid || Number(sid.geometryVersion) >= RP.ROUTE_GEOMETRY_VERSION) return;
    const ident = String(sid.id || '').toUpperCase();
    const runway = String(sid.runway || before.departureRwy || '').replace(/^RW/i, '');
    if (!before.origin || !ident || !runway) return;
    await loadProcedures('sid');
    if (destroyed || plan !== before) return;
    const payload = procedures.sid.payload;
    if (!payload || !payload.ok) return;
    const route = RP.procedureRoute(payload, {
      kind: 'sid',
      ident,
      runway,
      runwayTransition: sid.runwayTransition || '',
      enrouteTransition: sid.enrouteTransition || '',
    });
    if (!route.ok) return;
    const applied = RP.applyProcedure(before, 'sid', route);
    if (!applied.ok) return;
    plan = { ...applied.plan, dirty: before.dirty };
    saveDraft();
    render();
  }

  function applyProcedureSelection(kind) {
    const payload = procedures[kind].payload;
    const ident = choice[kind].ident;
    if (!payload || !payload.ok || !ident) return;
    const runway = kind === 'sid' ? plan.departureRwy : plan.arrivalRwy;
    const route = RP.procedureRoute(payload, {
      kind,
      ident,
      runway,
      runwayTransition: choice[kind].runwayTransition,
      enrouteTransition: choice[kind].enrouteTransition,
    });
    if (!route.ok) {
      // The card has to paint anyway: its transition pickers are how this is
      // resolved, and a procedure whose legs all live in transitions cannot be
      // placed until one is chosen.
      setNotice(route.error || 'That procedure is not available.', route.reason === 'needs-transition' ? 'warn' : 'bad');
      render();
      return;
    }
    const applied = RP.applyProcedure(plan, kind, route);
    if (!applied.ok) { setNotice(applied.error || 'That procedure could not be added.', 'bad'); render(); return; }
    pushUndo();
    plan = applied.plan;
    afterChange();
  }

  function chooseProcedure(kind, ident) {
    const current = choice[kind];
    if (current.ident === ident) {
      // Tapping the selected procedure removes it, which is how a pilot undoes a
      // wrong tap without hunting for another control.
      const cleared = RP.clearProcedure(plan, kind);
      pushUndo();
      plan = cleared;
      choice[kind] = { ident: '', runwayTransition: '', enrouteTransition: '', showAll: current.showAll };
      afterChange();
      return;
    }
    const payload = procedures[kind].payload;
    const runway = kind === 'sid' ? plan.departureRwy : plan.arrivalRwy;
    const routeIds = plan.points
      .filter(point => (kind === 'sid' ? point.index !== 0 : true))
      .map(point => point.id);
    const suggestion = payload && payload.ok
      ? RP.suggestTransitions(payload, { kind, ident, runway, routeIds, airport: (kind === 'sid' ? plan.origin : plan.destination)?.id })
      : { runway: '', enroute: '', reason: '' };
    choice[kind] = {
      ident,
      runwayTransition: suggestion.runway,
      enrouteTransition: suggestion.enroute,
      showAll: choice[kind].showAll,
    };
    applyProcedureSelection(kind);
  }

  function setProcedureTransition(kind, field, value) {
    choice[kind] = { ...choice[kind], [field]: value };
    if (choice[kind].ident) applyProcedureSelection(kind);
    else render();
  }

  function setRunway(kind, runway) {
    // The runway belongs to the plan, so the procedure applied to it is redone
    // with the new transition instead of keeping the old geometry.
    const next = kind === 'sid' ? { ...plan, departureRwy: runway } : { ...plan, arrivalRwy: runway };
    plan = next;
    if (choice[kind].ident) {
      const payload = procedures[kind].payload;
      const suggestion = payload && payload.ok
        ? RP.suggestTransitions(payload, { kind, ident: choice[kind].ident, runway, routeIds: plan.points.map(point => point.id) })
        : { runway: '', enroute: choice[kind].enrouteTransition };
      choice[kind] = { ...choice[kind], runwayTransition: suggestion.runway, enrouteTransition: choice[kind].enrouteTransition || suggestion.enroute };
      applyProcedureSelection(kind);
      // An approach is tied to the arrival runway too. Re-apply it after the
      // STAR so a runway change cannot leave the old final segment in the plan.
      if (kind === 'star' && choice.approach.ident) applyProcedureSelection('approach');
      return;
    }
    afterChange({ fit: false });
  }

  /* ── weather ─────────────────────────────────────────────────────────── */

  async function loadWeather({ force = false } = {}) {
    const stations = dedupeByIdent([plan.origin, plan.destination, plan.alternate].filter(Boolean));
    if (!stations.length) {
      weather = { status: 'unavailable', rows: [], error: 'Choose the airports first.', fetchedAt: 0 };
      paintStep();
      return;
    }
    if (!force && weather.status === 'ready' && Date.now() - weather.fetchedAt < WEATHER_REFRESH_MS) return;
    weather = { ...weather, status: 'loading', error: '' };
    paintStep();
    const results = await Promise.all(stations.map(station => weatherFor(station.id, { force })));
    weather = {
      status: 'ready',
      fetchedAt: Date.now(),
      error: '',
      rows: results.map((record, index) => {
        const station = stations[index];
        const ok = record && !record.error;
        return {
          icao: station.id,
          name: station.name || station.id,
          error: ok ? '' : (record && record.error) || 'No observation is published.',
          metar: ok ? record.metar || '' : '',
          taf: ok ? record.taf || '' : '',
          parsed: ok && record.metar ? parseMetar(record.metar) : null,
          tafDecoded: ok && record.taf ? decodeTaf(record.taf) : null,
          source: ok ? record.source || 'NOAA Aviation Weather Center' : '',
          freshness: RP.weatherFreshness(ok ? record.fetchedAt : null),
          role: station.id === String(plan.origin && plan.origin.id) ? 'Departure'
            : station.id === String(plan.destination && plan.destination.id) ? 'Arrival' : 'Alternate',
        };
      }),
    };
    paintStep();
  }

  /* ── alternates ──────────────────────────────────────────────────────── */

  async function suggestAlternates() {
    if (!plan.destination) {
      setNotice('Choose the arrival airport first.', 'warn');
      return;
    }
    alternates = { ...alternates, status: 'loading', rows: [], error: '' };
    paintStep();
    const directory = await airportDirectory();
    const rows = RP.alternateCandidates(plan.destination, directory, {
      maxNm: alternates.maxNm,
      minRunwayFt: alternates.minRunwayFt,
    }).slice(0, 6);
    if (!rows.length) {
      alternates = {
        ...alternates,
        status: 'empty',
        rows: [],
        error: `No airport in the database is within ${alternates.maxNm} nm of ${plan.destination.id} with a runway of at least ${fmtNum(alternates.minRunwayFt)} ft.`,
      };
      paintStep();
      return;
    }
    // Weather is fetched for the shortlist only: six stations is a bounded,
    // cached request set, and a candidate without a METAR says so.
    const reports = await Promise.all(rows.map(row => weatherFor(row.id)));
    alternates = {
      ...alternates,
      status: 'ready',
      rows: rows.map((row, index) => {
        const record = reports[index];
        const ok = record && !record.error;
        const parsed = ok && record.metar ? parseMetar(record.metar) : null;
        return {
          ...row,
          weather: ok
            ? { category: parsed ? parsed.flightCategory : null, metar: record.metar || '', fetchedAt: record.fetchedAt, source: record.source || 'NOAA' }
            : { error: (record && record.error) || 'No METAR is published.', fetchedAt: null },
        };
      }),
    };
    paintStep();
  }

  async function useAlternate(candidate) {
    const result = RP.setAlternate(plan, candidate);
    if (!result || result === plan) { setNotice('That airport cannot be the alternate of this arrival.', 'bad'); return; }
    pushUndo();
    plan = result;
    await loadWeather({ force: true });
    afterChange({ fit: true });
  }

  /* ── fuel ────────────────────────────────────────────────────────────── */

  function burnFromPlan() {
    const planNow = currentPlan();
    const burn = planNow && planNow.ofp ? RP.burnFromOfp(planNow.ofp) : null;
    if (!burn) return null;
    // The plan's burn belongs to the aircraft the plan was flown in. It is used
    // only when that is the aircraft this plan is for, which is the loaded plan.
    return burn;
  }

  /** The cruise flow actually in use: the loaded plan's, or the one typed in. */
  function effectiveBurn() {
    if (plan.fuel.mode === 'manual') return null;
    if (plan.fuel.burnSource === 'plan') {
      const burn = burnFromPlan();
      return burn ? burn.burnPerHour : null;
    }
    return Number(plan.fuel.burnPerHour) > 0 ? Number(plan.fuel.burnPerHour) : null;
  }

  function fuelInputs() {
    const summary = RP.routeSummary(plan);
    const burn = plan.fuel.burnSource === 'plan' ? burnFromPlan() : null;
    const burnPerHour = effectiveBurn();
    // A plan's burn is stated in the plan's own unit, so the sheet follows it
    // rather than printing a lb figure under a kg heading.
    const unit = plan.fuel.mode !== 'manual' && plan.fuel.burnSource === 'plan' && burn
      ? (burn.unit === 'lb' ? 'lb' : 'kg')
      : (plan.fuel.unit === 'lb' ? 'lb' : 'kg');
    const alternateNm = plan.alternate && plan.destination ? distanceNm(plan.destination, plan.alternate) : 0;
    return {
      mode: plan.fuel.mode,
      unit,
      routeNm: summary.distanceNm,
      cruiseKts: plan.cruiseKts,
      headwindKt: Number(plan.fuel.headwindKt) || 0,
      burnPerHour,
      alternateNm,
      taxiMin: plan.fuel.taxiMin,
      contingencyPct: plan.fuel.contingencyPct,
      reserveMin: plan.fuel.reserveMin,
      extra: plan.fuel.extra,
      components: plan.fuel.components,
      block: plan.fuel.block,
      burnUnit: burn ? burn.unit : plan.fuel.unit,
      burnAircraft: burn ? burn.aircraft : '',
    };
  }

  function currentFuel() {
    return RP.fuelEstimate(fuelInputs());
  }

  /* ── storage hand-off ────────────────────────────────────────────────── */

  function storePlan() {
    const stored = RP.storedRoute(plan);
    try {
      localStorage.setItem(RP.ROUTE_KEY, JSON.stringify(stored));
      localStorage.setItem(RP.MAP_ROUTE_KEY, JSON.stringify(RP.mapRoute(plan)));
    } catch (_) {
      setNotice('This browser refused local storage, so the plan could not be handed to the map.', 'bad');
      return false;
    }
    return true;
  }

  function loadIntoNavigator() {
    if (!plan.origin || !plan.destination) {
      setNotice('A flight plan needs a departure and an arrival before it can be loaded.', 'warn');
      return;
    }
    if (!storePlan()) return;
    plan = { ...plan, dirty: false, builtAt: Date.now() };
    saveDraft();
    ctx.go('navigator');
  }

  function trackOnFlightDeck() {
    if (!plan.origin || !plan.destination) {
      setNotice('A flight plan needs a departure and an arrival before it can be tracked.', 'warn');
      return;
    }
    if (!storePlan()) return;
    saveDraft();
    location.href = 'index.html';
  }

  async function saveCurrentPlan() {
    const stored = RP.storedRoute(plan);
    const id = plan.savedId || `plan_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    const existing = savedRoutes.find(route => route.id === id);
    const record = {
      id,
      name: RP.planDisplayName(plan),
      points: stored.points,
      plan: stored.plan,
      cruiseKts: plan.cruiseKts,
      cruiseAlt: plan.cruiseAlt,
      createdAt: existing ? existing.createdAt : Date.now(),
      updatedAt: Date.now(),
    };
    const next = existing
      ? savedRoutes.map(route => (route.id === id ? record : route))
      : [record, ...savedRoutes];
    try {
      await saveRoutes(next);
      savedRoutes = next;
      plan = { ...plan, savedId: id, dirty: false, name: record.name };
      saveDraft();
      setNotice(`Saved “${record.name}” on this device.`, 'good');
      render();
    } catch (error) {
      setNotice(`The plan could not be saved: ${error.message}`, 'bad');
    }
  }

  async function openSavedPlan(id) {
    const route = savedRoutes.find(entry => entry.id === id);
    if (!route) return;
    if (!confirmDiscard('Discard the unsaved changes to this plan?')) return;
    const opened = RP.planFromStored({ ...route, points: route.points || [], plan: route.plan || null });
    if (!opened) { setNotice('That saved plan could not be read.', 'bad'); return; }
    pushUndo();
    plan = opened;
    selection = null;
    step = 'review';
    afterChange({ fit: true });
    setNotice(`Opened “${route.name}”.`, 'good');
  }

  async function deleteSavedPlan(id) {
    const route = savedRoutes.find(entry => entry.id === id);
    if (!route || !window.confirm(`Delete “${route.name}” from this device?`)) return;
    const next = savedRoutes.filter(entry => entry.id !== id);
    try {
      await saveRoutes(next);
      savedRoutes = next;
      if (plan.savedId === id) plan = { ...plan, savedId: null, dirty: true };
      render();
    } catch (error) {
      setNotice(`The plan could not be deleted: ${error.message}`, 'bad');
    }
  }

  /**
   * Start over. `clearShared` also removes the copy of the route the Navigator
   * and the Flight Deck read, because a reset that left the old route drawn on
   * the tracker would not be a reset. The saved plans in the library are the
   * pilot's own records and are never touched here.
   */
  function newPlan({ clearShared = false } = {}) {
    if (!confirmDiscard(clearShared
      ? 'Reset the builder? The departure, the route, the procedures, the fuel and the alternate are cleared, and the route is removed from the Navigator and the Flight Deck.'
      : 'Discard this plan and start a new one?')) return;
    pushUndo();
    plan = RP.createPlan();
    selection = null;
    step = 'departure';
    weather = { status: 'idle', rows: [], error: '', fetchedAt: 0 };
    alternates = { ...alternates, status: 'idle', rows: [] };
    choice.sid = { ident: '', runwayTransition: '', enrouteTransition: '', showAll: false };
    choice.star = { ident: '', runwayTransition: '', enrouteTransition: '', showAll: false };
    choice.approach = { ident: '', runwayTransition: '', enrouteTransition: '', showAll: false };
    procedures.approach = { status: 'idle', payload: null, error: '' };
    navNear.status = 'idle';
    navNear.key = '';
    if (clearShared) {
      try {
        localStorage.removeItem(RP.ROUTE_KEY);
        localStorage.removeItem(RP.MAP_ROUTE_KEY);
        localStorage.removeItem(DRAFT_KEY);
      } catch (_) { /* private mode: there is nothing stored to clear */ }
    }
    setNotice(clearShared
      ? 'Builder reset. No route is left on the chart, the Navigator or the Flight Deck: select a departure airport to begin.'
      : 'New plan. Select a departure airport to begin.', '');
    afterChange({ fit: false });
  }

  /* ── painting ────────────────────────────────────────────────────────── */

  /* The panel's pages. Departure and arrival live in the route bar and on the
     Route page, so the wizard's six steps read as four tabs. */
  const TAB_LABELS = { route: 'Route', procedures: 'Procedures', fuel: 'Fuel', review: 'Review' };
  function paintSteps() {
    if (!el.steps) return;
    el.steps.innerHTML = Object.entries(TAB_LABELS).map(([id, label]) => `<button type="button" role="tab" data-act="step" data-step="${id}" aria-selected="${id === step}">${label}</button>`).join('');
  }

  const procedureRecord = tag => (tag === 'SID' ? plan.sid : tag === 'STAR' ? plan.star : plan.approach);

  /** The route between the airports as one line of text: procedures by name, fixes by ident. */
  function routeText() {
    const out = [];
    for (const point of plan.points.slice(1, plan.destination ? -1 : undefined)) {
      const token = point.ss ? (procedureRecord(point.ss) || {}).id || point.id : point.id;
      if (out[out.length - 1] !== token) out.push(token);
    }
    return out.join(' ');
  }

  /** The DEP or ARR field: the exact ICAO match, else the best search result. */
  async function setBarAirport(kind, value) {
    const q = String(value || '').trim().toUpperCase();
    const current = kind === 'dep' ? plan.origin : plan.destination;
    if (!q || (current && current.id === q)) { paintHud(); return; }
    const rows = await searchAirports(q, 6).catch(() => []);
    if (destroyed) return;
    const airport = rows.find(row => String(row.id).toUpperCase() === q) || rows[0];
    if (!airport) { setNotice(`No airport in the database matches ${q}.`, 'warn'); paintHud(); return; }
    const point = {
      id: String(airport.id).toUpperCase(), name: airport.name, lat: Number(airport.lat), lon: Number(airport.lon),
      elev: Number(airport.elev) || 0, kind: 'apt', source: airport.source || '',
    };
    if (kind === 'dep') chooseDeparture(point);
    else chooseArrival(point);
  }

  /**
   * The typed route replaces the pilot's own points; the departure, the arrival
   * and any applied procedure stay. Each ident resolves to the record of that
   * name closest to the point before it; an ident the loaded data does not
   * have is named, never guessed.
   */
  async function applyRouteText(text) {
    if (!plan.origin) { setNotice(RP.NO_DEPARTURE, 'warn'); paintHud(); return; }
    const skip = new Set(['DCT', plan.origin.id, plan.destination && plan.destination.id,
      ...[plan.sid, plan.star, plan.approach].filter(Boolean).map(record => String(record.id).toUpperCase())]);
    const tokens = String(text || '').toUpperCase().split(/\s+/).filter(token => token && !skip.has(token));
    await ensureNavIndex();
    if (destroyed) return;
    const existing = plan.points.filter(point => !point.ss);
    const pool = [...navIndex.all(), ...navaidPool().map(row => ({ ...row, kind: 'nav' })), ...knownFixes(5000)];
    const sidEnd = plan.points.filter(point => point.ss === 'SID').pop();
    let previous = sidEnd || plan.origin;
    const resolved = [];
    const missing = [];
    for (const token of tokens) {
      let point = existing.find(entry => entry.id === token) || null;
      const coord = point ? null : parseWaypointText(token);
      if (coord && !coord.error && Number.isFinite(coord.lat)) point = { ...coord, source: 'entered' };
      if (!point) {
        const hits = pool.filter(row => String(row.id || '').toUpperCase() === token);
        if (!hits.length) {
          const airports = await searchAirports(token, 3).catch(() => []);
          const airport = airports.find(row => String(row.id).toUpperCase() === token);
          if (airport) hits.push({ ...airport, id: token, lat: Number(airport.lat), lon: Number(airport.lon), kind: 'apt' });
        }
        const from = previous;
        hits.sort((a, b) => distanceNm(from, a) - distanceNm(from, b));
        point = hits[0] ? planPointFrom(hits[0]) : null;
      }
      if (!point) { missing.push(token); continue; }
      resolved.push(point);
      previous = point;
    }
    if (destroyed) return;
    pushUndo();
    let next = plan;
    for (let i = next.points.length - (next.destination ? 2 : 1); i >= 1; i--) {
      if (!next.points[i].ss) next = RP.removePoint(next, i);
    }
    for (const point of resolved) {
      const before = next.points.findIndex(entry => entry.ss === 'STAR' || entry.ss === 'APP');
      const result = RP.addPoint(next, point, before >= 0 ? { index: before } : {});
      if (result.ok) next = result.plan;
    }
    plan = next;
    selection = null;
    afterChange({ fit: true });
    if (missing.length) setNotice(`Not in the loaded navigation data: ${missing.join(', ')}. Airways are not in Stratos's data, so type the fixes along them.`, 'warn');
    else setNotice(`Route updated: ${resolved.length} point${resolved.length === 1 ? '' : 's'} between the airports.`, '');
  }

  function paintHud() {
    const summary = RP.routeSummary(plan);
    const typing = node => node && document.activeElement === node;
    if (el.barDep && !typing(el.barDep)) el.barDep.value = plan.origin ? plan.origin.id : '';
    if (el.barArr && !typing(el.barArr)) el.barArr.value = plan.destination ? plan.destination.id : '';
    if (el.barRoute && !typing(el.barRoute)) el.barRoute.value = routeText();
    if (el.chip) {
      el.chip.textContent = plan.savedId && !plan.dirty ? 'Saved' : plan.dirty ? 'Not saved' : 'Draft';
      el.chip.className = `e-badge ${plan.dirty ? 'warn' : ''}`;
    }
    if (el.strip) {
      el.strip.innerHTML = [
        ['Distance', summary.distanceNm > 0 ? `${fmtNum(summary.distanceNm, 0)} nm` : '—'],
        ['Time, no wind', summary.eteMinutes > 0 ? esc(fmtMinutes(summary.eteMinutes)) : '—'],
        ['Cruise', `${esc(fmtFl(plan.cruiseAlt))} <small>${fmtNum(plan.cruiseKts)} kt</small>`],
        ['Points', String(plan.points.length)],
        ['Alternate', esc((plan.alternate && plan.alternate.id) || '—')],
      ].map(([label, value]) => `<div><span>${label}</span><b>${value}</b></div>`).join('');
    }
  }

  function paintMap() {
    if (!map) return;
    const points = plan.points.map(point => ({ id: point.id, lat: point.lat, lon: point.lon, kind: point.kind }));
    map.setRoute(points);
    map.setLayers({ route: points.length > 1, track: false });
    map.options.accent = accentNow();
    map.draw();
    paintReadout();
    if (selection) {
      if (selection.type === 'wp') map.setSelection({ waypointIndex: selection.index });
      else map.setSelection({ segmentIndex: selection.index });
    } else map.setSelection({});
  }

  function searchBlock(kind, label, placeholder) {
    return `<div class="e-field fp-find">
      <label class="e-label" for="fp-search-${kind}">${esc(label)}</label>
      <div class="e-search">${glyph('search')}
        <input class="e-input" id="fp-search-${kind}" type="search" autocomplete="off" spellcheck="false" placeholder="${esc(placeholder)}">
      </div>
      <div class="fp-found" id="fp-results-${kind}" hidden></div>
    </div>`;
  }

  function airportCard(airport, role, kindForRunway) {
    if (!airport) return '';
    const runways = runwayOptions(airport);
    const selected = kindForRunway === 'sid' ? plan.departureRwy : plan.arrivalRwy;
    return `<section class="fp-sec">
      <h3>${esc(airport.id)} <em>${esc(airport.name || role)}</em></h3>
      <div class="e-field">
        <label class="e-label" for="fp-rwy-${kindForRunway}">${esc(role)} runway</label>
        <select class="e-select" id="fp-rwy-${kindForRunway}" data-act="runway" data-kind="${kindForRunway}">
          <option value="">${runways.length ? 'Not chosen' : 'None in the data'}</option>
          ${runways.map(row => `<option value="${esc(row.id)}" ${selected === row.id ? 'selected' : ''}>${esc(row.id)}${row.lengthFt ? `, ${fmtNum(row.lengthFt)} ft` : ''}</option>`).join('')}
        </select>
      </div>
    </section>`;
  }

  /**
   * Saved plans. The list belongs on the first step as well as the last: a pilot
   * who has cleared the draft must be able to reopen a plan without building a
   * new route first.
   */
  function savedPlansCard({ actions = false } = {}) {
    return `<section class="fp-sec">
      <h3>Saved plans <em>${savedRoutes.length || 'none yet'}</em></h3>
      ${savedRoutes.length ? `<div class="fp-list">${savedRoutes.map(route => `<div class="fp-saved">
          <div><b>${esc(String(route.name || 'Untitled').replace(/\s*→\s*/g, ' to '))}</b><span>${(route.points || []).length} points</span></div>
          <button class="e-btn small" type="button" data-act="open-plan" data-id="${esc(route.id)}">Open</button>
          <button class="cx-icon" type="button" data-act="delete-plan" data-id="${esc(route.id)}" aria-label="Delete ${esc(route.name || 'plan')}">${glyph('close')}</button>
        </div>`).join('')}</div>` : ''}
      ${actions ? `<div class="e-row">
        <button class="e-btn small" type="button" data-act="save-plan">Save this plan</button>
        <button class="e-btn small ghost" type="button" data-act="new-plan">New plan</button>
      </div>` : ''}
    </section>`;
  }


  /* ── step bodies ─────────────────────────────────────────────────────── */

  function selectionDetail() {
    if (!selection) return '';
    const box = (title, note, rows) => `<div class="fp-detail"><h4>${title} <em>${note}</em></h4><dl class="e-kv">${rows.map(([label, value]) => `<dt>${label}</dt><dd>${value}</dd>`).join('')}</dl></div>`;
    if (selection.type === 'wp') {
      const point = plan.points[selection.index];
      if (!point) return '';
      return box(esc(point.id), esc(point.name && point.name !== point.id ? point.name : ''), [
        ['Position', esc(formatLatLon(point.lat, point.lon, 4))],
        ['Type', esc(point.kind === 'apt' ? 'Airport' : point.kind === 'nav' ? 'Navaid' : point.ss ? `${point.ss} leg` : 'Fix')],
        ['Planned level', point.altFt ? esc(fmtFl(point.altFt)) : '—'],
      ]);
    }
    const from = plan.points[selection.index];
    const to = plan.points[selection.index + 1];
    if (!from || !to) return '';
    return box(`Leg ${selection.index + 1}`, `${esc(from.id)} to ${esc(to.id)}`, [
      ['Distance', `${fmtNum(distanceNm(from, to), 1)} nm`],
      ['Track at the start', `${String(Math.round(bearingDeg(from, to)) % 360 || 360).padStart(3, '0')}° true`],
    ]);
  }

  /** The legs table: each row is the leg flown to that point, as on a nav log. */
  function routeList() {
    if (!plan.points.length) return '';
    let total = 0;
    const rows = plan.points.map((point, index) => {
      const prev = plan.points[index - 1];
      const legNm = prev ? distanceNm(prev, point) : null;
      if (legNm != null) total += legNm;
      const isOrigin = index === 0;
      const isArrival = index === plan.points.length - 1 && Boolean(plan.destination);
      const via = isOrigin ? 'Departure' : point.ss ? (procedureRecord(point.ss) || {}).id || point.ss : 'Direct';
      const track = prev ? `${String(Math.round(bearingDeg(prev, point)) % 360 || 360).padStart(3, '0')}°` : '';
      const selected = Boolean(selection && selection.type === 'wp' && selection.index === index);
      const key = (act, icon, word) => `<button type="button" class="cx-icon" data-act="${act}" data-index="${index}" aria-label="${word}">${glyph(icon)}</button>`;
      return `<tr class="${selected ? 'is-active' : ''}" data-act="select-wp" data-index="${index}" tabindex="0">
          <td><b>${esc(point.id)}</b><small>${esc(via)}</small></td>
          <td class="num">${track}</td>
          <td class="num">${legNm != null ? fmtNum(legNm, 0) : ''}</td>
          <td class="num">${legNm != null ? fmtNum(total, 0) : ''}</td>
          <td class="fp-move">${selected && !isOrigin && !isArrival ? key('move-up', 'up', `Move ${esc(point.id)} up`) + key('move-down', 'down', `Move ${esc(point.id)} down`) : ''}${isOrigin ? '' : key('remove-wp', 'close', `Remove ${esc(point.id)}`)}</td>
        </tr>`;
    }).join('');
    return `<table class="e-table fp-legs" id="fp-route-list">
      <thead><tr><th>Point</th><th class="num">Track</th><th class="num">nm</th><th class="num">Total</th><th></th></tr></thead>
      <tbody>${rows}</tbody></table>`;
  }

  function bodyRoute() {
    if (!plan.origin) {
      return `<div class="e-empty"><b>Tap the map to start</b>
          <p>The first tap picks the nearest airport as your departure. Each tap after that adds the point under it. You can also type the airports and the route above.</p>
        </div>
        ${savedRoutes.length ? savedPlansCard() : ''}`;
    }
    const navaidNote = navaids.status === 'ready' || navaids.status === 'loading'
      ? '' : navaids.reason || 'Only the main navaids are loaded. Open Stratos on your PC for all of them.';
    const check = RP.validatePlan(plan);
    return `
      <section class="fp-sec">
        ${searchBlock('route', plan.destination ? 'Add a point before the arrival' : 'Add a point', 'Airport, navaid or fix')}
      </section>
      <div id="fp-detail-host">${selectionDetail()}</div>
      ${routeList()}
      <section class="fp-sec">
        <div class="e-row">
          <button class="e-btn small" type="button" data-act="undo" ${undoStack.length ? '' : 'disabled'}>Undo</button>
          <button class="e-btn small ghost" type="button" data-act="clear-route" ${plan.points.length > 1 ? '' : 'disabled'}>Clear the route</button>
        </div>
        <div class="e-grid two">
          <label class="e-field"><span class="e-label">Cruise speed</span><span class="e-unit"><input class="e-input" type="number" min="60" max="700" step="5" id="fp-cruise-kts" value="${plan.cruiseKts}"><i>kt</i></span></label>
          <label class="e-field"><span class="e-label">Cruise level</span><span class="e-unit"><input class="e-input" type="number" min="1000" max="60000" step="1000" id="fp-cruise-alt" value="${plan.cruiseAlt}"><i>ft</i></span></label>
        </div>
        ${plan.destination && check.errors.length ? `<div class="e-notice warn"><div>${check.errors.map(error => esc(error.message)).join('<br>')}</div></div>` : ''}
        <p class="e-small e-muted">Distance and time are straight between points, with no wind. ${esc(navaidNote)}</p>
      </section>
      ${airportCard(plan.origin, 'Departure', 'sid')}
      ${plan.destination ? airportCard(plan.destination, 'Arrival', 'star') : ''}`;
  }

  function procedureCard(kind) {
    const airport = kind === 'sid' ? plan.origin : plan.destination;
    const state = procedures[kind];
    const name = kind === 'sid' ? 'SID' : kind === 'star' ? 'STAR' : 'Approach';
    const card = body => `<section class="fp-sec"><h3>${name} <em>${airport ? esc(airport.id) : ''}</em></h3>${body}</section>`;
    if (!airport) return card(`<p class="e-small e-muted">Choose the ${kind === 'sid' ? 'departure' : 'arrival'} airport first.</p>`);
    if (state.status === 'idle') {
      return card(`<button class="e-btn small" type="button" data-act="load-procedures" data-kind="${kind}">Read the published procedures</button>`);
    }
    if (state.status === 'loading') return card('<div class="e-loading"><i></i>Reading the published procedures…</div>');
    if (state.status === 'unavailable') {
      return card(`<div class="e-notice warn"><div><b>No procedure data for this airport.</b><br>${esc(state.error || 'The navigation data did not answer.')}</div></div>
        <button class="e-btn small" type="button" data-act="load-procedures" data-kind="${kind}">Try again</button>`);
    }
    const payload = state.payload;
    const list = RP.procedureList(payload, kind);
    const selected = choice[kind].ident;
    const selectedRecord = kind === 'sid' ? plan.sid : kind === 'star' ? plan.star : plan.approach;
    const runway = kind === 'sid' ? plan.departureRwy : plan.arrivalRwy;
    const source = `${payload.source || 'Navigation data'}${payload.cycle ? `, AIRAC ${payload.cycle}` : ''}`;
    if (!list.length) return card(`<p class="e-small e-muted">No ${name} is published for ${esc(airport.id)}. ${esc(source)}.</p>`);
    // Published procedures are filtered by the selected runway when the data
    // names that runway; the pilot can still see everything.
    const filtered = list.filter(procedure => {
      // Approaches name their entry fixes in the transition ids, not the
      // runway. Their identifier carries the runway, so filtering by a
      // transition id would incorrectly hide every approach.
      if (kind === 'approach' || !runway || choice[kind].showAll) return true;
      return (procedure.transitions || []).some(transition => runwayMatches(RP.runwayFromTransitionId(transition.id), runway));
    });
    const shown = filtered.length ? filtered : list;
    const procedure = selectedProcedure(kind);
    const transitions = procedure ? RP.procedureTransitions(procedure) : [];
    const suggestion = procedure
      ? RP.suggestTransitions(payload, {
        kind,
        ident: procedure.id,
        runway,
        routeIds: plan.points.map(point => point.id),
        airport: airport.id,
      })
      : null;
    const picker = (role, field, label) => {
      const rows = transitions.filter(entry => entry.role === role);
      return rows.length ? `<label class="e-field"><span class="e-label">${label}</span>
        <select class="e-select" data-act="transition" data-kind="${kind}" data-field="${field}">
          <option value="">None</option>
          ${rows.map(entry => `<option value="${esc(entry.id)}" ${choice[kind][field] === entry.id ? 'selected' : ''}>${esc(entry.label)}${entry.combined ? ' (both runways)' : ''}, ${entry.points} legs${entry.complete ? '' : ', partial'}</option>`).join('')}
        </select></label>` : '';
    };
    const vertical = selectedRecord && selectedRecord.vertical;
    return card(`
      <div class="fp-proc" role="listbox" aria-label="${name} for ${esc(airport.id)}">
        ${shown.map(row => `<button type="button" data-act="pick-procedure" data-kind="${kind}" data-ident="${esc(row.id)}" role="option" aria-selected="${selected === String(row.id)}">${esc(row.id)}</button>`).join('')}
      </div>
      ${kind !== 'approach' && runway && !choice[kind].showAll && filtered.length ? `<button class="e-btn small ghost" type="button" data-act="toggle-all" data-kind="${kind}">Show every ${name}, not only runway ${esc(runway)}</button>` : ''}
      ${kind !== 'approach' && !filtered.length && runway ? `<p class="e-small e-muted">No ${name} is published for runway ${esc(runway)}, so all of them are listed.</p>` : ''}
      ${procedure ? `
        ${picker('runway', 'runwayTransition', 'Runway transition')}
        ${picker('enroute', 'enrouteTransition', kind === 'approach' ? 'Approach transition' : 'En-route transition')}
        ${suggestion && suggestion.reason ? `<p class="e-small e-muted">${esc(suggestion.reason)}.${suggestion.runway || suggestion.enroute ? ' This is a suggestion, not a clearance.' : ''}</p>` : ''}
        ${selectedRecord ? `<div class="e-row"><span class="e-badge good">${selectedRecord.points} legs in the plan</span>${selectedRecord.complete ? '' : '<span class="e-badge warn">Partial</span>'}${selectedRecord.join === 'vectors' ? '<span class="e-badge warn">Radar vectors to join</span>' : ''}<span class="e-spacer"></span>
          <button class="e-btn small ghost" type="button" data-act="clear-procedure" data-kind="${kind}">Remove</button></div>` : ''}
        ${kind === 'approach' && selectedRecord ? (vertical && vertical.available
          ? `<dl class="e-kv"><dt>Glide slope</dt><dd>${esc(vertical.glideSlopeAngle)}°</dd><dt>Final approach fix</dt><dd>${esc(vertical.faf || '—')}${vertical.fafAltFt != null ? ` ${fmtNum(vertical.fafAltFt)} ft` : ''}</dd>${vertical.thresholdAltFt != null ? `<dt>Threshold</dt><dd>${fmtNum(vertical.thresholdAltFt)} ft</dd>` : ''}</dl>`
          : `<div class="e-notice warn"><div>${esc(vertical ? vertical.reason : 'The data has no glide slope for this approach, so there is no vertical profile.')}</div></div>`) : ''}
        <p class="e-small e-muted">${esc(source)}. Only published fixes are used.</p>` : ''}`);
  }

  function bodyProcedures() {
    if (!plan.destination) {
      return `<div class="e-empty"><b>Choose the arrival airport first</b><p>A SID belongs to the departure and a STAR to the arrival, so the plan needs both ends.</p>
        <button class="e-btn primary" type="button" data-act="step" data-step="arrival">Go to the route</button></div>`;
    }
    return procedureCard('sid') + procedureCard('star') + procedureCard('approach');
  }

  function weatherRow(row) {
    const parsed = row.parsed;
    const category = parsed && parsed.flightCategory;
    const tafWind = row.tafDecoded?.initial?.wind?.text;
    return `<div class="fp-wx">
      <h4>${esc(row.icao)} <em>${esc(row.role)}</em>${category ? `<span class="e-badge ${CATEGORY_TONE[category] || ''}">${esc(category)}</span>` : ''}</h4>
      ${row.error ? `<p class="e-small e-muted">${esc(row.error)}</p>` : `
        ${parsed ? metarRows(parsed) : ''}
        ${row.metar ? `<code class="e-code">${esc(row.metar)}</code>` : ''}
        ${row.taf ? `<p class="e-small e-muted">Forecast${tafWind ? `, starting with wind ${esc(tafWind)}` : ''}</p><code class="e-code">${esc(row.taf)}</code>` : '<p class="e-small e-muted">No TAF is published.</p>'}
        <p class="e-small e-muted">${esc(row.freshness.label)}</p>`}
    </div>`;
  }

  function alternateCard() {
    const destination = plan.destination;
    const chosen = plan.alternate;
    if (!destination) return '<section class="fp-sec"><h3>Alternate</h3><p class="e-small e-muted">Choose the arrival airport first.</p></section>';
    return `<section class="fp-sec">
      <h3>Alternate <em>${chosen ? esc(chosen.id) : 'none'}</em></h3>
      ${chosen ? `<div class="fp-saved"><div><b>${esc(chosen.name || chosen.id)}</b><span>${fmtNum(distanceNm(destination, chosen), 0)} nm from ${esc(destination.id)}</span></div>
        <button class="e-btn small ghost" type="button" data-act="clear-alternate">Remove</button></div>` : ''}
      ${searchBlock('alt', 'Find an airport', 'ICAO code or name')}
      <div class="e-grid two">
        <label class="e-field"><span class="e-label">Within</span><span class="e-unit"><input class="e-input" type="number" min="20" max="600" step="10" id="fp-alt-max" value="${alternates.maxNm}"><i>nm</i></span></label>
        <label class="e-field"><span class="e-label">Runway at least</span><span class="e-unit"><input class="e-input" type="number" min="0" max="15000" step="500" id="fp-alt-rwy" value="${alternates.minRunwayFt}"><i>ft</i></span></label>
      </div>
      <button class="e-btn small" type="button" data-act="suggest-alternates" ${alternates.status === 'loading' ? 'disabled' : ''}>${alternates.status === 'loading' ? 'Looking…' : 'Suggest alternates'}</button>
      ${alternates.error ? `<div class="e-notice warn"><div>${esc(alternates.error)}</div></div>` : ''}
      ${alternates.rows.length ? `<div class="fp-list">${alternates.rows.map((row, index) => `<div class="fp-saved">
          <div><b>${esc(row.id)} ${row.weather && row.weather.category ? `<span class="e-badge ${CATEGORY_TONE[row.weather.category] || ''}">${esc(row.weather.category)}</span>` : ''}</b><span>${esc(row.name)}</span><span>${row.reasons.map(esc).join(', ')}</span>${row.weather && row.weather.error ? `<span>${esc(row.weather.error)}</span>` : ''}</div>
          <button class="e-btn small" type="button" data-act="use-alternate" data-index="${index}">Use</button>
        </div>`).join('')}</div>
        <details class="fp-why"><summary>What is not checked</summary><ul>${[...new Set(alternates.rows.flatMap(row => row.missing))].map(text => `<li>${esc(text)}</li>`).join('')}</ul></details>` : ''}
    </section>`;
  }

  function fuelBreakdown() {
    const fuel = currentFuel();
    if (!fuel.ok) {
      return `<div class="e-notice warn"><div>${esc(fuel.error)}</div></div>
        ${plan.fuel.mode === 'auto' ? '<button class="e-btn small" type="button" data-act="fuel-mode" data-mode="manual">Enter the fuel by hand</button>' : ''}`;
    }
    return `<table class="e-table">
        <thead><tr><th>Fuel</th><th class="num">${esc(fuel.unit)}</th></tr></thead>
        <tbody>${fuel.rows.map(row => `<tr><td>${esc(row.label)}${row.basis ? `<small>${esc(row.basis)}</small>` : ''}</td><td class="num">${row.value != null ? fmtNum(row.value) : '—'}</td></tr>`).join('')}</tbody>
        <tfoot><tr class="is-active"><td><b>Block fuel</b></td><td class="num"><b>${fmtNum(fuel.block)}</b></td></tr>
          <tr><td>Left at the destination</td><td class="num">${fuel.landing != null ? fmtNum(fuel.landing) : '—'}</td></tr></tfoot>
      </table>
      <p class="e-small e-muted">${[...fuel.notes, fuel.method].map(esc).join(' ')}</p>`;
  }

  function bodyFuel() {
    const burn = burnFromPlan();
    const unit = fuelUnit();
    const manual = plan.fuel.mode === 'manual';
    const fromPlan = plan.fuel.burnSource === 'plan';
    const field = (label, id, value, mark, attrs = '') => `<label class="e-field"><span class="e-label">${esc(label)}</span><span class="e-unit"><input class="e-input" type="number" ${id} value="${esc(value ?? '')}" ${attrs}><i>${mark}</i></span></label>`;
    const units = suffix => `<label class="e-field"><span class="e-label">Unit</span><select class="e-select" id="fp-fuel-unit">
      ${['kg', 'lb'].map(id => `<option value="${id}" ${plan.fuel.unit === id ? 'selected' : ''}>${id}${suffix}</option>`).join('')}</select></label>`;
    return `<section class="fp-sec">
        <div class="e-seg wide" role="group" aria-label="Fuel source">
          <button type="button" data-act="fuel-mode" data-mode="auto" aria-pressed="${!manual}">Calculated</button>
          <button type="button" data-act="fuel-mode" data-mode="manual" aria-pressed="${manual}">By hand</button>
        </div>
        ${manual ? `<div class="e-grid two">
            ${RP.FUEL_ROWS.map(row => field(row.label, `data-fuel="${row.key}"`, plan.fuel.components[row.key], unit, 'min="0" step="10"')).join('')}
            ${field('Block fuel, if known', 'id="fp-fuel-block"', plan.fuel.block, unit, 'min="0" step="10"')}
            ${units('')}
          </div>` : `
          <div class="e-field"><span class="e-label">Fuel flow</span>
            <div class="e-seg wide" role="group" aria-label="Fuel flow source">
              <button type="button" data-act="burn-source" data-source="plan" aria-pressed="${fromPlan}">From SimBrief</button>
              <button type="button" data-act="burn-source" data-source="entered" aria-pressed="${!fromPlan}">Enter it</button>
            </div></div>
          ${fromPlan ? (burn
            ? `<p class="e-small e-muted">${fmtNum(burn.burnPerHour)} ${esc(burn.unit)} per hour${burn.aircraft ? ` for the ${esc(burn.aircraft)}` : ''}, from your loaded plan.</p>`
            : '<div class="e-notice warn"><div>No fuel flow yet. Load a SimBrief plan or enter one.</div></div>')
            : `<div class="e-grid two">${field('Cruise fuel flow', 'id="fp-fuel-burn"', plan.fuel.burnPerHour, '/h', 'min="0" step="50"')}${units(' per hour')}</div>`}
          <div class="e-grid two">
            ${field('Cruise speed', 'id="fp-fuel-tas"', plan.cruiseKts, 'kt', 'min="60" max="700" step="5"')}
            ${field('Headwind', 'id="fp-fuel-wind"', plan.fuel.headwindKt ?? 0, 'kt', 'min="-150" max="150" step="5"')}
            ${field('Taxi', 'id="fp-fuel-taxi"', plan.fuel.taxiMin ?? 0, 'min', 'min="0" max="90"')}
            ${field('Contingency', 'id="fp-fuel-cont"', plan.fuel.contingencyPct ?? 0, '%', 'min="0" max="50"')}
            ${field('Final reserve', 'id="fp-fuel-reserve"', plan.fuel.reserveMin ?? 0, 'min', 'min="0" max="180" step="5"')}
            ${field('Extra', 'id="fp-fuel-extra"', plan.fuel.extra, unit, 'min="0" step="10"')}
          </div>`}
        <div class="fp-sheet" id="fp-fuel-out">${fuelBreakdown()}</div>
      </section>
      ${alternateCard()}
      <section class="fp-sec">
        <h3>Weather <em>NOAA</em><button class="cx-icon" type="button" data-act="weather-refresh" aria-label="Read the weather again">${glyph('refresh')}</button></h3>
        ${weather.status === 'loading' ? '<div class="e-loading"><i></i>Reading METAR and TAF…</div>'
          : weather.status === 'unavailable' ? `<div class="e-notice warn"><div>${esc(weather.error || 'The weather could not be read.')}</div></div>`
            : weather.rows.length ? weather.rows.map(weatherRow).join('') : '<p class="e-small e-muted">Both airports are needed first.</p>'}
      </section>`;
  }

  function bodyReview() {
    const summary = RP.routeSummary(plan);
    const check = RP.validatePlan(plan);
    const fuel = currentFuel();
    const kv = rows => `<dl class="e-kv">${rows.map(([label, value]) => `<dt>${label}</dt><dd>${value}</dd>`).join('')}</dl>`;
    const code = airport => esc((airport && airport.id) || '—');
    const procedure = record => (record ? `${esc(record.id)}${record.complete === false ? ' (partial)' : ''}` : 'None');
    const sources = [...new Set([plan.sid, plan.star, plan.approach].filter(Boolean).map(record => `${record.source || 'navigation data'}${record.cycle ? `, AIRAC ${record.cycle}` : ''}`))];
    const list = rows => rows.map(row => esc(row.message)).join('<br>');
    return `
      <section class="fp-sec">
        ${check.errors.length ? `<div class="e-notice bad"><div>${list(check.errors)}</div></div>` : '<div class="e-notice good"><div>The route is complete.</div></div>'}
        ${check.warnings.length ? `<div class="e-notice warn"><div>${list(check.warnings)}</div></div>` : ''}
      </section>
      <section class="fp-sec"><h3>Route</h3>
        ${kv([
          ['From', `${code(plan.origin)} ${esc(plan.departureRwy || '')}`],
          ['To', `${code(plan.destination)} ${esc(plan.arrivalRwy || '')}`],
          ['Alternate', code(plan.alternate)],
          ['Distance', summary.distanceNm > 0 ? `${fmtNum(summary.distanceNm, 0)} nm` : '—'],
          ['Time, no wind', summary.eteMinutes > 0 ? esc(fmtMinutes(summary.eteMinutes)) : '—'],
          ['SID', procedure(plan.sid)],
          ['STAR', procedure(plan.star)],
          ['Approach', procedure(plan.approach)],
        ])}
      </section>
      <section class="fp-sec"><h3>Fuel</h3>
        ${fuel.ok ? kv([['Block', `${fmtNum(fuel.block)} ${esc(fuel.unit)}`], ['Left at the destination', fuel.landing != null ? `${fmtNum(fuel.landing)} ${esc(fuel.unit)}` : '—']])
          : `<p class="e-small e-muted">${esc(fuel.error || 'Fuel has not been planned.')}</p>`}
      </section>
      ${weather.status === 'ready' ? `<section class="fp-sec"><h3>Weather</h3>
        ${kv(weather.rows.map(row => [esc(row.icao), row.parsed && row.parsed.flightCategory ? `<span class="e-badge ${CATEGORY_TONE[row.parsed.flightCategory] || ''}">${esc(row.parsed.flightCategory)}</span>` : '—']))}
      </section>` : ''}
      ${savedPlansCard({ actions: true })}
      <section class="fp-sec"><h3>Where the data comes from</h3>
        <p class="e-small e-muted">Airports and navaids: OurAirports. Procedures: ${sources.length ? esc(sources.join('; ')) : 'none chosen'}. Weather: NOAA. Stratos has no airway data, so airways are not offered. This checks that the route is complete. It is not a dispatch check.</p>
      </section>`;
  }

  function bodyFor(id) {
    if (id === 'route') return bodyRoute();
    if (id === 'procedures') return bodyProcedures();
    if (id === 'fuel') return bodyFuel();
    return bodyReview();
  }

  function actionsFor(id) {
    if (id === 'review') {
      const ready = plan.origin && plan.destination ? '' : 'disabled';
      return `<button class="e-btn" type="button" data-act="track" ${ready}>Track on deck</button>
        <button class="e-btn primary" type="button" data-act="navigator" ${ready}>Load into Navigator</button>`;
    }
    if (id === 'procedures') return '<button class="e-btn primary" type="button" data-act="step" data-step="fuel">Next, fuel</button>';
    if (id === 'fuel') return '<button class="e-btn primary" type="button" data-act="step" data-step="review">Next, review</button>';
    return `<button class="e-btn primary" type="button" data-act="continue-procedures" ${RP.validatePlan(plan).canContinueToProcedures ? '' : 'disabled'}>Next, procedures</button>`;
  }

  /** The panel body and footer, painted on their own for async updates. */
  function paintStep() {
    if (!el.scroll || !el.actions) return;
    const scrollTop = el.scroll.scrollTop;
    el.scroll.innerHTML = bodyFor(step);
    el.scroll.scrollTop = scrollTop;
    el.actions.innerHTML = actionsFor(step);
    bindStepInputs();
    // Weather and procedures are read when their step is first opened, not on
    // every render: the bridge should not be polled for a page nobody is on.
    if (step === 'fuel' && plan.origin && plan.destination && weather.status === 'idle') loadWeather();
    if (step === 'procedures') {
      if (plan.origin && procedures.sid.status === 'idle') loadProcedures('sid');
      if (plan.destination && procedures.star.status === 'idle') loadProcedures('star');
      if (plan.destination && procedures.approach.status === 'idle') loadProcedures('approach');
    }
  }

  /** Selection is a local DOM update: the map highlight plus this panel. */
  function paintDetail() {
    if (step !== 'route') return;
    const host = root.querySelector('#fp-detail-host');
    if (host) host.innerHTML = selectionDetail();
    const list = root.querySelector('#fp-route-list');
    if (list) {
      const wrapper = document.createElement('div');
      wrapper.innerHTML = routeList();
      list.replaceWith(wrapper.firstElementChild);
    }
  }

  function render() {
    if (step === 'departure' || step === 'arrival') step = 'route';
    paintSteps();
    paintHud();
    paintMap();
    paintBanner();
    if (el.panel) el.panel.hidden = !panelOpen;
    root.querySelector('[data-act="panel"]')?.setAttribute('aria-pressed', panelOpen ? 'true' : 'false');
    paintStep();
    paintBanner();
  }

  /* ── input wiring ────────────────────────────────────────────────────── */

  function bindStepInputs() {
    for (const kind of Object.keys(searches)) {
      const input = root.querySelector(`#fp-search-${kind}`);
      if (!input) continue;
      // Typing never re-renders the panel: only the result list changes, so the
      // caret and the query stay exactly where the pilot left them.
      input.addEventListener('input', () => {
        clearTimeout(searchTimers[kind]);
        searchTimers[kind] = setTimeout(() => runSearch(kind), 220);
      });
      input.addEventListener('keydown', event => {
        if (event.key !== 'Enter') return;
        event.preventDefault();
        if (searches[kind].rows.length) pickResult(kind, 0);
      });
    }

    const runwaySelect = root.querySelector('#fp-rwy-sid');
    runwaySelect?.addEventListener('change', event => setRunway('sid', event.target.value));
    const arrivalRunway = root.querySelector('#fp-rwy-star');
    arrivalRunway?.addEventListener('change', event => setRunway('star', event.target.value));

    const cruiseKts = root.querySelector('#fp-cruise-kts');
    cruiseKts?.addEventListener('change', event => {
      plan = RP.setCruise(plan, { kts: event.target.value, altFt: plan.cruiseAlt });
      afterChange({ fit: false });
    });
    const cruiseAlt = root.querySelector('#fp-cruise-alt');
    cruiseAlt?.addEventListener('change', event => {
      plan = RP.setCruise(plan, { kts: plan.cruiseKts, altFt: event.target.value });
      afterChange({ fit: false });
    });

    // Fuel assumes its own inputs so the breakdown updates as the pilot types.
    const fuelField = (id, apply) => {
      const node = root.querySelector(id);
      if (!node) return;
      node.addEventListener('input', () => {
        apply(node.value);
        const host = root.querySelector('#fp-fuel-out');
        if (host) host.innerHTML = fuelBreakdown();
      });
    };
    fuelField('#fp-fuel-burn', value => { plan = { ...plan, fuel: { ...plan.fuel, burnPerHour: value, burnSource: 'entered' } }; });
    fuelField('#fp-fuel-tas', value => { plan = RP.setCruise(plan, { kts: value, altFt: plan.cruiseAlt }); });
    fuelField('#fp-fuel-wind', value => { plan = { ...plan, fuel: { ...plan.fuel, headwindKt: value } }; });
    fuelField('#fp-fuel-taxi', value => { plan = { ...plan, fuel: { ...plan.fuel, taxiMin: value } }; });
    fuelField('#fp-fuel-cont', value => { plan = { ...plan, fuel: { ...plan.fuel, contingencyPct: value } }; });
    fuelField('#fp-fuel-reserve', value => { plan = { ...plan, fuel: { ...plan.fuel, reserveMin: value } }; });
    fuelField('#fp-fuel-extra', value => { plan = { ...plan, fuel: { ...plan.fuel, extra: value } }; });
    fuelField('#fp-fuel-block', value => { plan = { ...plan, fuel: { ...plan.fuel, block: value } }; });
    root.querySelector('#fp-fuel-unit')?.addEventListener('change', event => {
      plan = { ...plan, fuel: { ...plan.fuel, unit: event.target.value === 'lb' ? 'lb' : 'kg' } };
      render();
    });
    root.querySelectorAll('[data-fuel]').forEach(input => {
      input.addEventListener('input', () => {
        const components = { ...plan.fuel.components, [input.dataset.fuel]: input.value };
        plan = { ...plan, fuel: { ...plan.fuel, components } };
        const host = root.querySelector('#fp-fuel-out');
        if (host) host.innerHTML = fuelBreakdown();
      });
    });
    root.querySelector('#fp-alt-max')?.addEventListener('change', event => {
      alternates = { ...alternates, maxNm: Math.max(20, Number(event.target.value) || 250) };
    });
    root.querySelector('#fp-alt-rwy')?.addEventListener('change', event => {
      alternates = { ...alternates, minRunwayFt: Math.max(0, Number(event.target.value) || 0) };
    });
    paintBanner();
  }

  /* ── delegated actions ───────────────────────────────────────────────── */

  function onRootClick(event) {
    const target = event.target.closest('[data-act]');
    if (!target) return;
    const act = target.dataset.act;
    if (act === 'pick') { pickResult(target.dataset.kind, target.dataset.index); return; }
    if (act === 'step') {
      const id = target.dataset.step;
      if (!RP.STEP_IDS.includes(id)) return;
      // A step is a place in the plan, and the plan is edited in the panel. On a
      // narrow screen the panel starts closed, so choosing a step opens it
      // rather than leaving the tap with nothing visible to act on.
      panelOpen = true;
      if (id === 'departure' || id === 'route' || id === 'arrival') {
        step = id;
        render();
        return;
      }
      const check = RP.validatePlan(plan);
      if (!check.canContinueToProcedures) {
        step = 'arrival';
        setNotice('Choose a departure, an arrival and a route before procedures, fuel or review.', 'warn');
        render();
        return;
      }
      step = id;
      render();
      return;
    }
    if (act === 'continue-procedures') {
      const check = RP.validatePlan(plan);
      if (!check.canContinueToProcedures) { setNotice('A departure, an arrival and a route are needed first.', 'warn'); return; }
      step = 'procedures';
      panelOpen = true;
      render();
      return;
    }
    if (act === 'zoom') { map?.zoomBy(target.dataset.dir === 'in' ? 1 : -1); return; }
    if (act === 'fit') { map?.fitRoute(); return; }
    if (act === 'enroute') {
      enrouteLevel = enrouteLevel === 'off' ? 'low' : enrouteLevel === 'low' ? 'high' : 'off';
      ctx.setPrefs({ enroute: enrouteLevel });
      enrouteKey = '';
      target.textContent = enrouteLevel === 'high' ? 'HI' : enrouteLevel === 'low' ? 'LO' : 'IFR';
      target.setAttribute('aria-pressed', String(enrouteLevel !== 'off'));
      refreshEnroute();
      return;
    }
    if (act === 'chart') {
      setChart(chartTheme === 'night' ? 'day' : 'night');
      return;
    }
    if (act === 'panel') { panelOpen = !panelOpen; render(); return; }
    if (act === 'dismiss') { setNotice(''); return; }
    if (act === 'undo') { undo(); return; }
    if (act === 'radius') return;
    if (act === 'ring') {
      if (map) { map.showRange = !map.showRange; map.draw(); paintReadout(); }
      return;
    }
    if (act === 'globe') { toggleGlobe(); return; }
    if (act === 'globe-style') { setGlobeStyle(target.dataset.style); return; }
    if (act === 'globe-reset') {
      if (!map) return;
      map.globeReset();
      paintReadout();
      refreshNear({ force: true });
      return;
    }
    if (act === 'terrain-read') {
      if (!map) return;
      if (!map.readTerrain()) { setNotice('The globe is not open, so there is no centre to read terrain around.', 'warn'); return; }
      setNotice('Reading terrain tiles around the centre. Elevations are a display product from the AWS/Mapzen terrain tiles, not for navigation.', '');
      paintReadout();
      return;
    }
    if (act === 'clear-route') {
      if (!window.confirm('Remove every intermediate point and the arrival, keeping only the departure?')) return;
      pushUndo();
      plan = RP.clearArrival(plan);
      selection = null;
      afterChange({ fit: false });
      return;
    }
    if (act === 'select-wp') { select({ type: 'wp', index: Number(target.dataset.index) }); return; }
    if (act === 'move-up' || act === 'move-down') {
      const index = Number(target.dataset.index);
      pushUndo();
      plan = RP.movePoint(plan, index, index + (act === 'move-up' ? -1 : 1));
      selection = { type: 'wp', index: index + (act === 'move-up' ? -1 : 1) };
      afterChange({ fit: false });
      return;
    }
    if (act === 'remove-wp') {
      const index = Number(target.dataset.index);
      pushUndo();
      plan = RP.removePoint(plan, index);
      selection = null;
      afterChange({ fit: false });
      return;
    }
    if (act === 'load-procedures') { loadProcedures(target.dataset.kind); return; }
    if (act === 'pick-procedure') { chooseProcedure(target.dataset.kind, target.dataset.ident); return; }
    if (act === 'clear-procedure') {
      pushUndo();
      plan = RP.clearProcedure(plan, target.dataset.kind);
      choice[target.dataset.kind] = { ...choice[target.dataset.kind], ident: '', runwayTransition: '', enrouteTransition: '' };
      afterChange({ fit: false });
      return;
    }
    if (act === 'toggle-all') {
      const kind = target.dataset.kind;
      choice[kind] = { ...choice[kind], showAll: !choice[kind].showAll };
      render();
      return;
    }
    if (act === 'fuel-mode') {
      plan = { ...plan, fuel: { ...plan.fuel, mode: target.dataset.mode === 'manual' ? 'manual' : 'auto' } };
      render();
      return;
    }
    if (act === 'burn-source') {
      plan = { ...plan, fuel: { ...plan.fuel, burnSource: target.dataset.source === 'entered' ? 'entered' : 'plan' } };
      render();
      return;
    }
    if (act === 'weather-refresh') { loadWeather({ force: true }); return; }
    if (act === 'suggest-alternates') { suggestAlternates(); return; }
    if (act === 'use-alternate') {
      const row = alternates.rows[Number(target.dataset.index)];
      if (row) useAlternate(row);
      return;
    }
    if (act === 'clear-alternate') {
      pushUndo();
      plan = RP.setAlternate(plan, null);
      afterChange({ fit: false });
      return;
    }
    if (act === 'save-plan') { saveCurrentPlan(); return; }
    if (act === 'new-plan') { newPlan(); return; }
    if (act === 'reset-plan') { newPlan({ clearShared: true }); refreshNear({ force: true }); return; }
    if (act === 'open-plan') { openSavedPlan(target.dataset.id); return; }
    if (act === 'delete-plan') { deleteSavedPlan(target.dataset.id); return; }
    if (act === 'navigator') { loadIntoNavigator(); return; }
    if (act === 'track') { trackOnFlightDeck(); return; }
  }

  root.addEventListener('click', onRootClick);
  el.bar?.addEventListener('submit', event => event.preventDefault());
  el.barDep?.addEventListener('change', () => setBarAirport('dep', el.barDep.value));
  el.barArr?.addEventListener('change', () => setBarAirport('arr', el.barArr.value));
  el.barRoute?.addEventListener('change', () => applyRouteText(el.barRoute.value));

  function onRootKeydown(event) {
    if (event.key !== 'Enter' && event.key !== ' ') return;
    const row = event.target.closest('[data-act="select-wp"]');
    if (!row) return;
    event.preventDefault();
    select({ type: 'wp', index: Number(row.dataset.index) });
  }
  root.addEventListener('keydown', onRootKeydown);

  function onTransitionChange(event) {
    const radius = event.target.closest('[data-act="radius"]');
    if (radius) {
      const wanted = Number(radius.value);
      navNear.auto = radius.value === 'auto';
      if (!navNear.auto) navNear.radiusNm = Number.isFinite(wanted) && wanted > 0
        ? Math.max(5, Math.min(MAX_RADIUS_NM, wanted))
        : DEFAULT_RADIUS_NM;
      map?.setRange(navNear.radiusNm);
      refreshNear({ force: true });
      return;
    }
    const node = event.target.closest('[data-act="transition"]');
    if (!node) return;
    setProcedureTransition(node.dataset.kind, node.dataset.field, node.value);
  }
  root.addEventListener('change', onTransitionChange);

  const onResize = () => {
    if (!map) return;
    map.options.paddingRight = 60;
    map.draw();
  };
  window.addEventListener('resize', onResize);
  // The chart gets its real size after the first query; "Fit view" must ask again.
  const sizeWatch = typeof ResizeObserver === 'function' ? new ResizeObserver(() => { scheduleNear(); paintReadout(); }) : null;
  sizeWatch?.observe(canvas);

  const onAirline = () => { if (map) { map.options.accent = accentNow(); map.draw(); } };
  window.addEventListener('stratos:efb-airline', onAirline);

  document.body.classList.add('view-map');

  /* ── first paint ─────────────────────────────────────────────────────── */

  /**
   * The first visit with no draft or adopted route follows the same uplink as
   * the Flight Deck: the latest SimBrief plan, its real CIFP procedures, and
   * one stored route both pages read. A draft is never overwritten.
   */
  async function importLatestSimbrief() {
    if (seeded || plan.points.length > 1) return;
    const loaded = currentPlan();
    if (!loaded.simbriefId) return;
    const refreshed = await refreshPlan().catch(() => null);
    if (destroyed || !refreshed || !refreshed.ofp) return;
    const built = await buildFromSimbrief(refreshed.ofp, fetch).catch(() => null);
    if (destroyed || !built || !built.ok) return;
    plan = built.plan;
    step = 'procedures';
    adoptedRoute = true;
    try {
      const stored = storageFromPlan(built.plan, refreshed.ofp, refreshed.simbriefId, built.warnings, built.applied);
      stored.active.dirty = false;
      localStorage.setItem('stratos.activeRoute', JSON.stringify(stored.active));
      localStorage.setItem('dl.route', JSON.stringify(stored.map));
    } catch (_) { /* saving the shared copy is optional */ }
    afterChange({ fit: true });
    const names = [built.applied.sid ? `SID ${built.applied.sid.id}` : '', built.applied.star ? `STAR ${built.applied.star.id}` : '']
      .filter(Boolean).join(', ');
    setNotice(`SimBrief plan imported${names ? ` with ${names}` : ''}.${built.warnings.length ? ` ${built.warnings[0].text}` : ''}`, built.warnings.length ? 'warn' : 'good');
  }

  onResize();
  render();
  if (plan.points.length > 1) map?.fitRoute();
  // The chart reads its own navigation points. The aircraft altitude in the
  // readout follows the simulator, and the live subscription is what makes it
  // appear without touching the map.
  ensureLive();
  onLive(() => { if (!destroyed) paintReadout(); });
  refreshNear({ force: true });
  refreshEnroute();
  importLatestSimbrief().catch(() => {});
  refreshLegacyProcedureGeometry().catch(() => {});
  if (step === 'procedures' || (plan.sid || plan.star || plan.approach)) {
    if (plan.origin) loadProcedures('sid');
    if (plan.destination) loadProcedures('star');
    if (plan.destination) loadProcedures('approach');
  }

  return {
    destroy() {
      destroyed = true;
      document.body.classList.remove('view-map');
      for (const timer of Object.values(searchTimers)) clearTimeout(timer);
      clearTimeout(nearTimer);
      root.removeEventListener('click', onRootClick);
      root.removeEventListener('keydown', onRootKeydown);
      root.removeEventListener('change', onTransitionChange);
      window.removeEventListener('resize', onResize);
      sizeWatch?.disconnect();
      window.removeEventListener('stratos:efb-airline', onAirline);
      window.removeEventListener('stratos:efb-theme', onTheme);
      if (map) { try { map.destroy(); } catch (_) { /* already gone */ } map = null; }
    },
  };
}
