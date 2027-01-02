import { RESOURCE_MODES, detectResourceMode } from '../lib/telemetry.js';
import { getSetting, setSetting, exportBackup, importBackup, getAllSettings, getFlights, downloadJson } from '../lib/store.js';
import { importFlightFiles } from '../lib/importers.js';
import {
  bridgeHealth, syncLogbook, relayStatus, pairRelay, unpairRelay,
  relayDevices, revokeRelayDevice, defaultBridgeBase, isHostedPage,
  newPairing, pairingStatus, revokePairing, forgetPairedPhone,
} from '../bridge.js';
import { esc, fmtDateTime, relTime, toast, pickFile, pickFiles, onFileDrop, currentTheme, setTheme } from '../ui.js';
import { APP_VERSION } from '../lib/version.js';
import { mountUpdateCenter } from '../update-ui.js';
import { loadSimbriefId, saveSimbriefId, clearSimbriefId, validateSimbriefId } from '../lib/simbrief.js';
import { DEFAULT_MAP_SETTINGS, readMapSettings, writeMapSettings } from '../lib/mapsettings.js';
import { savedToken, savedUser, logout } from '../account/api.js';
import { PLANE } from '../efb/icons.js';

/* The sections in list order; `gap` starts a new group. */
const SECTIONS = [
  { id: 'account', label: 'Account', icon: '<circle cx="12" cy="8" r="3.800"/><path d="M4.500 20a7.500 7.500 0 0 1 15 0"/>' },
  { id: 'appearance', label: 'Appearance', gap: true, icon: '<circle cx="12" cy="12" r="8.500"/><path d="M12 3.500v17M12 8h6.500M12 12h8.500M12 16h6.500"/>' },
  { id: 'map', label: 'Map', icon: '<path d="m9 4-6 2.200v14L9 18l6 2.500 6-2.200V4l-6 2.500z"/><path d="M9 4v14M15 6.500v14"/>' },
  { id: 'simulator', label: 'Simulator', gap: true, icon: '<path d="M3 4.500h18v11.500H3zM8.500 20h7M12 16v4"/>' },
  { id: 'phone', label: 'Phone access', icon: '<rect x="7" y="2.500" width="10" height="19" rx="2.200"/><path d="M10.500 18.500h3"/>' },
  { id: 'planning', label: 'Flight planning', icon: '<circle cx="5.500" cy="18.500" r="2.500"/><circle cx="18.500" cy="5.500" r="2.500"/><path d="M8 18.500h7a3.500 3.500 0 0 0 0-7H9a3.500 3.500 0 0 1 0-7h7"/>' },
  { id: 'data', label: 'Data', gap: true, icon: '<path d="M4 8h16v12H4zM3 4h18v4H3zM10 12h4"/>' },
  { id: 'updates', label: 'Updates', icon: '<path d="M19 12a7 7 0 1 1-2.200-5.100M19 4v4h-4"/>' },
  { id: 'about', label: 'About', icon: '<circle cx="12" cy="12" r="8.500"/><path d="M12 11v5.500M12 7.500v.2"/>' },
];

const lineIcon = paths => `<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.600" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths}</svg>`;

/** One setting: what it is on the left, its control on the right. `target` ties the label to the control. */
const row = (title, help = '', control = '', target = '', kind = '') => `<div class="set-row ${kind}"><div class="set-text">${target ? `<label for="${target}">${title}</label>` : `<b>${title}</b>`}${help ? `<span>${help}</span>` : ''}</div>${control ? `<div class="set-ctl">${control}</div>` : ''}</div>`;

const facts = pairs => `<dl class="set-facts">${pairs.filter(Boolean).map(([name, value]) => `<div><dt>${name}</dt><dd>${value}</dd></div>`).join('')}</dl>`;

/** A small piece of the map in one theme, with that theme's colours from tokens.css. */
const themePicture = theme => {
  const [sea, land, coast, panel, text] = {
    night: ['#101316', '#1c1f22', '#444c53', '#17191c', '#f1f2f3'],
    day: ['#ccd6dc', '#f3f4f5', '#93a4ae', '#fff', '#0b1220'],
    contrast: ['#000', '#080808', '#fff', '#000', '#ff0'],
  }[theme];
  return `<svg viewBox="0 0 160 96" aria-hidden="true"><path fill="${sea}" d="M0 0h160v96H0z"/><path fill="${land}" stroke="${coast}" d="M70-2c-8 14 6 22 0 34s-22 10-20 26 14 18 12 42h100V-2z"/>
    <path fill="none" stroke="#c04cc0" stroke-width="2" d="M56 74 104 50l64-18"/><path fill="#e040fb" d="M0-6 4.500 5 0 2.500-4.500 5z" transform="translate(58 73) rotate(63)"/>
    <path fill="${panel}" stroke="${coast}" stroke-width=".6" d="M8 10h36v52H8z"/><path stroke="${text}" stroke-width="2.500" d="M13 18h18"/><path stroke="${text}" stroke-opacity=".4" stroke-width="2" d="M13 27h26M13 34h22M13 41h26"/></svg>`;
};

