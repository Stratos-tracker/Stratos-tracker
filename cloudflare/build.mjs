// Builds cloudflare/public: the static site as Vercel served it, plus _headers/_redirects from vercel.json.
// Then node cloudflare/build-lists.mjs adds the prepared chart, runway and airport lists.
// Deploy: cd cloudflare && npx wrangler pages deploy public --project-name stratos-tracker
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { PLATFORMS, resolveDownload } from '../api/download.js';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..');
const OUT = path.join(ROOT, 'cloudflare', 'public');
fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(OUT, { recursive: true });

const copy = rel => { const src = path.join(ROOT, rel); if (fs.existsSync(src)) fs.cpSync(src, path.join(OUT, rel), { recursive: true }); };
['index.html', 'logbook.html', 'weather.html', 'robots.txt', 'sitemap.xml', 'logo.png', 'images', 'guides', 'app', 'data', 'navdata/cifp']
  .forEach(copy);
for (const f of fs.readdirSync(ROOT)) if (/^google.*\.html$/.test(f)) copy(f);

// native-app.js returns at once outside the iPhone app (ios-app/), which loads these hosted pages.
// Google Analytics (consent-gated) goes on every hosted page; the desktop app's copy stays without it.
const TAG = '<script src="/app/analytics.js" defer></script>';
const NATIVE = '<script src="/app/js/native-app.js" defer></script>';
const tagPages = (d, script, marker) => fs.readdirSync(d, { withFileTypes: true }).forEach(e => {
  const p = path.join(d, e.name);
  if (e.isDirectory()) return tagPages(p, script, marker);
  if (!e.name.endsWith('.html') || /^google/.test(e.name)) return;
  const html = fs.readFileSync(p, 'utf8');
  // A page can carry its own tag (app/index.html has analytics), so each script is checked on its own.
  if (html.includes('</head>') && !html.includes(marker)) fs.writeFileSync(p, html.replace('</head>', script + '</head>'));
});
tagPages(OUT, NATIVE, 'native-app.js"');

// The desktop app's web update manifest. It is hashed after native-app.js goes in
// (the desktop app keeps that tag) and before the analytics tag (which it strips),
// or every page fails its check and desktop web updates stop.
{
  const { buildManifest } = createRequire(import.meta.url)('../electron-webupdate.cjs');
  const version = (fs.readFileSync(path.join(ROOT, 'app/js/lib/version.js'), 'utf8').match(/APP_VERSION = '([^']+)'/) || [])[1];
  const shell = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version;
  fs.writeFileSync(path.join(OUT, 'app', 'web-manifest.json'), JSON.stringify(buildManifest(path.join(OUT, 'app'), { version, shell })));
}
tagPages(OUT, TAG, 'analytics.js"');

// vercel.json → Cloudflare _headers and _redirects
const vc = JSON.parse(fs.readFileSync(path.join(ROOT, 'vercel.json'), 'utf8'));
const toCf = src => src.replace(/\(\.\*\)/g, '*').replace(/:path\*/g, '*');
fs.writeFileSync(path.join(OUT, '_headers'), (vc.headers || []).map(h => `${toCf(h.source)}\n${h.headers.map(x => `  ${x.key}: ${x.value}`).join('\n')}`).join('\n\n') + '\n');
// The Download buttons are plain redirects, so they keep working when the API's daily request limit is used up.
const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'app/releases.json'), 'utf8'));
const redirects = [
  ...Object.keys(PLATFORMS).map(p => [p, resolveDownload(manifest, p)]).filter(([, url]) => url).map(([p, url]) => `/download/${p} ${url} 302`),
  ...(vc.redirects || []).filter(r => !r.has).map(r => `${r.source} ${r.destination} ${r.permanent ? 301 : 302}`),
  ...(vc.rewrites || []).filter(r => !r.source.startsWith('/api/')).map(r => `${r.source} ${r.destination} 200`),
];
fs.writeFileSync(path.join(OUT, '_redirects'), redirects.join('\n') + '\n');

let n = 0; const walk = d => fs.readdirSync(d, { withFileTypes: true }).forEach(e => e.isDirectory() ? walk(path.join(d, e.name)) : n++); walk(OUT);
console.log(`built cloudflare/public: ${n} files`);
