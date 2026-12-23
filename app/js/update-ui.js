/* The visible half of the update system: the announcement dialog and the
   Settings → Updates centre.

   Both are drawn here so the desktop app, the website and the installed iPhone
   app show the same wording and the same states. The component keeps its styles
   in one injected stylesheet: it is opened from many pages, and a dialog must
   never depend on which page stylesheet happens to be loaded. */

import {
  SEVERITY_LABEL,
  CHECK_INTERVAL_MS,
  checkForUpdate,
  changelogGroups,
  downloadFor,
  platformKey,
  formatChecked,
  formatDate,
  isAvailable,
  isNewer,
  isRequired,
  readCache,
  readDismissed,
  shouldPrompt,
  totalChanges,
  writeDismissed,
  updateKind,
  watchServiceWorker,
  activateServiceWorker,
  refreshServiceWorker,
} from './lib/updates.js';
import { APP_VERSION } from './lib/version.js';

const STYLE_ID = 'stratos-update-styles';

/* Windows desktop: download, verify and run the installer in the app, which
   then restarts on the new version. null = not available here (use the download). */
async function installInApp(desktop, release) {
  const entry = release && release.downloads && release.downloads.windows;
  if (!desktop?.installUpdateDownload || platformKey() !== 'windows' || !entry?.url || !entry.sha256) return null;
  const result = await desktop.installUpdateDownload(entry.url, entry.sha256).catch(error => ({ ok: false, message: error.message }));
  return result && result.unsupported ? null : result;
}

const CSS = `
.su-backdrop{position:fixed;inset:0;z-index:120;display:flex;align-items:center;justify-content:center;
  padding:24px;background:rgba(0,0,0,.55)}
.su-modal{width:min(600px,100%);max-height:min(86vh,780px);overflow:auto;box-sizing:border-box;
  background:var(--ui);color:var(--txt);border:1px solid var(--line);border-radius:14px;
  box-shadow:var(--lift);font-family:var(--face,Inter,"Segoe UI",system-ui,sans-serif)}
.su-head{padding:24px 26px 0}
.su-kind{margin:0 0 6px;font-size:14px;font-weight:600;color:var(--mut)}
.su-kind.is-important{color:var(--warn)}
.su-kind.is-critical{color:var(--red)}
.su-modal h2{margin:0 0 6px;font-size:22px;font-weight:680;line-height:1.2;letter-spacing:-.012em}
.su-sub{margin:0;color:var(--mut);font-size:14.5px;line-height:1.5}
.su-versions{display:flex;align-items:flex-start;gap:32px;margin:20px 0 0}
.su-version span{display:block;font-size:13.5px;color:var(--mut)}
.su-version b{font-size:18px;font-weight:650;font-variant-numeric:tabular-nums}
.su-meta{flex:1;font-size:13.5px;color:var(--mut);line-height:1.5}
.su-meta b{display:block;color:var(--txt);font-size:14px;font-weight:600}
.su-reason{margin:16px 0 0;padding:12px 14px;border-radius:10px;background:color-mix(in srgb,var(--red) 13%,var(--ui));
  font-size:14px;line-height:1.5}
.su-body{padding:20px 26px 0}
.su-group{margin:0 0 16px}
.su-group h3{margin:0 0 6px;font-size:15px;font-weight:640}
.su-group ul{margin:0;padding:0 0 0 18px}
.su-group li{padding:3px 0;font-size:14px;line-height:1.5}
.su-group li::marker{color:var(--mut)}
.su-empty{margin:0;color:var(--mut);font-size:14px}
.su-more{background:none;border:0;padding:6px 0;color:var(--acc);font:inherit;font-size:14px;font-weight:600;cursor:pointer}
.su-more:hover{text-decoration:underline;text-underline-offset:3px}
.su-progress{margin:16px 0 0}
.su-progress-row{display:flex;align-items:baseline;gap:10px;font-size:14px;color:var(--mut)}
.su-progress-row b{margin-left:auto;color:var(--txt);font-variant-numeric:tabular-nums}
.su-bar{height:5px;margin-top:9px;border-radius:3px;background:var(--track);overflow:hidden}
.su-bar span{display:block;height:100%;width:0;background:var(--acc);border-radius:3px;transition:width .2s ease}
.su-progress.is-error .su-bar span{background:var(--red)}
.su-progress-note{margin:7px 0 0;font-size:13.5px;line-height:1.5;color:var(--mut)}
.su-progress.is-error .su-progress-note{color:var(--red)}
.su-foot{position:sticky;bottom:0;z-index:1;display:flex;align-items:center;gap:8px;flex-wrap:wrap;
  padding:16px 26px;margin-top:6px;background:var(--ui)}
.su-foot .su-spacer{flex:1 1 auto}
.su-btn{min-height:40px;padding:0 16px;border-radius:10px;border:1px solid var(--edge);
  background:var(--ui);color:var(--ink);font:500 14px/1.2 var(--face,inherit);cursor:pointer;transition:background-color .16s ease}
.su-btn:hover:not(:disabled){background:var(--ui2)}
.su-btn.primary{background:var(--pri);border-color:var(--pri);color:var(--on-pri);font-weight:600}
.su-btn.primary:hover:not(:disabled){background:color-mix(in srgb,var(--pri) 88%,var(--mut))}
.su-btn:disabled{opacity:.45;cursor:default}
.su-btn:focus-visible,.su-more:focus-visible,.su-release:focus-visible{outline:2px solid var(--focus);outline-offset:2px}
.su-note{margin:0;padding:0 26px 20px;font-size:13px;line-height:1.5;color:var(--mut)}

/* Settings centre */
.su-centre{display:flex;flex-direction:column;gap:18px}
.su-centre-top{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:12px 24px}
.su-fact span,.su-fact small{display:block;font-size:13.5px;color:var(--mut)}
.su-fact b{display:block;margin:2px 0;font-size:16px;font-weight:650;font-variant-numeric:tabular-nums}
.su-new{display:flex;flex-wrap:wrap;gap:12px 20px;align-items:center;padding:14px 0;border-block:1px solid var(--line)}
.su-new .su-fact{flex:1 1 240px}
.su-actions{display:flex;align-items:center;gap:8px 14px;flex-wrap:wrap}
.su-centre .su-progress{margin:0}
.su-status{font-size:14px;color:var(--mut);line-height:1.5}
.su-status b{color:var(--txt)}
.su-status.is-error{color:var(--red)}
.su-history h3{margin:0;padding-bottom:10px;font-size:15px;font-weight:640}
.su-release{display:grid;grid-template-columns:64px minmax(0,1fr) auto;align-items:center;gap:12px;width:100%;min-height:44px;
  padding:8px 0;border:0;border-top:1px solid var(--line);border-radius:0;background:none;
  color:inherit;font:inherit;font-size:14px;text-align:left;cursor:pointer}
.su-release:hover span{color:var(--txt);text-decoration:underline;text-underline-offset:3px}
.su-release b{font-weight:600;font-variant-numeric:tabular-nums}
.su-release span{color:var(--mut);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.su-release em{font-style:normal;font-size:13.5px;color:var(--mut)}
.su-release.is-latest em{color:var(--txt);font-weight:600}
.su-centre-empty{margin:0;font-size:14px;color:var(--mut)}
@media (max-width:560px){
  .su-centre-top{grid-template-columns:1fr}
  .su-modal h2{font-size:19px}
  .su-versions{flex-wrap:wrap}
  .su-meta{margin-left:0;text-align:left;width:100%}
  .su-foot{padding:12px 16px calc(12px + env(safe-area-inset-bottom,0px))}
  .su-foot .su-btn.primary{flex:1 1 100%;order:-1}
  .su-head,.su-body{padding-left:16px;padding-right:16px}
  .su-modal{max-height:92vh}
}
@media (prefers-reduced-motion:reduce){
  .su-bar span{transition:none}
}
`;

