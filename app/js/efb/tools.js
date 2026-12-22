/* EFB · Tools. The pilot's calculators, one tab each: top of descent, holding
 * entry, crosswind, unit conversion, clocks, type limits and an airport card.
 * The arithmetic is exported so the tests can check it. */

import {
  airportByCode, airportFrequencies, airportRunways, esc, fmtFt, fmtNum, loadRoute, onLive, weatherFor,
} from './common.js';
import { distanceNm } from '../lib/geo.js';
import { parseMetar, windComponents } from '../lib/routeweather.js';
import { airportPicker, degrees, planAirports, readout, tabs, windRose, windText } from './ui.js';

/* ── the arithmetic ──────────────────────────────────────────────────── */

/** Miles needed to lose (cruise − target) at 3 NM per 1000 ft, plus slowing-down miles. */
export const todDistance = (cruiseFt, targetFt, decelNm = 10) => Math.max(0, (cruiseFt - targetFt) / 1000 * 3) + decelNm;
/** Vertical speed for a 3° path at this groundspeed (fpm). */
export const pathVs = gsKt => Math.round(gsKt * 5.3 / 10) * 10;
/** Ideal altitude at this distance from the target point. */
export const profileAlt = (distNm, cruiseFt, targetFt, decelNm = 10) => Math.min(cruiseFt, targetFt + Math.max(0, distNm - decelNm) * 1000 / 3);

const norm = value => ((value % 360) + 360) % 360;
const rad = value => value * Math.PI / 180;
const heading = value => String(Math.round(norm(value)) % 360 || 360).padStart(3, '0');

/** 'direct' | 'teardrop' | 'parallel' for an aircraft heading to the fix (sectors of 180°, 70° and 110°). */
export function holdingEntry(inboundCourse, aircraftHeading, right = true) {
  // The angle of the heading from the inbound course, mirrored for left turns.
  let angle = norm(aircraftHeading - inboundCourse);
  if (!right) angle = norm(-angle);
  if (angle >= 70 && angle < 180) return 'teardrop';
  if (angle >= 180 && angle < 250) return 'parallel';
  return 'direct';
}

/** Wind-corrected headings (triple drift outbound) and outbound time (s) for a target inbound leg. */
export function holdingWind(inboundCourse, windFrom, windKt, tasKt, legSec = 60) {
  const relative = rad(windFrom - inboundCourse);
  const cross = windKt * Math.sin(relative); // + from the right of the inbound course
  const head = windKt * Math.cos(relative); // + headwind on the inbound leg
  const wca = Math.asin(Math.max(-1, Math.min(1, cross / Math.max(60, tasKt)))) * 180 / Math.PI;
  return {
    inboundHdg: norm(inboundCourse + wca),
    // Wind from the right inbound is from the left outbound, so the correction flips.
    outboundHdg: norm(inboundCourse + 180 - 3 * wca),
    outSec: Math.max(20, Math.round(legSec * (tasKt - head) / (tasKt + head))),
    wca,
  };
}

/** Both ends of each runway with their wind components, best headwind first. */
export function runwayWinds(runways, windFrom, speed, gust) {
  const rows = [];
  for (const runway of runways) {
    for (const end of String(runway.id || '').split('/')) {
      const number = parseInt(end, 10);
      const parts = Number.isFinite(number) ? windComponents(number * 10, windFrom, speed, gust) : null;
      if (parts) rows.push({ id: end, lengthFt: runway.lengthFt, ...parts });
    }
  }
  return rows.sort((a, b) => b.headwindKt - a.headwindKt || Math.abs(a.crosswindKt) - Math.abs(b.crosswindKt));
}

export function convert(pair, value, forward = true) {
  if (!Number.isFinite(value)) return NaN;
  if (pair.to) return forward ? pair.to(value) : pair.from(value);
  return forward ? value * pair.f : value / pair.f;
}

export function clock(ms) {
  const t = Math.max(0, Math.floor(ms / 100));
  const h = Math.floor(t / 36000), m = Math.floor(t / 600) % 60, s = Math.floor(t / 10) % 60, d = t % 10;
  return `${h ? `${h}:` : ''}${String(m).padStart(h ? 2 : 1, '0')}:${String(s).padStart(2, '0')}.${d}`;
}

/* ── shared pieces ───────────────────────────────────────────────────── */

