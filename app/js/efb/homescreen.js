/* The home screen's widgets: showing them, and editing which ones there are.
 *
 * The layout is plain data (homewidgets.js), what a widget says is widgets.js,
 * and this file places the one with the other. A widget keeps its element for
 * as long as it is on screen, so an update never drops the keyboard's place or
 * restarts the map. Everything a drag does has a button that does it too.
 */

import { esc } from './common.js';
import { moveWidget, normaliseHome, placeWidget, removeWidget, resizeWidget, WIDGETS } from './homewidgets.js';
import { drawWidget, mountMap, sampleData, widgetLink } from './widgets.js';
import { glyph } from './icons.js';

const SIZE_NAMES = { small: 'Small', medium: 'Medium', large: 'Large' };
const kind = id => WIDGETS.find(widget => widget.id === id);
const calm = () => document.documentElement.dataset.efbMotion === 'reduced' || matchMedia('(prefers-reduced-motion: reduce)').matches;

/**
 * sides: { left, right } containers; data(): what the widgets draw from;
 * load()/save(layout): the stored layout; onEdit(on): the page's own changes.
 */
export function createHomeScreen({ sides, data, load, save, onEdit, gallery }) {
  let home = normaliseHome(load());
  let editing = false;
  const items = new Map();   // id: { el, face, html, map }
  const scroller = sides.left.closest('.hm-stage');

  /* ── showing ─────────────────────────────────────────────────────── */

  function draw(item, id, size, d) {
    const link = editing ? '' : widgetLink(id, d);
    if (!item.face || (item.face.tagName === 'A') !== Boolean(link)) {
      const face = document.createElement(link ? 'a' : 'div');
      face.className = 'w';
      if (item.face) item.face.replaceWith(face); else item.el.prepend(face);
      dropMap(item);
      item.face = face;
      item.html = null;
    }
    if (link) { item.face.href = `#/${link}`; item.face.dataset.open = link; }
    item.face.inert = editing;
    item.face.dataset.kind = id;
    item.face.dataset.size = size;
    const html = drawWidget(id, size, d);
    if (html !== item.html) { dropMap(item); item.html = html; item.face.innerHTML = html; }
    if (id === 'map') runMap(item, d);
  }

  function runMap(item, d) {
    const canvas = item.face.querySelector('canvas');
    if (!canvas) return;
    if (item.map) { item.map.sync(d); return; }
    if (item.starting === canvas) return;
    item.starting = canvas;
    mountMap(canvas).then(map => {
      item.starting = null;
      if (!canvas.isConnected) { map.destroy(); return; }
      item.map = map;
      map.sync(data());
    }).catch(() => { item.starting = null; });
  }
  function dropMap(item) { if (item.map) { item.map.destroy(); item.map = null; } }

  /** Bring every widget up to date with the flight. */
  function sync() {
    const d = data();
    for (const side of ['left', 'right']) for (const { id, size } of home[side]) { const item = items.get(id); if (item) draw(item, id, size, d); }
  }

  /** Put the elements where the layout says, then draw them. */
  function render() {
    const wanted = new Set([...home.left, ...home.right].map(item => item.id));
    for (const [id, item] of items) if (!wanted.has(id)) { dropMap(item); item.el.remove(); items.delete(id); }
    for (const side of ['left', 'right']) {
      home[side].forEach(({ id, size }, index) => {
        let item = items.get(id);
        if (!item) {
          const el = document.createElement('div');
          el.className = 'wd';
          el.dataset.widget = id;
          el.setAttribute('role', 'group');
          el.setAttribute('aria-label', kind(id).name);
          item = { el };
          items.set(id, item);
        }
        item.el.dataset.size = size;
        if (sides[side].children[index] !== item.el) sides[side].insertBefore(item.el, sides[side].children[index] || null);
        tools(item, id, size);
      });
      sides[side].classList.toggle('is-empty', !home[side].length);
    }
    sync();
  }

  function tools(item, id, size) {
    const old = item.el.querySelector('.wd-tools');
    item.el.tabIndex = editing ? 0 : -1;
    if (!editing) { if (old) old.remove(); item.el.removeAttribute('tabindex'); return; }
    const { name, sizes } = kind(id);
    const next = sizes[(sizes.indexOf(size) + 1) % sizes.length];
    const button = (act, icon, label) => `<button type="button" class="wd-b wd-${act}" data-act="${act}" title="${esc(label)}" aria-label="${esc(label)}"><i>${glyph(icon, 16)}</i></button>`;
    const box = document.createElement('div');
    box.className = 'wd-tools';
    box.innerHTML = button('remove', 'minusBold', `Remove ${name}`) + button('earlier', 'back', `Move ${name} earlier`) + button('later', 'next', `Move ${name} later`)
      + (sizes.length > 1 ? button('resize', 'grow', `Make ${name} ${SIZE_NAMES[next].toLowerCase()}`) : '');
    if (old) old.replaceWith(box); else item.el.append(box);
  }

  /* ── changing ────────────────────────────────────────────────────── */

  /** Run a change and let every widget slide from where it was. */
  function shift(change, except) {
    const before = new Map([...items].map(([id, item]) => [id, item.el.getBoundingClientRect()]));
    change();
    if (calm()) return;
    for (const [id, item] of items) {
      const from = before.get(id);
      if (id === except) continue;
      if (!from) { item.el.animate([{ opacity: 0, transform: 'scale(.9)' }, { opacity: 1, transform: 'none' }], { duration: 240, easing: 'ease-out' }); continue; }
      const to = item.el.getBoundingClientRect();
      const [x, y] = [from.left - to.left, from.top - to.top];
      if (Math.abs(x) + Math.abs(y) > 1) item.el.animate([{ transform: `translate(${x}px, ${y}px)` }, { transform: 'none' }], { duration: 260, easing: 'cubic-bezier(.2,.8,.2,1)' });
    }
  }

  function set(next) {
    // The keyboard stays on the widget, or on the button that was pressed.
    const at = document.activeElement;
    const from = at && at.closest('.wd');
    shift(() => { home = next; render(); });
    save(home);
    if (!from) return;
    const item = items.get(from.dataset.widget) || items.values().next().value;
    if (!item) return;
    (item.el === from && at.dataset.act && item.el.querySelector(`[data-act="${at.dataset.act}"]`) || item.el).focus({ preventScroll: true });
    item.el.scrollIntoView({ block: 'nearest', behavior: calm() ? 'auto' : 'smooth' });
  }

  function setEditing(on) {
    if (on === editing) return;
    editing = on;
    document.body.classList.toggle('is-editing', on);
    onEdit(on);
    render();
  }

  function act(name, id) {
    if (name === 'remove') set(removeWidget(home, id));
    if (name === 'resize') set(resizeWidget(home, id));
    if (name === 'earlier') set(moveWidget(home, id, -1));
    if (name === 'later') set(moveWidget(home, id, 1));
  }

  /* ── dragging ────────────────────────────────────────────────────── */

  let press = null;
  let swallow = false;   // the click that ends a long press or a drag

  function lift(event) {
    swallow = false;
    if (event.button > 0 || event.target.closest('.wd-tools button')) return;
    const el = event.target.closest('.wd');
    press = { el, id: el && el.dataset.widget, x: event.clientX, y: event.clientY, pointer: event.pointerId, over: '' };
    if (!editing && el) press.timer = setTimeout(() => { swallow = true; press = null; setEditing(true); }, 550);
    // A finger scrolls the page, so it has to rest on a widget before it picks it up.
    if (editing && el && event.pointerType !== 'mouse') { press.waiting = true; press.timer = setTimeout(() => { press.waiting = false; pick(); }, 180); }
  }

  function pick() {
    press.live = true;
    press.start = press.base = press.el.getBoundingClientRect();
    press.scroll = scroller.scrollTop;
    press.el.classList.add('is-held');
    press.el.style.transform = 'scale(1.03)';
    try { press.el.setPointerCapture(press.pointer); } catch (_) { /* a synthetic pointer */ }
    edge();
  }

  /** Near the top or bottom of the page, a held widget scrolls it. */
  function edge() {
    if (!press || !press.live) return;
    const box = scroller.getBoundingClientRect();
    const under = parseFloat(getComputedStyle(scroller).paddingBottom);   // the dock or tab bar covers this much
    const past = press.at ? Math.min(0, press.at.clientY - box.top - 56) + Math.max(0, press.at.clientY - box.bottom + under) : 0;
    const was = scroller.scrollTop;
    if (past) scroller.scrollTop += Math.max(-12, Math.min(12, past / 4));
    if (scroller.scrollTop !== was) drag(press.at);
    requestAnimationFrame(edge);
  }

  function drag(event) {
    if (!press || event.pointerId !== press.pointer) return;
    const [dx, dy] = [event.clientX - press.x, event.clientY - press.y];
    if (!press.live) {
      if (Math.hypot(dx, dy) < 6) return;
      clearTimeout(press.timer);
      if (!editing || !press.el || press.waiting) { press = null; return; }
      pick();
    }
    press.at = event;
    const follow = () => { press.el.style.transform = `translate(${event.clientX - press.x + press.start.left - press.base.left}px, ${event.clientY - press.y + press.start.top - press.base.top + scroller.scrollTop - press.scroll}px) scale(1.03)`; };
    follow();
    const at = target(event.clientX, event.clientY);
    const key = at ? `${at.side}:${at.id || ''}` : '';
    // One swap per widget crossed: the pointer has to leave it to swap again.
    if (key === press.over) return;
    press.over = '';
    if (!at) return;
    const here = home[at.side].findIndex(item => item.id === press.id);
    const there = at.id ? home[at.side].findIndex(item => item.id === at.id) : home[at.side].length;
    if (here >= 0 && !passed(at, here, there, event.clientX, event.clientY)) return;
    press.over = key;
    const { size } = [...home.left, ...home.right].find(item => item.id === press.id);
    shift(() => { home = placeWidget(home, { id: press.id, size }, at.side, there); render(); }, press.id);
    press.el.style.transform = '';
    press.base = press.el.getBoundingClientRect();
    press.scroll = scroller.scrollTop;
    follow();
  }

  /** Within one side, a widget gives way once the pointer is over its middle, and the
   *  end is past the last widget. Otherwise two sizes would keep changing places. */
  function passed(at, here, there, x, y) {
    const list = home[at.side];
    const box = items.get(at.id || list[list.length - 1].id).el.getBoundingClientRect();
    if (!at.id) return here < list.length - 1 && (y > box.bottom || (y > box.top && x > box.right));
    const moved = scroller.scrollTop - press.scroll;
    const sameRow = press.base.top - moved < box.bottom && press.base.bottom - moved > box.top;
    const beyond = sameRow ? x - (box.left + box.width / 2) : y - (box.top + box.height / 2);
    return here < there ? beyond >= 0 : beyond <= 0;
  }

  /** The widget, or the empty side, under a point. */
  function target(x, y) {
    const inside = el => { const r = el.getBoundingClientRect(); return x >= r.left && x <= r.right && y >= r.top && y <= r.bottom; };
    for (const [id, item] of items) if (id !== press.id && inside(item.el)) return { id, side: item.el.parentElement === sides.left ? 'left' : 'right' };
    const side = ['left', 'right'].find(name => inside(sides[name]));
    return side ? { side } : null;
  }

  function drop() {
    if (!press) return;
    clearTimeout(press.timer);
    const { live, el } = press;
    press = null;
    if (!live) return;
    swallow = true;
    const from = el.style.transform;
    el.style.transform = '';
    el.classList.remove('is-held');
    if (!calm()) el.animate([{ transform: from }, { transform: 'none' }], { duration: 220, easing: 'cubic-bezier(.2,.8,.2,1)' });
    save(home);
  }

  for (const side of Object.values(sides)) {
    side.addEventListener('pointerdown', lift);
    side.addEventListener('click', event => {
      if (swallow) { swallow = false; event.preventDefault(); event.stopPropagation(); return; }
      const button = event.target.closest('[data-act]');
      if (button) act(button.dataset.act, button.closest('.wd').dataset.widget);
    }, true);
    side.addEventListener('contextmenu', event => { if (event.target.closest('.wd') && (press || editing || swallow)) event.preventDefault(); });
    side.addEventListener('dragstart', event => event.preventDefault());
    side.addEventListener('keydown', event => {
      if (!editing || !event.target.classList.contains('wd')) return;
      const id = event.target.dataset.widget;
      const step = { ArrowLeft: 'earlier', ArrowUp: 'earlier', ArrowRight: 'later', ArrowDown: 'later', Delete: 'remove', Backspace: 'remove' }[event.key];
      if (step) { event.preventDefault(); act(step, id); }
    });
  }
  window.addEventListener('pointermove', drag);
  // Once a widget is in hand the page stays put; before that the finger scrolls it.
  scroller.addEventListener('touchmove', event => { if (press && press.live) event.preventDefault(); }, { passive: false });
  window.addEventListener('pointerup', drop);
  window.addEventListener('pointercancel', drop);

  /* ── adding: the gallery ─────────────────────────────────────────── */

  const chosen = {};
  function card({ id, name, about, sizes }) {
    const placed = [...home.left, ...home.right].find(item => item.id === id);
    const size = placed ? placed.size : chosen[id] || sizes[0];
    const real = data();
    const sample = { ...sampleData(), photo: real.photo, airline: real.airline, mark: real.mark };
    return `<article class="wg-card" data-card="${id}">
      <div class="wg-show" data-size="${size}"><div class="w" data-kind="${id}" data-size="${size}" inert>${drawWidget(id, size, sample, true)}</div></div>
      <div class="wg-text"><h3>${esc(name)}</h3><p>${esc(about)}</p></div>
      <div class="wg-row">${sizes.length > 1 && !placed ? `<span class="wg-sizes" role="group" aria-label="Size of ${esc(name)}">${sizes.map(s => `<button type="button" data-size-of="${id}" data-value="${s}" aria-pressed="${s === size}">${SIZE_NAMES[s]}</button>`).join('')}</span>` : '<span></span>'}
        ${placed ? `<button class="e-btn" type="button" data-take="${id}">Remove</button>` : `<button class="e-btn primary" type="button" data-give="${id}">Add</button>`}</div></article>`;
  }

  function fillGallery() {
    // What can still be added comes first.
    const on = new Set([...home.left, ...home.right].map(item => item.id));
    const order = [...WIDGETS.filter(w => !on.has(w.id)), ...WIDGETS.filter(w => on.has(w.id))];
    gallery.querySelector('.wg-list').innerHTML = order.map(card).join('');
  }
  function redrawCard(id, focus) {
    const old = gallery.querySelector(`[data-card="${id}"]`);
    old.outerHTML = card(kind(id));
    const next = gallery.querySelector(`[data-card="${id}"] ${focus}`);
    if (next) next.focus({ preventScroll: true });
  }

  gallery.addEventListener('click', event => {
    if (event.target === gallery || event.target.closest('[data-close]')) { gallery.close(); return; }
    const size = event.target.closest('[data-size-of]');
    if (size) { chosen[size.dataset.sizeOf] = size.dataset.value; redrawCard(size.dataset.sizeOf, `[data-value="${size.dataset.value}"]`); return; }
    const give = event.target.closest('[data-give]');
    if (give) {
      const id = give.dataset.give;
      set(placeWidget(home, { id, size: chosen[id] || kind(id).sizes[0] }));
      redrawCard(id, '[data-take]');
      return;
    }
    const take = event.target.closest('[data-take]');
    if (take) { set(removeWidget(home, take.dataset.take)); redrawCard(take.dataset.take, '[data-give]'); }
  });

  render();
  return {
    sync,
    setEditing,
    has: id => items.has(id),
    reset() { set(normaliseHome(null)); },
    openGallery() { fillGallery(); gallery.showModal(); gallery.querySelector('.wg-list').scrollTop = 0; },
    /** Leaving the home screen: finish editing and stop the map. */
    pause() { drop(); setEditing(false); for (const item of items.values()) { dropMap(item); if (item.face && item.face.dataset.kind === 'map') item.html = null; } },
  };
}
