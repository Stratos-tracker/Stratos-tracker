// Stratos application shell: the side menu, and the slim bar that names the page.
//
// The chrome is deliberately thin and reports real state only. The bridge's
// /health endpoint decides whether the simulator is live, so a disconnected
// simulator can never be shown as connected.
//
// Every page has the same side menu. The Flight Deck writes its own markup (two
// of its entries are map panels, and it has no bar); this file builds the menu
// on the other pages from NAV. It opens as an icon rail; the choice to expand
// it is remembered per browser.

import { initTheme, setTheme, currentTheme } from './ui.js';

/** One consistent stroke set, so the sidebar reads as a single family. */
const SVG = (body, fill) => `<svg viewBox="0 0 24 24" ${fill
  ? 'fill="currentColor"'
  : 'fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"'} aria-hidden="true">${body}</svg>`;

const ICON = {
  // Controls
  settings: SVG('<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.9l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-2.9 1.2 2 2 0 1 1-4 0 1.7 1.7 0 0 0-2.9-1.2l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1A1.7 1.7 0 0 0 2.6 15a2 2 0 1 1 0-4 1.7 1.7 0 0 0 1.2-2.9l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1A1.7 1.7 0 0 0 9.5 4a2 2 0 1 1 4 0 1.7 1.7 0 0 0 2.9 1.2l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0 1.2 2.9 2 2 0 1 1 0 4z"/>'),
  collapse: SVG('<path d="M14 6l-6 6 6 6"/>'),
  expand: SVG('<path d="M10 6l6 6-6 6"/>'),
  heart: SVG('<path d="M12 20.5l-1.2-1.1C6.4 15.6 3.5 13 3.5 9.8A4.3 4.3 0 0 1 8 5.5c1.5 0 2.9.7 4 1.9a5.3 5.3 0 0 1 4-1.9 4.3 4.3 0 0 1 4.5 4.3c0 3.2-2.9 5.8-7.3 9.6z"/>', true),
  // Sidebar destinations
  home: SVG('<path d="M4 20v-7M10 20V5M16 20v-9M22 20H2"/>'),
  flight: SVG('<path d="M3 20.5h18"/><path d="m4.2 14.6 2.3 2.1 13.2-4.3c1.1-.4 1.6-1.6 1-2.5-.5-.7-1.4-1-2.2-.7l-3.9 1.3-6.1-5-2 .7 3.6 5.6-3.9 1.3-2-1.6-1.5.5z"/>'),
  discover: SVG('<circle cx="12" cy="12" r="9"/><path d="M15.5 8.5l-2 5-5 2 2-5z"/>'),
  route: SVG('<circle cx="5" cy="6" r="2"/><circle cx="19" cy="18" r="2"/><path d="M7 6h6a4 4 0 0 1 0 8H9a4 4 0 0 0 0 4h8"/>'),
  logbook: SVG('<path d="M5 4h9a2 2 0 0 1 2 2v14H6a1 1 0 0 1-1-1z"/><path d="M16 6h3v14H6"/><path d="M8 8h4M8 12h4"/>'),
  user: SVG('<circle cx="12" cy="8" r="4"/><path d="M4 20.5c0-4.1 3.6-6.5 8-6.5s8 2.4 8 6.5"/>'),
  day: SVG('<circle cx="12" cy="12" r="4"/><path d="M12 3v2.5M12 18.5V21M3 12h2.5M18.5 12H21M5.6 5.6l1.8 1.8M16.6 16.6l1.8 1.8M5.6 18.4l1.8-1.8M16.6 7.4l1.8-1.8"/>'),
  night: SVG('<path d="M19.5 14.5A8 8 0 0 1 9.5 4.5a8 8 0 1 0 10 10z"/>'),
  // Rail links to the two other products: a tablet for the EFB, a crown for Pro.
  efbTablet: SVG('<rect x="5" y="2.5" width="14" height="19" rx="2.5"/><path d="M9 7h6M9 10.5h6M9 14h3.5M11 18.5h2"/>'),
  pro: SVG('<path d="M4 8.5l4.2 3.6L12 6l3.8 6.1L20 8.5l-1.7 9.5H5.7z"/><path d="M6 21h12"/>'),
};