const field = (label, key, value, unit, attrs = '') => `<div class="e-field"><label for="tl-${key}">${label}</label><div class="e-unit"><input id="tl-${key}" data-k="${key}" type="number" inputmode="decimal" value="${value}" placeholder="Required" data-need ${attrs}><i>${unit}</i></div></div>`;
const choice = (label, key, options, current) => `<div class="e-field"><label for="tl-${key}">${label}</label><select class="e-select" id="tl-${key}" data-k="${key}">${options.map(([value, text]) => `<option value="${value}" ${String(value) === String(current) ? 'selected' : ''}>${text}</option>`).join('')}</select></div>`;
const layout = (title, inputs, foot = '') => `<div class="pg side"><section class="e-card"><h3>${title}</h3><div class="e-grid two tl-in">${inputs}</div>${foot}</section><div class="stack" data-out></div></div>`;
const liveTelemetry = ({ status, snapshot }) => (status === 'live' && snapshot ? snapshot.telemetry : null);

/** Reads every `data-k` field into `state` as it changes, then redraws. */
function bind(host, state, draw) {
  host.addEventListener('input', event => {
    const { k } = event.target.dataset;
    if (!k) return;
    state[k] = event.target.type === 'checkbox' ? event.target.checked : event.target.value === '' ? NaN : Number(event.target.value);
    draw();
  });
}
/** Fills a field from the simulator, unless the pilot is typing in it. */
function follow(host, state, key, value) {
  const input = host.querySelector(`[data-k="${key}"]`);
  if (!Number.isFinite(value) || !input || input === document.activeElement) return;
  state[key] = Math.round(value);
  input.value = state[key];
}
const enterAll = '<div class="e-notice warn"><div><b>Fill in every field</b> to see the result.</div></div>';

/* ── descent ─────────────────────────────────────────────────────────── */

function descent(host, ctx) {
  const state = { cruise: Number(ctx.plan()?.ofp?.flight?.cruiseFt) || 35000, target: 3000, gs: 280, decel: true };
  host.innerHTML = layout('Descent', `${field('Cruise altitude', 'cruise', state.cruise, 'ft', 'step="500"')}${field('Down to', 'target', state.target, 'ft', 'step="500"')}${field('Groundspeed', 'gs', state.gs, 'kt', 'step="10"')}`,
    '<label class="tl-check gap"><input type="checkbox" data-k="decel" checked>Add 10 nm to slow down</label><p class="e-hint gap">3 nm for every 1,000 ft. Groundspeed follows the simulator when it is connected.</p>');
  const out = host.querySelector('[data-out]');
  let live = null;

  function draw() {
    if (![state.cruise, state.target, state.gs].every(Number.isFinite) || state.gs < 60) { out.innerHTML = enterAll; return; }
    const decelNm = state.decel ? 10 : 0;
    const tod = todDistance(state.cruise, state.target, decelNm);
    const dest = loadRoute().at(-1);
    let status = '<div class="e-notice"><div>Connect the simulator to see how high or low you are on this path.</div></div>';
    let at = null;
    if (live && dest) {
      const dist = distanceNm({ lat: live.lat, lon: live.lon }, dest);
      const off = Math.round((live.alt - profileAlt(dist, state.cruise, state.target, decelNm)) / 10) * 10;
      const need = Math.round(Math.max(0, live.alt - state.target) / (Math.max(1, dist - decelNm) / Math.max(60, live.gs || state.gs) * 60) / 50) * 50;
      const onPath = Math.abs(off) <= 300;
      status = `<div class="e-notice ${onPath ? 'good' : off > 0 ? 'bad' : 'warn'}"><div><b>${onPath ? 'On the path' : `${fmtNum(Math.abs(off))} ft ${off > 0 ? 'high' : 'low'}`}</b> with ${fmtNum(dist)} nm to ${esc(dest.id)}. ${dist > tod ? `Start down in ${fmtNum(dist - tod)} nm.` : `${fmtNum(need)} ft/min reaches ${fmtNum(state.target)} ft.`}</div></div>`;
      at = { d: dist, alt: live.alt };
    }
    // Side view: distance to go runs right to left, as on a vertical display.
    const W = 660, H = 280, L = 58, R = 18, T = 20, B = 34;
    const maxD = Math.ceil(Math.max(tod * 1.2, at ? at.d + 10 : 0) / 20) * 20, maxA = Math.max(state.cruise, at ? at.alt : 0) * 1.15;
    const x = d => (W - R - d / maxD * (W - L - R)).toFixed(1), y = a => (H - B - a / maxA * (H - T - B)).toFixed(1);
    const stepA = maxA > 24000 ? 10000 : maxA > 9000 ? 5000 : 1000, stepD = maxD > 160 ? 40 : 20;
    let grid = '';
    for (let a = 0; a < maxA; a += stepA) grid += `<path d="M${L} ${y(a)}H${W - R}"/><text x="${L - 8}" y="${Number(y(a)) + 4}" text-anchor="end">${a >= 18000 ? `FL${a / 100}` : fmtNum(a)}</text>`;
    for (let d = 0; d <= maxD; d += stepD) grid += `<text x="${x(d)}" y="${H - 12}" text-anchor="middle">${d}</text>`;
    out.innerHTML = `<div class="ro">
        ${readout('Top of descent', `${fmtNum(tod)} <small>nm out</small>`, 'is-ok')}${readout('Time to descend', `${Math.round((tod - decelNm) / state.gs * 60)} <small>min</small>`, 'is-ok')}${readout('Vertical speed', `${fmtNum(pathVs(state.gs))} <small>ft/min</small>`, 'is-ok')}</div>
      ${status}
      <figure class="e-card tl-fig"><svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Side view of the descent"><g class="grid">${grid}</g>
        <path d="M${x(maxD)} ${y(state.cruise)}H${x(tod)}L${x(decelNm)} ${y(state.target)}H${x(0)}" fill="none" stroke="var(--mg)" stroke-width="3" stroke-linejoin="round"/>
        <circle cx="${x(tod)}" cy="${y(state.cruise)}" r="6" fill="var(--bg)" stroke="var(--gn)" stroke-width="2.5"/><text class="big" x="${x(tod)}" y="${Number(y(state.cruise)) - 13}" text-anchor="middle" style="fill:var(--gn)">T/D</text>
        ${at ? `<path d="m${x(at.d)} ${y(at.alt)}m-11-6 22 6-22 6z" fill="var(--cy)"/>` : ''}</svg></figure>`;
  }
  bind(host, state, draw);
  draw();
  return onLive(next => {
    live = liveTelemetry(next);
    if (live && !Number.isFinite(live.lat)) live = null;
    if (live && live.gs > 60) follow(host, state, 'gs', live.gs);
    draw();
  });
}

