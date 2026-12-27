const { app, BrowserWindow, session, shell, ipcMain, net: electronNet } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const http = require('node:http');
const net = require('node:net');
const { spawn, spawnSync } = require('node:child_process');
const { once } = require('node:events');
const crypto = require('node:crypto');
const { pathToFileURL, fileURLToPath } = require('node:url');
const { createWebUpdater } = require('./electron-webupdate.cjs');
const { openUpdateWindow } = require('./electron-update-window.cjs');

// Optional at runtime: a build that somehow shipped without the dependency still
// opens, it just cannot update itself.
let autoUpdater = null;
// The release no longer publishes electron-updater feeds (latest.yml and the
// macOS ZIPs): updates are announced in the app from version.json and installed
// by running the published installer. The native updater stays compiled in but
// is only used when STRATOS_NATIVE_UPDATER=1, so a build without feeds never
// spends a launch failing to fetch a manifest that is not there.
const NATIVE_UPDATER = process.env.STRATOS_NATIVE_UPDATER === '1';
try {
  ({ autoUpdater } = require('electron-updater'));
} catch (_) { /* updates stay unavailable */ }

const BRIDGE_PORT = Number(process.env.STRATOS_HTTP_PORT || 8765);
// The desktop app always talks to its bridge over loopback.
const BRIDGE_HOST = '127.0.0.1';
// The bridge itself must listen on the network, or no phone can ever reach it:
// a loopback-only bind makes one-tap pairing answer "reachable only on this PC"
// and leaves the phone with no route in. Requests from other hosts still need
// the bridge token or a phone pairing cookie, so listening is not the same as
// being open. STRATOS_HOST still forces a bind address when one is wanted.
const BRIDGE_BIND = process.env.STRATOS_HOST || '0.0.0.0';
const MAX_RESTARTS = 6;
const LOG_LIMIT = 120;const UPDATE_INTERVAL_MS = 6 * 60 * 60 * 1000;
// A release published while Stratos is already open would otherwise wait for the
// six-hourly cycle; one extra look shortly after launch closes that gap.
const LAUNCH_RECHECK_MS = 20 * 60 * 1000;
// A verified update that was already downloaded is applied only during the first
// minutes after launch, so a running session is never restarted by a later check.
const LAUNCH_WINDOW_MS = 10 * 60 * 1000;

let mainWindow = null;

// ── Web updates ──────────────────────────────────────────────────────
// The pages come from the newest verified copy of the site's /app/ (see
// electron-webupdate.cjs), so a deploy is picked up at launch, not a reinstall. Only a
// packaged build updates itself; `npm start` always runs the checkout's files.
// STRATOS_WEB_UPDATES=0 turns it off.
const WEB_UPDATES = process.env.STRATOS_WEB_UPDATES !== '0' && (app.isPackaged || process.env.STRATOS_WEB_UPDATES === '1');
let webUpdater = null;
let webLoaded = null; // { root, version, build } the window is showing
function webUpdates() {
  if (!webUpdater) webUpdater = createWebUpdater({ dir: path.join(app.getPath('userData'), 'web'), bundled: path.join(__dirname, 'app'), shellVersion: app.getVersion(), log: line => note(line) });
  return webUpdater;
}
function pageRoot() {
  if (!webLoaded) webLoaded = WEB_UPDATES ? webUpdates().current() : { root: path.join(__dirname, 'app'), version: app.getVersion(), build: '' };
  return webLoaded;
}
let bridgeChild = null;
let bridgeOwned = false;
let bridgeStarting = false;
let bridgeRestarts = 0;
let restartTimer = null;
let probeTimer = null;
let quitting = false;

const bridgeState = {
  state: 'starting',
  detail: 'Looking for the simulator bridge…',
  owned: false,
  pid: null,
  port: BRIDGE_PORT,
  version: null,
  simulator: null,
  attempts: 0,
  dataDir: '',
  log: [],
};

if (process.argv.includes('--safe')) app.disableHardwareAcceleration();
app.setAppUserModelId('com.stratos.aviationmap');

// ── Logging ──────────────────────────────────────────────────────────
function note(message) {
  const line = `${new Date().toISOString()} ${message}`;
  try { fs.appendFileSync(path.join(app.getPath('userData'), 'stratos.log'), line + '\n'); } catch (_) {}
  bridgeState.log.push(line);
  if (bridgeState.log.length > LOG_LIMIT) bridgeState.log.splice(0, bridgeState.log.length - LOG_LIMIT);
}

function broadcast() {
  const payload = { ...bridgeState, log: bridgeState.log.slice(-LOG_LIMIT) };
  for (const window of BrowserWindow.getAllWindows()) {
    if (!window.isDestroyed()) window.webContents.send('bridge:status', payload);
  }
}

function setState(state, detail) {
  bridgeState.state = state;
  bridgeState.detail = detail || '';
  bridgeState.owned = bridgeOwned;
  bridgeState.pid = bridgeChild && bridgeChild.pid ? bridgeChild.pid : null;
  broadcast();
}

// ── Helpers ──────────────────────────────────────────────────────────
function bridgeDir() {
  return app.isPackaged ? path.join(process.resourcesPath, 'bridge') : __dirname;
}

