/* The window Stratos shows at launch instead of the app while an update installs:
   the logo fills with the real percent, then the box grows into the app window.

   The page (update-window/index.html) has no access to the app. This side calls
   its functions; it never calls back. */
const { BrowserWindow, screen } = require('electron');
const path = require('node:path');

const SIZE = 380; // the 300 px box and room for its shadow
const frame = () => new Promise(resolve => setTimeout(resolve, 50));

function makeWindow(options) {
  const win = new BrowserWindow({
    title: 'Updating Stratos',
    icon: path.join(__dirname, 'app', 'icon-512.png'),
    frame: false, transparent: true, backgroundColor: '#00000000', hasShadow: false,
    resizable: false, maximizable: false, fullscreenable: false, show: false,
    ...options,
    webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true, backgroundThrottling: false },
  });
  win.loadFile(path.join(__dirname, 'update-window', 'index.html'));
  return win;
}
/** Run one of the page's functions; a window that has gone answers null. */
async function call(win, name, ...args) {
  if (win.isDestroyed()) return null;
  try { return await win.webContents.executeJavaScript(`${name}(${args.map(a => JSON.stringify(a)).join(',')})`); } catch (_) { return null; }
}

/** onSkip: the person closed the window (Escape does the same) and wants the app now. */
function openUpdateWindow({ from = 0, text, onSkip, isQuitting }) {
  const win = makeWindow({ width: SIZE, height: SIZE, center: true });
  win.on('close', event => { if (!isQuitting()) { event.preventDefault(); onSkip(); } });
  win.webContents.on('before-input-event', (_event, input) => { if (input.type === 'keyDown' && input.key === 'Escape') onSkip(); });
  win.once('ready-to-show', () => { if (!win.isDestroyed()) win.show(); });
  call(win, 'begin', from, text);

  return {
    focus: () => { if (!win.isDestroyed()) win.focus(); },
    text: value => call(win, 'text', value),
    progress: value => call(win, 'progress', value),
    stall: on => call(win, 'stall', on),
    finish: value => call(win, 'finish', value),
    fail: value => call(win, 'fail', value),
    /** Grow the box into `app` (created, drawn, still hidden), then show it. */
    async openInto(app) {
      let cover = null;
      try {
        if (win.isDestroyed() || app.isDestroyed()) return;
        const a = app.getBounds(), b = win.getBounds();
        const onScreen = screen.getDisplayMatching(a).id === screen.getDisplayMatching(b).id;
        if (!onScreen) return;
        cover = makeWindow({ ...a, focusable: false, skipTaskbar: true, alwaysOnTop: true });
        cover.setIgnoreMouseEvents(true);
        await call(cover, 'restore', await call(win, 'state'), b.x + b.width / 2 - a.x, b.y + b.height / 2 - a.y);
        cover.showInactive();
        await frame();
        win.hide();
        // Windows counts an invisible 7 px border as part of a window.
        await call(cover, 'grow', process.platform === 'win32' ? '0 7px 7px 7px' : '0px');
        if (!app.isDestroyed()) app.show();
        await frame();
        await call(cover, 'leave');
      } finally {
        if (!app.isDestroyed() && !app.isVisible()) app.show();
        for (const w of [cover, win]) if (w && !w.isDestroyed()) w.destroy();
      }
    },
  };
}

module.exports = { openUpdateWindow };
