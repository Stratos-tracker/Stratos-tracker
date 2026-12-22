/* EFB · Checklists. Laid out like an aircraft's electronic checklist: the
 * sections down the side, one of them open, each line white until it is checked
 * and green after. The profiles are community simulator aids and say so.
 *
 * Checked items and saved lines stay on this device.
 */

import { esc, currentPlan } from './common.js';
import {
  CHECKLIST_PROFILES, GENERIC_PROFILE, detectAircraft, itemKey, nextIncompleteSection, progressOf, sectionsOf,
} from '../lib/checklists.js';
import { glyph } from './icons.js';
import { tabs } from './ui.js';

const CHECK_KEY = 'stratos.efb.checklist.';
// Named before this app was renamed; kept so saved lines are still there.
const BOOKMARKS_KEY = 'stratos.efb.documents.bookmarks';
const PROFILES = [...CHECKLIST_PROFILES, GENERIC_PROFILE];
const KINDS = [['normal', 'Normal'], ['supplementary', 'Supplementary'], ['emergency', 'Emergency'], ['saved', 'Saved lines']];

function loadJson(key, fallback) {
  try { return JSON.parse(localStorage.getItem(key) || 'null') ?? fallback; } catch (_) { return fallback; }
}
function saveJson(key, value) {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch (_) { /* private mode */ }
}
const nameOf = profile => profile.label || profile.key;

