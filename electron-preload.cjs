const { contextBridge, ipcRenderer } = require('electron');

// Keep this surface deliberately small. The renderer can observe and control
// only the bridge process; it has no filesystem, shell or arbitrary IPC access.
contextBridge.exposeInMainWorld('stratosDesktop', {
  getStatus: () => ipcRenderer.invoke('bridge:status'),
  restartBridge: () => ipcRenderer.invoke('bridge:restart'),
  stopBridge: () => ipcRenderer.invoke('bridge:stop'),
  getDiagnostics: () => ipcRenderer.invoke('bridge:diagnostics'),
  getVersion: () => ipcRenderer.invoke('app:version'),
  // The computer's own architecture (arm64, x64), set in createWindow().
  arch: (process.argv.find(arg => arg.startsWith('--stratos-arch=')) || '').split('=')[1] || '',
  toggleFullscreen: () => ipcRenderer.invoke('window:fullscreen'),
  // Opens ChartFox's own login at the address the page made; resolves with the query ChartFox answered.
  connectChartfox: url => ipcRenderer.invoke('chartfox:connect', url),
  // This version can show the SimBrief site inside the EFB (app/js/efb/simbrief.js).
  simbriefPage: true,
  // A newer copy of the app's pages, downloaded and verified: reload to use it.
  getWebUpdateStatus: () => ipcRenderer.invoke('webupdate:status'),
  applyWebUpdate: () => ipcRenderer.invoke('webupdate:apply'),
  onWebUpdate: callback => {
    if (typeof callback !== 'function') return () => {};
    const listener = (event, info) => callback(info);
    ipcRenderer.on('webupdate:ready', listener);
    return () => ipcRenderer.removeListener('webupdate:ready', listener);
  },
  // Verified in the main process against the configured licence service.
  getEntitlement: () => ipcRenderer.invoke('premium:status'),
  getUpdateStatus: () => ipcRenderer.invoke('updater:status'),
  checkForUpdates: () => ipcRenderer.invoke('updater:check'),
  installUpdate: () => ipcRenderer.invoke('updater:install'),
  openUpdateDownload: url => ipcRenderer.invoke('updates:open-download', url),
  // Windows: download, verify and run the installer, then restart into the new version.
  installUpdateDownload: (url, sha256) => ipcRenderer.invoke('updates:install-download', url, sha256),
  // Download progress and verification results, pushed from the main process.
  // The payload is the same status object as getUpdateStatus().
  onUpdateProgress: callback => {
    if (typeof callback !== 'function') return () => {};
    const listener = (event, status) => callback(status);
    ipcRenderer.on('updater:event', listener);
    return () => ipcRenderer.removeListener('updater:event', listener);
  },
  onStatus: callback => {
    if (typeof callback !== 'function') return () => {};
    const listener = (event, status) => callback(status);
    ipcRenderer.on('bridge:status', listener);
    return () => ipcRenderer.removeListener('bridge:status', listener);
  },
});
