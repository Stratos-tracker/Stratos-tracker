/* EFB · Logbook. The same local logbook the tracker writes, no second store. A
 * value the recorder could not measure is left out, never filled in. */

import { esc, fmtFt, fmtNum } from './common.js';
import { getFlights } from '../lib/store.js';
import { glyph } from './icons.js';

const readouts = items => `<div class="ro">${items.map(([label, value]) => `<div><span>${label}</span><b>${value}</b></div>`).join('')}</div>`;

function dateText(ms) {
  const n = Number(ms);
  if (!Number.isFinite(n) || n <= 0) return '—';
  return new Date(n).toISOString().slice(0, 10);
}

function clockText(ms) {
  const n = Number(ms);
  if (!Number.isFinite(n) || n <= 0) return '—';
  return new Date(n).toISOString().slice(11, 16) + 'Z';
}

function durationMinutes(flight) {
  const takeoff = Number(flight.takeoffTime);
  const landing = Number(flight.landingTime);
  if (Number.isFinite(takeoff) && Number.isFinite(landing) && landing > takeoff) return Math.round((landing - takeoff) / 60000);
  const start = Number(flight.startTime);
  const end = Number(flight.endTime);
  if (Number.isFinite(start) && Number.isFinite(end) && end > start) return Math.round((end - start) / 60000);
  return null;
}

function durationText(minutes) {
  if (minutes == null) return '—';
  return `${Math.floor(minutes / 60)}h ${String(minutes % 60).padStart(2, '0')}m`;
}

