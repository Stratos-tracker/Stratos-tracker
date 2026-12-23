/* EFB · Route Finder. Real airline flights, every known route or only those in the
 * air now, filtered by aircraft, airline, airports and flight time, each ready to
 * plan in SimBrief. Data and estimates: lib/routefinder.js. */

import { esc } from './common.js';
import { AIRLINES } from '../lib/airlines.js';
import { BUNDLED_AIRPORTS } from '../data/airports.js';
import { ROUTE_TYPES, findRoutes, findAllRoutes, simbriefUrl, parkedAt, standAt, standQuery } from '../lib/routefinder.js';
import { hedgedOverpass } from './groundchart.js';

const PREFS = 'stratos.efb.routes';
const fmtBlock = m => `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, '0')}m`;
// The flight-time slider, in minutes; an end stop means "or less" / "or more".
const DUR_MIN = 30, DUR_MAX = 1260, DUR_STEP = 15;
const fmtDur = m => (m < 60 ? `${m}m` : `${Math.floor(m / 60)}h${m % 60 ? ` ${String(m % 60).padStart(2, '0')}m` : ''}`);

// adsb.lol sends no CORS headers: the hosted site and the dev server proxy it
// at /api/traffic (as the map does); the desktop app can fetch it directly.
let proxy = null;
async function useProxy() {
  if (proxy !== null) return proxy;
  if (location.protocol === 'https:') return (proxy = true);
  try { proxy = (await fetch('/api/traffic', { cache: 'no-store' })).status === 400; } catch (_) { proxy = false; }
  return proxy;
}
async function fetchTraffic(url) {
  const response = await fetch((await useProxy()) ? `/api/traffic?url=${encodeURIComponent(url)}` : url, { cache: 'no-store' });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.json();
}
// 404 is "no route known" (an answer); anything else failed and is retried next time.
const fetchRoute = callsign => fetch(`https://api.adsbdb.com/v0/callsign/${encodeURIComponent(callsign)}`).then(r => {
  if (r.status === 404) return null;
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return r.json();
});
// The route and airport files are static on GitHub (CORS-open); a missing airline file is a 404.
const fetchText = url => fetch(url).then(r => {
  if (r.status === 404) return null;
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return r.text();
});

