/* What each home screen widget shows.
 *
 * `drawWidget(id, size, d)` turns the flight's data into HTML and nothing else:
 * the shell gathers `d` (homeData in efb.js), homescreen.js places the result.
 * A value nobody reported is left out or says so. The map is the one widget
 * with a life of its own; `mountMap` runs it.
 */

import { esc, fmtFl, fmtKt, fmtNum, fmtVisibility } from './common.js';
import { airportTime, offsetLabel } from './homewidgets.js';
import { planeGlyph } from './icons.js';
import { cycleEnd, faaCycle } from '../lib/charts.js';
import { planProcedures } from '../lib/flightsummary.js';
import { distanceNm } from '../lib/geo.js';
import { computeVerticalProfile, routeDistances } from '../lib/profile.js';

export const utc = ms => (Number.isFinite(ms) && ms > 0 ? new Date(ms).toISOString().slice(11, 16) : '');
const dayText = ms => new Date(ms).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });
const three = value => String(Math.round(((Number(value) % 360) + 360) % 360) || 360).padStart(3, '0');
export const spell = minutes => {
  const m = Math.max(0, Math.round(minutes));
  return m >= 60 ? `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')}` : `${m} min`;
};
const weight = (value, unit) => (Number.isFinite(value) ? `${fmtNum(value)} ${unit}` : '');
const list = items => items.filter(Boolean).join(', ');
const row = (a, b, cls = '') => `<div class="w-row ${cls}"><span>${a}</span><span>${b}</span></div>`;
const title = (text, side = '') => `<div class="w-row w-title"><b>${esc(text)}</b><span>${side}</span></div>`;
const facts = items => `<dl class="w-facts">${items.map(([name, value, tone]) => `<div><dt>${esc(name)}</dt><dd${tone ? ` class="${tone}"` : ''}>${esc(value || '--')}</dd></div>`).join('')}</dl>`;
const nothing = (head, text) => `<div class="w-none"><b>${esc(head)}</b><p>${esc(text)}</p></div>`;
const noFlight = `${nothing('No flight loaded', 'Import your SimBrief plan, or build a route.')}
  <div class="w-btns"><button class="e-btn primary" type="button" data-import><b>Import plan</b></button><a class="e-btn" href="#/flightplan">Build a route</a></div>`;

/* ── weather in words ──────────────────────────────────────────────── */

const COVER = { FEW: 'few', SCT: 'scattered', BKN: 'broken', OVC: 'overcast', VV: 'sky hidden' };
/** The layer that matters: the ceiling, else the lowest cloud. */
function cloudText(metar) {
  const layers = metar.clouds || [];
  const layer = layers.find(item => item.baseFt === metar.ceilingFt) || layers[0];
  return layer ? `${COVER[layer.cover]} ${fmtNum(layer.baseFt)} ft` : 'no cloud';
}
const windShort = wind => (!wind ? '' : !wind.speedKt ? 'calm' : `${wind.direction == null ? 'VRB' : three(wind.direction)}/${String(wind.speedKt).padStart(2, '0')}${wind.gustKt ? `G${wind.gustKt}` : ''}`);
const windLong = wind => (!wind ? '' : !wind.speedKt ? 'Calm' : `Wind ${windShort(wind)} kt`);
// American reports give inches of mercury, the rest of the world hectopascals.
const pressure = value => (value == null ? '' : value < 40 ? `Altimeter ${value.toFixed(2)}` : `QNH ${Math.round(value)}`);
const visShort = metar => fmtVisibility(metar).replace(' or more', '');
const degreesC = metar => (metar.temperatureC != null ? `${metar.temperatureC}°` : '');

function weatherRows(d) {
  return d.stations.map(icao => {
    const w = d.weather[icao] || {};
    const m = w.metar;
    return `<div class="w-wx"><b>${esc(icao)}</b><span>${m ? esc(list([windShort(m.wind), visShort(m), cloudText(m)])) : w.failed ? 'No report' : 'Reading'}</span><span>${m ? degreesC(m) : ''}</span></div>`;
  }).join('');
}

/* ── the widgets ───────────────────────────────────────────────────── */

const statusOf = d => (d.t ? (d.phase ? d.phase.label : 'Connected')
  : d.dep > d.now && d.dep - d.now < 24 * 3600000 ? `Departs in ${spell((d.dep - d.now) / 60000)}` : '');

