/* EFB · Settings. How the EFB looks, the pilot's SimBrief name and units, the
 * airline it wears, the connection to the simulator, and where its data comes
 * from. The SimBrief name is a plan identifier, not a password. */

import {
  connectionText, currentPlan, esc, fmtAge, forgetPlan, onLive, onPlanChange, refreshPlan, savePrefs,
} from './common.js';
import { chartCacheSize, clearChartCache } from '../lib/charts.js';
import { defaultBridgeBase, bridgeHealth } from '../bridge.js';
import { APP_VERSION, displayVersion } from '../lib/version.js';
import { EFB_AIRCRAFT } from '../data/efb-aircraft.js';
import { airlineByIcao, resolveAirline, searchAirlines } from '../lib/airlines.js';
import { plainColour, WALLPAPERS, WALLPAPER_AIRLINES, wallpaperFor, wallpaperHtml } from './homewidgets.js';
import { tabs } from './ui.js';

const TABS = [['display', 'Display'], ['flight', 'Your flying'], ['airline', 'Airline'], ['connection', 'Connection'], ['about', 'About']];
/* Quiet colours for the plain wallpaper. The first is the airline's own. */
const PLAINS = [['', 'Airline'], ['#24272b', 'Graphite'], ['#45505a', 'Slate'], ['#14233d', 'Navy'], ['#1d3b32', 'Forest'], ['#4b1d29', 'Burgundy'], ['#cbbfa9', 'Sand'], ['#eef0f1', 'White']];
const THEMES = [['night', 'Night'], ['day', 'Day'], ['contrast', 'High contrast']];

