/* App Store · Crosswind. Every runway's head, tail and crosswind from the METAR. */

import { esc, airportByCode, airportRunways, weatherFor } from '../common.js';
import { parseMetar, windComponents } from '../../lib/routeweather.js';

const LIMIT_KEY = 'stratos.store.xwlimit';

/** Both ends of each runway with their components. */
export function runwayWinds(runways, windFrom, speed, gust) {
  const rows = [];
  for (const rw of runways) {
    for (const end of String(rw.id || '').split('/')) {
      const n = parseInt(end, 10);
      if (!Number.isFinite(n)) continue;
      const c = windComponents(n * 10, windFrom, speed, gust);
      if (c) rows.push({ id: end, lengthFt: rw.lengthFt, ...c });
    }
  }
  return rows.sort((a, b) => b.headwindKt - a.headwindKt || Math.abs(a.crosswindKt) - Math.abs(b.crosswindKt));
}

export async function mount(root, ctx) {
  const ofp = (ctx.plan() && ctx.plan().ofp) || {};
  let icao = String(ctx.params.get('icao') || (ofp.destination && ofp.destination.icao) || '').toUpperCase();
  let limit = Number(localStorage.getItem(LIMIT_KEY)) || 35;
  let wind = null; let runways = []; let metar = ''; let manual = false; let note = '';

  root.innerHTML = `<div class="sa sa-xw">
    <div class="e-card sa-inputs">
      <label><span class="e-label">Airport</span><input class="e-input" id="icao" value="${esc(icao)}" placeholder="ICAO" maxlength="4" style="text-transform:uppercase"></label>
      <label><span class="e-label">Wind from</span><input class="e-input" data-w="dir" type="number" min="0" max="360"><i>°</i></label>
      <label><span class="e-label">Speed</span><input class="e-input" data-w="kt" type="number" min="0"><i>kt</i></label>
      <label><span class="e-label">Gust</span><input class="e-input" data-w="gust" type="number" min="0"><i>kt</i></label>
      <label><span class="e-label">Crosswind limit</span><input class="e-input" id="limit" type="number" min="5" value="${limit}"><i>kt</i></label>
    </div>
    <div class="sa-out" id="out"></div>
  </div>`;
  const out = root.querySelector('#out');
  const field = k => root.querySelector(`[data-w="${k}"]`);

  async function load() {
    if (!/^[A-Z0-9]{3,4}$/.test(icao)) { out.innerHTML = '<div class="sa-status idle"><b>Enter an airport</b><span>Type an ICAO code to load its runways and METAR.</span></div>'; return; }
    out.innerHTML = '<div class="e-loading"><i></i>Loading the METAR and runways…</div>';
    const [airport, wx] = await Promise.all([airportByCode(icao).catch(() => null), weatherFor(icao).catch(() => null)]);
    runways = airportRunways(airport);
    metar = wx && wx.metar ? wx.metar : '';
    const parsed = metar ? parseMetar(metar) : null;
    wind = parsed && parsed.wind && parsed.wind.direction != null ? { dir: parsed.wind.direction, kt: parsed.wind.speedKt, gust: parsed.wind.gustKt } : null;
    note = !metar ? 'No current METAR — enter a wind above.' : !wind ? 'The METAR reports a variable or calm wind — enter one above to check.' : '';
    manual = false;
    if (wind) { field('dir').value = wind.dir; field('kt').value = wind.kt; field('gust').value = wind.gust || ''; }
    render();
  }

  function render() {
    const dir = Number(field('dir').value), kt = Number(field('kt').value), gust = Number(field('gust').value) || null;
    if (!runways.length) { out.innerHTML = `<div class="sa-status idle"><b>No runway data for ${esc(icao)}</b><span>Check the code, or try another airport.</span></div>`; return; }
    if (kt === 0 && field('kt').value !== '') { out.innerHTML = `${metar ? `<code class="e-code">${esc(metar)}</code>` : ''}<div class="sa-status good"><b>Calm wind</b><span>No wind component on any runway — use the runway in use.</span></div>`; return; }
    if (!Number.isFinite(dir) || !kt) { out.innerHTML = `${metar ? `<code class="e-code">${esc(metar)}</code>` : ''}<div class="sa-status idle"><b>No wind to work with</b><span>${esc(note || 'Enter a wind above.')}</span></div>`; return; }
    const rows = runwayWinds(runways, dir, kt, gust);
    const best = rows[0];
    out.innerHTML = `${metar ? `<code class="e-code">${esc(metar)}</code>` : ''}
      <div class="sa-status good"><b>Best for the wind: runway ${esc(best.id)}</b><span>${best.headwindKt} kt headwind, ${Math.abs(best.crosswindKt)} kt crosswind from the ${best.crosswindKt >= 0 ? 'right' : 'left'}${manual ? ' · your wind' : ' · from the METAR'}</span></div>
      <div class="e-card sa-table"><table>
        <thead><tr><th>Runway</th><th>Head / tail</th><th>Crosswind</th><th>Length</th><th></th></tr></thead>
        <tbody>${rows.map(r => {
          const over = Math.abs(r.crosswindKt) > limit, tail = r.headwindKt < 0;
          return `<tr class="${r === best ? 'best' : ''}"><td><b>${esc(r.id)}</b></td>
            <td class="${tail ? 'bad' : ''}">${tail ? `${-r.headwindKt} kt tail` : `${r.headwindKt} kt head`}</td>
            <td class="${over ? 'bad' : ''}">${Math.abs(r.crosswindKt)} kt ${r.crosswindKt >= 0 ? 'R' : 'L'}</td>
            <td>${r.lengthFt ? `${r.lengthFt.toLocaleString()} ft` : '—'}</td>
            <td>${over ? '<span class="e-badge bad">Over limit</span>' : tail ? '<span class="e-badge warn">Tailwind</span>' : ''}</td></tr>`;
        }).join('')}</tbody></table></div>
      <p class="sa-note">Runway headings from their numbers (magnetic) against the METAR wind (true): within a few degrees, fine for planning.</p>`;
  }

  root.querySelector('#icao').addEventListener('change', event => { icao = event.target.value.trim().toUpperCase(); load(); });
  root.querySelector('#limit').addEventListener('input', event => { limit = Number(event.target.value) || 35; try { localStorage.setItem(LIMIT_KEY, String(limit)); } catch (_) { /* */ } render(); });
  root.querySelectorAll('[data-w]').forEach(f => f.addEventListener('input', () => { manual = true; render(); }));
  load();
}