/* ── holding ─────────────────────────────────────────────────────────── */

function holding(host) {
  const state = { course: 90, right: 1, heading: 180, windFrom: 0, windKt: 0, tas: 220, leg: 60 };
  host.innerHTML = layout('Holding', `${field('Inbound course', 'course', state.course, '°', 'min="0" max="360"')}${choice('Turns', 'right', [[1, 'Right'], [0, 'Left']], 1)}${field('Your heading', 'heading', state.heading, '°', 'min="0" max="360"')}${field('True airspeed', 'tas', state.tas, 'kt', 'min="80"')}${field('Wind from', 'windFrom', state.windFrom, '°', 'min="0" max="360"')}${field('Wind speed', 'windKt', state.windKt, 'kt', 'min="0"')}${choice('Inbound leg', 'leg', [[60, '1 min, up to 14,000 ft'], [90, '1.5 min, above']], 60)}`,
    '<p class="e-hint gap">Heading and airspeed follow the simulator when it is connected.</p>');
  const out = host.querySelector('[data-out]');

  function draw() {
    if (!Object.values(state).every(Number.isFinite)) { out.innerHTML = enterAll; return; }
    const right = Boolean(state.right);
    const [turn, away, side] = right ? ['right', 'left', 1] : ['left', 'right', -1];
    const entry = holdingEntry(state.course, state.heading, right);
    const wind = holdingWind(state.course, state.windFrom, state.windKt, state.tas, state.leg);
    const how = {
      direct: `Cross the fix and turn ${turn} onto the outbound heading.`,
      teardrop: `Cross the fix, fly ${heading(state.course + 180 - 30 * side)}° for one minute, then turn ${turn} onto the inbound course.`,
      parallel: `Cross the fix, fly ${heading(state.course + 180)}° for one minute, then turn ${away} back to the fix.`,
    }[entry];
    // Drawn with the inbound leg up to the fix at 0,0, then turned to the real course.
    const r = 38, leg = 120, sweep = right ? 1 : 0, angle = rad(state.heading - state.course);
    const from = [-Math.sin(angle) * 150, Math.cos(angle) * 150].map(n => n.toFixed(1));
    out.innerHTML = `<div class="ro">${readout('Entry', entry[0].toUpperCase() + entry.slice(1), 'is-ok')}${readout('Outbound', `${heading(wind.outboundHdg)}°`, 'is-ok')}${readout('Outbound time', clock(wind.outSec * 1000).slice(0, -2), 'is-ok')}${readout('Inbound', `${heading(wind.inboundHdg)}°`, 'is-ok')}</div>
      <div class="e-notice"><div>${how}</div></div>
      <figure class="e-card tl-fig"><svg viewBox="-260 -175 520 360" role="img" aria-label="The holding pattern, north up">
        <g transform="rotate(${state.course})"><path d="M0 0A${r} ${r} 0 0 ${sweep} ${2 * r * side} 0V${leg}A${r} ${r} 0 0 ${sweep} 0 ${leg}Z" fill="none" stroke="var(--txt)" stroke-width="3"/>
          <path d="M0 ${leg}V8" stroke="var(--mg)" stroke-width="4"/><path d="m-9 68 9-14 9 14" fill="none" stroke="var(--mg)" stroke-width="4"/>
          <path d="M${from[0]} ${from[1]} 0 0" stroke="var(--cy)" stroke-width="2.5" stroke-dasharray="8 7"/><circle cx="${from[0]}" cy="${from[1]}" r="7" fill="var(--cy)"/></g>
        <path d="M0-11 10 7H-10z" fill="var(--bg)" stroke="var(--txt)" stroke-width="2.5"/>
        <g stroke="var(--mut)" stroke-width="2" fill="none"><path d="M-232-118v-34M-239-143l7-10 7 10"/></g><text x="-232" y="-100" text-anchor="middle">N</text>
        <text x="-246" y="172">Inbound ${heading(state.course)}°</text><text x="246" y="172" text-anchor="end" style="fill:var(--cy)">You ${heading(state.heading)}°</text></svg></figure>`;
  }
  bind(host, state, draw);
  draw();
  return onLive(next => {
    const live = liveTelemetry(next);
    if (!live) return;
    follow(host, state, 'heading', live.hdg);
    if (live.tas > 60) follow(host, state, 'tas', live.tas);
    draw();
  });
}

