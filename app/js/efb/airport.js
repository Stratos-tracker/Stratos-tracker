/* EFB · Airports.
 *
 * One airport's runways, frequencies, localizers and procedures beside its
 * ground chart. Data comes from the bridge's OurAirports directory and the
 * simulator's navigation data. NOTAMs have no free verified source, so the page
 * links to the official services and says so.
 */

import {
  airportByCode, airportFrequencies, airportRunways, esc, fmtNum, loadRoute, onLive,
} from './common.js';
import { defaultBridgeBase, isHostedPage } from '../bridge.js';
import { GroundChart } from './groundchart.js';
import { airportPicker, degrees, planAirports, readout, tabs } from './ui.js';

const TABS = [['runways', 'Runways'], ['radio', 'Frequencies'], ['ils', 'ILS'], ['procedures', 'Procedures'], ['notams', 'NOTAMs']];
const loading = text => `<div class="e-loading"><i></i>${text}</div>`;

export async function mount(root, ctx) {
  const ofp = ctx.plan()?.ofp || null;
  let icao = String(ctx.params.get('icao') || planAirports(ofp)[0]?.[1] || loadRoute()[0]?.id || '').toUpperCase();
  let tab = 'runways';
  let airport = null;
  let busy = false;
  let error = '';
  let procedures = null;
  let proceduresError = '';
  let ils = null;
  let ilsError = '';
  let destroyed = false;
  let ground = null;
  let groundCode = '';
  let telemetry = null;

  // The chart sits outside the panel that is redrawn, so a tab never reloads it.
  root.innerHTML = `<div id="ap-find"></div><div id="ap-head"></div>
    <div class="ap-split"><section class="e-card ap-ground av" id="ap-ground" hidden></section><section class="e-card ap-data" id="ap-data"></section></div>`;
  const head = root.querySelector('#ap-head');
  const data = root.querySelector('#ap-data');
  const host = root.querySelector('#ap-ground');
  airportPicker(root.querySelector('#ap-find'), {
    value: icao, ofp, onPick: code => { icao = code; load(); },
    extra: '<button class="e-btn small" type="button" data-go="charts">Charts</button><button class="e-btn small" type="button" data-go="weather">Weather</button>',
  });

  const plannedRunway = () => (ofp?.origin?.icao === airport?.id ? ofp.origin.rwy : ofp?.destination?.icao === airport?.id ? ofp.destination.rwy : '') || '';

  function runwaysTab() {
    const runways = airportRunways(airport);
    if (!runways.length) return `<p class="e-muted">The directory has no runways for ${esc(airport.id)}.</p>`;
    const planned = plannedRunway();
    return `<div class="scroll flush"><table class="e-table"><thead><tr><th>Runway</th><th class="num">Length</th><th class="num">Width</th><th class="num">Heading</th><th>Surface</th></tr></thead>
      <tbody>${runways.map(row => `<tr class="${planned && String(row.id).split('/').includes(planned) ? 'is-active' : ''}">
        <td><b>${esc(row.id)}</b></td>
        <td class="num">${row.lengthFt ? `${fmtNum(row.lengthFt)} ft<br><span class="e-muted">${fmtNum(row.lengthFt * 0.3048)} m</span>` : '—'}</td>
        <td class="num">${row.widthFt ? `${fmtNum(row.widthFt)} ft` : '—'}</td>
        <td class="num">${row.heading != null ? degrees(row.heading) : '—'}</td><td>${esc(row.surface || '—')}</td></tr>`).join('')}</tbody></table></div>
      <p class="e-hint gap">OurAirports. ${planned ? `Your plan uses runway ${esc(planned)}. ` : ''}Headings are from the runway numbers.</p>`;
  }

  function radioTab() {
    const list = airportFrequencies(airport);
    return list.length
      ? `<dl class="e-kv ap-radio">${list.map(item => `<dt>${esc(item.label)}</dt><dd>${esc(item.value)}</dd>`).join('')}</dl><p class="e-hint gap">OurAirports. Check against the chart.</p>`
      : `<p class="e-muted">The directory has no frequencies for ${esc(airport.id)}.</p>`;
  }

  function ilsTab() {
    if (ilsError) return `<p class="e-muted">${esc(ilsError)}</p>`;
    if (!ils) return loading('Reading the localizers…');
    const rows = Array.isArray(ils.ils) ? ils.ils : [];
    if (!ils.simulatorNavData) return '<p class="e-muted">ILS data is read from X-Plane 11 or 12 on this PC, and none was found.</p>';
    if (!rows.length) return `<p class="e-muted">The simulator has no ILS or localizer at ${esc(airport.id)}.</p>`;
    const planned = plannedRunway().toUpperCase();
    return `<div class="scroll flush"><table class="e-table"><thead><tr><th>Runway</th><th>Type</th><th>Ident</th><th class="num">Frequency</th><th class="num">Course</th><th class="num">Glide</th><th>DME</th></tr></thead>
      <tbody>${rows.map(row => `<tr class="${row.runway === planned ? 'is-active' : ''}"><td><b>${esc(row.runway)}</b></td><td>${esc(String(row.type).replace(/^ILS CAT /, 'CAT '))}</td><td><b>${esc(row.ident)}</b></td>
        <td class="num">${esc(Number(row.freqMHz).toFixed(2))}</td><td class="num">${row.courseMag != null ? `${degrees(row.courseMag)}M` : `${degrees(row.courseTrue)}T`}</td>
        <td class="num">${row.glideSlopeDeg != null ? `${Number(row.glideSlopeDeg).toFixed(2)}°` : 'None'}</td><td>${row.dme ? 'Yes' : ''}</td></tr>`).join('')}</tbody></table></div>
      <p class="e-hint gap">${esc(ils.source || 'Simulator navigation data')}${ils.cycle ? `, cycle ${esc(ils.cycle)}` : ''}</p>`;
  }

  function proceduresTab() {
    if (proceduresError) return `<p class="e-muted">${esc(proceduresError)}</p>`;
    if (!procedures) return loading('Reading the navigation data…');
    const lists = [['sid', 'Departures (SID)'], ['star', 'Arrivals (STAR)'], ['approach', 'Approaches']]
      .map(([kind, name]) => [name, procedures.procedures?.[kind] || []]).filter(([, list]) => list.length);
    if (!lists.length) return `<p class="e-muted">The navigation data has no procedures for ${esc(airport.id)}.</p>`;
    return `${lists.map(([name, list]) => `<h4 class="ap-h">${name} <span class="e-muted">${list.length}</span></h4><div class="ap-procs">${list.map(row => `<span>${esc(row.id)}</span>`).join('')}</div>`).join('')}
      <p class="e-hint gap">${esc(procedures.source || 'Navigation data')}${procedures.cycle ? `, cycle ${esc(procedures.cycle)}` : ''}</p>`;
  }

  const notamsTab = () => `<div class="e-notice warn"><div><b>Stratos has no NOTAMs.</b> There is no free verified source, so read them at the official service.</div></div>
    <div class="e-row gap"><a class="e-btn small" href="https://notams.aim.faa.gov/notamSearch/" target="_blank" rel="noopener">FAA NOTAM Search</a><a class="e-btn small" href="https://www.ead.eurocontrol.int/" target="_blank" rel="noopener">Eurocontrol EAD</a></div>`;

  function render() {
    if (destroyed) return;
    data.hidden = false;
    if (busy) { head.innerHTML = ''; data.innerHTML = loading('Loading the airport…'); showGround(); return; }
    if (!airport) {
      head.innerHTML = '';
      data.innerHTML = error ? `<div class="e-notice bad"><div>${esc(error)}</div></div>` : '<div class="e-empty"><b>Choose an airport</b><p>Type its ICAO code or name above.</p></div>';
      showGround();
      return;
    }
    ctx.setSubtitle(airport.name || airport.id);
    const longest = Math.max(0, ...airportRunways(airport).map(row => row.lengthFt || 0));
    const role = planAirports(ofp).find(([, code]) => code === airport.id)?.[0];
    const plan = role === 'Dep' ? ['Departure', [ofp.origin.rwy && `Runway ${ofp.origin.rwy}`, ofp.origin.sid].filter(Boolean).join(', ')] : role === 'Arr' ? ['Arrival', [ofp.destination.rwy && `Runway ${ofp.destination.rwy}`, ofp.destination.star].filter(Boolean).join(', ')] : role ? ['Alternate', ''] : null;
    head.innerHTML = `<div class="ro ap-strip">
      <div><span>${esc(airport.name || '')}</span><b>${esc(airport.id)}</b></div>
      ${readout('Elevation', Number.isFinite(Number(airport.elev)) ? `${fmtNum(airport.elev)} <small>ft</small>` : '—')}
      ${readout('Longest runway', longest ? `${fmtNum(longest)} <small>ft</small>` : '—')}
      ${readout('Position', Number.isFinite(Number(airport.lat)) ? `${Math.abs(airport.lat).toFixed(3)}${airport.lat < 0 ? 'S' : 'N'} ${Math.abs(airport.lon).toFixed(3)}${airport.lon < 0 ? 'W' : 'E'}` : '—')}
      ${plan ? readout(plan[0], esc(plan[1] || 'In your plan')) : ''}</div>`;
    const pages = { runways: runwaysTab, radio: radioTab, ils: ilsTab, procedures: proceduresTab, notams: notamsTab };
    data.innerHTML = `${tabs(TABS, tab, `${airport.id} data`)}${pages[tab]()}`;
    showGround();
  }

  function showGround() {
    const wanted = !busy && airport ? airport.id : '';
    host.hidden = !wanted;
    if (groundCode === wanted) return;
    ground?.destroy();
    groundCode = wanted;
    ground = wanted ? new GroundChart(host, { airport, runway: plannedRunway(), accent: '#ee86e6' }) : null;
    if (ground && telemetry) ground.setPosition(telemetry);
  }

  async function loadProcedures(code) {
    procedures = null;
    proceduresError = '';
    let answer = null;
    let problem = '';
    // The simulator's own data through the bridge first; without it, the FAA
    // dataset Stratos ships (US airports).
    let fallback = isHostedPage();
    if (!fallback) {
      try {
        const response = await fetch(`${defaultBridgeBase().replace(/\/+$/, '')}/procedures.json?airport=${encodeURIComponent(code)}`, { credentials: 'include', cache: 'no-store' });
        const payload = await response.json().catch(() => ({}));
        if (response.ok) answer = payload;
        else if (response.status === 503) fallback = true;
        else problem = payload.error || `The navigation data answered ${response.status}.`;
      } catch (_) { fallback = true; }
    }
    if (fallback) {
      try {
        const response = await fetch(`/api/procedures?airport=${encodeURIComponent(code)}`, { cache: 'no-store' });
        const payload = await response.json().catch(() => ({}));
        if (response.ok && payload.ok) answer = payload;
        else problem = 'Start Stratos on your PC to read procedures from the simulator. Without it, only airports in the United States are covered.';
      } catch (_) { problem = 'Procedures need Stratos running on your PC, or an internet connection.'; }
    }
    if (destroyed || code !== airport?.id) return;
    procedures = answer;
    proceduresError = problem;
    render();
  }

  async function loadIls(code) {
    ils = null;
    ilsError = '';
    const needsPc = 'ILS data is read from the simulator. Start Stratos on the PC that runs it.';
    if (isHostedPage()) { ilsError = needsPc; return; }
    try {
      const response = await fetch(`${defaultBridgeBase().replace(/\/+$/, '')}/navdata/ils?icao=${encodeURIComponent(code)}`, { credentials: 'include', cache: 'no-store' });
      const payload = await response.json().catch(() => ({}));
      if (destroyed || code !== airport?.id) return;
      if (response.ok) ils = payload; else ilsError = payload.error || `The navigation data answered ${response.status}.`;
    } catch (_) { ilsError = needsPc; }
    if (code === airport?.id) render();
  }

  async function load() {
    if (!icao) { render(); return; }
    const wanted = icao;
    busy = true;
    error = '';
    airport = null;
    render();
    const found = await airportByCode(wanted).catch(problem => { error = problem.message; return null; });
    if (destroyed || wanted !== icao) return;
    busy = false;
    airport = found;
    if (!found && !error) error = `No airport matches ${wanted}. Check the code, or search by name.`;
    if (found) { loadProcedures(found.id); loadIls(found.id); }
    render();
  }

  function onClick(event) {
    const key = event.target.closest('[data-tab], [data-go]');
    if (!key) return;
    if (key.dataset.go) ctx.go(key.dataset.go, { icao });
    else { tab = key.dataset.tab; render(); }
  }
  root.addEventListener('click', onClick);
  const offLive = onLive(({ snapshot }) => {
    if (!snapshot?.telemetry) return;
    telemetry = snapshot.telemetry;
    ground?.setPosition(telemetry);
  });
  load();

  return {
    destroy() {
      destroyed = true;
      root.removeEventListener('click', onClick);
      offLive();
      ground?.destroy();
    },
  };
}