function bridgeDataDir() {
  const dir = path.join(app.getPath('userData'), 'bridge-data');
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function probeHealth(timeout = 1500) {
  return new Promise(resolve => {
    let settled = false;
    const finish = value => { if (!settled) { settled = true; resolve(value); } };
    const request = http.get({ hostname: BRIDGE_HOST, port: BRIDGE_PORT, path: '/health', timeout }, response => {
      let body = '';
      response.setEncoding('utf8');
      response.on('data', chunk => { if (body.length < 100000) body += chunk; });
      response.on('end', () => {
        try {
          const data = JSON.parse(body);
          finish(data && data.ok ? data : null);
        } catch (_) { finish(null); }
      });
    });
    request.on('timeout', () => { request.destroy(); finish(null); });
    request.on('error', () => finish(null));
  });
}

function portIsBusy() {
  return new Promise(resolve => {
    const socket = net.createConnection({ host: BRIDGE_HOST, port: BRIDGE_PORT });
    const finish = value => { socket.destroy(); resolve(value); };
    socket.setTimeout(900, () => finish(false));
    socket.once('connect', () => finish(true));
    socket.once('error', () => finish(false));
  });
}

function executableOnPath(command) {
  const extensions = process.platform === 'win32' ? ['.exe', '.cmd', '.bat', ''] : [''];
  for (const dir of String(process.env.PATH || '').split(path.delimiter)) {
    if (!dir) continue;
    for (const extension of extensions) {
      try {
        if (fs.existsSync(path.join(dir, command + extension))) return true;
      } catch (_) {}
    }
  }
  return false;
}

function candidates() {
  const dir = bridgeDir();
  const script = path.join(dir, 'stratos_bridge.py');
  const list = [];
  const env = { ...process.env, STRATOS_HTTP_PORT: String(BRIDGE_PORT), STRATOS_HOST: BRIDGE_BIND, STRATOS_DATA_DIR: bridgeDataDir() };

  // Preferred packaged bridge: no Python installation required.
  if (process.platform === 'win32') {
    const exe = path.join(dir, 'stratos-bridge.exe');
    if (fs.existsSync(exe)) list.push({ command: exe, args: [], env, label: 'bundled bridge executable' });
  } else {
    const exe = path.join(dir, 'stratos-bridge');
    if (fs.existsSync(exe)) list.push({ command: exe, args: [], env, label: 'bundled bridge executable' });
  }

  // Optional bundled Python runtime, then a system Python installation.
  const bundledPython = process.platform === 'win32'
    ? path.join(dir, 'python', 'python.exe')
    : path.join(dir, 'python', 'bin', 'python3');
  if (fs.existsSync(bundledPython) && fs.existsSync(script)) {
    list.push({ command: bundledPython, args: ['-u', script], env, label: 'bundled Python' });
  }
  if (fs.existsSync(script)) {
    if (process.platform === 'win32') {
      if (executableOnPath('py')) list.push({ command: 'py', args: ['-3', '-u', script], env, label: 'Python (py)' });
      if (executableOnPath('python')) list.push({ command: 'python', args: ['-u', script], env, label: 'Python' });
    } else {
      if (executableOnPath('python3')) list.push({ command: 'python3', args: ['-u', script], env, label: 'Python 3' });
      if (executableOnPath('python')) list.push({ command: 'python', args: ['-u', script], env, label: 'Python' });
    }
  }
  return list;
}

// ── Bridge lifecycle ─────────────────────────────────────────────────
async function waitForHealth(timeoutMs = 22000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (quitting) return null;
    const health = await probeHealth(1200);
    if (health) return health;
    await new Promise(resolve => setTimeout(resolve, 500));
  }
  return null;
}

async function startBridge({ manual = false } = {}) {
  if (quitting) return;
  if (bridgeStarting) return;
  if (bridgeChild) {
    setState('connected', 'Bridge process is running.');
    return;
  }
  bridgeStarting = true;
  try {
    const existing = await probeHealth(1200);
    if (existing) {
      bridgeOwned = false;
      bridgeState.version = existing.version || null;
      bridgeState.simulator = existing.simulator || null;
      bridgeState.dataDir = existing.dataDir || '';
      setState('connected', 'Using a bridge that was already running.');
      return;
    }
    if (await portIsBusy()) {
      bridgeOwned = false;
      setState('error', `Port ${BRIDGE_PORT} is in use by another program. Close it or set STRATOS_HTTP_PORT before launching Stratos.`);
      return;
    }

    const options = candidates();
    if (!options.length) {
      setState('error', 'The bridge files are missing, or Python 3 is not installed. Reinstall Stratos from the official release.');
      return;
    }

    bridgeState.dataDir = bridgeDataDir();
    setState('starting', `Starting the simulator bridge (${options[0].label})…`);

    const attempt = index => {
      if (quitting) return;
      if (index >= options.length) {
        bridgeStarting = false;
        setState('error', 'The bridge could not start. Open diagnostics to see the Python error, or install Python 3 and retry.');
        return;
      }
      const item = options[index];
      let child;
      try {
        child = spawn(item.command, item.args, {
          cwd: bridgeDir(),
          env: item.env,
          windowsHide: true,
          stdio: ['ignore', 'pipe', 'pipe'],
        });
      } catch (error) {
        note(`Could not launch ${item.label}: ${error.message}`);
        attempt(index + 1);
        return;
      }
      bridgeChild = child;
      bridgeOwned = true;
      let spawned = false;
      let movedOn = false;

      child.once('spawn', () => {
        spawned = true;
        bridgeRestarts = 0;
        note(`Started ${item.label} (pid ${child.pid}).`);
        setState('starting', 'Bridge started; waiting for its HTTP endpoint…');
        waitForHealth().then(health => {
          if (quitting) return;
          if (health) {
            bridgeState.version = health.version || null;
            bridgeState.simulator = health.simulator || null;
            bridgeState.dataDir = health.dataDir || bridgeState.dataDir;
            setState('connected', health.simulator && health.simulator.connected
              ? `Simulator connected (${health.simulator.source || 'telemetry'}).`
              : 'Bridge connected; waiting for the simulator.');
          } else if (child && child.exitCode === null) {
            setState('error', `The bridge is running but did not answer on 127.0.0.1:${BRIDGE_PORT}. Open diagnostics.`);
          }
        });
      });

      const capture = (stream, prefix) => {
        let buffer = '';
        stream.setEncoding('utf8');
        stream.on('data', chunk => {
          buffer += chunk;
          const lines = buffer.split(/\r?\n/);
          buffer = lines.pop() || '';
          for (const line of lines) if (line.trim()) note(`${prefix} ${line.trim()}`);
        });
      };
      capture(child.stdout, 'bridge:');
      capture(child.stderr, 'bridge!');

      child.once('error', error => {
        if (bridgeChild === child) bridgeChild = null;
        if (movedOn) return;
        movedOn = true;
        if (error.code === 'ENOENT') {
          note(`${item.label} was not found.`);
          attempt(index + 1);
        } else {
          bridgeStarting = false;
          setState('error', `Bridge launch failed: ${error.message}`);
        }
      });

      child.once('exit', (code, signal) => {
        if (bridgeChild === child) bridgeChild = null;
        bridgeOwned = false;
        const expected = quitting;
        note(`Bridge exited (code ${code ?? 'null'}${signal ? `, ${signal}` : ''}).`);
        if (expected) return;
        if (!spawned && !movedOn) {
          movedOn = true;
          attempt(index + 1);
          return;
        }
        bridgeStarting = false;
        if (bridgeRestarts >= MAX_RESTARTS) {
          setState('error', 'The bridge keeps stopping. Open diagnostics before restarting it manually.');
          return;
        }
        bridgeRestarts += 1;
        bridgeState.attempts = bridgeRestarts;
        const delay = Math.min(15000, 1200 * 2 ** (bridgeRestarts - 1));
        setState('error', `Bridge stopped unexpectedly. Restarting in ${Math.round(delay / 1000)} s…`);
        clearTimeout(restartTimer);
        restartTimer = setTimeout(() => startBridge(), delay);
      });
    };
    attempt(0);
  } finally {
    bridgeStarting = false;
  }
}

