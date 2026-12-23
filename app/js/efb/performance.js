/* EFB · Performance.
 *
 *   Airframe  the bundled profile, detected from X-Plane or chosen by hand.
 *   Inputs    airport, runway, weight and weather, prefilled from the plan,
 *             X-Plane and the METAR; every value editable.
 *   Estimate  recomputed as you type (lib/perfmodel.js): V1/VR/V2, FLEX and
 *             flaps for takeoff; VAPP, autobrake and stopping point for
 *             landing, drawn on a runway to scale with the wind over it.
 *
 * Weight limits come from the profile source; every speed and distance is a
 * Stratos estimate for simulator use, and the page says so.
 */

import {
  airportByCode, airportRunways, currentPlan, esc, fmtAge, fmtFt, fmtNum,
  liveStatus, loadPrefs, loadRouteMeta, loadWbUplink, onLive, saveTakeoff, weatherFor,
} from './common.js';
import { tabs, windReadouts, windRose } from './ui.js';
import { loadDatabase, profileById, profileLabel } from '../lib/performance-db.js';
import { matchAircraft } from '../lib/aircraft-match.js';
import { convertWeight, evaluatePhase } from '../lib/aircraftperformance.js';
import { parseMetar } from '../lib/routeweather.js';
import { autobrakes, estimateLanding, estimateTakeoff, family, landingFlaps, takeoffFlaps } from '../lib/perfmodel.js';

// 09L -> 27R: the far end of the same strip.
function opposite(id) {
  const m = /^(\d{1,2})([LRC]?)$/.exec(String(id || ''));
  if (!m) return '';
  const n = ((Number(m[1]) + 17) % 36) + 1;
  return String(n).padStart(2, '0') + ({ L: 'R', R: 'L', C: 'C' }[m[2]] || '');
}