export async function mount(root, ctx) {
  let flights = [];
  let error = '';
  let query = '';
  let year = '';
  let selectedId = null;
  let destroyed = false;

  root.innerHTML = '<div class="e-loading"><i></i>Opening the logbook…</div>';

  function years() {
    const set = new Set();
    for (const flight of flights) {
      const n = Number(flight.startTime);
      if (Number.isFinite(n) && n > 0) set.add(new Date(n).getUTCFullYear());
    }
    return [...set].sort((a, b) => b - a);
  }

  function filtered() {
    const term = query.trim().toUpperCase();
    return flights
      .filter(flight => {
        if (year && String(new Date(Number(flight.startTime) || 0).getUTCFullYear()) !== year) return false;
        if (!term) return true;
        const haystack = [flight.depAirport, flight.arrAirport, flight.aircraft, flight.registration, flight.callsign, flight.sim]
          .filter(Boolean).join(' ').toUpperCase();
        return haystack.includes(term);
      })
      .sort((a, b) => Number(b.startTime || 0) - Number(a.startTime || 0));
  }

  function totals(rows) {
    let minutes = 0;
    let nm = 0;
    let landings = 0;
    for (const flight of rows) {
      const d = durationMinutes(flight);
      if (d != null) minutes += d;
      if (Number.isFinite(Number(flight.distanceNm))) nm += Number(flight.distanceNm);
      // Same value the Landing column shows; Number(null) is 0, so a missing rate must not count.
      const vs = flight.landing && flight.landing.vsFpm != null ? flight.landing.vsFpm : flight.landingVS;
      if (vs != null && Number.isFinite(Number(vs))) landings += 1;
    }
    return { minutes, nm, landings, count: rows.length };
  }

  const rate = flight => {
    const fpm = flight.landing?.vsFpm ?? flight.landingVS;
    return fpm != null ? `${fmtNum(fpm)} fpm` : '—';
  };

  function detail(flight) {
    const landing = flight.landing || null;
    const track = Array.isArray(flight.track) ? flight.track.length : 0;
    const rows = [['Date', dateText(flight.startTime)], ['Started', clockText(flight.startTime)], ['Flight time', durationText(durationMinutes(flight))], ['Distance', flight.distanceNm != null ? `${fmtNum(flight.distanceNm, 0)} nm` : '—'], ['Highest', flight.maxAlt ? fmtFt(flight.maxAlt) : '—'],
      ['Touchdown', rate(flight)], ['Runway', landing?.runway ? landing.runway.id : '—'], ['Fuel at departure', flight.fuelDep != null ? fmtNum(flight.fuelDep) : '—'], ['Fuel at arrival', flight.fuelArr != null ? fmtNum(flight.fuelArr) : '—'], ['Simulator', flight.sim || '—']];
    return `<section class="e-card" id="log-detail"><h3>${esc(flight.depAirport || '????')} to ${esc(flight.arrAirport || '????')}<em>${esc(flight.callsign || '')}</em><span class="e-spacer"></span><button class="cx-icon" type="button" data-close-detail aria-label="Close">${glyph('close')}</button></h3>
      <p class="e-muted">${esc([flight.aircraft || 'Aircraft not reported', flight.registration].filter(Boolean).join(', '))}. ${flight.recordedBy === 'bridge' ? 'Recorded by Stratos.' : 'Typed in or imported.'}</p>
      <dl class="e-kv gap">${rows.map(([label, value]) => `<dt>${label}</dt><dd>${esc(value)}</dd>`).join('')}</dl>
      ${flight.notes ? `<p class="gap">${esc(flight.notes)}</p>` : ''}
      ${flight.incomplete ? '<div class="e-notice warn gap"><div>The recording stopped before the flight ended. Missing values are left out.</div></div>' : ''}
      ${landing && landing.estimated ? '<p class="e-hint gap">Some landing values are estimates.</p>' : ''}
      <div class="e-row gap">${track > 1 ? `<a class="e-btn" href="pilot.html#/replay?flight=${encodeURIComponent(flight.id)}">Replay the flight</a>` : ''}<a class="e-btn" href="logbook.html">Full logbook</a></div></section>`;
  }

  function render() {
    if (destroyed) return;
    const rows = filtered();
    const stats = totals(rows);
    const selected = flights.find(flight => flight.id === selectedId) || null;
    ctx.setSubtitle(`${flights.length} flight${flights.length === 1 ? '' : 's'}`);
    if (error || !flights.length) {
      root.innerHTML = error ? `<div class="e-notice bad"><div>${esc(error)}</div></div>` : '<div class="e-empty"><b>No flights yet</b><p>Stratos adds each flight here when you fly with the tracker connected.</p><a class="e-btn primary" href="index.html">Open the Flight Deck</a></div>';
      return;
    }
    root.innerHTML = `<div class="find"><label class="e-search">${glyph('search', 18)}<input class="e-input" id="log-search" placeholder="Airport, aircraft, callsign" value="${esc(query)}" aria-label="Search the logbook"></label>
        <select class="e-select lg-year" id="log-year" aria-label="Year"><option value="">Every year</option>${years().map(value => `<option value="${value}" ${String(value) === year ? 'selected' : ''}>${value}</option>`).join('')}</select></div>
      ${readouts([['Flights', fmtNum(stats.count)], ['Flight time', durationText(stats.minutes)], ['Distance', `${fmtNum(stats.nm, 0)} nm`], ['Landings measured', fmtNum(stats.landings)]])}
      <div class="pg ${selected ? 'side-r' : ''} gap"><section class="e-card nl"><div class="flush scroll">${rows.length ? `<table class="e-table lg"><thead><tr><th>Date</th><th>Flight</th><th>Route</th><th>Aircraft</th><th class="num">Time</th><th class="num">Distance</th><th class="num">Touchdown</th></tr></thead>
        <tbody>${rows.map(flight => `<tr data-flight="${esc(flight.id)}" tabindex="0" class="${flight.id === selectedId ? 'is-active' : ''}"><td>${esc(dateText(flight.startTime))}</td><td>${esc(flight.callsign || '—')}</td><td><b>${esc(flight.depAirport || '????')} ${esc(flight.arrAirport || '????')}</b></td><td>${esc([flight.aircraft, flight.registration].filter(Boolean).join(' ') || '—')}</td>
          <td class="num">${durationText(durationMinutes(flight))}</td><td class="num">${flight.distanceNm != null ? `${fmtNum(flight.distanceNm, 0)} nm` : '—'}</td><td class="num">${rate(flight)}</td></tr>`).join('')}</tbody></table>` : '<div class="e-empty-small">Nothing matches. Clear the search or choose another year.</div>'}</div></section>${selected ? detail(selected) : ''}</div>`;

    root.querySelector('#log-search').addEventListener('input', event => {
      query = event.target.value;
      const caret = event.target.selectionStart;
      render();
      const again = root.querySelector('#log-search');
      again.focus();
      if (caret != null) again.setSelectionRange(caret, caret);
    });
    root.querySelector('#log-year').addEventListener('change', event => { year = event.target.value; render(); });
    root.querySelectorAll('[data-flight]').forEach(row => {
      const open = () => { selectedId = row.dataset.flight; render(); };
      row.addEventListener('click', open);
      row.addEventListener('keydown', event => { if (event.key === 'Enter') open(); });
    });
    root.querySelector('[data-close-detail]')?.addEventListener('click', () => { selectedId = null; render(); });
  }

  try {
    flights = await getFlights();
    flights = Array.isArray(flights) ? flights : [];
  } catch (loadError) {
    error = `The logbook could not be read: ${loadError.message}`;
  }
  render();

  return { destroy() { destroyed = true; } };
}