/** Side menu icon for a destination, keyed by its id or its link. */
function iconFor(item) {
  const href = item.getAttribute('href') || '';
  if (item.id === 'bMap' || href === 'index.html') return ICON.home;
  if (item.id === 'bRoute' || href.includes('#plan')) return ICON.route;
  if (href.includes('#/briefing')) return ICON.flight;
  if (href.startsWith('discover')) return ICON.discover;
  if (href.startsWith('logbook')) return ICON.logbook;
  return ICON.settings;
}

const PAGE_TITLE = {
  home: 'Flight Deck',
  discover: 'Explore',
  logbook: 'Logbook',
  weather: 'Weather',
  stats: 'Profile',
};

/**
 * The destinations, in the order the Flight Deck's own menu lists them.
 * Anything that used to have its own tab lives one step inside Flight Deck
 * (the map's tools) or Explore (weather, airports, charts, statistics).
 */
const NAV = [
  { href: 'index.html', label: 'Flight Deck', page: 'home', group: 'Fly' },
  { href: 'efb.html#/briefing', label: 'Flight', page: 'flight', group: 'Fly' },
  { href: 'index.html#plan', label: 'Flight Planning', page: 'plan', group: 'Fly' },
  { href: 'logbook.html', label: 'Logbook', page: 'logbook', group: 'Fly' },
  { href: 'discover.html', label: 'Explore', page: 'explore', group: 'Explore' },
];
const PROFILE = { href: 'pilot.html#settings', label: 'Profile', page: 'profile', group: 'Account' };

/** Which destination a page belongs to, for the menu's current-page marker. */
function navPage(page) {
  if (page === 'discover' || page === 'weather' || page === 'live') return 'explore';
  if (page === 'stats' || page === 'checklists') return 'profile';
  return page;
}

/** The side menu for a page that has none of its own. */
function buildRail(shell) {
  const tab = item => {
    const here = item.page === navPage(S.page);
    return `<a class="tab${here ? ' act' : ''}" href="${item.href}" data-group="${item.group}" data-label="${item.label}"${here ? ' aria-current="page"' : ''}><b></b><span>${item.label}</span></a>`;
  };
  const rail = document.createElement('nav');
  rail.id = 'tabs';
  rail.setAttribute('aria-label', 'Sections');
  rail.innerHTML = `${NAV.map(tab).join('')}
    <a class="rail-product" href="efb.html" aria-label="Open Stratos EFB"><b></b><span><i>Stratos </i>EFB<small>Briefing and charts</small></span></a>
    <a class="rail-product rail-pro" href="pro.html" aria-label="Get Stratos Pro"><b></b><span><i>Stratos </i>Pro<small>From $4.99/month</small></span></a>
    <button class="tab rail-toggle" data-rail-toggle type="button"><b></b><span>Collapse</span></button>
    ${tab(PROFILE)}`;
  shell.prepend(rail);
  return rail;
}

const S = {
  root: null,
  page: 'home',
  health: null,
  timer: null,
  clock: null,
  utc: true,
};

function esc(value) {
  return String(value == null ? '' : value).replace(/[&<>"']/g, c => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
  ));
}

/** Simulator state from the bridge, never from optimism. */
function simulatorState() {
  const health = S.health;
  if (!health) return { state: 'off', text: 'Simulator offline', title: 'Stratos is not running on this PC, or this is not the PC' };
  const sim = health.simulator || {};
  if (sim.connected) return { state: 'live', text: sim.source ? `Live from ${sim.source}` : 'Simulator live', title: 'Receiving your flight' };
  return { state: 'wait', text: 'Waiting for simulator', title: 'Stratos is running. Start your simulator to connect' };
}

function renderStatus() {
  const el = S.root?.querySelector('[data-status]');
  if (!el) return;
  const { state, text, title } = simulatorState();
  el.dataset.state = state;
  el.title = title;
  el.querySelector('span').textContent = text;
}

