/* EFB · SimBrief. The real SimBrief site as a page, in the desktop app. The
 * pilot signs in on SimBrief's own page and Stratos never sees the password;
 * when SimBrief shows a new briefing, Stratos imports it. A browser may block
 * that sign-in inside another page, so there SimBrief opens in a new tab. */

import { esc, currentPlan, refreshPlan } from './common.js';
import { validateSimbriefId } from '../lib/simbrief.js';

const SITE = 'https://dispatch.simbrief.com';

/** Where the page opens: the flight handed over by Route Finder, or a new one. */
export function simbriefStart(params) {
  const query = new URLSearchParams();
  for (const key of ['airline', 'fltnum', 'type', 'orig', 'dest']) if (params.get(key)) query.set(key, params.get(key));
  return query.toString() ? `${SITE}/options/custom?${query}` : `${SITE}/options/new`;
}

/** SimBrief moves to this address when a plan has been generated. */
export function isNewBriefing(url) {
  try { const { origin, pathname } = new URL(url); return origin === SITE && /^\/briefing\/latest\/?$/.test(pathname); } catch (_) { return false; }
}

export async function mount(root, ctx) {
  const start = simbriefStart(ctx.params);
  if (!window.stratosDesktop?.simbriefPage) {
    root.innerHTML = `<div class="e-empty"><b>SimBrief opens in a new tab here</b><p>Plan your flight there, then come back and import it. In the Stratos desktop app, SimBrief opens on this page.</p>
      <div class="e-row"><a class="e-btn primary" href="${esc(start)}" target="_blank" rel="noopener">Open SimBrief</a><button class="e-btn" type="button" data-import>Import plan</button></div></div>`;
    return null;
  }

  let destroyed = false;
  let last = '';

  async function load(view) {
    // The Pilot ID SimBrief shows on its own page saves the pilot typing it once more.
    const found = currentPlan().simbriefId ? null : validateSimbriefId(await view.executeJavaScript('String(simbrief.user.pilot_id || "")').catch(() => ''));
    const { ofp, error } = await refreshPlan(found?.ok ? found.id : '');
    if (destroyed) return;
    if (error) ctx.notify(error, 'warn');
    else ctx.notify(`Plan loaded: ${[ofp.origin?.icao, ofp.destination?.icao].filter(Boolean).join(' to ')}.`);
  }

  function open(url) {
    root.innerHTML = '<webview class="sb-view" partition="persist:simbrief" allowpopups></webview>';
    const view = root.firstElementChild;
    const moved = event => {
      if (event.isMainFrame === false || event.url === last) return;
      last = event.url;
      if (isNewBriefing(last)) void load(view);
    };
    view.addEventListener('did-navigate', moved);
    view.addEventListener('did-navigate-in-page', moved);
    view.addEventListener('did-fail-load', event => {
      // -3 is a load that another one replaced, not a failure.
      if (!event.isMainFrame || event.errorCode === -3 || destroyed) return;
      root.innerHTML = '<div class="e-empty" role="status"><b>SimBrief could not be reached</b><p>Check the internet connection.</p><div class="e-row"><button class="e-btn primary" type="button">Try again</button></div></div>';
      root.querySelector('button').addEventListener('click', () => open(url));
    });
    view.src = url;
  }

  open(start);
  return { destroy() { destroyed = true; } };
}