function flight(d, size) {
  if (!d.parts) return noFlight;
  const { origin, destination } = d.parts;
  const plane = list([d.reg, d.type]);
  if (size === 'large') {
    const { ofp } = d;
    const togo = d.t && d.left != null;
    return `<div class="w-row"><b class="w-call">${esc(d.callsign)}</b><span class="w-mut">${esc(plane)}</span></div>
      <p class="w-to">${esc(d.names.join(' to '))}</p>
      ${facts([['Off blocks', utc(d.dep)], [d.eta ? 'Estimated' : 'On blocks', utc(d.eta || d.arr)], [d.t ? 'Altitude' : 'Level', d.t ? fmtFl(d.t.alt) : d.parts.cruise],
        ['Block fuel', ofp && weight(ofp.fuel && ofp.fuel.block, ofp.units)], ['Landing runway', ofp && ofp.destination.rwy],
        [togo ? 'To go' : 'Distance', d.left != null ? `${fmtNum(Math.round(d.left))} NM` : '']])}
      <div class="w-list">${weatherRows(d)}</div>`;
  }
  // The aircraft stands mid-way as a drawing until there is a position to show.
  const at = d.t && d.fraction != null ? 4 + d.fraction * 92 : 50;
  return `<div class="w-row"><b class="w-h">${esc(d.callsign)}</b><span class="w-now">${esc(statusOf(d))}</span></div>
    <div class="w-leg"><b>${esc(origin || '----')}</b><span class="w-line" aria-hidden="true"><i style="left:${at.toFixed(1)}%">${planeGlyph(20)}</i></span><span class="sr-only">to</span><b>${esc(destination || '----')}</b></div>
    <div class="w-row w-mut"><span>${d.dep ? `${utc(d.dep)} UTC` : ''}</span><span>${d.eta || d.arr ? `${d.eta ? 'Est. ' : ''}${utc(d.eta || d.arr)} UTC` : ''}</span></div>
    <div class="w-foot"><span>${esc(plane)}</span><span>${d.left != null ? `${fmtNum(Math.round(d.left))} NM${d.t ? ' to go' : ''}` : ''}</span><span>${esc(d.t ? fmtFl(d.t.alt) : d.parts.cruise || '')}</span></div>`;
}

function weather(d, size) {
  if (!d.stations.length) return nothing('Weather', 'Load a flight to see the weather at both airports.');
  if (size === 'medium') return `${title('Weather')}<div class="w-list">${weatherRows(d)}</div>`;
  const arriving = d.airborne && d.parts.destination;
  const icao = arriving || d.stations[0];
  const w = d.weather[icao] || {};
  const m = w.metar;
  const head = `<b class="w-place">${esc(d.names[arriving ? 1 : 0] || icao)}</b>`;
  if (!m) return `${head}<p class="w-mut">${w.failed ? `No report for ${esc(icao)}.` : 'Reading the report.'}</p>`;
  return `${head}<div class="w-temp">${degreesC(m) || '--'}</div>
    <p class="w-lines">${[windLong(m.wind), `Cloud ${cloudText(m)}`.replace('Cloud no cloud', 'No cloud'), pressure(m.altimeter)].filter(Boolean).map(esc).join('<br>')}</p>`;
}

function todo(d, size) {
  const open = d.ready.filter(item => item.tone !== 'ok');
  const done = d.ready.length - open.length;
  if (size === 'small') {
    return `<b class="w-place">Before you go</b><div class="w-temp">${done} of ${d.ready.length}</div><p class="w-lines">${open.length ? `Next: ${esc(open[0].task)}` : 'Everything is done.'}</p>`;
  }
  const rows = size === 'large' ? d.ready : [...open, ...d.ready.filter(item => item.tone === 'ok')].slice(0, 3);
  return `${title('Before you go', size === 'medium' ? `${done} of ${d.ready.length}` : '')}<div class="w-list">${rows.map(item => `
    <a href="#/${item.app}" data-open="${item.app}" class="${item.tone === 'ok' ? 'is-done' : ''}"><span>${esc(item.task)}</span><span>${esc(item.state)}</span></a>`).join('')}</div>`;
}