export async function mount(root, ctx) {
  let tab = TABS.some(([id]) => id === ctx.params.get('tab')) ? ctx.params.get('tab') : 'display';
  let destroyed = false;
  let plan = currentPlan();
  let live = { status: 'offline', detail: '' };
  let health = null;
  let cache = null;
  let message = '';
  let query = '';

  const row = (title, text, control) => `<div class="st-row"><div><b>${title}</b><span>${text}</span></div>${control}</div>`;
  const seg = (name, label, items, value) => `<div class="e-seg" role="group" aria-label="${label}">${items.map(([id, text]) => `<button type="button" data-${name}="${id}" aria-pressed="${id === value}">${text}</button>`).join('')}</div>`;

  const wallpaper = prefs => {
    const flown = resolveAirline(prefs, plan).airline;
    const chosen = WALLPAPERS.some(wall => wall.key === prefs.wallpaper) ? prefs.wallpaper : 'auto';
    const named = airlineByIcao(prefs.wallAirline);
    const tiles = WALLPAPERS.map(({ key, label }) => `<button type="button" data-wall="${key}" aria-pressed="${key === chosen}"><span class="st-pic">${wallpaperHtml(wallpaperFor({ ...prefs, wallpaper: key }, flown?.icao), prefs)}</span>${esc(key === 'auto' && named ? named.name : label)}</button>`).join('');
    const colour = plainColour(prefs);
    const own = colour && !PLAINS.some(([value]) => value === colour);
    const option = chosen === 'plain'
      ? `<div class="st-opt"><span class="e-label" id="st-col">Colour</span><div class="st-cols" role="group" aria-labelledby="st-col">${PLAINS.map(([value, name]) => `<button type="button" data-colour="${value}" class="${value === colour ? 'on' : ''}" aria-pressed="${value === colour}"><i style="background:${value || 'var(--efb-ink)'}"></i>${name}</button>`).join('')}<label class="${own ? 'on' : ''}"><input type="color" id="st-colour" value="${colour || '#3b3140'}"><span>${own ? colour.toUpperCase() : 'Any colour'}</span></label></div></div>`
      : chosen === 'auto' || chosen === 'airline-logo'
        ? `<div class="st-opt"><label class="e-field" style="max-width:320px"><span class="e-label">Airline</span><select class="e-select" id="st-wall"><option value="">The airline of your flight</option>${[...WALLPAPER_AIRLINES].map(icao => [icao, airlineByIcao(icao)?.name || icao]).sort((x, y) => x[1].localeCompare(y[1])).map(([icao, name]) => `<option value="${icao}" ${prefs.wallAirline === icao ? 'selected' : ''}>${esc(name)}</option>`).join('')}</select></label>${!named && !flown ? '<p class="e-hint gap">Your flight names no airline yet, so Stratos is shown.</p>' : ''}</div>`
        : '';
    return `<section class="e-card span-all"><h3>Wallpaper</h3><div class="st-walls" role="group" aria-label="Wallpaper">${tiles}</div>${option}</section>`;
  };

  const PAGES = {
    display: prefs => `<section class="e-card"><h3>Screen</h3>
        ${row('Colours', 'Day for a bright room, Night for the cockpit.', seg('theme', 'Colours', THEMES, document.documentElement.dataset.theme || 'night'))}
        ${row('Movement', 'Apps open and close with an animation.', seg('motion', 'Movement', [['full', 'On'], ['reduced', 'Off']], prefs.motion === 'reduced' ? 'reduced' : 'full'))}</section>
      ${wallpaper(prefs)}
      <section class="e-card"><h3>Home screen</h3><p class="e-muted">Add, remove, resize and move the widgets.</p><div class="e-row gap"><button class="e-btn" type="button" data-edit="start">Edit the home screen</button></div></section>`,

    flight(prefs) {
      const ofp = plan?.ofp;
      const status = message || plan?.error || (ofp ? `${ofp.origin?.icao || ''} to ${ofp.destination?.icao || ''}, imported ${fmtAge(ofp.fetchedAt)}.` : 'No flight plan imported yet.');
      return `<section class="e-card"><h3>SimBrief</h3>
          <div class="e-field"><label for="st-simbrief">Pilot ID or username</label><input class="e-input" id="st-simbrief" value="${esc(prefs.simbriefId || plan?.simbriefId || '')}" autocomplete="off" spellcheck="false" placeholder="123456"></div>
          <div class="e-row gap"><button class="e-btn primary" type="button" data-fetch>Save and import</button><button class="e-btn" type="button" data-forget ${ofp ? '' : 'disabled'}>Remove the plan</button></div>
          <p class="e-hint gap" role="status">${esc(status)}</p></section>
        <section class="e-card"><h3>Units and aircraft</h3>
          ${row('Weight', 'Used for fuel, weights and performance.', seg('unit', 'Weight', [['kg', 'kg'], ['lb', 'lb']], prefs.units === 'lb' ? 'lb' : 'kg'))}
          ${row('Usual aircraft', 'Performance starts with it when neither the simulator nor your plan names one.', `<select class="e-select" id="st-aircraft" aria-label="Usual aircraft"><option value="">None</option>${EFB_AIRCRAFT.map(type => `<optgroup label="${esc(type.name)}">${type.variants.map(item => `<option value="${esc(item.icao)}" ${prefs.aircraft === item.icao ? 'selected' : ''}>${esc(item.label)}</option>`).join('')}</optgroup>`).join('')}</select>`)}</section>`;
    },

    airline(prefs) {
      const { airline, detected } = resolveAirline(prefs, plan);
      const manual = prefs.airlineMode === 'manual';
      const why = manual ? 'You chose this airline.' : detected?.airline
        ? `From your ${detected.source === 'live' ? 'simulator callsign' : 'flight plan'}${detected.callsign ? `, ${detected.callsign}` : ''}.`
        : 'Your plan names no airline, so the Stratos colours are used.';
      return `<section class="e-card"><h3>Airline colours</h3>
          <div class="st-air"><i style="background:${esc(airline?.accent || 'var(--acc)')}"></i>${airline?.logo ? `<img src="${esc(airline.logo)}" alt="">` : ''}<div><b>${esc(airline?.name || 'Stratos')}</b><span>${esc(why)}</span></div></div>
          ${manual ? '<button class="e-btn gap" type="button" data-air-auto>Follow the flight plan again</button>' : ''}
          <p class="e-hint gap">The airline colours the icons, the open app, the main buttons and the wallpaper. Warnings keep their own colours.</p></section>
        <section class="e-card"><h3>Choose an airline</h3><input class="e-input" id="st-air" value="${esc(query)}" placeholder="Name or code" aria-label="Find an airline" autocomplete="off" spellcheck="false">
          <div class="st-list flush gap">${searchAirlines(query).map(item => `<button type="button" data-air="${esc(item.icao)}" aria-pressed="${manual && airline?.icao === item.icao}"><i style="background:${esc(item.accent)}"></i><b>${esc(item.icao)}</b><span>${esc(item.name)}</span><em>${esc(item.iata || '')}</em></button>`).join('') || '<div class="e-empty-small">No airline matches.</div>'}</div></section>`;
    },

    connection() {
      const on = live.status === 'live';
      const waiting = live.status === 'connecting' || live.status === 'waiting';
      return `<section class="e-card"><h3>Simulator<span class="e-spacer"></span><span class="e-badge ${on ? 'good' : waiting ? 'warn' : ''}">${esc(connectionText(live.status))}</span></h3>
          <dl class="e-kv"><dt>Stratos bridge</dt><dd>${health ? esc(health.version || 'Running') : 'Not found'}</dd><dt>Simulator</dt><dd>${health?.simulator?.connected ? esc(health.simulator.source || 'Connected') : 'Not found'}</dd>${live.detail ? `<dt>Detail</dt><dd class="text">${esc(live.detail)}</dd>` : ''}</dl>
          <div class="e-row gap"><button class="e-btn" type="button" data-check>Check again</button><a class="e-btn" href="pilot.html#settings?panel=phone">Connect a phone</a></div></section>
        <section class="e-card"><h3>Charts kept for offline use</h3>${row(cache == null ? 'Not measured' : cache >= 1048576 ? `${(cache / 1048576).toFixed(1)} MB` : `${Math.round(cache / 1024)} KB`, 'On this device only.', '<div class="e-row"><button class="e-btn" type="button" data-measure>Measure</button><button class="e-btn danger" type="button" data-clear>Clear</button></div>')}</section>`;
    },

    about: () => `<section class="e-card"><h3>Stratos EFB<em>${esc(displayVersion(APP_VERSION))}</em></h3>
        <div class="e-notice warn"><div><b>For flight simulation only.</b> Never use it to fly a real aircraft.</div></div>
        <div class="e-row gap"><a class="e-btn" href="index.html">Flight Deck</a><a class="e-btn" href="logbook.html">Logbook</a><a class="e-btn" href="discover.html">Explore</a></div>
        <div class="e-row gap"><button class="e-btn danger" type="button" data-reset>Reset the EFB settings</button></div></section>
      <section class="e-card"><h3>Where it comes from</h3><dl class="e-kv st-from">
        ${[['Flight plans', 'SimBrief'], ['Weather', 'NOAA Aviation Weather Center'], ['Charts', 'FAA in the United States, each country’s own publisher elsewhere, ChartFox with your account'], ['Airports', 'OurAirports, and OpenStreetMap contributors for the airport maps'], ['Controllers', 'VATSIM'], ['Aircraft photos', 'planespotters.net, credited on each photo'], ['Wallpapers', 'Drawn for Stratos. Airline names and logos belong to the airlines'], ['Typeface', 'Inter, by The Inter Project Authors']].map(([label, value]) => `<dt>${label}</dt><dd class="text">${esc(value)}</dd>`).join('')}</dl></section>`,
  };

  function render() {
    if (destroyed) return;
    root.innerHTML = `${tabs(TABS, tab, 'Settings')}<div class="pg two st">${PAGES[tab](ctx.prefs())}</div>`;
  }
  const set = patch => { ctx.setPrefs(patch); render(); };
  const check = async () => { health = await bridgeHealth(defaultBridgeBase(), 2500).catch(() => null); render(); };

  root.addEventListener('click', async event => {
    const key = event.target.closest('button');
    if (!key) return;
    const { dataset } = key;
    if (dataset.tab) { tab = dataset.tab; message = ''; render(); } else if (dataset.theme) { ctx.setTheme(dataset.theme); render(); } else if (dataset.motion) set({ motion: dataset.motion });
    else if (dataset.wall) set({ wallpaper: dataset.wall });
    else if ('colour' in dataset) set({ wallColor: dataset.colour });
    else if (dataset.unit) set({ units: dataset.unit });
    else if (dataset.air) set({ airlineMode: 'manual', airline: dataset.air });
    else if ('airAuto' in dataset) set({ airlineMode: 'auto', airline: '' });
    else if ('check' in dataset) check();
    else if ('measure' in dataset) { cache = await chartCacheSize().catch(() => 0); render(); } else if ('clear' in dataset) { await clearChartCache(); cache = 0; render(); } else if ('reset' in dataset) set({ units: 'kg', wallpaper: 'auto', wallColor: '', wallAirline: '', motion: 'full', aircraft: '', airlineMode: 'auto', airline: '' });
    else if ('forget' in dataset) { forgetPlan(); plan = currentPlan(); message = 'The plan was removed from this device.'; render(); } else if ('fetch' in dataset) {
      const id = root.querySelector('#st-simbrief').value.trim();
      if (!id) { message = 'Type your SimBrief Pilot ID or username first.'; render(); return; }
      savePrefs({ simbriefId: id });
      message = 'Asking SimBrief…';
      render();
      const next = await refreshPlan(id);
      plan = next;
      message = next.error || '';
      render();
    }
  });
  root.addEventListener('change', event => { if (event.target.id === 'st-aircraft') ctx.setPrefs({ aircraft: event.target.value }); if (event.target.id === 'st-wall') set({ wallAirline: event.target.value }); if (event.target.id === 'st-colour') set({ wallColor: event.target.value }); });
  root.addEventListener('input', event => {
    if (event.target.id !== 'st-air') return;
    query = event.target.value;
    const caret = event.target.selectionStart;
    render();
    const input = root.querySelector('#st-air');
    input.focus();
    input.setSelectionRange(caret, caret);
  });

  // Telemetry arrives several times a second; only a new connection state redraws.
  const offLive = onLive(next => {
    const changed = next.status !== live.status || (next.detail || '') !== (live.detail || '');
    live = next;
    if (changed && tab === 'connection') render();
  });
  const offPlan = onPlanChange(next => { plan = next; if (tab === 'airline') render(); });
  render();
  check();
  return { destroy() { destroyed = true; offLive(); offPlan(); } };
}
