/* EFB · Fuel. The plan's fuel beside a sheet the pilot can fill in, both checked
 * the same way: the block fuel against the sum of its parts, with any difference
 * shown. A part the plan does not state stays missing, never zero. */

import { esc, fmtNum, currentPlan } from './common.js';
import { arrivalSummary, fuelFromOfp, manualSheet, FUEL_COMPONENTS } from '../lib/fuelfigures.js';
import { convertWeight } from '../lib/flightsummary.js';
import { readout, tabs } from './ui.js';

const FIELDS = [...FUEL_COMPONENTS.map(item => item.key), 'block'];

export async function mount(root, ctx) {
  const ofp = currentPlan()?.ofp;
  const planUnit = ofp?.units === 'lb' ? 'lb' : 'kg';
  const filed = ofp ? fuelFromOfp(ofp) : null;
  let unit = ctx.prefs().units === 'lb' ? 'lb' : 'kg';
  let tab = filed ? 'plan' : 'manual';
  // Kept in the unit on screen, and converted when the unit changes.
  const typed = Object.fromEntries(FIELDS.map(key => [key, '']));

  const inUnit = value => (value == null ? null : Math.round(convertWeight(value, planUnit, unit)));
  const show = value => (value == null ? '—' : fmtNum(inUnit(value)));

  function typedSheet() {
    const values = { unit: planUnit };
    for (const key of FIELDS) {
      const number = Number(typed[key]);
      const given = typed[key] !== '' && Number.isFinite(number) && number >= 0;
      if (given) values[key] = convertWeight(number, unit, planUnit);
      else if (key !== 'block') values[key] = null;
    }
    return manualSheet(values);
  }

  /* The tanks, drawn as one bar in the order the fuel is used. */
  function result(sheet) {
    const known = sheet.rows.filter(row => row.value > 0);
    const total = Math.max(sheet.block || 0, known.reduce((sum, row) => sum + row.value, 0));
    const arrival = arrivalSummary(sheet);
    const trip = sheet.rows.find(row => row.key === 'trip')?.value;
    const hours = (ofp?.times?.enrouteMin || 0) / 60;
    const balance = sheet.difference == null ? '' : sheet.balanced === false
      ? `<div class="e-notice warn"><div><b>${fmtNum(Math.abs(inUnit(sheet.difference)))} ${unit} ${sheet.difference > 0 ? 'more' : 'less'} than the parts add up to.</b> Check the block fuel or the parts.</div></div>`
      : '<p class="is-ok fu-ok">The parts add up to the block fuel.</p>';
    return `<section class="e-card"><h3>Block fuel<span class="e-spacer"></span><b class="fu-block">${show(sheet.block)} <small>${unit}</small></b></h3>
        ${total ? `<div class="fu-bar" role="img" aria-label="Share of each part">${known.map(row => `<i class="fu-${row.key}" style="flex-grow:${row.value}"></i>`).join('')}</div>` : ''}
        <div class="flush gap"><table class="e-table"><tbody>${sheet.rows.map(row => `<tr><td><i class="fu-key fu-${row.key}"></i><span>${esc(row.label)}</span></td><td class="num">${row.value == null ? '<span class="e-muted">Not stated</span>' : show(row.value)}</td><td class="num e-muted">${row.value != null && total ? `${Math.round(row.value / total * 100)}%` : ''}</td></tr>`).join('')}</tbody></table></div></section>
      <section class="e-card"><h3>On board<em>${unit}</em></h3>
        <div class="ro">${readout('Takeoff', show(sheet.takeoff))}${readout('Landing', show(arrival?.landing), arrival?.landing != null && arrival.reservePlusAlternate != null && arrival.landing < arrival.reservePlusAlternate ? 'is-bad' : 'is-ok')}${readout('Reserve and alternate', show(arrival?.reservePlusAlternate))}${hours && trip ? readout('Average burn', `${show(trip / hours)} <small>/h</small>`) : ''}</div>
        <div class="gap">${balance}</div>${(sheet.notes || []).map(note => `<p class="e-hint">${esc(note)}</p>`).join('')}</section>`;
  }

  function render() {
    const bar = `${tabs([['plan', 'From the plan'], ['manual', 'Your own figures']], tab, 'Fuel')}
      <div class="find"><span class="e-spacer"></span><div class="e-seg" role="group" aria-label="Unit">${['kg', 'lb'].map(name => `<button type="button" data-unit="${name}" aria-pressed="${name === unit}">${name}</button>`).join('')}</div></div>`;
    if (tab === 'plan') {
      root.innerHTML = bar + (filed ? `<div class="pg two">${result(filed)}</div><p class="e-hint gap">As filed by SimBrief. Your airline decides its own reserves; Stratos does not.</p>`
        : '<div class="e-empty"><b>No fuel in your flight plan</b><p>Import a SimBrief plan, or type your own figures.</p><div class="e-row"><a class="e-btn primary" href="#/briefing">Import a plan</a><button class="e-btn" type="button" data-tab="manual">Type figures</button></div></div>');
      return;
    }
    const input = (key, label, hint) => `<div class="e-field"><label for="fu-${key}">${esc(label)}</label><div class="e-unit"><input id="fu-${key}" data-part="${key}" value="${esc(typed[key])}" inputmode="decimal" placeholder="${key === 'block' ? 'Total of the parts' : ' '}" ${key === 'trip' || key === 'reserve' ? 'data-need' : ''}><i>${unit}</i></div><span class="e-hint">${esc(hint)}</span></div>`;
    root.innerHTML = `${bar}<div class="pg two"><section class="e-card"><h3>Your figures</h3><div class="e-grid two">${FUEL_COMPONENTS.map(item => input(item.key, item.label, item.hint)).join('')}${input('block', 'Block fuel', 'Leave empty to total the parts')}</div></section><div class="stack" data-result>${result(typedSheet())}</div></div>`;
  }

  root.addEventListener('click', event => {
    const { tab: nextTab, unit: nextUnit } = event.target.closest('button')?.dataset || {};
    if (nextTab) tab = nextTab;
    else if (nextUnit && nextUnit !== unit) {
      for (const key of FIELDS) if (typed[key] !== '' && Number.isFinite(Number(typed[key]))) typed[key] = String(Math.round(convertWeight(Number(typed[key]), unit, nextUnit)));
      unit = nextUnit;
      ctx.setPrefs({ units: unit });
    } else return;
    render();
  });
  root.addEventListener('input', event => {
    if (!event.target.dataset.part) return;
    typed[event.target.dataset.part] = event.target.value.trim();
    root.querySelector('[data-result]').innerHTML = result(typedSheet());
  });
  render();
}