function live(d, size) {
  const { t } = d;
  if (!t) return nothing('Flight data', 'Connect your simulator to see speed, altitude and wind.');
  const wind = t.windDir != null && t.windSpd != null ? `${three(t.windDir)}/${String(Math.round(t.windSpd)).padStart(2, '0')}` : '';
  const cells = [['Ground speed', fmtKt(t.gs)], ['Altitude', fmtFl(t.alt)], ['Track', t.trk != null || t.hdg != null ? `${three(t.trk ?? t.hdg)}°` : '']];
  if (size === 'small') return `<dl class="w-facts w-stack">${cells.map(([name, value]) => `<div><dt>${name}</dt><dd>${esc(value)}</dd></div>`).join('')}</dl>`;
  return facts([...cells, ['Wind', wind],
    [d.next ? `Next, ${d.next.id}` : 'Next', d.next && d.next.eta ? utc(d.next.eta) : '', 'w-active'],
    [(d.parts && d.parts.destination) || 'Arrival', utc(d.eta)]]);
}

function flights(d, size) {
  const now = d.parts ? `<a class="w-first" href="#/briefing" data-open="briefing">
      <div class="w-row"><b class="w-h">${esc(d.callsign)}</b><span>${d.airborne ? 'Now' : d.dep ? dayText(d.dep) : 'Next'}</span></div>
      <div class="w-city">${esc(d.parts.origin || '----')} to ${esc(d.parts.destination || '----')}</div>
      ${row(d.dep ? `${utc(d.dep)} to ${utc(d.eta || d.arr)}` : '', esc(list([d.reg, d.type])), 'w-mut')}
      ${size === 'large' ? row(esc(d.parts.alternate ? `Alternate ${d.parts.alternate}` : ''), esc(list([d.parts.cruise, d.total ? `${fmtNum(Math.round(d.total))} NM` : ''])), 'w-mut') : ''}</a>` : '';
  const past = (d.flights || []).slice(0, size === 'large' ? (now ? 2 : 4) : now ? 0 : 2);
  if (!now && !past.length) return nothing('Your flights', d.flights ? 'Your flight plan and the flights you record appear here.' : 'Reading your logbook.');
  return `${size === 'large' ? `<div class="w-row w-title">${d.mark ? `<img src="${esc(d.mark)}" alt="${esc(d.airline.name)}">` : ''}<b>Your flights</b><span></span></div>` : ''}${now}
    <div class="w-past">${size === 'large' && !past.length ? `<p class="w-mut">${d.flights ? 'The flights you record appear here.' : 'Reading your logbook.'}</p>` : ''}${past.map(f => `<a href="#/logbook" data-open="logbook">${row(`<b>${esc(f.callsign || 'Flight')}</b>`, esc(f.registration || f.aircraft || ''))}
      ${row(`${esc(f.depAirport || '----')} to ${esc(f.arrAirport || '----')}`, f.startTime ? `${dayText(Number(f.startTime))}, ${utc(Number(f.startTime))}` : '')}</a>`).join('')}</div>`;
}

function status(d, size) {
  const cycle = faaCycle(d.now);
  const until = new Date(cycleEnd(cycle, d.now)).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });
  const rows = [['Charts', `Cycle ${cycle}, to ${until}`], ['Flight plan', d.ofp ? `Received ${utc(d.ofp.fetchedAt)}` : d.parts ? 'Your own route' : 'Not loaded'], ['Simulator', d.connection]];
  if (size === 'medium') return `${title('Status')}<div class="w-list">${rows.map(([name, value]) => row(name, esc(value))).join('')}</div>`;
  return `<dl class="w-pairs">${rows.map(([name, value]) => `<div><dt>${name}</dt><dd>${esc(value)}</dd></div>`).join('')}</dl>`;
}

/* The chart each part of the flight needs, named from the plan. Opening one
   goes to that airport and that kind of chart. */