export async function mount(root) {
  let destroyed = false;
  let prefs = { type: '', airline: '', from: '', to: '', durMin: DUR_MIN, durMax: DUR_MAX, live: false };
  try { prefs = { ...prefs, ...JSON.parse(localStorage.getItem(PREFS) || '{}') }; } catch (_) { /* defaults */ }
  const logoFor = icao => (AIRLINES.find(a => a.icao === icao) || {}).logo;

  const field = (id, label, value, list, max, hint) => `<div class="e-field"><label for="rf-${id}">${label}</label><input class="e-input" id="rf-${id}" ${list ? `list="rf-${list}"` : ''} placeholder="${hint}" value="${esc(value)}" autocomplete="off" spellcheck="false" maxlength="${max}"></div>`;
  const options = (id, items, value, label) => `<datalist id="rf-${id}">${items.map(item => `<option value="${item[value]}">${esc(item[label])}</option>`).join('')}</datalist>`;
  root.innerHTML = `<div class="pg side rf">
      <form class="e-card" id="rf-form"><h3>Find a flight to fly</h3><div class="rf-in">
        ${field('from', 'From', prefs.from, 'airports', 4, 'Any')}${field('to', 'To', prefs.to, 'airports', 4, 'Any')}
        ${field('type', 'Aircraft', prefs.type, 'types', 4, 'Any')}${field('airline', 'Airline', prefs.airline, 'airlines', 3, 'Any')}</div>
        <div class="e-field gap"><span class="e-label">Flight time <output id="rf-dlabel"></output></span>
          <div class="rf-track"><i id="rf-fill"></i>
            <input type="range" id="rf-dmin" min="${DUR_MIN}" max="${DUR_MAX}" step="${DUR_STEP}" value="${prefs.durMin}" aria-label="Shortest flight time">
            <input type="range" id="rf-dmax" min="${DUR_MIN}" max="${DUR_MAX}" step="${DUR_STEP}" value="${prefs.durMax}" aria-label="Longest flight time"></div></div>
        <label class="cab-switch"><input type="checkbox" class="e-switch" id="rf-now" ${prefs.live ? 'checked' : ''}><span>Only flights in the air right now</span></label>
        <button class="e-btn primary gap rf-go" type="submit">Find flights</button>
        <p class="e-hint gap">Routes from Virtual Radar Server, live flights from adsb.lol and adsbdb, stands from OpenStreetMap contributors. Flight times are estimates.</p>
        ${options('types', ROUTE_TYPES, 'code', 'label')}${options('airports', BUNDLED_AIRPORTS, 'id', 'name')}${options('airlines', AIRLINES, 'icao', 'name')}
      </form>
      <div class="stack"><div id="rf-status"><div class="e-empty"><b>Real airline flights</b><p>Leave a box on Any to search everything, then press Find flights.</p></div></div><div id="rf-results"></div></div>
    </div>`;

  const status = root.querySelector('#rf-status');
  const list = root.querySelector('#rf-results');
  const typeIn = root.querySelector('#rf-type');
  const airlineIn = root.querySelector('#rf-airline');
  const fromIn = root.querySelector('#rf-from');
  const toIn = root.querySelector('#rf-to');
  root.querySelector('#rf-now').addEventListener('change', event => { prefs.live = event.target.checked; });

  const dMin = root.querySelector('#rf-dmin'), dMax = root.querySelector('#rf-dmax');
  function syncDur(moved) {
    let lo = +dMin.value, hi = +dMax.value;
    if (lo > hi) { if (moved === dMin) hi = lo; else lo = hi; dMin.value = lo; dMax.value = hi; }
    prefs.durMin = lo; prefs.durMax = hi;
    const pct = v => ((v - DUR_MIN) / (DUR_MAX - DUR_MIN)) * 100;
    root.querySelector('#rf-fill').style.cssText = `left:${pct(lo)}%;right:${100 - pct(hi)}%`;
    root.querySelector('#rf-dlabel').textContent = lo === DUR_MIN && hi === DUR_MAX ? 'Any length'
      : lo === DUR_MIN ? `Up to ${fmtDur(hi)}` : hi === DUR_MAX ? `${fmtDur(lo)} or more` : lo === hi ? fmtDur(lo) : `${fmtDur(lo)} to ${fmtDur(hi)}`;
    dMin.style.zIndex = lo > DUR_MAX - 60 ? 3 : ''; // keep the low thumb reachable when both sit at the top
  }
  dMin.addEventListener('input', () => syncDur(dMin));
  dMax.addEventListener('input', () => syncDur(dMax));
  syncDur();

  // One OpenStreetMap stand query per airport for the life of the page.
  const standsByAirport = new Map();
  const standsAt = apt => {
    if (!standsByAirport.has(apt.icao)) standsByAirport.set(apt.icao, hedgedOverpass(standQuery(apt.lat, apt.lon)).then(r => r.ways));
    return standsByAirport.get(apt.icao);
  };
  // A parked aircraft names its real stand under the airport it is parked at.
  async function fillStands(results) {
    await Promise.all(results.map(async (f, i) => {
      const end = parkedAt(f);
      if (!end) return;
      const ways = await standsAt(f[end]).catch(() => null);
      const slot = !destroyed && list.querySelector(`[data-stand="${i}-${end}"]`);
      if (!slot) return;
      const stand = ways && standAt(ways, f);
      slot.textContent = stand ? `${stand.kind === 'gate' ? 'Gate' : 'Stand'} ${stand.ref}` : 'Parked';
      slot.title = stand ? `Where the aircraft is parked now, matched to OpenStreetMap (${stand.metres} m)` : 'Parked here, but OpenStreetMap labels no stand at this spot';
      slot.hidden = false;
    }));
  }

  function card(f, live, i) {
    const logo = logoFor(f.airline);
    const parked = live && parkedAt(f);
    const slot = end => (parked === end ? `<em data-stand="${i}-${end}" hidden></em>` : '');
    const [tone, state] = !live ? [] : parked === 'origin' ? ['accent', 'At the gate'] : parked === 'destination' ? ['', 'Arrived'] : ['good', f.onGround ? 'Taxiing' : 'In the air'];
    const airline = f.airlineName || AIRLINES.find(a => a.icao === f.airline)?.name || f.airline;
    const place = (apt, end) => `<div><b>${esc(apt.icao)}</b><span>${esc(apt.city || apt.name)}</span>${slot(end)}</div>`;
    return `<article class="rf-row">
      <div class="rf-id">${logo ? `<img src="${esc(logo)}" alt="">` : ''}<div><b>${esc(f.callsign)}</b><span>${esc(airline)}</span></div></div>
      ${place(f.origin, 'origin')}<div class="rf-leg"><span>${fmtBlock(f.blockMinutes)}</span><i></i><span>${f.distanceNm.toLocaleString('en-US')} nm</span></div>${place(f.destination, 'destination')}
      <div class="rf-type">${f.type ? `<b>${esc(f.type)}</b><span>${f.typical ? 'Usual type' : esc(f.registration || '')}</span>` : ''}${state ? `<span class="e-badge ${tone}">${state}</span>` : ''}</div>
      <a class="e-btn small" ${window.stratosDesktop?.simbriefPage ? `href="#/simbrief${esc(new URL(simbriefUrl(f)).search)}"` : `href="${esc(simbriefUrl(f))}" target="_blank" rel="noopener"`} aria-label="Plan ${esc(f.callsign)} in SimBrief">SimBrief</a>
    </article>`;
  }

  async function search() {
    prefs.type = typeIn.value.trim().toUpperCase();
    prefs.airline = airlineIn.value.trim().toUpperCase();
    prefs.from = fromIn.value.trim().toUpperCase();
    prefs.to = toIn.value.trim().toUpperCase();
    try { localStorage.setItem(PREFS, JSON.stringify(prefs)); } catch (_) { /* optional */ }
    if (prefs.type && !/^[A-Z0-9]{2,4}$/.test(prefs.type)) { status.innerHTML = '<div class="e-notice warn"><div>Type an aircraft code such as B738.</div></div>'; return; }
    if (prefs.airline && !/^[A-Z]{3}$/.test(prefs.airline)) { status.innerHTML = '<div class="e-notice warn"><div>Type a three-letter airline code such as BAW.</div></div>'; return; }
    if ([prefs.from, prefs.to].some(c => c && !/^[A-Z0-9]{4}$/.test(c))) { status.innerHTML = '<div class="e-notice warn"><div>Type four-letter airport codes such as EGLL.</div></div>'; return; }
    const live = prefs.live;
    list.innerHTML = '';
    status.innerHTML = `<div class="e-loading"><i></i>${live ? 'Finding live flights…' : 'Finding real routes…'}</div>`;
    try {
      const { results, pool } = await (live ? findRoutes : findAllRoutes)({
        ...prefs, duration: [prefs.durMin <= DUR_MIN ? 0 : prefs.durMin, prefs.durMax >= DUR_MAX ? Infinity : prefs.durMax], fetchTraffic, fetchRoute, fetchText,
        onProgress: p => { if (!destroyed) status.innerHTML = `<div class="e-loading"><i></i>${p.found} found, ${p.looked} flights checked</div>`; },
      });
      if (destroyed) return;
      list.innerHTML = results.length ? `<section class="e-card"><h3>${results.length} flight${results.length === 1 ? '' : 's'}<em>from ${pool.toLocaleString('en-US')} ${live ? 'in the air now' : 'known routes'}</em></h3><div class="flush">${results.map((f, i) => card(f, live, i)).join('')}</div></section>` : '';
      if (live) fillStands(results);
      status.innerHTML = results.length
        ? ''
        : `<div class="e-empty"><b>${live ? 'No such flight is in the air' : 'No known route matches'}</b><p>${!live && !pool && !prefs.airline ? 'Choose an airline, widen the flight time or set a box back to Any.' : 'Widen the flight time or set a box back to Any.'}</p></div>`;
    } catch (error) {
      if (!destroyed) status.innerHTML = `<div class="e-notice bad"><div>${esc(error.message)}</div></div>`;
    }
  }

  root.querySelector('#rf-form').addEventListener('submit', event => { event.preventDefault(); search(); });
  return { destroy() { destroyed = true; } };
}
