/* Google Analytics, only after the visitor accepts (Quebec Law 25 / GDPR).
 * The Cloudflare build adds this script to every page of the hosted site. */
(function () {
  var ID = 'G-YXEVM7XW7R', KEY = 'stratos.analytics';
  var desktop = location.protocol === 'file:';
  if (/^(localhost|127\.0\.0\.1)$/.test(location.hostname)) return;

  // The desktop app runs from file:, where gtag cannot keep cookies: it reports one
  // launch per start to the account server, which forwards it to GA.
  function launch() {
    try { if (sessionStorage.getItem('stratos.launched')) return; sessionStorage.setItem('stratos.launched', '1'); } catch (_) {}
    var cid; try { cid = localStorage.getItem('stratos.cid'); if (!cid) { cid = Math.floor(Math.random() * 1e9) + '.' + Math.floor(Date.now() / 1000); localStorage.setItem('stratos.cid', cid); } } catch (_) { cid = '0.' + Date.now(); }
    var send = function (version) {
      fetch('https://stratos-relay.jadhariri108.workers.dev/api/telemetry/launch', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ cid: cid, version: String(version || ''), platform: navigator.platform || '' }),
      }).catch(function () {});
    };
    var d = window.stratosDesktop;
    if (d && d.getVersion) d.getVersion().then(send, function () { send(''); }); else send('');
  }

  function load() {
    if (desktop) return launch();
    window.dataLayer = window.dataLayer || [];
    window.gtag = function () { dataLayer.push(arguments); };
    gtag('js', new Date());
    gtag('config', ID, { anonymize_ip: true });
    var s = document.createElement('script');
    s.async = true; s.src = 'https://www.googletagmanager.com/gtag/js?id=' + ID;
    document.head.appendChild(s);
  }

  var choice; try { choice = localStorage.getItem(KEY); } catch (_) {}
  if (choice === 'yes') return load();
  if (choice === 'no') return;

  function ask() {
    var b = document.createElement('div');
    b.setAttribute('role', 'dialog'); b.setAttribute('aria-label', 'Analytics cookies');
    b.style.cssText = 'position:fixed;left:12px;right:12px;bottom:12px;z-index:2147483647;max-width:520px;margin:0 auto;padding:14px 16px;border-radius:14px;background:var(--ui,#17191c);color:var(--txt,#f1f2f3);border:1px solid var(--edge,#34393f);box-shadow:0 8px 30px rgba(0,0,0,.5);font:14px/1.45 Inter,system-ui,sans-serif;display:flex;flex-wrap:wrap;gap:10px;align-items:center';
    b.innerHTML = '<span style="flex:1 1 260px">Stratos uses Google Analytics cookies to see which features pilots use. OK?</span>' +
      '<button type="button" data-a="no" style="padding:8px 14px;border-radius:10px;border:1px solid var(--edge,#34393f);background:none;color:inherit;font:inherit;cursor:pointer">Decline</button>' +
      '<button type="button" data-a="yes" style="padding:8px 14px;border-radius:10px;border:0;background:var(--pri,#f1f2f3);color:var(--on-pri,#101113);font:600 14px Inter,system-ui,sans-serif;cursor:pointer">Accept</button>';
    b.addEventListener('click', function (e) {
      var a = e.target.getAttribute && e.target.getAttribute('data-a'); if (!a) return;
      try { localStorage.setItem(KEY, a); } catch (_) {}
      b.remove(); if (a === 'yes') load();
    });
    document.body.appendChild(b);
  }
  if (document.body) ask(); else document.addEventListener('DOMContentLoaded', ask);
})();