/** Your aircraft as the Flight Deck draws it: the same sizes, edge and trail colours. */
const mapPicture = ({ color, size, halo, trail, trailWidth, icon }) => {
  const flown = 'M-20 192C90 176 150 147 270 118';
  const s = 11 * size;
  const symbol = icon === 'aircraft'
    ? `<path d="${PLANE}" transform="scale(${(42 * size / 44).toFixed(3)})" stroke-width="${(3 / (42 * size / 44)).toFixed(2)}"/>`
    : `<path d="M0 ${-1.25 * s}L${0.95 * s} ${s}L0 ${0.5 * s}L${-0.95 * s} ${s}Z" stroke-width="3"/>`;
  return `<path class="land" d="M-10-10h250c-14 26 22 44 6 70s-60 20-74 48-60 30-84 26-60 10-98 2zM420 210c4-30 40-34 52-58s50-22 66-46 60-34 112-30v140z"/>
    <g fill="none" stroke-linecap="round" stroke-linejoin="round">
      ${trail ? `<path stroke="#1b0a2a" stroke-width="${7 * trailWidth}" d="${flown}"/><path stroke="#6d28d9" stroke-width="${4 * trailWidth}" d="${flown}"/>` : ''}
      <path stroke="#c04cc0" stroke-width="3" d="M270 118 410 84"/><path stroke="#f59e0b" stroke-width="3" d="m410 84 92 14"/><path stroke="#f472b6" stroke-width="3" d="m502 98 58 34"/></g>
    <circle class="point" cx="410" cy="84" r="4.500"/><circle class="point" cx="502" cy="98" r="4.500"/><path class="runway" d="m560 132 24 14"/>
    <g transform="translate(270 118) rotate(76.400)" fill="${color}" stroke="#1b0a2a" stroke-linejoin="round" paint-order="stroke">${symbol}${halo ? `<circle r="${19 + 6 * size}" fill="none" stroke="${color}" stroke-width="1.500" opacity=".32"/>` : ''}</g>`;
};

