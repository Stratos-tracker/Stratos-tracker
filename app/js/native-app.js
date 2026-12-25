/* Runs only inside the Stratos iPhone/iPad app (ios-app/: a Capacitor shell that
 * loads this site). Everywhere else it returns on the first line.
 *
 * The page does not bundle @capacitor/core: the app injects its native bridge
 * into this site, and window.Capacitor.nativePromise / nativeCallback reach the
 * plugins listed in ios-app/package.json directly.
 */
(function () {
  if (!/StratosApp\/iOS/.test(navigator.userAgent)) return;
  var cap = window.Capacitor;
  var call = function (plugin, method, options) {
    return cap && cap.nativePromise ? cap.nativePromise(plugin, method, options || {}) : Promise.reject(new Error('No native bridge'));
  };
  var on = function (plugin, eventName, fn) {
    if (cap && cap.nativeCallback) cap.nativeCallback(plugin, 'addListener', { eventName: eventName }, fn);
  };

  document.documentElement.classList.add('ios-app');
  // App Store rule 3.1.1: Pro is sold on the website only, so the app shows no way to buy it.
  var style = document.createElement('style');
  style.textContent = '.ios-app .rail-pro,.ios-app .pro-btn,.ios-app button.buy,.ios-app #manage{display:none!important}';
  document.head.appendChild(style);

  // Google refuses sign-in inside an embedded web view, so every provider runs in the
  // system browser sheet; the relay sends it back as stratosapp://open/app/<page>#oauth=…
  window.StratosNative = {
    openAuth: function (url) { return call('Browser', 'open', { url: url, presentationStyle: 'popover' }); },
  };
  on('App', 'appUrlOpen', function (event) {
    var match = /^stratosapp:\/\/open(\/app\/[A-Za-z0-9_-]+\.html)(#[^#]*)?$/.exec((event && event.url) || '');
    if (!match) return;
    call('Browser', 'close').catch(function () {});
    var hash = match[2] || '';
    if (location.pathname === match[1]) { location.hash = hash; location.reload(); } // same page: the hash alone would not re-run the sign-in
    else location.href = match[1] + hash;
  });

  // The EFB and the live map are meant to sit on a cockpit mount: keep the screen on there. The site drops ".html".
  if (/\/(efb|live)(\.html)?$/.test(location.pathname)) call('KeepAwake', 'keepAwake').catch(function () {});

  // Flight events from the account live feed (LiveFeed dispatches stratos:live with each frame).
  var lastAirborne = null, asked = false, arrivalAt = 0, demoArrival = false;
  var notify = function (id, title, body, at) {
    var n = { id: id, title: title, body: body };
    if (at) n.schedule = { at: at, allowWhileIdle: true };
    return call('LocalNotifications', 'schedule', { notifications: [n] }).catch(function () {});
  };
  // Top of descent, 10,000 ft and the landing rate (js/lib/flightalerts.js; Pro, which the app keeps open).
  var alertMemo = {}, flightAlerts = null;
  import('./lib/flightalerts.js').then(function (m) { flightAlerts = m.flightAlerts; }).catch(function () {});
  window.addEventListener('stratos:live', function (event) {
    var s = event.detail && event.detail.snapshot;
    if (!s) return;
    var demo = Boolean(event.detail.demo); // a few minutes long: show each notification as it happens
    if (flightAlerts) flightAlerts(alertMemo, s).forEach(function (a) { if (document.hidden || demo) notify(a.id, a.title, a.body); });
    if (!asked) { asked = true; call('LocalNotifications', 'requestPermissions').catch(function () {}); }
    var route = s.route || {};
    var airborne = !s.onGround;
    var flight = (s.callsign || 'Your flight') + (route.dep && route.dest ? ' ' + route.dep + '→' + route.dest : '');
    // Only when the app is in the background: on screen the pilot already sees it.
    if (lastAirborne !== null && lastAirborne !== airborne && (document.hidden || demo)) {
      notify(1, airborne ? 'Airborne' : 'Landed', flight + (airborne ? ' is in the air.' : ' is on the ground' + (route.dest ? ' at ' + route.dest : '') + '.'));
    }
    lastAirborne = airborne;
    // A reminder ten minutes before arrival, scheduled ahead so it fires with the phone locked.
    var eta = Number(route.etaMinutes);
    if (demo) {
      if (airborne && eta <= 10 && !demoArrival) { demoArrival = true; notify(2, 'About 10 minutes to arrival', flight + ' is nearly at ' + route.dest + '.'); }
      return;
    }
    if (airborne && eta > 12) {
      var at = Date.now() + (eta - 10) * 60000;
      if (Math.abs(at - arrivalAt) > 120000) {
        arrivalAt = at;
        call('LocalNotifications', 'cancel', { notifications: [{ id: 2 }] }).catch(function () {}).then(function () {
          notify(2, 'About 10 minutes to arrival', flight + (route.dest ? ' is nearly at ' + route.dest + '.' : ' is nearly there.'), new Date(at));
        });
      }
    } else if (!airborne && arrivalAt) {
      arrivalAt = 0;
      call('LocalNotifications', 'cancel', { notifications: [{ id: 2 }] }).catch(function () {});
    }
  });
})();