function charts(d) {
  if (!d.parts) return nothing('Flight charts', 'Load a flight to see its charts in order.');
  const { origin, destination, alternate } = d.parts;
  const { sid, star } = d.ofp ? planProcedures(d.ofp) : {};
  const rwy = d.ofp && d.ofp.destination.rwy;
  const code = d.phase && d.phase.code;
  const on = !d.t ? '' : /TAXI|PARKED|TAKEOFF/.test(code) ? 'Taxi out' : code === 'CLIMB' ? 'SID' : code === 'DESCENT' ? 'STAR' : code === 'APPROACH' ? 'Approach' : code === 'LANDED' ? 'Taxi in' : '';
  const cells = [['Taxi out', origin, 'taxi', origin], ['SID', origin, 'sid', sid || 'Choose'], ['STAR', destination, 'star', star || 'Choose'],
    ['Approach', destination, 'app', rwy ? `Runway ${rwy}` : 'Choose'], ['Taxi in', destination, 'taxi', destination], ['Alternate', alternate, 'app', alternate]];
  return `<div class="w-charts">${cells.filter(cell => cell[1]).map(([phase, icao, tab, name]) => `
    <a href="#/charts?icao=${encodeURIComponent(icao)}&tab=${tab}" data-open="charts"${phase === on ? ' aria-current="step"' : ''}><b>${esc(name)}</b><span>${phase}</span></a>`).join('')}</div>`;
}

function clocks(d, size) {
  const zone = (icao, airport) => {
    const offset = offsetLabel(airport ? airport.timezone : null);
    // Without a published offset the clock says so instead of guessing a zone.
    return [icao, offset ? airportTime(d.now, airport.timezone) : '--:--', offset ? `UTC${offset}`.replace(/\+0$/, '') : 'Unknown zone'];
  };
  const here = ['This device', new Date(d.now).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }), 'Local time'];
  if (size === 'small') return `<b class="w-place">UTC</b><div class="w-temp">${airportTime(d.now, 0)}</div><p class="w-lines">${here[1]} on this device</p>`;
  const ends = d.parts ? [[d.parts.origin, d.ofp && d.ofp.origin], [d.parts.destination, d.ofp && d.ofp.destination]].filter(end => end[0]).map(end => zone(...end)) : [here];
  return `<div class="w-clocks">${[['UTC', airportTime(d.now, 0), dayText(d.now)], ...ends].map(([name, time, note]) => `<div><span>${esc(name)}</span><b>${esc(time)}</b><small>${esc(note)}</small></div>`).join('')}</div>`;
}

function aircraft(d) {
  const p = d.photo;
  return `<figure class="w-photo">${p && p.src ? `<img src="${esc(p.src)}" alt="${esc(p.alt)}" class="${p.silhouette ? 'is-drawing' : ''}" decoding="async">` : ''}
    <figcaption><b>${esc(list([p && p.reg, d.type]) || 'No aircraft yet')}</b>${p && p.credit ? `<a href="${esc(p.link)}" target="_blank" rel="noopener">${esc(p.credit)}</a>` : ''}</figcaption>
    <span class="w-tools"><button type="button" data-photo-find>Find photo</button><button type="button" data-photo-reg>Set registration</button></span></figure>`;
}

/* ── the vertical profile ──────────────────────────────────────────── */

/** The plan's altitude against distance, or null when it gives no levels. */
export function profileOf(d) {
  const source = d.ofp && d.ofp.fixes && d.ofp.fixes.length > 2 ? d.ofp.fixes.map(f => ({ id: f.ident, lat: f.lat, lon: f.lon, altFt: f.altFt }))
    : d.route.map(p => ({ id: p.id, lat: p.lat, lon: p.lon, altFt: p.altFt || p.elev }));
  const ends = d.ofp ? [d.ofp.origin, d.ofp.destination].map(a => ({ id: a.icao, lat: a.lat, lon: a.lon, altFt: null })) : [];
  if (ends.length && source[0] && source[0].id !== ends[0].id) source.unshift(ends[0]);
  if (ends.length && source.length && source[source.length - 1].id !== ends[1].id) source.push(ends[1]);
  const v = computeVerticalProfile({ route: source, cruiseFt: d.ofp && d.ofp.flight.cruiseFt });
  if (!v.ok) return null;
  const { points, cumulative } = routeDistances(source);
  const descent = points.map((p, i) => ({ id: p.id, nm: cumulative[i], alt: Number(p.altFt) || 0 }))
    .filter((p, i) => i < points.length - 1 && p.nm > v.tod.nm + 1 && p.alt > 0 && !/^TO[CD]$/.test(p.id));
  return { ...v, line: [[0, v.departureElevFt], [v.toc.nm, v.cruiseFt], [v.tod.nm, v.cruiseFt], ...descent.map(p => [p.nm, p.alt]), [v.totalNm, v.destinationElevFt]], descent };
}

