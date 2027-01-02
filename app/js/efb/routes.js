/* EFB · Route Finder. Real airline flights, those in the air now, or made-up ones,
 * filtered by kind, region, aircraft, airline, airports and flight time, each ready
 * to plan in SimBrief. Data and estimates: lib/routefinder.js. */

import { esc } from './common.js';
import { AIRLINES } from '../lib/airlines.js';
import { BUNDLED_AIRPORTS } from '../data/airports.js';
import { CARRIERS, KINDS, REGIONS } from '../data/carriers.js';
import { DURATIONS, ROUTE_TYPES, TIME_STEPS, durationRange, withLimit, findRoutes, findAllRoutes, inventRoutes, warmRoutes, simbriefUrl, parkedAt, standAt, standQuery } from '../lib/routefinder.js';
import { hedgedOverpass } from './groundchart.js';

const PREFS = 'stratos.efb.routes';
const PAGE = 12; // flights found at a time
const fmtBlock = m => `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, '0')}m`;
const SOURCES = [['real', 'Real'], ['live', 'In the air'], ['fictional', 'Fictional']];
const BLANK = { type: '', airline: '', from: '', to: '', kind: '', region: '', duration: '-', source: 'real' };
// Starting points for a pilot with no flight in mind: each sets the form and searches.
const IDEAS = [
  ['Challenging airport', 'Innsbruck, Queenstown, Kathmandu and others', { kind: 'tricky' }],
  ['Island flight', 'Under two hours, to or from an island', { kind: 'island', duration: '60-120' }],
  ['Regional hop', 'A turboprop or small jet, under an hour', { kind: 'regional', duration: '-60' }],
  ['Cargo run', 'FedEx, UPS, Cargolux and others', { kind: 'cargo' }],
  ['Long haul', 'More than eight hours', { duration: '480-' }],
  ['Fictional flight', 'A believable route that Stratos makes up', { source: 'fictional' }],
];
const AIRLINE_NAMES = new Map([...[...CARRIERS.values()].map(c => [c.icao, c.name]), ...AIRLINES.map(a => [a.icao, a.name])]);

