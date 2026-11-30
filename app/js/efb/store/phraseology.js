/* App Store · ATC Phraseology. Standard calls, filled in from the flight plan,
 * with numbers written the way they are spoken. */

import { esc } from '../common.js';
import { airlineByIcao } from '../../lib/airlines.js';

const DIGITS = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'niner'];
const SIDE = { L: 'left', R: 'right', C: 'center' };
export const spokenDigits = text => String(text).split('').map(ch => (/\d/.test(ch) ? DIGITS[ch] : ch)).join(' ').replace(/ \. /g, ' decimal ');
export function spokenRunway(rw) {
  const m = /^(\d{1,2})([LRC]?)$/.exec(String(rw || '').trim().toUpperCase());
  return m ? `${spokenDigits(m[1].padStart(2, '0'))}${m[2] ? ` ${SIDE[m[2]]}` : ''}` : (rw || 'two seven');
}
export const spokenLevel = ft => `flight level ${spokenDigits(Math.round(Number(ft) / 100))}`;

export async function mount(root, ctx) {
  const ofp = (ctx.plan() && ctx.plan().ofp) || {};
  const f = ofp.flight || {};
  const airline = airlineByIcao(f.airline || '');
  const number = f.flightNumber || '123';
  const callsign = airline ? `${airline.name.replace(/ (Air ?Lines|Airways|Airlines)$/i, '')} ${spokenDigits(number)}` : `Stratos ${spokenDigits(number)}`;
  const dep = (ofp.origin && ofp.origin.icao) || 'KSEA', arr = (ofp.destination && ofp.destination.icao) || 'KPDX';
  const depRw = spokenRunway(ofp.origin && ofp.origin.rwy), arrRw = spokenRunway(ofp.destination && ofp.destination.rwy);
  const sid = (ofp.origin && ofp.origin.sid) || 'the SID', star = (ofp.destination && ofp.destination.star) || 'the STAR';
  const fl = spokenLevel(f.cruiseFt || 35000), sq = spokenDigits('4721'), atis = 'Information Alpha';
  const P = text => ({ who: 'pilot', text }), A = text => ({ who: 'atc', text });

  const STEPS = [
    ['Clearance', [P(`${dep} Clearance, ${callsign}, IFR to ${arr}, with ${atis}, request clearance.`), A(`${callsign}, cleared to ${arr} via the ${sid} departure, then as filed. Climb via the SID, expect ${fl} ten minutes after departure. Squawk ${sq}.`), P(`Cleared to ${arr} via the ${sid}, then as filed, climb via the SID, squawk ${sq}, ${callsign}.`)]],
    ['Pushback', [P(`${dep} Ground, ${callsign}, at the gate, request pushback and start.`), A(`${callsign}, push and start approved, face east.`), P(`Push and start approved, ${callsign}.`)]],
    ['Taxi', [P(`${dep} Ground, ${callsign}, ready to taxi.`), A(`${callsign}, runway ${depRw}, taxi via Alpha, hold short of runway ${depRw}.`), P(`Runway ${depRw} via Alpha, hold short of runway ${depRw}, ${callsign}.`)]],
    ['Takeoff', [P(`${dep} Tower, ${callsign}, holding short runway ${depRw}, ready for departure.`), A(`${callsign}, wind two seven zero at eight, runway ${depRw}, cleared for takeoff.`), P(`Cleared for takeoff runway ${depRw}, ${callsign}.`)]],
    ['Departure', [P(`Departure, ${callsign}, passing two thousand five hundred, climbing via the ${sid}.`), A(`${callsign}, radar contact, climb and maintain ${fl}.`), P(`Climb and maintain ${fl}, ${callsign}.`)]],
    ['Cruise', [A(`${callsign}, contact Center on one two eight decimal four.`), P(`One two eight decimal four, ${callsign}.`), P(`Center, ${callsign}, ${fl}.`)]],
    ['Descent', [A(`${callsign}, descend via the ${star} arrival.`), P(`Descend via the ${star}, ${callsign}.`)]],
    ['Approach', [P(`Approach, ${callsign}, descending via the ${star}, with Information Bravo.`), A(`${callsign}, cleared ILS runway ${arrRw} approach.`), P(`Cleared ILS runway ${arrRw}, ${callsign}.`), P(`Approach, ${callsign}, established on the ILS runway ${arrRw}.`)]],
    ['Landing', [P(`${arr} Tower, ${callsign}, ILS runway ${arrRw}.`), A(`${callsign}, wind two four zero at six, runway ${arrRw}, cleared to land.`), P(`Cleared to land runway ${arrRw}, ${callsign}.`)]],
    ['Taxi in', [A(`${callsign}, turn left at the next taxiway, contact Ground one two one decimal niner.`), P(`Ground, ${callsign}, clear of runway ${arrRw}, request taxi to the gate.`), A(`${callsign}, taxi to the gate via Bravo.`), P(`Gate via Bravo, ${callsign}.`)]],
  ];
  let step = 0;
  function render() {
    const [name, lines] = STEPS[step];
    root.innerHTML = `<div class="sa sa-phr">
      <nav class="sa-steps">${STEPS.map(([n], i) => `<button type="button" data-step="${i}" class="${i === step ? 'on' : ''}">${i + 1}. ${n}</button>`).join('')}</nav>
      <div class="e-card sa-chat"><header><b>${esc(name)}</b><span>${esc(callsign)} · ${esc(dep)} → ${esc(arr)}</span></header>
        ${lines.map(l => `<div class="sa-msg ${l.who}"><i>${l.who === 'pilot' ? 'YOU' : 'ATC'}</i><p>${esc(l.text)}</p></div>`).join('')}
        <div class="sa-btns"><button type="button" class="e-btn" data-move="-1" ${step ? '' : 'disabled'}>Previous</button><button type="button" class="e-btn primary" data-move="1" ${step < STEPS.length - 1 ? '' : 'disabled'}>Next phase</button></div>
      </div>
      <p class="sa-note">US-style phraseology for practice. Frequencies, the squawk and taxiways are examples — always read back what ATC actually says.</p>
    </div>`;
  }
  root.addEventListener('click', event => {
    const s = event.target.closest('[data-step]');
    if (s) { step = Number(s.dataset.step); render(); return; }
    const m = event.target.closest('[data-move]');
    if (m) { step = Math.max(0, Math.min(STEPS.length - 1, step + Number(m.dataset.move))); render(); }
  });
  render();
}
