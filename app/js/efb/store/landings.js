/* App Store · Landing Analyzer. Every touchdown in the logbook, graded. */

import { esc } from '../common.js';
import { getFlights } from '../../lib/store.js';
import { summarizeLandings } from '../../lib/landing.js';

/** Grade a touchdown by its rate of descent (fpm, negative down). */
export function grade(vs) {
  const v = Math.abs(Number(vs));
  if (v <= 60) return { key: 'butter', label: 'Butter', tone: '#30d158' };
  if (v <= 180) return { key: 'smooth', label: 'Smooth', tone: '#64d2ff' };
  if (v <= 300) return { key: 'firm', label: 'Firm', tone: '#ffd60a' };
  if (v <= 450) return { key: 'hard', label: 'Hard', tone: '#ff9f0a' };
  return { key: 'very-hard', label: 'Very hard', tone: '#ff453a' };
}

export async function mount(root) {
  root.innerHTML = '<div class="e-loading"><i></i>Reading your logbook…</div>';
  const flights = await getFlights().catch(() => []);
  const { list } = summarizeLandings(flights);
  if (!list.length) {
    root.innerHTML = '<div class="sa"><div class="sa-status idle"><b>No landings yet</b><span>Fly with the Stratos bridge connected and every touchdown lands here, graded.</span></div></div>';
    return;
  }
  const rates = list.map(l => Math.abs(l.vsFpm));
  const avg = Math.round(rates.reduce((a, b) => a + b, 0) / rates.length);
  const best = [...list].sort((a, b) => Math.abs(a.vsFpm) - Math.abs(b.vsFpm)).slice(0, 10);
  const counts = {};
  for (const l of list) { const g = grade(l.vsFpm).key; counts[g] = (counts[g] || 0) + 1; }
  const byType = {};
  for (const l of list) { (byType[l.aircraft] = byType[l.aircraft] || []).push(Math.abs(l.vsFpm)); }
  const recent = list.slice(0, 20).reverse();
  const W = 640, H = 180, max = Math.max(500, ...recent.map(l => Math.abs(l.vsFpm)));
  const x = i => 30 + i * ((W - 60) / Math.max(1, recent.length - 1)), y = v => 20 + (Math.abs(v) / max) * (H - 50);
  const g = grade(-avg);
  root.innerHTML = `<div class="sa sa-land">
    <div class="sa-big">
      <div><span class="e-label">Average</span><b style="color:${g.tone}">${avg}<small> fpm</small></b><i>${g.label} · ${list.length} landings</i></div>
      <div><span class="e-label">Best</span><b>${Math.abs(best[0].vsFpm)}<small> fpm</small></b><i>${esc(best[0].airport || '')} · ${esc(best[0].aircraft)}</i></div>
      <div><span class="e-label">Butters</span><b>${counts.butter || 0}</b><i>under 60 fpm</i></div>
    </div>
    <div class="e-card sa-chart"><span class="e-label">Last ${recent.length} touchdowns</span>
      <svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Recent landing rates">
        ${[60, 180, 300, 450].filter(v => v < max).map(v => `<line x1="30" x2="${W - 30}" y1="${y(v)}" y2="${y(v)}" stroke="var(--efb-line)" stroke-dasharray="4 5"/><text x="${W - 26}" y="${y(v) + 4}" class="sa-t">${v}</text>`).join('')}
        <polyline points="${recent.map((l, i) => `${x(i)},${y(l.vsFpm)}`).join(' ')}" fill="none" stroke="var(--efb-line-strong)" stroke-width="2"/>
        ${recent.map((l, i) => `<circle cx="${x(i)}" cy="${y(l.vsFpm)}" r="6" fill="${grade(l.vsFpm).tone}"><title>${Math.abs(l.vsFpm)} fpm · ${esc(l.airport || '')}</title></circle>`).join('')}
      </svg></div>
    <div class="e-grid two">
      <div class="e-card sa-table"><span class="e-label">Best ten</span><table><tbody>${best.map((l, i) => `<tr><td>${i + 1}</td><td><b>${Math.abs(l.vsFpm)} fpm</b></td><td>${esc(l.airport || '—')}</td><td>${esc(l.aircraft)}</td><td><span class="sa-pill" style="--c:${grade(l.vsFpm).tone}">${grade(l.vsFpm).label}</span></td></tr>`).join('')}</tbody></table></div>
      <div class="e-card sa-table"><span class="e-label">By aircraft</span><table><tbody>${Object.entries(byType).sort((a, b) => b[1].length - a[1].length).map(([type, r]) => { const a = Math.round(r.reduce((s, v) => s + v, 0) / r.length); return `<tr><td><b>${esc(type)}</b></td><td>${r.length} landings</td><td>${a} fpm avg</td><td><span class="sa-pill" style="--c:${grade(-a).tone}">${grade(-a).label}</span></td></tr>`; }).join('')}</tbody></table>
        <div class="sa-mix">${['butter', 'smooth', 'firm', 'hard', 'very-hard'].map(k => { const gg = grade({ butter: 30, smooth: 120, firm: 250, hard: 400, 'very-hard': 600 }[k]); return `<span style="--c:${gg.tone};flex:${counts[k] || 0}" title="${gg.label}: ${counts[k] || 0}"></span>`; }).join('')}</div></div>
    </div>
    <p class="sa-note">Grades: butter ≤ 60, smooth ≤ 180, firm ≤ 300, hard ≤ 450 fpm, very hard above.</p>
  </div>`;
}
