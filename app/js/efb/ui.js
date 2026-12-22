/* Parts the EFB screens share: tabs, the airport picker, the METAR reading and
 * the wind rose. */

import { esc, fmtFt, fmtVisibility, searchAirports } from './common.js';
import { glyph } from './icons.js';

export const CATEGORY_TONE = { VFR: 'good', MVFR: 'accent', IFR: 'warn', LIFR: 'bad' };
export const degrees = value => (value == null ? 'VRB' : `${String(Math.round(Number(value)) % 360 || 360).padStart(3, '0')}°`);

/** A row of tabs. Each app listens for `data-tab` itself. */
export const tabs = (items, current, label) => `<div class="tabs" role="tablist" aria-label="${esc(label)}">${items
  .map(([id, name]) => `<button type="button" role="tab" data-tab="${id}" aria-selected="${id === current}">${esc(name)}</button>`).join('')}</div>`;

/** One boxed readout; `tone` is '', is-ok, is-warn or is-bad. */
export const readout = (label, value, tone = '', note = '') => `<div class="${tone}"><span>${esc(label)}</span><b>${value}</b>${note ? `<small>${esc(note)}</small>` : ''}</div>`;

export const planAirports = ofp => [['Dep', ofp?.origin?.icao], ['Arr', ofp?.destination?.icao], ['Altn', ofp?.alternate?.icao]].filter(([, code]) => code);

/**
 * The airport picker every app uses: the plan's airports as keys, and a search
 * by code or name. `onPick` gets the ICAO code.
 */
export function airportPicker(host, { value = '', ofp = null, onPick, extra = '' }) {
  const list = planAirports(ofp);
  host.className = 'find';
  host.innerHTML = `${list.length ? `<div class="e-seg" role="group" aria-label="Airports in your flight plan">${list
    .map(([role, code]) => `<button type="button" class="ap-key" data-quick="${esc(code)}">${esc(role)}<b>${esc(code)}</b></button>`).join('')}</div>` : ''}
    <div class="e-search">${glyph('search')}<input class="e-input" placeholder="ICAO or name" autocomplete="off" spellcheck="false" aria-label="Find an airport"><div class="e-results" hidden></div></div>
    <span class="e-spacer"></span>${extra}`;
  const input = host.querySelector('input');
  const results = host.querySelector('.e-results');
  let timer = 0;

  function show(code) {
    input.value = code;
    host.querySelectorAll('[data-quick]').forEach(key => key.setAttribute('aria-pressed', String(key.dataset.quick === code)));
  }
  function pick(code) {
    results.hidden = true;
    const wanted = String(code || '').trim().toUpperCase();
    show(wanted);
    onPick(wanted);
  }

  host.addEventListener('click', event => {
    const key = event.target.closest('[data-quick], [data-pick]');
    if (key) pick(key.dataset.quick || key.dataset.pick);
  });
  input.addEventListener('focus', () => input.select());
  input.addEventListener('input', () => {
    clearTimeout(timer);
    const term = input.value.trim();
    if (!term) { results.hidden = true; return; }
    timer = setTimeout(async () => {
      const rows = await searchAirports(term, 8);
      if (input.value.trim() !== term) return;
      results.hidden = false;
      results.innerHTML = rows.length
        ? rows.map(row => `<button type="button" data-pick="${esc(row.id)}"><b>${esc(row.id)}</b><span>${esc(row.name || '')}</span></button>`).join('')
        : '<div class="e-empty-small">No airport matches.</div>';
    }, 180);
  });
  input.addEventListener('keydown', event => {
    if (event.key === 'Enter') { clearTimeout(timer); pick(input.value); }
    if (event.key === 'Escape') results.hidden = true;
  });
  input.addEventListener('blur', () => setTimeout(() => { results.hidden = true; }, 160));
  show(value);
  return { show };
}

export const windText = wind => (wind ? `${degrees(wind.direction)} / ${wind.speedKt} kt${wind.gustKt ? ` G${wind.gustKt}` : ''}` : '—');
export const qnhText = decoded => (decoded.altimeter != null ? `${decoded.altimeter} ${decoded.altimeterUnit === 'inHg' ? 'inHg' : 'hPa'}` : '—');
export const tempText = decoded => (decoded.temperatureC != null ? `${decoded.temperatureC}° / ${decoded.dewpointC ?? '—'}°C` : '—');