function stopBridge() {
  clearTimeout(restartTimer);
  clearInterval(probeTimer);
  const child = bridgeChild;
  bridgeChild = null;
  bridgeOwned = false;
  if (!child || child.killed || !child.pid) return;
  note(`Stopping bridge pid ${child.pid}.`);
  if (process.platform === 'win32') {
    // A synchronous tree-kill is important during app quit: an asynchronous
    // helper would die with the parent before PyInstaller's child exits.
    try {
      spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true, timeout: 5000, stdio: 'ignore' });
    } catch (_) {
      try { child.kill(); } catch (_) {}
    }
  } else {
    try { child.kill('SIGTERM'); } catch (_) {}
    setTimeout(() => { try { child.kill('SIGKILL'); } catch (_) {} }, 4000).unref?.();
  }
}

// ── Updates ──────────────────────────────────────────────────────────
// A packaged build asks GitHub for the latest release shortly after the window
// appears, downloads in the background and installs the new version when the
// user quits. Development runs and unpacked builds never check.
//
// Settings can ask for a check on demand (no six-hour wait) and, once a build
// is downloaded, restart straight into it instead of waiting for a manual quit.
const updateState = {
  downloadedVersion: '',
  availableVersion: '',
  lastCheckedAt: '',
  // electron-updater verifies the downloaded package against the sha512 in the
  // release's latest.yml before it emits 'update-downloaded'. This flag records
  // that verification happened; it is never set optimistically.
  verified: false,
  progress: null,
  error: '',
};

// ── Update smoke test ────────────────────────────────────────────────
// The release workflow can install the previous build and launch it with
// `--update-smoke`. This path writes one JSON receipt and exits; a normal launch
// never sees it. Keeping it here means the test exercises the real updater, the
// real app-update.yml and the real published `latest.yml`, not a stand-in.
const smokeMode = app.isPackaged && process.argv.some(arg => arg === '--update-smoke' || arg.startsWith('--update-smoke='));
let smokeFile = '';
let smokeFinished = false;

function writeSmokeReceipt(payload, exitCode) {
  if (smokeFinished) return;
  smokeFinished = true;
  try { smokeFile = smokeFile || process.env.STRATOS_SMOKE_FILE || path.join(app.getPath('temp'), 'stratos-update-smoke.json'); }
  catch (_) { smokeFile = process.env.STRATOS_SMOKE_FILE || 'stratos-update-smoke.json'; }
  const receipt = {
    at: new Date().toISOString(),
    currentVersion: app.getVersion(),
    platform: process.platform,
    packaged: app.isPackaged,
    ...payload,
  };
  try {
    fs.mkdirSync(path.dirname(smokeFile), { recursive: true });
    fs.writeFileSync(smokeFile, JSON.stringify(receipt, null, 2));
    note(`Update smoke receipt: ${smokeFile}`);
    console.log(`[update-smoke] ${JSON.stringify(receipt)}`);
  } catch (error) {
    note(`Could not write the update smoke receipt: ${error && error.message ? error.message : error}`);
  }
  // The success path is shut down by quitAndInstall; only a failure exits here.
  if (exitCode != null) setTimeout(() => app.exit(exitCode), 1500);
}

function updateStatus() {
  return {
    supported: Boolean(app.isPackaged && autoUpdater),
    currentVersion: pageRoot().version,
    shellVersion: app.getVersion(),
    downloaded: Boolean(updateState.downloadedVersion),
    version: updateState.downloadedVersion || updateState.availableVersion || app.getVersion(),
    availableVersion: updateState.availableVersion,
    verified: updateState.verified,
    lastCheckedAt: updateState.lastCheckedAt,
    progress: updateState.progress,
    error: updateState.error,
    source: 'github',
  };
}

/** Send one update event to every open window; the renderer may have none. */
function broadcastUpdate(payload) {
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) win.webContents.send('updater:event', { ...updateStatus(), ...payload });
  }
}