function numberOrNull(value) {
  if (value === null || value === undefined || String(value).trim() === '') return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function timestampOf(value) {
  const number = Number(value);
  if (Number.isFinite(number) && number > 0) return number < 1e12 ? number * 1000 : number;
  const parsed = Date.parse(String(value || ''));
  return Number.isFinite(parsed) ? parsed : 0;
}

function headingValue(row) {
  return row && numberOrNull(row.heading) != null ? String(row.heading) : '';
}

/* Match the planned runway to a real end. A suffix (16L) is used when the
 * source publishes it. A numeric snapshot cannot identify a parallel strip,
 * so a number shared by several runways is never guessed: the page asks. */
export function matchRunwayEnd(rows, planned) {
  const wanted = String(planned || '').trim().toUpperCase();
  if (!wanted) return { row: null, message: '' };
  const exact = rows.filter(row => String(row.id).trim().toUpperCase() === wanted);
  if (exact.length === 1) return { row: exact[0], message: '' };
  if (exact.length > 1) {
    return { row: null, message: `The plan names runway ${wanted}, but the airport record lists ${exact.length} runways with that identifier. Choose the one in use.` };
  }
  const number = wanted.replace(/[A-Z]$/, '');
  const sameNumber = rows.filter(row => String(row.id).trim().toUpperCase() === number);
  if (sameNumber.length === 1 && wanted === number) return { row: sameNumber[0], message: '' };
  if (sameNumber.length === 1) {
    return { row: null, message: `The plan names runway ${wanted}, but the airport record publishes only ${number}, without a parallel suffix. Choose the runway in use.` };
  }
  return {
    row: null,
    message: sameNumber.length > 1
      ? `The plan names runway ${wanted}, but the airport record lists ${sameNumber.length} parallel runways numbered ${number} and does not publish the suffix. Choose the one in use.`
      : `The plan names runway ${wanted}, which is not in the airport record. Choose one.`,
  };
}

/* A physical runway has two ends. The airport helper returns one row per pair
 * (08/26), so both ends are offered here with their own headings; otherwise a
 * plan that names 26 would be flown at 080°.
 *
 * Runway data from the simulator names the parallel strip (16L/34R); the
 * bundled snapshot sometimes carries only the numbers (16/34). Those are kept
 * as separate choices, marked ambiguous, because three physical runways cannot
 * honestly be collapsed into one "16". */
export function runwayEnds(rows) {
  const ends = [];
  const seen = new Set();
  for (const row of rows) {
    const heading = numberOrNull(row.heading);
    if (heading == null) continue;
    const [first, second] = String(row.id || '').split('/');
    for (const [id, endHeading] of [[first, heading], [second, (heading + 180) % 360]]) {
      if (!id) continue;
      const key = `${id}|${endHeading}|${row.lengthFt || ''}`;
      if (seen.has(key)) continue;
      seen.add(key);
      ends.push({ key: String(ends.length + 1), id, heading: endHeading, lengthFt: row.lengthFt || null });
    }
  }
  const counts = {};
  for (const end of ends) counts[end.id] = (counts[end.id] || 0) + 1;
  return ends.map(end => ({ ...end, ambiguous: counts[end.id] > 1 }));
}

export async function mount(root, ctx) {
  let destroyed = false;
  const prefs = loadPrefs();
  const unit = prefs.units === 'lb' ? 'lb' : 'kg';
  const plan = currentPlan();
  const ofp = plan && plan.ofp;
  const builtPlan = loadRouteMeta().plan;

  const state = {
    database: null,
    dbError: '',
    phase: 'takeoff',
    profileId: '',
    manualProfile: false,
    airport: '',
    airportName: '',
    airportMissing: false,
    elevationFt: '',
    qnhHpa: '',
    oatC: '',
    windFromDeg: '',
    windKt: '',
    gustKt: '',
    weight: '',
    runway: '',
    runwayLengthFt: '',
    prefill: {},
    manual: {},
    runwayRows: [],
    runwayMissing: '',
    weatherAt: 0,
    metarRaw: '',
    windVariable: false,
    detected: null,
    live: null,
    liveSignature: '',
    calculation: null,
    estimate: null,
    opts: { toFlaps: 'auto', thrust: 'auto', surface: 'dry', ldgFlaps: '', autobrake: '' },
    contextSeq: 0,
  };

  /* A SimBrief plan is used when one is stored. Without it, the route built in
   * the Flight Planner names its own airports and runways, so the page works
   * from that flight rather than asking for the airport a second time. */
  function phaseLeg() {
    if (ofp) return state.phase === 'landing' ? ofp.destination : ofp.origin;
    if (!builtPlan) return null;
    return state.phase === 'landing' ? builtPlan.destination : builtPlan.origin;
  }

  function phaseAirport() {
    const leg = phaseLeg();
    const code = leg && (leg.icao || leg.id);
    return String(code || '').trim().toUpperCase();
  }

  function phaseRunway() {
    const leg = phaseLeg();
    if (leg && leg.rwy) return String(leg.rwy).trim().toUpperCase();
    if (ofp) return '';
    const rwy = builtPlan && (state.phase === 'landing' ? builtPlan.arrivalRwy : builtPlan.departureRwy);
    return String(rwy || '').trim().toUpperCase();
  }

  function planWeightKg() {
    if (!ofp || !ofp.weights) return null;
    const value = state.phase === 'landing' ? ofp.weights.lw : ofp.weights.tow;
    return numberOrNull(value) != null ? convertWeight(value, ofp.units || 'kg', 'kg') : null;
  }

  function displayWeight(kg) {
    return kg == null ? '' : String(Math.round(convertWeight(kg, 'kg', unit)));
  }

  function setPrefill(key, value, source) {
    state[key] = value;
    state.prefill[key] = source;
  }

  function clearPhaseFields() {
    for (const key of ['airportName', 'elevationFt', 'qnhHpa', 'oatC', 'windFromDeg', 'windKt', 'gustKt', 'runway', 'runwayLengthFt']) {
      state[key] = '';
    }
    state.airport = '';
    state.airportMissing = false;
    state.weight = '';
    state.prefill = {};
    state.manual = {};
    state.runwayRows = [];
    state.runwayMissing = '';
    state.weatherAt = 0;
    state.metarRaw = '';
    state.windVariable = false;
    state.calculation = null;
  }

  // A load sheet uplinked from the Loadsheet outranks the plan's weights.
  function wbWeightKg() {
    const wb = loadWbUplink();
    const value = wb && (state.phase === 'landing' ? wb.lwKg : wb.towKg);
    return numberOrNull(value);
  }

  function loadPlanPhase() {
    clearPhaseFields();
    state.airport = phaseAirport();
    const wb = wbWeightKg();
    const kg = planWeightKg();
    if (wb != null) setPrefill('weight', displayWeight(wb), 'Loadsheet');
    else if (kg != null) setPrefill('weight', displayWeight(kg), 'flight plan');
  }

  function simPerformance() {
    return state.live && state.live.performance ? state.live.performance : null;
  }

  function applySimulatorFields() {
    const sim = simPerformance();
    if (!sim) return;
    // The simulator speaks for the takeoff only while the aircraft is on the ground: its weight
    // is the takeoff weight then, and its QNH is that airport's, never the destination's.
    const departing = state.phase === 'takeoff' && Boolean(liveStatus().snapshot?.telemetry?.onGround);
    const simWeight = numberOrNull(sim.weightKg);
    if (simWeight != null && !state.manual.weight && wbWeightKg() == null && (departing || planWeightKg() == null)) {
      setPrefill('weight', displayWeight(simWeight), 'X-Plane');
    }
    const qnh = numberOrNull(sim.qnhHpa);
    if (qnh != null && departing && !state.manual.qnhHpa) setPrefill('qnhHpa', String(Math.round(qnh)), 'X-Plane');
  }

  function airportRunwayRows() {
    return state.runwayRows;
  }

  function adoptRunway(row) {
    if (!state.manual.runway) state.runway = row.key;
    if (!state.manual.runwayLengthFt && row.lengthFt) setPrefill('runwayLengthFt', String(row.lengthFt), 'airport');
  }

  function matchPlannedRunway() {
    // A runway belongs to the airport the plan names. After the pilot types a
    // different airport, its runway is not a fact about this one.
    const planned = state.airport === phaseAirport() ? phaseRunway() : '';
    const match = matchRunwayEnd(airportRunwayRows(), planned);
    state.runwayMissing = match.message;
    if (match.row) adoptRunway(match.row);
  }

  async function hydratePhase() {
    const token = ++state.contextSeq;
    const code = String(state.airport || '').trim().toUpperCase();
    state.airport = code;
    state.airportName = '';
    state.airportMissing = false;
    state.runwayRows = [];
    if (!code) {
      state.runwayMissing = '';
      if (!destroyed && token === state.contextSeq) render();
      return;
    }

    const airport = await airportByCode(code).catch(() => null);
    if (destroyed || token !== state.contextSeq) return;
    if (airport) {
      state.airportName = String(airport.name || '');
      state.runwayRows = runwayEnds(airportRunways(airport));
      const elevation = numberOrNull(airport.elev);
      if (elevation != null && !state.manual.elevationFt) setPrefill('elevationFt', String(Math.round(elevation)), 'airport');
      matchPlannedRunway();
    } else {
      state.runwayRows = [];
      state.airportMissing = true;
    }
    // The airport record is local; weather is not. Draw the elevation, runway
    // and length as soon as they are known instead of holding them behind a
    // network request.
    if (!destroyed && token === state.contextSeq) render();

    const weather = await weatherFor(code).catch(() => null);
    if (destroyed || token !== state.contextSeq) return;
    const metar = weather && weather.metar ? parseMetar(weather.metar) : null;
    if (metar) {
      state.metarRaw = weather.metar;
      state.weatherAt = timestampOf((weather.decoded && weather.decoded.obs_time) || weather.obs_time || weather.fetchedAt);
      if (metar.temperatureC != null && !state.manual.oatC) setPrefill('oatC', String(metar.temperatureC), 'METAR');
      if (metar.altimeter != null && !state.manual.qnhHpa && state.prefill.qnhHpa !== 'X-Plane') {
        const qnh = metar.altimeterUnit === 'inHg' ? metar.altimeter * 33.8639 : metar.altimeter;
        setPrefill('qnhHpa', String(Math.round(qnh)), 'METAR');
      }
      if (metar.wind) {
        state.windVariable = metar.wind.direction == null;
        if (metar.wind.direction != null && !state.manual.windFromDeg) setPrefill('windFromDeg', String(metar.wind.direction), 'METAR');
        if (metar.wind.speedKt != null && !state.manual.windKt) setPrefill('windKt', String(metar.wind.speedKt), 'METAR');
        if (metar.wind.gustKt != null && !state.manual.gustKt) setPrefill('gustKt', String(metar.wind.gustKt), 'METAR');
      }
    }
    applySimulatorFields();
    if (!destroyed && token === state.contextSeq) render();
  }

  function profile() {
    return profileById(state.database, state.profileId);
  }

  function detect() {
    const health = liveStatus().health;
    const identity = (health && health.xplaneIdentity) || {};
    const stored = (health && health.identity) || {};
    const snapshot = liveStatus().snapshot || {};
    const telemetry = snapshot.telemetry || snapshot.parsed || {};
    const description = String(stored.aircraft || telemetry.aircraft || '').trim();
    const type = String(identity.type || telemetry.aircraftType || '').trim();
    const match = matchAircraft(state.database, { icaoType: type, description });
    state.detected = { ...match, type, description };
    if (!state.manualProfile) {
      if (match.profile) {
        if (state.profileId !== match.profile.id) {
          state.profileId = match.profile.id;
          state.calculation = null;
        }
      } else if (type) {
        // X-Plane now reports a type the database does not cover. Keeping the
        // previous airframe's profile would silently calculate for the wrong
        // aircraft; clear it and let the page say the type is unsupported.
        state.profileId = '';
        state.calculation = null;
      } else if (!state.profileId) {
        // Nothing from the simulator yet: the plan names the aircraft, or Settings does.
        const planned = matchAircraft(state.database, { icaoType: ofp?.aircraft?.icao || prefs.aircraft || '' }).profile;
        if (planned) state.profileId = planned.id;
      }
    }
  }

  function applyLive(status) {
    if (destroyed || !state.database) return;
    const health = status && status.health;
    const identity = (health && health.xplaneIdentity) || {};
    const performance = (health && health.xplanePerformance) || null;
    const stored = (health && health.identity) || {};
    // Only a new airframe re-runs detection and draws the page again: doing that for
    // every refresh would move the fields under the pilot.
    const signature = JSON.stringify({
      type: identity.type || '',
      description: stored.aircraft || '',
      available: Boolean(identity.available),
    });
    state.live = { performance };
    if (signature !== state.liveSignature) {
      state.liveSignature = signature;
      detect();
      applySimulatorFields();
      render();
    } else refreshFromSimulator();
  }

  /* Fuelling and boarding go on while the page is open, so its weight and QNH follow
     the simulator in place, in steps big enough to matter. */
  function refreshFromSimulator() {
    const { weight, qnhHpa } = state;
    const from = { ...state.prefill };
    applySimulatorFields();
    if (Math.abs(state.weight - weight) < 100 && state.qnhHpa === qnhHpa) { state.weight = weight; return; }
    if (state.prefill.weight !== from.weight || state.prefill.qnhHpa !== from.qnhHpa) { compute(); render(); return; }
    for (const key of ['weight', 'qnhHpa']) {
      const input = root.querySelector(`[data-key="${key}"]`);
      if (input) input.value = state[key];
    }
    updateOutput();
  }

  /* ── Inputs ─────────────────────────────────────────────────────── */

  const choices = (name, label, items, value) => `<div class="e-field pf-wide"><span class="e-label">${esc(label)}</span>
      <div class="e-seg wide" role="group" aria-label="${esc(label)}">${items.map(([id, text]) => `<button type="button" data-opt="${name}" data-val="${esc(id)}" aria-pressed="${id === value}">${esc(text)}</button>`).join('')}</div></div>`;

  function field(key, label, unitText, required = false) {
    const source = state.prefill[key] ? `<em class="pf-src">${esc(state.prefill[key])}</em>` : '';
    return `<div class="e-field"><label for="perf-${key}">${esc(label)}${source}</label><div class="e-unit"><input id="perf-${key}" data-key="${key}" inputmode="decimal" autocomplete="off" value="${esc(state[key])}" placeholder="${required ? 'Required' : ' '}" ${required ? 'data-need' : ''}><i>${unitText}</i></div></div>`;
  }

  function aircraftCard() {
    const detected = state.detected;
    const current = profile();
    const here = Boolean(detected && detected.profile && current && detected.profile.id === current.id);
    const line = here ? `Read from X-Plane: ${detected.reason}`
      : current ? (state.manualProfile ? 'Chosen by you.' : ofp?.aircraft?.icao ? 'From your flight plan.' : 'Your usual aircraft.')
        : liveStatus().status === 'offline' ? 'The Stratos bridge is offline, so no airframe can be detected. Choose one.'
          : detected && detected.type ? detected.reason : 'Choose the aircraft you are flying.';
    return `<section class="e-card"><h3>Aircraft${here ? '<span class="e-spacer"></span><span class="e-badge good">Detected</span>' : ''}</h3>
      <select class="e-select ${current ? '' : 'is-need'}" id="perf-profile" aria-label="Aircraft"><option value="">Choose an aircraft</option>${(state.database ? state.database.profiles : []).map(item => `<option value="${esc(item.id)}" ${item.id === state.profileId ? 'selected' : ''}>${esc(profileLabel(item))} (${esc(item.icao)})</option>`).join('')}</select>
      <p class="e-hint gap">${esc(line)}</p>
      ${state.manualProfile && detected && detected.profile && detected.profile.id !== state.profileId ? `<button class="e-btn small gap" type="button" data-use-detected>Use ${esc(profileLabel(detected.profile))} from X-Plane</button>` : ''}</section>`;
  }

  function runwayCard() {
    const takeoff = state.phase === 'takeoff';
    const note = state.airportMissing ? 'This airport is not in the directory. Type its elevation and runway length.' : state.runwayMissing;
    return `<section class="e-card"><h3>Runway<em>${esc(state.airportName)}</em></h3><div class="pf-in">
        <div class="e-field"><label for="perf-airport">Airport</label><input class="e-input" id="perf-airport" value="${esc(state.airport)}" placeholder="ICAO" data-need autocomplete="off" spellcheck="false" maxlength="4"></div>
        <div class="e-field"><label for="perf-runway">Runway</label><select class="e-select" id="perf-runway"><option value="">Choose</option>${state.runwayRows.map(row => `<option value="${esc(row.key)}" ${row.key === state.runway ? 'selected' : ''}>${esc(row.id)}${row.ambiguous && row.lengthFt ? ` (${fmtNum(row.lengthFt)} ft)` : ''}</option>`).join('')}</select></div>
        ${field('runwayLengthFt', takeoff ? 'Takeoff run (TORA)' : 'Landing (LDA)', 'ft')}${field('elevationFt', 'Elevation', 'ft', true)}
        ${choices('surface', 'Surface', [['dry', 'Dry'], ['wet', 'Wet']], state.opts.surface)}</div>
      ${note ? `<div class="e-notice warn gap"><div>${esc(note)}</div></div>` : ''}</section>`;
  }

  function conditionsCard() {
    return `<section class="e-card"><h3>Weather<em>${state.weatherAt ? `METAR from ${esc(fmtAge(state.weatherAt))}` : ''}</em></h3><div class="pf-in three">
        ${field('windFromDeg', 'Wind from', '°')}${field('windKt', 'Speed', 'kt')}${field('gustKt', 'Gust', 'kt')}</div><div class="pf-in gap">${field('oatC', 'Temperature', '°C', true)}${field('qnhHpa', 'QNH', 'hPa', true)}</div>
      ${state.metarRaw ? `<code class="e-code gap e-small">${esc(state.metarRaw)}</code>` : ''}</section>`;
  }

  function settingsCard() {
    const current = profile();
    const takeoff = state.phase === 'takeoff';
    const airbus = current && family(current) === 'airbus';
    const opt = state.opts;
    const options = !current ? '' : takeoff
      ? choices('toFlaps', airbus ? 'Configuration' : 'Flaps', [['auto', 'Best'], ...takeoffFlaps(current).map(f => [f.id, f.id])], opt.toFlaps)
        + choices('thrust', 'Thrust', [['auto', airbus ? 'Flex' : 'Assumed temperature'], ['toga', airbus ? 'TOGA' : 'Full']], opt.thrust)
      : choices('ldgFlaps', airbus ? 'Configuration' : 'Flaps', landingFlaps(current).map(f => [f.id, f.id]), opt.ldgFlaps || landingFlaps(current)[0].id)
        + choices('autobrake', 'Autobrake', autobrakes(current).map(([id]) => [id, id]), opt.autobrake || defaultBrake(current));
    return `<section class="e-card"><h3>${takeoff ? 'Takeoff' : 'Landing'} settings</h3><div class="pf-in"><div class="pf-wide">${field('weight', takeoff ? 'Takeoff weight' : 'Landing weight', unit, true)}</div>${options}</div></section>`;
  }

  /* ── Graphics ───────────────────────────────────────────────────── */

  /* The runway to scale: pavement and markings, the run along it in the path
     colour, the stop in red, and what is left over in green. */
  function runwaySvg(est, takeoff) {
    const end = state.runwayRows.find(row => row.key === state.runway);
    const lengthFt = numberOrNull(state.runwayLengthFt) || 0;
    const needFt = takeoff ? est.requiredFt : est.factoredFt;
    const total = Math.max(lengthFt, needFt, takeoff ? est.todrFt : est.stopFt) * 1.05 || 1;
    const x0 = 30, X = ft => x0 + (ft / total) * 920;
    const xEnd = X(lengthFt || needFt), y = 128, h = 58, cy = y + h / 2;
    const at = n => Number(n).toFixed(1);
    const mid = 'text-anchor="middle"';
    let marks = '';
    for (const x of [x0 + 6, xEnd - 26]) for (let i = 0; i < 8; i += 1) marks += `<path d="M${at(x)} ${at(y + 6.5 + i * 6.4)}h20"/>`;
    for (let x = x0 + 74; x < xEnd - 80; x += 32) marks += `<path d="M${at(x)} ${cy}h18" stroke-width="2"/>`;
    if (!takeoff) for (const [ft, bars] of [[1000, 3], [1500, 2], [2000, 2], [2500, 1], [3000, 1]]) {
      if (ft >= (lengthFt || needFt) / 2) break;
      for (let k = 0; k < bars; k += 1) marks += `<path d="M${at(X(ft))} ${y + 9 + k * 5}h12M${at(X(ft))} ${y + h - 9 - k * 5}h12"/>`;
    }
    const name = (x, turn, id) => (id ? `<text transform="translate(${at(x)} ${cy}) rotate(${turn})" ${mid} dy="6" class="id">${esc(id)}</text>` : '');
    const pin = (x, label, kt, dx) => `<path d="M${at(x)} 92V${y + h}" stroke="var(--txt)" stroke-width="1.4"/><rect x="${at(x + dx - 38)}" y="92" width="76" height="23" fill="var(--bg)" stroke="var(--rule-2)"/><text x="${at(x + dx)}" y="108.5" ${mid} class="v">${label} ${kt}</text>`;
    // Kept inside the drawing: a character is about 11 units wide, so half the text is 5.5 per character.
    const label = (x, yy, text, tone = '') => `<text x="${at(Math.max(text.length * 5.5, Math.min(975 - text.length * 5.5, x)))}" y="${yy}" ${mid} ${tone ? `style="fill:${tone}"` : ''}>${text}</text>`;
    const margin = est.marginFt;
    const xNeed = X(needFt);
    const spare = !lengthFt || margin == null ? '' : margin >= 0
      ? `<rect x="${at(xNeed)}" y="${y}" width="${at(Math.max(0, xEnd - xNeed))}" height="${h}" fill="var(--gn)" opacity=".28"/>${xEnd - xNeed > 90 ? `<text x="${at(xEnd)}" y="${y - 11}" text-anchor="end" style="fill:var(--gn)">${fmtNum(margin)} ft left</text>` : ''}`
      : `<rect x="${at(xEnd)}" y="${y}" width="${at(xNeed - xEnd)}" height="${h}" fill="var(--rd)" opacity=".4"/>${label((xNeed + xEnd) / 2, y - 10, `${fmtNum(-margin)} ft short`, 'var(--rd)')}`;
    let run;
    if (takeoff) {
      const v1 = X(est.v1Ft), vr = X(est.vrFt), off = X(est.liftoffFt), up = X(est.todrFt), stop = X(est.asdrFt);
      run = `<path d="M${x0} ${cy}H${at(off)}C${at(off + (up - off) * 0.55)} ${cy} ${at(up - 14)} 74 ${at(up)} 58" fill="none" stroke="var(--mg)" stroke-width="4"/><circle cx="${at(up)}" cy="58" r="5" fill="var(--mg)"/>${label(up, 42, `35 ft at ${fmtNum(est.todrFt)} ft`, 'var(--mg)')}
        ${pin(v1, 'V1', est.v1, -38)}${pin(vr, 'VR', est.vr, 38)}
        <path d="M${at(v1)} ${y + h + 18}H${at(stop)}" stroke="var(--rd)" stroke-width="3" stroke-dasharray="7 5"/><path d="M${at(stop)} ${y + h + 8}v20" stroke="var(--rd)" stroke-width="3"/>${label(stop, y + h + 46, `Stopped from V1 at ${fmtNum(est.asdrFt)} ft`, 'var(--rd)')}`;
    } else {
      const down = X(est.touchdownFt), stop = X(est.stopFt), factored = X(est.factoredFt);
      run = `<path d="M${x0 - 26} 62 ${at(down)} ${cy}" stroke="var(--mg)" stroke-width="3" stroke-dasharray="8 6"/><circle cx="${at(down)}" cy="${cy}" r="6" fill="var(--mg)"/><path d="M${at(down)} ${cy}H${at(stop)}" stroke="var(--am)" stroke-width="5"/><path d="M${at(stop)} ${y - 10}v${h + 20}" stroke="var(--am)" stroke-width="3"/>
        ${label(down, y + h + 24, `Touchdown ${fmtNum(est.touchdownFt)} ft`)}${label(stop, y - 20, `Stopped ${fmtNum(est.stopFt)} ft`, 'var(--am)')}<path d="M${at(factored)} ${y}v${h + 26}" stroke="var(--txt)" stroke-width="1.6" stroke-dasharray="4 4"/>${label(factored, y + h + 44, `With 15% margin ${fmtNum(est.factoredFt)} ft`)}`;
    }
    const step = total > 12000 ? 2000 : 1000;
    let scale = '';
    for (let ft = 0; ft <= total; ft += step) scale += `<path d="M${at(X(ft))} 252v7"/><text x="${at(X(ft))}" y="275" ${mid}>${fmtNum(ft)}</text>`;
    return `<svg class="pf-rwy" viewBox="0 0 980 284" role="img" aria-label="${takeoff ? 'The takeoff' : 'The landing'} drawn to scale on the runway">
      <rect x="${x0}" y="${y}" width="${at(xEnd - x0)}" height="${h}" fill="#2b343c"/><g stroke="#f4f7f9" stroke-width="2.6">${marks}<path d="M${x0} ${y}H${at(xEnd)}M${x0} ${y + h}H${at(xEnd)}" stroke-width="1.4"/></g>
      ${spare}${run}${name(x0 + 46, 90, end && end.id)}${name(xEnd - 46, -90, end && opposite(end.id))}
      <g stroke="var(--mut)"><path d="M${x0} 252H${at(X(total))}"/><g class="scale">${scale}</g></g></svg>`;
  }

  /* ── Results ────────────────────────────────────────────────────── */

  function speeds(est, takeoff, current) {
    const airbus = family(current) === 'airbus';
    const big = takeoff ? [['V1', est.v1], ['VR', est.vr], ['V2', est.v2]] : [['VAPP', est.vapp], [airbus ? 'VLS' : 'VREF', est.vref]];
    const flex = est.thrust === 'FLEX';
    const set = takeoff
      ? [[airbus ? 'Configuration' : 'Flaps', est.flaps], [flex ? (airbus ? 'Flex' : 'Assumed temp') : 'Thrust', flex ? `${est.flexC}°C` : airbus ? 'TOGA' : 'Full']]
      : [[airbus ? 'Configuration' : 'Flaps', est.flaps], ['Autobrake', est.autobrake]];
    return `<div class="pf-v">${big.map(([name, value]) => `<div><span>${name}</span><b>${esc(value)}</b></div>`).join('')}${set.map(([name, value]) => `<div class="set"><span>${name}</span><b>${esc(value)}</b></div>`).join('')}</div>`;
  }

  const bar = (label, value, limit, note, text = value, limitText = limit) => {
    const over = limit != null && value > limit;
    return `<div class="lim"><span>${label}</span><b class="${over ? 'is-bad' : ''}">${fmtNum(text)}</b><div class="e-bar" data-state="${limit == null ? '' : over ? 'bad' : value > limit * 0.95 ? 'warn' : 'good'}"><b style="width:${limit ? Math.min(100, value / limit * 100).toFixed(1) : 0}%"></b></div><i>${limit == null ? '' : `of ${fmtNum(limitText)}`}</i>${note ? `<small>${note}</small>` : ''}</div>`;
  };

  function missingInputs() {
    const missing = [];
    if (!profile()) missing.push('aircraft');
    if (numberOrNull(state.weight) == null || Number(state.weight) <= 0) missing.push('weight');
    if (numberOrNull(state.elevationFt) == null) missing.push('elevation');
    const qnh = numberOrNull(state.qnhHpa);
    if (qnh == null || qnh < 850 || qnh > 1085) missing.push('QNH');
    if (numberOrNull(state.oatC) == null) missing.push('temperature');
    return missing;
  }

  function outputHtml() {
    if (state.dbError) return `<div class="e-notice bad"><div>${esc(state.dbError)}</div></div>`;
    if (!state.database) return '<div class="e-loading"><i></i>Loading the aircraft profiles…</div>';
    const missing = missingInputs();
    if (missing.length) return `<div class="e-notice warn"><div><b>Still needed: ${esc(missing.join(', '))}.</b> The speeds appear once the amber boxes are filled in.</div></div>`;
    const current = profile();
    const takeoff = state.phase === 'takeoff';
    const evaluation = state.calculation;
    const est = state.estimate;
    if (!evaluation || !est) return '<div class="e-notice bad"><div>No result for these figures. Check the weight, temperature and QNH.</div></div>';
    const { conditions } = evaluation;
    const lengthFt = numberOrNull(state.runwayLengthFt);
    const runway = (state.runwayRows.find(row => row.key === state.runway) || {}).id || '';
    const mass = kg => Math.round(convertWeight(kg, 'kg', unit));
    const weightKg = evaluation.inputs.weightKg;
    const limitKg = takeoff ? current.limits.mtowKg : current.limits.mlwKg;
    const warnings = evaluation.warnings.filter(text => !/input window/.test(text));
    const verdict = !lengthFt ? ['warn', 'No runway length'] : est.fits ? ['good', `${fmtNum(est.marginFt)} ft to spare`] : ['bad', takeoff ? 'Cannot take off here' : 'Cannot land here'];
    const fix = est.fits || !lengthFt ? '' : `<div class="e-notice bad"><div><b>${fmtNum(takeoff ? est.requiredFt : est.factoredFt)} ft needed, ${fmtNum(lengthFt)} ft available.</b> ${takeoff ? 'Lower the weight, set more flap or use a longer runway.' : 'Use more autobrake, more flap or a longer runway.'}</div></div>`;
    return `<section class="e-card pf-out"><h3>${takeoff ? 'Takeoff' : 'Landing'} ${esc(state.airport)} ${esc(runway)}<em>${esc(current.name)}</em><span class="e-spacer"></span><span class="e-badge ${verdict[0]}">${verdict[1]}</span></h3>
        ${speeds(est, takeoff, current)}${runwaySvg(est, takeoff)}</section>${fix}
      <div class="pg two"><section class="e-card"><h3>Distances<em>ft</em></h3><div class="lims pf-lims">${takeoff
        ? bar('Takeoff', est.todrFt, lengthFt, 'Needed to reach 35 ft') + bar('Stop from V1', est.asdrFt, lengthFt, 'Accelerate, then stop') + bar('Engine out', est.agdFt, lengthFt, 'Accelerate, then go on to 35 ft')
        : bar('To stop', est.stopFt, lengthFt, 'From 50 ft over the threshold') + bar('With margin', est.factoredFt, lengthFt, '15% added in flight')}</div></section>
        <section class="e-card"><h3>Weight<em>${unit}</em></h3><div class="lims pf-lims">${bar(takeoff ? 'Structure' : 'Landing limit', weightKg, limitKg, '', mass(weightKg), mass(limitKg))}${takeoff ? ['runway', 'climb'].filter(key => est.limits[key] != null).map(key => bar(key === 'runway' ? 'This runway' : 'Climb', weightKg, est.limits[key], '', mass(weightKg), mass(est.limits[key]))).join('') : ''}</div>
          ${takeoff ? `<dl class="e-kv gap"><dt>Most you can take off with</dt><dd>${fmtNum(mass(est.maxTowKg))}, limited by ${est.limitedBy === 'structural' ? 'the structure' : est.limitedBy === 'climb' ? 'the climb' : 'the runway'}</dd><dt>Climb with an engine out</dt><dd class="${est.gradientPct < est.minGradientPct ? 'is-bad' : ''}">${est.gradientPct}%, at least ${est.minGradientPct}% needed</dd></dl>` : ''}</section>
        <section class="e-card"><h3>Wind on the runway</h3>${conditions.wind ? `<div class="pf-wind">${windRose(conditions.wind.runwayHeading, { direction: conditions.wind.windFrom, speedKt: conditions.wind.speedKt, gustKt: conditions.wind.gustKt })}${windReadouts(conditions.wind)}</div>` : '<p class="e-muted">Choose a runway and type the wind.</p>'}</section>
        <section class="e-card"><h3>Air</h3><dl class="e-kv"><dt>Pressure altitude</dt><dd>${conditions.pressureAltitudeFt != null ? fmtFt(conditions.pressureAltitudeFt) : '—'}</dd><dt>Density altitude</dt><dd>${conditions.densityAltitudeFt != null ? fmtFt(conditions.densityAltitudeFt) : '—'}</dd><dt>Difference from standard</dt><dd>${conditions.isaDeviationC != null ? `${conditions.isaDeviationC > 0 ? '+' : ''}${conditions.isaDeviationC}°C` : '—'}</dd></dl></section></div>
      ${warnings.length ? `<div class="e-notice warn"><div>${warnings.map(esc).join('<br>')}</div></div>` : ''}
      <details class="e-card pf-how"><summary>Stratos estimate, for flight simulation only</summary>
        <p>Takeoff speeds start from the ${esc(current.name)} reference speeds for each flap setting, scaled by weight and kept above the minimum control speeds. Thrust, engine count and climb drag belong to the type. V1 is the highest the runway allows, and the best setting is the one with the highest assumed temperature that fits, never more than 25% below full thrust.</p>
        <p>Landing starts from ${current.landing.vrefKt} kt at the maximum landing weight (${esc(current.source.name)}), the braking the surface allows, and the 15% in-flight margin. Half of a headwind counts, and one and a half times a tailwind.</p></details>`;
  }

  function render() {
    compute();
    root.innerHTML = `${tabs([['takeoff', 'Takeoff'], ['landing', 'Landing']], state.phase, 'Performance')}
      <div class="pg side pf" id="perf-layout"><div class="stack">${aircraftCard()}${settingsCard()}${runwayCard()}${conditionsCard()}</div><div class="stack" id="perf-output">${outputHtml()}</div></div>`;
    wire();
  }

  function defaultBrake(current) {
    return family(current) === 'airbus' ? 'MED' : '3';
  }

  /* Recompute on every change; the inputs are never re-drawn under the cursor. */
  function compute() {
    const current = profile();
    state.calculation = null;
    state.estimate = null;
    if (!current || missingInputs().length) return;
    const runwayHeadingDeg = numberOrNull((state.runwayRows.find(row => row.key === state.runway) || {}).heading);
    const evaluation = evaluatePhase(current, state.phase, {
      weight: state.weight, elevationFt: state.elevationFt, qnhHpa: state.qnhHpa, oatC: state.oatC,
      windFromDeg: state.windFromDeg, windKt: state.windKt, gustKt: state.gustKt,
      runwayHeadingDeg, runwayLengthFt: state.runwayLengthFt, units: { weight: unit, distance: 'ft' },
    });
    const c = evaluation.conditions;
    const wind = c.wind || {};
    const base = {
      weightKg: evaluation.inputs.weightKg, paFt: c.pressureAltitudeFt, oatC: Number(state.oatC),
      headwindKt: wind.headwindKt != null ? wind.headwindKt : 0, surface: state.opts.surface,
    };
    const lengthFt = numberOrNull(state.runwayLengthFt) || 0;
    state.estimate = state.phase === 'takeoff'
      ? estimateTakeoff(current, { ...base, toraFt: lengthFt, flaps: state.opts.toFlaps, thrust: state.opts.thrust })
      : estimateLanding(current, { ...base, ldaFt: lengthFt, flaps: state.opts.ldgFlaps, autobrake: state.opts.autobrake || defaultBrake(current), windKt: numberOrNull(state.windKt) || 0, gustKt: numberOrNull(state.gustKt) || 0 });
    state.calculation = evaluation;
    // The home screen shows these speeds beside the flight they belong to.
    const { estimate } = state;
    if (state.phase === 'takeoff' && lengthFt && estimate.fits) saveTakeoff({ icao: state.airport, v1: estimate.v1, vr: estimate.vr, v2: estimate.v2 });
  }

  function readInput(input) {
    const key = input.dataset.key;
    if (!key) return;
    state[key] = input.value;
    state.manual[key] = true;
    // The value is now the pilot's, so the source badge stops claiming METAR or X-Plane.
    delete state.prefill[key];
    input.closest('.e-field')?.querySelector('.pf-src')?.remove();
    updateOutput();
  }

  function updateOutput() {
    compute();
    const output = root.querySelector('#perf-output');
    if (output) output.innerHTML = outputHtml();
  }

  function switchPhase(phase) {
    if (phase === state.phase) return;
    state.phase = phase;
    loadPlanPhase();
    applySimulatorFields();
    compute();
    render();
    hydratePhase();
  }

  function wire() {
    root.querySelector('#perf-profile')?.addEventListener('change', event => {
      state.manualProfile = true;
      state.profileId = event.target.value;
      state.opts = { ...state.opts, toFlaps: 'auto', ldgFlaps: '', autobrake: '' };
      compute();
      render();
    });
    root.querySelector('[data-use-detected]')?.addEventListener('click', () => {
      if (!state.detected || !state.detected.profile) return;
      state.manualProfile = false;
      state.profileId = state.detected.profile.id;
      compute();
      render();
    });
    root.querySelectorAll('[data-tab]').forEach(button => button.addEventListener('click', () => switchPhase(button.dataset.tab)));
    root.querySelectorAll('[data-opt]').forEach(button => button.addEventListener('click', () => {
      state.opts[button.dataset.opt] = button.dataset.val;
      root.querySelectorAll(`[data-opt="${button.dataset.opt}"]`).forEach(b => b.setAttribute('aria-pressed', String(b === button)));
      updateOutput();
    }));
    root.querySelector('#perf-airport')?.addEventListener('change', async event => {
      state.airport = String(event.target.value || '').trim().toUpperCase();
      for (const key of ['elevationFt', 'qnhHpa', 'oatC', 'windFromDeg', 'windKt', 'gustKt', 'runway', 'runwayLengthFt']) {
        state[key] = '';
        delete state.prefill[key];
        delete state.manual[key];
      }
      state.runwayRows = [];
      state.runwayMissing = '';
      state.weatherAt = 0;
      state.metarRaw = '';
      compute();
      render();
      await hydratePhase();
    });
    root.querySelectorAll('[data-key]').forEach(input => input.addEventListener('input', () => readInput(input)));
    root.querySelector('#perf-runway')?.addEventListener('change', event => {
      state.runway = String(event.target.value || '');
      state.manual.runway = true;
      const row = state.runwayRows.find(item => item.key === state.runway);
      if (row && row.lengthFt && !state.manual.runwayLengthFt) setPrefill('runwayLengthFt', String(row.lengthFt), 'airport');
      compute();
      render();
    });
  }

  root.innerHTML = '<div class="e-loading"><i></i>Loading the aircraft profiles…</div>';

  try {
    state.database = await loadDatabase();
  } catch (error) {
    state.dbError = error.message;
    if (!destroyed) render();
    return { destroy() { destroyed = true; } };
  }
  if (destroyed) return { destroy() { destroyed = true; } };

  loadPlanPhase();
  applySimulatorFields();
  detect();
  render();

  const unsubscribe = onLive(applyLive);
  hydratePhase();

  return {
    destroy() {
      destroyed = true;
      unsubscribe?.();
    },
  };
}