/** A decoded METAR as label and value pairs. */
export function metarRows(decoded) {
  const cloud = (decoded.clouds || []).map(layer => `${layer.cover} ${fmtFt(layer.baseFt)}${layer.cb ? ' CB' : ''}`).join(', ');
  return `<dl class="e-kv">
    <dt>Wind</dt><dd>${esc(windText(decoded.wind))}</dd>
    <dt>Visibility</dt><dd>${esc(fmtVisibility(decoded))}</dd>
    <dt>Ceiling</dt><dd>${decoded.ceilingFt != null ? fmtFt(decoded.ceilingFt) : 'None'}</dd>
    <dt>Cloud</dt><dd>${esc(cloud || 'None reported')}</dd>
    <dt>Temperature / dew point</dt><dd>${esc(tempText(decoded))}</dd>
    <dt>QNH</dt><dd>${esc(qnhText(decoded))}</dd>
  </dl>`;
}

/**
 * The wind over a runway, drawn as the crew sees it: north up, the runway at its
 * heading, and the wind blowing in from where it comes. `heading` may be null.
 */
export function windRose(heading, wind) {
  const polar = (deg, r) => [100 + r * Math.sin(deg * Math.PI / 180), 100 - r * Math.cos(deg * Math.PI / 180)].map(n => n.toFixed(1)).join(' ');
  let dial = '';
  for (let deg = 0; deg < 360; deg += 10) dial += `<path d="M${polar(deg, 90)}L${polar(deg, deg % 30 ? 86 : 82)}"/>`;
  let numbers = '';
  for (let deg = 0; deg < 360; deg += 30) {
    const [x, y] = polar(deg, 72).split(' ');
    numbers += `<text x="${x}" y="${Number(y) + 3.6}">${deg === 0 ? 'N' : deg === 90 ? 'E' : deg === 180 ? 'S' : deg === 270 ? 'W' : deg / 10}</text>`;
  }
  const end = deg => String(Math.round(((deg % 360) + 360) % 360 / 10) || 36).padStart(2, '0');
  const known = heading != null && heading !== '' && Number.isFinite(Number(heading));
  const runway = known ? `<g transform="rotate(${Number(heading)} 100 100)"><path d="M91 44h18v112H91z" fill="#4c5862" stroke="none"/><path d="M100 66v68" stroke="#fff" stroke-width="1.6" stroke-dasharray="7 5"/>
      <text x="100" y="153" fill="#fff" stroke="none">${end(Number(heading))}</text><text x="100" y="47" transform="rotate(180 100 50)" fill="#fff" stroke="none">${end(Number(heading) + 180)}</text></g>` : '';
  const from = wind && wind.direction != null && wind.speedKt > 0 ? Number(wind.direction) : null;
  const arrow = from == null ? '' : `<g transform="rotate(${from} 100 100)" stroke="var(--gn)" fill="var(--gn)"><path d="M100 12v34" stroke-width="3.4"/><path d="M100 56l-7-13h14z" stroke="none"/></g>`;
  const label = `${known ? `Runway heading ${Number(heading)} degrees. ` : ''}${wind ? `Wind ${windText(wind)}` : 'No wind reported'}`;
  return `<svg class="rose" viewBox="0 0 200 200" role="img" aria-label="${esc(label)}"><g stroke="var(--mut)" stroke-width="1.3" fill="none">${dial}</g><g fill="var(--mut)" font-size="10" text-anchor="middle">${numbers}</g><g text-anchor="middle" font-size="9.5" font-weight="700">${runway}</g>${arrow}</svg>`;
}

/** Head, tail and crosswind for a runway, as readouts. `limitKt` turns the crosswind amber or red. */
export function windReadouts(parts, limitKt = null) {
  if (!parts) return '';
  const cross = parts.gustCrosswindKt != null ? Math.max(parts.crosswindKt, parts.gustCrosswindKt) : parts.crosswindKt;
  const tone = limitKt == null ? '' : cross > limitKt ? 'is-bad' : cross > limitKt * 0.8 ? 'is-warn' : 'is-ok';
  const gust = (value, base) => (value != null && Math.abs(value) > Math.abs(base) ? `gusting ${Math.abs(Math.round(value))}` : '');
  return `<div class="ro">
    ${readout(parts.headwindKt >= 0 ? 'Headwind' : 'Tailwind', `${Math.abs(Math.round(parts.headwindKt))} kt`, parts.headwindKt < -10 ? 'is-bad' : parts.headwindKt < 0 ? 'is-warn' : '', gust(parts.gustHeadwindKt, parts.headwindKt))}
    ${readout(`Crosswind${parts.crosswindSide && parts.crosswindSide !== 'none' ? ` from the ${parts.crosswindSide}` : ''}`, `${Math.round(parts.crosswindKt)} kt`, tone, gust(parts.gustCrosswindKt, parts.crosswindKt))}
  </div>`;
}