/** The time in UTC, or in the pilot's own zone after a click. */
function paintClock() {
  const el = S.root?.querySelector('[data-clock]');
  if (!el) return;
  const now = new Date();
  const time = [S.utc ? now.getUTCHours() : now.getHours(), S.utc ? now.getUTCMinutes() : now.getMinutes()].map(n => String(n).padStart(2, '0')).join(':');
  const html = `<b>${time}</b> ${S.utc ? 'UTC' : 'local'}`;
  if (el.innerHTML !== html) el.innerHTML = html;
  el.title = S.utc ? 'Show local time' : 'Show UTC';
}

/** The support page is the project's own link; nothing is sold from the app. */
function supportUrl() {
  try {
    return String(window.STRATOS_SUPPORT_URL || localStorage.getItem('stratos.supportUrl') || '').trim();
  } catch (_) {
    try { return String(window.STRATOS_SUPPORT_URL || '').trim(); } catch (_) { return ''; }
  }
}

function openSupport() {
  const url = supportUrl();
  const dialog = document.createElement('dialog');
  dialog.className = 'shell-dialog';
  dialog.setAttribute('aria-label', 'Support Stratos');
  dialog.innerHTML = `
    <h2>Support Stratos</h2>
    <p>Your support helps pay for running Stratos.</p>
    <p><a class="shell-dialog-cta" href="${esc(url)}" target="_blank" rel="noopener">${ICON.heart}<span>Open the support page</span></a></p>
    <div class="shell-dialog-row"><button type="button" data-close class="shell-dialog-close">Close</button></div>`;
  document.body.appendChild(dialog);

  const close = () => {
    try { dialog.close?.(); } catch (_) { /* already closed */ }
    dialog.remove();
  };
  dialog.addEventListener('click', event => { if (event.target === dialog) close(); });
  dialog.addEventListener('keydown', event => { if (event.key === 'Escape') { event.stopPropagation(); close(); } });
  for (const button of dialog.querySelectorAll('[data-close]')) button.addEventListener('click', close);
  if (typeof dialog.showModal === 'function') dialog.showModal();
  else dialog.setAttribute('open', '');
  dialog.querySelector('[data-close]')?.focus?.();
}

/**
 * Group and iconise the page's sidebar. The page owns the destinations; the
 * shell owns how they look, so every page keeps one navigation language.
 */
function decorateRail(rail) {
  if (!rail || rail.dataset.decorated === '1') return;
  rail.dataset.decorated = '1';
  const items = [...rail.querySelectorAll('.tab')].filter(item => !item.classList.contains('rail-toggle'));
  // The collapse control belongs to the same icon family as the destinations.
  const toggle = rail.querySelector('.rail-toggle b');
  if (toggle) toggle.innerHTML = ICON.collapse;
  rail.querySelectorAll('.rail-product b').forEach(b => { b.innerHTML = b.parentElement.classList.contains('rail-pro') ? ICON.pro : ICON.efbTablet; });
  let lastGroup = null;
  for (const item of items) {
    const label = item.dataset.group || 'Flight Operations';
    if (label !== lastGroup) {
      lastGroup = label;
      const heading = document.createElement('div');
      heading.className = 'rail-group';
      heading.setAttribute('aria-hidden', 'true');
      heading.textContent = label;
      rail.insertBefore(heading, item);
    }
    const glyph = item.querySelector('b');
    if (glyph) glyph.innerHTML = iconFor(item);
    const name = item.dataset.label || item.textContent.trim();
    item.dataset.label = name;
    item.title = name;
    if (!item.hasAttribute('aria-label')) item.setAttribute('aria-label', name);
  }
}

/**
 * The icon rail hides its labels, so the name has to follow the pointer and the
 * keyboard focus. A native title never appears for keyboard users, so this is
 * one small tooltip that serves both and stays out of the layout.
 */