// adsb.lol sends no CORS headers: the hosted site and the dev server proxy it
// at /api/traffic (as the map does); the desktop app can fetch it directly.
let proxy = null;
async function useProxy() {
  if (proxy !== null) return proxy;
  if (location.protocol === 'https:') return (proxy = true);
  try { proxy = (await fetch('/api/traffic', { cache: 'no-store' })).status === 400; } catch (_) { proxy = false; }
  return proxy;
}
const lists = new Map(); // url -> { at, list }, used again for 5 minutes: the feed refuses quick repeats
async function fetchTraffic(url) {
  const kept = lists.get(url);
  if (kept && Date.now() - kept.at < 300000) return kept.list;
  const response = await fetch((await useProxy()) ? `/api/traffic?url=${encodeURIComponent(url)}` : url, { cache: 'no-store' });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const list = await response.json();
  lists.set(url, { at: Date.now(), list });
  return list;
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
  let prefs = { ...BLANK };
  try {
    const kept = JSON.parse(localStorage.getItem(PREFS) || '{}');
    for (const key of Object.keys(BLANK)) if (typeof kept[key] === 'string') prefs[key] = kept[key];
  } catch (_) { /* defaults */ }
  const logoFor = icao => (AIRLINES.find(a => a.icao === icao) || {}).logo;

  const field = (id, label, value, list, max, hint) => `<div class="e-field"><label for="rf-${id}">${label}</label><input class="e-input" id="rf-${id}" ${list ? `list="rf-${list}"` : ''} placeholder="${hint}" value="${esc(value)}" autocomplete="off" spellcheck="false" maxlength="${max}"></div>`;
  const options = (id, items, value, label) => `<datalist id="rf-${id}">${items.map(item => `<option value="${item[value]}">${esc(item[label])}</option>`).join('')}</datalist>`;
  const select = (id, label, any, items) => `<div class="e-field"><label for="rf-${id}">${label}</label><select class="e-select" id="rf-${id}"><option value="">${any}</option>${items.map(i => `<option value="${i.id}">${esc(i.label)}</option>`).join('')}</select></div>`;
  const limit = (end, label, none) => `<div class="e-field"><label for="rf-${end}">${label}</label><select class="e-select" id="rf-${end}" data-limit="${end}"><option value="0">${none}</option>${TIME_STEPS.map(t => `<option value="${t}">${fmtBlock(t)}</option>`).join('')}</select></div>`;
  root.innerHTML = `<div class="pg side rf">
      <form class="e-card" id="rf-form"><h2>Find a flight to fly</h2>
        <div class="e-seg wide" role="group" aria-label="Which flights">${SOURCES.map(([id, label]) => `<button type="button" data-source="${id}">${label}</button>`).join('')}</div>
        <p class="e-hint rf-about" id="rf-about"></p>
        <div class="rf-in">${select('kind', 'Kind of flight', 'Any kind', KINDS)}${select('region', 'Departing from', 'Anywhere', REGIONS)}
        ${field('from', 'From', prefs.from, 'airports', 4, 'Any')}${field('to', 'To', prefs.to, 'airports', 4, 'Any')}
        ${field('type', 'Aircraft', prefs.type, 'types', 4, 'Any')}${field('airline', 'Airline', prefs.airline, 'airlines', 3, 'Any')}</div>
        <div class="e-field gap"><span class="e-label" id="rf-tlabel">Flight time</span>
          <div class="rf-time" role="group" aria-labelledby="rf-tlabel">${DURATIONS.map(d => `<button type="button" data-time="${d.id}">${d.label}</button>`).join('')}</div>
          <div class="rf-in rf-exact">${limit('min', 'At least', 'No minimum')}${limit('max', 'At most', 'No maximum')}</div></div>
        <button class="e-btn primary gap rf-go" type="submit">Find flights</button>
        <p class="e-hint gap">Routes from Virtual Radar Server, live flights from adsb.lol and adsbdb, stands from OpenStreetMap contributors. Flight times are estimates.</p>
        ${options('types', ROUTE_TYPES, 'code', 'label')}${options('airports', BUNDLED_AIRPORTS, 'id', 'name')}${options('airlines', [...AIRLINE_NAMES].map(([icao, name]) => ({ icao, name })), 'icao', 'name')}
      </form>
      <div class="stack"><div id="rf-status" role="status"></div><div id="rf-results"></div>
        <section class="e-card" id="rf-ideas"><h2>Need an idea?</h2><div class="rf-ideas">${IDEAS.map(([title, text], i) => `<button type="button" data-idea="${i}"><b>${title}</b><span>${text}</span></button>`).join('')}</div></section></div>
    </div>`;

  const status = root.querySelector('#rf-status');
  const list = root.querySelector('#rf-results');
  const ideas = root.querySelector('#rf-ideas');
  const form = root.querySelector('#rf-form');
  const boxes = Object.fromEntries(['type', 'airline', 'from', 'to', 'kind', 'region'].map(id => [id, root.querySelector(`#rf-${id}`)]));
  const readForm = () => { for (const [id, box] of Object.entries(boxes)) prefs[id] = id === 'kind' || id === 'region' ? box.value : box.value.trim().toUpperCase(); };
  function showForm() {
    for (const [id, box] of Object.entries(boxes)) box.value = prefs[id];
    root.querySelectorAll('[data-source]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.source === prefs.source)));
    root.querySelectorAll('[data-time]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.time === prefs.duration)));
    const [min, max] = durationRange(prefs.duration);
    root.querySelector('#rf-min').value = min;
    root.querySelector('#rf-max').value = max === Infinity ? 0 : max;
    root.querySelector('#rf-about').textContent = { real: 'Flights that airlines really fly.', live: 'Real flights that are airborne or taxiing now.', fictional: 'Stratos makes these up. One may match a real flight by chance.' }[prefs.source];
  }
  const valid = () => (!prefs.type || /^[A-Z0-9]{2,4}$/.test(prefs.type)) && (!prefs.airline || /^[A-Z]{3}$/.test(prefs.airline)) && [prefs.from, prefs.to].every(c => !c || /^[A-Z0-9]{4}$/.test(c));
  /** The next search's first files are read while the pilot is still choosing. */
  const readAhead = () => { if (prefs.source === 'real' && valid()) warmRoutes({ ...prefs, fetchText }); };

  // One OpenStreetMap stand query per airport for the life of the page.
  const standsByAirport = new Map();
  const standsAt = apt => {
    if (!standsByAirport.has(apt.icao)) standsByAirport.set(apt.icao, hedgedOverpass(standQuery(apt.lat, apt.lon)).then(r => r.ways));
    return standsByAirport.get(apt.icao);
  };
  let shown = []; // the flights listed now
  // A parked aircraft names its real stand under the airport it is parked at.
  async function fillStands(from) {
    await Promise.all(shown.slice(from).map(async (f, k) => {
      const i = from + k;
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
    const [tone, state] = f.fictional ? ['', 'Fictional'] : !live ? [] : parked === 'origin' ? ['accent', 'At the gate'] : parked === 'destination' ? ['', 'Arrived'] : ['good', f.onGround ? 'Taxiing' : 'In the air'];
    const airline = AIRLINE_NAMES.get(f.airline) || f.airlineName || f.airline;
    const place = (apt, end) => `<div><b>${esc(apt.icao)}</b><span>${esc(apt.city || apt.name)}</span>${slot(end)}</div>`;
    return `<article class="rf-row">
      <div class="rf-id">${logo ? `<img src="${esc(logo)}" alt="">` : ''}<div><b>${esc(f.callsign)}</b><span>${esc(airline)}</span></div></div>
      ${place(f.origin, 'origin')}<div class="rf-leg"><span>${fmtBlock(f.blockMinutes)}</span><i></i><span>${f.distanceNm.toLocaleString('en-US')} nm</span></div>${place(f.destination, 'destination')}
      <div class="rf-type">${f.type ? `<b>${esc(f.type)}</b><span>${f.typical ? 'Usual type' : esc(f.registration || '')}</span>` : ''}${state ? `<span class="e-badge ${tone}">${state}</span>` : ''}</div>
      <a class="e-btn small" ${window.stratosDesktop?.simbriefPage ? `href="#/simbrief${esc(new URL(simbriefUrl(f)).search)}"` : `href="${esc(simbriefUrl(f))}" target="_blank" rel="noopener"`} aria-label="Plan ${esc(f.callsign)} in SimBrief">SimBrief</a>
    </article>`;
  }

  // On a phone the list starts below the form: brought up once there are enough flights to fill the screen.
  const reveal = () => { if (list.getBoundingClientRect().top > innerHeight * 0.7) list.scrollIntoView({ block: 'start', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' }); };
  let run = 0;
  async function search(more = false) {
    const mine = ++run;
    const current = () => !destroyed && mine === run;
    if (!more) readForm();
    try { localStorage.setItem(PREFS, JSON.stringify(prefs)); } catch (_) { /* optional */ }
    if (!more) { shown = []; list.innerHTML = ''; }
    ideas.hidden = true;
    const wrong = prefs.type && !/^[A-Z0-9]{2,4}$/.test(prefs.type) ? 'Type an aircraft code such as B738.' : prefs.airline && !/^[A-Z]{3}$/.test(prefs.airline) ? 'Type a three-letter airline code such as BAW.' : valid() ? '' : 'Type four-letter airport codes such as EGLL.';
    if (wrong) { status.innerHTML = `<div class="e-notice warn"><div>${wrong}</div></div>`; return; }
    let { source } = prefs, note = '';
    const before = shown.length, moreKey = () => list.querySelector('[data-more]');
    const busy = text => { if (!shown.length) status.innerHTML = `<div class="e-loading"><i></i>${text}</div>`; };
    busy(source === 'live' ? 'Finding live flights…' : 'Finding flights…');
    if (more) { moreKey().disabled = true; moreKey().textContent = 'Finding more…'; }
    // Each flight is listed the moment it is found.
    const onFound = f => {
      if (!current()) return;
      if (!shown.length) {
        status.innerHTML = note;
        list.innerHTML = `<section class="e-card"><h2><span data-count></span><em>${{ real: 'Real routes', live: 'In the air now', fictional: 'Made up by Stratos' }[source]}</em></h2><div class="flush" data-rows></div><button class="e-btn rf-more" type="button" data-more hidden>More flights</button></section>`;
      }
      shown.push(f);
      list.querySelector('[data-rows]').insertAdjacentHTML('beforeend', card(f, source === 'live', shown.length - 1));
      list.querySelector('[data-count]').textContent = `${shown.length} flight${shown.length === 1 ? '' : 's'}`;
      if (shown.length === 5) reveal();
    };
    const find = () => ({ real: findAllRoutes, live: findRoutes, fictional: inventRoutes })[source]({
      ...prefs, limit: PAGE, skip: shown.map(f => f.callsign), fetchTraffic, fetchRoute, fetchText, onFound,
      onProgress: p => { if (current() && source === 'live') busy(`Checking live flights, ${p.looked} so far`); },
    });
    try {
      const { results } = await find().catch(error => {
        if (source !== 'live' || !current()) throw error;
        if (shown.length) return { results: [] };
        source = 'real';
        note = '<div class="e-notice warn"><div>The live flight feed is not answering. These are known flights instead, in the air or not.</div></div>';
        return find();
      });
      if (!current()) return;
      if (source === 'live') fillStands(before);
      if (shown.length) {
        if (shown.length < 5) reveal();
        moreKey().hidden = results.length < PAGE;
        moreKey().disabled = false;
        moreKey().textContent = 'More flights';
      } else status.innerHTML = `${note}<div class="e-empty"><b>${{ live: 'No such flight is in the air', real: 'No known route matches', fictional: 'No flight fits all of that' }[source]}</b><p>Try another flight time or kind of flight, or set a box back to Any.</p></div>`;
      if (source === 'real') readAhead();
    } catch (error) {
      if (current()) status.innerHTML = `<div class="e-notice bad"><div>${esc(error.message)}</div></div>`;
    }
  }

  form.addEventListener('submit', event => { event.preventDefault(); search(); });
  // Once flights are listed, a tap on a choice lists the new ones; typed boxes wait for the button.
  const chosen = () => { showForm(); if (ideas.hidden) search(); else readAhead(); };
  form.addEventListener('click', event => {
    const { source, time } = event.target.closest('button')?.dataset || {};
    if (!source && !time) return;
    readForm();
    if (source) prefs.source = source; else prefs.duration = time;
    chosen();
  });
  form.addEventListener('change', event => {
    readForm();
    const { limit: end } = event.target.dataset;
    if (end) prefs.duration = withLimit(prefs.duration, end, Number(event.target.value));
    if (event.target.matches('select')) chosen(); else readAhead();
  });
  ideas.addEventListener('click', event => {
    const key = event.target.closest('[data-idea]');
    if (!key) return;
    prefs = { ...BLANK, ...IDEAS[key.dataset.idea][2] };
    showForm();
    search();
  });
  list.addEventListener('click', event => { if (event.target.closest('[data-more]')) search(true); });
  if (!durationRange(prefs.duration).every(t => !t || t === Infinity || TIME_STEPS.includes(t))) prefs.duration = '-';
  if (!SOURCES.some(([id]) => id === prefs.source)) prefs.source = 'real';
  showForm();
  readAhead();
  return { destroy() { destroyed = true; } };
}
