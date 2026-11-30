/* App Store · Holding Calculator.
 * Entry by the standard sectors (direct 180°, teardrop 70°, parallel 110°) and
 * wind correction: triple drift outbound, outbound time for a 1-minute inbound. */

import { onLive } from '../common.js';

const norm = d => ((d % 360) + 360) % 360;
const rad = d => d * Math.PI / 180;

/** 'direct' | 'teardrop' | 'parallel' for an aircraft heading to the fix. */
export function holdingEntry(inboundCourse, heading, right = true) {
  // Angle of the heading from the inbound course, mirrored for left turns.
  let d = norm(heading - inboundCourse);
  if (!right) d = norm(-d);
  if (d >= 70 && d < 180) return 'teardrop';
  if (d >= 180 && d < 250) return 'parallel';
  return 'direct';
}

/** Outbound heading (triple drift) and outbound time (s) for a target inbound leg. */
export function holdingWind(inboundCourse, windFrom, windKt, tasKt, legSec = 60) {
  const rel = rad(windFrom - inboundCourse);
  const cross = windKt * Math.sin(rel); // + from the right of the inbound course
  const head = windKt * Math.cos(rel); // + headwind on the inbound leg
  const wca = Math.asin(Math.max(-1, Math.min(1, cross / Math.max(60, tasKt)))) * 180 / Math.PI;
  const inboundHdg = norm(inboundCourse + wca);
  // Wind from the right of the inbound leg is from the left of the outbound leg:
  // the outbound correction points the other way, three times as much.
  const outboundHdg = norm(inboundCourse + 180 - 3 * wca);
  const outSec = legSec * (tasKt - head) / (tasKt + head);
  return { inboundHdg, outboundHdg, outSec: Math.max(20, Math.round(outSec)), wca };
}

export async function mount(root) {
  const s = { course: 90, right: true, heading: 180, windFrom: 0, windKt: 0, tas: 220, leg: 60 };
  root.innerHTML = `<div class="sa sa-holding">
    <div class="e-card sa-inputs">
      <label><span class="e-label">Inbound course</span><input class="e-input" data-k="course" type="number" min="0" max="360" value="${s.course}"><i>°</i></label>
      <label><span class="e-label">Turns</span><select class="e-input" data-k="right"><option value="1">Right (standard)</option><option value="0">Left</option></select></label>
      <label><span class="e-label">Your heading</span><input class="e-input" data-k="heading" type="number" min="0" max="360" value="${s.heading}"><i>°</i></label>
      <label><span class="e-label">Wind from</span><input class="e-input" data-k="windFrom" type="number" min="0" max="360" value="${s.windFrom}"><i>°</i></label>
      <label><span class="e-label">Wind speed</span><input class="e-input" data-k="windKt" type="number" min="0" value="${s.windKt}"><i>kt</i></label>
      <label><span class="e-label">TAS</span><input class="e-input" data-k="tas" type="number" min="80" value="${s.tas}"><i>kt</i></label>
      <label><span class="e-label">Inbound leg</span><select class="e-input" data-k="leg"><option value="60">1 min (≤ 14,000 ft)</option><option value="90">1.5 min (above)</option></select></label>
    </div>
    <div class="sa-out" id="out"></div>
  </div>`;
  const out = root.querySelector('#out');

  function render() {
    const entry = holdingEntry(s.course, s.heading, s.right);
    const w = holdingWind(s.course, s.windFrom, s.windKt, s.tas, s.leg);
    const pad = n => String(Math.round(norm(n)) || 360).padStart(3, '0');
    const name = { direct: 'Direct', teardrop: 'Teardrop', parallel: 'Parallel' }[entry];
    const how = {
      direct: `Cross the fix and turn ${s.right ? 'right' : 'left'} straight onto the outbound heading.`,
      teardrop: `Cross the fix, fly ${pad(s.course + 180 + (s.right ? -30 : 30))}° (30° into the holding side) for one minute, then turn ${s.right ? 'right' : 'left'} to intercept the inbound course.`,
      parallel: `Cross the fix, fly the outbound course ${pad(s.course + 180)}° on the non-holding side for one minute, then turn ${s.right ? 'left' : 'right'} back to the fix.`,
    }[entry];
    // Drawing in a frame where the inbound course points up.
    // Inbound course points up: the inbound leg runs up to the fix at (0,0); the
    // turn at the fix and the outbound leg are on the holding side.
    const R = 38, L = 120, side = s.right ? 1 : -1, sw = s.right ? 1 : 0;
    const racetrack = `M0,0 A${R},${R} 0 0 ${sw} ${2 * R * side},0 L${2 * R * side},${L} A${R},${R} 0 0 ${sw} 0,${L} Z`;
    const a = rad(s.heading - s.course);
    const from = [-Math.sin(a) * 150, Math.cos(a) * 150];
    out.innerHTML = `<div class="sa-big">
        <div><span class="e-label">Entry</span><b>${name}</b><i>${s.right ? 'right' : 'left'}-hand hold</i></div>
        <div><span class="e-label">Outbound heading</span><b>${pad(w.outboundHdg)}°</b><i>${s.windKt ? 'triple drift' : 'no wind'}</i></div>
        <div><span class="e-label">Outbound time</span><b>${Math.floor(w.outSec / 60)}:${String(w.outSec % 60).padStart(2, '0')}</b><i>for a ${s.leg / 60}-min inbound</i></div>
        <div><span class="e-label">Inbound heading</span><b>${pad(w.inboundHdg)}°</b><i>wind-corrected</i></div>
      </div>
      <div class="sa-status good"><b>${name} entry</b><span>${how}</span></div>
      <div class="e-card sa-chart"><svg viewBox="-200 -170 400 360" role="img" aria-label="Holding pattern" class="sa-hold-svg">
        <g transform="rotate(${s.course})">
          <path d="${racetrack}" fill="none" stroke="#ff9f0a" stroke-width="4" stroke-linejoin="round"/>
          <path d="M0,${L}V6" stroke="#ff9f0a" stroke-width="6"/>
          <path d="m-9,${L / 2 + 8} 9,-14 9,14" fill="none" stroke="#ff9f0a" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/>
          <line x1="${from[0]}" y1="${from[1]}" x2="0" y2="0" stroke="#22d3ee" stroke-width="3" stroke-dasharray="8 7"/>
          <circle cx="${from[0]}" cy="${from[1]}" r="7" fill="#22d3ee"/>
        </g>
        <circle r="8" fill="#fff" stroke="#000" stroke-width="2"/>
        <text y="182" text-anchor="middle" class="sa-t">FIX · inbound ${pad(s.course)}° · you are on ${pad(s.heading)}°</text>
        <text x="-185" y="-150" class="sa-t">N ↑</text>
      </svg></div>`;
  }

  root.addEventListener('input', event => {
    const k = event.target.dataset.k;
    if (!k) return;
    s[k] = k === 'right' ? event.target.value === '1' : Number(event.target.value) || 0;
    render();
  });
  const off = onLive(next => {
    const t = next && next.status === 'live' && next.snapshot ? next.snapshot.telemetry : null;
    if (!t) return;
    const hf = root.querySelector('[data-k="heading"]');
    if (Number.isFinite(t.hdg) && hf && document.activeElement !== hf) { s.heading = Math.round(t.hdg); hf.value = s.heading; }
    if (Number.isFinite(t.tas) && t.tas > 60) s.tas = Math.round(t.tas);
    render();
  });
  render();
  return { destroy: off };
}
