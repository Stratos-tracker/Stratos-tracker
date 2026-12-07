/* Google Analytics, only after the visitor accepts (Quebec Law 25 / GDPR).
 * The Cloudflare build adds this script to every page of the hosted site. */
(function () {
  var ID = 'G-YXEVM7XW7R', KEY = 'stratos.analytics';
  if (location.protocol === 'file:' || /^(localhost|127\.0\.0\.1)$/.test(location.hostname)) return;

  function load() {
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
    b.style.cssText = 'position:fixed;left:12px;right:12px;bottom:12px;z-index:2147483647;max-width:520px;margin:0 auto;padding:14px 16px;border-radius:12px;background:#0e131a;color:#e9eef4;border:1px solid rgba(255,255,255,.12);box-shadow:0 8px 30px rgba(0,0,0,.5);font:14px/1.45 Inter,system-ui,sans-serif;display:flex;flex-wrap:wrap;gap:10px;align-items:center';
    b.innerHTML = '<span style="flex:1 1 260px">Stratos uses Google Analytics cookies to see which features pilots use. OK?</span>' +
      '<button type="button" data-a="no" style="padding:8px 14px;border-radius:999px;border:1px solid rgba(255,255,255,.25);background:none;color:inherit;font:inherit;cursor:pointer">Decline</button>' +
      '<button type="button" data-a="yes" style="padding:8px 14px;border-radius:999px;border:0;background:#4c9bff;color:#fff;font:600 14px Inter,system-ui,sans-serif;cursor:pointer">Accept</button>';
    b.addEventListener('click', function (e) {
      var a = e.target.getAttribute && e.target.getAttribute('data-a'); if (!a) return;
      try { localStorage.setItem(KEY, a); } catch (_) {}
      b.remove(); if (a === 'yes') load();
    });
    document.body.appendChild(b);
  }
  if (document.body) ask(); else document.addEventListener('DOMContentLoaded', ask);
})();
