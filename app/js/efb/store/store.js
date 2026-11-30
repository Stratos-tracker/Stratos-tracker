/* EFB · App Store — in the style of Apple's: Today, Apps, Search, and a page
 * per app with GET / OPEN. Installing adds the app to the home screen. */

import { esc } from '../common.js';
import {
  APPS_CHANGED, CATEGORIES, STORE_APPS, install, installedIds, storeApp, storeIcon, uninstall,
} from './catalog.js';

const TODAY = [
  { id: 'descent', eyebrow: 'APP OF THE DAY' },
  { id: 'landings', eyebrow: 'GET BETTER' },
  { id: 'vatsim', eyebrow: 'FLY ONLINE' },
  { id: 'career', eyebrow: 'NEW CAREER' },
];
const ESSENTIALS = ['crosswind', 'holding', 'converter', 'chrono'];

const SEARCH = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><circle cx="10.8" cy="10.8" r="6"/><path d="m15.3 15.3 4.4 4.4"/></svg>';
const BACK = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" aria-hidden="true"><path d="m14.5 5.5-6.5 6.5 6.5 6.5"/></svg>';

export async function mount(root, ctx) {
  let tab = ctx.params.get('tab') || 'today';
  let detail = ctx.params.get('app') || '';
  let query = '';
  const busy = new Map(); // id -> progress 0..1 while "downloading"

  root.innerHTML = '<div class="as" id="as"></div>';
  const el = root.querySelector('#as');

  function button(app) {
    const installed = installedIds().has(app.id);
    if (busy.has(app.id)) {
      const p = Math.round(busy.get(app.id) * 100);
      return `<span class="as-get as-prog" style="--p:${p}" aria-label="Installing"><i></i></span>`;
    }
    return installed
      ? `<button type="button" class="as-get" data-open="${app.id}">OPEN</button>`
      : `<button type="button" class="as-get" data-get="${app.id}">GET</button>`;
  }

  function row(app, sep = true) {
    return `<div class="as-row${sep ? ' sep' : ''}" data-detail="${app.id}">
      ${storeIcon(app, 64)}
      <div class="as-row-text"><b>${esc(app.name)}</b><span>${esc(app.subtitle)}</span></div>
      ${button(app)}
    </div>`;
  }

  function today() {
    const date = new Date().toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' }).toUpperCase();
    return `<header class="as-head"><div><span class="as-date">${esc(date)}</span><h1>Today</h1></div></header>
      <div class="as-today">
        ${TODAY.map(({ id, eyebrow }) => {
          const app = storeApp(id);
          const [a, b] = app.tint;
          return `<article class="as-card" data-detail="${id}" style="--a:${a};--b:${b}">
            <div class="as-card-art"><svg viewBox="0 0 24 24" aria-hidden="true">${app.glyph}</svg></div>
            <div class="as-card-top"><span>${esc(eyebrow)}</span><h2>${esc(app.headline)}</h2></div>
            <div class="as-card-foot">${storeIcon(app, 48)}<div class="as-row-text light"><b>${esc(app.name)}</b><span>${esc(app.subtitle)}</span></div>${button(app)}</div>
          </article>`;
        }).join('')}
        <article class="as-list-card">
          <span class="as-eyebrow">THE ESSENTIALS</span>
          <h2>Tools for every flight</h2>
          ${ESSENTIALS.map((id, i) => row(storeApp(id), i < ESSENTIALS.length - 1)).join('')}
        </article>
      </div>`;
  }

  function apps() {
    return `<header class="as-head"><div><h1>Apps</h1></div></header>
      ${CATEGORIES.map(category => {
        const list = STORE_APPS.filter(app => app.category === category);
        return `<section class="as-sec"><div class="as-sec-head"><h3>${esc(category)}</h3><span>${list.length} app${list.length === 1 ? '' : 's'}</span></div>
          <div class="as-grid">${list.map(app => row(app)).join('')}</div></section>`;
      }).join('')}`;
  }

  function search() {
    const q = query.trim().toLowerCase();
    const hits = q ? STORE_APPS.filter(app => `${app.name} ${app.subtitle} ${app.category} ${app.description}`.toLowerCase().includes(q)) : [];
    return `<header class="as-head"><div><h1>Search</h1></div></header>
      <label class="as-search">${SEARCH}<input id="as-q" placeholder="Apps, tools and more" value="${esc(query)}" autocomplete="off" spellcheck="false"></label>
      ${q ? (hits.length ? `<div class="as-grid as-results">${hits.map(app => row(app)).join('')}</div>` : `<p class="as-none">No results for “${esc(query)}”</p>`)
        : `<div class="as-discover"><h3>Discover</h3>${['descent planner', 'crosswind', 'vatsim', 'landing', 'quiz', 'holding'].map(t => `<button type="button" data-term="${esc(t)}">${SEARCH}${esc(t)}</button>`).join('')}</div>`}`;
  }

  function page(app) {
    const installed = installedIds().has(app.id);
    const [a, b] = app.tint;
    return `<div class="as-detail">
      <button type="button" class="as-back" data-back>${BACK}<span>${esc(tab === 'today' ? 'Today' : tab === 'search' ? 'Search' : 'Apps')}</span></button>
      <div class="as-hero">${storeIcon(app, 118)}
        <div class="as-hero-text"><h1>${esc(app.name)}</h1><p>${esc(app.subtitle)}</p>
          <div class="as-hero-act">${button(app)}${installed ? '<button type="button" class="as-remove" data-remove="' + app.id + '">Remove</button>' : ''}</div></div></div>
      <div class="as-info">
        <div><span>CATEGORY</span><b>${esc(app.category)}</b><i>${esc({ Flying: 'Cockpit tools', Online: 'Online flying', Learning: 'Practice', Reference: 'Look it up', Utilities: 'Everyday' }[app.category] || '')}</i></div>
        <div><span>AGE</span><b>4+</b><i>Years old</i></div>
        <div><span>DEVELOPER</span><b>${'<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><path d="M4 14.5 20 7l-6.5 12-2-5z" fill="currentColor"/></svg>'}</b><i>Stratos</i></div>
        <div><span>PRICE</span><b>Free</b><i>Included</i></div>
        <div><span>SIZE</span><b>&lt;1</b><i>MB</i></div>
      </div>
      <h3 class="as-h3">Preview</h3>
      <div class="as-shots">${app.features.map((feature, i) => `<div class="as-shot" style="--a:${a};--b:${b}">
          <b>${esc(feature)}</b>
          <div class="as-shot-mock">${storeIcon(app, 54)}<div class="as-shot-lines"><i style="width:${78 - i * 9}%"></i><i style="width:${56 + i * 7}%"></i><i style="width:${66 - i * 4}%"></i></div></div>
        </div>`).join('')}</div>
      <h3 class="as-h3">About this app</h3>
      <p class="as-desc">${esc(app.description)}</p>
      <h3 class="as-h3">What’s New</h3>
      <div class="as-new"><b>Version 1.0</b><span>First release in the Stratos App Store.</span></div>
      <div class="as-foot">Simulator use only · not for real-world navigation</div>
    </div>`;
  }

  function render() {
    const app = detail && storeApp(detail);
    el.innerHTML = `${app ? page(app) : tab === 'apps' ? apps() : tab === 'search' ? search() : today()}
      <nav class="as-tabs" aria-label="App Store">
        ${[['today', 'Today', '<path d="M5 4.5h14v15H5z" /><path d="M5 9h14"/>'], ['apps', 'Apps', '<path d="M5 5h5.5v5.5H5zM13.5 5H19v5.5h-5.5zM5 13.5h5.5V19H5zM13.5 13.5H19V19h-5.5z"/>'], ['search', 'Search', '<circle cx="10.8" cy="10.8" r="6"/><path d="m15.3 15.3 4.4 4.4"/>']]
          .map(([key, label, d]) => `<button type="button" data-tab="${key}" class="${!app && tab === key ? 'on' : ''}"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true">${d}</svg><span>${label}</span></button>`).join('')}
      </nav>`;
    const q = el.querySelector('#as-q');
    if (q) { q.addEventListener('input', () => { query = q.value; const pos = q.selectionStart; render(); const n = el.querySelector('#as-q'); n.focus(); n.setSelectionRange(pos, pos); }); }
  }

  /* GET: a short "download" ring, then the app is on the home screen. */
  function get(id) {
    if (busy.has(id)) return;
    const start = performance.now(), length = 900;
    busy.set(id, 0);
    render();
    const step = now => {
      const p = Math.min(1, (now - start) / length);
      busy.set(id, p);
      const ring = el.querySelectorAll('.as-prog');
      ring.forEach(r => r.style.setProperty('--p', Math.round(p * 100)));
      if (p < 1) { requestAnimationFrame(step); return; }
      busy.delete(id);
      install(id);
      render();
    };
    requestAnimationFrame(step);
  }

  el.addEventListener('click', event => {
    const t = event.target;
    const getBtn = t.closest('[data-get]');
    if (getBtn) { event.stopPropagation(); get(getBtn.dataset.get); return; }
    const open = t.closest('[data-open]');
    if (open) { event.stopPropagation(); ctx.go(open.dataset.open); return; }
    const remove = t.closest('[data-remove]');
    if (remove) { uninstall(remove.dataset.remove); render(); return; }
    if (t.closest('[data-back]')) { detail = ''; render(); el.scrollIntoView({ block: 'start' }); return; }
    const tabBtn = t.closest('[data-tab]');
    if (tabBtn) { tab = tabBtn.dataset.tab; detail = ''; render(); return; }
    const term = t.closest('[data-term]');
    if (term) { query = term.dataset.term; render(); return; }
    const card = t.closest('[data-detail]');
    if (card) { detail = card.dataset.detail; render(); root.scrollTop = 0; el.scrollIntoView({ block: 'start' }); }
  });

  const onChange = () => render();
  window.addEventListener(APPS_CHANGED, onChange);
  render();
  return { destroy() { window.removeEventListener(APPS_CHANGED, onChange); } };
}
