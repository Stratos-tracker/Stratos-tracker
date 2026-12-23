/* Cloudflare Pages Functions entry for /api/*. Runs the same Vercel-style handlers in ../../../api
   unchanged, through a small req/res shim, so the site behaves the same on either host. */
import sigmets from '../../../api/_sigmets.js';
import chart from '../../../api/chart.js';
import charts from '../../../api/charts.js';
import download from '../../../api/download.js';
import ourairports from '../../../api/ourairports.js';
import photo from '../../../api/photo.js';
import procedures from '../../../api/procedures.js';
import runways from '../../../api/runways.js';
import sectors from '../../../api/sectors.js';
import traffic from '../../../api/traffic.js';
import weather from '../../../api/weather.js';
import winds from '../../../api/winds.js';

const HANDLERS = { chart, charts, download, ourairports, photo, procedures, runways, sectors, traffic, weather, winds, _sigmets: sigmets };

export async function onRequest(ctx) {
  const url = new URL(ctx.request.url);
  // vercel.json rewrite lost in the move: ChartFox's registered redirect URI lands on the callback page.
  // Google, Apple and Discord return here (the redirect URI they show); 307 keeps Apple's POST body.
  if (/^\/api\/auth\/oauth\/callback\/[a-z]+$/.test(url.pathname)) {
    return Response.redirect('https://stratos-relay.jadhariri108.workers.dev' + url.pathname + url.search, 307);
  }
  if (url.pathname.replace(/\/+$/, '') === '/api/auth/chartfox/callback') {
    return Response.redirect(new URL('/app/chartfox-callback.html' + url.search, url).toString(), 302);
  }
  let name = url.pathname.replace(/^\/api\/?/, '').split('/')[0];
  // vercel.json rewrite: /api/sigmets → /api/weather?type=sigmets
  if (name === 'sigmets') { name = 'weather'; url.searchParams.set('type', 'sigmets'); }
  const handler = HANDLERS[name];
  if (!handler) return new Response(JSON.stringify({ error: 'Not found' }), { status: 404, headers: { 'Content-Type': 'application/json' } });

  // The desktop app (a file: page) opens ChartFox charts here with the pilot's
  // ChartFox token in Authorization. No cookies are involved, so any origin may
  // ask; the token is only ever forwarded to ChartFox.
  const chartCors = name === 'chart' ? {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'Authorization',
    'Access-Control-Allow-Methods': 'GET, OPTIONS',
    'Access-Control-Expose-Headers': 'X-Chart-Attribution',
  } : null;
  if (chartCors && ctx.request.method === 'OPTIONS') return new Response(null, { status: 204, headers: chartCors });

  // CIFP files are static assets here, not files on disk.
  globalThis.STRATOS_READ_CIFP = async code => {
    const r = await ctx.env.ASSETS.fetch(new URL(`/navdata/cifp/${code}.json`, url));
    if (!r.ok) throw Object.assign(new Error('missing'), { code: 'ENOENT' });
    return r.text();
  };
  // A path that doesn't exist answers with the home page here, so HTML means "no such list".
  globalThis.STRATOS_READ_LIST = async path => {
    const r = await ctx.env.ASSETS.fetch(new URL(`/lists/${path}`, url));
    return r.ok && !/html/.test(r.headers.get('content-type') || '') ? r.text() : null;
  };

  const query = {};
  for (const [k, v] of url.searchParams) query[k] = k in query ? [].concat(query[k], v) : v;
  const req = { method: ctx.request.method, query, headers: Object.fromEntries(ctx.request.headers), url: url.pathname + url.search };

  const headers = new Headers();
  let body = null, done;
  const finished = new Promise(r => { done = r; });
  const res = {
    statusCode: 200,
    setHeader(k, v) { headers.set(k, Array.isArray(v) ? v.join(', ') : String(v)); return res; },
    getHeader(k) { return headers.get(k); },
    status(c) { res.statusCode = c; return res; },
    json(b) { if (!headers.has('Content-Type')) headers.set('Content-Type', 'application/json; charset=utf-8'); body = JSON.stringify(b); done(); return res; },
    send(b) { body = b; done(); return res; },
    end(b) { body = b == null ? null : b; done(); return res; },
  };
  await Promise.race([handler(req, res).then(() => done()), finished]);
  await finished;
  if (chartCors) for (const [k, v] of Object.entries(chartCors)) headers.set(k, v);
  // Cloudflare replaces the body of a 502 with its own "error code: 502", hiding the reason the page shows.
  return new Response(body, { status: res.statusCode === 502 ? 503 : res.statusCode, headers });
}
