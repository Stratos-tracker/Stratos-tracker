/* App Store · Aircraft Reference. Limits and speeds on one card per type.
 * Typical published figures for simulator planning; the aircraft's own
 * documentation wins where it differs. */

import { esc } from '../common.js';

export const TYPES = [
  {
    id: 'A320', name: 'Airbus A320ceo', engines: 'CFM56-5B / V2500',
    weights: { MTOW: 78000, MLW: 66000, MZFW: 62500, Fuel: 18730 },
    limits: { VMO: '350 kt', MMO: 'M0.82', 'Max altitude': '39,800 ft', 'Max crosswind (demo.)': '38 kt' },
    flaps: [['CONF 1', 230], ['CONF 1+F', 215], ['CONF 2', 200], ['CONF 3', 185], ['FULL', 177]],
    gear: { 'VLO extend': '250 kt', 'VLO retract': '220 kt', VLE: '280 kt / M0.67' },
  },
  {
    id: 'B738', name: 'Boeing 737-800', engines: 'CFM56-7B',
    weights: { MTOW: 79016, MLW: 66361, MZFW: 62732, Fuel: 20894 },
    limits: { VMO: '340 kt', MMO: 'M0.82', 'Max altitude': '41,000 ft', 'Max crosswind (demo.)': '33 kt' },
    flaps: [['1', 250], ['2', 250], ['5', 250], ['10', 210], ['15', 200], ['25', 190], ['30', 175], ['40', 162]],
    gear: { 'VLO extend': '270 kt / M0.82', 'VLO retract': '235 kt', VLE: '320 kt / M0.82' },
  },
  {
    id: 'B77W', name: 'Boeing 777-300ER', engines: 'GE90-115B',
    weights: { MTOW: 351534, MLW: 251290, MZFW: 237682, Fuel: 145538 },
    limits: { VMO: '330 kt', MMO: 'M0.89', 'Max altitude': '43,100 ft', 'Max crosswind (demo.)': '38 kt' },
    flaps: [['1', 255], ['5', 235], ['15', 215], ['20', 195], ['25', 185], ['30', 170]],
    gear: { 'VLO extend': '270 kt / M0.82', 'VLO retract': '270 kt / M0.82', VLE: '320 kt / M0.82' },
  },
  {
    id: 'A333', name: 'Airbus A330-300', engines: 'Trent 700 / PW4000 / CF6',
    weights: { MTOW: 242000, MLW: 187000, MZFW: 175000, Fuel: 109185 },
    limits: { VMO: '330 kt', MMO: 'M0.86', 'Max altitude': '41,100 ft', 'Max crosswind (demo.)': '34 kt' },
    flaps: [['CONF 1', 240], ['CONF 1+F', 215], ['CONF 2', 196], ['CONF 3', 186], ['FULL', 180]],
    gear: { 'VLO extend': '250 kt', 'VLO retract': '200 kt', VLE: '250 kt / M0.55' },
  },
  {
    id: 'A346', name: 'Airbus A340-600', engines: 'Trent 556',
    weights: { MTOW: 380000, MLW: 265000, MZFW: 251000, Fuel: 155040 },
    limits: { VMO: '330 kt', MMO: 'M0.86', 'Max altitude': '41,450 ft', 'Max crosswind (demo.)': '30 kt' },
    flaps: [['CONF 1', 263], ['CONF 1+F', 225], ['CONF 2', 220], ['CONF 3', 196], ['FULL', 186]],
    gear: { 'VLO extend': '250 kt', 'VLO retract': '220 kt', VLE: '250 kt / M0.55' },
  },
  {
    id: 'A359', name: 'Airbus A350-900', engines: 'Trent XWB-84',
    weights: { MTOW: 283000, MLW: 205000, MZFW: 192000, Fuel: 110523 },
    limits: { VMO: '340 kt', MMO: 'M0.89', 'Max altitude': '43,100 ft', 'Max crosswind (demo.)': '40 kt' },
    flaps: [['CONF 1', 255], ['CONF 1+F', 220], ['CONF 2', 212], ['CONF 3', 195], ['FULL', 186]],
    gear: { 'VLO extend': '250 kt', 'VLO retract': '220 kt', VLE: '280 kt / M0.67' },
  },
];

export async function mount(root, ctx) {
  const ofpType = String(((ctx.plan() || {}).ofp || {}).aircraft && ctx.plan().ofp.aircraft.icao || '').toUpperCase();
  let id = (TYPES.find(t => t.id === ofpType) || TYPES[0]).id;
  const kg = n => `${Math.round(n).toLocaleString()} kg`;
  function render() {
    const t = TYPES.find(x => x.id === id);
    root.innerHTML = `<div class="sa sa-ref">
      <nav class="sa-steps">${TYPES.map(x => `<button type="button" data-t="${x.id}" class="${x.id === id ? 'on' : ''}">${esc(x.name.replace(/^(Airbus|Boeing) /, ''))}</button>`).join('')}</nav>
      <div class="e-card sa-refhead"><b>${esc(t.name)}</b><span>${esc(t.id)} · ${esc(t.engines)}</span></div>
      <div class="e-grid two">
        <div class="e-card sa-table"><span class="e-label">Weights</span><table><tbody>${Object.entries(t.weights).map(([k, v]) => `<tr><td>${k === 'Fuel' ? 'Fuel capacity' : k}</td><td><b>${kg(v)}</b></td><td>${Math.round(v * 2.20462).toLocaleString()} lb</td></tr>`).join('')}</tbody></table></div>
        <div class="e-card sa-table"><span class="e-label">Limits</span><table><tbody>${Object.entries(t.limits).map(([k, v]) => `<tr><td>${esc(k)}</td><td><b>${esc(v)}</b></td></tr>`).join('')}</tbody></table></div>
        <div class="e-card sa-table"><span class="e-label">Flap limit speeds (VFE)</span><table><tbody>${t.flaps.map(([k, v]) => `<tr><td>${esc(k)}</td><td><b>${v} kt</b></td></tr>`).join('')}</tbody></table></div>
        <div class="e-card sa-table"><span class="e-label">Landing gear</span><table><tbody>${Object.entries(t.gear).map(([k, v]) => `<tr><td>${esc(k)}</td><td><b>${esc(v)}</b></td></tr>`).join('')}</tbody></table></div>
      </div>
      <p class="sa-note">Typical published figures for simulator planning. Variants differ — your aircraft's own documentation wins.</p>
    </div>`;
  }
  root.addEventListener('click', event => { const b = event.target.closest('[data-t]'); if (b) { id = b.dataset.t; render(); } });
  render();
}