function bindRailTips(shell, rail) {
  if (!rail) return null;
  const tip = document.createElement('div');
  tip.className = 'rail-tip';
  tip.setAttribute('aria-hidden', 'true');
  tip.hidden = true;
  document.body.appendChild(tip);

  const collapsed = () => shell.dataset.collapsed === '1';
  let timer = null;
  const clear = () => { if (timer) { clearTimeout(timer); timer = null; } };
  const hide = () => { clear(); tip.hidden = true; };
  const itemAt = event => event.target?.closest?.('.tab') || null;
  const show = item => {
    clear();
    if (!collapsed() || !item) return hide();
    const name = item.dataset.label || item.getAttribute('aria-label') || '';
    if (!name) return hide();
    tip.textContent = name;
    tip.hidden = false;
    const box = item.getBoundingClientRect();
    const railBox = rail.getBoundingClientRect();
    tip.style.left = `${Math.round(railBox.right + 8)}px`;
    tip.style.top = `${Math.round(box.top + box.height / 2)}px`;
  };
  // A pointer crossing the rail shows only the icon it settles on; a name that
  // is already up moves straight to the next row instead of flashing off.
  const showSoon = item => {
    clear();
    if (!collapsed() || !item) return hide();
    if (!tip.hidden) return show(item);
    timer = setTimeout(() => { timer = null; show(item); }, 140);
  };
  const onOver = event => showSoon(itemAt(event));
  const onFocus = event => show(itemAt(event));
  const onKey = event => { if (event.key === 'Escape') hide(); };

  rail.addEventListener('pointerover', onOver);
  rail.addEventListener('pointerleave', hide);
  rail.addEventListener('focusin', onFocus);
  rail.addEventListener('focusout', hide);
  window.addEventListener('scroll', hide, true);
  window.addEventListener('resize', hide);
  document.addEventListener('keydown', onKey);

  return {
    hide,
    tip,
    destroy: () => {
      clear();
      rail.removeEventListener('pointerover', onOver);
      rail.removeEventListener('pointerleave', hide);
      rail.removeEventListener('focusin', onFocus);
      rail.removeEventListener('focusout', hide);
      window.removeEventListener('scroll', hide, true);
      window.removeEventListener('resize', hide);
      document.removeEventListener('keydown', onKey);
      tip.remove();
    },
  };
}

/**
 * The account entry in the bar. One destination either way: a signed-in browser
 * opens the dashboard, a stranger opens sign-in. The token is read, never
 * validated here, so the bar cannot claim a session the service would refuse.
 */
function accountButton() {
  let signedIn = false;
  try { signedIn = Boolean(localStorage.getItem('stratos.account.token')); } catch (_) { /* private mode */ }
  const href = signedIn ? 'account.html' : 'login.html';
  const label = signedIn ? 'My Stratos account' : 'Sign in to Stratos';
  return `<a class="tb-btn tb-account" href="${href}" title="${label}" aria-label="${label}">${ICON.user}</a>`;
}

function buildBar(bar) {
  // The logbook and the weather page have no heading of their own.
  const tag = S.page === 'logbook' || S.page === 'weather' ? 'h1' : 'b';
  bar.innerHTML = `
    <${tag} class="tb-title">${esc(PAGE_TITLE[S.page] || 'Stratos')}</${tag}>
    <div class="tb-right">
      <span class="tb-conn" data-status data-state="off"><i aria-hidden="true"></i><span>Simulator offline</span></span>
      <button class="tb-btn tb-clock" data-clock type="button"></button>
      ${supportUrl() ? `<button class="tb-btn" data-support type="button">${ICON.heart}Support Stratos</button>` : ''}
      <button class="tb-btn" data-theme-toggle type="button"></button>
      ${accountButton()}
    </div>`;

  const theme = bar.querySelector('[data-theme-toggle]');
  const syncTheme = () => {
    const next = currentTheme() === 'day' ? 'night' : 'day';
    theme.innerHTML = ICON[next];
    theme.title = `${next === 'day' ? 'Day' : 'Night'} colours`;
    theme.setAttribute('aria-label', theme.title);
  };
  theme.addEventListener('click', () => { setTheme(currentTheme() === 'day' ? 'night' : 'day'); syncTheme(); });
  syncTheme();

  bar.querySelector('[data-support]')?.addEventListener('click', openSupport);
  bar.querySelector('[data-clock]').addEventListener('click', () => {
    S.utc = !S.utc;
    try { localStorage.setItem('stratos.clock', S.utc ? 'utc' : 'local'); } catch (_) { /* private mode */ }
    paintClock();
  });
  renderStatus();
}

