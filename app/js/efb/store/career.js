/* App Store · Career Mode. Join an airline, fly assignments from its hub that
 * suit your aircraft, and rank up with your logged hours. */

import { esc, airportDirectory } from '../common.js';
import { AIRLINES } from '../../lib/airlines.js';
import { getFlights } from '../../lib/store.js';
import { distanceNm } from '../../lib/geo.js';
import { simbriefUrl } from '../../lib/routefinder.js';

const KEY = 'stratos.store.career';
const HUBS = { ACA: 'CYYZ', AAL: 'KDFW', BAW: 'EGLL', DAL: 'KATL', UAL: 'KORD', AFR: 'LFPG', DLH: 'EDDF', KLM: 'EHAM', UAE: 'OMDB', QTR: 'OTHH', SWA: 'KDEN', ASA: 'KSEA', RYR: 'EIDW', EZY: 'EGKK', JBU: 'KJFK', WJA: 'CYYC', SIA: 'WSSS', QFA: 'YSSY', ANA: 'RJTT', JAL: 'RJTT', THY: 'LTFM', IBE: 'LEMD', SWR: 'LSZH', AUA: 'LOWW', VIR: 'EGLL', ETD: 'OMAA', CPA: 'VHHH', KAL: 'RKSI', TAP: 'LPPT', SAS: 'EKCH' };
export const TYPES = [
  { icao: 'A320', name: 'Airbus A320', min: 250, max: 2400, kt: 450 },
  { icao: 'B738', name: 'Boeing 737-800', min: 250, max: 2500, kt: 450 },
  { icao: 'A21N', name: 'Airbus A321neo', min: 400, max: 3300, kt: 450 },
  { icao: 'A339', name: 'Airbus A330-900', min: 1800, max: 6000, kt: 470 },
  { icao: 'B77W', name: 'Boeing 777-300ER', min: 2500, max: 7300, kt: 480 },
  { icao: 'A359', name: 'Airbus A350-900', min: 2500, max: 7800, kt: 480 },
];
export const RANKS = [[0, 'Second Officer'], [25, 'First Officer'], [100, 'Senior First Officer'], [250, 'Captain'], [500, 'Senior Captain'], [1000, 'Training Captain']];
export const rankFor = hours => RANKS.filter(([h]) => hours >= h).pop()[1];