function startAutoUpdate() {
  if (!app.isPackaged || !autoUpdater) return;
  if (!NATIVE_UPDATER) {
    note('Updates are announced in the app from version.json; the native updater is off.');
    return;
  }
  if (smokeMode) {
    autoUpdater.autoDownload = true;
    autoUpdater.autoInstallOnAppQuit = false;
    autoUpdater.allowPrerelease = false;
    autoUpdater.logger = console;
    autoUpdater.on('update-not-available', info => writeSmokeReceipt({
      error: 'The installed build is already the latest published version.',
      latestVersion: info && info.version ? info.version : app.getVersion(),
    }, 1));
    autoUpdater.on('update-downloaded', info => {
      const downloadedVersion = info && info.version ? info.version : 'unknown';
      updateState.downloadedVersion = downloadedVersion;
      updateState.verified = true;
      // `update-downloaded` only fires after electron-updater has checked the
      // package against latest.yml, so this receipt records a verified download.
      writeSmokeReceipt({ downloadedVersion, verified: true }, null);
      // Silent installer, no relaunch: CI checks the installed version itself.
      setTimeout(() => {
        try { autoUpdater.quitAndInstall(true, false); } catch (_) { app.exit(0); }
      }, 700);
      setTimeout(() => app.exit(0), 15000).unref?.();
    });
    autoUpdater.on('error', error => writeSmokeReceipt({
      error: error && error.message ? error.message : String(error),
    }, 1));
    setTimeout(() => writeSmokeReceipt({ error: 'Timed out waiting for the update download.' }, 1), 6 * 60 * 1000).unref?.();
    autoUpdater.checkForUpdates().catch(error => writeSmokeReceipt({
      error: error && error.message ? error.message : String(error),
    }, 1));
    return;
  }
  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = true;
  autoUpdater.allowPrerelease = false;
  const launchedAt = Date.now();
  // Set by any real download this run; a verified update found without one was
  // downloaded by an earlier session and is still in the updater's cache.
  let sawDownloadThisRun = false;
  autoUpdater.on('checking-for-update', () => {
    // A new check clears the previous download error, so a transient failure is
    // not shown forever.
    updateState.error = '';
    updateState.progress = null;
    broadcastUpdate({ state: 'checking' });
  });
  autoUpdater.on('error', error => {
    const message = error && error.message ? error.message : String(error);
    updateState.error = message;
    updateState.progress = { state: 'error', message };
    note(`Update check failed: ${message}`);
    broadcastUpdate({ state: 'error', message });
  });
  autoUpdater.on('update-available', info => {
    updateState.availableVersion = info && info.version ? info.version : '';
    updateState.error = '';
    updateState.progress = { state: 'available', version: updateState.availableVersion, percent: null };
    note(`Update ${updateState.availableVersion} is available; downloading in the background.`);
    broadcastUpdate({ state: 'available', version: updateState.availableVersion });
  });
  autoUpdater.on('update-not-available', () => {
    updateState.lastCheckedAt = new Date().toISOString();
    updateState.availableVersion = '';
    updateState.progress = null;
    note(`Stratos ${app.getVersion()} is the latest version.`);
    broadcastUpdate({ state: 'current' });
  });
  autoUpdater.on('download-progress', progress => {
    sawDownloadThisRun = true;
    const percent = Number(progress && progress.percent);
    updateState.progress = {
      state: 'downloading',
      percent: Number.isFinite(percent) ? percent : null,
      transferred: Number(progress?.transferred) || 0,
      total: Number(progress?.total) || 0,
      bytesPerSecond: Number(progress?.bytesPerSecond) || 0,
    };
    // Coalesced by the renderer; this fires a handful of times a second while
    // the installer downloads and never touches the simulator.
    broadcastUpdate({ state: 'downloading' });
  });
  autoUpdater.on('update-downloaded', info => {
    updateState.downloadedVersion = info && info.version ? info.version : 'next';
    updateState.availableVersion = updateState.downloadedVersion;
    updateState.verified = true;
    updateState.lastCheckedAt = new Date().toISOString();
    updateState.progress = { state: 'downloaded', percent: 100, version: updateState.downloadedVersion };
    if (!sawDownloadThisRun && Date.now() - launchedAt < LAUNCH_WINDOW_MS) {
      // Apply on this launch: restart straight onto the new version, no prompt.
      note(`Update ${updateState.downloadedVersion} was downloaded before this launch; applying it now.`);
      setTimeout(() => {
        try { autoUpdater.quitAndInstall(true, true); } catch (error) {
          note(`Could not apply the update at launch: ${error && error.message ? error.message : error}`);
        }
      }, 1500);
      return;
    }
    note(`Update ${updateState.downloadedVersion} downloaded and verified; it installs when Stratos quits, the next time it opens, or when you press Restart to update.`);
    broadcastUpdate({ state: 'downloaded', version: updateState.downloadedVersion });
  });
  const check = () => {
    autoUpdater.checkForUpdates()
      .then(() => { updateState.lastCheckedAt = new Date().toISOString(); })
      .catch(error => note(`Update check failed: ${error && error.message ? error.message : error}`));
  };
  // Let the map and the bridge settle first; start-up never waits on GitHub.
  setTimeout(check, 8000).unref?.();
  setTimeout(check, LAUNCH_RECHECK_MS).unref?.();
  setInterval(check, UPDATE_INTERVAL_MS).unref?.();
}

// ── Window ───────────────────────────────────────────────────────────
function escapeHtml(value) {
  return String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function messagePage(title, lines) {
  const html = '<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">' +
    '<body style="background:#08151d;color:#e7f0f2;font:15px system-ui,sans-serif;padding:32px;max-width:780px">' +
    `<h2>${escapeHtml(title)}</h2>` + lines.map(line => `<p>${escapeHtml(line)}</p>`).join('') +
    '<p style="color:#91a8b1">Press Ctrl+Shift+I for developer tools.</p>';
  return 'data:text/html;charset=utf-8,' + encodeURIComponent(html);
}

function createWindow(reveal = window => window.show()) {
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 900,
    minHeight: 620,
    title: 'Stratos',
    backgroundColor: '#08151d',
    icon: path.join(__dirname, 'app', 'icon-512.png'),
    autoHideMenuBar: true,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'electron-preload.cjs'),
      // Chromium calls every Mac "Intel", and only this process can see an Intel
      // build running under Rosetta: tell the page which installer fits.
      additionalArguments: [`--stratos-arch=${app.runningUnderARM64Translation ? 'arm64' : process.arch}`],
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
      backgroundThrottling: true,
      webviewTag: true,
    },
  });

  const window = mainWindow;
  const contents = window.webContents;
  const index = path.join(pageRoot().root, 'index.html');

  contents.on('before-input-event', (event, input) => {
    if (input.type === 'keyDown' && (input.key === 'F12' || (input.control && input.shift && String(input.key).toLowerCase() === 'i'))) {
      contents.toggleDevTools();
    }
  });
  contents.on('console-message', (event, ...legacy) => {
    const level = event.level !== undefined ? event.level : legacy[0];
    const message = event.message !== undefined ? event.message : legacy[1];
    if (level === 'error' || level === 3 || level === 2) note('page error: ' + message);
  });
  contents.on('render-process-gone', (event, details) => note('page process gone: ' + details.reason));
  contents.on('did-fail-load', (event, code, description, url, isMain) => {
    if (isMain && url && url.startsWith('file:')) {
      window.loadURL(messagePage('Stratos could not load its page', [description + ' (' + code + ')', url]));
    }
  });
  contents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/i.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  contents.on('will-navigate', (event, url) => {
    if (!url.startsWith('file://') && !url.startsWith('data:')) {
      event.preventDefault();
      if (/^https?:/i.test(url)) shell.openExternal(url);
    }
  });

  // The EFB's SimBrief page is the only site the app embeds: no bridge to
  // Stratos, its own cookies, and links to a new window go to the browser.
  contents.on('will-attach-webview', (event, preferences, params) => {
    delete preferences.preload;
    Object.assign(preferences, { nodeIntegration: false, nodeIntegrationInSubFrames: false, contextIsolation: true, sandbox: true, webSecurity: true });
    if (params.partition !== 'persist:simbrief' || !String(params.src).startsWith('https://dispatch.simbrief.com/')) event.preventDefault();
  });
  contents.on('did-attach-webview', (event, guest) => {
    guest.session.setPermissionRequestHandler((_, permission, callback) => callback(permission === 'clipboard-sanitized-write'));
    guest.setWindowOpenHandler(({ url }) => {
      if (/^https?:/i.test(url)) shell.openExternal(url);
      return { action: 'deny' };
    });
    guest.on('will-navigate', (navigation, url) => { if (!/^https:/i.test(url)) navigation.preventDefault(); });
  });

  if (!fs.existsSync(index)) {
    window.loadURL(messagePage('Stratos could not find its app files', [
      'Missing file: ' + index,
      'This build was packaged without the app folder. Reinstall from the official release.',
    ]));
  } else {
    window.loadFile(index);
  }
  window.once('ready-to-show', () => reveal(window));
  window.on('closed', () => { if (mainWindow === window) mainWindow = null; });
  window.webContents.on('did-finish-load', () => broadcast());
}

