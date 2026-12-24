/* EFB · Tools. The pilot's calculators, laid out as pages of the aircraft's printed
 * manual. Print is the page itself and whatever the flight plan, the METAR or the
 * simulator filled in; red pen is what the pilot sets and what is worked out for him.
 * The arithmetic is exported so the tests can check it. */

import {
  airportByCode, airportFrequencies, airportRunways, esc, fmtFt, fmtNum, loadRoute, onLive, weatherFor,
} from './common.js';
import { bearingDeg, distanceNm } from '../lib/geo.js';
import { routeProgress } from '../lib/planner.js';
import { routeDistances } from '../lib/profile.js';
import { parseMetar, windComponents } from '../lib/routeweather.js';
import { glyph, PLANE } from './icons.js';
import { airportPicker, planAirports, qnhText, tabs, tempText, windText } from './ui.js';

/* ── the arithmetic ──────────────────────────────────────────────────── */

/** Miles needed to lose (cruise − target) at 3 NM per 1000 ft, plus slowing-down miles. */
export const todDistance = (cruiseFt, targetFt, decelNm = 10) => Math.max(0, (cruiseFt - targetFt) / 1000 * 3) + decelNm;
/** Vertical speed for a 3° path at this groundspeed (fpm). */
export const pathVs = gsKt => Math.round(gsKt * 5.3 / 10) * 10;
/** Ideal altitude at this distance from the target point. */
export const profileAlt = (distNm, cruiseFt, targetFt, decelNm = 10) => Math.min(cruiseFt, targetFt + Math.max(0, distNm - decelNm) * 1000 / 3);

const norm = value => ((value % 360) + 360) % 360;
const rad = value => value * Math.PI / 180;
const heading = value => (Number.isFinite(value) ? String(Math.round(norm(value)) % 360 || 360).padStart(3, '0') : '');

