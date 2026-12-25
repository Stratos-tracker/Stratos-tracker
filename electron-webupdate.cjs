/* Web updates for the desktop app: the pages, scripts and styles come from the
   site, so a deploy reaches the app the next time it opens instead of as a reinstall.

   The site publishes app/web-manifest.json (cloudflare/build.mjs): a sha256 for
   every file under /app/, the web version, and the installer line (major.minor)
   it was built for. A copy is staged in <userData>/web/<build>/: files whose hash
   already matches are copied from the running copy, the rest are downloaded and
   checked against the manifest. Any mismatch abandons the copy. Only a complete
   copy is pointed to by web/current.json, so a half-written update is never loaded.

   A manifest for another installer line (2.5 when 2.4 is installed) is ignored:
   that release changed the bridge or the app shell and needs the installer. */
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

// The hosted pages get the analytics tag at build time; the desktop copy never does.
const WEB_TAG = '<script src="/app/analytics.js" defer></script>';
const sha256 = buf => crypto.createHash('sha256').update(buf).digest('hex');
// The installed copy of a page can differ from the published one without having changed: the Windows
// installer is built with CRLF line ends, and Cloudflare removes the email markers.
const asPublished = buf => Buffer.from(buf.toString('utf8').replace(/\r\n/g, '\n').replace(/<!--\/?email_off-->/g, ''), 'utf8');
const lineOf = v => String(v || '').split('.').slice(0, 2).join('.');
/** True when version a is older than b (both MAJOR.MINOR.PATCH). */
const olderThan = (a, b) => {
  const x = String(a || '').split('.').map(Number), y = String(b || '').split('.').map(Number);
  for (let i = 0; i < 3; i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) < (y[i] || 0);
  return false;
};
const safeRel = p => typeof p === 'string' && /^[\w\-.@/]+$/.test(p) && !p.split('/').some(s => s === '' || s === '.' || s === '..');
const readJson = file => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (_) { return null; } };