async function pollHealth() {
  try {
    const response = await fetch('/health', { headers: { Accept: 'application/json' }, cache: 'no-store' });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    S.health = await response.json();
  } catch (_) {
    S.health = null;
  }
  renderStatus();
}

/**
 * Mount the shared chrome. A page provides an empty `<header id="appbar">` and
 * `class="app-shell"` on its body; the Flight Deck has neither and brings its
 * own menu.
 */
export function mountShell({ page = 'home' } = {}) {
  S.page = page;
  const shell = S.root = document.querySelector('.app-shell') || document.body;
  const bar = document.getElementById('appbar');
  if (bar) {
    initTheme();
    buildBar(bar);
  }
  const rail = shell.querySelector('#tabs') || buildRail(shell);
  decorateRail(rail);

  let railTips = null;
  if (shell.classList.contains('app-shell')) {
    try {
      const saved = localStorage.getItem('stratos.rail');
      // The Flight Deck opens as an icon rail; only an explicit choice expands it.
      if (saved === 'open') delete shell.dataset.collapsed;
      else shell.dataset.collapsed = '1';
    } catch (_) {
      shell.dataset.collapsed = '1';
    }
    const toggle = shell.querySelector('[data-rail-toggle]');
    const tips = railTips = bindRailTips(shell, rail);
    const label = () => {
      const collapsed = shell.dataset.collapsed === '1';
      tips?.hide();
      // Expanded rows show their own label, so the native title is their tip;
      // icon rows use the focus-aware tooltip instead of a duplicate title.
      for (const item of rail.querySelectorAll('.tab')) {
        if (collapsed) item.removeAttribute('title');
        else if (item.dataset.label) item.setAttribute('title', item.dataset.label);
      }
      if (!toggle) return;
      const text = collapsed ? 'Expand sidebar' : 'Collapse sidebar';
      if (collapsed) toggle.removeAttribute('title');
      else toggle.title = text;
      toggle.setAttribute('aria-label', text);
      toggle.setAttribute('aria-expanded', collapsed ? 'false' : 'true');
      const span = toggle.querySelector('span');
      if (span) span.textContent = collapsed ? 'Expand' : 'Collapse';
      const glyph = toggle.querySelector('b');
      if (glyph) glyph.innerHTML = collapsed ? ICON.expand : ICON.collapse;
    };
    label();
    toggle?.addEventListener('click', () => {
      const collapsed = shell.dataset.collapsed === '1';
      if (collapsed) delete shell.dataset.collapsed;
      else shell.dataset.collapsed = '1';
      try { localStorage.setItem('stratos.rail', collapsed ? 'open' : 'collapsed'); } catch (_) { /* private mode */ }
      label();
    });
  }

  try {
    if (localStorage.getItem('stratos.clock') === 'local') S.utc = false;
  } catch (_) { /* private mode */ }

  if (S.timer) clearInterval(S.timer);
  if (S.clock) clearInterval(S.clock);
  if (bar) {
    pollHealth();
    S.timer = setInterval(() => { if (!document.hidden) pollHealth(); }, 15000);
    document.addEventListener('visibilitychange', () => { if (!document.hidden) pollHealth(); });
    // A minute-resolution clock: the timer only writes when the text changes.
    S.clock = setInterval(paintClock, 1000);
    paintClock();
  }

  // Check the published release manifest and watch for a waiting service
  // worker once per page. Both are background work: neither delays the first
  // frame, and the prompt only appears for a release that was not dismissed.
  import('./update-ui.js')
    .then(({ initAppUpdates }) => initAppUpdates({ desktop: window.stratosDesktop || null }))
    .catch(() => { /* the Settings update centre still works on demand */ });
  // After the update prompt has had its turn, so the two never stack.
  setTimeout(() => import('./pro.js').then(({ showEarlyOffer }) => showEarlyOffer()).catch(() => { /* the Pro page says it too */ }), 7000);

  window.StratosShell = {
    destroy: () => {
      if (S.timer) clearInterval(S.timer);
      if (S.clock) clearInterval(S.clock);
      S.timer = null;
      S.clock = null;
      railTips?.destroy();
      railTips = null;
    },
  };
  return window.StratosShell;
}

export default mountShell;
