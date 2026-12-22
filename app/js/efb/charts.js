/* EFB · Charts. Every chart of an airport in one list, sorted as a flight uses
 * them, whoever publishes it: the FAA d-TPP, the AIPs Stratos can embed, a linked
 * ChartFox account, FreeNav. A publisher that does not allow its charts inside
 * other apps is still listed, as a row that opens on its own site.
 *
 * The viewer is the tracker's own PDF one, with the live aircraft on the chart.
 */

import {
  esc, searchAirports, loadChartCatalogue, filterCharts, chartSourcesFor, loadRoute, onLive,
} from './common.js';
import {
  chartId, chartKind, flightKey, isPinned, pickChart, readClip, toggleClip, wantedChart, writeClip,
} from '../lib/chartclip.js';
import { inferPhase } from '../lib/checklists.js';
import { MiniMap } from '../minimap.js';
import { licenceFor, accessFor } from '../lib/chartdir.js';
import { hasPro } from '../pro.js';
import { chartCoverage } from '../lib/chartproviders.js';
import {
  chartCacheKey, isPdfBytes, officialChartUrl, readChartCache,
  validityState, validityText, writeChartCache,
} from '../lib/charts.js';
import { defaultBridgeBase, isHostedPage, siteApi } from '../bridge.js';
import { ChartViewer } from '../pilot/charts.js';
import { plateReferences } from '../lib/plate.js';
import { placeOnChart } from '../lib/chartfit.js';
import { canSignInHere, CHARTFOX_SIGN_IN_ORIGIN, chartfoxConnected, chartfoxToken, connectChartfox, connectChartfoxInApp, disconnectChartfox } from '../lib/chartfox.js';
import { cachedGet, chartRecord, groupedSections, metaText, shortChartName } from './chartfoxcharts.js';
import {
  FREENAV_HOME, FREENAV_NOTICE, freenavForIcao, isFreenavIcao, loadFreenavIndex,
} from '../lib/freenav.js';
import { glyph } from './icons.js';

/** Integrated publishers whose catalogue is an AIP edition, not an FAA cycle. */
const EAIP_CYCLE = new Set(['austrocontrol-eaip', 'sia-france', 'gcaa-uae']);

const RECENT_KEY = 'stratos.efb.charts.recent';
const SAVED_KEY = 'stratos.efb.charts.saved';

/* The five tabs every chart lands in, in the order a flight uses them. */
const TABS = [
  { key: 'star', label: 'STAR', title: 'Arrivals' },
  { key: 'app', label: 'APP', title: 'Approaches' },
  { key: 'taxi', label: 'TAXI', title: 'Airport & ground' },
  { key: 'sid', label: 'SID', title: 'Departures' },
  { key: 'ref', label: 'REF', title: 'Reference' },
];
const APPROACH_FAMILIES = ['ils', 'loc', 'rnav', 'vor', 'ndb', 'approach', 'visual', 'gls', 'rnp'];

/* ChartFox's own document groups, for an airport with no embeddable publisher and
   no linked account: each opens the airport's page on ChartFox. */
const CHARTFOX_GROUPS = [
  { key: 'ground', title: 'Airport & ground layout', tab: 'taxi' },
  { key: 'sid', title: 'Standard instrument departures', tab: 'sid' },
  { key: 'star', title: 'Standard terminal arrivals', tab: 'star' },
  { key: 'approach', title: 'Approach charts', tab: 'app' },
  { key: 'reference', title: 'General & reference', tab: 'ref' },
];
const CF_TAB = { GroundLayout: 'taxi', SID: 'sid', STAR: 'star', Approach: 'app' };

function chartfoxUrl(code) {
  return `https://chartfox.org/${encodeURIComponent(code)}`;
}

function readList(key, limit) {
  try {
    const raw = JSON.parse(localStorage.getItem(key) || '[]');
    return Array.isArray(raw)
      ? raw.filter(item => item && /^[A-Z0-9]{3,5}$/.test(String(item.icao || '').toUpperCase())).slice(0, limit)
      : [];
  } catch (_) { return []; }
}
function writeList(key, list) {
  try { localStorage.setItem(key, JSON.stringify(list)); } catch (_) { /* private mode */ }
}
function recentAirports() { return readList(RECENT_KEY, 6); }
function savedAirports() { return readList(SAVED_KEY, 12); }
function rememberAirport(icao, name) {
  const list = recentAirports().filter(item => item.icao !== icao);
  list.unshift({ icao, name: name || '' });
  writeList(RECENT_KEY, list.slice(0, 6));
}
function toggleSaved(icao, name) {
  const list = savedAirports();
  const existing = list.findIndex(item => item.icao === icao);
  if (existing === -1) list.unshift({ icao, name: name || '' });
  else list.splice(existing, 1);
  writeList(SAVED_KEY, list.slice(0, 12));
  return existing === -1;
}

/** ICAO codes a plan actually names, with the role each one plays. */
export function flightAirports(plan) {
  const ofp = (plan && plan.ofp) || {};
  const rows = [];
  const push = (code, role) => {
    const icao = String(code || '').trim().toUpperCase();
    if (!/^[A-Z]{3,5}$/.test(icao) || rows.some(row => row.icao === icao)) return;
    rows.push({ icao, role });
  };
  push(ofp.origin && ofp.origin.icao, 'DEP');
  push(plan && plan.origin && plan.origin.id, 'DEP');
  push(ofp.destination && ofp.destination.icao, 'ARR');
  push(plan && plan.destination && plan.destination.id, 'ARR');
  const alternates = [ofp.alternate, ofp.alternates, plan && plan.alternate].flat().filter(Boolean);
  for (const alternate of alternates) push(alternate.icao || alternate.id || alternate, 'ALT');
  return rows.slice(0, 5);
}

/** Which of the five tabs a catalogue chart belongs in. */
export function tabFor(chart) {
  const category = String((chart && chart.category) || '').toLowerCase();
  if (category === 'diagram' || category === 'airport' || category === 'ground') return 'taxi';
  if (category === 'sid') return 'sid';
  if (category === 'star') return 'star';
  if (APPROACH_FAMILIES.includes(category) || (chart && chart.approach)) return 'app';
  return 'ref';
}

