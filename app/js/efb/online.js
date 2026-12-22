/* EFB · Online. Who is controlling at your airports on VATSIM, from its public
 * data feed, and the standard radio calls filled in from your flight plan. */

import { esc, fmtUtc } from './common.js';
import { VATSIM_FEED_URL, airportCoverage, parseControllers } from '../lib/vatsim.js';
import { airlineByIcao } from '../lib/airlines.js';
import { airportPicker, planAirports, tabs } from './ui.js';

const DIGITS = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'niner'];
const SIDE = { L: 'left', R: 'right', C: 'center' };
export const spokenDigits = text => String(text).split('').map(ch => (/\d/.test(ch) ? DIGITS[ch] : ch)).join(' ').replace(/ \. /g, ' decimal ');
export function spokenRunway(runway) {
  const match = /^(\d{1,2})([LRC]?)$/.exec(String(runway || '').trim().toUpperCase());
  return match ? `${spokenDigits(match[1].padStart(2, '0'))}${match[2] ? ` ${SIDE[match[2]]}` : ''}` : (runway || 'two seven');
}
export const spokenLevel = ft => `flight level ${spokenDigits(Math.round(Number(ft) / 100))}`;

function controllers(host, ctx) {
  const ofp = ctx.plan()?.ofp;
  let extra = '';
  let online = null;
  let note = '';
  host.innerHTML = '<div data-find></div><div data-out><div class="e-loading"><i></i>Reading the VATSIM feed…</div></div>';
  const out = host.querySelector('[data-out]');

  function station(role, icao) {
    const list = airportCoverage(online, icao).confirmed
      .sort((a, b) => (a.facility.suffix === 'ATIS') - (b.facility.suffix === 'ATIS') || a.facility.rank - b.facility.rank);
    return `<section class="e-card"><h3>${esc(icao)}<em>${esc(role)}</em><span class="e-spacer"></span><span class="e-badge ${list.length ? 'good' : ''}">${list.length ? `${list.length} online` : 'Nobody online'}</span></h3>
      ${list.length ? list.map(item => `<div class="on-row"><div><b>${esc(item.facility.label)}</b><span>${esc(item.callsign)}${item.name ? ` ${esc(item.name)}` : ''}</span></div><code>${esc(item.frequency)}</code>${item.atis ? `<p>${esc(item.atis.replace(/\s+/g, ' '))}</p>` : ''}</div>`).join('') : '<p class="e-muted">Announce yourself on UNICOM, 122.800.</p>'}</section>`;
  }

  function draw() {
    if (!online) { if (note) out.innerHTML = `<div class="e-notice bad"><div>${esc(note)}</div></div>`; return; }
    const names = { Dep: 'departure', Arr: 'arrival', Altn: 'alternate' };
    const list = planAirports(ofp).map(([role, code]) => [names[role], code]);
    if (extra && !list.some(([, code]) => code === extra)) list.unshift(['chosen', extra]);
    out.innerHTML = `${list.length ? `<div class="pg three">${list.map(([role, code]) => station(role, code)).join('')}</div>` : '<div class="e-empty"><b>Choose an airport</b><p>Or import a flight plan to see its airports here.</p></div>'}<p class="e-hint gap">${esc(note)}</p>`;
  }

  async function refresh() {
    try {
      const response = await fetch(VATSIM_FEED_URL, { cache: 'no-store', signal: AbortSignal.timeout(12000) });
      const feed = await response.json();
      online = parseControllers(feed);
      note = `${online.length} controllers and ${feed.pilots?.length || 0} pilots on VATSIM, updated ${fmtUtc(Date.now())}`;
    } catch (_) { note = 'The VATSIM feed did not answer. It is tried again every 15 seconds.'; }
    if (host.isConnected) draw();
  }

  airportPicker(host.querySelector('[data-find]'), { ofp, onPick: code => { extra = code; draw(); } });
  refresh();
  const timer = setInterval(refresh, 15000);
  return () => clearInterval(timer);
}

