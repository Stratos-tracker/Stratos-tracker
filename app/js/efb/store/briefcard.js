/* App Store · Airport Brief. One card: runways, frequencies, weather and the
 * runway that best suits the wind. */

import { esc, airportByCode, airportFrequencies, airportRunways, weatherFor, fmtFt } from '../common.js';
import { parseMetar } from '../../lib/routeweather.js';
import { runwayWinds } from './crosswind.js';

export async function mount(root, ctx) {
  const ofp = (ctx.plan() && ctx.plan().ofp) || {};
  const plan = [['DEP', ofp.origin && ofp.origin.icao], ['ARR', ofp.destination && ofp.destination.icao], ['ALT', ofp.alternate && ofp.alternate.icao]].filter(([, c]) => c);
  let icao = String(ctx.params.get('icao') || (plan[1] || plan[0] || [])[1] || '').toUpperCase();

  root.innerHTML = `<div class="sa sa-brief">
    <div class="e-card sa-inputs"><label><span class="e-label">Airport</span><input class="e-input" id="icao" value="${esc(icao)}" placeholder="ICAO" maxlength="4" style="text-transform:uppercase"></label>
      <div class="sa-chips">${plan.map(([r, c]) => `<button type="button" data-icao="${esc(c)}"><i class="r-${r.toLowerCase()}">${r}</i>${esc(c)}</button>`).join('')}</div></div>
    <div id="out"></div></div>`;
  const out = root.querySelector('#out');

  async function load() {
    if (!/^[A-Z0-9]{3,4}$/.test(icao)) { out.innerHTML = '<div class="sa-status idle"><b>Choose an airport</b><span>Type an ICAO code or pick one from your flight.</span></div>'; return; }
    out.innerHTML = '<div class="e-loading"><i></i>Building the card…</div>';
    const [apt, wx] = await Promise.all([airportByCode(icao).catch(() => null), weatherFor(icao).catch(() => null)]);
    if (!apt) { out.innerHTML = `<div class="sa-status idle"><b>${esc(icao)} not found</b><span>Check the code.</span></div>`; return; }
    const rws = airportRunways(apt), freqs = airportFrequencies(apt);
    const metar = wx && wx.metar ? wx.metar : '';
    const m = metar ? parseMetar(metar) : null;
    const w = m && m.wind && m.wind.direction != null ? m.wind : null;
    const best = w && rws.length ? runwayWinds(rws, w.direction, w.speedKt, w.gustKt)[0] : null;
    const ta = /^[KPC]/.test(icao) ? '18,000 ft' : 'see the AIP';
    out.innerHTML = `<div class="e-card sa-briefcard">
      <header><div><b>${esc(icao)}</b>${apt.iata ? `<span>${esc(apt.iata)}</span>` : ''}</div><h2>${esc(apt.name || '')}</h2></header>
      <div class="sa-big small">
        <div><span class="e-label">Elevation</span><b>${apt.elev != null ? esc(fmtFt(apt.elev)) : '—'}</b></div>
        <div><span class="e-label">Transition altitude</span><b>${esc(ta)}</b></div>
        <div><span class="e-label">Runways</span><b>${rws.length}</b></div>
        <div><span class="e-label">Wind</span><b>${w ? `${String(w.direction).padStart(3, '0')}° / ${w.speedKt}${w.gustKt ? `G${w.gustKt}` : ''} kt` : metar ? 'Variable / calm' : '—'}</b></div>
      </div>
      ${best ? `<div class="sa-status good"><b>Best for the wind: runway ${esc(best.id)}</b><span>${best.headwindKt} kt head, ${Math.abs(best.crosswindKt)} kt cross</span></div>` : ''}
      ${metar ? `<code class="e-code">${esc(metar)}</code>` : '<p class="sa-empty">No current METAR for this airport.</p>'}
      <div class="e-grid two">
        <div class="sa-table"><span class="e-label">Runways</span><table><tbody>${rws.map(r => `<tr class="${best && r.id.split('/').includes(best.id) ? 'best' : ''}"><td><b>${esc(r.id)}</b></td><td>${r.lengthFt ? `${r.lengthFt.toLocaleString()} ft` : '—'}</td><td>${r.widthFt ? `${r.widthFt} ft wide` : ''}</td><td>${esc(r.surface || '')}</td></tr>`).join('') || '<tr><td>No runway data</td></tr>'}</tbody></table></div>
        <div class="sa-table"><span class="e-label">Frequencies</span><table><tbody>${freqs.map(f => `<tr><td>${esc(f.label)}</td><td><b>${esc(f.value)}</b></td></tr>`).join('') || '<tr><td>No frequencies listed</td></tr>'}</tbody></table></div>
      </div>
      <div class="sa-btns"><a class="e-btn" href="#/charts?icao=${encodeURIComponent(icao)}">Charts</a><a class="e-btn" href="#/weather?icao=${encodeURIComponent(icao)}">Full weather</a><a class="e-btn" href="#/airport?icao=${encodeURIComponent(icao)}">Airport details</a></div>
    </div>`;
  }
  root.querySelector('#icao').addEventListener('change', event => { icao = event.target.value.trim().toUpperCase(); load(); });
  root.addEventListener('click', event => { const c = event.target.closest('[data-icao]'); if (c) { icao = c.dataset.icao; root.querySelector('#icao').value = icao; load(); } });
  load();
}