function ensureStyles(doc = document) {
  if (doc.getElementById(STYLE_ID)) return;
  const style = doc.createElement('style');
  style.id = STYLE_ID;
  style.textContent = CSS;
  doc.head.appendChild(style);
}

/** The updater's raw errors carry headers and stack noise; show one honest line. */
function friendlyMessage(text) {
  const raw = String(text == null ? '' : text).trim();
  if (!raw) return 'The update could not start.';
  if (/latest(-\w+)?\.ya?ml|Cannot find .*in the latest release|HttpError/i.test(raw)) {
    return 'This version cannot update itself any more. Download the installer instead.';
  }
  return raw.split(/\r?\n|Headers:/)[0].slice(0, 220);
}

function esc(value) {
  return String(value == null ? '' : value).replace(/[&<>"']/g, c => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
  ));
}

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text != null) node.textContent = text;
  return node;
}

/** A dialog shell shared by the announcement and the changelog viewer. */
function mountDialog({ label, onClose, dismissible = true }) {
  ensureStyles();
  const backdrop = el('div', 'su-backdrop');
  const modal = el('div', 'su-modal');
  modal.setAttribute('role', 'dialog');
  modal.setAttribute('aria-modal', 'true');
  modal.setAttribute('aria-label', label);
  backdrop.appendChild(modal);
  document.body.appendChild(backdrop);
  const previous = document.activeElement;
  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    backdrop.remove();
    document.removeEventListener('keydown', onKey, true);
    try { previous?.focus?.({ preventScroll: true }); } catch (_) { /* gone */ }
    onClose?.();
  };
  const onKey = event => {
    if (event.key === 'Escape') {
      event.stopPropagation();
      // A required update has no dismiss affordance: Escape must not be a
      // quieter Remind me later.
      if (dismissible) close();
      else event.preventDefault();
      return;
    }
    // Keep focus inside the dialog while it is open.
    if (event.key !== 'Tab') return;
    const focusable = [...modal.querySelectorAll('button,a[href],input,select,[tabindex]:not([tabindex="-1"])')]
      .filter(node => !node.disabled && node.offsetParent !== null);
    if (!focusable.length) return;
    const first = focusable[0], last = focusable[focusable.length - 1];
    if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
    else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
  };
  backdrop.addEventListener('click', event => { if (event.target === backdrop) close(); });
  document.addEventListener('keydown', onKey, true);
  setTimeout(() => modal.querySelector('button.primary, button')?.focus?.({ preventScroll: true }), 30);
  return { backdrop, modal, close };
}