function phraseology(host, ctx) {
  const ofp = ctx.plan()?.ofp || {};
  const flight = ofp.flight || {};
  const airline = airlineByIcao(flight.airline || '');
  const callsign = `${airline ? airline.name.replace(/ (Air ?Lines|Airways|Airlines)$/i, '') : 'Stratos'} ${spokenDigits(flight.flightNumber || '123')}`;
  const dep = ofp.origin?.icao || 'KSEA', arr = ofp.destination?.icao || 'KPDX';
  const depRw = spokenRunway(ofp.origin?.rwy), arrRw = spokenRunway(ofp.destination?.rwy);
  const sid = ofp.origin?.sid || 'the SID', star = ofp.destination?.star || 'the STAR';
  const level = spokenLevel(flight.cruiseFt || 35000), squawk = spokenDigits('4721');
  const P = text => ['You', text], A = text => ['ATC', text];
  const CALLS = [
    ['Clearance', [P(`${dep} Clearance, ${callsign}, IFR to ${arr}, with Information Alpha, request clearance.`), A(`${callsign}, cleared to ${arr} via the ${sid} departure, then as filed. Climb via the SID, expect ${level} ten minutes after departure. Squawk ${squawk}.`), P(`Cleared to ${arr} via the ${sid}, then as filed, climb via the SID, squawk ${squawk}, ${callsign}.`)]],
    ['Pushback', [P(`${dep} Ground, ${callsign}, at the gate, request pushback and start.`), A(`${callsign}, push and start approved, face east.`), P(`Push and start approved, ${callsign}.`)]],
    ['Taxi', [P(`${dep} Ground, ${callsign}, ready to taxi.`), A(`${callsign}, runway ${depRw}, taxi via Alpha, hold short of runway ${depRw}.`), P(`Runway ${depRw} via Alpha, hold short of runway ${depRw}, ${callsign}.`)]],
    ['Takeoff', [P(`${dep} Tower, ${callsign}, holding short runway ${depRw}, ready for departure.`), A(`${callsign}, wind two seven zero at eight, runway ${depRw}, cleared for takeoff.`), P(`Cleared for takeoff runway ${depRw}, ${callsign}.`)]],
    ['Departure', [P(`Departure, ${callsign}, passing two thousand five hundred, climbing via the ${sid}.`), A(`${callsign}, radar contact, climb and maintain ${level}.`), P(`Climb and maintain ${level}, ${callsign}.`)]],
    ['Cruise', [A(`${callsign}, contact Center on one two eight decimal four.`), P(`One two eight decimal four, ${callsign}.`), P(`Center, ${callsign}, ${level}.`)]],
    ['Descent', [A(`${callsign}, descend via the ${star} arrival.`), P(`Descend via the ${star}, ${callsign}.`)]],
    ['Approach', [P(`Approach, ${callsign}, descending via the ${star}, with Information Bravo.`), A(`${callsign}, cleared ILS runway ${arrRw} approach.`), P(`Cleared ILS runway ${arrRw}, ${callsign}.`), P(`Approach, ${callsign}, established on the ILS runway ${arrRw}.`)]],
    ['Landing', [P(`${arr} Tower, ${callsign}, ILS runway ${arrRw}.`), A(`${callsign}, wind two four zero at six, runway ${arrRw}, cleared to land.`), P(`Cleared to land runway ${arrRw}, ${callsign}.`)]],
    ['Taxi in', [A(`${callsign}, turn left at the next taxiway, contact Ground one two one decimal niner.`), P(`Ground, ${callsign}, clear of runway ${arrRw}, request taxi to the gate.`), A(`${callsign}, taxi to the gate via Bravo.`), P(`Gate via Bravo, ${callsign}.`)]],
  ];
  let step = 0;
  function draw() {
    const [name, lines] = CALLS[step];
    host.innerHTML = `<div class="pg side on-calls"><section class="e-card"><nav class="flush nl on-steps" aria-label="Phase of flight">${CALLS.map(([title], index) => `<button type="button" data-step="${index}" ${index === step ? 'aria-current="step"' : ''}>${title}</button>`).join('')}</nav></section>
      <section class="e-card"><h3>${esc(name)}<em>${esc(dep)} to ${esc(arr)}</em></h3>
        <dl class="on-lines">${lines.map(([who, text]) => `<dt class="${who === 'You' ? 'me' : ''}">${who}</dt><dd>${esc(text)}</dd>`).join('')}</dl>
        <div class="e-row gap"><button type="button" class="e-btn" data-step="${step - 1}" ${step ? '' : 'disabled'}>Previous</button><button type="button" class="e-btn primary" data-step="${step + 1}" ${step < CALLS.length - 1 ? '' : 'disabled'}>Next</button></div>
        <p class="e-hint gap">American phraseology for practice. Frequencies, squawk and taxiways are examples: read back what the controller says.</p></section></div>`;
  }
  host.addEventListener('click', event => { const key = event.target.closest('[data-step]'); if (key) { step = Number(key.dataset.step); draw(); } });
  draw();
}

const TABS = [['controllers', 'Controllers online', controllers], ['phraseology', 'Radio calls', phraseology]];

export async function mount(root, ctx) {
  let stop = null;
  function open(id) {
    const [tab, , start] = TABS.find(([name]) => name === id) || TABS[0];
    stop?.();
    root.innerHTML = `${tabs(TABS, tab, 'Online')}<div></div>`;
    root.querySelectorAll('[data-tab]').forEach(key => key.addEventListener('click', () => open(key.dataset.tab)));
    stop = start(root.lastElementChild, ctx) || null;
  }
  open(ctx.params.get('tab'));
  return { destroy() { stop?.(); } };
}