export async function mount(root) {
  const read = () => { try { return JSON.parse(localStorage.getItem(KEY) || 'null'); } catch (_) { return null; } };
  const write = v => { try { localStorage.setItem(KEY, JSON.stringify(v)); } catch (_) { /* */ } };
  let career = read();
  const flights = await getFlights().catch(() => []);
  const hours = Math.round(flights.reduce((sum, f) => {
    const a = Number(f.takeoffTime || f.startTime), b = Number(f.landingTime || f.endTime);
    return sum + (Number.isFinite(a) && Number.isFinite(b) && b > a ? (b - a) / 36e5 : 0);
  }, 0) * 10) / 10;
  const airlines = AIRLINES.filter(a => HUBS[a.icao]);

  async function assign() {
    const dir = await airportDirectory();
    const hub = dir.find(a => String(a.id).toUpperCase() === career.hub);
    const type = TYPES.find(t => t.icao === career.type);
    if (!hub || !type) return null;
    // Airline airports (long runways) at a range the type suits.
    const pool = dir.filter(a => /^[A-Z]{4}$/.test(a.id) && a.id !== hub.id && Math.max(0, ...(a.len || [0])) >= 8000)
      .map(a => ({ a, d: distanceNm(hub, a) })).filter(x => x.d >= type.min && x.d <= type.max);
    if (!pool.length) return null;
    const pick = pool[Math.floor(Math.random() * pool.length)];
    const outbound = Math.random() < 0.5;
    const from = outbound ? hub : pick.a, to = outbound ? pick.a : hub;
    return { from: from.id, fromName: from.name, to: to.id, toName: to.name, nm: Math.round(pick.d), minutes: Math.round(pick.d / type.kt * 60 + 25), number: String(100 + Math.floor(Math.random() * 899)) };
  }

  async function render() {
    if (!career) {
      root.innerHTML = `<div class="sa sa-career"><div class="e-card sa-join"><h2>Start your airline career</h2><p>Choose an airline and the aircraft you are rated on. Assignments come from the airline's hub; your rank grows with your logged hours (${hours} h so far).</p>
        <label><span class="e-label">Airline</span><select class="e-input" id="al">${airlines.map(a => `<option value="${a.icao}">${esc(a.name)} · hub ${HUBS[a.icao]}</option>`).join('')}</select></label>
        <label><span class="e-label">Type rating</span><select class="e-input" id="ty">${TYPES.map(t => `<option value="${t.icao}">${esc(t.name)}</option>`).join('')}</select></label>
        <button type="button" class="e-btn primary" data-join>Join the airline</button></div></div>`;
      return;
    }
    const airline = AIRLINES.find(a => a.icao === career.airline);
    const type = TYPES.find(t => t.icao === career.type);
    const rank = rankFor(hours), next = RANKS.find(([h]) => h > hours);
    const job = career.job;
    root.innerHTML = `<div class="sa sa-career">
      <div class="e-card sa-badge" style="--a:${airline ? airline.accent : '#38bdf8'}">
        <div><span class="e-label">${esc(airline ? airline.name : career.airline)}</span><b>${esc(rank)}</b><i>${esc(type ? type.name : career.type)} · based at ${esc(career.hub)}</i></div>
        <div class="sa-hours"><b>${hours}<small> h</small></b><i>${next ? `${Math.round((next[0] - hours) * 10) / 10} h to ${next[1]}` : 'Top rank'}</i><div class="sa-progress"><i style="width:${next ? Math.min(100, hours / next[0] * 100) : 100}%"></i></div></div>
      </div>
      ${job ? `<div class="e-card sa-job"><span class="e-label">Your next assignment</span>
          <div class="sa-legs"><div><b>${esc(job.from)}</b><span>${esc(job.fromName || '')}</span></div><div class="sa-arrow">✈<i>${job.nm.toLocaleString()} NM · ${Math.floor(job.minutes / 60)}h ${String(job.minutes % 60).padStart(2, '0')}m</i></div><div><b>${esc(job.to)}</b><span>${esc(job.toName || '')}</span></div></div>
          <div class="sa-btns"><a class="e-btn primary" href="${esc(simbriefUrl({ airline: career.airline, number: job.number, type: career.type, origin: { icao: job.from }, destination: { icao: job.to } }))}" target="_blank" rel="noopener">Plan ${esc(career.airline)}${esc(job.number)} in SimBrief</a><button type="button" class="e-btn" data-new>Another assignment</button></div>
        </div>` : '<div class="e-card sa-job"><div class="e-loading"><i></i>Finding an assignment…</div></div>'}
      <div class="e-card sa-table"><span class="e-label">Ranks</span><table><tbody>${RANKS.map(([h, n]) => `<tr class="${n === rank ? 'best' : ''}"><td><b>${esc(n)}</b></td><td>${h} h</td><td>${hours >= h ? '✓' : ''}</td></tr>`).join('')}</tbody></table></div>
      <button type="button" class="e-btn ghost" data-quit>Change airline or type</button>
    </div>`;
    if (!job) { career.job = await assign(); write(career); if (career.job) render(); else root.querySelector('.sa-job').innerHTML = '<p class="sa-empty">No airports in range for this type from the hub — try another type.</p>'; }
  }
  root.addEventListener('click', async event => {
    if (event.target.closest('[data-join]')) {
      const al = root.querySelector('#al').value, ty = root.querySelector('#ty').value;
      career = { airline: al, hub: HUBS[al], type: ty, job: null }; write(career); render();
    } else if (event.target.closest('[data-new]')) { career.job = null; write(career); render(); }
    else if (event.target.closest('[data-quit]')) { career = null; try { localStorage.removeItem(KEY); } catch (_) { /* */ } render(); }
  });
  render();
}