function profile(d) {
  const v = d.parts && profileOf(d);
  if (!v) return nothing('Vertical profile', d.parts ? 'This route has no planned levels yet.' : 'Load a flight to see its climb and descent.');
  const W = 322, H = 92, L = 40, top = Math.ceil(v.cruiseFt / 10000) * 10000;
  const x = nm => (L + (nm / v.totalNm) * (W - L - 2)).toFixed(1);
  const y = ft => (H - 6 - (ft / top) * (H - 16)).toFixed(1);
  const flown = d.t && d.along ? Math.min(v.totalNm, d.along.flownNm / d.along.totalNm * v.totalNm) : null;
  const toTod = flown != null ? v.tod.nm - flown : null;
  const head = !d.airborne || toTod == null ? `Descent begins ${fmtNum(Math.round(v.totalNm - v.tod.nm))} NM before landing`
    : toTod > 0 ? `Descent begins in ${spell((toTod / Math.max(60, d.t.gs)) * 60)}` : 'Past the start of descent';
  const grid = Array.from({ length: Math.floor(top / 10000) }, (_, i) => (i + 1) * 10000);
  // Two named waypoints at most: more would print over each other.
  const marks = [{ nm: v.tod.nm, alt: v.cruiseFt, id: 'T/D' }, ...v.descent.filter(p => p.nm < v.totalNm * .97 && p.nm > v.tod.nm + v.totalNm * .06).slice(0, 1)];
  return `${title(head)}<svg class="w-profile" viewBox="0 0 ${W} ${H}" role="img" aria-label="Planned altitude to ${esc(d.parts.destination)}">
    ${grid.map(ft => `<path class="g" d="M${L} ${y(ft)}H${W}"/><text x="0" y="${Number(y(ft)) + 4}">FL${ft / 100}</text>`).join('')}
    <path class="g" d="M${L} ${H - 6}H${W}"/>
    ${marks.map((p, i) => { const left = !i || p.nm > v.totalNm * .8; return `<path class="m" d="M${x(p.nm)} ${y(p.alt)}V${H - 6}"/><text class="n" x="${Number(x(p.nm)) + (left ? -4 : 4)}" y="${H - 11}"${left ? ' text-anchor="end"' : ''}>${esc(p.id)}</text>`; }).join('')}
    <path class="p" d="M${v.line.map(([nm, ft]) => `${x(nm)} ${y(ft)}`).join('L')}"/>
    ${flown != null ? `<path class="a" transform="translate(${x(flown)} ${y(Math.min(top, Math.max(0, d.t.alt)))})" d="M-5-5.500 6 0-5 5.500z"/>` : ''}</svg>`;
}

/* ── the map ───────────────────────────────────────────────────────── */

const COGS = [0, 45, 90, 135, 180, 225, 270, 315];
const cog = r => `<g stroke-width="1.8">${COGS.map(a => `<path d="M0-${r}V-${r + 3}" transform="rotate(${a})"/>`).join('')}</g><circle r="${r}" stroke-width="1.8"/>`;

/** The route as a plain drawing, for the widget gallery. */
function sketch(d) {
  if (d.route.length < 2) return `<div class="w-sketch">${nothing('Map', 'Your route appears here.')}</div>`;
  const lons = d.route.map(p => p.lon), lats = d.route.map(p => p.lat);
  const [w, e, s, n] = [Math.min(...lons), Math.max(...lons), Math.min(...lats), Math.max(...lats)];
  const k = Math.cos((s + n) / 2 * Math.PI / 180);
  const z = Math.min(240 / ((e - w) * k || 1), 170 / (n - s || 1));
  const at = p => [(180 + (p.lon - (w + e) / 2) * k * z).toFixed(1), (150 - (p.lat - (s + n) / 2) * z).toFixed(1)];
  const ends = [d.route[0], d.route[d.route.length - 1]];
  return `<svg class="w-sketch" viewBox="0 0 360 300" preserveAspectRatio="xMidYMid slice" aria-hidden="true"><path class="r" d="M${d.route.map(p => at(p).join(' ')).join('L')}"/>
    ${d.route.slice(1, -1).map(p => `<path class="f" transform="translate(${at(p)})" d="M0-5 4.600 3.800h-9.200z"/>`).join('')}
    ${ends.map(p => `<g class="c" transform="translate(${at(p)})">${cog(6)}</g><text x="${at(p)[0]}" y="${Number(at(p)[1]) - 15}" text-anchor="middle">${esc(p.id)}</text>`).join('')}</svg>`;
}

