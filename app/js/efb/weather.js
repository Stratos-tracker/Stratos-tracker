/* EFB · Weather.
 *
 * NOAA reports with the raw text always beside the decoded one, the wind drawn
 * over the runway, winds aloft from the NOAA FD table, and SIGMETs and
 * G-AIRMETs along the planned route. Every report carries its age.
 */

import {
  advisories, airportByCode, airportRunways, esc, fmtAge, fmtFt, fmtUtc,
  plannedRouteFromOfp, weatherFor, windsAloft,
} from './common.js';
import { advisoriesNear } from '../lib/sigmets.js';
import { parseMetar } from '../lib/routeweather.js';
import { decodeTaf } from '../lib/taf.js';
import { windComponents } from '../lib/aircraftperformance.js';
import { airportPicker, CATEGORY_TONE, degrees, metarRows, planAirports, tabs, windReadouts, windRose } from './ui.js';
import { glyph } from './icons.js';

const TABS = [['report', 'METAR and TAF'], ['winds', 'Winds aloft'], ['hazards', 'SIGMETs and AIRMETs']];
const levelText = ft => (ft == null ? null : ft === 0 ? 'SFC' : ft >= 18000 ? `FL${String(Math.round(ft / 100)).padStart(3, '0')}` : fmtFt(ft));