/* ── crosswind ───────────────────────────────────────────────────────── */

const LIMIT_KEY = 'stratos.store.xwlimit';

function crosswind(host, ctx) {
  const ofp = ctx.plan()?.ofp;
  let limit = Number(localStorage.getItem(LIMIT_KEY)) || 35;
  let icao = String(ctx.params.get('icao') || ofp?.destination?.icao || '').toUpperCase();
  const state = { dir: NaN, kt: NaN, gust: NaN, limit };
  let runways = [];
  let metar = '';
  let loading = false;
  host.innerHTML = `<div data-find></div>${layout('Wind', `${field('From', 'dir', '', '°', 'min="0" max="360"')}${field('Speed', 'kt', '', 'kt', 'min="0"')}<div class="e-field"><label for="tl-gust">Gust</label><div class="e-unit"><input id="tl-gust" data-k="gust" type="number" min="0" inputmode="decimal" placeholder="None"><i>kt</i></div></div>${field('Crosswind limit', 'limit', limit, 'kt', 'min="5"')}`, '<div data-metar></div>')}`;
  const out = host.querySelector('[data-out]');

  function draw() {
    if (loading) { out.innerHTML = '<div class="e-loading"><i></i>Reading the METAR…</div>'; return; }
    host.querySelector('[data-metar]').innerHTML = metar ? `<code class="e-code gap">${esc(metar)}</code>` : icao ? '<p class="e-hint gap">No current METAR here. Type the wind yourself.</p>' : '';
    if (!runways.length) { out.innerHTML = `<div class="e-notice warn"><div>${icao ? `No runways listed for ${esc(icao)}.` : 'Choose an airport above.'}</div></div>`; return; }
    if (!Number.isFinite(state.dir) || !Number.isFinite(state.kt)) { out.innerHTML = '<div class="e-notice warn"><div>Type the wind direction and speed. A variable wind has no component.</div></div>'; return; }
    const rows = runwayWinds(runways, state.dir, state.kt, Number.isFinite(state.gust) ? state.gust : null);
    const best = rows[0];
    out.innerHTML = `<section class="e-card tl-wind">${windRose(parseInt(best.id, 10) * 10, { direction: state.dir, speedKt: state.kt, gustKt: state.gust || null })}
        <div class="ro">${readout('Best runway', esc(best.id), 'is-ok')}${readout('Headwind', `${Math.round(best.headwindKt)} kt`)}${readout('Crosswind', `${Math.abs(Math.round(best.crosswindKt))} kt`, Math.abs(best.crosswindKt) > limit ? 'is-bad' : '')}</div></section>
      <section class="e-card"><div class="scroll flush nl"><table class="e-table"><thead><tr><th>Runway</th><th class="num">Head or tail</th><th class="num">Crosswind</th><th class="num">Length</th><th></th></tr></thead><tbody>${rows.map(row => {
        const over = Math.abs(row.crosswindKt) > limit, tail = row.headwindKt < 0;
        return `<tr class="${row === best ? 'is-active' : ''}"><td><b>${esc(row.id)}</b></td><td class="num ${tail ? 'is-warn' : ''}">${Math.abs(Math.round(row.headwindKt))} ${tail ? 'tail' : 'head'}</td><td class="num ${over ? 'is-bad' : ''}">${Math.abs(Math.round(row.crosswindKt))} ${row.crosswindKt >= 0 ? 'right' : 'left'}</td><td class="num">${row.lengthFt ? `${fmtNum(row.lengthFt)} ft` : ''}</td><td>${over ? '<span class="e-badge bad">Over limit</span>' : ''}</td></tr>`;
      }).join('')}</tbody></table></div></section>
      <p class="e-hint">Runway numbers are magnetic and METAR winds are true, so results can be a few degrees out.</p>`;
  }

  async function load() {
    if (!icao) { draw(); return; }
    const wanted = icao;
    loading = true;
    draw();
    const [airport, weather] = await Promise.all([airportByCode(icao).catch(() => null), weatherFor(icao).catch(() => null)]);
    if (wanted !== icao || !host.isConnected) return;
    loading = false;
    runways = airportRunways(airport);
    metar = weather?.metar || '';
    const wind = metar ? parseMetar(metar)?.wind : null;
    for (const [key, value] of [['dir', wind?.direction], ['kt', wind?.speedKt], ['gust', wind?.gustKt]]) {
      state[key] = value == null ? NaN : value;
      host.querySelector(`[data-k="${key}"]`).value = value ?? '';
    }
    draw();
  }

  airportPicker(host.querySelector('[data-find]'), { value: icao, ofp, onPick: code => { icao = code; load(); } });
  bind(host, state, () => {
    limit = state.limit || 35;
    try { localStorage.setItem(LIMIT_KEY, String(limit)); } catch (_) { /* private mode */ }
    draw();
  });
  load();
}