function groupsMarkup(groups) {
  return groups.map(group => `<div class="su-group"><h3>${esc(group.label)}</h3>
    <ul>${group.items.map(item => `<li>${esc(item)}</li>`).join('')}</ul></div>`).join('');
}

/** The full notes for one release, in a dialog (used by history and details). */
export function showChangelogDialog(release, { installedVersion = APP_VERSION } = {}) {
  const groups = changelogGroups(release);
  const { modal, close } = mountDialog({ label: `Stratos ${release.version} release notes` });
  modal.innerHTML = `
    <div class="su-head">
      ${release.severity === 'critical' || release.severity === 'important' ? `<p class="su-kind is-${release.severity}">${esc(SEVERITY_LABEL[release.severity])}</p>` : ''}
      <h2>Stratos ${esc(release.version)}</h2>
      <p class="su-sub">${esc(release.summary || 'Release notes for this build.')}</p>
      <div class="su-versions">
        <div class="su-version"><span>Released</span><b>${esc(formatDate(release.releasedAt) || 'unscheduled')}</b></div>
        <div class="su-meta"><b>${esc(String(totalChanges(release)))} changes</b>listed in these notes</div>
      </div>
      ${release.reason ? `<p class="su-reason"><strong>Why this matters:</strong> ${esc(release.reason)}</p>` : ''}
    </div>
    <div class="su-body">
      ${groups.length ? groupsMarkup(groups) : '<p class="su-empty">No detailed notes were published for this build.</p>'}
    </div>
    <div class="su-foot">
      <span class="su-spacer"></span>
      <button class="su-btn primary" data-close type="button">Close</button>
    </div>
    <p class="su-note">${installedVersion ? `You have version ${esc(installedVersion)}.` : ''}</p>`;
  for (const button of modal.querySelectorAll('[data-close]')) {
    button.addEventListener('click', close);
  }
}

/**
 * The announcement. `onApply` performs the update the platform supports: the
 * desktop app starts a verified installer download, the browser activates the
 * waiting service worker (or reloads for a newer build).
 */
export function showUpdateDialog({
  release,
  installedVersion,
  platform = 'web',
  onApply,
  onLater,
  onDetails,
  onClose,
  applyLabel = 'Update Now',
  laterLabel = 'Remind me later',
} = {}) {
  const kind = updateKind(release, installedVersion);
  const required = isRequired(release, installedVersion);
  const { modal, close } = mountDialog({ label: 'Stratos update available', onClose, dismissible: !required });
  const groups = changelogGroups(release);
  const preview = [];
  for (const group of groups) {
    if (preview.length >= 7) break;
    for (const item of group.items) {
      if (preview.length >= 7) break;
      preview.push({ label: group.label, item });
    }
  }

  modal.innerHTML = `
    <div class="su-head">
      ${kind === 'critical' || kind === 'important' ? `<p class="su-kind is-${kind}">${esc(SEVERITY_LABEL[kind])}</p>` : ''}
      <h2>A new version of Stratos is available</h2>
      <p class="su-sub">Update Stratos to get the latest improvements, features, and bug fixes.</p>
      <div class="su-versions">
        <div class="su-version"><span>Installed</span><b>v${esc(installedVersion)}</b></div>
        <div class="su-version is-new"><span>Available</span><b>v${esc(release.version)}</b></div>
        <div class="su-meta"><b>${esc(formatDate(release.releasedAt) || 'Date not published')}</b>${esc(release.summary || '')}</div>
      </div>
      ${required ? `<p class="su-reason"><strong>Why this update is required:</strong> ${esc(release.reason
        || (release.minimumSupported
          ? `This build is older than the supported minimum of v${release.minimumSupported}.`
          : 'The version you are running is no longer supported, so Stratos has to be updated.'))}</p>` : ''}
      ${!required && kind === 'critical' && release.reason ? `<p class="su-reason"><strong>Why this update matters:</strong> ${esc(release.reason)}</p>` : ''}
    </div>
    <div class="su-body">
      ${preview.length ? `<div class="su-group" data-preview><h3>What changed</h3>
        <ul>${preview.map(entry => `<li>${esc(entry.item)}</li>`).join('')}</ul>
        ${groups.reduce((n, g) => n + g.items.length, 0) > preview.length
          ? `<button class="su-more" data-details type="button">View full changelog</button>` : ''}
      </div>` : '<p class="su-empty">This release was published without detailed notes.</p>'}
      <div class="su-progress" data-progress hidden>
        <div class="su-progress-row"><span data-progress-label>Preparing…</span><b data-progress-value></b></div>
        <div class="su-bar"><span data-progress-bar></span></div>
        <p class="su-progress-note" data-progress-note></p>
      </div>
    </div>
    <div class="su-foot">
      ${required ? '' : `<button class="su-btn ghost" data-later type="button">${esc(laterLabel)}</button>`}
      <span class="su-spacer"></span>
      <button class="su-btn primary" data-apply type="button">${esc(applyLabel)}</button>
    </div>
    <p class="su-note" data-foot-note>${platform === 'desktop'
      ? 'The download opens in your browser. Run the installer when it finishes; your logbook, routes and settings stay exactly where they are.'
      : 'Stratos never reloads while you are flight tracking without asking. Your saved flights are untouched.'}</p>`;

  const progress = modal.querySelector('[data-progress]');
  const progressLabel = modal.querySelector('[data-progress-label]');
  const progressValue = modal.querySelector('[data-progress-value]');
  const progressBar = modal.querySelector('[data-progress-bar]');
  const progressNote = modal.querySelector('[data-progress-note]');
  const applyButton = modal.querySelector('[data-apply]');
  const laterButton = modal.querySelector('[data-later]');

  let busy = false;
  const setProgress = ({ percent = null, label = 'Downloading…', note = '', error = false } = {}) => {
    progress.hidden = false;
    progress.classList.toggle('is-error', Boolean(error));
    progressLabel.textContent = label;
    progressValue.textContent = percent == null ? '' : `${Math.max(0, Math.min(100, Math.round(percent)))}%`;
    progressBar.style.width = percent == null ? (error ? '100%' : '12%') : `${Math.max(0, Math.min(100, percent))}%`;
    progressNote.textContent = note;
  };

  modal.querySelector('[data-details]')?.addEventListener('click', () => {
    close();
    if (onDetails) onDetails();
    else showChangelogDialog(release, { installedVersion });
  });
  laterButton?.addEventListener('click', () => {
    if (busy) return;
    close();
    onLater?.();
  });
  applyButton?.addEventListener('click', async () => {
    if (busy) return;
    busy = true;
    applyButton.disabled = true;
    if (laterButton) laterButton.disabled = true;
    setProgress({ percent: null, label: platform === 'desktop' ? 'Asking for the release…' : 'Applying the update…', note: '' });
    try {
      const result = await onApply?.({ setProgress, close });
      if (result === false) {
        busy = false;
        applyButton.disabled = false;
        if (laterButton) laterButton.disabled = false;
      } else if (laterButton) {
        // The download is open and the instructions are on screen; the second
        // button becomes a plain Close so the pilot can go back to the app.
        busy = false;
        laterButton.disabled = false;
        laterButton.textContent = 'Close';
      }
    } catch (error) {
      busy = false;
      applyButton.disabled = false;
      if (laterButton) laterButton.disabled = false;
      setProgress({ percent: null, label: 'The update could not start.', note: error?.message || String(error), error: true });
      applyButton.textContent = 'Retry update';
    }
  });

  return { close, setProgress, element: modal };
}

