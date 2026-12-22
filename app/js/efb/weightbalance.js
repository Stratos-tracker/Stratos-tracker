/* EFB · Loadsheet. The plan's weights as filed, or the same sums from the pilot's
 * own figures, each checked against its limit, then sent to Performance.
 *
 * Stratos has no station and arm data for these aircraft, so it never works out a
 * centre of gravity. It shows the plan's, or the one the pilot typed.
 */

import { esc, fmtAge, fmtNum, currentPlan, loadWbUplink, saveWbUplink } from './common.js';
import { computeLoadSheet, limitsFromOfp, plannedLandingWeight } from '../lib/weightbalance.js';
import { convertWeight } from '../lib/flightsummary.js';
import { readout, tabs } from './ui.js';

const NOT_WEIGHTS = new Set(['pax', 'cg', 'cgMin', 'cgMax']);

export async function mount(root, ctx) {
  const ofp = currentPlan()?.ofp;
  const filed = limitsFromOfp(ofp);
  const planUnit = ofp?.units === 'lb' ? 'lb' : 'kg';
  let unit = ctx.prefs().units === 'lb' ? 'lb' : 'kg';
  let tab = ofp ? 'plan' : 'sheet';
  // Weights are held in the plan's unit, so changing the unit never drifts them.
  const inputs = {
    oew: filed.oew ?? '', pax: filed.pax ?? '', paxWeight: '', crew: '', cargo: filed.cargo ?? '',
    fuel: ofp?.fuel?.takeoff ?? '', tripFuel: ofp?.fuel?.trip ?? '',
    mzfw: filed.mzfw ?? '', mtow: filed.mtow ?? '', mlw: filed.mlw ?? '', cg: '', cgMin: '', cgMax: '',
  };

  const inUnit = value => Math.round(convertWeight(Number(value), planUnit, unit));
  const show = value => (value == null || value === '' || !Number.isFinite(Number(value)) ? '—' : fmtNum(inUnit(value)));
  const typed = key => (inputs[key] === '' || !Number.isFinite(Number(inputs[key])) ? inputs[key] : NOT_WEIGHTS.has(key) ? inputs[key] : inUnit(inputs[key]));

  /* One row per set of weights: OEW, payload and fuel stacked, limits as marks. */
  function stack({ oew, zfw, tow, lw, mzfw, mtow, mlw }) {
    if (!(tow > 0)) return '';
    const full = Math.max(tow, mtow || 0) * 1.04;
    const pct = value => `${(value / full * 100).toFixed(2)}%`;
    const row = (label, value, parts, limit) => {
      const over = limit > 0 && value > limit;
      return `<div class="ls-row"><span>${label}</span><div class="ls-bar">${parts.map(([name, amount]) => (amount > 0 ? `<i class="ls-${name}" style="width:${pct(amount)}"></i>` : '')).join('')}${limit > 0 ? `<u class="${over ? 'over' : ''}" style="left:${pct(limit)}"></u>` : ''}</div><b class="${over ? 'is-bad' : limit > 0 ? 'is-ok' : ''}">${show(value)}</b><small>${limit > 0 ? `${over ? 'over' : 'under'} ${show(limit)} by ${show(Math.abs(limit - value))}` : 'no limit given'}</small></div>`;
    };
    const base = oew > 0 ? [['oew', oew], ['load', (zfw || 0) - oew]] : [['oew', zfw || 0]];
    return `<div class="ls">${zfw > 0 ? row('Zero fuel weight', zfw, base, mzfw) : ''}${row('Takeoff weight', tow, [...base, ['fuel', tow - (zfw || 0)]], mtow)}${lw > 0 ? row('Landing weight', lw, [...base, ['fuel', lw - (zfw || 0)]], mlw) : ''}</div>
      <div class="ls-legend"><span><i class="ls-oew"></i>${oew > 0 ? 'Empty aircraft' : 'Zero fuel'}</span>${oew > 0 ? '<span><i class="ls-load"></i>Payload</span>' : ''}<span><i class="ls-fuel"></i>Fuel</span><span><u></u>Limit</span></div>`;
  }

  function render(keep = null) {
    const landing = plannedLandingWeight(ofp);
    const sheet = computeLoadSheet({
      oew: inputs.oew, pax: inputs.pax, paxWeight: inputs.paxWeight, crew: inputs.crew, cargo: inputs.cargo, fuel: inputs.fuel, tripFuel: inputs.tripFuel,
      limits: { unit: planUnit, mzfw: inputs.mzfw, mtow: inputs.mtow, mlw: inputs.mlw }, cg: inputs.cg === '' ? filed.cg : inputs.cg, cgEnvelope: { min: inputs.cgMin, max: inputs.cgMax },
    });
    const plan = tab === 'plan';
    const w = plan
      ? { ...(ofp?.weights || {}), lw: landing.value }
      : { oew: Number(inputs.oew) || 0, payload: sheet.payload, zfw: sheet.zfw, tow: sheet.tow, lw: sheet.lw, mzfw: Number(inputs.mzfw), mtow: Number(inputs.mtow), mlw: Number(inputs.mlw) };
    const { cg } = sheet;
    const over = [['zfw', 'mzfw'], ['tow', 'mtow'], ['lw', 'mlw']].some(([value, limit]) => w[limit] > 0 && w[value] > w[limit]);
    const sent = loadWbUplink();
    const sentHere = sent?.towKg && w.tow && Math.abs(sent.towKg - convertWeight(w.tow, planUnit, 'kg')) < 2;

    const box = (key, label, { need = false, suffix = unit, hint = '' } = {}) => `<div class="e-field"><label for="ls-${key}">${label}</label><div class="e-unit"><input id="ls-${key}" data-key="${key}" value="${esc(typed(key))}" inputmode="decimal" placeholder="${need ? 'Required' : 'Optional'}" ${need ? 'data-need' : ''}><i>${suffix}</i></div>${hint ? `<span class="e-hint">${hint}</span>` : ''}</div>`;
    const need = { need: true };
    const inputCard = `<section class="e-card"><h3>Loading</h3><div class="e-grid two">${box('oew', 'Empty weight (OEW)', need)}${box('pax', 'Passengers', { need: true, suffix: 'pax' })}${box('paxWeight', 'Weight per passenger', { need: true, hint: 'With bags, as your airline counts it' })}${box('cargo', 'Cargo')}${box('crew', 'Crew and equipment')}${box('fuel', 'Takeoff fuel', need)}${box('tripFuel', 'Trip fuel', need)}</div></section>
      <section class="e-card"><h3>Limits</h3><div class="e-grid three">${box('mzfw', 'Max zero fuel')}${box('mtow', 'Max takeoff')}${box('mlw', 'Max landing')}</div></section>`;
    const planCard = `<section class="e-card"><h3>As filed<em>${unit}</em></h3><dl class="e-kv">
      ${[['Empty weight (OEW)', show(w.oew)], ['Passengers', w.pax ?? '—'], ['Cargo', show(w.cargo)], ['Payload', show(w.payload)], ['Zero fuel weight (ZFW)', show(w.zfw)], ['Takeoff weight (TOW)', show(w.tow)], ['Landing weight (LW)', show(w.lw)]].map(([label, value]) => `<dt>${label}</dt><dd>${esc(value)}</dd>`).join('')}</dl>
      ${landing.source === 'calculated' ? '<p class="e-hint gap">Landing weight is the takeoff weight less the trip fuel.</p>' : ''}</section>`;
    const cgCard = `<section class="e-card"><h3>Centre of gravity<em>% MAC</em></h3>
      ${cg != null ? `<div class="ro">${readout('Takeoff CG', `${esc(cg)}%`, sheet.cgCheck ? (sheet.cgCheck.inside ? 'is-ok' : 'is-bad') : '', inputs.cg === '' ? 'From the flight plan' : 'You typed this')}</div>` : ''}
      ${sheet.cgCheck && !sheet.cgCheck.inside ? `<div class="e-notice bad gap"><div><b>Outside the limits</b> you set, ${esc(sheet.cgCheck.min)} to ${esc(sheet.cgCheck.max)}% MAC.</div></div>` : ''}
      <div class="e-grid three ${cg != null ? 'gap' : ''}">${box('cg', 'Your CG', { suffix: '%' })}${box('cgMin', 'Forward limit', { suffix: '%' })}${box('cgMax', 'Aft limit', { suffix: '%' })}</div>
      ${cg == null ? '<p class="e-hint gap">SimBrief gave no CG and Stratos will not guess one. Read it from your aircraft’s own loading page.</p>' : ''}</section>`;
    const resultCard = `<section class="e-card"><h3>Weights against limits<em>${unit}</em><span class="e-spacer"></span>${w.tow ? `<span class="e-badge ${over ? 'bad' : 'good'}">${over ? 'Over a limit' : 'Within limits'}</span>` : ''}</h3>${stack(w) || `<div class="e-notice warn"><div>${plan ? 'This plan states no weights.' : 'Fill in the amber boxes to see the weights.'}</div></div>`}
      ${plan ? '' : sheet.notes.filter(note => !/CG|gravity/.test(note)).map(note => `<p class="e-hint gap">${esc(note)}</p>`).join('')}</section>`;

    const caret = keep ? document.activeElement?.selectionStart : null;
    root.innerHTML = `${tabs([['plan', 'From the plan'], ['sheet', 'Your own figures']], tab, 'Loadsheet')}
      <div class="find"><button class="e-btn primary" type="button" data-send ${w.tow ? '' : 'disabled'}>Send to Performance</button>
        <span class="${sentHere ? 'is-ok' : 'e-muted'} e-small">${sent?.towKg ? `${sentHere ? 'Sent' : 'Last sent'} ${esc(fmtAge(sent.at))}: takeoff ${fmtNum(Math.round(convertWeight(sent.towKg, 'kg', unit)))} ${unit}` : 'Not sent yet'}</span>
        <span class="e-spacer"></span><div class="e-seg" role="group" aria-label="Unit">${['kg', 'lb'].map(name => `<button type="button" data-unit="${name}" aria-pressed="${name === unit}">${name}</button>`).join('')}</div></div>
      ${plan && !ofp ? '<div class="e-empty"><b>No flight plan</b><p>Import a SimBrief plan, or type your own figures.</p><div class="e-row"><a class="e-btn primary" href="#/briefing">Import a plan</a><button class="e-btn" type="button" data-tab="sheet">Type figures</button></div></div>'
        : `<div class="pg two"><div class="stack">${plan ? planCard : inputCard}</div><div class="stack">${resultCard}${cgCard}</div></div>`}`;
    if (keep) {
      const again = root.querySelector(`[data-key="${keep}"]`);
      again?.focus();
      if (caret != null) again?.setSelectionRange(caret, caret);
    }
    root.querySelector('[data-send]').onclick = () => {
      const kg = value => (value == null || !Number.isFinite(Number(value)) ? null : Math.round(convertWeight(Number(value), planUnit, 'kg')));
      saveWbUplink({ towKg: kg(w.tow), lwKg: kg(w.lw), zfwKg: kg(w.zfw), cg: cg ?? null });
      render();
    };
  }

  root.addEventListener('click', event => {
    const { tab: nextTab, unit: nextUnit } = event.target.closest('button')?.dataset || {};
    if (nextTab) tab = nextTab;
    else if (nextUnit && nextUnit !== unit) { unit = nextUnit; ctx.setPrefs({ units: unit }); } else return;
    render();
  });
  root.addEventListener('input', event => {
    const { key } = event.target.dataset;
    if (!key) return;
    const value = event.target.value.trim();
    const number = Number(value);
    inputs[key] = value === '' || !Number.isFinite(number) || NOT_WEIGHTS.has(key) ? value : convertWeight(number, unit, planUnit);
    render(key);
  });
  render();
}