/* ── converter ───────────────────────────────────────────────────────── */

const PAIRS = [
  ['Weight', { a: 'kg', b: 'lb', f: 2.20462 }],
  ['Pressure', { a: 'hPa', b: 'inHg', f: 0.02953, digits: [0, 2] }],
  ['Temperature', { a: '°C', b: '°F', to: c => c * 9 / 5 + 32, from: f => (f - 32) * 5 / 9, digits: [1, 1] }],
  ['Altitude', { a: 'ft', b: 'm', f: 0.3048 }],
  ['Distance', { a: 'nm', b: 'km', f: 1.852, digits: [1, 1] }],
  ['Distance', { a: 'nm', b: 'mi', f: 1.15078, digits: [1, 1] }],
  ['Speed', { a: 'kt', b: 'km/h', f: 1.852 }],
  ['Vertical speed', { a: 'ft/min', b: 'm/s', f: 0.00508, digits: [0, 2] }],
  ['Fuel volume', { a: 'L', b: 'US gal', f: 0.264172, digits: [0, 1] }],
];

function converter(host) {
  const cell = (index, side, unit) => `<div class="e-unit"><input data-side="${side}" inputmode="decimal" aria-label="${unit}"><i>${unit}</i></div>`;
  host.innerHTML = `<section class="e-card"><h3>Type in either side</h3><div class="tl-conv">${PAIRS.map(([name, pair], index) => `<div data-i="${index}"><span>${name}</span>${cell(index, 'a', pair.a)}<b>=</b>${cell(index, 'b', pair.b)}</div>`).join('')}
    <div data-fuel><span>Fuel by density</span><div class="e-unit"><input data-lit inputmode="decimal" aria-label="Litres"><i>L</i></div><div class="e-unit"><input data-dens value="0.80" inputmode="decimal" aria-label="Density"><i>kg/L</i></div><output class="is-ok">—</output></div></div></section>`;
  const read = input => parseFloat(input.value.replace(',', '.'));
  host.addEventListener('input', event => {
    const row = event.target.closest('[data-i]');
    if (row) {
      const [, pair] = PAIRS[Number(row.dataset.i)];
      const forward = event.target.dataset.side === 'a';
      const value = convert(pair, read(event.target), forward);
      const digits = (pair.digits || [0, 0])[forward ? 1 : 0];
      row.querySelector(`[data-side="${forward ? 'b' : 'a'}"]`).value = Number.isFinite(value) ? String(Math.round(value * 10 ** digits) / 10 ** digits) : '';
      return;
    }
    const kg = read(host.querySelector('[data-lit]')) * read(host.querySelector('[data-dens]'));
    host.querySelector('output').textContent = Number.isFinite(kg) ? `${fmtNum(kg)} kg` : '—';
  });
}