export async function mount(root, ctx) {
  const ofp = ctx.plan()?.ofp || null;
  const routePoints = plannedRouteFromOfp(ofp);
  let destroyed = false;
  let tab = 'report';
  let icao = String(ctx.params.get('icao') || planAirports(ofp)[0]?.[1] || '').toUpperCase();
  let airport = null;
  let record = null;
  let error = '';
  let loading = false;
  let runway = '';
  let winds = null;
  let period = '06';
  let hazards = null;

  root.innerHTML = '<div id="wx-tabs"></div><div id="wx-find"></div><div id="wx-body"></div>';
  const body = root.querySelector('#wx-body');
  airportPicker(root.querySelector('#wx-find'), {
    value: icao, ofp, onPick: code => { icao = code; load(); },
    extra: `<button class="e-btn small" type="button" data-refresh>${glyph('refresh', 18)}Refresh</button>`,
  });

  /* The runway the plan uses here, else the one most into the wind. */
  function defaultRunway(decoded) {
    const planned = ofp?.origin?.icao === icao ? ofp.origin.rwy : ofp?.destination?.icao === icao ? ofp.destination.rwy : '';
    if (parseInt(planned, 10)) return String(parseInt(planned, 10) * 10);
    const from = decoded?.wind?.direction;
    const headings = airportRunways(airport).flatMap(row => (row.heading == null ? [] : [row.heading, (row.heading + 180) % 360 || 360]));
    if (from == null || !headings.length) return headings.length ? String(headings[0]) : '';
    const off = heading => Math.abs(((from - heading + 540) % 360) - 180);
    return String(headings.sort((a, b) => off(a) - off(b))[0]);
  }

  function runwayOptions() {
    const seen = new Set();
    const options = airportRunways(airport).flatMap(row => {
      const [near, far] = String(row.id).split('/');
      return [[near, row.heading], [far, row.heading == null ? null : (row.heading + 180) % 360 || 360]];
    }).filter(([name, heading]) => name && heading != null && !seen.has(name) && seen.add(name));
    // The plan's runway is offered even where the directory does not list it.
    if (runway && !options.some(([, heading]) => String(heading) === runway)) options.unshift([String(Number(runway) / 10).padStart(2, '0'), Number(runway)]);
    const chosen = options.findIndex(([, heading]) => String(heading) === runway);
    return options.map(([name, heading], index) => `<option value="${heading}" ${index === chosen ? 'selected' : ''}>${esc(name)}</option>`).join('');
  }

  function windPanel(decoded) {
    const options = runwayOptions();
    const parts = decoded?.wind && runway !== '' ? windComponents(Number(runway), decoded.wind.direction, decoded.wind.speedKt, decoded.wind.gustKt) : null;
    return `<section class="e-card"><h3>Runway wind<span class="e-spacer"></span>${options ? `<select class="e-select wx-rwy" aria-label="Runway">${options}</select>` : ''}</h3>
      ${windRose(options ? runway : null, decoded?.wind)}
      ${parts ? `<div class="gap">${windReadouts(parts)}</div>` : `<p class="e-hint gap">${decoded?.wind ? decoded.wind.direction == null ? 'The wind is variable, so there is no component to work out.' : 'No runway data for this airport.' : 'No wind in this report.'}</p>`}
    </section>`;
  }

  function tafPanel() {
    if (!record.taf) return '<section class="e-card"><h3>TAF</h3><p class="e-muted">No forecast is published for this station.</p></section>';
    const taf = decodeTaf(record.taf);
    const row = group => `<tr><td><b>${esc(group.label)}</b>${group.atMs ? ` ${esc(fmtUtc(group.atMs))}` : ''}</td><td>${esc(group.wind?.text || '')}</td><td>${esc(group.visibility?.text || '')}</td><td>${esc([...group.clouds.map(cloud => cloud.text), ...group.weather, ...group.unknown.filter(token => token !== record.icao)].join(', '))}</td></tr>`;
    return `<section class="e-card"><h3>TAF${taf ? `<em>valid ${esc(fmtUtc(taf.validFromMs))} to ${esc(fmtUtc(taf.validToMs))}</em>` : ''}<span class="e-spacer"></span>${Number(record.tafIssueTime) ? `<span class="e-badge">Issued ${esc(fmtAge(Number(record.tafIssueTime) * 1000))}</span>` : ''}</h3>
      <code class="e-code">${esc(record.taf)}</code>
      ${taf ? `<div class="scroll flush gap"><table class="e-table"><thead><tr><th>Period</th><th>Wind</th><th>Visibility</th><th>Cloud and weather</th></tr></thead><tbody>${[taf.initial, ...taf.changes].map(row).join('')}</tbody></table></div>` : '<p class="e-hint gap">This forecast could not be decoded. Read the text above.</p>'}</section>`;
  }

  function reportTab() {
    const decoded = record.metar ? parseMetar(record.metar) : null;
    const category = record.decoded?.flight_category || decoded?.flightCategory;
    return `<div class="pg side-r"><div class="stack">
      <section class="e-card"><h3>METAR<em>${esc(airport?.name || '')}</em><span class="e-spacer"></span>${category ? `<span class="e-badge ${CATEGORY_TONE[category] || ''}">${esc(category)}</span>` : ''}</h3>
        ${record.metar ? `<code class="e-code">${esc(record.metar)}</code>` : '<div class="e-notice warn"><div>No current METAR is published for this station.</div></div>'}
        ${decoded ? `<div class="gap">${metarRows(decoded)}</div>` : ''}
        <p class="e-hint gap">${esc(record.source || 'NOAA Aviation Weather Center')}, received ${esc(fmtAge(record.fetchedAt))}</p></section>
      ${tafPanel()}</div>${windPanel(decoded)}</div>`;
  }

  function windsTab() {
    const code = icao.slice(-3);
    const levels = winds?.stations?.[code];
    const table = !winds ? '<div class="e-loading"><i></i>Reading the winds table…</div>'
      : winds.error ? `<div class="e-notice warn"><div>${esc(winds.error)} Winds aloft come from the Stratos website.</div></div>`
        : !levels ? `<p class="e-muted">NOAA publishes no winds aloft for ${esc(icao)}. The table covers stations in the United States.</p>`
          : `<div class="scroll flush"><table class="e-table"><thead><tr><th>Level</th><th class="num">Wind</th><th class="num">Temperature</th></tr></thead><tbody>${levels.map(level => `<tr><td>${esc(levelText(level.ft))}</td><td class="num">${level.variable ? 'Light and variable' : `${degrees(level.dirDeg)} / ${level.speedKt} kt`}</td><td class="num">${level.tempC != null ? `${level.tempC}°C` : ''}</td></tr>`).join('')}</tbody></table></div>
            ${winds.stale ? '<p class="e-hint is-warn gap">This table is past its valid time.</p>' : ''}`;
    return `<section class="e-card"><h3>Winds and temperatures aloft<em>${esc(icao)}</em><span class="e-spacer"></span><span class="e-seg" role="group" aria-label="Forecast period">${['06', '12', '24'].map(hours => `<button type="button" data-period="${hours}" aria-pressed="${hours === period}">${Number(hours)} h</button>`).join('')}</span></h3>${table}</section>`;
  }

  function hazardsTab() {
    if (!hazards) return '<div class="e-loading"><i></i>Reading the advisories…</div>';
    if (hazards.error) return `<div class="e-notice bad"><div>${esc(hazards.error)}</div></div><a class="e-btn" href="https://aviationweather.gov/gfa/" target="_blank" rel="noopener">Open NOAA instead</a>`;
    const onRoute = routePoints.length > 1;
    const here = Number.isFinite(airport?.lat) && Number.isFinite(airport?.lon) ? [{ lat: airport.lat, lon: airport.lon }] : [];
    if (!onRoute && !here.length) return '<p class="e-muted">This station has no position, so advisories cannot be matched to it.</p>';
    const near = onRoute ? advisoriesNear(hazards.items, routePoints, 25) : advisoriesNear(hazards.items, here, 50);
    const scope = onRoute ? 'within 25 nm of your route' : `within 50 nm of ${icao}`;
    return `${near.length ? `<div class="e-card"><div class="scroll flush nl"><table class="e-table"><thead><tr><th>Advisory</th><th>Area</th><th>Levels</th><th>Until</th></tr></thead><tbody>${near.map(item => {
      const [base, top] = [levelText(item.baseFt), levelText(item.topFt)];
      return `<tr><td class="${/SIGMET/.test(item.kind) ? 'is-bad' : 'is-warn'}"><b>${esc(item.kind)}</b> ${esc(item.label)}</td><td>${esc(item.area)}${item.raw ? `<details><summary>Text</summary><pre>${esc(item.raw)}</pre></details>` : ''}</td><td>${esc(base && top ? `${base} to ${top}` : top ? `Below ${top}` : base ? `Above ${base}` : 'Not stated')}</td><td>${item.toMs ? esc(fmtUtc(item.toMs)) : ''}</td></tr>`;
    }).join('')}</tbody></table></div></div>` : `<div class="e-notice good"><div><b>None active</b> ${esc(scope)}.</div></div>`}
      <p class="e-hint gap">${hazards.items.length} advisories worldwide, ${near.length} ${esc(scope)}. NOAA, received ${esc(fmtAge(hazards.fetchedAt))}.${hazards.missing.length ? ` Not available: ${esc(hazards.missing.join(', '))}.` : ''}</p>`;
  }

  function render() {
    if (destroyed) return;
    root.querySelector('#wx-tabs').innerHTML = tabs(TABS, tab, 'Weather');
    ctx.setSubtitle(airport?.name || icao || 'NOAA reports');
    if (tab === 'hazards') body.innerHTML = hazardsTab();
    else if (loading) body.innerHTML = '<div class="e-loading"><i></i>Reading the station…</div>';
    else if (error) body.innerHTML = `<div class="e-notice bad"><div><b>${esc(icao || 'No station')}</b> ${esc(error)}</div></div><button class="e-btn" type="button" data-refresh>Try again</button>`;
    else if (!record) body.innerHTML = '<div class="e-empty"><b>Choose an airport</b><p>Type its ICAO code or name above.</p></div>';
    else body.innerHTML = tab === 'winds' ? windsTab() : reportTab();
  }

  async function loadWinds() {
    winds = null;
    render();
    const result = await windsAloft(period);
    if (destroyed) return;
    winds = result;
    render();
  }

  async function load() {
    if (!icao) { render(); return; }
    const wanted = icao;
    loading = true;
    error = '';
    record = null;
    airport = null;
    render();
    const [found, answer] = await Promise.all([airportByCode(wanted).catch(() => null), weatherFor(wanted, { force: true })]);
    if (destroyed || wanted !== icao) return;
    loading = false;
    airport = found;
    if (answer.error) error = answer.error;
    else record = answer;
    runway = defaultRunway(record?.metar ? parseMetar(record.metar) : null);
    render();
  }

  function onClick(event) {
    const key = event.target.closest('[data-tab], [data-period], [data-refresh]');
    if (!key) return;
    if (key.dataset.tab) { tab = key.dataset.tab; render(); if (tab === 'winds' && !winds) loadWinds(); }
    else if (key.dataset.period) { period = key.dataset.period; loadWinds(); }
    else { load(); if (tab === 'winds') loadWinds(); }
  }
  function onChange(event) {
    if (event.target.matches('.wx-rwy')) { runway = event.target.value; render(); }
  }
  root.addEventListener('click', onClick);
  root.addEventListener('change', onChange);

  load();
  advisories().then(result => { hazards = result; if (tab === 'hazards') render(); });

  return {
    destroy() {
      destroyed = true;
      root.removeEventListener('click', onClick);
      root.removeEventListener('change', onChange);
    },
  };
}