export async function mount(root, ctx) {
  const reported = currentPlan()?.ofp?.aircraft?.icao || '';
  const matched = detectAircraft({ aircraft: reported }).profileKey;
  let profile = PROFILES.find(item => item.key === matched) || GENERIC_PROFILE;
  let checks = loadJson(CHECK_KEY + profile.key, {});
  let saved = loadJson(BOOKMARKS_KEY, []);
  let kind = 'normal';
  let open = nextIncompleteSection(profile, checks)?.section.key || null;
  let query = '';

  const countDone = section => section.items.filter((_, index) => checks[itemKey(section.key, index)]).length;

  /* A line: the item, a dotted leader, and the answer expected. */
  function line(section, item, index, owner = profile) {
    const key = itemKey(section.key, index);
    const ref = `${owner.key}:${section.key}.${index}`;
    const box = kind === 'saved' ? '' : `<input type="checkbox" data-check="${esc(key)}" ${checks[key] ? 'checked' : ''}>`;
    return `<div class="ck-line"><label>${box}<span>${esc(item.action)}</span><i></i><b>${esc(item.expect || '')}</b>${item.note ? `<em>${esc(item.note)}</em>` : ''}</label>
      <button type="button" data-save="${esc(ref)}" aria-pressed="${saved.includes(ref)}" aria-label="${saved.includes(ref) ? 'Remove from saved lines' : 'Save this line'}">${glyph('star')}</button></div>`;
  }

  function savedLines() {
    const groups = new Map();
    for (const ref of saved) {
      const [profileKey, itemRef = ''] = ref.split(':');
      const dot = itemRef.lastIndexOf('.');
      const owner = PROFILES.find(item => item.key === profileKey);
      const section = (owner?.sections || []).find(item => item.key === itemRef.slice(0, dot));
      const index = Number(itemRef.slice(dot + 1));
      if (!section?.items[index]) continue;
      const title = `${nameOf(owner)}, ${section.title}`;
      groups.set(title, (groups.get(title) || '') + line(section, section.items[index], index, owner));
    }
    if (!groups.size) return '<div class="e-empty"><b>No saved lines</b><p>Press the star beside a line to keep it here.</p></div>';
    return [...groups].map(([title, lines]) => `<section class="e-card ck-page"><h3>${esc(title)}</h3>${lines}</section>`).join('');
  }

  function page(section) {
    const done = countDone(section);
    const complete = done === section.items.length;
    const all = sectionsOf(profile, kind);
    const next = all[all.indexOf(section) + 1];
    return `<section class="e-card ck-page"><h3>${esc(section.title)}<span class="e-spacer"></span><em>${done} of ${section.items.length}</em></h3>
      ${section.items.map((item, index) => line(section, item, index)).join('')}
      <footer>${complete ? `<b>${esc(section.title)} complete</b>` : `<span>${section.items.length - done} left</span>`}<span class="e-spacer"></span>
        ${next ? `<button type="button" class="e-btn ${complete ? 'primary' : ''}" data-open="${esc(next.key)}">${esc(next.title)}</button>` : ''}</footer></section>`;
  }

  function render() {
    const progress = progressOf(profile, checks);
    const sections = kind === 'saved' ? [] : sectionsOf(profile, kind);
    const current = sections.find(section => section.key === open) || sections[0];
    const wanted = query.trim().toLowerCase();
    let body;
    if (wanted && kind !== 'saved') {
      const hits = sections.map(section => [section, section.items.map((item, index) => (`${item.action} ${item.expect} ${item.note || ''}`.toLowerCase().includes(wanted) ? line(section, item, index) : '')).join('')]).filter(([, lines]) => lines);
      body = hits.map(([section, lines]) => `<section class="e-card ck-page"><h3>${esc(section.title)}</h3>${lines}</section>`).join('')
        || `<div class="e-empty"><b>Nothing matches</b><p>No line in this list contains “${esc(query)}”.</p></div>`;
    } else if (kind === 'saved') body = savedLines();
    else body = current ? page(current) : `<div class="e-empty"><b>Nothing here</b><p>The ${esc(nameOf(profile))} profile has no ${esc(kind)} checklists.</p></div>`;

    root.innerHTML = `${tabs(KINDS, kind, 'Checklists')}
      <div class="find"><select class="e-select ck-type" aria-label="Aircraft">${PROFILES.map(item => `<option value="${esc(item.key)}" ${item === profile ? 'selected' : ''}>${esc(nameOf(item))}</option>`).join('')}</select>
        <div class="e-search">${glyph('search')}<input class="e-input" value="${esc(query)}" placeholder="Find a line" aria-label="Find a line"></div><span class="e-spacer"></span>
        <span class="ck-total ${progress.complete ? 'is-ok' : ''}">${progress.done} of ${progress.total} normal items</span><button class="e-btn" type="button" data-reset ${Object.values(checks).some(Boolean) ? '' : 'disabled'}>Reset</button></div>
      <div class="ck">${sections.length ? `<nav class="e-card" aria-label="Sections">${sections.map(section => {
        const done = countDone(section);
        return `<button type="button" data-open="${esc(section.key)}" ${section === current && !wanted ? 'aria-current="true"' : ''} class="${done === section.items.length ? 'done' : ''}"><span>${esc(section.title)}</span><i>${done === section.items.length ? glyph('check') : `${done}/${section.items.length}`}</i></button>`;
      }).join('')}</nav>` : ''}<div class="stack">${body}</div></div>
      <p class="e-hint gap">${esc(nameOf(profile))}: ${esc(profile.disclaimer || GENERIC_PROFILE.disclaimer)}</p>`;
    ctx.setSubtitle(nameOf(profile));
  }

  root.addEventListener('click', event => {
    const key = event.target.closest('button');
    if (!key || !root.contains(key)) return;
    if (key.dataset.tab) { kind = key.dataset.tab; open = null; query = ''; } else if (key.dataset.open) { open = key.dataset.open; query = ''; } else if (key.dataset.save) {
      saved = saved.includes(key.dataset.save) ? saved.filter(ref => ref !== key.dataset.save) : [...saved, key.dataset.save].slice(-200);
      saveJson(BOOKMARKS_KEY, saved);
    } else if ('reset' in key.dataset) { checks = {}; saveJson(CHECK_KEY + profile.key, checks); open = null; } else return;
    render();
  });
  root.addEventListener('change', event => {
    if (event.target.dataset.check) {
      const key = event.target.dataset.check;
      checks[key] = event.target.checked;
      saveJson(CHECK_KEY + profile.key, checks);
      render();
      root.querySelector(`[data-check="${CSS.escape(key)}"]`)?.focus();
    } else if (event.target.matches('.ck-type')) {
      profile = PROFILES.find(item => item.key === event.target.value) || GENERIC_PROFILE;
      checks = loadJson(CHECK_KEY + profile.key, {});
      open = nextIncompleteSection(profile, checks)?.section.key || null;
      render();
    }
  });
  root.addEventListener('input', event => {
    if (!event.target.closest('.e-search')) return;
    query = event.target.value;
    render();
    const input = root.querySelector('.e-search input');
    input.focus();
    input.setSelectionRange(query.length, query.length);
  });
  render();
}