/* ── clocks ──────────────────────────────────────────────────────────── */

const CHRONO_KEY = 'stratos.store.chrono';

function chrono(host) {
  // The start time is stored, so the stopwatch keeps running in other apps.
  let watch = { start: null, acc: 0, laps: [] };
  try { watch = { ...watch, ...JSON.parse(localStorage.getItem(CHRONO_KEY) || '{}') }; } catch (_) { /* unreadable: start fresh */ }
  let timer = { total: 60000, end: null, left: 60000 };
  host.innerHTML = `<div class="pg two tl-chrono">
    <section class="e-card"><h3>Stopwatch</h3><output id="tl-sw">0:00.0</output><div class="e-row"><button class="e-btn primary" type="button" data-sw="go"></button><button class="e-btn" type="button" data-sw="lap">Lap</button><button class="e-btn" type="button" data-sw="reset">Reset</button></div><ol id="tl-laps"></ol></section>
    <section class="e-card"><h3>Countdown</h3><output id="tl-cd">1:00.0</output><div class="e-row"><button class="e-btn primary" type="button" data-cd="go"></button><button class="e-btn" type="button" data-cd="reset">Reset</button></div>
      <div class="e-seg wide gap" role="group" aria-label="Length">${[[60, '1 min'], [90, '1:30'], [120, '2 min'], [180, '3 min'], [300, '5 min']].map(([seconds, text]) => `<button type="button" data-len="${seconds}">${text}</button>`).join('')}</div></section></div>`;
  const find = selector => host.querySelector(selector);
  const elapsed = () => watch.acc + (watch.start ? Date.now() - watch.start : 0);
  function draw() {
    find('[data-sw="go"]').textContent = watch.start ? 'Stop' : 'Start';
    find('[data-cd="go"]').textContent = timer.end ? 'Pause' : 'Start';
    host.querySelectorAll('[data-len]').forEach(key => key.setAttribute('aria-pressed', String(Number(key.dataset.len) * 1000 === timer.total)));
    find('#tl-laps').innerHTML = watch.laps.map((ms, index) => `<li><span>Lap ${watch.laps.length - index}</span><b>${clock(ms - (watch.laps[index + 1] || 0))}</b><i>${clock(ms)}</i></li>`).join('');
  }
  function tick() {
    find('#tl-sw').textContent = clock(elapsed());
    const left = timer.end ? timer.end - Date.now() : timer.left;
    const cd = find('#tl-cd');
    cd.textContent = clock(Math.max(0, left));
    if (timer.end && left <= 0) {
      timer = { ...timer, end: null, left: 0 };
      cd.className = 'is-warn';
      navigator.vibrate?.(300);
      draw();
    }
  }
  host.addEventListener('click', event => {
    const { sw, cd, len } = event.target.closest('button')?.dataset || {};
    if (sw === 'go') watch = watch.start ? { ...watch, acc: elapsed(), start: null } : { ...watch, start: Date.now() };
    else if (sw === 'lap') { if (watch.start) watch.laps.unshift(elapsed()); }
    else if (sw === 'reset') watch = { start: null, acc: 0, laps: [] };
    else if (cd === 'go') timer = timer.end ? { ...timer, left: timer.end - Date.now(), end: null } : { ...timer, end: Date.now() + (timer.left || timer.total) };
    else if (cd === 'reset') timer = { ...timer, end: null, left: timer.total };
    else if (len) timer = { total: len * 1000, end: null, left: len * 1000 };
    else return;
    if (cd || len) find('#tl-cd').className = '';
    if (sw) try { localStorage.setItem(CHRONO_KEY, JSON.stringify(watch)); } catch (_) { /* private mode */ }
    draw();
    tick();
  });
  draw();
  tick();
  const interval = setInterval(tick, 100);
  return () => clearInterval(interval);
}