// ── IPC ──────────────────────────────────────────────────────────────
function diagnostics() {
  return {
    ...bridgeState,
    log: bridgeState.log.slice(-LOG_LIMIT),
    platform: process.platform,
    electron: process.versions.electron,
    appVersion: app.getVersion(),
    packaged: app.isPackaged,
    bridgeDir: bridgeDir(),
  };
}

ipcMain.handle('bridge:status', async () => {
  const health = await probeHealth(900);
  if (health) {
    bridgeState.version = health.version || bridgeState.version;
    bridgeState.simulator = health.simulator || bridgeState.simulator;
    bridgeState.dataDir = health.dataDir || bridgeState.dataDir;
    if (bridgeState.state !== 'connected') setState('connected', 'Bridge is reachable.');
  }
  return diagnostics();
});
ipcMain.handle('bridge:restart', async () => {
  stopBridge();
  await new Promise(resolve => setTimeout(resolve, 700));
  bridgeRestarts = 0;
  await startBridge({ manual: true });
  return { ok: true, message: 'Bridge restart requested.', state: bridgeState.state };
});
ipcMain.handle('bridge:stop', async () => {
  stopBridge();
  setState('stopped', 'Bridge stopped by the user. It will not restart until the app restarts or you press Restart.');
  return { ok: true };
});
// The whole window, as F11 does: unlike a page's own full screen it survives moving between pages.
ipcMain.handle('window:fullscreen', () => { if (mainWindow) mainWindow.setFullScreen(!mainWindow.isFullScreen()); });
ipcMain.handle('app:version', () => app.getVersion());

// ChartFox sign-in for the app: a window on ChartFox's own login. ChartFox can only answer to the
// website's registered address, so that answer is caught before the website loads and handed to the
// page that asked, which trades the code for its token.
const CHARTFOX_AUTHORIZE = 'https://api.chartfox.org/oauth/authorize?';
const CHARTFOX_CALLBACK = 'https://www.stratos-tracker.com/api/auth/chartfox/callback';
let chartfoxWindow = null;
ipcMain.handle('chartfox:connect', (_event, url) => new Promise(resolve => {
  if (!String(url).startsWith(CHARTFOX_AUTHORIZE)) { resolve({ ok: false, message: 'Restart Stratos, then sign in to ChartFox again.' }); return; }
  if (chartfoxWindow && !chartfoxWindow.isDestroyed()) { chartfoxWindow.focus(); resolve({ ok: false, message: 'The ChartFox sign-in is already open.' }); return; }
  const win = new BrowserWindow({
    width: 520, height: 760, parent: mainWindow || undefined, title: 'Sign in with ChartFox', autoHideMenuBar: true,
    webPreferences: { contextIsolation: true, sandbox: true, nodeIntegration: false },
  });
  chartfoxWindow = win;
  let settled = false;
  const finish = result => { if (settled) return; settled = true; resolve(result); if (!win.isDestroyed()) win.destroy(); };
  const answer = (event, target) => {
    const { origin, pathname, search } = new URL(target);
    if (origin + pathname !== CHARTFOX_CALLBACK) return;
    event.preventDefault();
    note('ChartFox answered the sign-in.');
    finish({ ok: true, query: search });
  };
  win.webContents.on('will-redirect', answer);
  win.webContents.on('will-navigate', answer);
  // Links that leave the sign-in (help pages, sign-up) open in the browser.
  win.webContents.setWindowOpenHandler(({ url: link }) => { if (/^https:/i.test(link)) shell.openExternal(link); return { action: 'deny' }; });
  win.on('closed', () => { chartfoxWindow = null; finish({ ok: false, cancelled: true }); });
  // A login that cannot load leaves an empty window; closing it is the way out, so say why instead.
  win.webContents.on('did-fail-load', (_failed, code, reason, _link, mainFrame) => {
    if (mainFrame && code !== -3) finish({ ok: false, message: `ChartFox could not be opened (${reason}).` });
  });
  win.loadURL(url).catch(() => {});
}));
ipcMain.handle('webupdate:status', () => ({ enabled: WEB_UPDATES, version: pageRoot().version, shellVersion: app.getVersion(), ready: null }));
ipcMain.handle('bridge:diagnostics', () => diagnostics());