/** 'direct' | 'teardrop' | 'parallel' for an aircraft heading to the fix (sectors of 180°, 70° and 110°). */
export function holdingEntry(inboundCourse, aircraftHeading, right = true) {
  // The angle of the heading from the inbound course, mirrored for left turns.
  let angle = norm(aircraftHeading - inboundCourse);
  if (!right) angle = norm(-angle);
  if (angle >= 110 && angle < 180) return 'teardrop';
  if (angle >= 180 && angle < 290) return 'parallel';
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

/**
 * Both ends of each runway with their wind, best headwind first. A gust counts
 * against you only: in the tailwind and in `gustCrosswindKt`, never as headwind.
 * `trueHeading` is the first end's.
 */
export function runwayWinds(runways, windFrom, speed, gust) {
  const rows = [];
  for (const runway of runways) {
    String(runway.id || '').split('/').forEach((end, index) => {
      const number = parseInt(end, 10);
      const course = Number.isFinite(runway.trueHeading) ? norm(runway.trueHeading + index * 180) : number * 10;
      const [steady, worst] = [null, gust].map(peak => (Number.isFinite(course) ? windComponents(course, windFrom, speed, peak) : null));
      if (steady) rows.push({ id: end, course, lengthFt: runway.lengthFt, headwindKt: steady.headwindKt < 0 ? worst.headwindKt : steady.headwindKt, crosswindKt: steady.crosswindKt, gustCrosswindKt: worst.crosswindKt });
    });
  }
  return rows.sort((a, b) => b.headwindKt - a.headwindKt || Math.abs(a.crosswindKt) - Math.abs(b.crosswindKt));
}

/**
 * An airport's runways as lines round 0,0, north up, inside `radius`, or inside a box
 * `radius` by `high` either way. `exact` says they come from surveyed ends; otherwise
 * they are laid out from their numbers.
 */
export function runwayPlan(airport, radius = 100, high = null) {
  // Helipads are listed among the runways, as H1 or 08H.
  const surveyed = (airport?.rws || []).filter(row => Array.isArray(row) && /^\d+[LRC]?$/.test(row[0]) && row.slice(2, 6).every(value => Number(value)));
  let lines = surveyed.map(row => {
    const [lat, lon, lat2, lon2] = row.slice(2, 6).map(Number), [lat0, lon0] = surveyed[0].slice(2, 4).map(Number), squash = Math.cos(rad(lat0));
    return { id: `${row[0]}/${row[1]}`, lengthFt: Number(row[6]) || null, trueHeading: bearingDeg({ lat, lon }, { lat: lat2, lon: lon2 }), a: [(lon - lon0) * squash, lat0 - lat], b: [(lon2 - lon0) * squash, lat0 - lat2] };
  });
  if (!lines.length) {
    lines = airportRunways(airport).filter(runway => runway.heading != null).map((runway, index, all) => {
      const x = Math.sin(rad(runway.heading)), y = -Math.cos(rad(runway.heading)), half = (runway.lengthFt || 8000) / 2;
      const side = all.slice(0, index).filter(other => Math.abs(other.heading - runway.heading) < 15).length * 3000; // parallels lie side by side
      return { id: runway.id, lengthFt: runway.lengthFt, trueHeading: runway.heading, a: [-x * half - y * side, -y * half + x * side], b: [x * half - y * side, y * half + x * side] };
    });
  }
  const ends = lines.flatMap(line => [line.a, line.b]);
  const middle = [0, 1].map(axis => (Math.min(...ends.map(end => end[axis])) + Math.max(...ends.map(end => end[axis]))) / 2);
  const reach = measure => Math.max(...ends.map(end => measure(end[0] - middle[0], end[1] - middle[1])), 1e-9);
  const scale = high ? Math.min(radius / reach(x => Math.abs(x)), high / reach((x, y) => Math.abs(y))) : radius / reach(Math.hypot);
  const fit = end => end.map((value, axis) => (value - middle[axis]) * scale);
  return { exact: surveyed.length > 0, lines: lines.map(line => ({ ...line, a: fit(line.a), b: fit(line.b) })) };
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
const minutes = seconds => clock(seconds * 1000).slice(0, -2);

/** The next whole step from `value`, as a knob clicks: 243 by +5 is 245. A heading goes round. */
export function stepped(value, by, { min = 0, max = Infinity, wrap = false } = {}) {
  const size = Math.abs(by), at = Math.round((Number.isFinite(value) ? value : min) / size * 1e6) / 1e6;
  const next = Math.round((by > 0 ? Math.floor(at) + 1 : Math.ceil(at) - 1) * size * 1e6) / 1e6;
  return wrap ? norm(next) || 360 : Math.min(max, Math.max(min, next));
}

/** Pushes sorted positions down until each is at least `gap` below the one before, so labels never overlap. */
export const spread = (positions, gap) => positions.reduce((placed, at) => [...placed, placed.length ? Math.max(at, placed.at(-1) + gap) : at], []);

/* ── the boxes to fill in ────────────────────────────────────────────── */

/** One box: its name, the set value, and a key either side to turn it. */
const setter = (name, key, value, unit, step, { min = 0, max = '', wrap = false, hint = '' } = {}) => `<div class="tl-set"><div><label for="tl-${key}">${name}</label><button type="button" class="tl-sim" data-sim="${key}" hidden>Sim</button></div>
  <div><button type="button" data-turn="${key}" data-by="${-step}" aria-label="${name}, down">${glyph('minus', 18)}</button><span><input id="tl-${key}" data-k="${key}" type="number" inputmode="decimal" step="any" min="${min}" max="${wrap ? 360 : max}" ${wrap ? 'data-wrap' : ''} value="${wrap ? heading(value) : Number.isFinite(value) ? value : ''}" placeholder="${hint || '––'}"><i ${wrap ? 'class="deg"' : ''}>${unit}</i></span><button type="button" data-turn="${key}" data-by="${step}" aria-label="${name}, up">${glyph('plus', 18)}</button></div></div>`;
const chooser = (name, key, options, current) => `<div class="tl-set"><div><span>${name}</span></div><div class="e-seg wide" role="group" aria-label="${name}">${options.map(([value, text]) => `<button type="button" data-set="${key}" data-to="${value}" aria-pressed="${value === current}">${text}</button>`).join('')}</div></div>`;

/**
 * Runs a panel: typing, the keys (hold one to run on) and the choosers write into
 * `state` and redraw. `follow` feeds a window from the simulator until the pilot
 * sets it; its Sim key hands it back.
 */
function panel(host, state, draw) {
  const own = new Set();
  const input = key => host.querySelector(`[data-k="${key}"]`);
  const put = (key, value) => {
    state[key] = value;
    const box = input(key);
    if (box) box.value = 'wrap' in box.dataset ? heading(value) : Number.isFinite(value) ? value : '';
  };
  // Setting a box takes it off the simulator and into pen; its tag puts it back.
  const take = (key, mine = true) => { own[mine ? 'add' : 'delete'](key); input(key)?.classList.toggle('pen', mine); host.querySelector(`[data-sim="${key}"]`)?.setAttribute('aria-pressed', String(!mine)); };
  const set = (key, value) => { take(key); put(key, value); draw(); };
  const turn = key => {
    const { turn: name, by } = key.dataset, box = input(name);
    set(name, stepped(state[name], Number(by), { min: Number(box.min) || 0, max: Number(box.max) || Infinity, wrap: 'wrap' in box.dataset }));
  };
  let held = 0, ran = false;
  const release = () => clearInterval(held);
  host.addEventListener('pointerdown', event => {
    const key = event.target.closest('[data-turn]');
    let beats = 0;
    release();
    ran = false;
    if (key) held = setInterval(() => { if (!key.matches(':active')) release(); else if (++beats > 3) { ran = true; turn(key); } }, 110);
  });
  for (const type of ['pointerup', 'pointercancel', 'pointerleave']) host.addEventListener(type, release);
  host.addEventListener('click', event => {
    const key = event.target.closest('[data-turn], [data-set], [data-sim]');
    if (!key) return;
    const { set: name, to, sim } = key.dataset;
    if (sim) { take(sim, !own.has(sim)); return; }
    if (!name) { if (!ran) turn(key); ran = false; return; }
    state[name] = Number(to);
    host.querySelectorAll(`[data-set="${name}"]`).forEach(other => other.setAttribute('aria-pressed', String(other === key)));
    draw();
  });
  host.addEventListener('input', event => {
    const { k } = event.target.dataset;
    if (!k) return;
    take(k);
    state[k] = event.target.value === '' ? NaN : Number(event.target.value);
    draw();
  });
  host.addEventListener('change', event => { if ('wrap' in event.target.dataset) event.target.value = heading(state[event.target.dataset.k]); });
  return {
    put, set, take,
    follow(key, value) {
      const box = input(key), tag = host.querySelector(`[data-sim="${key}"]`);
      if (!Number.isFinite(value) || !box) return;
      tag.hidden = false;
      tag.setAttribute('aria-pressed', String(!own.has(key)));
      tag.setAttribute('aria-label', `${host.querySelector(`label[for="tl-${key}"]`).textContent} from the simulator`);
      if (!own.has(key) && box !== document.activeElement) put(key, Math.round(value));
    },
  };
}

/* ── the printed page ────────────────────────────────────────────────── */

/** The answers in the strip along the top of a page: [label, value, unit, tone]. */
const answers = cells => cells.filter(Boolean).map(([label, value, unit = '', tone = '']) => `<div class="${tone}"><span>${label}</span><b>${value}${unit ? ` <small>${unit}</small>` : ''}</b></div>`).join('');
const strip = (title, note = '', cells = []) => `<div class="ttl"><h3>${title}</h3>${note ? `<span>${note}</span>` : ''}</div>${answers(cells)}`;
const unset = strip('Not set', 'Fill in every box');
const liveTelemetry = ({ status, snapshot }) => (status === 'live' && snapshot ? snapshot.telemetry : null);
const f1 = n => n.toFixed(1);
const polar = (bearing, r) => [r * Math.sin(rad(bearing)), -r * Math.cos(rad(bearing))].map(f1).join(' ');
const label = (bearing, r, text, extra = '') => { const [x, y] = polar(bearing, r).split(' '); return `<text x="${x}" y="${f1(Number(y) + 5)}" text-anchor="middle" ${extra}>${text}</text>`; };
/** A pen line, a touch bowed as a hand draws it, and a pen ring round an answer. */
const stroke = (x1, y1, x2, y2, extra = '') => { const length = Math.hypot(x2 - x1, y2 - y1) || 1, bow = Math.min(3, length * 0.012); return `<path class="pen ${extra}" d="M${f1(x1)} ${f1(y1)}Q${f1((x1 + x2) / 2 - (y2 - y1) / length * bow)} ${f1((y1 + y2) / 2 + (x2 - x1) / length * bow)} ${f1(x2)} ${f1(y2)}"/>`; };
const ring = (x, y, rx = 18, ry = 15) => `<path class="pen" d="M${f1(x - rx)} ${f1(y + 1)}c${f1(rx * 0.07)} ${f1(-ry * 1.36)} ${f1(rx * 2.04)} ${f1(-ry * 1.36)} ${f1(rx * 1.96)} ${f1(ry * 0.07)}s${f1(-rx * 2.04)} ${f1(ry * 1.28)} ${f1(-rx * 1.92)} ${f1(-ry * 0.2)}"/>`;
const hand = (x, y, text, anchor = 'middle') => `<text class="hand" x="${f1(x)}" y="${f1(y)}" text-anchor="${anchor}">${text}</text>`;
/** Redraws when the page changes width, so print keeps its size on any screen. */
const onResize = (element, draw) => { const watch = new ResizeObserver(() => draw()); watch.observe(element); return () => watch.disconnect(); };

const HATCH = '<defs><pattern id="tl-hatch" width="8" height="8" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><path d="M0 0V8"/></pattern></defs>';

/** A compass card, north up, its ticks just inside `r`. */
function card(r) {
  let out = '';
  for (let deg = 0; deg < 360; deg += 5) out += `<path d="M${polar(deg, r)}L${polar(deg, r - (deg % 30 ? deg % 10 ? 6 : 10 : 14))}"/>`;
  let numbers = '';
  for (let deg = 0; deg < 360; deg += 30) numbers += label(deg, r - 27, { 0: 'N', 90: 'E', 180: 'S', 270: 'W' }[deg] || deg / 10, deg % 90 ? '' : 'class="bold"');
  return `<g class="card"><circle r="${r}"/>${out}</g><g class="nums">${numbers}</g>`;
}

/** Turns `[data-grab]` round the middle of `svg`: `move` gets the bearing it was dragged to, or tapped at on a `[data-tap]`. */
function grab(svg, move) {
  const to = event => { const box = svg.getBoundingClientRect(); move(norm(Math.atan2(event.clientX - box.x - box.width / 2, box.y + box.height / 2 - event.clientY) * 180 / Math.PI)); };
  svg.addEventListener('pointerdown', event => { if (event.target.closest('[data-grab]')) { event.preventDefault(); svg.setPointerCapture(event.pointerId); if (event.target.closest('[data-tap]')) to(event); } });
  svg.addEventListener('pointermove', event => { if (svg.hasPointerCapture(event.pointerId)) to(event); });
}

/** The runways from `runwayPlan`, each end numbered; `chosen` gets its extended centreline. */
function runwayLines(plan, chosen = '', few = false) {
  const placed = [];
  let names = '', approach = '';
  const strips = plan.lines.map(({ id, a, b }) => {
    const ends = id.split('/'), length = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1, unit = [(b[0] - a[0]) / length, (b[1] - a[1]) / length];
    [[ends[0], a, -1], [ends[1], b, 1]].forEach(([name, at, way]) => {
      if (!name || (few && !ends.includes(chosen))) return;
      let out = 15, x, y;
      do { x = at[0] + unit[0] * way * out; y = at[1] + unit[1] * way * out; out += 7; } while (out < 70 && placed.some(other => Math.abs(other[0] - x) < 33 && Math.abs(other[1] - y) < 15));
      placed.push([x, y]);
      if (name === chosen) approach = `<path class="appr" d="M${at.map(n => n.toFixed(1)).join(' ')}l${(unit[0] * way * 62).toFixed(1)} ${(unit[1] * way * 62).toFixed(1)}"/>`;
      names += `<text class="${name === chosen ? 'on' : ''}" x="${x.toFixed(1)}" y="${(y + 4.5).toFixed(1)}" text-anchor="middle">${esc(name)}</text>`;
    });
    return `<path class="rwy ${ends.includes(chosen) && chosen ? 'on' : ''}" d="M${a.map(n => n.toFixed(1)).join(' ')}L${b.map(n => n.toFixed(1)).join(' ')}"/>`;
  }).join('');
  return `<g class="field">${approach}${strips}${names}</g>`;
}

/* ── descent: the path on graph paper ────────────────────────────────────── */

function descent(host, ctx) {
  const { points, cumulative, totalNm } = routeDistances(loadRoute());
  const last = points.length - 1;
  const fixes = points.map((point, index) => ({ id: point.id, index, left: totalNm - cumulative[index] }));
  const state = { cruise: Number(ctx.plan()?.ofp?.flight?.cruiseFt) || 35000, target: Math.round(((points[last]?.elev || 0) + 3000) / 500) * 500, gs: 280, decel: 10, over: last };
  const crossings = fixes.slice(1).filter(fix => fix.left < 250).slice(-14).reverse();
  host.innerHTML = `<article class="tl-page"><div class="tl-fma" data-out></div><div class="tl-panel is-five">${setter('Cruise altitude', 'cruise', state.cruise, 'ft', 1000)}${setter('Cross at', 'target', state.target, 'ft', 500)}
      ${crossings.length ? `<div class="tl-set"><div><label for="tl-over">Crossing point</label></div><select class="e-select" id="tl-over" data-k="over">${crossings.map(fix => `<option value="${fix.index}">${esc(fix.id)}${fix.index === last ? '' : `, ${fmtNum(fix.left)} nm`}</option>`).join('')}</select></div>` : ''}
      ${setter('Groundspeed', 'gs', state.gs, 'kt', 10, { min: 60 })}${chooser('Miles to slow down', 'decel', [[0, 'None'], [10, '10'], [15, '15']], 10)}</div>
    <svg class="tl-fig tl-vsd" tabindex="0" role="slider" aria-label="Distance to go" aria-valuemin="0"></svg>
    <div class="tl-gates" data-gates></div></article>`;
  const [out, svg, gates] = ['[data-out]', '.tl-vsd', '[data-gates]'].map(selector => host.querySelector(selector));
  let live = null, probe = null, scale = null;

  function draw() {
    if (![state.cruise, state.target, state.gs].every(Number.isFinite) || state.gs < 60) { out.innerHTML = unset; return; }
    const { cruise, target, gs, decel } = state;
    const W = Math.max(300, svg.clientWidth), H = Math.max(200, svg.clientHeight), narrow = W < 560;
    const tod = todDistance(cruise, target, decel), end = fixes[state.over], name = end ? esc(end.id) : 'the crossing point';
    const ideal = d => profileAlt(d, cruise, target, decel);
    const level = ft => (ft >= 18000 ? `FL${String(Math.round(ft / 100)).padStart(3, '0')}` : fmtNum(Math.round(ft / 100) * 100));
    let to = null;
    if (live && end) {
      const along = routeProgress(points, live);
      to = Math.max(0, along?.onRoute ? along.remainingNm - end.left : distanceNm(live, points[state.over]));
    }
    const cells = [[end ? `T/D before ${name}` : 'Top of descent', fmtNum(tod), 'nm'], ['Rate for a 3° path', fmtNum(pathVs(gs)), 'ft/min'], ['Time down', Math.round((tod - decel) / gs * 60), 'min']];
    let off = 0;
    if (to != null) {
      off = Math.round((live.alt - ideal(to)) / 10) * 10;
      const need = Math.round(Math.max(0, live.alt - target) / (Math.max(1, to - decel) / Math.max(60, live.gs || gs) * 60) / 50) * 50;
      if (to > tod) cells.unshift(['Start down in', fmtNum(to - tod), 'nm', 'is-now']);
      else cells.unshift(['Vertical path', Math.abs(off) <= 300 ? 'On path' : fmtNum(Math.abs(off)), Math.abs(off) <= 300 ? '' : off > 0 ? 'ft high' : 'ft low', Math.abs(off) <= 300 ? 'is-ok' : 'is-warn'], need > 6000 ? [`Rate to make ${level(target)}`, 'Too steep', '', 'is-warn'] : [`Rate to make ${level(target)}`, fmtNum(need), 'ft/min']);
    }
    out.innerHTML = strip(end ? name : 'Descent', end ? `Crossing at ${level(target)}` : '', cells.slice(0, 4));

    // Distance to go runs right to left, as on a vertical display.
    const L = 66, R = to != null && to <= tod ? 60 : 22, T = 44, B = 46;
    const maxD = Math.ceil(Math.max(tod * 1.22, to != null ? Math.min(to + 10, tod * 2) : 0, 30) / 10) * 10, maxA = Math.max(cruise, to != null ? live.alt : 0) * 1.1;
    const x = d => W - R - d / maxD * (W - L - R), y = a => H - B - a / maxA * (H - T - B), p = (d, a) => `${x(d).toFixed(1)} ${y(a).toFixed(1)}`;
    scale = { L, R, W, maxD };
    const stepA = maxA > 24000 ? 10000 : maxA > 9000 ? 5000 : 1000;
    // The squares of the paper, never finer than the eye can count.
    const square = (sizes, most, length) => sizes.find(size => size / most * length >= 7) || sizes.at(-1);
    const fineD = square([1, 2, 5, 10], maxD, W - L - R), fineA = square([100, 200, 500, 1000, 2000], maxA, H - T - B), every10 = [10, 20, 50, 100].find(size => size / maxD * (W - L - R) >= 62);
    let fine = '', bold = '', numbers = '';
    for (let d = 0; d <= maxD; d += fineD) { const line = `M${f1(x(d))} ${T}V${H - B}`; if (d % (fineD * 5)) fine += line; else bold += line; if (d && !(d % every10) && x(d) > L + 26) numbers += `<text class="halo" x="${f1(x(d))}" y="${H - B - 6}" text-anchor="middle">${d} nm</text>`; }
    for (let a = 0; a < maxA; a += fineA) { const line = `M${L} ${f1(y(a))}H${W - R}`; if (a % (fineA * 5)) fine += line; else bold += line; }
    for (let a = 0; a < maxA; a += stepA) numbers += `<text x="${L - 9}" y="${f1(y(a) + 5)}" text-anchor="end">${a >= 18000 ? a / 100 : fmtNum(a)}</text>`;
    // The plan's own fixes on the path, with the height to be at over each.
    let taken = Infinity;
    const marks = end ? fixes.filter(fix => fix.left >= end.left && fix.left - end.left <= maxD).reverse().map(fix => {
      const d = fix.left - end.left, at = x(d);
      const room = taken - at > (narrow ? 58 : 66) && at > L + 22;
      if (room) taken = at;
      return `<path class="fix" d="M${p(d, ideal(d))}m0-6 6 6-6 6-6-6z"/>${room ? `<path class="drop" d="M${at.toFixed(1)} ${(y(ideal(d)) + 9).toFixed(1)}V${H - B}"/><text class="bold" x="${Math.min(at, W - 26).toFixed(1)}" y="${H - B + 18}" text-anchor="middle">${esc(fix.id)}</text>${hand(Math.min(at, W - 30), H - 8, level(ideal(d)))}` : ''}`;
    }).join('') : '';
    const slow = target < 10000 && cruise > 10000 ? `<path class="speed" d="M${L} ${y(10000).toFixed(1)}H${W - R}"/><text class="bold halo" x="${L + 8}" y="${(y(10000) - 7).toFixed(1)}">250 kt below 10,000</text>` : '';
    const at = probe ?? (to != null ? null : tod * 0.6);
    const flag = Math.min(W - R - 64, Math.max(L + 64, x(at ?? 0)));
    const cursor = at == null ? '' : `<g class="probe"><path d="M${x(at).toFixed(1)} ${T}V${H - B}"/><circle cx="${x(at).toFixed(1)}" cy="${y(ideal(at)).toFixed(1)}" r="6"/><rect x="${(flag - 62).toFixed(1)}" y="3" width="124" height="25"/><text x="${flag.toFixed(1)}" y="20.5" text-anchor="middle">${fmtNum(at)} nm, ${level(ideal(at))}</text></g>`;
    // Where the aircraft will be in two minutes at this rate.
    const ahead = to == null ? 0 : Math.max(0, to - live.gs / 30);
    const plane = to == null ? '' : `<path class="trend" d="M${p(Math.min(to, maxD), live.alt)}L${p(Math.min(ahead, maxD), Math.max(0, live.alt + (live.vs || 0) * 2))}"/><path class="own" d="M${p(Math.min(to, maxD), live.alt)}m12 0-20-8 4 8-4 8z"/>`;
    const dots = to != null && to <= tod ? `<g class="dev"><path d="M${W - 34} ${H / 2 - 82}v164"/>${[-80, -40, 0, 40, 80].map(n => (n ? `<circle cx="${W - 34}" cy="${H / 2 + n}" r="3.5"/>` : `<path d="M${W - 44} ${H / 2}h20"/>`)).join('')}<path class="bug" d="M${W - 34} ${(H / 2 + Math.max(-80, Math.min(80, off / 1000 * 80))).toFixed(1)}m0-9 8 9-8 9-8-9z"/><text x="${W - 34}" y="${H / 2 - 92}" text-anchor="middle">+1,000</text></g>` : '';
    svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
    svg.innerHTML = `<path class="fine" d="${fine}"/><path class="bold" d="${bold}"/>${slow}<path class="axis" d="M${L} ${T}V${H - B}H${W - R}"/>${numbers}
      <path class="level" d="M${p(maxD, cruise)}H${f1(x(tod))}"/>${stroke(x(tod), y(cruise), x(decel), y(target))}<path class="pen" d="M${p(decel, target)}H${f1(x(0))}"/>
      ${marks}${ring(x(tod), y(cruise), 8, 8)}${hand(x(tod) + 13, y(cruise) - 7, `T/D, ${fmtNum(tod)} nm`, 'start')}${dots}${plane}${cursor}`;
    svg.setAttribute('aria-valuemax', maxD);
    svg.setAttribute('aria-valuenow', Math.round(at ?? to));
    svg.setAttribute('aria-valuetext', `${fmtNum(at ?? to)} miles to go, be at ${fmtFt(ideal(at ?? to))}`);

    const every = [5, 10, 15, 20, 25, 30, 40].find(size => tod / size <= 8) || 50;
    let list = '';
    for (let d = Math.floor(tod / every) * every; d >= 0; d -= every) list += `<div class="${to != null && to <= d + every && to > d ? 'is-next' : ''}"><dt>${d} nm</dt><dd>${level(ideal(d))}</dd></div>`;
    gates.innerHTML = `<h3>Be at</h3><dl>${list}</dl>`;
  }
  const look = value => { probe = Math.min(scale.maxD, Math.max(0, Math.round(value))); draw(); };
  const place = event => { const box = svg.getBoundingClientRect(); look((scale.W - scale.R - (event.clientX - box.x)) / (scale.W - scale.L - scale.R) * scale.maxD); };
  svg.addEventListener('pointerdown', event => { svg.setPointerCapture(event.pointerId); place(event); });
  svg.addEventListener('pointermove', event => { if (svg.hasPointerCapture(event.pointerId)) place(event); });
  svg.addEventListener('keydown', event => {
    const by = { ArrowLeft: 1, ArrowUp: 1, ArrowRight: -1, ArrowDown: -1, PageUp: 10, PageDown: -10 }[event.key];
    if (by) { event.preventDefault(); look(Number(svg.getAttribute('aria-valuenow')) + by); }
    if (event.key === 'Escape' && live) { probe = null; draw(); }
  });
  const windows = panel(host, state, draw);
  const unwatch = onResize(svg, draw);
  const stop = onLive(next => {
    live = liveTelemetry(next);
    if (live && !Number.isFinite(live.lat)) live = null;
    if (live?.gs > 60) windows.follow('gs', live.gs);
    draw();
  });
  return () => { stop(); unwatch(); };
}

/* ── holding: the entry diagram, with the entry in pen ──────────────────── */

// Highest holding speeds, in knots indicated: FAA AIM 5-3-8 and ICAO Doc 8168.
const HOLD_SPEEDS = [['FAA', [['to 6,000 ft', 200], ['to 14,000 ft', 230], ['above', 265]]], ['ICAO', [['to 14,000 ft', 230], ['to FL200', 240], ['to FL340', 265]]]];

function holding(host) {
  const state = { course: 90, right: 1, heading: 180, windFrom: 270, windKt: 0, tas: 220, leg: 60 };
  host.innerHTML = `<article class="tl-page"><div class="tl-fma" data-strip></div><div class="tl-panel">${setter('Inbound course', 'course', 90, '°', 5, { wrap: true })}${chooser('Turns', 'right', [[0, 'Left'], [1, 'Right']], 1)}${setter('Your heading', 'heading', 180, '°', 5, { wrap: true })}${setter('True airspeed', 'tas', 220, 'kt', 5, { min: 80 })}
      ${setter('Wind from', 'windFrom', 270, '°', 10, { wrap: true })}${setter('Wind speed', 'windKt', 0, 'kt', 5)}${chooser('Inbound leg', 'leg', [[60, '1 min'], [90, '1½ min']], 60)}</div>
    <div class="tl-cols"><div><svg class="tl-fig tl-round" viewBox="-205 -205 410 410" role="img"><g data-draw></g><g data-grab><circle cy="-166" r="30" fill="transparent"/><path class="own" transform="translate(0 -160) rotate(180) scale(.86)" d="${PLANE}"/></g></svg></div>
      <div><section class="tl-how" data-how></section><section class="tl-ref"><h3>Highest holding speed, indicated</h3><table class="tl-tab">${HOLD_SPEEDS.map(([who, rows]) => `<tbody>${rows.map(([band, kt], index) => `<tr>${index ? '' : `<th rowspan="${rows.length}">${who}</th>`}<td>${band}</td><td>${kt} kt</td></tr>`).join('')}</tbody>`).join('')}</table></section></div></div></article>`;
  const svg = host.querySelector('.tl-round'), how = host.querySelector('[data-how]'), head = host.querySelector('[data-strip]');

  function draw() {
    if (!Object.values(state).every(Number.isFinite)) { head.innerHTML = unset; return; }
    const { course } = state, right = Boolean(state.right), side = right ? 1 : -1, [turn, away] = right ? ['right', 'left'] : ['left', 'right'];
    const entry = holdingEntry(course, state.heading, right);
    const wind = holdingWind(course, state.windFrom, state.windKt, state.tas, state.leg);
    const [outbound, inbound, first] = [heading(wind.outboundHdg), heading(wind.inboundHdg), heading(course + 180 - (entry === 'teardrop' ? 30 * side : 0))];
    const steps = {
      direct: [`Cross the fix and turn ${turn} to ${outbound}°`, `Fly outbound for ${minutes(wind.outSec)}`, `Turn ${turn} to ${inbound}° inbound`],
      teardrop: [`Cross the fix and fly ${first}°`, `Hold it for ${minutes(state.leg)}`, `Turn ${turn} onto the ${heading(course)}° inbound course`],
      parallel: [`Cross the fix and fly ${first}°`, `Hold it for ${minutes(state.leg)}`, `Turn ${away}, back to the fix`],
    }[entry];
    head.innerHTML = strip(`${entry[0].toUpperCase() + entry.slice(1)} entry`, `${right ? 'Right' : 'Left'} turns, inbound ${heading(course)}°`, [['Outbound heading', `${outbound}°`], ['Outbound time', minutes(wind.outSec)], ['Inbound heading', `${inbound}°`]]);
    how.innerHTML = `<h3>Fly it</h3><ol>${steps.map(step => `<li>${step}</li>`).join('')}</ol><button class="e-btn" type="button" data-time="${wind.outSec}"></button>`;
    count();

    // Drawn with the inbound leg up to the fix at 0,0, then turned to its course.
    const r = 32, leg = 84, over = right ? 1 : 0, arc = `A${r} ${r} 0`;
    const flown = {
      direct: `M0 0${arc} 0 ${over} ${2 * r * side} 0V${leg}`,
      teardrop: `M0 0L${2 * r * side} ${leg + 26}${arc} 1 ${over} 0 ${leg}V9`,
      parallel: `M0 0Q${-13 * side} 8 ${-13 * side} 26V${leg}${arc} 1 ${1 - over} ${45 * side} ${leg - 19}L${5 * side} 8`,
    }[entry];
    // The sectors an aircraft can come from, as angles round from the inbound course.
    const sector = (name, from, to, middle) => {
      const [a, b] = right ? [from, to] : [-to, -from], on = name === entry;
      return `<path class="sector ${on ? 'on' : ''}" d="M0 0L${polar(course + a, 138)}A138 138 0 ${to - from > 180 ? 1 : 0} 1 ${polar(course + b, 138)}Z"/>${label(course + middle * side, 112, name[0].toUpperCase() + name.slice(1), `class="${on ? 'on' : ''} halo"`)}`;
    };
    const [ix, iy] = [-24 * side, leg * 0.62].map(Number), spot = (x, y) => { const t = rad(course); return `x="${(x * Math.cos(t) - y * Math.sin(t)).toFixed(1)}" y="${(x * Math.sin(t) + y * Math.cos(t) + 5).toFixed(1)}"`; };
    svg.querySelector('[data-draw]').innerHTML = `${card(186)}${sector('parallel', 0, 110, 58)}${sector('direct', 110, 290, 232)}${sector('teardrop', 290, 360, 325)}
      <g transform="rotate(${course})"><path class="hold" d="M0 0${arc} 0 ${over} ${2 * r * side} 0V${leg}${arc} 0 ${over} 0 ${leg}Z"/><path class="inb" d="M0 ${leg}V8m-7 ${leg / 2 - 4} 7-11 7 11"/><path class="pen flown" d="${flown}"/></g>
      <path class="pen dash come" d="M${polar(state.heading + 180, 140)}L0 0"/><path class="fixmark" d="M0-10 9 6H-9z"/><text class="mag halo" ${spot(ix, iy)} text-anchor="middle">${heading(course)}°</text>
      ${state.windKt > 0 ? `<g transform="rotate(${state.windFrom})"><path class="pen" d="M0-203v24m-7-9Q-3-184 0-178 3-184 7-188"/></g>` : ''}`;
    svg.querySelector('[data-grab]').setAttribute('transform', `rotate(${state.heading + 180})`);
    svg.setAttribute('aria-label', `The hold, north up. Inbound ${heading(course)} degrees, ${turn} turns, ${entry} entry from heading ${heading(state.heading)}.`);
  }
  function count() {
    const key = how.querySelector('[data-time]');
    if (key) key.textContent = timer.end ? `${minutes(Math.ceil((timer.end - Date.now()) / 1000))} left, stop` : `Time the outbound leg, ${minutes(Number(key.dataset.time))}`;
  }
  how.addEventListener('click', event => {
    const key = event.target.closest('[data-time]');
    if (!key) return;
    if (timer.end) countdown({ end: null, left: timer.total }); else startCountdown(Number(key.dataset.time));
    count();
  });
  const windows = panel(host, state, draw);
  grab(svg, bearing => windows.set('heading', Math.round(norm(bearing + 180)) || 360));
  draw();
  const interval = setInterval(count, 250);
  const stop = onLive(next => {
    const live = liveTelemetry(next);
    if (!live) return;
    windows.follow('heading', live.hdgMag ?? live.hdg);
    if (live.tas > 80) windows.follow('tas', live.tas);
    if (live.windSpd != null && live.windDir != null) { windows.follow('windFrom', live.windDir); windows.follow('windKt', live.windSpd); }
    draw();
  });
  return () => { stop(); clearInterval(interval); };
}

/* ── crosswind: the component chart, worked in pen ───────────────────── */

const LIMIT_KEY = 'stratos.store.xwlimit';

/** The manual's crosswind component chart, `W` wide, worked for a wind `off` degrees from the runway. */
function componentChart(W, tall, { limit, kt, gust, off, row }) {
  const tail = off > 90, angle = tail ? 180 - off : off; // a tailwind is read on the same chart, its angles counted from the tail
  const top = Math.max(40, Math.ceil(Math.max(kt || 0, gust || 0, limit + 3) / 10) * 10), most = top * 1.05;
  const ox = W < 420 ? 66 : 78, k = Math.min((W - ox - 14) / most, tall / most), oy = 38 + most * k, end = ox + most * k, H = oy + 64;
  const X = v => ox + v * k, Y = v => oy - v * k, at = (v, deg) => [X(v * Math.sin(rad(deg))), Y(v * Math.cos(rad(deg)))];
  const size = k > 4 ? 1 : k > 2 ? 2 : 5;
  let fine = '', bold = '', print = '';
  for (let v = 0; v <= most; v += size) { const line = `M${f1(X(v))} ${f1(oy)}V${f1(Y(most))}M${ox} ${f1(Y(v))}H${f1(end)}`; if (v % 10) fine += line; else bold += line; }
  for (let v = 10; v <= top; v += 10) {
    const [x, y] = at(v, v === 10 ? 65 : 45);
    bold += `M${ox} ${f1(Y(v))}A${f1(v * k)} ${f1(v * k)} 0 0 1 ${f1(X(v))} ${f1(oy)}`;
    print += `<text x="${f1(X(v))}" y="${f1(oy + 20)}" text-anchor="middle">${v}</text><text x="${ox - 9}" y="${f1(Y(v) + 5)}" text-anchor="end">${v}</text>${top > 60 && v % 20 ? '' : `<text class="halo" x="${f1(x)}" y="${f1(y + 5)}" text-anchor="middle">${v} kt</text>`}`;
  }
  let rays = '';
  for (let deg = 10; deg < 90; deg += 10) { const [x, y] = at(top, deg), [tx, ty] = at(top * 1.043, deg); rays += `M${ox} ${f1(oy)}L${f1(x)} ${f1(y)}`; print += `<text class="halo" x="${f1(tx)}" y="${f1(ty + 5)}" text-anchor="middle">${tail ? 180 - deg : deg}°</text>`; }
  const wall = X(limit), left = wall - ox > 84;
  let pen = '';
  if (kt > 0) {
    const peak = gust || kt, [sx, sy] = at(kt, angle), [gx, gy] = at(peak, angle), foot = oy + 45, room = gx + 84 < end;
    pen = `${stroke(ox, oy, gx, gy)}${stroke(sx, sy, sx, oy + 30)}${stroke(sx, sy, ox - 28, sy)}${ring(sx, sy, 5.5, 5.5)}${ring(sx, foot, 17, 15)}${hand(sx, foot + 8, Math.abs(row.crosswindKt))}${ring(ox - 46, sy, 18, 15)}${hand(ox - 46, sy + 8, Math.abs(row.headwindKt))}`;
    if (gust) pen += `${stroke(gx, gy, gx, oy + 30, 'dash')}${ring(gx, gy, 5.5, 5.5)}${hand(gx + (room ? 12 : -12), gy - 8, W < 420 ? gust : `${gust} gust`, room ? 'start' : 'end')}${hand(Math.min(end - 4, Math.max(gx, sx + 34)), foot + 8, Math.abs(row.gustCrosswindKt))}`;
  }
  return { H, body: `${HATCH}
    <path class="fine" d="${fine}"/><path class="bold" d="${bold}${rays}"/><path class="veil" d="M${f1(wall)} ${f1(oy)}V${f1(Y(most))}H${f1(end)}V${f1(oy)}z"/><path class="shut" d="M${f1(wall)} ${f1(oy)}V${f1(Y(most))}H${f1(end)}V${f1(oy)}z"/><path class="wall" d="M${f1(wall)} ${f1(oy)}V${f1(Y(most))}"/><path class="axis" d="M${ox} ${f1(Y(most))}V${f1(oy)}H${f1(end)}"/>
    <text class="bold" x="${ox}" y="20">${tail ? 'Tailwind' : 'Headwind'} up, crosswind along, in knots</text>${print}<text class="bold halo" x="${f1(wall + (left ? -8 : 8))}" y="${f1(Y(most) + 21)}" text-anchor="${left ? 'end' : 'start'}">Your limit</text>${pen}` };
}

function crosswind(host, ctx) {
  const ofp = ctx.plan()?.ofp;
  let icao = String(ctx.params.get('icao') || ofp?.destination?.icao || '').toUpperCase();
  const state = { dir: NaN, kt: NaN, gust: NaN, limit: Number(localStorage.getItem(LIMIT_KEY)) || 35 };
  let plan = { lines: [] }, metar = '', place = null, loading = false, chosen = '';
  host.innerHTML = `<div data-find></div><article class="tl-page"><div class="tl-fma" data-strip></div><div class="tl-panel">${setter('Wind from', 'dir', NaN, '°', 10, { wrap: true })}${setter('Speed', 'kt', NaN, 'kt', 1)}${setter('Gusting', 'gust', NaN, 'kt', 1, { hint: 'None' })}${setter('Your crosswind limit', 'limit', state.limit, 'kt', 1, { min: 5 })}</div>
    <div class="tl-cols"><div><svg class="tl-fig tl-comp" role="img"></svg></div>
      <div><div class="tl-field"><svg class="tl-fig tl-rose" viewBox="-70 -70 140 140" aria-hidden="true"><g data-draw></g><circle data-grab data-tap r="69" fill="transparent"/></svg><svg class="tl-fig" data-plan role="img"></svg></div><div data-out></div></div></div><p class="tl-metar" data-metar hidden></p></article>`;
  const [head, chart, rose, field, out, report] = ['[data-strip]', '.tl-comp', '.tl-rose', '[data-plan]', '[data-out]', '[data-metar]'].map(selector => host.querySelector(selector));
  const planned = () => [ofp?.destination, ofp?.origin].find(airport => airport?.icao === icao)?.rwy || '';

  function draw() {
    const { dir, kt, limit } = state, gust = state.gust > kt ? state.gust : null, known = Number.isFinite(dir) && Number.isFinite(kt);
    const rows = runwayWinds(plan.lines, Number.isFinite(dir) ? dir : 0, Number.isFinite(kt) ? kt : 0, gust);
    // A variable wind may be all across.
    if (!Number.isFinite(dir)) for (const end of rows) Object.assign(end, { headwindKt: 0, crosswindKt: kt, gustCrosswindKt: gust ?? kt });
    const row = rows.find(end => end.id === chosen) || rows.find(end => end.id === planned()) || rows[0], ready = Number.isFinite(kt) && Number.isFinite(limit);
    const across = row ? Math.abs(row.gustCrosswindKt) : 0, side = row?.crosswindKt >= 0 ? 'right' : 'left';
    const both = (end, mark = ', gusts ') => { const [low, top] = [end.crosswindKt, end.gustCrosswindKt].map(Math.abs); return top > low ? `${low}${mark}${top}` : low; };
    const off = row && Number.isFinite(dir) ? Math.abs(norm(dir - row.course + 180) - 180) : 90, share = Math.sin(rad(off));

    head.innerHTML = strip(icao ? `${esc(icao)}${row ? ` ${esc(row.id)}` : ''}` : 'No airport', esc(place?.name || ''), row && ready ? [
      [row.headwindKt < 0 ? 'Tailwind' : 'Headwind', Math.abs(row.headwindKt), 'kt', row.headwindKt < 0 ? 'is-warn' : ''],
      [Number.isFinite(dir) ? row.crosswindKt || across ? `Crosswind from the ${side}` : 'Crosswind' : 'Crosswind, wind variable', both(row, 'G'), 'kt', across > limit ? 'is-bad' : across > limit * 0.8 ? 'is-warn' : ''],
      share > 0.05 ? ['At your limit in', Math.round(limit / share), 'kt of wind'] : null] : []);
    const W = Math.max(280, chart.clientWidth), sheet = componentChart(W, Math.max(300, Math.min(470, innerHeight - 440)), { limit: limit >= 5 ? limit : 35, kt: row && ready ? kt : 0, gust, off, row });
    chart.setAttribute('viewBox', `0 0 ${W} ${f1(sheet.H)}`);
    chart.style.height = `${f1(sheet.H)}px`;
    chart.innerHTML = sheet.body;
    chart.setAttribute('aria-label', row && ready ? `Runway ${row.id}: ${Math.abs(row.headwindKt)} knots ${row.headwindKt < 0 ? 'tailwind' : 'headwind'}, ${Math.abs(row.crosswindKt)} across from the ${side}${gust ? `, gusting ${across}` : ''}, limit ${limit}` : 'Crosswind component chart');
    let ticks = '';
    for (let deg = 0; deg < 360; deg += 10) ticks += `<path d="M${polar(deg, 66)}L${polar(deg, deg % 30 ? 61 : 57)}"/>`;
    rose.querySelector('[data-draw]').innerHTML = `<g class="card"><circle r="66"/>${ticks}</g>${label(0, 40, 'N', 'class="bold"')}${known && kt > 0 ? `<path class="pen" transform="rotate(${dir})" d="M0-52Q1.5-10 0 36M-10 22Q-4 28 0 37 5 28 9 21"/>` : ''}`;
    const wide = Math.max(150, field.clientWidth) / 2;
    field.setAttribute('viewBox', `${-wide} -78 ${wide * 2} 156`);
    field.innerHTML = rows.length ? runwayLines(runwayPlan(place, wide - 46, 50), row.id, wide < 150 && rows.length > 4) : '';
    field.setAttribute('aria-label', row ? `${icao} runways, north up. Runway ${row.id} chosen.` : 'No runways to show');
    report.hidden = !metar;
    report.textContent = metar;
    if (loading) { out.innerHTML = '<div class="e-loading"><i></i>Reading the METAR…</div>'; return; }
    if (!row) { out.innerHTML = `<div class="e-empty"><b>${icao ? `No runways listed for ${esc(icao)}` : 'Choose an airport'}</b><p>Its runways and its wind are filled in for you.</p></div>`; return; }
    if (!Number.isFinite(kt)) { out.innerHTML = `<div class="e-empty"><b>No wind yet</b><p>${esc(icao)} has no current METAR. Write in the wind the tower gave you.</p></div>`; return; }
    out.innerHTML = `<div class="tl-ends" role="group" aria-label="Runway"><p aria-hidden="true"><span>Runway</span><span>Length</span><span>Along</span><span>Across</span></p>${rows.map(end => {
      const worst = Math.abs(end.gustCrosswindKt);
      return `<button type="button" data-end="${esc(end.id)}" aria-pressed="${end === row}"><b>${esc(end.id)}</b><span>${end.lengthFt ? esc(fmtFt(end.lengthFt)) : '––'}${end.id === planned() ? ' <i>planned</i>' : ''}</span><span class="${end.headwindKt < 0 ? 'is-warn' : ''}">${Math.abs(end.headwindKt)} ${end.headwindKt < 0 ? 'tail' : 'head'}</span><span class="${worst > limit ? 'is-bad' : ''}">${both(end)}${worst > limit ? ' <i>over limit</i>' : ''}</span></button>`;
    }).join('')}</div>${plan.exact ? '' : '<p class="tl-note">Drawn from the runway numbers, which are magnetic; METAR winds are true. Expect a few degrees of difference.</p>'}`;
  }

  const boxes = panel(host, state, () => {
    if (state.limit >= 5) try { localStorage.setItem(LIMIT_KEY, String(state.limit)); } catch (_) { /* private mode */ }
    draw();
  });
  async function load() {
    if (!icao) { draw(); return; }
    const wanted = icao;
    loading = true;
    draw();
    const [airport, weather] = await Promise.all([airportByCode(icao).catch(() => null), weatherFor(icao).catch(() => null)]);
    if (wanted !== icao || !host.isConnected) return;
    loading = false;
    chosen = '';
    plan = runwayPlan(airport);
    place = airport;
    metar = weather?.metar || '';
    const wind = metar ? parseMetar(metar)?.wind : null;
    for (const [key, value] of [['dir', wind?.direction], ['kt', wind?.speedKt], ['gust', wind?.gustKt]]) { boxes.take(key, false); boxes.put(key, value ?? NaN); }
    draw();
  }
  out.addEventListener('click', event => {
    const key = event.target.closest('[data-end]');
    if (key) { chosen = key.dataset.end; draw(); out.querySelector(`[data-end="${CSS.escape(chosen)}"]`)?.focus(); }
  });
  grab(rose, bearing => boxes.set('dir', Math.round(bearing / 5) * 5 % 360 || 360));
  airportPicker(host.querySelector('[data-find]'), { value: icao, ofp, onPick: code => { icao = code; load(); } });
  const stop = onResize(chart.parentElement, draw);
  load();
  return stop;
}

/* ── converter: two rules that slide together ────────────────────────── */

// `span` is how much of the first unit the tape shows.
const PAIRS = [
  ['QNH', { a: 'hPa', b: 'inHg', f: 0.02953, digits: [0, 2], span: 40 }],
  ['Weight', { a: 'kg', b: 'lb', f: 2.20462, span: 4000 }],
  ['Temperature', { a: '°C', b: '°F', to: c => c * 9 / 5 + 32, from: f => (f - 32) * 5 / 9, digits: [0, 0], span: 40, below: true }],
  ['Altitude', { a: 'ft', b: 'm', f: 0.3048, span: 4000 }],
  ['Wind', { a: 'kt', b: 'm/s', f: 0.514444, digits: [0, 1], span: 40 }],
  ['Visibility', { a: 'mi', b: 'm', f: 1609.344, digits: [2, 0], span: 3 }],
  ['Distance', { a: 'nm', b: 'km', f: 1.852, digits: [1, 1], span: 80 }],
  ['Statute miles', { a: 'nm', b: 'mi', f: 1.15078, digits: [1, 1], span: 80 }],
  ['Speed', { a: 'kt', b: 'km/h', f: 1.852, span: 80 }],
  ['Climb rate', { a: 'ft/min', b: 'm/s', f: 0.00508, digits: [0, 1], span: 2000 }],
  ['Fuel volume', { a: 'L', b: 'US gal', f: 0.264172, digits: [0, 0], span: 4000 }],
];

function converter(host, ctx) {
  const ofp = ctx.plan()?.ofp;
  const block = Number(ofp?.fuel?.block) || 0;
  // The numbers of this flight where there are any, so no rule starts empty.
  const values = [1013, Math.round(block ? (ofp.units === 'lb' ? block / 2.20462 : block) : 10000), 15, Number(ofp?.flight?.cruiseFt) || 35000, 20, 1, 100, 100, 250, 1500, 10000];
  let current = 0, across = 320;
  const show = (value, digits = 0) => (Number.isFinite(value) ? String(Math.round(value * 10 ** digits) / 10 ** digits) : '');
  const cell = (index, side, unit) => `<span class="tl-num"><input data-side="${side}" inputmode="decimal" autocomplete="off" aria-label="${PAIRS[index][0]}, ${unit}"><i>${unit}</i></span>`;
  host.innerHTML = `<article class="tl-page"><div class="tl-fma" data-strip></div><div class="tl-conv"><div><svg class="tl-fig" aria-hidden="true"></svg></div>
    <div><div class="tl-pairs">${PAIRS.map(([name, pair], index) => `<div data-i="${index}"><button type="button">${name}</button>${cell(index, 'a', pair.a)}${cell(index, 'b', pair.b)}</div>`).join('')}</div>
      <section class="tl-lift"><h3>Fuel uplift</h3><div><span class="tl-num"><input data-lit inputmode="decimal" aria-label="Litres on the fuel slip" placeholder="Fuel slip"><i>L</i></span><b>×</b><span class="tl-num"><input data-dens value="0.80" inputmode="decimal" aria-label="Density"><i>kg/L</i></span><b>=</b><output aria-live="polite">––</output></div></section></div></div></article>`;
  const svg = host.querySelector('.tl-fig'), head = host.querySelector('[data-strip]'), rows = [...host.querySelectorAll('[data-i]')];
  const read = input => parseFloat(input.value.replace(',', '.'));

  /** One rule: its unit's own round numbers, placed by what they are in the first unit. */
  function tape(pair, forward, value, x, way, room) {
    const near = forward ? value : convert(pair, value), edge = delta => (forward ? value + delta : convert(pair, value + delta));
    const [from, to] = [edge(-pair.span * room), edge(pair.span * room)], power = 10 ** Math.floor(Math.log10((to - from) / room / 12));
    const step = [1, 2, 5, 10].map(n => n * power).find(size => size >= (to - from) / room / 12), parts = Math.round(step / power) === 2 ? 4 : 5;
    let out = '';
    for (let n = Math.ceil(from / step * parts); n <= to / step * parts; n += 1) {
      const mark = n * step / parts, y = 235 - ((forward ? mark : convert(pair, mark, false)) - value) / pair.span * 470;
      if (mark < 0 && !pair.below) continue;
      out += `<path d="M${x} ${y.toFixed(1)}h${way * (n % parts ? 8 : 15)}"/>`;
      if (n % parts === 0 && Math.abs(y - 235) > 34) out += `<text x="${x + way * 24}" y="${(y + 6).toFixed(1)}" text-anchor="${way < 0 ? 'end' : 'start'}">${Number(mark.toPrecision(6)).toLocaleString('en-US')}</text>`;
    }
    return `<g class="scale">${out}</g>${ring(x + way * 78, 235, 50, 22)}${hand(x + way * 78, 244, said(near, pair, forward ? 0 : 1))}`;
  }
  const said = (value, pair, side) => { const digits = (pair.digits || [0, 0])[side]; return value.toLocaleString('en-US', { maximumFractionDigits: digits, minimumFractionDigits: digits }); };
  function draw() {
    const [name, pair] = PAIRS[current], value = values[current];
    rows.forEach((row, index) => { row.classList.toggle('on', index === current); row.querySelector('button').setAttribute('aria-pressed', String(index === current)); });
    if (!Number.isFinite(value)) { head.innerHTML = strip(name, 'Write in either side'); return; }
    head.innerHTML = strip(name, 'Drag the rule, or write in either side', [['From', said(value, pair, 0), pair.a], ['Is', said(convert(pair, value), pair, 1), pair.b]]);
    // The two rings need 256 across; more than 320 is only margin.
    across = Math.min(320, Math.max(256, svg.clientWidth));
    const tall = across * (svg.clientHeight / svg.clientWidth || 1.47), top = 235 - tall / 2;
    svg.setAttribute('viewBox', `${160 - across / 2} ${top} ${across} ${tall}`);
    svg.innerHTML = `<path class="axis" d="M160 ${top}V${top + tall}"/>${tape(pair, true, value, 160, -1, tall / 940)}${tape(pair, false, value, 160, 1, tall / 940)}${stroke(132, 235, 188, 235)}<g class="cap" transform="translate(0 ${top})"><path d="M0 0h320v32H0z"/><path class="bold" d="M0 32h320"/><text class="bold" x="74" y="21" text-anchor="middle">${pair.a}</text><text class="bold" x="246" y="21" text-anchor="middle">${pair.b}</text></g>`;
  }
  /** Writes a row's two sides, leaving alone the one being typed in. */
  function fill(index, typed = null) {
    const [, pair] = PAIRS[index], digits = pair.digits || [0, 0];
    rows[index].querySelectorAll('input').forEach((input, side) => { if (input !== typed) input.value = show(side ? convert(pair, values[index]) : values[index], digits[side]); });
  }
  const choose = index => { current = index; draw(); };
  host.addEventListener('input', event => {
    const row = event.target.closest('[data-i]');
    if (row) {
      const index = Number(row.dataset.i), typed = read(event.target);
      values[index] = event.target.dataset.side === 'a' ? typed : convert(PAIRS[index][1], typed, false);
      fill(index, event.target);
      choose(index);
      return;
    }
    const kg = read(host.querySelector('[data-lit]')) * read(host.querySelector('[data-dens]'));
    host.querySelector('output').innerHTML = Number.isFinite(kg) ? `${fmtNum(kg)} <small>kg</small> ${fmtNum(kg * 2.20462)} <small>lb</small>` : '––';
  });
  host.addEventListener('focusin', event => { const row = event.target.closest('[data-i]'); if (row) { choose(Number(row.dataset.i)); if (event.target.matches('input')) event.target.select(); } });
  host.addEventListener('click', event => { const row = event.target.closest('[data-i]'); if (row) choose(Number(row.dataset.i)); });
  let from = null;
  svg.addEventListener('pointerdown', event => { svg.setPointerCapture(event.pointerId); from = { y: event.clientY, value: Number.isFinite(values[current]) ? values[current] : 0 }; });
  svg.addEventListener('pointermove', event => {
    if (!svg.hasPointerCapture(event.pointerId)) return;
    const [, pair] = PAIRS[current], digits = (pair.digits || [0, 0])[0];
    const value = from.value + (event.clientY - from.y) / (svg.clientWidth / across * 470) * pair.span;
    values[current] = Number(show(pair.below ? value : Math.max(0, value), digits));
    fill(current);
    draw();
  });
  PAIRS.forEach((_, index) => fill(index));
  const icao = ofp?.destination?.icao;
  if (icao) weatherFor(icao).then(weather => {
    const decoded = weather?.metar ? parseMetar(weather.metar) : null;
    if (!decoded || !host.isConnected || current || rows[0].contains(document.activeElement)) return;
    if (decoded.altimeter) values[0] = decoded.altimeterUnit === 'inHg' ? decoded.altimeter / 0.02953 : decoded.altimeter;
    if (decoded.temperatureC != null) values[2] = decoded.temperatureC;
    if (decoded.wind) values[4] = decoded.wind.speedKt;
    [0, 2, 4].forEach(index => fill(index));
    draw();
  }).catch(() => { /* the standard day stays */ });
  return onResize(svg, draw);
}

/* ── clocks ──────────────────────────────────────────────────────────── */

const CHRONO_KEY = 'stratos.store.chrono', TIMER_KEY = 'stratos.store.timer';
const stored = (key, start) => { try { return { ...start, ...JSON.parse(localStorage.getItem(key) || '{}') }; } catch (_) { return start; } };
const keep = (key, value) => { try { localStorage.setItem(key, JSON.stringify(value)); } catch (_) { /* private mode */ } };

// The countdown belongs to the EFB, not to the tab: it runs on, and rings, in any app.
let timer = stored(TIMER_KEY, { total: 60000, end: null, left: 60000 });
if (timer.end && timer.end < Date.now()) timer = { ...timer, end: null, left: timer.total };
let alarm = 0, sound = null;
function chime() {
  countdown({ end: null, left: 0 });
  navigator.vibrate?.([200, 120, 200]);
  if (!sound) return;
  for (const [index, pitch] of [880, 660, 880, 660].entries()) {
    const tone = sound.createOscillator(), level = sound.createGain(), at = sound.currentTime + index * 0.28;
    tone.frequency.value = pitch;
    level.gain.setValueAtTime(0.0001, at);
    level.gain.exponentialRampToValueAtTime(0.22, at + 0.02);
    level.gain.exponentialRampToValueAtTime(0.0001, at + 0.26);
    tone.connect(level).connect(sound.destination);
    tone.start(at);
    tone.stop(at + 0.27);
  }
}
function countdown(change) {
  timer = { ...timer, ...change };
  keep(TIMER_KEY, timer);
  clearTimeout(alarm);
  if (timer.end) alarm = setTimeout(chime, Math.max(0, timer.end - Date.now()));
}
function startCountdown(seconds) {
  // Browsers allow sound only from a press, so it is readied here.
  try { sound = sound || new AudioContext(); sound.resume(); } catch (_) { /* no sound on this device */ }
  countdown({ total: seconds * 1000, left: seconds * 1000, end: Date.now() + seconds * 1000 });
}
if (timer.end) countdown({});

function chrono(host) {
  // The start time is stored, so the stopwatch keeps running in other apps.
  let watch = stored(CHRONO_KEY, { start: null, acc: 0, laps: [] });
  let dial = '';
  for (let n = 0; n < 60; n += 1) dial += `<path d="M${polar(n * 6, 186)}L${polar(n * 6, n % 5 ? 178 : 168)}" ${n % 5 ? '' : 'class="bold"'}/>`;
  for (let n = 5; n <= 60; n += 5) dial += label(n * 6, 148, n, 'class="bold"');
  host.innerHTML = `<article class="tl-page"><div class="tl-fma">${strip('Stopwatch', 'It runs on while you use other apps', [['UTC', '<time data-utc></time>'], ['Date', '<time data-date></time>']])}</div>
    <div class="tl-cols tl-clock"><div><svg class="tl-fig tl-dial" viewBox="-205 -205 410 410" role="img" aria-label="Stopwatch"><g class="card">${dial}</g><path class="small" data-min d="M-5 14 0-104 5 14z"/><path class="pen" data-sec d="M0 34Q1.5-60 0-172"/><circle class="hub" r="6"/><text class="run halo" id="tl-sw" y="82" text-anchor="middle"></text></svg>
      <div class="e-row tl-keys"><button class="e-btn primary" type="button" data-sw="go"></button><button class="e-btn" type="button" data-sw="lap">Lap</button><button class="e-btn" type="button" data-sw="reset">Reset</button></div></div>
    <div><section class="tl-down"><h3>Countdown</h3><output id="tl-cd"></output><i class="tl-bar"><b></b></i>
        <div class="e-row tl-keys"><button class="e-btn primary" type="button" data-cd="go"></button><button class="e-btn" type="button" data-cd="reset">Reset</button><button class="e-btn" type="button" data-more="-15">−15 s</button><button class="e-btn" type="button" data-more="15">+15 s</button></div>
        <div class="tl-presets" role="group" aria-label="Length">${[[60, 'Holding leg'], [90, 'Leg above 14,000 ft'], [120, ''], [180, ''], [300, ''], [600, '']].map(([seconds, use]) => `<button type="button" data-len="${seconds}"><b>${minutes(seconds)}</b>${use ? `<span>${use}</span>` : ''}</button>`).join('')}</div>
        <p class="tl-note">It rings in any EFB app.</p></section>
      <section data-lapbox hidden><h3>Laps</h3><ol id="tl-laps"></ol></section></div></div></article>`;
  const find = selector => host.querySelector(selector);
  const elapsed = () => watch.acc + (watch.start ? Date.now() - watch.start : 0);
  function draw() {
    find('[data-sw="go"]').textContent = watch.start ? 'Stop' : 'Start';
    find('[data-cd="go"]').textContent = timer.end ? 'Pause' : 'Start';
    host.querySelectorAll('[data-len]').forEach(key => key.setAttribute('aria-pressed', String(Number(key.dataset.len) * 1000 === timer.total)));
    find('[data-lapbox]').hidden = !watch.laps.length;
    find('#tl-laps').innerHTML = watch.laps.map((ms, index) => `<li><span>Lap ${watch.laps.length - index}</span><b>${clock(ms - (watch.laps[index + 1] || 0))}</b><i>${clock(ms)}</i></li>`).join('');
  }
  let running = timer.end;
  function tick() {
    const ms = elapsed();
    find('#tl-sw').textContent = clock(ms);
    find('[data-sec]').setAttribute('transform', `rotate(${(ms / 1000 * 6 % 360).toFixed(2)})`);
    find('[data-min]').setAttribute('transform', `rotate(${(ms / 60000 * 6 % 360).toFixed(2)})`);
    const now = new Date();
    find('[data-utc]').textContent = now.toISOString().slice(11, 19);
    find('[data-date]').textContent = now.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
    const left = Math.max(0, timer.end ? timer.end - Date.now() : timer.left), cd = find('#tl-cd');
    cd.textContent = clock(left);
    cd.className = left ? '' : 'is-warn';
    find('.tl-bar b').style.transform = `scaleX(${left / timer.total})`;
    if (running !== timer.end) { running = timer.end; draw(); }
  }
  host.addEventListener('click', event => {
    const { sw, cd, len, more } = event.target.closest('button')?.dataset || {};
    if (sw === 'go') watch = watch.start ? { ...watch, acc: elapsed(), start: null } : { ...watch, start: Date.now() };
    else if (sw === 'lap') { if (watch.start) watch.laps.unshift(elapsed()); }
    else if (sw === 'reset') watch = { start: null, acc: 0, laps: [] };
    else if (cd === 'go') {
      if (timer.end) countdown({ left: timer.end - Date.now(), end: null });
      else { const { total } = timer, left = timer.left || total; startCountdown(left / 1000); countdown({ total }); }
    } else if (cd === 'reset') countdown({ end: null, left: timer.total });
    else if (len) countdown({ total: len * 1000, end: null, left: len * 1000 });
    else if (more) {
      const total = Math.max(15000, timer.total + more * 1000), left = Math.max(1000, (timer.end ? timer.end - Date.now() : timer.left) + total - timer.total);
      countdown({ total, left, end: timer.end ? Date.now() + left : null });
    } else return;
    if (sw) keep(CHRONO_KEY, watch);
    draw();
    tick();
  });
  draw();
  tick();
  const interval = setInterval(tick, 50);
  return () => clearInterval(interval);
}

/* ── aircraft limits: the limitations page ─────────────────────────────────────────────────────── */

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
  const ofp = ctx.plan()?.ofp;
  const wanted = String(ofp?.aircraft?.icao || '').toUpperCase();
  let id = (TYPES.find(([type]) => type === wanted) || TYPES[0])[0];
  const state = { ias: 210 };
  host.innerHTML = `<div class="find"><div class="e-seg" role="group" aria-label="Aircraft">${TYPES.map(([type]) => `<button type="button" data-type="${type}">${type}</button>`).join('')}</div></div>
    <article class="tl-page"><div class="tl-fma" data-strip></div><div class="tl-cols tl-limits"><div><svg class="tl-fig" viewBox="0 0 360 560" role="img"></svg></div>
      <div><div class="tl-panel">${setter('Your airspeed', 'ias', 210, 'kt', 5, { min: 100, max: 400 })}</div><section data-can></section><section data-gear></section><section data-loads></section></div></div>
      <p class="tl-note">Typical published figures. Variants differ, so your aircraft's own manual comes first.</p></article>`;
  const svg = host.querySelector('.tl-fig'), part = name => host.querySelector(`[data-${name}]`);

  function draw() {
    const [, name, engines, weights, limits, flaps, gear] = TYPES.find(([type]) => type === id);
    host.querySelectorAll('[data-type]').forEach(key => key.setAttribute('aria-pressed', String(key.dataset.type === id)));
    part('strip').innerHTML = strip(id, `${name}, ${engines}`, [['Vmo', limits[0].replace(' kt', ''), 'kt'], ['Mmo', limits[1]], ['Ceiling', limits[2].replace(' ft', ''), 'ft'], ['Demonstrated crosswind', limits[3].replace(' kt', ''), 'kt']]);
    const vmo = parseInt(limits[0], 10), knots = text => parseInt(text, 10), { ias } = state;
    const low = Math.min(...flaps.map(([, kt]) => kt)) - 30, high = vmo + 24, y = kt => 548 - (kt - low) / (high - low) * 536;
    let tape = '';
    for (let kt = Math.ceil(low / 10) * 10; kt <= high; kt += 10) tape += `<path d="M142 ${f1(y(kt))}h-${kt % 20 ? 8 : 14}"/>${kt % 20 || Math.abs(y(kt) - y(ias)) < 26 ? '' : `<text x="120" y="${f1(y(kt) + 5)}" text-anchor="end">${kt}</text>`}`;
    // Settings that share a speed share a mark.
    const shared = new Map();
    for (const [flap, kt] of flaps) shared.set(kt, [...(shared.get(kt) || []), flap]);
    const bugs = [...[...shared].map(([kt, names]) => [kt, `Flaps ${names.join(', ')}`]), [knots(gear[0]), 'Gear down'], [knots(gear[1]), 'Gear up'], [knots(gear[2]), 'Gear out']].sort((a, b) => b[0] - a[0]);
    const spots = spread(bugs.map(([kt]) => y(kt)), 23), lift = Math.max(0, (spots.at(-1) || 0) - 546);
    // A limit you are already over is struck out.
    const marks = bugs.map(([kt, text], index) => { const at = spots[index] - lift; return `<path d="M142 ${f1(y(kt))}h16L178 ${f1(at)}h6"/><text class="bold" x="190" y="${f1(at + 5)}">${text}</text><text class="bold" x="350" y="${f1(at + 5)}" text-anchor="end">${kt}</text>${ias > kt ? stroke(186, at + 1, 354, at - 1) : ''}`; }).join('');
    const mine = Math.max(16, Math.min(544, y(Number.isFinite(ias) ? ias : low)));
    svg.innerHTML = `${HATCH}<g class="scale"><path d="M142 0V560"/>${tape}${marks}</g><path class="shut" d="M112 0h46V${f1(y(vmo))}h-46z"/><path class="wall" d="M112 ${f1(y(vmo))}h46"/>
      <text class="bold halo" x="166" y="${f1(y(vmo) + 5)}">Vmo ${vmo}</text>${Number.isFinite(ias) ? `${stroke(92, mine, 154, mine)}${ring(60, mine, 30, 19)}${hand(60, mine + 9, Math.round(ias))}` : ''}`;
    svg.setAttribute('aria-label', `Airspeed limits of the ${name}: ${bugs.map(([kt, text]) => `${text} ${kt} knots`).join(', ')}, Vmo ${vmo}`);

    const free = flaps.filter(([, kt]) => ias <= kt).map(([flap]) => flap);
    part('can').innerHTML = `<h3>At ${Number.isFinite(ias) ? Math.round(ias) : '––'} kt</h3><ul class="tl-can">${ias > vmo ? '<li class="is-bad">Above Vmo. Slow down.</li>' : ''}
      <li class="${free.length ? 'is-ok' : ''}">${free.length ? `Flaps ${free.length === 1 ? free[0] : `up to ${free.at(-1)}`} allowed` : `No flaps until ${Math.max(...flaps.map(([, kt]) => kt))} kt`}</li>
      <li class="${ias <= knots(gear[0]) ? 'is-ok' : ''}">${ias <= knots(gear[0]) ? 'Gear may come down' : `Gear down below ${gear[0]}`}</li><li class="${ias <= knots(gear[1]) ? 'is-ok' : ''}">${ias <= knots(gear[1]) ? 'Gear may come up' : `Gear up below ${gear[1]}`}</li></ul>`;
    part('gear').innerHTML = `<h3>Landing gear, highest speed</h3><table class="tl-tab"><tbody>${['Going down', 'Coming up', 'Locked down'].map((text, index) => `<tr><td>${text}</td><td>${gear[index].replace(' / ', ' or ')}</td></tr>`).join('')}</tbody></table>`;

    // The plan's own weights against the limits, when it is for this type.
    const planned = wanted === id ? ofp : null, inKg = value => (Number(value) > 0 ? (planned.units === 'lb' ? value / 2.20462 : Number(value)) : null);
    const pounds = ctx.prefs().units === 'lb', mass = kg => fmtNum(pounds ? kg * 2.20462 : kg), unit = pounds ? 'lb' : 'kg';
    const loads = [['Takeoff', 'tow', 'mtow'], ['Landing', 'lw', 'mlw'], ['Zero fuel', 'zfw', 'mzfw']].map(([text, now, most], index) => [text, planned && inKg(planned.weights?.[now]), (planned && inKg(planned.weights?.[most])) || weights[index]]);
    loads.push(['Fuel', planned && inKg(planned.fuel?.block), weights[3]]);
    part('loads').innerHTML = `<h3>Weights, ${unit}</h3><table class="tl-tab tl-loads"><thead><tr><th></th>${planned ? '<th>Your flight</th>' : ''}<th>Maximum</th>${planned ? '<th>Spare</th>' : ''}</tr></thead><tbody>${loads.map(([text, now, most]) => `<tr><td>${text}</td>${planned ? `<td>${now ? mass(now) : '––'}</td>` : ''}<td>${mass(most)}</td>${planned ? `<td class="${now > most ? 'is-bad' : 'pen'}">${now ? `${mass(Math.abs(most - now))}${now > most ? ' over' : ''}` : '––'}</td>` : ''}</tr>`).join('')}</tbody></table>`;
  }
  const windows = panel(host, state, draw);
  host.addEventListener('click', event => { const key = event.target.closest('[data-type]'); if (key) { id = key.dataset.type; draw(); } });
  return onLive(next => { const live = liveTelemetry(next); if (live?.ias > 60) windows.follow('ias', live.ias); draw(); });
}

/* ── airport card: the briefing strip of a chart, as a page ───────────────── */

const RADIO_ORDER = ['ATIS', 'D-ATIS', 'Clearance', 'Delivery', 'Approach', 'Approach/Departure', 'Tower', 'Ground', 'Departure'];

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
    const plan = runwayPlan(airport, 118);
    const decoded = weather?.metar ? parseMetar(weather.metar) : null;
    const wind = decoded?.wind?.direction != null ? decoded.wind : null;
    const rows = runwayWinds(plan.lines, wind?.direction ?? 0, wind?.speedKt ?? 0, wind?.gustKt ?? null), best = wind && wind.speedKt > 0 ? rows[0] : null;
    const rank = item => (RADIO_ORDER.indexOf(item.label) + 99) % 99;
    const radios = airportFrequencies(airport).sort((a, b) => rank(a) - rank(b));
    const boxes = items => (items.length ? `<dl>${items.map(([name, value]) => `<div><dt>${esc(name)}</dt><dd>${esc(value)}</dd></div>`).join('')}</dl>` : '');
    out.innerHTML = `<article class="tl-page tl-card"><div class="tl-fma">${strip(esc(icao), esc(airport.name || ''), [
        ['Elevation', airport.elev != null ? esc(fmtFt(airport.elev)) : '––'], ['Transition altitude', /^[KPC]/.test(icao) ? '18,000 ft' : 'On the chart']])}</div>
      ${boxes(decoded ? [['Wind', windText(decoded.wind)], ['QNH', qnhText(decoded)], ['Temp, dew point', tempText(decoded)]] : [])}${boxes(radios.map(item => [item.label, item.value]))}
      <div class="tl-cols"><div>${plan.lines.length ? `<svg class="tl-fig" viewBox="-190 -165 380 330" role="img" aria-label="Runways, north up">${runwayLines(plan, best?.id)}<g class="north"><path d="M168-110v-34m-6 9 6-10 6 10"/><text x="168" y="-92" text-anchor="middle">N</text></g>${wind && wind.speedKt > 0 ? `<g transform="translate(-150 -122) rotate(${wind.direction})"><path class="pen" d="M0-26Q1.5-4 0 22M-8 11Q-3 15 0 22 4 15 7 10"/></g>` : ''}</svg>` : ''}</div>
        <div><table class="tl-tab"><thead><tr><th>Runway</th><th>Heading</th><th>Length</th><th>Along</th><th>Across</th></tr></thead><tbody>${rows.map(end => `<tr class="${end === best ? 'on' : ''}"><td><b>${esc(end.id)}</b></td><td>${heading(end.course)}°${plan.exact ? ' T' : ''}</td><td>${end.lengthFt ? esc(fmtFt(end.lengthFt)) : '––'}</td><td class="${wind && end.headwindKt < 0 ? 'is-warn' : ''}">${wind ? `${Math.abs(end.headwindKt)} ${end.headwindKt < 0 ? 'tail' : 'head'}` : '––'}</td><td>${wind ? Math.abs(end.gustCrosswindKt) : '––'}</td></tr>`).join('') || '<tr><td colspan="5">No runways listed</td></tr>'}</tbody></table>${best ? `<p class="tl-note pen">${esc(best.id)} is most into wind</p>` : ''}</div></div>
      <p class="tl-metar">${weather?.metar ? esc(weather.metar) : 'No current METAR here.'}</p></article>
      <div class="e-row gap"><a class="e-btn" href="#/charts?icao=${encodeURIComponent(icao)}">Charts</a><a class="e-btn" href="#/airport?icao=${encodeURIComponent(icao)}">Airport map</a><a class="e-btn" href="#/weather?icao=${encodeURIComponent(icao)}">Weather</a><a class="e-btn" href="#/tools?tab=crosswind&icao=${encodeURIComponent(icao)}">Crosswind</a></div>`;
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
    root.querySelector('.tabs [aria-selected="true"]').scrollIntoView({ block: 'nearest', inline: 'center' }); // on a phone the row is wider than the screen
    root.querySelectorAll('[data-tab]').forEach(key => key.addEventListener('click', () => open(key.dataset.tab)));
    stop = start(root.querySelector('.tl'), ctx) || null;
  }
  open(ctx.params.get('tab'));
  return { destroy() { stop?.(); } };
}