/* ── type limits ─────────────────────────────────────────────────────── */

const TYPES = [
  ['A320', 'Airbus A320ceo', 'CFM56-5B or V2500', [78000, 66000, 62500, 18730], ['350 kt', 'M0.82', '39,800 ft', '38 kt'],
    [['1', 230], ['1+F', 215], ['2', 200], ['3', 185], ['Full', 177]], ['250 kt', '220 kt', '280 kt / M0.67']],
  ['B738', 'Boeing 737-800', 'CFM56-7B', [79016, 66361, 62732, 20894], ['340 kt', 'M0.82', '41,000 ft', '33 kt'],
    [['1', 250], ['2', 250], ['5', 250], ['10', 210], ['15', 200], ['25', 190], ['30', 175], ['40', 162]], ['270 kt / M0.82', '235 kt', '320 kt / M0.82']],
  ['B77W', 'Boeing 777-300ER', 'GE90-115B', [351534, 251290, 237682, 145538], ['330 kt', 'M0.89', '43,100 ft', '38 kt'],
    [['1', 255], ['5', 235], ['15', 215], ['20', 195], ['25', 185], ['30', 170]], ['270 kt / M0.82', '270 kt / M0.82', '320 kt / M0.82']],
  ['A333', 'Airbus A330-300', 'Trent 700, PW4000 or CF6', [242000, 187000, 175000, 109185], ['330 kt', 'M0.86', '41,100 ft', '34 kt'],
    [['1', 240], ['1+F', 215], ['2', 196], ['3', 186], ['Full', 180]], ['250 kt', '200 kt', '250 kt / M0.55']],
  ['A346', 'Airbus A340-600', 'Trent 556', [380000, 265000, 251000, 155040], ['330 kt', 'M0.86', '41,450 ft', '30 kt'],
    [['1', 263], ['1+F', 225], ['2', 220], ['3', 196], ['Full', 186]], ['250 kt', '220 kt', '250 kt / M0.55']],
  ['A359', 'Airbus A350-900', 'Trent XWB-84', [283000, 205000, 192000, 110523], ['340 kt', 'M0.89', '43,100 ft', '40 kt'],
    [['1', 255], ['1+F', 220], ['2', 212], ['3', 195], ['Full', 186]], ['250 kt', '220 kt', '280 kt / M0.67']],
];

function aircraftref(host, ctx) {
  const wanted = String(ctx.plan()?.ofp?.aircraft?.icao || '').toUpperCase();
  let id = (TYPES.find(([type]) => type === wanted) || TYPES[0])[0];
  function draw() {
    const [, name, engines, weights, limits, flaps, gear] = TYPES.find(([type]) => type === id);
    const pounds = ctx.prefs().units === 'lb';
    const mass = kg => (pounds ? `${fmtNum(kg * 2.20462)} lb` : `${fmtNum(kg)} kg`);
    const list = (title, names, values) => `<section class="e-card"><h3>${title}</h3><dl class="e-kv">${names.map((label, index) => `<dt>${label}</dt><dd>${esc(values[index])}</dd>`).join('')}</dl></section>`;
    host.innerHTML = `<div class="find"><div class="e-seg" role="group" aria-label="Aircraft">${TYPES.map(([type]) => `<button type="button" data-type="${type}" aria-pressed="${type === id}">${type}</button>`).join('')}</div><b>${esc(name)}</b><span class="e-muted">${esc(engines)}</span></div>
      <div class="pg two">${list('Weights', ['Maximum takeoff', 'Maximum landing', 'Maximum zero fuel', 'Fuel capacity'], weights.map(mass))}${list('Limits', ['Vmo', 'Mmo', 'Maximum altitude', 'Demonstrated crosswind'], limits)}
        ${list('Flap limit speeds', flaps.map(([flap]) => `Flaps ${flap}`), flaps.map(([, speed]) => `${speed} kt`))}${list('Landing gear', ['Extending', 'Retracting', 'Extended'], gear)}</div>
      <p class="e-hint gap">Typical published figures. Variants differ, so your aircraft's own manual comes first.</p>`;
  }
  host.addEventListener('click', event => { const key = event.target.closest('[data-type]'); if (key) { id = key.dataset.type; draw(); } });
  draw();
}