// ── Premium entitlement ──────────────────────────────────────────────
// The page can ask; it cannot decide. A licence is only "premium" when the
// configured licence service says so, or when this build was started with
// STRATOS_DEV_PREMIUM=1 (a clearly labelled development entitlement, not a
// purchase). No value in browser storage is ever trusted.
async function premiumStatus() {
  if (String(process.env.STRATOS_DEV_PREMIUM || '') === '1') {
    return {
      premium: true, verified: true, mode: 'development', plan: 'Development entitlement',
      expiresAt: null, reason: 'This build has no payment step; the entitlement is a development override.',
    };
  }
  // Running from source (`npm start`) is the developer's own checkout: report a
  // labelled development entitlement instead of asking for an environment
  // variable to test a feature being built. A packaged build never takes this
  // path, so a shipped installer still needs a licence or the explicit flag.
  if (!app.isPackaged) {
    return {
      premium: true, verified: true, mode: 'development', plan: 'Development build',
      expiresAt: null,
      reason: 'Running from source (npm start): development entitlement, not a purchase.',
    };
  }
  const endpoint = String(process.env.STRATOS_ENTITLEMENT_URL || '').trim();
  let record = null;
  try {
    record = JSON.parse(fs.readFileSync(path.join(app.getPath('userData'), 'entitlement.json'), 'utf8'));
  } catch (_) { /* no stored licence */ }
  if (!endpoint) {
    return {
      premium: false, verified: true, mode: 'none', plan: null, expiresAt: null,
      reason: 'No licence service is configured (STRATOS_ENTITLEMENT_URL), so a purchase cannot be verified on this device.',
    };
  }
  if (!record || typeof record.token !== 'string' || record.token.length < 8) {
    return {
      premium: false, verified: true, mode: 'none', plan: null, expiresAt: null,
      reason: 'No licence token is stored on this device.',
    };
  }
  try {
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: record.token, product: 'stratos' }),
      signal: AbortSignal.timeout(10000),
    });
    if (!response.ok) {
      note(`Licence check answered ${response.status}.`);
      return { premium: false, verified: true, mode: 'none', plan: null, expiresAt: null, reason: `The licence service answered ${response.status}.` };
    }
    const answer = await response.json();
    const active = answer && answer.active === true;
    note(`Licence check: ${active ? 'active' : 'not active'}.`);
    return {
      premium: active, verified: true, mode: active ? 'licence' : 'none',
      plan: (answer && answer.plan) || null, expiresAt: (answer && answer.expiresAt) || null,
      reason: active ? '' : 'The licence service reports that this licence is not active.',
    };
  } catch (error) {
    const message = error && error.message ? error.message : String(error);
    note(`Licence check failed: ${message}`);
    return { premium: false, verified: true, mode: 'none', plan: null, expiresAt: null, reason: `The licence service could not be reached: ${message}` };
  }
}

ipcMain.handle('premium:status', () => premiumStatus());
ipcMain.handle('updater:status', () => updateStatus());
ipcMain.handle('updater:check', async () => {
  // Without published feeds there is nothing for electron-updater to read. The
  // renderer checks version.json itself and opens the installer, so this answers
  // honestly instead of failing on a missing file.
  if (!NATIVE_UPDATER) {
    return { ...updateStatus(), available: false, supported: false, mode: 'installer' };
  }
  if (!app.isPackaged || !autoUpdater) return { ...updateStatus(), available: false, supported: false };
  if (updateState.downloadedVersion) return { ...updateStatus(), available: true };
  updateState.error = '';
  try {
    const result = await autoUpdater.checkForUpdates();
    const version = result && result.updateInfo ? result.updateInfo.version : '';
    // electron-updater resolves with the running version when nothing is
    // published; comparing semantically keeps a stale manifest from looking new.
    const available = Boolean(version) && version !== app.getVersion();
    updateState.availableVersion = available ? version : '';
    updateState.lastCheckedAt = new Date().toISOString();
    if (!available) {
      note(`Stratos ${app.getVersion()} is the latest version.`);
      broadcastUpdate({ state: 'current' });
    }
    return { ...updateStatus(), available, version: version || app.getVersion() };
  } catch (error) {
    const message = error && error.message ? error.message : String(error);
    updateState.error = message;
    note(`Update check failed: ${message}`);
    return { ...updateStatus(), available: false, error: message };
  }
});
// Open the published installer for an update. Only the two hosts Stratos
// publishes on are accepted, so a tampered version.json cannot turn this into a
// general-purpose "open any URL" channel.
ipcMain.handle('updates:open-download', async (_event, url) => {
  const value = String(url || '');
  let parsed = null;
  try { parsed = new URL(value); } catch (_) { return { ok: false, message: 'That update link is not a URL.' }; }
  const allowed = /(^|\.)github\.com$/i.test(parsed.hostname)
    || /(^|\.)stratos-tracker\.com$/i.test(parsed.hostname);
  if (parsed.protocol !== 'https:' || !allowed) {
    note(`Refused an update download from ${parsed.hostname}: not a Stratos host.`);
    return { ok: false, message: 'That update link does not point at a Stratos download host.' };
  }
  await shell.openExternal(parsed.toString());
  note(`Opened the update download: ${parsed.toString()}`);
  return { ok: true };
});

// Windows: download the published installer, check it against the sha256 in
// version.json, then run it silently and quit. The NSIS installer replaces the
// app in place (user data lives in AppData and is untouched) and --force-run
// reopens Stratos when it is done.
let installing = false;
ipcMain.handle('updates:install-download', (_event, url, sha256) => installWindowsUpdate(url, sha256));
async function installWindowsUpdate(url, sha256, { signal, onProgress = () => {}, beforeRun = async () => {} } = {}) {
  if (process.platform !== 'win32' || !app.isPackaged) return { ok: false, unsupported: true, message: 'In-app install is for the packaged Windows app.' };
  let parsed = null;
  try { parsed = new URL(String(url || '')); } catch (_) { return { ok: false, message: 'That update link is not a URL.' }; }
  if (parsed.protocol !== 'https:' || !/(^|\.)github\.com$/i.test(parsed.hostname)) return { ok: false, message: 'That update link does not point at the Stratos releases.' };
  const want = String(sha256 || '').toLowerCase();
  if (!/^[a-f0-9]{64}$/.test(want)) return { ok: false, message: 'This release has no checksum, so it cannot be installed automatically.' };
  if (installing) return { ok: false, message: 'An update is already downloading.' };
  installing = true;
  try {
    note(`Downloading the update installer: ${parsed}`);
    const response = await electronNet.fetch(parsed.toString(), { signal });
    if (!response.ok) throw new Error(`The download failed (HTTP ${response.status}).`);
    const total = Number(response.headers.get('content-length')) || 0;
    const hash = crypto.createHash('sha256');
    const chunks = [];
    let got = 0, lastSent = 0;
    for await (const chunk of response.body) {
      hash.update(chunk); chunks.push(chunk); got += chunk.length;
      if (total && Date.now() - lastSent > 250) { lastSent = Date.now(); onProgress(got / total); broadcastUpdate({ state: 'downloading', percent: Math.round((got / total) * 100) }); }
    }
    if (hash.digest('hex') !== want) throw new Error('The downloaded installer did not match its published checksum; nothing was installed.');
    const file = path.join(app.getPath('temp'), `Stratos-Setup-${Date.now()}.exe`);
    fs.writeFileSync(file, Buffer.concat(chunks.map(c => Buffer.from(c))));
    broadcastUpdate({ state: 'downloaded', percent: 100, installing: true });
    onProgress(1);
    await beforeRun();
    note(`Installer verified; running ${file} silently and quitting.`);
    const installer = spawn(file, ['/S', '--force-run'], { detached: true, stdio: 'ignore', windowsHide: true });
    await once(installer, 'spawn'); // rejects when Windows or an antivirus blocks it
    installer.unref();
    setTimeout(() => app.quit(), 600);
    return { ok: true };
  } catch (error) {
    installing = false;
    const message = error && error.message ? error.message : String(error);
    note(`Update install failed: ${message}`);
    broadcastUpdate({ state: 'error', message });
    return { ok: false, message };
  }
}

