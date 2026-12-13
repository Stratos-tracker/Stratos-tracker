// Builds cloudflare/public: the static site as Vercel served it, plus _headers/_redirects from vercel.json.
// Deploy: cd cloudflare && npx wrangler pages deploy public --project-name stratos-tracker
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..');
const OUT = path.join(ROOT, 'cloudflare', 'public');
fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(OUT, { recursive: true });

const copy = rel => { const src = path.join(ROOT, rel); if (fs.existsSync(src)) fs.cpSync(src, path.join(OUT, rel), { recursive: true }); };
['index.html', 'logbook.html', 'weather.html', 'robots.txt', 'sitemap.xml', 'logo.png', 'images', 'app', 'data', 'navdata/cifp']
  .forEach(copy);
for (const f of fs.readdirSync(ROOT)) if (/^google.*\.html$/.test(f)) copy(f);

// The desktop app's web update manifest, hashed before the analytics tag goes in
// (the app strips the tag from what it downloads, so the hashes match its copy).
{
  const { buildManifest } = createRequire(import.meta.url)('../electron-webupdate.cjs');
  const version = (fs.readFileSync(path.join(ROOT, 'app/js/lib/version.js'), 'utf8').match(/APP_VERSION = '([^']+)'/) || [])[1];
  const shell = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version;
  fs.writeFileSync(path.join(OUT, 'app', 'web-manifest.json'), JSON.stringify(buildManifest(path.join(OUT, 'app'), { version, shell })));
}

// Google Analytics (consent-gated) on every hosted page; the desktop app's copy stays without it.
// native-app.js returns at once outside the iPhone app (ios-app/), which loads these hosted pages.
const TAG = '<script src="/app/analytics.js" defer></script>';
const NATIVE = '<script src="/app/js/native-app.js" defer></script>';
const tagPages = d => fs.readdirSync(d, { withFileTypes: true }).forEach(e => {
  const p = path.join(d, e.name);
  if (e.isDirectory()) return tagPages(p);
  if (!e.name.endsWith('.html') || /^google/.test(e.name)) return;
  const html = fs.readFileSync(p, 'utf8');
  if (!html.includes('</head>')) return;
  // A page can carry its own analytics tag (app/index.html), so each script is checked on its own.
  const add = (html.includes('analytics.js"') ? '' : TAG) + (html.includes('native-app.js"') ? '' : NATIVE);
  if (add) fs.writeFileSync(p, html.replace('</head>', add + '</head>'));
});
tagPages(OUT);

// vercel.json → Cloudflare _headers and _redirects
const vc = JSON.parse(fs.readFileSync(path.join(ROOT, 'vercel.json'), 'utf8'));
const toCf = src => src.replace(/\(\.\*\)/g, '*').replace(/:path\*/g, '*');
fs.writeFileSync(path.join(OUT, '_headers'), (vc.headers || []).map(h => `${toCf(h.source)}\n${h.headers.map(x => `  ${x.key}: ${x.value}`).join('\n')}`).join('\n\n') + '\n');
const redirects = [
  ...(vc.redirects || []).filter(r => !r.has).map(r => `${r.source} ${r.destination} ${r.permanent ? 301 : 302}`),
  ...(vc.rewrites || []).filter(r => !r.source.startsWith('/api/')).map(r => `${r.source} ${r.destination} 200`),
];
fs.writeFileSync(path.join(OUT, '_redirects'), redirects.join('\n') + '\n');

let n = 0; const walk = d => fs.readdirSync(d, { withFileTypes: true }).forEach(e => e.isDirectory() ? walk(path.join(d, e.name)) : n++); walk(OUT);
console.log(`built cloudflare/public: ${n} files`);