/* ── Settings → Updates ─────────────────────────────────────────────── */

/**
 * Render the update centre into `root` (a plain container inside a Settings
 * card). It owns its own state: check, retry, history and the dialog.
 */
export async function mountUpdateCenter({ root, installedVersion = APP_VERSION, desktop = null, toast = () => {}, fetchImpl, urls } = {}) {
  ensureStyles();
  let state = {
    checking: false,
    result: null,
    desktop: null,
    error: '',
    // Kept apart from a failed check: an action the pilot just took is reported
    // first, and it does not hide the saved answer.
    actionError: '',
    progress: null,
  };
  let destroyed = false;
  let progressOff = null;

  const storedCache = readCache();
  if (storedCache) {
    const release = storedCache.manifest.latest;
    state.result = {
      state: release && isAvailable(release, installedVersion) ? 'available' : 'current',
      installedVersion,
      latestVersion: release?.version || installedVersion,
      release,
      releases: storedCache.manifest.releases,
      checkedAt: storedCache.checkedAt,
      source: 'cache',
      cached: true,
    };
  }
  if (desktop?.getUpdateStatus) {
    state.desktop = await desktop.getUpdateStatus().catch(() => null);
    if (state.desktop?.currentVersion) installedVersion = state.desktop.currentVersion;
    progressOff = desktop.onUpdateProgress?.(event => {
      if (destroyed || !event) return;
      state.progress = event;
      if (event.state === 'downloaded') {
        state.desktop = { ...(state.desktop || {}), downloaded: true, version: event.version };
        toast(`Stratos v${event.version} is downloaded and verified.`, 'good');
      }
      if (event.state === 'error') state.error = event.message || 'The download failed.';
      paint();
    });
  }

  // `release` is only set when the build is newer than the installed one; the
  // published version's date and notes still come from the history when the app
  // is already current.
  const latestRelease = () => state.result?.release
    || (state.result?.releases || []).find(item => item.version === state.result?.latestVersion)
    || null;
  const latestVersion = () => state.result?.latestVersion || installedVersion;
  // A build the native updater already downloaded needs no installer in the manifest.
  const offered = release => isAvailable(release, installedVersion)
    || Boolean(state.desktop?.downloaded && isNewer(release.version, installedVersion));
  // Newer but not offered: say why, instead of calling the installed one the latest.
  const noInstaller = () => {
    const release = latestRelease();
    return release && isNewer(release.version, installedVersion) && !offered(release)
      ? `v${release.version} has no installer for this computer yet.` : '';
  };

  async function runCheck({ quiet = false } = {}) {
    if (state.checking) return;
    state.checking = true;
    state.error = '';
    if (!quiet) paint();
    if (desktop?.checkForUpdates) {
      // The desktop updater answers with what it can actually download; the
      // manifest supplies the notes. Both are reported, never merged blindly.
      const desktopStatus = await desktop.checkForUpdates().catch(error => ({ error: error.message }));
      state.desktop = desktopStatus?.supported === false ? { ...(state.desktop || {}), supported: false } : { ...(state.desktop || {}), ...desktopStatus };
    }
    const result = await checkForUpdate({ installedVersion, fetchImpl, urls });
    state.result = result;
    state.checking = false;
    if (result.error) state.error = result.error;
    paint();
    if (!quiet) {
      if (result.state === 'available') toast(`Stratos v${result.latestVersion} is available.`, 'good');
      else if (result.state === 'current') toast(noInstaller() || `Stratos v${installedVersion} is the latest version.`, 'good');
      else toast(`Update check failed: ${result.error}`, 'bad');
    }
  }

  function paint() {
    if (destroyed) return;
    const release = latestRelease();
    const checked = state.result?.checkedAt;
    // A build only installs by itself when the native updater is compiled in and
    // enabled; every published release hands off to the installer instead.
    const nativeReady = Boolean(desktop?.checkForUpdates) && (state.desktop ? state.desktop.supported !== false : true);
    const downloaded = Boolean(state.desktop?.downloaded);
    const statusTone = state.error || state.actionError ? 'is-error' : '';
    const progress = state.progress;
    const percent = progress && Number.isFinite(Number(progress.percent)) ? Number(progress.percent) : null;

    root.innerHTML = `<div class="su-centre">
      <div class="su-centre-top">
        <div class="su-fact"><span>Installed</span><b>v${esc(installedVersion)}</b><small>${esc(platformName())}</small></div>
        <div class="su-fact"><span>Latest published</span><b>${latestVersion() ? `v${esc(latestVersion())}` : 'Unknown'}</b>
          <small>${release ? esc(formatDate(release.releasedAt) || 'date not published') : 'not checked yet'}</small></div>
        <div class="su-fact"><span>Last successful check</span><b>${esc(formatChecked(checked))}</b>
          <small>${state.result?.cached ? 'Saved answer' : 'From the release server'}</small></div>
      </div>
      ${release && offered(release) ? `
        <div class="su-new">
          <div class="su-fact">
            <span>${esc(SEVERITY_LABEL[release.severity] || 'Update available')}</span>
            <b>v${esc(release.version)}</b>
            <small>${esc(release.summary || `${totalChanges(release)} changes`)}${downloaded ? ' Downloaded and verified.' : ''}</small>
          </div>
          <button class="su-btn" data-history type="button">Read the notes</button>
          <button class="su-btn primary" data-apply type="button">${nativeReady && downloaded ? 'Restart to update' : 'Download installer'}</button>
        </div>` : ''}
      ${progress ? `<div class="su-progress ${progress.state === 'error' ? 'is-error' : ''}">
        <div class="su-progress-row"><span>${esc(progress.label || (progress.state === 'error' ? 'Download failed' : 'Downloading the installer'))}</span>
          <b>${percent == null ? '' : `${Math.round(percent)}%`}</b></div>
        <div class="su-bar"><span style="width:${percent == null ? (progress.state === 'error' ? 100 : 8) : Math.max(0, Math.min(100, percent))}%"></span></div>
        <p class="su-progress-note">${esc(progress.message || progress.note || (progress.state === 'downloaded' ? 'Verified against the published checksum. Restart Stratos to finish.' : ''))}</p>
      </div>` : ''}
      <div class="su-actions">
        <button class="su-btn" data-check type="button" ${state.checking ? 'disabled' : ''}>${state.checking ? 'Checking…' : 'Check for updates'}</button>
        ${state.error || state.actionError ? '<button class="su-btn" data-retry type="button">Retry</button>' : ''}
        <span class="su-status ${statusTone}">${statusText()}</span>
      </div>
      ${state.result?.cached && state.result.error ? `<p class="su-centre-empty">The release server could not be reached (${esc(state.result.error)}). This is the saved answer from ${esc(formatChecked(state.result.checkedAt))}.</p>` : ''}
      ${!nativeReady && desktop ? '<p class="su-centre-empty">Updates are installed by running the published installer: download it, run it, and Stratos reopens with your logbook, routes and settings untouched.</p>' : ''}
      <div class="su-history"><h3>Release history</h3>
        ${(state.result?.releases || []).slice(0, 8).map(item => `
          <button class="su-release ${item.version === latestVersion() ? 'is-latest' : ''}" data-release="${esc(item.version)}" type="button">
            <b>v${esc(item.version)}</b>
            <span>${esc(item.summary || 'No summary published')}</span>
            <em>${esc(item.version === installedVersion ? 'Installed' : item.version === latestVersion() ? 'Latest' : formatDate(item.releasedAt))}</em>
          </button>`).join('') || '<p class="su-centre-empty">Release history appears after the first successful check.</p>'}
      </div>
      <p class="su-centre-empty">Updating keeps your flights and settings.</p>
    </div>`;

    root.querySelector('[data-check]')?.addEventListener('click', () => runCheck());
    root.querySelector('[data-retry]')?.addEventListener('click', () => runCheck());
    root.querySelector('[data-history]')?.addEventListener('click', () => {
      if (release) showChangelogDialog(release, { installedVersion });
    });
    root.querySelector('[data-apply]')?.addEventListener('click', () => applyUpdate());
    for (const button of root.querySelectorAll('[data-release]')) {
      button.addEventListener('click', () => {
        const item = (state.result?.releases || []).find(candidate => candidate.version === button.dataset.release);
        if (item) showChangelogDialog(item, { installedVersion });
      });
    }
  }

  function statusText() {
    if (state.checking) return 'Contacting the release manifest…';
    if (state.progress?.state === 'error') return state.progress.message || 'The download failed.';
    // A refused or failed action outranks the saved answer: it is the thing the
    // pilot just tried and the reason it did not happen.
    if (state.actionError) return state.actionError;
    // A cached answer is still a real answer: the release it names is available.
    // The network failure is reported beside it, not instead of it.
    if (state.result?.state === 'available') {
      return `v${state.result.latestVersion} is available.${state.result.cached ? ' This is the last saved answer; the release server could not be reached.' : ''}`;
    }
    if (state.result?.state === 'current') {
      return `${noInstaller() || `v${installedVersion} is current.`}${state.result.error ? ' This is the last saved answer; the release server could not be reached.' : ''}`;
    }
    if (state.desktop?.error) return friendlyMessage(state.desktop.error);
    if (state.error) return `Update check failed: ${state.error}`;
    if (state.result?.state === 'error') return `Update check failed: ${state.result.error}`;
    return 'Not checked yet.';
  }

  function platformName() {
    if (desktop) return 'Stratos desktop';
    if (window.matchMedia?.('(display-mode: standalone)').matches) return 'Installed web app';
    return 'Browser build';
  }

  async function applyUpdate() {
    const release = latestRelease();
    const nativeReady = Boolean(desktop?.checkForUpdates) && (state.desktop ? state.desktop.supported !== false : true);
    if (nativeReady && desktop?.installUpdate && state.desktop?.downloaded) {
      await desktop.installUpdate().catch(error => { state.actionError = friendlyMessage(error.message); });
      return;
    }
    if (nativeReady) {
      state.progress = { state: 'checking', label: 'Asking for the release…', percent: null };
      paint();
      const result = await desktop.checkForUpdates().catch(error => ({ error: error.message }));
      if (result?.error) state.actionError = friendlyMessage(result.error);
      else if (result?.downloaded) await desktop.installUpdate?.();
      else if (result?.available) state.progress = { state: 'downloading', label: 'Downloading the installer…', percent: null, message: 'Stratos verifies the package before it runs.' };
      else state.progress = null;
      paint();
      return;
    }
    // The web app (phone, tablet, browser without an installer) updates by
    // loading the new build: nothing is downloaded.
    if (!desktop && !platformKey()) { location.reload(); return; }
    // The published release ships installers, not updater feeds, so updating is a
    // download the pilot runs. Nothing here replaces the installed files, and a
    // failure never leaves the installation half-written.
    if (release) {
      state.progress = { state: 'downloading', label: 'Downloading the update…', percent: null };
      paint();
      const inApp = await installInApp(desktop, release);
      if (inApp && inApp.ok) { state.progress = { state: 'downloaded', label: 'Installing the update…', percent: 100, message: 'Stratos closes and reopens on the new version.' }; paint(); return; }
      if (inApp) { state.progress = null; state.actionError = friendlyMessage(inApp.message); paint(); return; }
      const url = downloadFor(release, platformKey());
      if (!url) {
        state.actionError = `No installer is published for ${platformName().toLowerCase()} yet.`;
        paint();
        return;
      }
      state.actionError = '';
      state.progress = {
        state: 'downloading',
        label: 'Opening the installer download…',
        percent: null,
        message: 'Your logbook, routes, aircraft profiles and SimBrief settings are not touched.',
      };
      paint();
      let opened = { ok: true };
      if (desktop?.openUpdateDownload) {
        opened = await desktop.openUpdateDownload(url).catch(error => ({ ok: false, message: error.message }));
      } else {
        window.open(url, '_blank', 'noopener');
      }
      if (opened && opened.ok === false) {
        state.progress = null;
        state.actionError = friendlyMessage(opened.message);
      } else {
        state.progress = {
          state: 'downloaded',
          label: `Stratos v${release.version} is downloading`,
          percent: 100,
          message: 'Run the installer when it finishes: Stratos closes and reopens with your data intact. On macOS, open the DMG and drag Stratos to Applications.',
        };
      }
      paint();
      return;
    }
    const registration = await navigator.serviceWorker?.getRegistration().catch(() => null);
    if (registration?.waiting) {
      await activateServiceWorker(registration);
      window.location.reload();
      return;
    }
    // A newer manifest with no waiting worker means the HTML/asset cache is
    // behind; a network-first reload is the safe way to pick it up.
    window.location.reload();
  }

  paint();
  // A cache hit is shown immediately; refresh it in the background.
  runCheck({ quiet: true });

  return {
    refresh: () => runCheck(),
    destroy() {
      destroyed = true;
      progressOff?.();
      root.innerHTML = '';
    },
  };
}