function createWebUpdater({ dir, bundled, shellVersion, base = 'https://stratos-tracker.com/app/', fetchImpl = fetch, log = () => {} }) {
  const pointer = path.join(dir, 'current.json');

  /** The folder to load pages from: the newest complete copy for this installer line, else the bundled one. */
  function current() {
    const p = readJson(pointer);
    if (p && typeof p.build === 'string' && /^[0-9a-f]{16,64}$/.test(p.build)) {
      const folder = path.join(dir, p.build);
      const m = readJson(path.join(folder, 'web-manifest.json'));
      // A copy older than the installed app's own pages is never used: after an
      // install, the new bundled pages win until a newer site build arrives.
      if (m && m.build === p.build && m.shell === lineOf(shellVersion) && !olderThan(m.version, shellVersion) && fs.existsSync(path.join(folder, 'index.html'))) {
        return { root: folder, version: m.version || shellVersion, build: m.build };
      }
    }
    return { root: bundled, version: shellVersion, build: '' };
  }

  /** Remove copies other than `keep` (the folders in use). */
  function cleanup(...keep) {
    let names = [];
    try { names = fs.readdirSync(dir); } catch (_) { return; }
    for (const name of names) {
      const full = path.join(dir, name);
      if (name === 'current.json' || keep.includes(full)) continue;
      try { fs.rmSync(full, { recursive: true, force: true }); } catch (_) { /* in use; next launch */ }
    }
  }

  /** Stage the published build. Resolves to { build, root, version, fetched } when a new copy is ready, else null.
      begin(version) runs once there is something to download and can decline; progress(done, total) counts files. */
  async function check(from = current().root, { signal, timeout = 15000, begin = async () => true, progress = () => {} } = {}) {
    const within = ms => (signal ? AbortSignal.any([signal, AbortSignal.timeout(ms)]) : AbortSignal.timeout(ms));
    const r = await fetchImpl(base + 'web-manifest.json', { cache: 'no-store', signal: within(timeout) });
    if (!r.ok) return null;
    const m = await r.json();
    if (!m || typeof m.build !== 'string' || !/^[0-9a-f]{16,64}$/.test(m.build) || !m.files || typeof m.files !== 'object') return null;
    if (m.shell !== lineOf(shellVersion)) return null;
    if (current().build === m.build) return null;
    const have = [], need = [];
    for (const [rel, hash] of Object.entries(m.files)) {
      if (!safeRel(rel) || !/^[0-9a-f]{64}$/.test(hash)) throw new Error(`unsafe manifest entry ${rel}`);
      let buf = null;
      try {
        buf = fs.readFileSync(path.join(from, ...rel.split('/')));
        if (sha256(buf) !== hash) { buf = asPublished(buf); if (sha256(buf) !== hash) buf = null; }
      } catch (_) { buf = null; }
      if (buf) have.push([rel, buf]); else need.push([rel, hash]);
    }
    // Nothing changed against the running copy: no new folder.
    if (!need.length) return null;
    if (!await begin(m.version || shellVersion)) return null;
    const folder = path.join(dir, m.build);
    const staging = folder + '.part';
    fs.rmSync(staging, { recursive: true, force: true });
    const save = (rel, buf) => {
      const out = path.join(staging, ...rel.split('/'));
      fs.mkdirSync(path.dirname(out), { recursive: true });
      fs.writeFileSync(out, buf);
    };
    const fetched = need.length;
    try {
      for (const [rel, buf] of have) save(rel, buf);
      let done = 0;
      const worker = async () => {
        for (let next = need.shift(); next; next = need.shift()) {
          const [rel, hash] = next;
          const x = await fetchImpl(base + rel.split('/').map(encodeURIComponent).join('/'), { cache: 'no-store', signal: within(30000) });
          if (!x.ok) throw new Error(`${rel} answered ${x.status}`);
          let buf = Buffer.from(await x.arrayBuffer());
          if (rel.endsWith('.html')) buf = Buffer.from(buf.toString('utf8').replace(WEB_TAG, ''), 'utf8');
          if (sha256(buf) !== hash) throw new Error(`${rel} does not match the manifest`);
          save(rel, buf);
          progress(done += 1, fetched);
        }
      };
      // Every worker has stopped before the copy is kept or thrown away.
      const failed = (await Promise.allSettled(Array.from({ length: 6 }, () => worker().catch(error => { need.length = 0; throw error; })))).find(w => w.status === 'rejected');
      if (failed) throw failed.reason;
      if (!fs.existsSync(path.join(staging, 'index.html'))) throw new Error('the manifest has no index.html');
      fs.writeFileSync(path.join(staging, 'web-manifest.json'), JSON.stringify(m));
      fs.rmSync(folder, { recursive: true, force: true });
      fs.renameSync(staging, folder);
      fs.writeFileSync(pointer, JSON.stringify({ build: m.build }));
    } catch (error) {
      fs.rmSync(staging, { recursive: true, force: true });
      throw error;
    }
    log(`Web update ${m.version || ''} (${m.build.slice(0, 10)}) ready: ${fetched} file(s) downloaded.`);
    return { build: m.build, root: folder, version: m.version || shellVersion, fetched };
  }

  return { current, check, cleanup };
}

/** The manifest cloudflare/build.mjs publishes for a folder of app files. */
function buildManifest(appDir, { version, shell }) {
  const files = {};
  const walk = (d, prefix) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const rel = prefix ? `${prefix}/${e.name}` : e.name;
      if (e.isDirectory()) walk(path.join(d, e.name), rel);
      else if (safeRel(rel) && rel !== 'web-manifest.json' && !rel.endsWith('.map')) {
        const buf = fs.readFileSync(path.join(d, e.name));
        // Cloudflare serves pages with its <!--email_off--> markers removed.
        files[rel] = sha256(rel.endsWith('.html') ? Buffer.from(buf.toString('utf8').replace(/<!--\/?email_off-->/g, ''), 'utf8') : buf);
      }
    }
  };
  walk(appDir, '');
  const build = sha256(JSON.stringify(files)).slice(0, 32);
  return { schemaVersion: 1, version, shell: lineOf(shell), build, files };
}

module.exports = { createWebUpdater, buildManifest, WEB_TAG, lineOf };