/** Dotted versions compared as numbers: 2.4.10 is newer than 2.4.9. */
function isNewerVersion(candidate, current) {
  const a = String(candidate || '').split('.').map(Number), b = String(current || '').split('.').map(Number);
  for (let i = 0; i < Math.max(a.length, b.length); i += 1) {
    const x = a[i] || 0, y = b[i] || 0;
    if (!Number.isFinite(x) || !Number.isFinite(y)) return false;
    if (x !== y) return x > y;
  }
  return false;
}

// ── Updating at launch ───────────────────────────────────────────────
// An update installs before the app opens, in its own small window and without a
// question. Only what has a newer copy shows that window; everything else (up to
// date, offline, a site that does not answer in time) opens the app straight away.
const LAUNCH_UPDATE_URL = 'https://www.stratos-tracker.com/app/version.json';
const LAUNCH_CHECK_MS = 3000;
const LAUNCH_STALL_MS = 20000;
// How much of the bar is the download; the rest is the installer replacing the app.
const DOWNLOAD_SHARE = 0.9;
const markerFile = () => path.join(app.getPath('userData'), 'auto-update.json');
let updateWindow = null;

/** The newer Windows installer to run now, or null. A version that failed waits, so it cannot loop every launch. */
async function newInstaller() {
  if (process.platform !== 'win32' || !app.isPackaged) return null;
  try {
    const response = await electronNet.fetch(LAUNCH_UPDATE_URL, { cache: 'no-store', signal: AbortSignal.timeout(LAUNCH_CHECK_MS) });
    if (!response.ok) throw new Error(`version.json answered ${response.status}`);
    const manifest = await response.json();
    const version = String(manifest.latestVersion || '');
    const win = manifest.downloads && manifest.downloads.windows;
    if (!isNewerVersion(version, app.getVersion()) || !win || !win.url || !win.sha256) return null;
    let last = null;
    try { last = JSON.parse(fs.readFileSync(markerFile(), 'utf8')); } catch (_) { /* first try */ }
    if (last && last.version === version && Date.now() < Number(last.until)) {
      note(`Stratos ${version} did not install last time; trying again later.`);
      return null;
    }
    return { version, url: win.url, sha256: win.sha256 };
  } catch (error) {
    note(`Launch update check failed: ${error && error.message ? error.message : error}`);
    return null;
  }
}

/** Resolves to true when an installer is running and the app must not open, else false. */
async function updateBeforeOpening() {
  if (process.env.STRATOS_NO_AUTO_UPDATE === '1') return false;
  const stop = new AbortController();
  let last = Date.now(), label = '', skipped = false;
  const show = (text, from = 0) => {
    last = Date.now();
    label = text;
    // Closing the window means "open Stratos now": the update waits for the next launch.
    updateWindow = openUpdateWindow({ text, from, isQuitting: () => quitting, onSkip: () => { skipped = true; stop.abort(new Error('Closed before it finished.')); } });
  };
  const progress = value => { last = Date.now(); updateWindow.stall(false); updateWindow.text(label); updateWindow.progress(value); };
  const finish = async version => { clearInterval(watch); await updateWindow.finish(`Stratos ${version}`); };
  const watch = setInterval(() => {
    const quiet = Date.now() - last;
    if (!updateWindow || quiet < 4000) return;
    updateWindow.stall(true); updateWindow.text('Waiting for the connection');
    if (quiet > LAUNCH_STALL_MS) stop.abort(new Error('The connection stopped.'));
  }, 1000);
  const wait = (version, hours) => { try { fs.writeFileSync(markerFile(), JSON.stringify({ version, until: Date.now() + hours * 3600 * 1000 })); } catch (_) { /* retried next launch */ } };
  const failed = async error => {
    clearInterval(watch);
    note(`Launch update failed: ${error && error.message ? error.message : error}`);
    if (updateWindow && !skipped) await updateWindow.fail(`The update did not finish. Opening Stratos ${pageRoot().version}.`);
    return false;
  };
  try {
    // The installer closed the app and this is the new version opening: finish the logo it started.
    let installed = null;
    try { installed = JSON.parse(fs.readFileSync(markerFile(), 'utf8')); } catch (_) { /* no update yet */ }
    if (installed && installed.installing) {
      wait(installed.version, 24);
      if (installed.version === app.getVersion() && Date.now() - Number(installed.at) < 15 * 60 * 1000) {
        show(`Installing Stratos ${installed.version}`, DOWNLOAD_SHARE);
        await finish(installed.version);
        return false;
      }
    }

    const installer = newInstaller();
    // Page updates are for every platform; an installer brings its own pages, so it goes first.
    const pages = WEB_UPDATES ? webUpdates().check(pageRoot().root, {
      signal: stop.signal,
      timeout: LAUNCH_CHECK_MS,
      begin: async version => {
        if (await installer) return false;
        show(version === pageRoot().version ? 'Updating Stratos' : `Updating to Stratos ${version}`);
        return true;
      },
      progress: (done, total) => progress(done / total),
    }) : Promise.resolve(null);
    pages.catch(() => {}); // read below, after the installer

    const release = await installer;
    if (release) {
      show(`Downloading Stratos ${release.version}`);
      const result = await installWindowsUpdate(release.url, release.sha256, {
        signal: stop.signal,
        onProgress: value => progress(value * DOWNLOAD_SHARE),
        beforeRun: async () => {
          clearInterval(watch);
          updateWindow.text(`Installing Stratos ${release.version}. Stratos closes now and reopens by itself.`);
          fs.writeFileSync(markerFile(), JSON.stringify({ version: release.version, installing: true, at: Date.now() }));
          await new Promise(resolve => setTimeout(resolve, 2200));
        },
      });
      if (result.ok) return true;
      if (!skipped) wait(release.version, 1);
      return await failed(result.message);
    }
    const ready = await pages;
    if (ready) {
      webLoaded = { root: ready.root, version: ready.version, build: ready.build };
      await finish(ready.version);
    }
    return false;
  } catch (error) {
    return failed(error);
  } finally {
    clearInterval(watch);
  }
}