/* ── App-wide mounting ──────────────────────────────────────────────── */

/**
 * Startup checking, once per page. The check never blocks the app and the
 * prompt is raised only for a release that was not already dismissed.
 *
 * `desktop` is window.stratosDesktop when the page runs inside Electron.
 */
export function initAppUpdates({ desktop = null, installedVersion = APP_VERSION, delay = 2500 } = {}) {
  ensureStyles();
  const state = { registration: null, waiting: null, result: null, dialogOpen: false, timer: null, setProgress: null };

  // The native updater reports download progress when a build enables it
  // (STRATOS_NATIVE_UPDATER=1). The published release uses the installer path,
  // so this listener simply stays silent there.
  const progressOff = desktop?.onUpdateProgress?.(event => {
    if (!event) return;
    // A release installing itself at launch: a status line, no question to answer.
    if (event.automatic) { state.autoInstall = true; state.autoVersion = event.version || ''; }
    if (state.autoInstall && !event.version) event = { ...event, version: state.autoVersion };
    if (state.autoInstall && !state.dialogOpen) { showAutoInstall(event); return; }
    if (!state.dialogOpen || !state.setProgress) return;
    if (event.state === 'downloading') {
      state.setProgress({
        percent: Number.isFinite(Number(event.percent)) ? Number(event.percent) : null,
        label: 'Downloading the verified installer…',
        note: 'You can keep using Stratos; it restarts when the download is verified.',
      });
    } else if (event.state === 'downloaded' && event.installing) {
      state.setProgress({ percent: 100, label: 'Installing the update…', note: 'Stratos closes and reopens on the new version. Your data is kept.' });
    } else if (event.state === 'downloaded') {
      state.setProgress({
        percent: 100,
        label: `Stratos ${event.version || ''} is downloaded and verified`.trim(),
        note: 'It installs when Stratos quits or next opens, or press Restart to update in Settings → Updates.',
      });
    } else if (event.state === 'error') {
      state.setProgress({
        percent: null,
        label: 'The download did not finish.',
        note: event.message || 'Check the connection and try again; nothing was installed.',
        error: true,
      });
    }
  });

  let autoBanner = null;
  const showAutoInstall = event => {
    if (!autoBanner || !autoBanner.isConnected) {
      autoBanner = document.createElement('div');
      autoBanner.className = 'su-toast';
      autoBanner.setAttribute('role', 'status');
      Object.assign(autoBanner.style, {
        position: 'fixed', left: '50%', bottom: '18px', transform: 'translateX(-50%)', zIndex: '110',
        maxWidth: 'min(560px, calc(100vw - 24px))', padding: '10px 14px', background: 'var(--ui)', color: 'var(--txt)',
        border: '1px solid var(--edge)', borderRadius: '14px', boxShadow: 'var(--lift)',
        font: '13px/1.45 var(--face, system-ui, sans-serif)',
      });
      document.body.appendChild(autoBanner);
    }
    const pct = Number.isFinite(Number(event.percent)) ? ` ${Number(event.percent)}%` : '';
    const text = event.state === 'error'
      ? ['The update did not install.', event.message || 'Stratos keeps running on this version and tries again tomorrow.']
      : event.state === 'downloaded'
        ? ['Installing the update…', 'Stratos closes and reopens on the new version. Your data is kept.']
        : [`Updating Stratos${event.version ? ` to ${event.version}` : ''}…${pct}`, 'Downloading the verified installer. Stratos restarts by itself when it is ready.'];
    autoBanner.replaceChildren(Object.assign(document.createElement('b'), { textContent: text[0] }), document.createElement('br'), text[1]);
    if (event.state === 'error') { state.autoInstall = false; setTimeout(() => autoBanner && autoBanner.remove(), 12000); }
  };

  // One banner, however many times the registration and the updatefound event
  // report the same waiting worker.
  let buildBanner = null;
  const notifyBuild = () => {
    if (state.dialogOpen) return;
    if (buildBanner && buildBanner.isConnected) return;
    const banner = document.createElement('div');
    buildBanner = banner;
    banner.className = 'su-toast';
    banner.setAttribute('role', 'status');
    banner.innerHTML = `<b>A new Stratos build is ready.</b>
      <span>Reload to use it. Nothing is lost, and a flight in progress stays recorded.</span>
      <button type="button" data-reload>Reload now</button>
      <button type="button" data-dismiss aria-label="Dismiss">Later</button>`;
    Object.assign(banner.style, {
      position: 'fixed', left: '50%', bottom: '18px', transform: 'translateX(-50%)',
      zIndex: '110', display: 'flex', alignItems: 'center', gap: '12px', flexWrap: 'wrap',
      maxWidth: 'min(680px, calc(100vw - 24px))', padding: '10px 12px 10px 14px',
      background: 'var(--ui)', color: 'var(--txt)', border: '1px solid var(--edge)',
      borderRadius: '14px', boxShadow: 'var(--lift)',
      font: '13px/1.45 var(--face, system-ui, sans-serif)',
    });
    for (const button of banner.querySelectorAll('button')) {
      Object.assign(button.style, {
        height: '34px', padding: '0 12px', borderRadius: '10px', cursor: 'pointer',
        border: '1px solid var(--edge)', background: 'var(--ui2)', color: 'var(--txt)',
        font: 'inherit', fontWeight: '600',
      });
    }
    banner.querySelector('[data-reload]').addEventListener('click', async () => {
      banner.remove();
      buildBanner = null;
      await applyBuild();
    });
    banner.querySelector('[data-dismiss]').addEventListener('click', () => {
      banner.remove();
      buildBanner = null;
    });
    document.body.appendChild(banner);
  };

  // Desktop: a release on the same installer line (2.4.x on 2.4) arrives as a
  // web update and a reload, so it never asks for the installer.
  let web = null;
  desktop?.getWebUpdateStatus?.().then(s => { web = s; if (s && s.ready) { state.webReady = true; notifyBuild(); } }).catch(() => {});
  const webOff = desktop?.onWebUpdate?.(() => { state.webReady = true; notifyBuild(); });
  const line = v => String(v || '').split('.').slice(0, 2).join('.');

  const announce = result => {
    if (!result || result.state !== 'available' || !result.release) return;
    if (web && web.enabled && line(result.release.version) === line(web.shellVersion)) return;
    if (result.cached && result.error) return;
    const dismissed = readDismissed();
    if (!shouldPrompt(result.release, { installedVersion, dismissed })) return;
    if (state.dialogOpen || state.autoInstall) return;
    state.dialogOpen = true;
    showUpdateDialog({
      release: result.release,
      installedVersion,
      platform: desktop ? 'desktop' : 'web',
      laterLabel: 'Remind me later',
      onLater: () => {
        state.dialogOpen = false;
        writeDismissed(null, result.release);
      },
      onApply: async ({ setProgress }) => {
        state.setProgress = setProgress;
        // Updates are installers, not updater feeds: the release publishes one
        // per platform and this opens the right one. Nothing here modifies the
        // installed app, so a failed download can never corrupt an installation.
        const inApp = await installInApp(desktop, result.release);
        if (inApp && inApp.ok) return;
        if (inApp) throw new Error(inApp.message || 'The update could not be installed.');
        const url = downloadFor(result.release, platformKey());
        if (!url) throw new Error('No installer is published for this platform yet.');
        setProgress({
          percent: null,
          label: 'Opening the installer download…',
          note: 'Your logbook, routes, aircraft profiles and SimBrief settings are not touched.',
        });
        if (desktop?.openUpdateDownload) {
          const opened = await desktop.openUpdateDownload(url).catch(error => ({ ok: false, message: error.message }));
          if (!opened || opened.ok === false) throw new Error((opened && opened.message) || 'The download could not be opened.');
        } else {
          window.open(url, '_blank', 'noopener');
        }
        setProgress({
          percent: 100,
          label: `Stratos ${result.release.version} is downloading`,
          note: 'Run the installer when it finishes: Stratos closes and reopens with your data intact. On macOS, open the DMG and drag Stratos to Applications.',
        });
        // The installer is the whole update path: the dialog stays open with the
        // instructions and closing it applies nothing. A waiting service worker
        // is a shell refresh with its own notice, so this never falls through
        // into it and reloads the page instead.
        return;
      },
      onDetails: () => showChangelogDialog(result.release, { installedVersion }),
      onClose: () => { state.dialogOpen = false; },
    });
  };

  const run = async () => {
    const result = await checkForUpdate({ installedVersion });
    state.result = result;
    // A manifest newer than the page means a build update; a waiting service
    // worker means the assets are already downloaded.
    if (result.state === 'available' && result.release) announce(result);
    else if (state.waiting) notifyBuild();
  };

  const start = () => {
    setTimeout(run, delay).unref?.();
    // Keep checking while the app stays open, but never wake a hidden tab: a
    // phone in the background has better uses for its battery.
    state.timer = setInterval(() => {
      if (document.hidden) return;
      checkForUpdate({ installedVersion }).then(result => {
        state.result = result;
        if (result.state === 'available') announce(result);
      });
    }, CHECK_INTERVAL_MS);
    // A browser interval is a number; Node's timer is unref'd so a test process
    // that mounts the shell can still exit.
    state.timer?.unref?.();
    // Re-check when the app returns to the foreground, at most every six hours.
    const last = Number(sessionStorage?.getItem('stratos.update.lastCheck') || 0);
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) return;
      const now = Date.now();
      if (now - last < 60 * 60 * 1000) return;
      try { sessionStorage.setItem('stratos.update.lastCheck', String(now)); } catch (_) { /* private mode */ }
      checkForUpdate({ installedVersion }).then(result => {
        if (result.state === 'available') announce(result);
      });
    });
  };

  const applyBuild = async () => {
    if (state.webReady && desktop?.applyWebUpdate) {
      state.webReady = false;
      if (await desktop.applyWebUpdate().catch(() => false)) return;
    }
    if (state.registration?.waiting) {
      await activateServiceWorker(state.registration);
      location.reload();
    } else {
      location.reload();
    }
  };

  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.ready.then(registration => {
      state.registration = registration;
      watchServiceWorker(registration, worker => {
        state.waiting = worker;
        notifyBuild();
      });
      // Compare the deployed build with the cached one without reloading.
      refreshServiceWorker(registration);
    }).catch(() => { /* offline or unsupported; the manifest check still runs */ });
  }

  start();

  const api = {
    check: () => checkForUpdate({ installedVersion }),
    get cached() { return readCache(); },
    lastResult: () => state.result,
    installedVersion,
    applyBuild,
    destroy() {
      if (state.timer) clearInterval(state.timer);
      state.timer = null;
      progressOff?.();
      webOff?.();
    },
  };
  try { window.StratosUpdates = api; } catch (_) { /* frozen window */ }
  return api;
}
