import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');

const home = read('index.html');
const appPage = read('app/index.html');
const robots = read('robots.txt');
const sitemap = read('sitemap.xml');

function meta(html, attribute, name) {
  const match = html.match(new RegExp(`<meta ${attribute}="${name}" content="([^"]*)"`, 'i'));
  return match ? match[1] : '';
}

test('the homepage advertises every supported simulator in its title and description', () => {
  const title = home.match(/<title>([^<]*)<\/title>/i)[1];
  assert.match(title, /X-Plane 11\/12/);
  assert.match(title, /MSFS/);
  assert.match(title, /P3D/);
  assert.match(title, /FSX/);
  assert.equal(title, 'Stratos – Free Flight Tracker for MSFS, X-Plane 11/12, P3D &amp; FSX');

  const description = meta(home, 'name', 'description');
  assert.match(description, /X-Plane 11\/12/);
  assert.match(description, /Microsoft Flight Simulator 2020\/2024/, 'the description spells the simulator out');
  assert.equal(
    description,
    'Track your flights in Microsoft Flight Simulator 2020/2024, X-Plane 11/12, Prepar3D and FSX with Stratos. Explore live flight tracking, interactive maps, flight planning, charts and more.',
  );
});

test('the homepage carries a complete, consistent social and canonical set', () => {
  assert.match(home, /<link rel="canonical" href="https:\/\/www\.stratos-tracker\.com\/">/);
  assert.match(meta(home, 'property', 'og:title'), /X-Plane/);
  assert.match(meta(home, 'property', 'og:description'), /Microsoft Flight Simulator 2020\/2024/);
  assert.equal(meta(home, 'property', 'og:url'), 'https://www.stratos-tracker.com/');
  assert.equal(meta(home, 'property', 'og:image'), 'https://www.stratos-tracker.com/app/icon-512.png');
  assert.equal(meta(home, 'property', 'og:type'), 'website');
  assert.equal(meta(home, 'name', 'twitter:card'), 'summary_large_image');
  assert.match(meta(home, 'name', 'twitter:title'), /X-Plane/);
  assert.equal(meta(home, 'name', 'twitter:image'), 'https://www.stratos-tracker.com/app/icon-512.png');
  assert.match(meta(home, 'name', 'robots'), /index/);
  assert.doesNotMatch(home, /noindex/, 'the landing page must stay indexable');
  assert.doesNotMatch(home, /vercel\.app/, 'no preview host may leak into the public metadata');
});

test('the homepage structured data is valid and names every supported simulator', () => {
  const blocks = [...home.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)];
  assert.equal(blocks.length, 1, 'exactly one JSON-LD block, so there is no conflicting entity');
  const data = JSON.parse(blocks[0][1]);
  assert.equal(data['@type'], 'SoftwareApplication');
  assert.equal(data.name, 'Stratos');
  assert.match(data.description, /X-Plane/);
  assert.match(data.description, /Microsoft Flight Simulator 2020\/2024/);
  assert.match(data.operatingSystem, /Windows/);
  assert.equal(data.offers.price, '0');
  assert.ok(Array.isArray(data.featureList) && data.featureList.length >= 5);
});

test('the homepage offers desktop and Phone Mode as equal choices', () => {
  assert.match(home, /id="access"/);
  assert.match(home, /<h3 id="access-desktop">Windows<\/h3>/);
  assert.match(home, /<h3 id="access-phone">iPhone and Android<\/h3>/);
  const phoneLinks = [...home.matchAll(/href="\/phone"/g)];
  assert.ok(phoneLinks.length >= 2, 'Phone Mode is offered from the header, the card and the hero');
  assert.match(home, /href="\/download\/windows"/, 'the desktop download is preserved');
  assert.match(home, /The full flight deck, EFB and logbook, with the simulator bridge built in\./);
  assert.match(home, /A touchscreen version made for the phone beside your yoke\./);
});

