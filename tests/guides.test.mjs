import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const read = p => fs.readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const slugs = fs.readdirSync(new URL('../guides', import.meta.url)).filter(f => f.endsWith('.html')).map(f => f.slice(0, -5));

test('every guide is published, listed for search engines and linked from the home page', () => {
  assert.match(read('cloudflare/build.mjs'), /'guides'/);
  const sitemap = read('sitemap.xml'), home = read('index.html');
  assert.ok(slugs.length);
  for (const slug of slugs) {
    assert.ok(sitemap.includes(`<loc>https://www.stratos-tracker.com/guides/${slug}</loc>`), `${slug} in the sitemap`);
    assert.ok(home.includes(`href="guides/${slug}"`), `${slug} linked from the home page`);
    assert.ok(read(`guides/${slug}.html`).includes(`rel="canonical" href="https://www.stratos-tracker.com/guides/${slug}"`));
  }
  assert.equal(sitemap.match(/\/guides\//g).length, slugs.length, 'no guide in the sitemap that does not exist');
});

test('guide links open real files and the prices match the checkout page', () => {
  const [, monthly, yearly] = read('app/pro.html').match(/PLANS = \{ monthly: ([\d.]+), yearly: ([\d.]+)/);
  for (const slug of slugs) {
    const html = read(`guides/${slug}.html`);
    assert.ok(html.includes(`$${monthly} a month or $${yearly} a year`), `${slug} price`);
    for (const [, url] of html.matchAll(/(?:href|src)="(\/[^"#]+)/g)) {
      if (url.startsWith('/download/')) continue;
      const file = url.startsWith('/guides/') && !/\.\w+$/.test(url) ? `${url}.html` : url;
      assert.ok(fs.existsSync(new URL(`..${file}`, import.meta.url)), `${slug} links to ${url}`);
    }
  }
});
