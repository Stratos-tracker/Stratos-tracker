/* EFB · Flight.
 *
 * The flight folder: the stored SimBrief plan the Flight Deck also uses, split
 * the way a dispatch package is. A value the plan does not carry is shown as
 * missing, and an edited route says so.
 */

import {
  esc, fmtAge, fmtDateUtc, fmtFl, fmtMinutes, fmtNum, fmtUtc, onPlanChange,
  plannedRouteFromOfp, refreshPlan, weatherFor,
} from './common.js';
import { buildSummary, ofpRouteLine } from '../lib/flightsummary.js';
import { parseMetar } from '../lib/routeweather.js';
import { CATEGORY_TONE, metarRows, planAirports, readout, tabs } from './ui.js';
import { planeGlyph } from './icons.js';

const TABS = [['summary', 'Summary'], ['navlog', 'Navigation log'], ['load', 'Load and fuel'], ['weather', 'Weather'], ['release', 'Flight plan (OFP)']];
const missing = '<span class="e-muted">Not in plan</span>';

export async function mount(root, ctx) {
  let destroyed = false;
  let tab = TABS.some(([id]) => id === ctx.params.get('tab')) ? ctx.params.get('tab') : 'summary';
  const metars = {};

  async function loadWeather() {
    const ofp = ctx.plan()?.ofp;
    if (!ofp) return;
    await Promise.all(planAirports(ofp).map(async ([, code]) => {
      const record = await weatherFor(code);
      if (record && record.metar) metars[code] = record;
    }));
    if (!destroyed) render();
  }

  const proc = (summary, key) => summary.procedures.find(row => row.key === key)?.value;
  const weather = (summary, role) => summary.weather.stations.find(row => row.role === role);

  function endPanel(title, place, role, summary, time, items) {
    const station = weather(summary, role);
    return `<section class="e-card">
      <h3>${title}<span class="e-spacer"></span>${station?.category ? `<span class="e-badge ${CATEGORY_TONE[station.category] || ''}">${esc(station.category)}</span>` : ''}</h3>
      <div class="fl-end"><b>${esc(place.icao || '----')}</b><span>${esc(place.name || '')}</span><time>${time ? esc(fmtUtc(time)) : '—'}</time></div>
      <div class="ro">${items.map(([label, value]) => readout(label, value ? esc(value) : '—')).join('')}</div>
      ${station?.metar ? `<code class="e-code gap">${esc(station.metar)}</code>` : ''}
      <div class="e-row gap"><a class="e-btn small" href="#/charts?icao=${esc(place.icao || '')}">Charts</a><a class="e-btn small" href="#/airport?icao=${esc(place.icao || '')}">Airport</a><a class="e-btn small" href="#/weather?icao=${esc(place.icao || '')}">Weather</a></div>
    </section>`;
  }

  /* A weight against its structural limit. */
  function limitRow(row) {
    if (!row || row.value == null) return '';
    const share = row.limit ? row.value / row.limit : null;
    const left = row.limit ? row.limit - row.value : null;
    return `<div class="lim"><span>${esc(row.label.match(/\((\w+)\)/)?.[1] || row.label)}</span><b>${fmtNum(row.value)}</b>
      ${share == null ? '<i class="e-muted">No limit in plan</i>' : `<div class="e-bar" data-state="${row.over ? 'bad' : share > 0.98 ? 'warn' : 'good'}"><b style="width:${Math.min(100, share * 100).toFixed(1)}%"></b></div><i class="${row.over ? 'is-bad' : ''}">${row.over ? `${fmtNum(-left)} over` : `${fmtNum(left)} under`} ${fmtNum(row.limit)}</i>`}</div>`;
  }

  function summaryTab(ofp, summary) {
    const o = ofp || {};
    const by = key => summary.weights.find(row => row.key === key);
    const unit = summary.units.weight;
    const fuel = key => { const row = summary.fuel.find(item => item.key === key); return row && row.value != null ? `${fmtNum(row.value)} <small>${unit}</small>` : '—'; };
    const flight = o.flight || {};
    const line = ofp ? ofpRouteLine(ofp) : summary.route.waypoints.map(point => point.id).join(' ');
    return `<div class="ro fl-strip">
        ${readout('Block time', o.times?.blockMin != null ? esc(fmtMinutes(o.times.blockMin)) : '—')}
        ${readout('Flight time', o.times?.enrouteMin != null ? esc(fmtMinutes(o.times.enrouteMin)) : '—')}
        ${readout('Distance', summary.route.totalNm != null ? `${fmtNum(summary.route.totalNm)} <small>nm</small>` : '—')}
        ${readout('Cruise', flight.cruiseFt ? esc(fmtFl(flight.cruiseFt)) : '—')}
        ${readout('Speed', flight.cruiseMach ? `M${esc(String(flight.cruiseMach).replace(/^0?/, ''))}` : flight.cruiseTasKt ? `${esc(flight.cruiseTasKt)} kt` : '—')}
        ${readout('Cost index', flight.costIndex != null ? esc(flight.costIndex) : '—')}
        ${readout('Block fuel', fuel('block'))}
        ${readout('Alternate', esc(o.alternate?.icao || '—'))}
      </div>
      <div class="pg two">
        ${endPanel('Departure', o.origin || { icao: summary.route.waypoints[0]?.id }, 'departure', summary, o.times?.depUtc, [['Runway', proc(summary, 'depRwy')], ['SID', proc(summary, 'sid')]])}
        ${endPanel('Arrival', o.destination || { icao: summary.route.waypoints.at(-1)?.id }, 'destination', summary, o.times?.arrUtc, [['Runway', proc(summary, 'arrRwy')], ['STAR', proc(summary, 'star')], ['Approach', proc(summary, 'approach')]])}
        <section class="e-card"><h3>Filed route<span class="e-spacer"></span>${line ? '<button class="e-btn small" type="button" data-copy>Copy</button>' : ''}</h3>${line ? `<code class="e-code fl-route">${esc(line)}</code>` : missing}
          ${ofp ? `<dl class="e-kv gap"><dt>Date</dt><dd>${esc(fmtDateUtc(o.times?.depUtc))}</dd><dt>Aircraft</dt><dd>${esc([o.aircraft?.icao, o.aircraft?.reg].filter(Boolean).join('  ') || '—')}</dd><dt>AIRAC cycle</dt><dd>${esc(o.airac || '—')}</dd><dt>Imported</dt><dd>${esc(fmtAge(o.fetchedAt))}</dd></dl>` : ''}</section>
        <section class="e-card"><h3>Weights against limits<em>${unit}</em></h3>${summary.weights.length ? `<div class="lims">${limitRow(by('zfw'))}${limitRow(by('tow'))}${limitRow(by('lw'))}</div>` : '<p class="e-muted">SimBrief sent no weights with this plan.</p>'}
          <div class="e-row gap"><a class="e-btn small" href="#/weightbalance">Loadsheet</a><a class="e-btn small" href="#/performance">Performance</a><a class="e-btn small" href="#/fuel">Fuel</a></div></section>
      </div>`;
  }

  function navlogTab(ofp, summary) {
    const { route } = summary;
    if (!route.waypoints.length) return '<div class="e-empty"><b>No waypoints</b><p>This plan came without a navigation log.</p></div>';
    const airway = new Map((ofp?.fixes || []).map(fix => [fix.ident, fix.viaAirway]));
    return `<div class="e-card"><div class="scroll flush nl"><table class="e-table">
      <thead><tr><th>Waypoint</th><th>Via</th><th class="num">Track</th><th class="num">Level</th><th class="num">Leg</th><th class="num">Flown</th><th class="num">To go</th><th class="num">Time</th></tr></thead>
      <tbody>${route.waypoints.map(point => `<tr>
        <td><b>${esc(point.id)}</b>${point.name && point.name !== point.id ? ` <span class="e-muted">${esc(point.name)}</span>` : ''}</td>
        <td>${esc(airway.get(point.id) || '')}</td>
        <td class="num">${point.courseDeg != null ? `${String(point.courseDeg).padStart(3, '0')}°` : ''}</td>
        <td class="num">${point.altFt ? esc(fmtFl(point.altFt)) : ''}</td>
        <td class="num">${point.legNm != null ? fmtNum(point.legNm) : ''}</td>
        <td class="num">${point.cumNm != null ? fmtNum(point.cumNm) : ''}</td>
        <td class="num">${point.cumNm != null && route.totalNm != null ? fmtNum(Math.max(0, route.totalNm - point.cumNm)) : ''}</td>
        <td class="num">${point.estMin != null ? esc(fmtMinutes(point.estMin)) : ''}</td></tr>`).join('')}</tbody></table></div></div>
      <p class="e-hint gap">Distances in nautical miles. Time is from takeoff, spread evenly along the route.</p>`;
  }

  function loadTab(ofp, summary) {
    if (!summary.weights.length && !summary.fuel.length) return '<div class="e-empty"><b>No load or fuel figures</b><p>SimBrief sent neither with this plan.</p></div>';
    const unit = summary.units.weight;
    const block = summary.fuel.find(row => row.key === 'block')?.value || 0;
    const rows = keys => keys.map(key => summary.fuel.find(row => row.key === key)).filter(row => row && row.value != null);
    const fuelRow = row => `<div class="lim"><span>${esc(row.label)}</span><b>${fmtNum(row.value)}</b><div class="e-bar"><b style="width:${block ? Math.min(100, row.value / block * 100).toFixed(1) : 0}%"></b></div><i>${block ? `${Math.round(row.value / block * 100)}%` : ''}</i></div>`;
    return `<div class="pg two">
      <section class="e-card"><h3>Weights<em>${unit}</em></h3><dl class="e-kv">${summary.weights.map(row => `<dt>${esc(row.label)}</dt><dd class="${row.over ? 'is-bad' : ''}">${row.value != null ? fmtNum(row.value) : esc(row.text || '—')}${row.limit ? ` <span class="e-muted">max ${fmtNum(row.limit)}</span>` : ''}</dd>`).join('')}</dl></section>
      <section class="e-card"><h3>Fuel<em>${unit}, share of block</em></h3><div class="lims">${rows(['trip', 'contingency', 'alternate', 'reserve', 'extra', 'taxi']).map(fuelRow).join('')}</div>
        <div class="ro gap">${rows(['block', 'takeoff', 'landing']).map(row => readout(row.label.replace(' fuel', ''), fmtNum(row.value))).join('')}</div></section>
    </div>`;
  }

  function weatherTab(summary) {
    return `<div class="pg three">${summary.weather.stations.map(station => {
      const decoded = station.metar ? parseMetar(station.metar) : null;
      return `<section class="e-card"><h3>${esc(station.icao)}<em>${esc(station.role)}</em><span class="e-spacer"></span>${station.category ? `<span class="e-badge ${CATEGORY_TONE[station.category] || ''}">${esc(station.category)}</span>` : ''}</h3>
        ${station.metar ? `<code class="e-code">${esc(station.metar)}</code>${decoded ? `<div class="gap">${metarRows(decoded)}</div>` : ''}<p class="e-hint gap">Received ${esc(fmtAge(station.fetchedAt))}, NOAA</p>` : '<p class="e-muted">No current METAR for this station.</p>'}
        <a class="e-btn small gap" href="#/weather?icao=${esc(station.icao)}">Forecast and advisories</a></section>`;
    }).join('') || '<p class="e-muted">No airports in this route.</p>'}</div>`;
  }

  function releaseTab(summary) {
    const pdf = summary.ofpDocumentUrl ? `<a class="e-btn small" href="${esc(summary.ofpDocumentUrl)}" target="_blank" rel="noopener">Open PDF</a>` : '';
    return summary.ofpText
      ? `<section class="e-card"><h3>Operational flight plan<em>SimBrief</em><span class="e-spacer"></span>${pdf}</h3><pre class="ofp flush">${esc(summary.ofpText)}</pre></section>`
      : `<div class="e-empty"><b>No text version in this plan</b><p>${pdf ? 'SimBrief published it as a PDF.' : 'Rebuild the plan in SimBrief with an OFP format, then import it again.'}</p>${pdf}</div>`;
  }

  function importForm(plan) {
    ctx.setSubtitle('No flight plan');
    root.innerHTML = `<form class="e-card fl-import"><h3>Import your flight plan</h3>
      <div class="e-field"><label for="fl-id">SimBrief Pilot ID or username</label><input class="e-input" id="fl-id" value="${esc(plan?.simbriefId || '')}" data-need autocomplete="off" spellcheck="false" placeholder="Required" aria-describedby="fl-note"></div>
      <p class="e-hint gap ${plan?.error ? 'is-bad' : ''}" id="fl-note" role="status">${esc(plan?.error || 'Stored on this device. Your newest SimBrief plan is imported.')}</p>
      <div class="e-row gap"><button class="e-btn primary" type="submit">Import plan</button><a class="e-btn" href="#/flightplan">Build a route instead</a></div></form>`;
    root.querySelector('form').addEventListener('submit', async event => {
      event.preventDefault();
      const id = root.querySelector('#fl-id').value.trim();
      const note = root.querySelector('#fl-note');
      const button = root.querySelector('[type="submit"]');
      if (!id) { note.textContent = 'Enter your SimBrief Pilot ID or username.'; note.classList.add('is-bad'); return; }
      button.disabled = true;
      note.classList.remove('is-bad');
      note.textContent = 'Asking SimBrief…';
      await refreshPlan(id); // the plan listener below redraws the page, with any error
      if (!destroyed) loadWeather();
    });
  }

  function render() {
    if (destroyed) return;
    const plan = ctx.plan();
    const ofp = plan && plan.ofp;
    const route = ctx.route();
    if (!ofp && !route.length) { importForm(plan); return; }
    // Without a Flight Deck route, the plan's own navigation log is the route.
    const summary = buildSummary({ route: route.length ? route : plannedRouteFromOfp(ofp), ofp, metars, weightUnit: ctx.prefs().units === 'lb' ? 'lb' : 'kg' });
    const from = ofp?.origin?.icao || summary.route.waypoints[0]?.id || '----';
    const to = ofp?.destination?.icao || summary.route.waypoints.at(-1)?.id || '----';
    ctx.setSubtitle(ofp ? ofp.flight?.callsign || `${from} to ${to}` : 'Route only, no flight plan');
    const pages = { summary: () => summaryTab(ofp, summary), navlog: () => navlogTab(ofp, summary), load: () => loadTab(ofp, summary), weather: () => weatherTab(summary), release: () => releaseTab(summary) };
    root.innerHTML = `${tabs(TABS, tab, 'Flight folder')}
      <header class="fl-head"><b>${esc(from)}</b><i></i>${planeGlyph(26)}<i></i><b>${esc(to)}</b></header>
      ${plan?.error ? `<div class="e-notice bad"><div>${esc(plan.error)}</div></div>` : ''}
      ${summary.notes.map(note => `<div class="e-notice warn"><div>${esc(note)}</div></div>`).join('')}
      ${pages[tab]()}`;
  }

  root.addEventListener('click', onClick);
  async function onClick(event) {
    const key = event.target.closest('[data-tab]');
    if (key) { tab = key.dataset.tab; render(); root.scrollTop = 0; root.querySelector(`[data-tab="${tab}"]`)?.focus({ preventScroll: true }); return; }
    const copy = event.target.closest('[data-copy]');
    if (copy) {
      try { await navigator.clipboard.writeText(root.querySelector('.fl-route').textContent); copy.textContent = 'Copied'; } catch (_) { copy.textContent = 'Copy failed'; }
      setTimeout(() => { copy.textContent = 'Copy'; }, 2000);
    }
  }

  // The plan shows at once; the airport weather fills in when it arrives.
  render();
  loadWeather();
  const unsubscribe = onPlanChange(render);

  return {
    destroy() {
      destroyed = true;
      root.removeEventListener('click', onClick);
      unsubscribe();
    },
  };
}
