/* The first-launch sign-in gate.
 *
 * A plain script on purpose: it runs in <head> before the tracker's own code, so
 * the sign-in page appears before the map starts to draw. A module would be
 * deferred until after the map had already initialised.
 *
 * Rules
 *   · Signed in — the app opens as usual.
 *   · "Skip for now" — the app opens and Settings offers the account later.
 *   · The demo flight (index.html#demo) — plays without being asked anything.
 *   · Neither — the sign-in page, with the destination remembered.
 *
 * Where it applies
 *   The public site and the desktop app. A page served by the bridge itself is
 *   exempt: the PC already handed this phone its own local session, and asking
 *   for an account there would break the live view. A development server on
 *   localhost is exempt for the same practical reason.
 *
 * What it is worth
 *   A prompt, not a lock. These are static files, so anyone who edits
 *   localStorage steps around it. The real boundary is the account API, which
 *   answers 401 to every data route without a valid session. The gate exists so
 *   a first launch starts with a clear choice instead of an empty map.
 */
(function () {
  'use strict';

  var TOKEN_KEY = 'stratos.account.token';
  var SKIP_KEY = 'stratos.account.skipped';
  var BASE_KEY = 'stratos.account.api';
  // Kept in step with DEFAULT_RELAY in js/lib/connect.js: a plain script loaded
  // before the modules cannot import it.
  var DEFAULT_API = 'https://stratos-relay.jadhariri108.workers.dev';
  var AUTH = 'auth.html';

  var protocol = location.protocol;
  var isFile = protocol === 'file:';
  var host = String(location.hostname || '');
  var localHost = host === 'localhost'
    || host === '127.0.0.1'
    || /^10\./.test(host)
    || /^192\.168\./.test(host)
    || /^172\.(1[6-9]|2\d|3[01])\./.test(host)
    || /\.local$/i.test(host);
  // The bridge's own pages, and a dev server, are already local and trusted.
  if (!isFile && (localHost || location.port === '8765')) return;

  function read(store, key) {
    try { return store.getItem(key) || ''; } catch (_) { return ''; }
  }

  function token() {
    return read(localStorage, TOKEN_KEY) || read(sessionStorage, TOKEN_KEY);
  }

  function skipped() {
    return read(localStorage, SKIP_KEY) === '1';
  }

  function forget() {
    try { localStorage.removeItem(TOKEN_KEY); } catch (_) { /* private mode */ }
    try { sessionStorage.removeItem(TOKEN_KEY); } catch (_) { /* private mode */ }
  }

  function nextTarget() {
    // A packaged app is loaded from file:, where an absolute path is not a route
    // on this app; the page name is what the destination needs to be.
    if (isFile) {
      var parts = location.pathname.split('/');
      return parts[parts.length - 1] + location.search + location.hash;
    }
    return location.pathname + location.search + location.hash;
  }

  function signInUrl() {
    return AUTH + '?next=' + encodeURIComponent(nextTarget());
  }

  function apiBase() {
    var configured = '';
    try { configured = String(window.STRATOS_ACCOUNT_API || '').trim(); } catch (_) { /* ignore */ }
    if (!configured) configured = read(localStorage, BASE_KEY);
    return (configured || DEFAULT_API).replace(/\/+$/, '');
  }

  var current = token();
  if (!current) {
    if (skipped() || location.hash === '#demo') return;
    location.replace(signInUrl());
    return;
  }

  // A stored token can be expired, or revoked from another device. Ask the
  // service; when it says no, clear the token and show the way back in. A
  // network failure is not a reason to throw a pilot out of a map that runs
  // from this machine.
  fetch(apiBase() + '/api/auth/session', {
    headers: { Authorization: 'Bearer ' + current, Accept: 'application/json' },
    cache: 'no-store',
    credentials: 'omit',
    mode: 'cors',
  }).then(function (response) {
    if (response.status === 401) {
      forget();
      location.replace(signInUrl());
      return null;
    }
    return response.ok ? response.json() : null;
  }).then(function (body) {
    if (body && body.user) askToShare(body.user);
  }).catch(function () { /* offline: the local app still runs */ });

  /* Stratos traffic sharing, asked once of accounts made before sign-up asked
     it (10 Dec 2026). The answer is kept in the account (shareAsked), so it
     holds on every device; the local flag covers a save that did not reach it. */
  var SHARE_CHOICE_SINCE = 1796952799000;
  var ASKED_KEY = 'stratos.share.asked';

  function askToShare(user) {
    var prefs = user.prefs || {};
    if (prefs.shareAsked || Number(prefs.publicLive) === 1) return;
    if (!(Number(user.createdAt) < SHARE_CHOICE_SINCE)) return;
    if (read(localStorage, ASKED_KEY).split(',').indexOf(String(user.id)) >= 0) return;
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', function () { showShareAsk(user); });
    } else showShareAsk(user);
  }

  function showShareAsk(user) {
    if (document.getElementById('share-ask')) return;
    var box = document.createElement('div');
    box.id = 'share-ask';
    box.setAttribute('role', 'dialog');
    box.setAttribute('aria-modal', 'true');
    box.setAttribute('aria-labelledby', 'share-ask-title');
    box.style.cssText = 'position:fixed;inset:0;z-index:2147483000;display:flex;align-items:center;justify-content:center;padding:20px;background:rgba(8,12,20,.55);font:15px/1.45 Inter,"Segoe UI",system-ui,sans-serif';
    box.innerHTML = '<div style="max-width:400px;width:100%;background:var(--ui,#17191c);color:var(--txt,#f1f2f3);border:1px solid var(--edge,#34393f);border-radius:14px;padding:22px 22px 18px;box-shadow:0 24px 60px rgba(0,0,0,.35)">'
      + '<h2 id="share-ask-title" style="margin:0 0 8px;font-size:19px;line-height:1.3">Show your aircraft on Stratos traffic?</h2>'
      + '<p style="margin:0 0 6px">Other Stratos pilots would see your callsign, aircraft, route and position on their map while you fly.</p>'
      + '<p style="margin:0 0 18px;color:var(--mut,#a5abb2);font-size:13px">You can change this at any time in Settings.</p>'
      + '<div style="display:flex;gap:10px;flex-wrap:wrap;justify-content:flex-end">'
      + '<button type="button" data-share="0" style="padding:10px 16px;border-radius:10px;border:1px solid var(--edge,#34393f);background:none;color:var(--txt,#f1f2f3);font:inherit;cursor:pointer">Keep it private</button>'
      + '<button type="button" data-share="1" style="padding:10px 16px;border-radius:10px;border:0;background:var(--pri,#f1f2f3);color:var(--on-pri,#101113);font:inherit;font-weight:600;cursor:pointer">Share my flight</button>'
      + '</div></div>';
    function answer(share) {
      var asked = read(localStorage, ASKED_KEY);
      try { localStorage.setItem(ASKED_KEY, (asked ? asked + ',' : '') + user.id); } catch (_) { /* private mode */ }
      box.remove();
      fetch(apiBase() + '/api/prefs', {
        method: 'PUT',
        headers: { Authorization: 'Bearer ' + current, 'Content-Type': 'application/json' },
        body: JSON.stringify({ prefs: { shareAsked: 1, publicLive: share ? 1 : 0 } }),
        credentials: 'omit',
        mode: 'cors',
      }).catch(function () { /* the local flag stops a second ask on this device */ });
    }
    box.querySelector('[data-share="1"]').addEventListener('click', function () { answer(true); });
    box.querySelector('[data-share="0"]').addEventListener('click', function () { answer(false); });
    document.body.appendChild(box);
    box.querySelector('[data-share="1"]').focus();
  }
})();