const map = d => (d.route.length > 1 || d.t ? '<canvas aria-label="Your route on a map"></canvas><small class="w-credit">Esri, HERE, Garmin, OpenStreetMap</small>'
  : nothing('Map', 'Load a flight, or connect your simulator, to see it on the map.'));

/** Runs the map inside a widget. Returns { sync(d), destroy() }. */
export async function mountMap(canvas) {
  const { MiniMap } = await import('../minimap.js');
  const dark = () => document.documentElement.dataset.theme !== 'day';
  /* The house chart symbols: gears for airports, triangles for waypoints, the
     flown part grey, the leg being flown magenta. */
  class HomeMap extends MiniMap {
    drawNavRoute(view) {
      const { ctx } = this;
      const night = dark();
      const [ink, old, active, halo, gear] = night ? ['#fff', '#8b9198', '#e36bdd', '#101113', '#b79bea'] : ['#1a1f2b', '#8a909b', '#a3268f', '#fff', '#6d45b8'];
      const pts = this.route.map(p => ({ ...this.project(p.lat, p.lon, view), p }));
      const next = this.nextIndex || 0;
      ctx.lineJoin = 'round';
      for (let i = 1; i < pts.length; i += 1) {
        const leg = this.legPath(this.route[i - 1], this.route[i], view);
        this.strokeLeg(leg, view, i === next ? 6 : 4.5, night ? 'rgba(16,17,19,.7)' : 'rgba(255,255,255,.8)');
        this.strokeLeg(leg, view, i === next ? 3.4 : 2.4, i === next ? active : i < next ? old : ink);
      }
      const taken = [];
      const label = (text, x, y, color, font) => {
        ctx.font = font;
        const w = ctx.measureText(text).width;
        const box = [Math.max(6, Math.min(this.width - w - 6, x)), Math.max(16, Math.min(this.height - 20, y))];
        if (taken.some(o => box[0] < o[0] + o[2] + 4 && box[0] + w + 4 > o[0] && Math.abs(box[1] - o[1]) < 15)) return;
        taken.push([box[0], box[1], w]);
        ctx.lineWidth = 3.5; ctx.strokeStyle = halo; ctx.strokeText(text, ...box);
        ctx.fillStyle = color; ctx.fillText(text, ...box);
      };
      const last = pts.length - 1;
      const order = [0, last, next, ...pts.keys()].filter((v, i, all) => all.indexOf(v) === i && pts[v]);
      for (const i of [...order].reverse()) {
        const { x, y } = pts[i];
        ctx.save(); ctx.translate(x, y); ctx.fillStyle = halo;
        if (i === 0 || i === last) {
          ctx.strokeStyle = gear; ctx.lineWidth = 2;
          for (const a of COGS) { ctx.save(); ctx.rotate(a * Math.PI / 180); ctx.beginPath(); ctx.moveTo(0, -6); ctx.lineTo(0, -9.5); ctx.stroke(); ctx.restore(); }
          ctx.beginPath(); ctx.arc(0, 0, 6, 0, 7); ctx.fill(); ctx.stroke();
        } else if (pts.length < 60) {
          ctx.strokeStyle = i < next ? old : ink; ctx.lineWidth = 1.5;
          ctx.beginPath(); ctx.moveTo(0, -5); ctx.lineTo(4.6, 3.8); ctx.lineTo(-4.6, 3.8); ctx.closePath(); ctx.fill(); ctx.stroke();
        }
        ctx.restore();
      }
      for (const i of order) {
        const end = i === 0 || i === last;
        if (!end && i !== next && pts.length > 24) continue;
        label(String(pts[i].p.id || ''), pts[i].x + (end ? 13 : 8), pts[i].y + (end ? -8 : 16), !end && i < next ? old : ink, end ? '600 14px Inter, sans-serif' : '500 12px Inter, sans-serif');
      }
    }
  }
  const view = new HomeMap(canvas, { padding: 44, smooth: true, attribution: false, routeStyle: 'nav', ownSymbol: 'aircraft', chartTheme: dark() ? 'night' : 'day', layers: { tiles: true, route: true, track: false, traffic: false } });
  let key = '';
  return {
    sync(d) {
      const now = JSON.stringify([d.route.length, d.route[0], d.route[d.route.length - 1]]);
      view.nextIndex = d.airborne && d.along ? d.along.legIndex : 0;
      if (now !== key) { key = now; view.setRoute(d.route); }
      if (d.t) view.setPosition({ lat: d.t.lat, lon: d.t.lon, gs: d.t.gs, trk: d.t.trk }, d.t.hdg);
      else { view.setPosition(null); }
    },
    destroy() { view.destroy(); },
  };
}