/** Runway designators named in a title or a runway list ("RWY 16L", "16L/R"). */
export function runwaysOf(chart) {
  const list = Array.isArray(chart && chart.runways) ? chart.runways.map(String) : [];
  const title = String((chart && (chart.title || chart.name)) || '').toUpperCase();
  for (const m of title.matchAll(/\bRWYS?\s*([0-3]?\d[LCR]?(?:\s*[-/,&]\s*[0-3]?\d?[LCR]?)*)/g)) {
    let base = '';
    for (const part of m[1].split(/\s*[-/,&]\s*/)) {
      const r = /^([0-3]?\d)?([LCR]?)$/.exec(part.trim());
      if (!r || (!r[1] && !base)) continue;
      if (r[1]) base = r[1].padStart(2, '0');
      list.push(base + (r[2] || ''));
    }
  }
  return [...new Set(list.map(r => r.replace(/^0(?=\d[LCR]?$)/, '0').toUpperCase()))].filter(r => /^\d{2}[LCR]?$/.test(r));
}

function documentUrls(chart) {
  const urls = [];
  // Each provider keeps its own proxy parameters; the page never builds a
  // document URL from a name the provider did not publish.
  let query;
  // ChartFox needs the user's token, which only the site's proxy forwards.
  if (chart.source === 'chartfox') return [siteApi(`/api/chart?source=chartfox&id=${encodeURIComponent(chart.pdf)}`)];
  if (chart.source === 'austrocontrol-eaip') {
    query = `source=austrocontrol&icao=${encodeURIComponent(chart.icao || '')}&cycle=${encodeURIComponent(chart.cycle || '')}&pdf=${encodeURIComponent(chart.pdf)}`;
  } else if (chart.source === 'sia-france') {
    // The proxy rebuilds the French document address from the ICAO, edition and
    // the SIA's own file name; the name is only forwarded after the catalogue
    // read it from the publisher's page.
    query = `source=sia-france&icao=${encodeURIComponent(chart.icao || '')}&edition=${encodeURIComponent(chart.edition || '')}`
      + (chart.pdf ? `&pdf=${encodeURIComponent(chart.pdf)}` : '');
  } else if (chart.source === 'gcaa-uae') {
    query = `source=gcaa&icao=${encodeURIComponent(chart.icao || '')}&pkg=${encodeURIComponent(chart.edition || '')}&pdf=${encodeURIComponent(chart.pdf)}`;
  } else {
    query = `cycle=${encodeURIComponent(chart.cycle || '')}&file=${encodeURIComponent(chart.pdf)}`;
  }
  if (!isHostedPage()) urls.push(`${defaultBridgeBase().replace(/\/+$/, '')}/chart?${query}`);
  urls.push(siteApi(`/api/chart?${query}`));
  return urls;
}