/* ── airport card ────────────────────────────────────────────────────── */

function briefcard(host, ctx) {
  const ofp = ctx.plan()?.ofp;
  const planned = planAirports(ofp);
  let icao = String(ctx.params.get('icao') || (planned[1] || planned[0] || [])[1] || '').toUpperCase();
  host.innerHTML = '<div data-find></div><div data-out></div>';
  const out = host.querySelector('[data-out]');
  async function load() {
    if (!icao) { out.innerHTML = '<div class="e-empty"><b>Choose an airport</b><p>Its runways, radios and weather fit on one card.</p></div>'; return; }
    const wanted = icao;
    out.innerHTML = '<div class="e-loading"><i></i>Building the card…</div>';
    const [airport, weather] = await Promise.all([airportByCode(icao).catch(() => null), weatherFor(icao).catch(() => null)]);
    if (wanted !== icao || !host.isConnected) return;
    if (!airport) { out.innerHTML = `<div class="e-notice bad"><div>No airport matches ${esc(icao)}. Check the code.</div></div>`; return; }
    const runways = airportRunways(airport);
    const decoded = weather?.metar ? parseMetar(weather.metar) : null;
    const wind = decoded?.wind?.direction != null ? decoded.wind : null;
    const best = wind ? runwayWinds(runways, wind.direction, wind.speedKt, wind.gustKt)[0] : null;
    out.innerHTML = `<section class="e-card tl-brief"><h3>${esc(icao)}<em>${esc(airport.name || '')}</em></h3>
      <div class="ro">${readout('Elevation', airport.elev != null ? esc(fmtFt(airport.elev)) : '—')}${readout('Transition altitude', /^[KPC]/.test(icao) ? '18,000 ft' : 'See the chart')}${readout('Wind', esc(windText(decoded?.wind)))}${best ? readout('Best runway', esc(best.id), 'is-ok', `${Math.round(best.headwindKt)} kt head, ${Math.abs(Math.round(best.crosswindKt))} kt cross`) : ''}</div>
      ${weather?.metar ? `<code class="e-code gap">${esc(weather.metar)}</code>` : '<p class="e-hint gap">No current METAR here.</p>'}
      <div class="e-grid two gap"><dl class="e-kv">${runways.map(row => `<dt><b class="e-badge">${esc(row.id)}</b></dt><dd>${row.lengthFt ? esc(fmtFt(row.lengthFt)) : '—'}${row.heading != null ? ` <span class="e-muted">${degrees(row.heading)}</span>` : ''}</dd>`).join('') || '<dt>No runways listed</dt><dd></dd>'}</dl>
        <dl class="e-kv">${airportFrequencies(airport).map(item => `<dt>${esc(item.label)}</dt><dd>${esc(item.value)}</dd>`).join('') || '<dt>No frequencies listed</dt><dd></dd>'}</dl></div>
      <div class="e-row gap"><a class="e-btn small" href="#/charts?icao=${encodeURIComponent(icao)}">Charts</a><a class="e-btn small" href="#/airport?icao=${encodeURIComponent(icao)}">Airport map</a><a class="e-btn small" href="#/weather?icao=${encodeURIComponent(icao)}">Weather</a></div></section>`;
  }
  airportPicker(host.querySelector('[data-find]'), { value: icao, ofp, onPick: code => { icao = code; load(); } });
  load();
}

/* ── the app ─────────────────────────────────────────────────────────── */

const TOOLS = [['descent', 'Descent', descent], ['holding', 'Holding', holding], ['crosswind', 'Crosswind', crosswind], ['converter', 'Converter', converter], ['chrono', 'Stopwatch', chrono], ['aircraftref', 'Aircraft limits', aircraftref], ['briefcard', 'Airport card', briefcard]];

export async function mount(root, ctx) {
  let stop = null;
  function open(id) {
    const [tab, name, start] = TOOLS.find(([tool]) => tool === id) || TOOLS[0];
    stop?.();
    ctx.setSubtitle(name);
    root.innerHTML = `${tabs(TOOLS, tab, 'Tools')}<div class="tl"></div>`;
    root.querySelectorAll('[data-tab]').forEach(key => key.addEventListener('click', () => open(key.dataset.tab)));
    stop = start(root.querySelector('.tl'), ctx) || null;
  }
  open(ctx.params.get('tab'));
  return { destroy() { stop?.(); } };
}
