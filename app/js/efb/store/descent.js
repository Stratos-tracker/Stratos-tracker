/* App Store · Descent Planner.
 * Top of descent by the 3-to-1 rule, and a live check against the ideal path. */

import { esc, loadRoute, onLive } from '../common.js';
import { distanceNm } from '../../lib/geo.js';

/** Miles needed to lose (cruise − target) at 3 NM per 1000 ft, plus slowing-down miles. */
export function todDistance(cruiseFt, targetFt, decelNm = 10) {
  return Math.max(0, (cruiseFt - targetFt) / 1000 * 3) + decelNm;
}
/** Vertical speed for a 3° path at this groundspeed (fpm). */
export const pathVs = gsKt => Math.round(gsKt * 5.3 / 10) * 10;
/** Ideal altitude at this distance from the target point. */
export function profileAlt(distNm, cruiseFt, targetFt, decelNm = 10) {
  return Math.min(cruiseFt, targetFt + Math.max(0, distNm - decelNm) * 1000 / 3);
}

export async function mount(root, ctx) {
  const ofp = (ctx.plan() && ctx.plan().ofp) || {};
  const s = {
    cruise: Number(ofp.flight && ofp.flight.cruiseFt) || 35000,
    target: 3000,
    gs: 280,
    decel: true,
  };
  let live = null;

  root.innerHTML = `<div class="sa sa-descent">
    <div class="e-card sa-inputs">
      <label><span class="e-label">Cruise altitude</span><input class="e-input" data-k="cruise" type="number" step="500" value="${s.cruise}"><i>ft</i></label>
      <label><span class="e-label">Target altitude</span><input class="e-input" data-k="target" type="number" step="500" value="${s.target}"><i>ft</i></label>
      <label><span class="e-label">Groundspeed</span><input class="e-input" data-k="gs" type="number" step="10" value="${s.gs}"><i>kt</i></label>
      <label class="sa-check"><input type="checkbox" data-k="decel" checked><span>Add 10 NM to slow down</span></label>
    </div>
    <div class="sa-out" id="out"></div>
  </div>`;
  const out = root.querySelector('#out');

  function render() {
    const decelNm = s.decel ? 10 : 0;
    const tod = todDistance(s.cruise, s.target, decelNm);
    const vs = pathVs(s.gs);
    const minutes = (tod - decelNm) / Math.max(60, s.gs) * 60;
    // Live: the distance to the destination and where the aircraft sits against the path.
    let liveHtml = '<div class="sa-status idle"><b>Not flying</b><span>Connect the simulator to see whether you are on profile.</span></div>';
    let dot = null;
    const route = loadRoute();
    const dest = route.length > 1 ? route[route.length - 1] : null;
    if (live && dest) {
      const dist = distanceNm({ lat: live.lat, lon: live.lon }, dest);
      const ideal = profileAlt(dist, s.cruise, s.target, decelNm);
      const dev = Math.round((live.alt - ideal) / 10) * 10;
      const toGo = Math.max(1, dist - decelNm);
      const fix = Math.round(Math.max(0, live.alt - s.target) / (toGo / Math.max(60, live.gs || s.gs) * 60) / 50) * 50;
      const tone = Math.abs(dev) <= 300 ? 'good' : dev > 0 ? 'bad' : 'warn';
      const head = Math.abs(dev) <= 300 ? 'On profile' : dev > 0 ? `${Math.abs(dev).toLocaleString()} ft high` : `${Math.abs(dev).toLocaleString()} ft low`;
      liveHtml = `<div class="sa-status ${tone}"><b>${head}</b><span>${dist.toFixed(0)} NM to ${esc(dest.id)} · ideal ${Math.round(ideal / 100) * 100} ft · you ${Math.round(live.alt / 100) * 100} ft${dist > tod ? ` · descend in ${(dist - tod).toFixed(0)} NM` : ` · ${fix.toLocaleString()} fpm reaches ${s.target.toLocaleString()} ft on time`}</span></div>`;
      dot = { d: dist, alt: live.alt };
    }
    // Profile drawing: distance (right = far) against altitude.
    const W = 640, H = 220, pad = 34, maxD = Math.max(tod + 20, dot ? dot.d + 10 : 0), maxA = Math.max(s.cruise, dot ? dot.alt : 0) * 1.08;
    const x = d => W - pad - (d / maxD) * (W - pad * 2), y = a => H - pad - (a / maxA) * (H - pad * 2);
    const path = [[maxD, s.cruise], [tod, s.cruise], [decelNm, s.target], [0, s.target]].map(([d, a], i) => `${i ? 'L' : 'M'}${x(d).toFixed(1)},${y(a).toFixed(1)}`).join(' ');
    out.innerHTML = `<div class="sa-big">
        <div><span class="e-label">Top of descent</span><b>${tod.toFixed(0)}<small> NM</small></b><i>before the target point</i></div>
        <div><span class="e-label">Descent time</span><b>${Math.round(minutes)}<small> min</small></b><i>at ${s.gs} kt</i></div>
        <div><span class="e-label">Vertical speed</span><b>${vs.toLocaleString()}<small> fpm</small></b><i>3° path · GS × 5</i></div>
      </div>
      ${liveHtml}
      <div class="e-card sa-chart"><svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Descent profile">
        <path d="M${pad},${H - pad}H${W - pad}" stroke="var(--efb-line-strong)"/>
        <path d="${path}" fill="none" stroke="#5e5ce6" stroke-width="3" stroke-linejoin="round"/>
        <circle cx="${x(tod)}" cy="${y(s.cruise)}" r="5" fill="#5e5ce6"/><text x="${x(tod)}" y="${y(s.cruise) - 12}" text-anchor="middle" class="sa-t">T/D ${tod.toFixed(0)} NM</text>
        <text x="${x(0)}" y="${H - 12}" text-anchor="end" class="sa-t">target</text><text x="${pad}" y="${H - 12}" class="sa-t">${maxD.toFixed(0)} NM</text>
        ${dot ? `<circle cx="${x(dot.d)}" cy="${y(dot.alt)}" r="7" fill="#22d3ee" stroke="#04121c" stroke-width="2"/>` : ''}
      </svg></div>
      <p class="sa-note">The 3-to-1 rule: 3 NM for every 1,000 ft to lose. Simulator planning aid.</p>`;
  }

  root.addEventListener('input', event => {
    const k = event.target.dataset.k;
    if (!k) return;
    s[k] = event.target.type === 'checkbox' ? event.target.checked : Number(event.target.value) || 0;
    render();
  });
  const off = onLive(next => {
    const t = next && next.status === 'live' && next.snapshot ? next.snapshot.telemetry : null;
    live = t && Number.isFinite(t.lat) ? t : null;
    if (live && Number(live.gs) > 60) { s.gs = Math.round(live.gs); const f = root.querySelector('[data-k="gs"]'); if (f && document.activeElement !== f) f.value = s.gs; }
    render();
  });
  render();
  return { destroy: off };
}