test('the mobile prompt offers a switch and remembers the answer', () => {
  assert.match(home, /You're using Stratos on a mobile device\./);
  assert.match(home, /Would you like to switch to Phone Mode\?/);
  assert.match(home, /id="mp-switch"/);
  assert.match(home, /id="mp-dismiss"/);
  assert.match(home, /stratos\.mode/, 'the choice is stored in one preference');
  assert.match(home, /max-width: 767px/, 'the prompt is only offered to narrow screens');
});

test('the application page no longer claims X-Plane only, or a preview domain', () => {
  const title = appPage.match(/<title>([^<]*)<\/title>/i)[1];
  assert.match(title, /X-Plane 11\/12/);
  assert.match(title, /Microsoft Flight Simulator|MSFS/);
  assert.doesNotMatch(appPage, /vercel\.app/);
  assert.match(appPage, /<link rel="canonical" href="https:\/\/www\.stratos-tracker\.com\/app\/">/);
  assert.equal(meta(appPage, 'property', 'og:url'), 'https://www.stratos-tracker.com/app/');
  assert.match(meta(appPage, 'name', 'description'), /Microsoft Flight Simulator 2020\/2024/);
  assert.equal(meta(appPage, 'property', 'og:image'), 'https://www.stratos-tracker.com/app/icon-512.png');
  assert.equal(meta(appPage, 'name', 'twitter:card'), 'summary_large_image');
});

test('robots.txt points at the sitemap and keeps private account screens out', () => {
  assert.match(robots, /User-agent: \*/);
  assert.match(robots, /Allow: \//);
  assert.match(robots, /Sitemap: https:\/\/www\.stratos-tracker\.com\/sitemap\.xml/);
  for (const page of ['login', 'signup', 'reset', 'verify', 'account']) {
    assert.match(robots, new RegExp(`Disallow: /app/${page}\\.html`), `${page} stays out of the index`);
  }
  assert.doesNotMatch(robots, /Disallow: \/\s*$/m, 'the whole site is not blocked');
});

test('the sitemap lists only the landing page and the guides, never an app page', () => {
  assert.match(sitemap, /<loc>https:\/\/www\.stratos-tracker\.com\/<\/loc>/);
  const others = [...sitemap.matchAll(/<loc>([^<]*)<\/loc>/g)].map(m => m[1]).filter(url => !/^https:\/\/www\.stratos-tracker\.com\/(guides\/[a-z-]+)?$/.test(url));
  assert.deepEqual(others, [], 'no app page competes with the homepage');
  assert.doesNotMatch(sitemap, /vercel\.app/);
  assert.doesNotMatch(sitemap, /login\.html|signup\.html|account\.html/, 'private screens are not advertised');
});

test('search lands on the homepage: no app page or vercel.app copy is indexed', () => {
  const vercel = JSON.parse(fs.readFileSync(new URL('../vercel.json', import.meta.url), 'utf8'));
  const toHome = (vercel.redirects || []).find(rule => rule.has?.some(h => h.type === 'host' && /vercel\\.app/.test(h.value)));
  assert.ok(toHome, 'the vercel.app address redirects');
  assert.equal(toHome.destination, 'https://www.stratos-tracker.com/:path*');
  assert.equal(toHome.permanent, true, 'permanently, so search engines move the result to the real domain');
  const appRule = (vercel.headers || []).find(rule => rule.source === '/app/(.*)');
  assert.ok(appRule?.headers.some(h => h.key === 'X-Robots-Tag' && /noindex/.test(h.value)), 'app pages are not indexed');
  assert.equal(meta(appPage, 'name', 'robots'), 'noindex,follow', 'nor is /app/ or /phone, which serve the same page');
});

test('ChromeOS is offered beside the Windows download, which stays the main button', () => {
  assert.match(home, /<div id="chromeos">\s*<h3>Chromebook<\/h3>/, 'Chromebooks have their own install steps');
  assert.match(home, /Install page as app/, 'with the real Chrome install steps');
  assert.doesNotMatch(home, /CrOS/, 'the main button is never swapped by device');
  assert.match(home, /id="pc-download" href="\/download\/windows">Download for Windows</, 'the hero keeps the Windows download');
  assert.match(home, /macOS, Linux, ChromeOS/, 'ChromeOS is listed with the desktop platforms');
  const data = JSON.parse(home.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)[1]);
  assert.match(data.operatingSystem, /ChromeOS/);
});

test('the Phone Mode steps name screens that exist', () => {
  assert.doesNotMatch(home, /More → Simulator connection|five-section/, 'no More tab or Simulator connection screen exists');
  assert.match(home, /href="app\/live\.html">Live<\/a> and tap <b>Connect to Simulator<\/b>/, 'the phone pairs from Live');
  assert.match(home, /Pilot → Settings → Phone access/, 'the PC fallback code is under Phone access');
  const live = fs.readFileSync(new URL('../app/js/live.js', import.meta.url), 'utf8');
  const settings = fs.readFileSync(new URL('../app/js/pilot/settings.js', import.meta.url), 'utf8');
  assert.match(live, />Connect to Simulator</, 'and those labels are the real ones');
  assert.match(settings, /label: 'Phone access'/);
});

test('every Download button is a static redirect with an installer behind it', async () => {
  const { PLATFORMS, resolveDownload } = await import('../api/download.js');
  const page = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  const manifest = JSON.parse(fs.readFileSync(new URL('../app/releases.json', import.meta.url), 'utf8'));
  const linked = [...page.matchAll(/href="\/download\/([^"]+)"/g)].map(match => match[1]);
  assert.ok(linked.includes('windows'));
  for (const platform of linked) {
    assert.ok(PLATFORMS[platform], `${platform} is a known platform`);
    assert.match(resolveDownload(manifest, platform) || '', /^https:\/\//);
  }
  assert.doesNotMatch(page, /href="\/api\/download/, 'a button on the API dies with its daily request limit');
});