export async function mount(root, ctx) {
  let mode = (await getSetting('resourceMode', detectResourceMode()).catch(() => detectResourceMode())) || 'normal';
  if (!RESOURCE_MODES[mode]) mode = 'normal';
  let health = ctx.health;
  let relay = null;
  let devices = [];
  let busy = false;
  let relayUrl = 'https://';
  let account = { token: savedToken(), user: savedUser() };
  let note = null;   // { at: section, text, bad }: the last answer to something pressed there
  let open = ctx.params?.get('panel') || '';
  let desktopStatus = null;
  let diagnostics = null;
  let pairing = null;
  let pairingInfo = null;
  let pairingExpiresAt = 0;
  let pairingTimer = null;
  let pairingPoll = null;
  let pairingClaimedAt = 0;
  // The update centre owns its own DOM and state. It is mounted once into a
  // detached host and moved into the card on every render, so a bridge refresh
  // never throws away a download in progress.
  let updateHost = null;
  const desktop = window.stratosDesktop || null;
  let simbriefId = loadSimbriefId(localStorage);
  let simbriefMessage = null;
  let mapSettings = readMapSettings(localStorage);

  async function refreshBridge({ quiet = false } = {}) {
    busy = true;
    render();
    try {
      health = await bridgeHealth(defaultBridgeBase(), 3500);
    } catch (error) {
      if (error.name === 'BridgeAuthError') note = { at: 'simulator', bad: true, text: 'The bridge is running but this browser is not unlocked. Open the unlock page and enter the access token.' };
      else if (!quiet) note = { at: 'simulator', bad: true, text: `Stratos on this PC did not answer: ${error.message}` };
      if (desktop) {
        try { desktopStatus = await desktop.getStatus(); } catch (_) { desktopStatus = null; }
      }
    }
    busy = false;
    render();
  }

  async function refreshRelay() {
    try {
      relay = await relayStatus(defaultBridgeBase());
      if (relay.configured) {
        devices = await relayDevices(defaultBridgeBase()).then(data => data.devices || []).catch(() => []);
      } else {
        devices = [];
      }
    } catch (error) {
      relay = { configured: false, lastError: error.message };
      devices = [];
    }
    render();
  }

  /* ── Local phone pairing ─────────────────────────────────────── */
  async function refreshPairingInfo() {
    try { pairingInfo = await pairingStatus(defaultBridgeBase()); }
    catch (_) { pairingInfo = null; }
  }

  function pairedPhones() {
    return Array.isArray(pairingInfo?.devices) ? pairingInfo.devices : [];
  }

  function qrSvg(text) {
    try {
      if (!window.qrcode) return '<p class="help">The QR library did not load. Use the URL and code instead.</p>';
      const qr = window.qrcode(0, 'M');
      qr.addData(text);
      qr.make();
      return qr.createSvgTag({ cellSize: 4, margin: 2, scalable: true });
    } catch (error) {
      return `<p class="help">Could not draw the QR code (${esc(error.message)}). Use the URL and code instead.</p>`;
    }
  }

  function paintPairing() {
    if (!pairing) return;
    const qr = document.getElementById('pair-qr');
    if (qr && !qr.dataset.painted) {
      qr.innerHTML = qrSvg(pairing.url);
      qr.dataset.painted = '1';
    }
    const countdown = document.getElementById('pair-countdown');
    if (countdown) {
      const left = Math.max(0, Math.round((pairingExpiresAt - Date.now()) / 1000));
      countdown.textContent = left > 0
        ? `Code valid for ${left} s. Waiting for the phone…`
        : 'This code has expired. Show a new one.';
    }
  }

  function stopPairTimers() {
    clearInterval(pairingTimer);
    clearInterval(pairingPoll);
    pairingTimer = null;
    pairingPoll = null;
  }

  function startPairTimers() {
    stopPairTimers();
    pairingTimer = setInterval(paintPairing, 1000);
    pairingPoll = setInterval(async () => {
      if (!pairing) return;
      const before = pairingClaimedAt;
      await refreshPairingInfo();
      if (pairingInfo && pairingInfo.claimedAt && pairingInfo.claimedAt !== before) {
        pairingClaimedAt = pairingInfo.claimedAt;
        stopPairTimers();
        pairing = null;
        toast('Phone paired. Open Checklists on the phone to see this flight.', 'good');
        await refreshPairingInfo();
        render();
        return;
      }
      if (Date.now() > pairingExpiresAt + 5000) {
        stopPairTimers();
      }
    }, 2500);
  }

  async function startPairing() {
    if (!health) { note = { at: 'phone', bad: true, text: 'Start Stratos on the PC before pairing a phone.' }; render(); return; }
    note = null;
    try {
      pairing = await newPairing(defaultBridgeBase());
      pairingExpiresAt = Date.now() + (Number(pairing.ttlSeconds) || 120) * 1000;
      pairingClaimedAt = Number(pairingInfo?.claimedAt) || 0;
      render();
      paintPairing();
      startPairTimers();
    } catch (error) {
      note = { at: 'phone', bad: true, text: error.name === 'BridgeAuthError'
        ? 'Start pairing on the PC, in the desktop app or at the bridge address.'
        : `Could not create a pairing code: ${error.message}` };
      render();
    }
  }

  async function doPair() {
    if (isHostedPage()) { note = { at: 'phone', bad: true, text: 'Start relay pairing in the Stratos desktop app on your PC.' }; render(); return; }
    if (!relayUrl || !/^https?:\/\//.test(relayUrl)) { toast('Enter the relay URL, for example https://your-relay.onrender.com', 'bad'); return; }
    busy = true;
    render();
    try {
      const result = await pairRelay(relayUrl.replace(/\/+$/, ''), 'Stratos desktop');
      note = { at: 'phone', text: `Pairing code ${result.code}. Enter it on the phone before ${new Date(result.expiresAt).toLocaleTimeString()}.` };
      toast('Pairing code generated.', 'good');
    } catch (error) {
      note = { at: 'phone', bad: true, text: `Pairing failed: ${error.message}` };
      toast(note.text, 'bad');
    }
    busy = false;
    await refreshRelay();
  }

  /* ── The page ────────────────────────────────────────────────── */
  const noteHtml = where => note?.at === where ? `<div class="notice ${note.bad ? 'bad' : ''}" role="status">${esc(note.text)}</div>` : '';

  const panels = {
    account() {
      const user = account.user?.username ? account.user : null;
      return `<p class="set-intro">Optional. Without an account, your logbook stays on this device.</p>
        <div class="set-group">
          ${user
            ? row(esc(user.username), `${user.email ? `${esc(user.email)}. ` : ''}Your logbook, aircraft and live flight follow you to every device you sign in on.`, '<a class="btn" href="account.html">Manage account</a>')
              + row('Sign out', 'This device keeps its logbook.', '<button class="btn" id="account-signout" type="button">Sign out</button>')
            : row('Not signed in', 'Sign in to keep your logbook the same on your PC, phone and tablet, and to follow your flight on them.', '<a class="btn primary" href="auth.html?next=pilot.html%23settings">Sign in or create an account</a>')}
        </div>`;
    },

    appearance() {
      return `<div class="set-group">
          <h3 id="set-theme-h">Theme</h3>
          <div class="set-themes" role="group" aria-labelledby="set-theme-h">
            ${[['night', 'Night'], ['day', 'Day'], ['contrast', 'High contrast']].map(([key, name]) => `<button type="button" data-theme="${key}" aria-pressed="${currentTheme() === key}">${themePicture(key)}<span>${name}</span></button>`).join('')}
          </div>
          <p class="set-foot">Used by the map, the logbook and these pages. The EFB has its own.</p>
        </div>
        <div class="set-group">
          <h3 id="set-mode-h">Resource profile</h3>
          <div role="radiogroup" aria-labelledby="set-mode-h">
            ${Object.values(RESOURCE_MODES).map(profile => `<label class="set-row is-tight"><span class="set-text"><b>${esc(profile.name)}</b><span>${esc(profile.description)}</span></span>
              <input type="radio" name="resource-mode" value="${profile.key}" ${profile.key === mode ? 'checked' : ''}></label>`).join('')}
          </div>
          <p class="set-foot">Lower profiles only draw and refresh less often. Recording and your logbook are never reduced.</p>
        </div>`;
    },

    map() {
      const s = mapSettings;
      return `<p class="set-intro">How your own aircraft looks on the Flight Deck. Other traffic keeps its own colours.</p>
        <svg class="set-map" id="set-map-preview" viewBox="0 0 640 200" preserveAspectRatio="xMidYMid slice" role="img" aria-label="Preview of your aircraft and trail on the map">${mapPicture(s)}</svg>
        <div class="set-group">
          <h3>Your aircraft</h3>
          ${row('Symbol', '', `<select id="map-own-icon" class="input"><option value="triangle"${s.icon === 'triangle' ? ' selected' : ''}>Triangle</option><option value="aircraft"${s.icon === 'aircraft' ? ' selected' : ''}>Aircraft</option></select>`, 'map-own-icon')}
          ${row('Colour', '', `<span class="set-num" id="map-own-color-value">${s.color.toUpperCase()}</span><input type="color" class="set-colour" id="map-own-color" value="${s.color}">`, 'map-own-color', 'is-tight')}
          ${row('Size', '', `<input type="range" id="map-own-size" min="0.7" max="2" step="0.05" value="${s.size}"><span class="set-num" id="map-own-size-value">${s.size.toFixed(2)}×</span>`, 'map-own-size')}
          ${row('Range ring', 'A thin circle around your aircraft.', `<input type="checkbox" role="switch" id="map-own-halo" ${s.halo ? 'checked' : ''}>`, 'map-own-halo', 'is-tight')}
        </div>
        <div class="set-group">
          <h3>Trail</h3>
          ${row('Show my trail', 'The path you have flown stays on the map.', `<input type="checkbox" role="switch" id="map-own-trail" ${s.trail ? 'checked' : ''}>`, 'map-own-trail', 'is-tight')}
          ${row('Width', '', `<input type="range" id="map-own-trail-width" min="0.5" max="2" step="0.05" value="${s.trailWidth}"><span class="set-num" id="map-own-trail-width-value">${s.trailWidth.toFixed(2)}×</span>`, 'map-own-trail-width')}
          ${row('Reset aircraft and trail', '', '<button class="btn" id="map-own-reset" type="button">Reset</button>', '', 'is-tight')}
        </div>
        <div class="set-group">
          <h3>Map colours</h3>
          <ul class="set-key">${[['#c04cc0', 'Your route'], ['#c084fc', 'Departure (SID)'], ['#f59e0b', 'Arrival (STAR)'], ['#f472b6', 'Approach'], ['#a78bfa', 'Selected waypoint']].map(([colour, name]) => `<li><i style="background:${colour}"></i>${name}</li>`).join('')}</ul>
        </div>`;
    },

    simulator() {
      const sim = health?.simulator;
      const desktopText = desktopStatus ? `${desktopStatus.state}${desktopStatus.owned ? ', started by Stratos' : ''}` : 'available';
      const status = !health
        ? ['disconnected', 'Not connected', 'Open Stratos on the PC you fly on and start a flight.']
        : sim?.connected
          ? ['connected', `Connected to ${esc(sim.source || 'the simulator')}`, sim.ageSeconds != null ? `Last data ${sim.ageSeconds.toFixed(1)} s ago.` : 'Receiving live data.']
          : ['waiting', 'Waiting for a simulator', 'Start a flight. There is nothing to set up in the simulator.'];
      return `${noteHtml('simulator')}
        <div class="set-group">
          ${row(`<i class="dot dot-${status[0]}"></i>${status[1]}`, status[2], `<button class="btn" id="refresh-bridge" type="button" ${busy ? 'disabled' : ''}>${busy ? 'Checking…' : 'Check again'}</button>`)}
          ${desktop && desktopStatus?.state === 'error' ? `<div class="notice bad">${esc(desktopStatus.detail || 'The desktop app reported an error.')}</div>` : ''}
        </div>
        ${health ? `<div class="set-group"><h3>Details</h3>${facts([
          ['Bridge version', esc(health.version)],
          ['Running for', `${Math.round(health.uptimeSeconds / 60)} min`],
          ['X-Plane', health.xplane?.ready ? `Listening on UDP port ${health.ports.udp}` : esc(health.xplane?.error || 'Not listening')],
          ['MSFS, P3D and FSX', health.msfs?.available ? (health.msfs.connected ? `Connected${health.msfs.sim ? ` to ${esc(health.msfs.sim)}` : ''}` : 'Ready, waiting for a flight') : 'SimConnect is not installed (optional)'],
          ['Airports', health.airports ? `${health.airports.toLocaleString()} loaded` : 'Still loading'],
          ['FAA charts', health.faaCharts ? `${health.faaCharts.toLocaleString()} airports` : 'Not loaded'],
          ['Recorded here', `${health.logbook?.flights || 0} flights, ${health.logbook?.hours || 0} h`],
          ['Data folder', `<span class="mono">${esc(health.dataDir)}</span>`],
          desktop && ['Desktop app', esc(desktopText)],
        ])}</div>` : ''}
        ${health || desktop || note?.at === 'simulator' ? `<div class="set-group">
          <h3>Maintenance</h3>
          ${health ? row('Import recorded flights', 'Adds flights the bridge recorded to this logbook.', '<button class="btn" id="sync-logbook" type="button">Import</button>') : ''}
          ${desktop ? row('Restart the bridge', 'If the simulator is running but nothing arrives.', '<button class="btn" id="restart-bridge" type="button">Restart</button>')
            + row('Diagnostics', 'The technical report for when you ask for help. If it shows your access token, remove that before you send it.', '<button class="btn" id="bridge-diagnostics" type="button">Show</button>') : ''}
          ${diagnostics ? `<pre class="set-log" tabindex="0" aria-label="Bridge diagnostics">${esc(diagnostics)}</pre>` : ''}
          ${row('Unlock another device', `The PC itself is trusted. Any other device on your network enters the access token once. It is in <code>bridge_token.txt</code>, in the ${health ? 'data folder above' : 'bridge data folder on that PC'}.`, `<a class="btn" href="${esc(defaultBridgeBase())}" target="_blank" rel="noopener">Open unlock page</a>`)}
        </div>` : ''}`;
    },

    phone() {
      const phones = pairedPhones();
      const address = pairingInfo?.hostName ? `http://${pairingInfo.hostName}:${health?.ports?.http || 8765}` : 'http://stratos.local:8765';
      return `<p class="set-intro">Follow your flight on a phone or tablet on the same Wi-Fi as your PC.</p>
        ${noteHtml('phone')}
        <div class="set-group" id="phone-pairing">
          <h3>Connect a phone</h3>
          <ol class="set-steps">
            <li>Open Stratos on the phone and go to <b>Live</b>.</li>
            <li>Tap <b>Connect to Simulator</b>. The phone finds your PC and pairs by itself.</li>
          </ol>
          ${pairing ? `<div class="pair-grid">
            <div class="pair-qr" id="pair-qr"></div>
            <div class="pair-detail">
              <div class="pair-code">${esc(pairing.code)}</div>
              <p>Scan the picture, or open <b class="mono">${esc(pairing.url)}</b> on the phone and enter this code.</p>
              <p id="pair-countdown" role="timer">Waiting for the phone…</p>
              <div class="btn-row"><button class="btn" id="pair-new" type="button">New code</button><button class="btn ghost" id="pair-stop" type="button">Hide</button></div>
            </div>
          </div>
          ${pairing.lanEnabled ? '' : '<div class="notice warn"><div><strong>Only this PC can reach the bridge.</strong><br>Start it with <code>STRATOS_HOST=0.0.0.0</code> so the phone can reach it. The desktop app does this by itself.</div></div>'}`
            : row('Pair with a code', health ? 'If the phone does not find this PC. A code lasts two minutes.' : 'Available on the PC, while Stratos is running there.', `<button class="btn primary" id="pair-phone" type="button" ${health ? '' : 'disabled'}>Show pairing code</button>`)}
        </div>
        <div class="set-group">
          <h3>Live page</h3>
          ${row('Open Live here', 'The same flight view a phone shows.', '<a class="btn" href="live.html">Open Live</a>')}
        </div>
        <div class="set-group">
          <h3>Paired phones</h3>
          ${phones.map(phone => row(esc(phone.label || 'Phone'), `Paired ${esc(relTime(phone.pairedAt))}.`, `<button class="btn danger" type="button" data-forget-phone="${esc(phone.id)}" data-name="${esc(phone.label || 'this phone')}">Forget</button>`, '', 'is-tight')).join('')
            || '<p class="set-empty">None yet. A paired phone reconnects by itself after a Wi-Fi change or a restart.</p>'}
          ${phones.length || pairingInfo?.claimedAt ? row('Forget all phones', 'Each one has to pair again.', '<button class="btn danger" id="pair-revoke" type="button">Forget all</button>', '', 'is-tight') : ''}
        </div>
        ${pairingInfo ? `<div class="set-group"><h3>Network</h3>${facts([
          ['Address', `<span class="mono">${esc(address)}</span>`],
          pairingInfo.lanIp && ['LAN address', `<span class="mono">${esc(pairingInfo.lanIp)}</span>`],
          ['Pairing without a code', pairingInfo.autoPair ? 'On' : 'Off'],
          ['Finding this PC by name', pairingInfo.discovery?.running ? 'On' : `Unavailable. ${esc(pairingInfo.discovery?.error || 'The LAN address still works.')}`],
        ])}<p class="set-foot">Only phones on your own network can pair. Never forward port 8765 on your router.</p></div>` : ''}
        <div class="set-group">
          <h3>Install on an iPhone or iPad</h3>
          <ol class="set-steps">
            <li>Open the Stratos site in <b>Safari</b>.</li>
            <li>Tap Share, then <b>Add to Home Screen</b>.</li>
            <li>Open it from the Home Screen and go to <b>Live</b>.</li>
          </ol>
          <p class="set-foot">iOS can pause it in the background. Live data continues when you return.</p>
        </div>
        <details class="set-group set-more" id="set-relay">
          <summary>Your own relay server (advanced)</summary>
          <p class="set-foot">Most pilots do not need this. Signing in on both devices does the same.</p>
          ${relay?.configured ? `${facts([
            ['Relay', `<span class="mono">${esc(relay.url)}</span>`],
            ['Current code', `<span class="mono">${esc(relay.code || 'None')}</span>`],
            relay.expiresAt && ['Code expires', esc(new Date(relay.expiresAt).toLocaleTimeString())],
            ['Last sent', relay.lastPushAt ? esc(relTime(relay.lastPushAt)) : 'Not yet'],
          ])}
          ${relay.lastError ? `<div class="notice bad">${esc(relay.lastError)}</div>` : ''}
          ${devices.map(device => row(esc(device.label || 'Phone'), `Paired ${esc(relTime(device.createdAt))}. Access ends ${esc(fmtDateTime(device.expiresAt))}.`, `<button class="btn danger" type="button" data-revoke="${esc(device.id)}" data-name="${esc(device.label || 'this phone')}">Disconnect</button>`, '', 'is-tight')).join('') || '<p class="set-empty">No phone uses the relay.</p>'}
          <div class="btn-row"><a class="btn" href="live.html?relay=${encodeURIComponent(relay.url)}&code=${encodeURIComponent(relay.code || '')}">Open phone dashboard</a><button class="btn" id="refresh-relay" type="button">Check again</button><button class="btn danger" id="unpair-relay" type="button">Disconnect relay</button></div>`
          : `<div class="set-field"><label for="relay-url">Relay address</label><input class="input" id="relay-url" type="url" inputmode="url" value="${esc(relayUrl)}" placeholder="https://your-relay.example.com">
            <p>Run <code>relay/server.mjs</code> on a server and enter its HTTPS address. A code lasts five minutes.</p></div>
          <div class="btn-row"><button class="btn" id="pair-relay" type="button" ${health ? '' : 'disabled'}>Create pairing code</button><button class="btn ghost" id="refresh-relay" type="button">Check again</button></div>`}
        </details>`;
    },

    planning() {
      return `<p class="set-intro">Stratos fetches your latest flight plan from SimBrief.</p>
        <div class="set-group">
          ${simbriefId
            ? row('SimBrief', `Pilot ID or username: <b class="mono">${esc(simbriefId)}</b>`, '<button class="btn" id="simbrief-edit" type="button">Change</button><button class="btn danger" id="simbrief-disconnect" type="button">Remove</button>')
            : `<div class="set-field"><label for="simbrief-id">SimBrief Pilot ID or username</label>
              <div class="set-inline"><input class="input" id="simbrief-id" autocomplete="off" placeholder="123456" aria-describedby="simbrief-help"${simbriefMessage?.bad ? ' aria-invalid="true"' : ''}><button class="btn primary" id="simbrief-save" type="button">Save</button></div>
              <p id="simbrief-help">Saved on this device only.</p></div>`}
          ${simbriefMessage ? `<div class="notice ${simbriefMessage.bad ? 'bad' : ''}" role="status">${esc(simbriefMessage.text)}</div>` : ''}
        </div>`;
    },

    data() {
      return `<p class="set-intro">Your flights and settings are kept on this device. ${account.user?.username ? 'Your logbook also syncs with your account.' : 'Nothing is uploaded unless you sign in.'}</p>
        <div class="set-group">
          <h3>Backup</h3>
          ${row('Export a backup', 'One file with your flights, saved routes, settings and profile.', '<button class="btn" id="export-backup" type="button">Export</button>')}
          ${row('Import a backup', 'Reads a file made with Export.', '<button class="btn" id="import-backup" type="button">Choose file</button>')}
        </div>
        <div class="set-group">
          <h3>From another tracker</h3>
          ${row('Volanta or ELEVATEX', 'Choose the zip Volanta gives you, its JSON or CSV files, or flights.csv from ELEVATEX. You can also drop them here. Importing twice adds nothing twice.', '<button class="btn" id="import-flights" type="button">Choose files</button>')}
          <p class="set-foot">The Volanta zip brings your landing rates and flown tracks. A CSV has neither, so those stay empty.</p>
        </div>`;
    },

    updates: () => '<div class="set-group" id="updates-card"><div id="updates-slot"></div></div>',

    about() {
      return `<p class="set-intro">An independent companion for flight simulation. Not for real-world navigation.</p>
        <div class="set-group">${facts([
          ['Version', esc(APP_VERSION)],
          ['Map', '© OpenStreetMap contributors'],
          ['Airports', 'OurAirports (CC0)'],
          ['Weather', 'NOAA Aviation Weather Center (public domain)'],
          ['US charts', 'FAA Digital Terminal Procedures (public domain)'],
        ])}</div>
        <div class="set-group">${row('Privacy', 'What Stratos stores and where.', '<a class="btn" href="privacy.html">Read</a>', '', 'is-tight')}</div>`;
    },
  };

  /** The short answer the phone's list shows beside a section. */
  const values = {
    account: () => account.user?.username || 'Not signed in',
    appearance: () => currentTheme() === 'day' ? 'Day' : 'Night',
    simulator: () => !health ? 'Not connected' : health.simulator?.connected ? 'Connected' : 'Waiting',
    phone: () => pairedPhones().length ? `${pairedPhones().length} paired` : '',
    planning: () => simbriefId ? 'SimBrief' : 'Not set',
    updates: () => APP_VERSION,
  };

  /* One section is open at a time; the address says which, so Back and links
     such as #settings?panel=phone work. Without one, a wide screen shows the
     first section and a phone shows the list. */
  function show(id, { entering = false } = {}) {
    const from = open;
    open = SECTIONS.some(section => section.id === id) ? id : '';
    const shown = open || SECTIONS[0].id;
    root.querySelector('.set').classList.toggle('is-list', !open);
    root.querySelectorAll('.set-panel').forEach(panel => {
      panel.hidden = panel.dataset.panel !== shown;
      panel.classList.toggle('is-entering', entering && !panel.hidden);
    });
    root.querySelectorAll('.set-nav a').forEach(link => {
      if (link.dataset.panel === shown) link.setAttribute('aria-current', 'page');
      else link.removeAttribute('aria-current');
    });
    if (!entering) return;
    window.scrollTo(0, 0);
    // On a phone the tapped row is gone, so the keyboard and screen reader follow.
    const list = root.querySelector('.set-side');
    if (open && !list.offsetParent) root.querySelector(`.set-panel[data-panel="${open}"] h2`).focus({ preventScroll: true });
    else if (!open && from) root.querySelector(`.set-nav a[data-panel="${from}"]`)?.focus({ preventScroll: true });
  }

  function render() {
    // A bridge or relay answer redraws the page: keep the focus, anything typed
    // and the opened details as they were.
    const active = document.activeElement;
    const focused = !active || !root.contains(active) ? ''
      : active.id ? `#${active.id}`
        : active.dataset.theme ? `button[data-theme="${active.dataset.theme}"]`
          : active.name === 'resource-mode' ? `input[value="${active.value}"]` : '';
    const typed = root.querySelector('#simbrief-id')?.value;
    const relayOpen = root.querySelector('#set-relay')?.open;

    root.innerHTML = `<div class="set">
      <div class="set-side">
        <h1>Settings</h1>
        <nav class="set-nav" aria-label="Settings sections">${SECTIONS.map(({ id, label, icon, gap }) => `<a href="#settings?panel=${id}" data-panel="${id}"${gap ? ' class="gap"' : ''}>${lineIcon(icon)}<span>${label}</span><small>${esc(values[id]?.() || '')}</small>${lineIcon('<path d="m9.500 5 6.500 7-6.500 7"/>')}</a>`).join('')}</nav>
      </div>
      <div class="set-panels">${SECTIONS.map(({ id, label }) => `<section class="set-panel" data-panel="${id}" aria-label="${label}">
        <a class="set-back" href="#settings">${lineIcon('<path d="M14.500 5 8 12l6.500 7"/>')}Settings</a>
        <h2 tabindex="-1">${label}</h2>${panels[id]()}</section>`).join('')}</div>
    </div>`;
    show(open);

    if (typed && root.querySelector('#simbrief-id')) root.querySelector('#simbrief-id').value = typed;
    if (relayOpen) root.querySelector('#set-relay').open = true;
    if (focused) root.querySelector(focused)?.focus({ preventScroll: true });

    const updateSlot = document.getElementById('updates-slot');
    if (updateSlot) {
      if (!updateHost) {
        updateHost = document.createElement('div');
        mountUpdateCenter({ root: updateHost, installedVersion: APP_VERSION, desktop, toast });
      }
      updateSlot.appendChild(updateHost);
    }

    // Narrow to the theme buttons: <html data-theme="…"> also matches a bare
    // [data-theme] selector, which made every click in Settings fall through to
    // the document element and re-render the whole page.
    document.querySelectorAll('button[data-theme]').forEach(button => button.addEventListener('click', () => {
      setTheme(button.dataset.theme);
      render();
    }));
    document.querySelectorAll('input[name="resource-mode"]').forEach(input => input.addEventListener('change', async () => {
      mode = input.value;
      try { localStorage.setItem('stratos.resourceMode', mode); } catch (_) {}
      await setSetting('resourceMode', mode);
      window.StratosPilot?.setResourceMode(mode);
      toast(`Resource profile: ${RESOURCE_MODES[mode].name}.`, 'good');
      render();
    }));
    const saveMapSettings = patch => {
      mapSettings = writeMapSettings(localStorage, { ...mapSettings, ...patch });
      document.getElementById('set-map-preview').innerHTML = mapPicture(mapSettings);
    };
    document.getElementById('map-own-color')?.addEventListener('input', event => {
      saveMapSettings({ color: event.target.value });
      const label = document.getElementById('map-own-color-value');
      if (label) label.textContent = mapSettings.color.toUpperCase();
    });
    document.getElementById('map-own-size')?.addEventListener('input', event => {
      saveMapSettings({ size: Number(event.target.value) });
      const label = document.getElementById('map-own-size-value');
      if (label) label.textContent = `${mapSettings.size.toFixed(2)}×`;
    });
    document.getElementById('map-own-icon')?.addEventListener('change', event => {
      saveMapSettings({ icon: event.target.value });
    });
    document.getElementById('map-own-halo')?.addEventListener('change', event => {
      saveMapSettings({ halo: event.target.checked });
    });
    document.getElementById('map-own-trail')?.addEventListener('change', event => {
      saveMapSettings({ trail: event.target.checked });
    });
    document.getElementById('map-own-trail-width')?.addEventListener('input', event => {
      saveMapSettings({ trailWidth: Number(event.target.value) });
      const label = document.getElementById('map-own-trail-width-value');
      if (label) label.textContent = `${mapSettings.trailWidth.toFixed(2)}×`;
    });
    document.getElementById('map-own-reset')?.addEventListener('click', () => {
      mapSettings = writeMapSettings(localStorage, DEFAULT_MAP_SETTINGS);
      toast('Own aircraft map style reset.', 'good');
      render();
    });
    document.getElementById('refresh-bridge')?.addEventListener('click', () => { note = null; refreshBridge(); });
    document.getElementById('restart-bridge')?.addEventListener('click', async () => {
      try {
        const result = await window.stratosDesktop.restartBridge();
        note = { at: 'simulator', text: result?.message || 'The bridge is restarting.' };
      } catch (error) { note = { at: 'simulator', bad: true, text: `Restart failed: ${error.message}` }; }
      diagnostics = null;
      await new Promise(resolve => setTimeout(resolve, 800));
      await refreshBridge({ quiet: true });
    });
    document.getElementById('bridge-diagnostics')?.addEventListener('click', async () => {
      try {
        const info = await window.stratosDesktop.getDiagnostics();
        desktopStatus = info;
        diagnostics = [
          `State: ${info.state} (${info.detail || 'no detail'})`,
          `Owned by Stratos: ${info.owned}, PID: ${info.pid || 'none'}, port ${info.port}`,
          `Version: ${info.version || 'unknown'}, packaged: ${info.packaged}, Electron ${info.electron}`,
          `Bridge directory: ${info.bridgeDir}`,
          `Data directory: ${info.dataDir || 'unknown'}`,
          '',
          ...(info.log || []),
        ].join('\n');
      } catch (error) {
        diagnostics = `Could not read diagnostics: ${error.message}`;
      }
      render();
    });
    document.getElementById('sync-logbook')?.addEventListener('click', async () => {
      busy = true;
      render();
      try {
        const result = await syncLogbook(defaultBridgeBase());
        note = { at: 'simulator', text: `${result.added} new flight${result.added === 1 ? '' : 's'} imported. The logbook has ${result.total}.` };
        await ctx.reload();
      } catch (error) {
        note = { at: 'simulator', bad: true, text: `Import failed: ${error.message}` };
      }
      busy = false;
      await refreshBridge({ quiet: true });
    });
    document.getElementById('account-signout')?.addEventListener('click', async () => {
      try { await logout(); } catch (_) { /* the token is cleared regardless */ }
      account = { token: '', user: null };
      toast('Signed out. This PC keeps its logbook.');
      render();
    });
    document.getElementById('pair-phone')?.addEventListener('click', startPairing);
    document.getElementById('pair-new')?.addEventListener('click', startPairing);
    document.getElementById('pair-stop')?.addEventListener('click', () => {
      stopPairTimers();
      pairing = null;
      render();
    });
    document.getElementById('pair-revoke')?.addEventListener('click', async () => {
      if (!confirm('Forget every phone paired over the local network? They will need a new QR code.')) return;
      try {
        await revokePairing(defaultBridgeBase());
        pairingInfo = null;
        await refreshPairingInfo();
        toast('Paired phones forgotten. They must scan a new code.');
      } catch (error) { toast(error.message, 'bad'); }
      render();
    });
    document.querySelectorAll('[data-forget-phone]').forEach(button => button.addEventListener('click', async () => {
      if (!confirm(`Forget ${button.dataset.name}? It has to pair again.`)) return;
      try {
        await forgetPairedPhone(button.dataset.forgetPhone, defaultBridgeBase());
        await refreshPairingInfo();
        toast('That phone must pair again.');
      } catch (error) { toast(error.message, 'bad'); }
      render();
    }));
    document.getElementById('simbrief-save')?.addEventListener('click', () => {
      const input = document.getElementById('simbrief-id');
      const check = validateSimbriefId(input?.value);
      if (!check.ok) { simbriefMessage = { bad: true, text: check.error }; render(); return; }
      saveSimbriefId(localStorage, check.id);
      simbriefId = check.id;
      simbriefMessage = { text: 'SimBrief Pilot ID saved. Imports will use it automatically.' };
      render();
    });
    document.getElementById('simbrief-id')?.addEventListener('keydown', event => { if (event.key === 'Enter') document.getElementById('simbrief-save').click(); });
    document.getElementById('simbrief-edit')?.addEventListener('click', () => {
      const input = () => document.getElementById('simbrief-id');
      const before = simbriefId;
      simbriefId = '';
      simbriefMessage = null;
      render();
      input().value = before;
      input().focus();
    });
    document.getElementById('simbrief-disconnect')?.addEventListener('click', () => {
      if (!confirm('Remove the saved SimBrief Pilot ID? You will be asked for it again on the next import.')) return;
      clearSimbriefId(localStorage);
      simbriefId = '';
      simbriefMessage = { text: 'SimBrief disconnected.' };
      render();
    });
    document.getElementById('pair-relay')?.addEventListener('click', doPair);
    document.getElementById('refresh-relay')?.addEventListener('click', refreshRelay);
    document.getElementById('relay-url')?.addEventListener('input', event => { relayUrl = event.target.value.trim(); });
    document.getElementById('unpair-relay')?.addEventListener('click', async () => {
      if (!confirm('Disconnect the relay? All paired phones lose access.')) return;
      try {
        await unpairRelay(defaultBridgeBase());
        relay = { configured: false };
        devices = [];
        toast('Relay disconnected.');
      } catch (error) { toast(error.message, 'bad'); }
      render();
    });
    document.querySelectorAll('[data-revoke]').forEach(button => button.addEventListener('click', async () => {
      if (!confirm(`Disconnect ${button.dataset.name}? It has to pair again.`)) return;
      try {
        await revokeRelayDevice(button.dataset.revoke, defaultBridgeBase());
        devices = devices.filter(device => device.id !== button.dataset.revoke);
        toast('Phone disconnected.');
      } catch (error) { toast(error.message, 'bad'); }
      render();
    }));
    const importButton = document.getElementById('import-flights');
    const takeFlights = async files => {
      if (!files.length) return;
      try {
        const message = await importFlightFiles(files);
        await ctx.reload();
        toast(message, 'good', 8000);
      } catch (error) {
        toast(`Import failed: ${error.message}`, 'bad');
      }
    };
    importButton?.addEventListener('click', async () => takeFlights(await pickFiles('.zip,.csv,.json')));
    if (importButton) onFileDrop(importButton.closest('.set-group'), takeFlights);
    document.getElementById('export-backup')?.addEventListener('click', async () => {
      const flights = await getFlights();
      const settings = await getAllSettings();
      const data = await exportBackup({ profile: settings.profile || null });
      downloadJson(`stratos-backup-${new Date().toISOString().slice(0, 10)}.json`, { ...data, flights, settings });
      toast('Backup downloaded.', 'good');
    });
    document.getElementById('import-backup')?.addEventListener('click', async () => {
      const file = await pickFile('application/json,.json');
      if (!file) return;
      try {
        const data = JSON.parse(await file.text());
        const result = await importBackup(data);
        toast(`Backup imported: ${result.total} flights in the local logbook.`, 'good');
        await ctx.reload();
      } catch (error) {
        toast(`Import failed: ${error.message}`, 'bad');
      }
    });
  }

  await refreshPairingInfo();
  render();
  if (!health) refreshBridge({ quiet: true });
  refreshRelay();
  return {
    /** The address changed to another section of this page: no reload needed. */
    onParams(params) { show(params.get('panel') || '', { entering: true }); },
    destroy() {
      stopPairTimers();
      root.innerHTML = '';
    },
  };
}