ipcMain.handle('updater:install', () => {
  if (!app.isPackaged || !autoUpdater || !updateState.downloadedVersion) {
    return { ok: false, message: 'No downloaded update is ready to install yet.' };
  }
  note('Restarting to install the downloaded update.');
  // Defer the restart so this reply reaches the renderer before the app quits.
  setImmediate(() => autoUpdater.quitAndInstall());
  return { ok: true };
});

// ── App lifecycle ────────────────────────────────────────────────────
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    } else if (updateWindow) updateWindow.focus();
  });

  app.whenReady().then(async () => {
    // A smoke run is headless: no bridge, no window, just the updater and its
    // receipt. It must never start a second bridge on a developer machine.
    if (smokeMode) {
      if (!autoUpdater || !NATIVE_UPDATER) {
        writeSmokeReceipt({ error: 'The native updater is disabled in this build; updates come from version.json.' }, 1);
        return;
      }
      startAutoUpdate();
      return;
    }

    // The renderer is a local file (origin "null"). Only the known public data
    // providers need CORS; charts arrive through the loopback bridge.
    const corsHosts = new Set([
      'aviationweather.gov', 'adsb.fi', 'api.adsb.one', 'api.adsb.lol', 'airplanes.live',
      'opensky-network.org', 'data.vatsim.net', 'hexdb.io',
      'ourairports.com', 'davidmegginson.github.io', 'raw.githubusercontent.com',
      'tile.openstreetmap.org', 'server.arcgisonline.com', 'overpass-api.de',
      'overpass.kumi.systems', 'overpass.private.coffee', 'simbrief.com',
      'www.simbrief.com', 'metar.vatsim.net', '127.0.0.1', 'localhost',
      // The site's own chart API: catalogues and documents from the publishers
      // whose terms allow in-app display, which the bridge does not serve.
      'www.stratos-tracker.com',
      'api.ivao.aero',
    ]);
    // Charts are rendered by the bundled pdf.js from bytes fetched through the
    // bridge, so no third-party site is framed any more.

    // The photo API refuses a browser User-Agent and asks for an application
    // name with a contact URL. A page cannot set that header, and the renderer
    // is the browser here, so the main process supplies it for that host only.
    session.defaultSession.webRequest.onBeforeSendHeaders((details, callback) => {
      let hostname = '';
      try { hostname = new URL(details.url).hostname; } catch (_) {}
      const requestHeaders = { ...(details.requestHeaders || {}) };
      if (hostname === 'api.planespotters.net') {
        requestHeaders['User-Agent'] = `Stratos/${app.getVersion()} (+https://github.com/Nyclyy/stratos-tracker)`;
      }
      callback({ requestHeaders });
    });

    session.defaultSession.webRequest.onHeadersReceived((details, callback) => {
      let hostname = '';
      try { hostname = new URL(details.url).hostname; } catch (_) {}
      const headers = { ...(details.responseHeaders || {}) };
      const type = String((Object.entries(headers).find(([name]) => name.toLowerCase() === 'content-type') || [])[1] || '');
      // A chart is read from whichever authority publishes it, so any document or picture may be read.
      const document = /^(application\/pdf|image\/(png|jpeg|gif))\b/i.test(type);
      if (corsHosts.has(hostname) || document) {
        // Two of this header count as none, so a publisher's own goes first.
        for (const name of Object.keys(headers)) if (name.toLowerCase() === 'access-control-allow-origin') delete headers[name];
        headers['Access-Control-Allow-Origin'] = ['*'];
        headers['Access-Control-Allow-Headers'] = ['Content-Type, X-Stratos-Token'];
        headers['Access-Control-Allow-Methods'] = ['GET, POST, OPTIONS'];
      }
      callback({ responseHeaders: headers });
    });

    session.defaultSession.setPermissionRequestHandler((contents, permission, callback) => {
      const allowed = new Set(['clipboard-sanitized-write', 'fullscreen']);
      callback(allowed.has(permission));
    });

    setState('starting', 'Starting the simulator bridge…');
    startBridge();
    if (await updateBeforeOpening()) return;
    if (WEB_UPDATES) webUpdates().cleanup(pageRoot().root);
    createWindow(updateWindow ? window => updateWindow.openInto(window) : undefined);
    startAutoUpdate();
    clearInterval(probeTimer);
    probeTimer = setInterval(async () => {
      if (quitting) return;
      const health = await probeHealth(1000);
      if (health) {
        bridgeState.version = health.version || bridgeState.version;
        bridgeState.simulator = health.simulator || null;
        if (bridgeState.state !== 'connected') setState('connected', 'Bridge is reachable.');
      } else if (bridgeChild) {
        if (bridgeState.state === 'connected') setState('starting', 'Bridge process is running; waiting for a response…');
      } else if (bridgeState.state === 'connected') {
        setState('error', 'The bridge stopped responding.');
      }
    }, 8000);

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow();
    });
  });

  app.on('child-process-gone', (event, details) => {
    if (details.type === 'GPU' && !process.argv.includes('--safe')) {
      note('GPU process gone (' + details.reason + '), restarting in safe mode');
      quitting = true;
      stopBridge();
      app.relaunch({ args: process.argv.slice(1).concat('--safe') });
      app.exit(0);
    }
  });
  app.on('before-quit', () => {
    quitting = true;
    stopBridge();
  });
  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
  });
}