export async function mount(root, ctx) {
  const plan = ctx.plan();
  const flight = flightAirports(plan);
  const planned = flight.map(row => row.icao);

  let icao = String(ctx.params.get('icao') || planned[0] || recentAirports()[0]?.icao || '').toUpperCase();
  let catalogue = null;
  let coverage = null;
  let sourceLinks = [];
  let loading = false;
  let loadError = '';
  let query = '';
  let tab = '';
  let runway = '';
  let selected = null;
  let documentState = { status: 'idle' };
  let viewer = null;
  let freenav = null;
  let airport = null;
  let cf = null;
  let destroyed = false;

  // Clipboard, night rendering, split map and phase-following (Auto).
  const depIcao = (flight.find(row => row.role === 'DEP') || {}).icao || '';
  const arrIcao = (flight.find(row => row.role === 'ARR') || {}).icao || '';
  const clipKey = flightKey(depIcao, arrIcao);
  let clip = readClip(localStorage, clipKey);
  let night = document.documentElement.dataset.theme !== 'day';
  let split = false;
  let auto = (() => { try { return localStorage.getItem('stratos.efb.charts.auto') === '1'; } catch (_) { return false; } })();
  let phase = 'dispatch';
  let autoKey = '';
  let telemetry = null;
  let splitMap = null;
  let follow = false;

  root.innerHTML = `
    <div class="cx" id="cx">
      <aside class="cx-index" aria-label="Chart index">
        <nav class="cx-apts" id="cx-apts" aria-label="Airports"></nav>
        <div class="cx-find" id="cx-search" hidden><input class="e-input" id="cx-q" placeholder="Airport code or name" autocomplete="off" spellcheck="false" aria-label="Find an airport"><div class="cx-found" id="cx-res"></div></div>
        <header class="cx-apt" id="cx-apt"></header>
        <div class="cx-tabs" id="cx-tabs" role="tablist" aria-label="Chart type"></div>
        <div class="cx-rwys" id="cx-rwys" aria-label="Runway"></div>
        <label class="e-search cx-filter">${glyph('search', 18)}<input class="e-input" id="cx-filter" placeholder="Filter these charts" autocomplete="off" spellcheck="false" aria-label="Filter charts"></label>
        <div class="cx-list" id="cx-list" role="listbox" aria-label="Charts"></div>
        <footer class="cx-foot" id="cx-foot"></footer>
      </aside>
      <main class="cx-view" id="cx-view">
        <div class="cx-clips" id="cx-clips" aria-label="Pinned charts"></div>
        <div class="cx-stage" id="cx-stage"></div>
      </main>
    </div>`;

  const $ = sel => root.querySelector(sel);
  const shell = $('#cx');
  const aptsEl = $('#cx-apts');
  const aptEl = $('#cx-apt');
  const tabsEl = $('#cx-tabs');
  const rwysEl = $('#cx-rwys');
  const listEl = $('#cx-list');
  const footEl = $('#cx-foot');
  const clipsEl = $('#cx-clips');
  const stage = $('#cx-stage');
  const searchEl = $('#cx-search');
  const searchInput = $('#cx-q');
  const results = $('#cx-res');

  /* ── the entries: every source in one shape ──────────────────────────── */
  /* { id, tab, title, sub, runways, open: chart record | null, href: external url | null, badge, kind } */
  function entries() {
    const rows = [];
    if (catalogue) {
      for (const chart of catalogue.charts) {
        const validity = validityState(chart);
        rows.push({
          id: `c:${chart.id}`, tab: tabFor(chart), title: chart.title || chart.pdf,
          sub: chart.categoryLabel || '', runways: runwaysOf(chart), open: chart,
          badge: validity === 'expired' ? 'Expired' : '', tone: validity === 'expired' ? 'bad' : '',
        });
      }
    }
    if (!catalogue && cf && cf.icao === icao && cf.status === 'ready') {
      for (const section of cf.sections) for (const chart of section.charts) {
        const rec = chartRecord(chart, icao);
        rows.push({
          id: `f:${chart.id}`, tab: CF_TAB[section.key] || 'ref', title: shortChartName(chart),
          sub: [chart.code, ...metaText(chart.meta).filter(text => /^Runway/.test(text))].filter(Boolean).join(', '),
          runways: runwaysOf({ title: `${chart.name} ${metaText(chart.meta).join(' ')}` }), open: rec, cf: true,
        });
      }
    }
    if (!catalogue && freenav && freenav.icao === icao && freenav.status === 'ready') {
      for (const section of freenav.sections) for (const chart of section.charts) {
        const t = section.category === 'diagram' ? 'taxi' : section.category === 'approach' ? 'app' : ['sid', 'star'].includes(section.category) ? section.category : 'ref';
        rows.push({ id: `n:${chart.url}`, tab: t, title: chart.title, sub: `${section.label}, DFS PDF`, runways: runwaysOf(chart), href: chart.url, freenav: section.key });
      }
    }
    return rows;
  }
  /* Without an embeddable publisher or a linked account, ChartFox's groups open its airport page. */
  function chartfoxGroups() {
    return CHARTFOX_GROUPS.map(group => ({ id: `g:${group.key}`, tab: group.tab, title: group.title, sub: 'Opens on ChartFox', runways: [], href: chartfoxUrl(icao), chartfox: group.key }));
  }
  const integrated = () => Boolean(catalogue);
  const cfReady = () => cf && cf.icao === icao && cf.status === 'ready' && cf.sections.length > 0;
  const needsChartfox = () => !loading && !integrated() && !cfReady() && !(freenav && freenav.status === 'ready');

  function defaultTab(rows) {
    const role = (flight.find(row => row.icao === icao) || {}).role;
    const prefer = role === 'DEP' ? ['taxi', 'sid'] : role === 'ARR' ? ['star', 'app'] : ['taxi', 'app'];
    for (const key of [...prefer, ...TABS.map(t => t.key)]) if (rows.some(row => row.tab === key)) return key;
    return 'taxi';
  }

  /* ── airports ────────────────────────────────────────────────────────── */
  function renderAirports() {
    const items = flight.map(row => ({ icao: row.icao, role: { DEP: 'From', ARR: 'To', ALT: 'Alternate' }[row.role] }));
    for (const item of savedAirports()) if (!items.some(e => e.icao === item.icao)) items.push({ icao: item.icao, role: 'Saved' });
    for (const item of recentAirports()) { if (items.length >= 9) break; if (!items.some(e => e.icao === item.icao)) items.push({ icao: item.icao, role: 'Recent' }); }
    if (icao && !items.some(e => e.icao === icao)) items.unshift({ icao, role: 'Open' });
    aptsEl.innerHTML = `<div>${items.map(item => `<button type="button" data-apt="${esc(item.icao)}" aria-current="${item.icao === icao}"><b>${esc(item.icao)}</b><span>${item.role}</span></button>`).join('')}</div>
      <button type="button" data-find aria-expanded="${!searchEl.hidden}" aria-label="Find another airport" title="Find another airport (/)">${glyph('search')}</button>`;
  }
  aptsEl.addEventListener('click', event => {
    const apt = event.target.closest('[data-apt]');
    if (apt) { if (apt.dataset.apt !== icao) { icao = apt.dataset.apt; load(); } else shell.classList.remove('cx-viewing'); return; }
    if (event.target.closest('[data-find]')) { if (searchEl.hidden) openSearch(); else closeSearch(); }
  });

  /* ── airport header ──────────────────────────────────────────────────── */
  function renderHeader() {
    if (!icao) { aptEl.innerHTML = '<div><b>No airport</b></div>'; return; }
    const saved = savedAirports().some(item => item.icao === icao);
    const name = (airport && airport.name) || (coverage && coverage.country) || icao;
    const source = catalogue
      ? `${esc((coverage && coverage.provider && coverage.provider.name) || 'FAA d-TPP')}${catalogue.cycle ? `, ${EAIP_CYCLE.has(catalogue.charts[0] && catalogue.charts[0].source) ? 'AIRAC' : 'cycle'} ${esc(catalogue.cycle)}` : ''}`
      : cfReady() ? 'ChartFox' : freenav && freenav.status === 'ready' ? 'FreeNav, DFS' : loading ? 'Loading…' : 'This country’s publisher does not allow charts inside other apps';
    aptEl.innerHTML = `<div><b>${esc(name)}</b><span>${source}</span></div>
      <button type="button" class="cx-icon" data-save aria-pressed="${saved}" aria-label="${saved ? 'Remove from saved airports' : 'Save this airport'}" title="${saved ? 'Remove from saved airports' : 'Save this airport'}">${glyph('star')}</button>`;
    aptEl.querySelector('[data-save]').addEventListener('click', () => { toggleSaved(icao, (airport && airport.name) || ''); renderAirports(); renderHeader(); });
  }

  /* ── tabs, runways, list ─────────────────────────────────────────────── */
  function renderIndex() {
    renderAirports();
    renderHeader();
    const rows = needsChartfox() ? chartfoxGroups() : entries();
    if (!tab || !rows.some(row => row.tab === tab)) tab = rows.length ? defaultTab(rows) : (tab || 'taxi');
    const counts = Object.fromEntries(TABS.map(t => [t.key, rows.filter(row => row.tab === t.key).length]));
    tabsEl.innerHTML = TABS.map(t => `<button type="button" role="tab" data-tab="${t.key}" aria-selected="${t.key === tab}" title="${t.title}"${counts[t.key] ? '' : ' disabled'}>${t.label}<span>${counts[t.key] || ''}</span></button>`).join('');
    const inTab = rows.filter(row => row.tab === tab);
    const rwys = [...new Set(inTab.flatMap(row => row.runways))].sort((a, b) => parseInt(a, 10) - parseInt(b, 10) || a.localeCompare(b));
    if (runway && !rwys.includes(runway)) runway = '';
    rwysEl.innerHTML = rwys.length > 1 ? ['', ...rwys].map(r => `<button type="button" data-rwy="${esc(r)}" aria-pressed="${r === runway}">${esc(r || 'All')}</button>`).join('') : '';
    rwysEl.hidden = rwys.length <= 1;
    renderList(inTab);
    renderFoot();
  }

  function renderList(inTab) {
    if (loading) { listEl.innerHTML = '<div class="e-loading"><i></i>Loading the charts…</div>'; return; }
    if (!icao) { listEl.innerHTML = '<div class="e-empty-small">Find an airport to see its charts.</div>'; return; }
    if (cf && cf.icao === icao && cf.status === 'loading' && !integrated()) { listEl.innerHTML = '<div class="e-loading"><i></i>Asking ChartFox…</div>'; return; }
    let rows = inTab.filter(row => !runway || row.runways.includes(runway));
    if (query.trim()) rows = filterCharts(rows.map(row => ({ ...row, categoryLabel: row.sub })), query);
    let html = '';
    if (needsChartfox()) html += chartfoxCard();
    if (loadError && !needsChartfox()) html += `<div class="e-notice bad"><div>${esc(loadError)}</div></div>`;
    if (freenav && freenav.icao === icao && freenav.status === 'ready' && !integrated()) {
      html += `<p class="cx-note">${esc(FREENAV_NOTICE)} Each chart opens the official DFS PDF in a new tab.</p>`;
    }
    html += rows.map(row => {
      const current = selected && row.open && chartId(row.open) === chartId(selected);
      const pinned = row.open && isPinned(clip, pinRecord(row.open));
      const rw = row.runways.length ? `<em>${row.runways.slice(0, 3).map(esc).join(' ')}</em>` : '';
      const text = `<span><b>${esc(row.title)}</b>${row.sub ? `<small>${esc(row.sub)}</small>` : ''}</span>`;
      if (row.href) {
        const data = row.freenav ? ` data-freenav="${esc(row.freenav)}"` : row.chartfox ? ` data-chartfox="${esc(row.chartfox)}"` : '';
        return `<a class="cx-row" href="${esc(row.href)}" target="_blank" rel="noopener noreferrer"${data}>${text}${rw}${glyph('exit', 17)}</a>`;
      }
      return `<button type="button" class="cx-row" data-row="${esc(row.id)}" role="option" aria-selected="${Boolean(current)}">${text}${rw}${row.badge ? `<i class="e-badge ${row.tone}">${esc(row.badge)}</i>` : ''}${pinned ? glyph('pin', 17) : ''}</button>`;
    }).join('');
    if (!rows.length && !needsChartfox()) {
      html += `<div class="e-empty-small">${query || runway ? 'No chart matches. Clear the filter to see them all.' : 'This airport publishes none of these.'}</div>`;
    }
    listEl.innerHTML = html;
    const all = needsChartfox() ? chartfoxGroups() : entries();
    listEl.querySelectorAll('[data-row]').forEach(button => button.addEventListener('click', () => {
      const row = all.find(item => item.id === button.dataset.row);
      if (row && row.open) openChart(row.open);
    }));
    listEl.querySelector('[data-cf-connect]')?.addEventListener('click', connect);
  }

  function chartfoxCard() {
    const connected = chartfoxConnected();
    return `<div class="cx-cf"><b>Charts for ${esc(icao)} come from ChartFox</b><p>${connected
      ? 'Your account is linked, but ChartFox has no charts for this airport.'
      : 'Sign in once with your VATSIM account, which is free, and they open here for every airport.'}</p>
      ${connected ? '' : '<button type="button" class="e-btn primary" data-cf-connect>Sign in with ChartFox</button>'}
      <a class="e-btn" href="${esc(chartfoxUrl(icao))}" target="_blank" rel="noopener noreferrer">Open chartfox.org</a></div>`;
  }

  function renderFoot() {
    const parts = [];
    if (packing) parts.push(`<span>Saving for offline, ${packing.done} of ${packing.total}</span>`);
    else if (catalogue && catalogue.charts.length) parts.push(`<button type="button" class="e-btn small" data-offline>${offlineCatalogue(icao) ? 'Update the offline copy' : `Save ${esc(icao)} for offline${hasPro() ? '' : ' (Pro)'}`}</button>`);
    if (chartfoxConnected()) parts.push('<button type="button" class="e-btn small" data-cf-disconnect>Unlink ChartFox</button>');
    else if (!needsChartfox()) parts.push('<button type="button" class="e-btn small" data-cf-connect>Link ChartFox</button>');
    if (isFreenavIcao(icao)) parts.push(`<a class="e-btn small" href="${esc(FREENAV_HOME)}" target="_blank" rel="noopener noreferrer">Open FreeNav</a>`);
    footEl.innerHTML = parts.join('');
    footEl.querySelector('[data-offline]')?.addEventListener('click', savePack);
    footEl.querySelector('[data-cf-connect]')?.addEventListener('click', connect);
    footEl.querySelector('[data-cf-disconnect]')?.addEventListener('click', () => { disconnectChartfox(); cf = null; renderIndex(); });
  }

  tabsEl.addEventListener('click', event => {
    const button = event.target.closest('[data-tab]');
    if (!button || button.disabled) return;
    tab = button.dataset.tab; runway = '';
    renderIndex();
  });
  rwysEl.addEventListener('click', event => {
    const button = event.target.closest('[data-rwy]');
    if (!button) return;
    runway = button.dataset.rwy;
    renderIndex();
  });
  $('#cx-filter').addEventListener('input', event => { query = event.target.value; renderIndex(); });

  /* ── ChartFox: one sign-in, then charts everywhere ───────────────────── */
  async function connect() {
    // The desktop app signs in in its own window and keeps the link here.
    if (!canSignInHere() && window.stratosDesktop && window.stratosDesktop.connectChartfox) {
      try {
        if (await connectChartfoxInApp()) { cf = null; if (icao) loadCf(icao); renderIndex(); }
      } catch (error) {
        listEl.insertAdjacentHTML('afterbegin', `<div class="e-notice bad"><div>${esc(error.message)}</div></div>`);
      }
      return;
    }
    // The callback is registered on the website only: from a local copy, open
    // the web EFB in the browser and start the sign-in there.
    if (!canSignInHere()) {
      const back = `/app/efb.html#/charts${icao ? `?icao=${encodeURIComponent(icao)}` : ''}`;
      window.open(`${CHARTFOX_SIGN_IN_ORIGIN}/app/chartfox-connect.html?back=${encodeURIComponent(back)}`, '_blank', 'noopener');
      return;
    }
    connectChartfox(location.href).catch(error => { listEl.insertAdjacentHTML('afterbegin', `<div class="e-notice bad"><div>${esc(error.message)}</div></div>`); });
  }
  // Opened from the app's Connect button: go straight to ChartFox's sign-in.
  if (ctx.params.get('cfconnect') === '1' && canSignInHere() && !chartfoxConnected()) {
    connectChartfox(location.href.replace(/([?&])cfconnect=1&?/, '$1').replace(/[?&]$/, '')).catch(() => {});
  }
  async function loadCf(code) {
    cf = chartfoxConnected() ? { icao: code, status: 'loading', sections: [] } : null;
    if (!cf) return;
    try {
      const grouped = await cachedGet(`/v2/airports/${encodeURIComponent(code)}/charts/grouped`);
      if (!cf || cf.icao !== code) return;
      cf = { icao: code, status: 'ready', sections: groupedSections(grouped && grouped.data) };
    } catch (_) {
      if (!cf || cf.icao !== code) return;
      cf = { icao: code, status: 'error', sections: [] }; // the other sources stay
    }
    if (!destroyed) renderIndex();
  }
  async function loadFreenav(code) {
    try {
      const index = await loadFreenavIndex();
      if (destroyed || icao !== code) return;
      const found = freenavForIcao(index, code);
      freenav = found ? { status: 'ready', icao: code, sections: found.sections, charts: found.charts } : { status: 'empty', icao: code, sections: [], charts: [] };
    } catch (error) {
      if (destroyed || icao !== code) return;
      freenav = { status: 'error', icao: code, sections: [], charts: [], error: error.message };
    }
    renderIndex();
  }

  /* ── pinned charts (clips) ───────────────────────────────────────────── */
  function renderClips() {
    clipsEl.innerHTML = `<div>${clip.length
      ? clip.map((chart, index) => `<span class="cx-clip"><button type="button" data-clip="${index}" aria-current="${Boolean(selected && chartId(selected) === chartId(chart))}" title="${esc(chart.title || chart.pdf || '')}"><i>${esc(chart.icao)}</i>${esc(chart.title || chart.pdf || '')}</button><button type="button" data-unpin="${index}" aria-label="Unpin ${esc(chart.title || 'this chart')}">${glyph('close', 15)}</button></span>`).join('')
      : '<p>Charts you pin for this flight stay here.</p>'}</div>
      <button type="button" class="cx-auto" data-auto aria-pressed="${auto}" title="Opens the airport map, SID, STAR or approach as the flight reaches it">Follow the flight</button>`;
  }
  clipsEl.addEventListener('click', event => {
    if (event.target.closest('[data-auto]')) {
      auto = !auto; autoKey = '';
      try { localStorage.setItem('stratos.efb.charts.auto', auto ? '1' : '0'); } catch (_) { /* optional */ }
      renderClips();
      if (auto) autoTick();
      return;
    }
    const un = event.target.closest('[data-unpin]');
    if (un) { clip = toggleClip(clip, clip[Number(un.dataset.unpin)]); writeClip(localStorage, clipKey, clip); renderClips(); renderIndex(); return; }
    const button = event.target.closest('[data-clip]');
    if (button) openPinned(clip[Number(button.dataset.clip)]);
  });

  /* ── the viewer ──────────────────────────────────────────────────────── */
  function sourcesPanel(sources) {
    if (!sources.length) return '';
    return `<section class="e-card"><h3>Official publishers for ${esc(icao)}</h3><div class="flush">${sources.map(source => {
      const licence = licenceFor(source.licenceCategory || source.licence);
      const access = source.accessLabel ? { label: source.accessLabel } : accessFor(source);
      return `<a class="cx-row" href="${esc(source.url || source.terms || '')}" target="_blank" rel="noopener"><span><b>${esc(source.name || source.label || 'Publisher')}</b><small>${esc(access.label || licence.label)}</small></span>${glyph('exit', 17)}</a>`;
    }).join('')}</div></section>`;
  }

  function renderStage() {
    shell.classList.toggle('cx-viewing', Boolean(selected));
    if (!selected) {
      const external = !catalogue && !loading && icao;
      stage.innerHTML = `<div class="cx-empty"><b>${icao ? (loading ? `Loading ${esc(icao)}…` : 'No chart open') : 'No airport'}</b>
        <p>${icao ? (loading ? '' : 'Choose one from the list.') : 'Find an airport to see its charts.'}</p>
        ${external && coverage && !coverage.integrated ? sourcesPanel(sourceLinks) : ''}</div>`;
      return;
    }
    const official = selected.url || (selected.pdf && selected.cycle && selected.source !== 'chartfox' ? officialChartUrl(selected.cycle, selected.pdf) : null);
    const pinned = isPinned(clip, pinRecord(selected));
    const expired = validityState(selected) === 'expired';
    const tool = (data, label, icon, on) => `<button type="button" ${data} aria-label="${label}" title="${label}"${on == null ? '' : ` aria-pressed="${on}"`}>${glyph(icon, 21)}</button>`;
    stage.innerHTML = `
      <div class="cx-bar">
        <button type="button" class="cx-icon cx-back" data-back aria-label="Back to the list">${glyph('back')}</button>
        <div><b>${esc(selected.icao || icao)} ${esc(selected.title || selected.pdf)}</b><span class="${expired ? 'is-bad' : ''}">${esc([selected.sourceName || 'FAA d-TPP', validityText(selected), selected.attribution].map(text => String(text || '').replace(/\.$/, '')).filter(Boolean).join('. '))}</span></div>
        <span class="cx-pages" id="cx-pages" hidden><button type="button" class="cx-icon" data-page="-1" aria-label="Previous page">${glyph('back')}</button><span id="cx-pg"></span><button type="button" class="cx-icon" data-page="1" aria-label="Next page">${glyph('next')}</button></span>
      </div>
      <div class="cx-doc${night ? ' night' : ''}${split ? ' split' : ''}">
        <div class="cx-host" id="cx-host"></div>
        ${split ? '<div class="cx-map"><canvas id="cx-map" aria-label="Moving map"></canvas></div>' : ''}
        <div class="cx-float" role="toolbar" aria-label="Chart tools">
          ${tool('data-zoom="in"', 'Zoom in', 'plus')}<span id="cx-zoom"></span>${tool('data-zoom="out"', 'Zoom out', 'minus')}${tool('data-fit', 'Fit the page', 'fit')}
          ${tool('data-follow', 'Keep your aircraft in the middle', 'plane', follow)}${tool('data-pin', 'Pin for this flight', 'pin', pinned)}${tool('data-night', 'Night colours', 'night', night)}${tool('data-split', 'Moving map beside the chart', 'map', split)}
          ${official ? `<a href="${esc(official)}" target="_blank" rel="noopener" aria-label="Open the official document" title="Open the official document">${glyph('exit', 21)}</a>` : ''}
        </div>
      </div>`;

    stage.querySelector('[data-back]').addEventListener('click', () => shell.classList.remove('cx-viewing'));
    const host = stage.querySelector('#cx-host');
    const problem = text => { host.innerHTML = `<div class="cx-empty"><b>This chart did not open.</b><p>${esc(text)}</p></div>`; };
    if (documentState.status === 'loading') { host.innerHTML = '<div class="e-loading"><i></i>Opening the chart…</div>'; return; }
    if (documentState.status === 'error') { problem(documentState.error); return; }
    try {
      viewer = new ChartViewer(host, {
        onState: state => {
          if (destroyed) return;
          if (state.error) { documentState = { status: 'error', error: state.error }; renderStage(); return; }
          const zoom = stage.querySelector('#cx-zoom');
          if (zoom && state.scale) zoom.textContent = `${Math.round(state.scale * 100)}%`;
          const pages = stage.querySelector('#cx-pages');
          if (pages) { pages.hidden = !(state.pages > 1); stage.querySelector('#cx-pg').textContent = `${state.page} of ${state.pages}`; }
        },
      });
    } catch (error) { problem(error.message); return; }
    const doc = stage.querySelector('.cx-doc');
    const press = (button, on) => button.setAttribute('aria-pressed', String(on));
    stage.querySelector('.cx-float').addEventListener('click', event => {
      const b = event.target.closest('button');
      if (!b) return;
      if (b.dataset.zoom) viewer.zoomBy(b.dataset.zoom === 'in' ? 1.25 : 0.8);
      else if ('fit' in b.dataset) viewer.fit(viewer.mode === 'fit-page' ? 'fit-width' : 'fit-page');
      else if ('follow' in b.dataset) { follow = !follow; press(b, follow); if (follow) viewer.centerOnMarker(); }
      else if ('pin' in b.dataset) { clip = toggleClip(clip, pinRecord(selected)); writeClip(localStorage, clipKey, clip); press(b, isPinned(clip, pinRecord(selected))); renderClips(); renderIndex(); }
      else if ('night' in b.dataset) { night = !night; doc.classList.toggle('night', night); press(b, night); }
      else if ('split' in b.dataset) { split = !split; destroyViewer(); renderStage(); }
    });
    stage.querySelector('#cx-pages').addEventListener('click', event => {
      const b = event.target.closest('[data-page]');
      if (b) viewer.setPage(viewer.pageNumber + Number(b.dataset.page));
    });
    // Panning by hand stops following the aircraft, as on any moving-map display.
    host.addEventListener('pointerdown', () => { if (follow) { follow = false; press(stage.querySelector('[data-follow]'), false); } });
    mountSplitMap();
    if (documentState.bytes) {
      viewer.load(documentState.bytes.slice())/* pdf.js may detach the buffer it is given; keep ours for split/night re-renders */.then(() => syncOwnship()).catch(error => {
        if (destroyed) return;
        documentState = { status: 'error', error: error && error.message ? error.message : String(error) };
        renderStage();
      });
    }
  }

  /** The PDF of one chart from its source, or an error saying why not. */
  async function downloadChart(chart) {
    let lastError = 'The document source did not answer.';
    const token = chart.source === 'chartfox' ? await chartfoxToken() : null;
    if (chart.source === 'chartfox' && !token) throw new Error('Sign in to ChartFox to open its charts.');
    for (const candidate of documentUrls(chart)) {
      try {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 25000);
        const response = await fetch(candidate, { cache: 'no-store', signal: controller.signal, headers: token ? { Authorization: `Bearer ${token}` } : undefined });
        clearTimeout(timer);
        if (!response.ok) {
          // The proxy says why (an upstream status, a timeout, a refused name): show that.
          const reason = await response.json().then(body => body && body.message).catch(() => '');
          lastError = reason || `The document source answered ${response.status}.`;
          continue;
        }
        const buffer = await response.arrayBuffer();
        if (!isPdfBytes(buffer)) { lastError = 'The source did not return a PDF document.'; continue; }
        return new Uint8Array(buffer);
      } catch (error) {
        lastError = error.name === 'AbortError' ? 'The document request timed out.' : error.message;
      }
    }
    throw new Error(lastError);
  }

  /* ── offline chart packs (Stratos Pro) ──────────────────────────────────
     Every chart of one airport goes into the document cache marked `keep`,
     and the catalogue goes into localStorage, so the airport opens with no connection. */
  const offlineKey = code => `stratos.charts.offline.${code}`;
  const offlineCatalogue = code => { try { return JSON.parse(localStorage.getItem(offlineKey(code)) || 'null'); } catch (_) { return null; } };
  let packing = null;

  async function savePack() {
    if (!hasPro()) { location.href = 'pro.html'; return; }
    if (!catalogue || packing) return;
    const code = icao, charts = catalogue.charts.slice();
    packing = { done: 0, failed: 0, total: charts.length };
    renderFoot();
    for (const chart of charts) {
      if (destroyed) return;
      try { await writeChartCache(chartCacheKey(chart), await downloadChart(chart), Date.now(), true); }
      catch (_) { packing.failed++; }
      packing.done++;
      if (icao === code) renderFoot();
    }
    try { localStorage.setItem(offlineKey(code), JSON.stringify({ at: Date.now(), catalogue: { ...catalogue, charts } })); }
    catch (_) { packing.failed = packing.total; }
    const { failed, total } = packing;
    packing = null;
    if (icao === code) { renderFoot(); footEl.insertAdjacentHTML('beforeend', `<span>${failed ? `${total - failed} of ${total} charts saved for offline` : `All ${total} charts saved for offline`}</span>`); }
  }

  async function openChart(chart) {
    destroyViewer();
    selected = chart;
    documentState = { status: 'loading' };
    renderIndex();
    renderClips();
    renderStage();
    try {
      const key = chartCacheKey(selected);
      const cached = await readChartCache(key);
      let bytes = cached && cached.bytes ? new Uint8Array(cached.bytes) : null;
      const fromCache = Boolean(bytes && isPdfBytes(bytes));
      if (!fromCache) {
        bytes = await downloadChart(selected);
        await writeChartCache(key, bytes);
      }
      if (destroyed || selected !== chart) return;
      documentState = { status: 'ready', bytes, fromCache };
      renderStage();
    } catch (error) {
      if (destroyed || selected !== chart) return;
      documentState = { status: 'error', error: error.message };
      renderStage();
    }
  }

  /** The stored form of a chart: the catalogue record plus the airport it belongs to. */
  function pinRecord(chart) {
    return chart ? { ...chart, icao: String(chart.icao || icao).toUpperCase() } : null;
  }

  function openPinned(chart) {
    if (!chart) return;
    const same = item => (item.pdf || item.url || item.title) === (chart.pdf || chart.url || chart.title);
    if (String(chart.icao).toUpperCase() === icao && catalogue) { openChart(catalogue.charts.find(same) || chart); return; }
    if (chart.source === 'chartfox') { if (String(chart.icao).toUpperCase() !== icao) { icao = String(chart.icao).toUpperCase(); load(); } openChart(chart); return; }
    icao = String(chart.icao).toUpperCase();
    load(same);
  }

  function mountSplitMap() {
    if (splitMap) { try { splitMap.destroy(); } catch (_) { /* gone */ } splitMap = null; }
    const canvas = stage.querySelector('#cx-map');
    if (!split || !canvas) return;
    try {
      splitMap = new MiniMap(canvas, { padding: 30, smooth: true, ownSymbol: 'aircraft', layers: { tiles: true, route: true, track: false, traffic: false } });
      splitMap.attach(canvas.parentElement);
      const route = loadRoute();
      if (route.length > 1) splitMap.setRoute(route);
      else if (airport && Number.isFinite(Number(airport.lat)) && Number.isFinite(Number(airport.lon))) {
        splitMap.setRoute([{ lat: Number(airport.lat), lon: Number(airport.lon), id: icao, kind: 'apt' }]);
        splitMap.centerOn(Number(airport.lat), Number(airport.lon), 12);
      }
      splitMap.setFollow(Boolean(telemetry));
      if (telemetry) splitMap.setPosition({ lat: telemetry.lat, lon: telemetry.lon, gs: telemetry.gs, trk: telemetry.trk }, telemetry.hdg);
    } catch (error) {
      canvas.parentElement.innerHTML = `<div class="cx-empty">${esc(error.message)}</div>`;
    }
  }

  /** Auto: open the chart the flight phase calls for, once per phase change. */
  function autoTick() {
    if (!auto || !telemetry) return;
    phase = inferPhase(telemetry, phase).key;
    const want = wantedChart(phase, telemetry.alt);
    const target = want ? (want.role === 'DEP' ? depIcao : arrIcao) : '';
    if (!want || !target) return;
    const key = `${target}|${want.kind}`;
    if (key === autoKey) return;
    autoKey = key;
    const pinned = pickChart(want, target, clip, []);
    if (pinned) { openPinned(pinned); return; }
    if (catalogue && icao === target) {
      const chart = pickChart(want, target, [], catalogue.charts);
      if (chart) openChart(chart);
      return;
    }
    icao = target;
    load(chart => chartKind(chart) === want.kind);
  }

  function destroyViewer() {
    if (viewer) { try { viewer.destroy(); } catch (_) { /* already gone */ } viewer = null; }
  }

  async function load(prefer = null, startTab = '') {
    icao = String(icao || '').trim().toUpperCase();
    if (!icao) { renderIndex(); renderStage(); return; }
    const asked = icao; // a slower earlier load must not overwrite this airport
    loadCf(icao);
    destroyViewer();
    selected = null;
    catalogue = null;
    loading = true;
    loadError = '';
    sourceLinks = [];
    tab = startTab;
    runway = '';
    query = '';
    $('#cx-filter').value = '';
    coverage = chartCoverage(icao);
    airport = null;
    freenav = null;
    if (isFreenavIcao(icao)) { freenav = { status: 'loading', icao, sections: [], charts: [] }; loadFreenav(icao); }
    renderIndex();
    renderClips();
    renderStage();

    const info = await searchAirports(icao, 6).catch(() => []);
    if (destroyed || asked !== icao) return;
    airport = (info || []).find(row => String(row.id).toUpperCase() === icao) || null;

    let result = await loadChartCatalogue(icao);
    if (destroyed || asked !== icao) return;
    const saved = !result.ok && hasPro() && offlineCatalogue(icao);
    if (saved && saved.catalogue) result = { ...result, ok: true, catalogue: saved.catalogue };
    loading = false;
    coverage = result.coverage || coverage;
    sourceLinks = result.sources && result.sources.length ? result.sources : chartSourcesFor(icao);
    if (!result.ok) {
      if (!result.unsupported) loadError = `No charts loaded for ${icao}. ${result.error || ''}`.trim();
      renderIndex();
      renderStage();
      return;
    }
    catalogue = result.catalogue;
    rememberAirport(icao, (airport && airport.name) || '');
    renderIndex();
    const first = prefer && catalogue.charts.find(prefer);
    if (first) openChart(first);
    else renderStage();
  }

  /* ── airport search (Find, or press /) ───────────────────────────────── */
  const HINT = '<div class="e-empty-small">Type a code or a name.</div>';
  function openSearch() {
    searchEl.hidden = false;
    shell.classList.remove('cx-viewing');
    renderAirports();
    searchInput.value = '';
    results.innerHTML = HINT;
    searchInput.focus();
  }
  function closeSearch() { searchEl.hidden = true; renderAirports(); }
  function pick(code) { closeSearch(); icao = String(code).toUpperCase(); load(); }
  let searchTimer = null;
  searchInput.addEventListener('input', () => {
    const term = searchInput.value.trim();
    clearTimeout(searchTimer);
    if (!term) { results.innerHTML = HINT; return; }
    searchTimer = setTimeout(async () => {
      const rows = await searchAirports(term, 8);
      if (destroyed || searchEl.hidden) return;
      results.innerHTML = rows.length
        ? rows.map(row => `<button type="button" class="cx-row" data-pick="${esc(row.id)}"><em>${esc(row.id)}</em><span><b>${esc(row.name || '')}</b><small>${esc(chartCoverage(String(row.id).toUpperCase()).country || '')}</small></span></button>`).join('')
        : '<div class="e-empty-small">No airport matches.</div>';
    }, 160);
  });
  results.addEventListener('click', event => { const b = event.target.closest('[data-pick]'); if (b) pick(b.dataset.pick); });
  searchInput.addEventListener('keydown', event => {
    if (event.key === 'Enter') { const first = results.querySelector('[data-pick]'); pick(first ? first.dataset.pick : searchInput.value.trim()); }
    if (event.key === 'Escape') closeSearch();
  });
  const onKey = event => {
    if (event.key === '/' && searchEl.hidden && !/input|textarea|select/i.test((event.target && event.target.tagName) || '')) { event.preventDefault(); openSearch(); }
  };
  document.addEventListener('keydown', onKey);

  /* ── first paint ─────────────────────────────────────────────────────── */
  document.body.classList.add('view-map');
  renderClips();
  // A link can ask for one chart by title, or for a list: efb.html#/charts?icao=KSEA&chart=HAROB%20SIX%20(RNAV) or &tab=star
  const wantChart = String(ctx.params.get('chart') || '').trim().toUpperCase();
  const wantTab = TABS.some(t => t.key === ctx.params.get('tab')) ? ctx.params.get('tab') : '';
  if (icao) load(wantChart ? chart => String(chart.title || '').trim().toUpperCase() === wantChart : null, wantTab);
  else { renderIndex(); renderStage(); }

  /* The live aircraft on the open chart, where it is on the Flight Deck map:
     placed from the fixes the chart prints, so it works on charts not drawn to scale. */
  let ownRefs = null;
  async function syncOwnship() {
    const v = viewer;
    // Live aircraft on charts is a Stratos Pro feature.
    if (!v || !telemetry || !hasPro()) { if (v) v.setMarker(null); return; }
    const code = String((selected && selected.icao) || icao).toUpperCase();
    if (!ownRefs || ownRefs.icao !== code) ownRefs = { icao: code, refs: await plateReferences(code).catch(() => new Map()) };
    const labels = await v.pageLabels();
    const symbols = await v.pageSymbols();
    if (v !== viewer || !telemetry) return;
    // The flight plan's own fixes help too: their order picks the leg being flown.
    const route = loadRoute();
    const refs = new Map(ownRefs.refs);
    for (const p of route) if (p.id && Number.isFinite(p.lat) && Number.isFinite(p.lon) && !refs.has(p.id)) refs.set(p.id, { lat: p.lat, lon: p.lon });
    const at = placeOnChart(labels, refs, telemetry.lat, telemetry.lon, { symbols, route: route.map(p => p.id) });
    if (!at) { v.setMarker(null); return; }
    const track = Number.isFinite(telemetry.trk) ? telemetry.trk : Number(telemetry.hdg) || 0;
    v.setMarker({ x: at.x, y: at.y, hdg: track + at.rot * 180 / Math.PI });
    if (follow) v.centerOnMarker();
  }

  const offLive = onLive(next => {
    const t = next && next.status === 'live' && next.snapshot ? next.snapshot.telemetry : null;
    telemetry = t && Number.isFinite(t.lat) && Number.isFinite(t.lon) ? t : null;
    if (splitMap && telemetry) {
      splitMap.setFollow(true);
      splitMap.setPosition({ lat: telemetry.lat, lon: telemetry.lon, gs: telemetry.gs, trk: telemetry.trk }, telemetry.hdg);
    }
    autoTick();
    syncOwnship().catch(() => {});
  });

  const onTheme = event => {
    night = event.detail !== 'day';
    stage.querySelector('.cx-doc')?.classList.toggle('night', night);
    stage.querySelector('[data-night]')?.setAttribute('aria-pressed', String(night));
  };
  window.addEventListener('stratos:efb-theme', onTheme);

  return {
    destroy() {
      destroyed = true;
      offLive();
      window.removeEventListener('stratos:efb-theme', onTheme);
      document.removeEventListener('keydown', onKey);
      document.body.classList.remove('view-map');
      if (splitMap) { try { splitMap.destroy(); } catch (_) { /* gone */ } splitMap = null; }
      destroyViewer();
    },
  };
}
