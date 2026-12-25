import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const { createWebUpdater, buildManifest, WEB_TAG } = createRequire(import.meta.url)('../electron-webupdate.cjs');

function setup() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'stratos-web-'));
  const bundled = path.join(tmp, 'bundled'), site = path.join(tmp, 'site');
  for (const d of [bundled, site, path.join(site, 'js')]) fs.mkdirSync(d, { recursive: true });
  fs.mkdirSync(path.join(bundled, 'js'));
  fs.writeFileSync(path.join(bundled, 'index.html'), '<html><head></head>map</html>');
  fs.writeFileSync(path.join(bundled, 'js', 'a.js'), 'old');
  fs.writeFileSync(path.join(site, 'index.html'), '<html><head></head>map</html>');
  fs.writeFileSync(path.join(site, 'js', 'a.js'), 'new');
  const served = new Map(), asked = [];
  const publish = (shell = '2.4.30') => {
    const m = buildManifest(site, { version: '2.4.30', shell });
    served.set('web-manifest.json', JSON.stringify(m));
    // The hosted HTML carries the analytics tag; the manifest hashes the page without it.
    for (const rel of Object.keys(m.files)) {
      const body = fs.readFileSync(path.join(site, rel), 'utf8');
      served.set(rel, rel.endsWith('.html') ? body.replace('</head>', WEB_TAG + '</head>') : body);
    }
    return m;
  };
  const fetchImpl = async (url, { signal } = {}) => {
    signal?.throwIfAborted();
    const rel = decodeURIComponent(url.replace('https://x/app/', ''));
    asked.push(rel);
    const body = served.get(rel);
    return { ok: body != null, status: body == null ? 404 : 200, json: async () => JSON.parse(body), arrayBuffer: async () => Buffer.from(body) };
  };
  const updater = createWebUpdater({ dir: path.join(tmp, 'web'), bundled, shellVersion: '2.4.21', base: 'https://x/app/', fetchImpl });
  return { tmp, site, served, asked, publish, updater, bundled };
}

test('a deploy is staged as a verified copy, downloading only the files that changed', async () => {
  const { publish, updater, asked, bundled } = setup();
  assert.equal(updater.current().root, bundled, 'the installed files until an update is verified');
  const m = publish();
  const ready = await updater.check();
  assert.equal(ready.fetched, 1, 'only js/a.js changed');
  assert.deepEqual(asked.filter(r => r !== 'web-manifest.json'), ['js/a.js']);
  assert.equal(updater.current().root, ready.root);
  assert.equal(updater.current().version, '2.4.30');
  assert.equal(fs.readFileSync(path.join(ready.root, 'js', 'a.js'), 'utf8'), 'new');
  assert.equal(ready.build, m.build);
  assert.equal(await updater.check(ready.root), null, 'the same build is not staged twice');
});

test('the launch window hears how far the download is, and only when there is one', async () => {
  const { publish, updater, site } = setup();
  for (let i = 0; i < 9; i++) fs.writeFileSync(path.join(site, 'js', `n${i}.js`), `n${i}`);
  publish();
  assert.equal(await updater.check(undefined, { begin: async () => false }), null, 'declined: an installer goes first');
  const seen = [], began = [];
  const ready = await updater.check(undefined, { begin: async v => began.push(v), progress: (done, total) => seen.push(`${done}/${total}`) });
  assert.deepEqual(began, ['2.4.30']);
  assert.deepEqual(seen, Array.from({ length: 10 }, (_, i) => `${i + 1}/10`), 'every changed file counts once, in order');
  assert.equal(fs.readdirSync(path.join(ready.root, 'js')).length, 10);
  assert.equal(await updater.check(undefined, { begin: async () => assert.fail('nothing to download') }), null);
});

test('an installed copy that differs only in line ends or email markers is not an update', async () => {
  const { publish, updater, bundled, site } = setup();
  fs.writeFileSync(path.join(site, 'js', 'a.js'), 'one\ntwo\n');
  fs.writeFileSync(path.join(bundled, 'js', 'a.js'), 'one\r\ntwo\r\n');
  fs.writeFileSync(path.join(bundled, 'index.html'), '<html><head></head><!--email_off-->map<!--/email_off--></html>');
  publish();
  assert.equal(await updater.check(undefined, { begin: async () => assert.fail('nothing changed') }), null);
});

test('a download that is stopped leaves the running copy alone', async () => {
  const { publish, updater, bundled, tmp } = setup();
  publish();
  const stop = new AbortController();
  await assert.rejects(updater.check(undefined, { signal: stop.signal, begin: async () => { stop.abort(new Error('closed')); return true; } }));
  assert.equal(updater.current().root, bundled);
  assert.deepEqual(fs.readdirSync(path.join(tmp, 'web')), [], 'no half copy is left behind');
});

test('a file that does not match its hash abandons the update', async () => {
  const { publish, served, updater, bundled } = setup();
  publish();
  served.set('js/a.js', 'tampered');
  await assert.rejects(updater.check(), /does not match/);
  assert.equal(updater.current().root, bundled, 'the app keeps loading what it had');
});

test('a build for another installer line, or an unsafe path, is never applied', async () => {
  const { publish, served, updater, bundled } = setup();
  publish('2.5.0');
  assert.equal(await updater.check(), null, '2.5 needs the installer');
  const m = publish();
  served.set('web-manifest.json', JSON.stringify({ ...m, files: { ...m.files, '../evil.js': 'a'.repeat(64) } }));
  await assert.rejects(updater.check(), /unsafe/);
  assert.equal(updater.current().root, bundled);
});

test('after installing a newer app, an older downloaded copy of the pages is not used', async () => {
  const { publish, updater, tmp, bundled } = setup();
  publish();
  const ready = await updater.check();
  assert.equal(updater.current().root, ready.root, 'the 2.4.30 pages on a 2.4.21 app');
  const newer = createWebUpdater({ dir: path.join(tmp, 'web'), bundled, shellVersion: '2.4.31', base: 'https://x/app/', fetchImpl: async () => ({ ok: false, status: 404 }) });
  assert.equal(newer.current().root, bundled, 'a 2.4.31 install uses its own pages, not the 2.4.30 copy');
});
