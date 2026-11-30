/* App Store · VATSIM Live. Controllers online at the flight's airports, from the
 * public VATSIM data feed, refreshed every 15 seconds. */

import { esc } from '../common.js';
import { VATSIM_FEED_URL, airportCoverage, parseControllers } from '../../lib/vatsim.js';

/* VATSIM Radar's letters and colours: D, R, G, T, A (ATIS); approach as the orange ring. */
const BOXES = [['delivery', 'D', '#2C5AD9'], ['apron', 'R', '#8141CA'], ['ground', 'G', '#4A9C25'], ['tower', 'T', '#D32C00'], ['atis', 'A', '#F0BC01']];

export async function mount(root, ctx) {
  const ofp = (ctx.plan() && ctx.plan().ofp) || {};
  const roles = [['DEP', ofp.origin && ofp.origin.icao], ['ARR', ofp.destination && ofp.destination.icao], ['ALT', ofp.alternate && ofp.alternate.icao]]
    .filter(([, code]) => code);
  let extra = '';
  let controllers = null; let pilots = 0; let error = ''; let updated = 0;

  root.innerHTML = `<div class="sa sa-vatsim">
    <div class="e-card sa-inputs"><label><span class="e-label">Another airport</span><input class="e-input" id="q" placeholder="ICAO" maxlength="4" style="text-transform:uppercase"></label>
      <div class="sa-live" id="meta">Loading the VATSIM feed…</div></div>
    <div id="out"></div>
  </div>`;
  const out = root.querySelector('#out');

  async function refresh() {
    try {
      const response = await fetch(VATSIM_FEED_URL, { cache: 'no-store', signal: AbortSignal.timeout(12000) });
      const feed = await response.json();
      controllers = parseControllers(feed);
      pilots = Array.isArray(feed.pilots) ? feed.pilots.length : 0;
      error = ''; updated = Date.now();
    } catch (e) { error = 'The VATSIM feed could not be reached.'; }
    render();
  }

  function card(role, icao) {
    const list = airportCoverage(controllers || [], icao).confirmed
      .sort((a, b) => (a.facility.suffix === 'ATIS') - (b.facility.suffix === 'ATIS') || a.facility.rank - b.facility.rank);
    const has = kind => list.some(c => c.facility.kind === kind);
    const boxes = BOXES.filter(([kind]) => has(kind)).map(([kind, letter, color]) => `<span class="sa-atcbox" style="--c:${color}" title="${kind}">${letter}</span>`).join('')
      + (has('approach') || has('departure') ? '<span class="sa-atcring" title="Approach">APP</span>' : '');
    return `<section class="e-card sa-apt"><header><b>${esc(icao)}</b>${role ? `<i class="r-${role.toLowerCase()}">${role}</i>` : ''}<span class="sa-boxes">${boxes}</span><span>${list.length ? `${list.length} online` : 'No ATC online'}</span></header>
      ${list.length ? list.map(c => `<div class="sa-ctl">
          <div><b style="color:${({ delivery: '#6f93ff', apron: '#a77bf0', ground: '#6cc24a', tower: '#ff5a36', atis: '#F0BC01', approach: '#EE7901', departure: '#EE7901', center: '#2EA78F' })[c.facility.kind] || 'inherit'}">${esc(c.facility.label)}</b><span>${esc(c.callsign)}${c.name ? ` · ${esc(c.name)}` : ''}</span></div>
          <code>${esc(c.frequency)}</code>
          ${c.atis ? `<p class="sa-atis">${esc(c.atis.replace(/\s+/g, ' '))}</p>` : ''}
        </div>`).join('') : '<p class="sa-empty">Uncontrolled on VATSIM right now — use UNICOM 122.800.</p>'}
    </section>`;
  }

  function render() {
    const meta = root.querySelector('#meta');
    meta.innerHTML = error ? `<span class="bad">${esc(error)}</span>`
      : controllers ? `<span class="dot"></span>${controllers.length} controllers · ${pilots} pilots online · updated ${new Date(updated).toISOString().slice(11, 19)}Z` : 'Loading the VATSIM feed…';
    if (!controllers) { out.innerHTML = ''; return; }
    const list = [...roles];
    if (extra && !list.some(([, c]) => c === extra)) list.unshift(['', extra]);
    out.innerHTML = list.length ? `<div class="sa-apts">${list.map(([r, c]) => card(r, c)).join('')}</div>`
      : '<div class="sa-status idle"><b>No flight plan</b><span>Import a plan, or type an airport above.</span></div>';
  }

  root.querySelector('#q').addEventListener('change', event => { extra = event.target.value.trim().toUpperCase(); render(); });
  refresh();
  const timer = setInterval(refresh, 15000);
  return { destroy() { clearInterval(timer); } };
}