/* ── one door for the shell ────────────────────────────────────────── */

const DRAW = { flight, weather, todo, map, live, profile, flights, charts, status, clocks, aircraft };
/* A widget that is one link opens this app; the others hold links of their own. */
const OPENS = { flight: 'briefing', weather: 'weather', map: 'navigator', live: 'navigator', profile: 'briefing', status: 'settings' };

export const drawWidget = (id, size, d, preview = false) => (id === 'map' && preview ? sketch(d) : DRAW[id](d, size));
export const widgetLink = (id, d) => (id === 'flight' && !d.parts ? '' : OPENS[id] || '');

/* What the gallery draws while no flight is loaded; the gallery says so. */
export function sampleData(now = Date.now()) {
  const dep = Math.ceil(now / 900000) * 900000 - 45 * 60000;
  const metar = (direction, speedKt, cover, baseFt, temperatureC, altimeter) => ({ metar: { wind: { direction, speedKt }, visibilityM: 9999, clouds: [{ cover, baseFt }], ceilingFt: baseFt, temperatureC, altimeter } });
  const fixes = [['CYYZ', 43.677, -79.631, 0], ['LINNG', 43.83, -78.9, 14000], ['YTR', 44.12, -77.53, 29000], ['YGK', 44.22, -76.6, 29000], ['TULEG', 44.82, -75.5, 29000], ['OMBRE', 45.21, -74.5, 12000], ['CYUL', 45.47, -73.741, 0]];
  const route = fixes.map(([id, lat, lon, altFt]) => ({ id, lat, lon, altFt }));
  const t = { lat: 44.5, lon: -76.1, alt: 29000, gs: 448, trk: 55, hdg: 55, windDir: 281, windSpd: 76 };
  const total = distanceNm(route[0], route[6]);
  return {
    now, parts: { origin: 'CYYZ', destination: 'CYUL', alternate: 'CYOW', cruise: 'FL290' }, callsign: 'AC 422', names: ['Toronto', 'Montréal'], reg: 'C-FGKN', type: 'A321',
    ofp: { fetchedAt: now - 5400000, units: 'kg', fuel: { block: 5180 }, flight: { cruiseFt: 29000, routeText: '' }, origin: { icao: 'CYYZ', lat: 43.677, lon: -79.631, timezone: -5, sid: 'LINNG4' }, destination: { icao: 'CYUL', lat: 45.47, lon: -73.741, timezone: -5, rwy: '24R', star: 'OMBRE5' }, fixes: fixes.map(([ident, lat, lon, altFt]) => ({ ident, lat, lon, altFt })) },
    dep, arr: dep + 77 * 60000, eta: dep + 75 * 60000, t, phase: { code: 'CRUISE', label: 'Cruise' }, airborne: true, route, total, left: total * .42, fraction: .58,
    along: { legIndex: 4, flownNm: total * .58, totalNm: total }, next: { id: 'TULEG', eta: now + 5 * 60000 }, connection: 'Connected',
    stations: ['CYYZ', 'CYUL', 'CYOW'], weather: { CYYZ: metar(290, 12, 'FEW', 3500, 2, 1019), CYUL: metar(250, 16, 'OVC', 2200, -4, 1012), CYOW: metar(270, 11, 'BKN', 3000, -3, 1014) },
    ready: [['Import the flight plan', 'Done', 'ok'], ['Check the weather', 'Done', 'ok'], ['Calculate take-off speeds', 'Open', ''], ['Send the loadsheet', 'Open', ''], ['Finish the checklist', '4 of 24', '']].map(([task, state, tone]) => ({ app: 'home', task, state, tone })),
    flights: [{ callsign: 'ACA415', registration: 'C-GJWI', depAirport: 'CYUL', arrAirport: 'CYYZ', startTime: now - 86400000 }, { callsign: 'ACA870', registration: 'C-FIVW', depAirport: 'CYUL', arrAirport: 'LFPG', startTime: now - 3 * 86400000 }],
    photo: null, mark: '', airline: null,
  };
}
