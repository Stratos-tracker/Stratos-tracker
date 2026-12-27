import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { groupedSections, metaText, viewerUrl, shortChartName, routeChartfoxCharts } from '../app/js/efb/chartfoxcharts.js';

/* Shapes as ChartFox's v2 API returned them for EGLL. */
const chart = (type, type_key, name) => ({ id: `${type}-${name}`, airport_icao: 'EGLL', name, code: '2-1', type, type_key, meta: [], view_url: `https://chartfox.org/EGLL#${type}`, has_georeferences: true });

test('grouped charts read in pilot order: ground, SID, STAR, approach, other', () => {
  const data = {
    0: [chart(0, 'Unknown', 'ATC SURVEILLANCE MINIMUM ALTITUDE CHART')],
    6: [chart(6, 'Approach', 'ILS/DME I-AA RWY 09L')],
    3: [chart(3, 'GroundLayout', 'AERODROME CHART')],
    5: [chart(5, 'STAR', 'BIG 1Z')],
    4: [chart(4, 'SID', 'BPK 6J')],
    9: [],
  };
  assert.deepEqual(groupedSections(data).map(s => s.title), ['Airport & ground layout', 'Departures (SID)', 'Arrivals (STAR)', 'Approaches', 'General & other']);
  assert.deepEqual(groupedSections({ 12: [chart(12, 'MinimumAltitude', 'X')] }).map(s => s.title), ['Minimum Altitude'], 'a type ChartFox adds later still shows');
  assert.deepEqual(groupedSections(null), [], 'an airport with no charts has no sections');
});

test('chart metadata reads as short text', () => {
  assert.deepEqual(metaText([{ type: 1, type_key: 'Runway', value: ['09L', '09R'] }, { type: 2, type_key: 'ProcedureName', value: 'BPK 6J' }, null]), ['Runway: 09L, 09R', 'Procedure Name: BPK 6J']);
  assert.deepEqual(metaText(null), []);
});

test('only ChartFox viewer pages open from a chart', () => {
  assert.equal(viewerUrl('https://chartfox.org/EGLL#07f62b19'), 'https://chartfox.org/EGLL#07f62b19');
  assert.equal(viewerUrl('javascript:alert(1)'), '');
  assert.equal(viewerUrl('https://evil.example/chartfox.org/'), '');
});

test('a ChartFox chart opens through the proxy only with the document ChartFox names', async () => {
  const { chartfoxDocument } = await import('../api/chart.js');
  const { chartRecord } = await import('../app/js/efb/chartfoxcharts.js');
  const id = '3d32d2f9-d3d4-462f-8c42-bcd9eb693a7e';
  const asked = [];
  const fake = async (url, init) => { asked.push([url, init.headers.Authorization]); return { ok: true, json: async () => ({ url: 'https://www.aurora.nats.co.uk/x.pdf', requires_preauth: false, source: { copyright_statement_short: '&#169; NATS' } }) }; };
  const doc = await chartfoxDocument(id, 'Bearer abc', fake);
  assert.equal(doc.url, 'https://www.aurora.nats.co.uk/x.pdf');
  assert.equal(doc.credit, '© NATS via ChartFox');
  assert.equal(doc.private, true);
  assert.deepEqual(doc.headers(doc.url), {}, 'the sign-in never goes to a publisher');
  const hosted = async () => ({ ok: true, json: async () => ({ url: 'https://files.chartfox.org/a.pdf', source_url: 'https://www.aurora.nats.co.uk/x.pdf' }) });
  const both = await chartfoxDocument(id, 'Bearer abc', hosted);
  assert.deepEqual(both.urls, ['https://files.chartfox.org/a.pdf', 'https://www.aurora.nats.co.uk/x.pdf'], 'ChartFox first, then the publisher');
  assert.deepEqual(both.headers(both.urls[0]), { Authorization: 'Bearer abc' }, 'a ChartFox file is read with the same sign-in');
  assert.deepEqual(both.headers('https://chartfox.org.evil.example/a.pdf'), {});
  asked.length = 0;
  await chartfoxDocument(id, 'Bearer abc', fake);
  assert.deepEqual(asked, [[`https://api.chartfox.org/v2/charts/${id}`, 'Bearer abc']]);
  assert.equal(await chartfoxDocument('../../evil', 'Bearer abc', fake), null);
  assert.equal(await chartfoxDocument(id, '', fake), null, 'no sign-in, no document');
  const preauth = async () => ({ ok: true, json: async () => ({ url: 'https://x/y.pdf', requires_preauth: true }) });
  assert.equal(await chartfoxDocument(id, 'Bearer abc', preauth), null);
  const record = chartRecord({ id, airport_icao: 'EGLL', name: 'AERODROME CHART', code: '2-1', updated_at: '2026-10-29T07:29:22+00:00', view_url: `https://chartfox.org/EGLL#${id}` });
  assert.equal(record.source, 'chartfox');
  assert.equal(record.pdf, id);
  assert.equal(record.cycle, '2026-10-29');
});

test('SIDs and STARs read short, and a route picks only its georeferenced charts', () => {
  assert.equal(shortChartName({ type_key: 'SID', name: 'OSHNN FIVE (RNAV)' }), 'SID - OSHNN5');
  assert.equal(shortChartName({ type_key: 'SID', name: 'OSHNN5' }), 'SID - OSHNN5');
  assert.equal(shortChartName({ type_key: 'STAR', name: 'ANJLL FOUR (RNAV)' }), 'STAR - ANJLL4');
  assert.equal(shortChartName({ type_key: 'SID', name: 'RWY 07C/R OBOKA1E MARUN5E' }), 'SID - OBOKA1E/MARUN5E');
  assert.equal(shortChartName({ type_key: 'SID', name: 'RNAV' }), 'SID - RNAV', 'no idents in the name: the name stays');
  assert.equal(shortChartName({ type_key: 'Approach', name: 'ILS OR LOC RWY 24R' }), 'ILS OR LOC RWY 24R');
  const c = (type_key, name, geo = true) => ({ id: name, type_key, name, has_georeferences: geo });
  const grouped = { data: { 4: [c('SID', 'GARDY FIVE'), c('SID', 'OSHNN FIVE (RNAV)'), c('SID', 'OSHNN FIVE (RNAV), CONT.1')], 6: [c('Approach', 'ILS OR LOC RWY 25L', false)] } };
  assert.deepEqual(routeChartfoxCharts(grouped, { sid: 'OSHNN5' }).map(x => x.name), ['OSHNN FIVE (RNAV)']);
  assert.deepEqual(routeChartfoxCharts(grouped, { approach: 'I25L' }), [], 'not georeferenced, not on the map');
  assert.deepEqual(routeChartfoxCharts(null, { sid: 'OSHNN5' }), []);
});

test('a chart is looked for at every address, and a failure says why', async t => {
  const { default: handler } = await import('../api/chart.js');
  const id = '3d32d2f9-d3d4-462f-8c42-bcd9eb693a7e';
  const run = async answers => {
    t.mock.method(globalThis, 'fetch', async url => (url.startsWith('https://api.chartfox.org/')
      ? Response.json({ url: 'https://files.chartfox.org/a.pdf', source_url: 'https://publisher.example/x.pdf' }) : answers[new URL(url).hostname]()));
    const out = { headers: {} };
    const res = { setHeader(k, v) { out.headers[k] = v; }, status(c) { out.status = c; return res; }, json(b) { out.body = b; }, send(b) { out.body = b; } };
    await handler({ query: { source: 'chartfox', id }, headers: { authorization: 'Bearer abc' } }, res);
    return out;
  };
  const page = () => new Response('<!doctype html>', { headers: { 'Content-Type': 'text/html; charset=utf-8' } });
  const second = await run({ 'files.chartfox.org': page, 'publisher.example': () => new Response('%PDF-1.7') });
  assert.equal(second.status, 200, 'a web page at the first address does not end the search');
  assert.equal(second.body.toString(), '%PDF-1.7');
  const none = await run({ 'files.chartfox.org': page, 'publisher.example': () => new Response('', { status: 403 }) });
  assert.equal(none.status, 502);
  assert.match(none.body.message, /files\.chartfox\.org did not return a chart \(it sent text\/html\); publisher\.example answered 403/);
});

test('the website never answers 502, whose reason Cloudflare would replace', async t => {
  const { onRequest } = await import('../cloudflare/functions/api/[[route]].js');
  t.mock.method(globalThis, 'fetch', async () => new Response('', { status: 404 }));
  const response = await onRequest({ request: new Request('https://www.stratos-tracker.com/api/chart?cycle=2612&file=00610IL22R.PDF'), env: {} });
  assert.equal(response.status, 503);
  assert.match((await response.json()).message, /aeronav\.faa\.gov answered 404/);
});

test('a chart published as a picture is served, and becomes a one-page PDF', async () => {
  const { default: handler, documentType } = await import('../api/chart.js');
  const { jpegPdf, isPdfBytes } = await import('../app/js/lib/charts.js');
  const png = Buffer.from('\x89PNG\r\n\x1a\nrest', 'latin1');
  assert.equal(documentType(png), 'image/png');
  assert.equal(documentType(Buffer.from('%PDF-1.7')), 'application/pdf');
  assert.equal(documentType(Buffer.from('<!DOCTYPE html>')), '', 'a web page is not a chart');
  assert.equal(documentType(Buffer.from('<svg onload="x">')), '');

  const real = globalThis.fetch;
  const ask = async file => {
    globalThis.fetch = async url => (String(url).startsWith('https://api.chartfox.org/')
      ? Response.json({ url: 'https://imageserver.fltplan.com/CYEG.png' })
      : new Response(file.body, { headers: { 'content-type': file.type } }));
    const out = { headers: {} };
    const res = { setHeader(k, v) { out.headers[k] = v; }, status(code) { out.status = code; return res; }, json(b) { out.body = b; }, send(b) { out.body = b; } };
    await handler({ query: { source: 'chartfox', id: '07f62b19-0000-4000-8000-000000000000' }, headers: { authorization: 'Bearer abc' } }, res);
    return out;
  };
  try {
    const picture = await ask({ body: png, type: 'image/png' });
    assert.deepEqual([picture.status, picture.headers['Content-Type']], [200, 'image/png']);
    assert.deepEqual(picture.body, png);
    const web = await ask({ body: '<html>', type: 'text/html' });
    assert.equal(web.status, 502);
    assert.match(web.body.message, /imageserver\.fltplan\.com did not return a chart \(it sent text\/html\)/);
  } finally { globalThis.fetch = real; }

  const pdf = jpegPdf(new Uint8Array([0xff, 0xd8, 0xff, 0xd9]), 1000, 1500);
  const text = Buffer.from(pdf).toString('latin1');
  assert.ok(isPdfBytes(pdf));
  assert.match(text, /MediaBox\[0 0 528\.00 792\.00\]/);
  const xref = Number(text.match(/startxref\n(\d+)/)[1]);
  assert.equal(text.slice(xref, xref + 4), 'xref');
  [...text.matchAll(/^(\d{10}) 00000 n /gm)].forEach((m, i) => assert.ok(text.slice(Number(m[1])).startsWith(`${i + 1} 0 obj`), `object ${i + 1}`));
});

test('a ChartFox chart is read straight from its publisher, and through the server only when that is refused', async () => {
  const kept = new Map([['stratos.chartfox.token', JSON.stringify({ access: 'abc', refresh: 'r', expiresAt: Date.now() + 3600e3 })]]);
  const before = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: k => kept.get(k) ?? null, setItem: (k, v) => kept.set(k, v), removeItem: k => kept.delete(k) } });
  try {
    const { chartfoxFile } = await import('../app/js/lib/chartfox.js');
    const pdf = new TextEncoder().encode('%PDF-1.7').buffer, web = new TextEncoder().encode('<html>').buffer;
    const file = body => ({ ok: true, status: 200, arrayBuffer: async () => body });
    const record = { url: 'https://aip.enaire.es/a.pdf', source_url: 'https://files.chartfox.org/a.pdf' };
    const run = async (answers, chart = record) => {
      const asked = [];
      const fake = async (url, init) => {
        const host = new URL(url, 'https://site.test').hostname;
        if (host === 'api.chartfox.org') return { ok: true, status: 200, json: async () => chart };
        const at = String(url).includes('/api/chart?') ? 'server' : host;
        asked.push([at, Boolean(init.headers && init.headers.Authorization)]);
        if (!answers[at]) throw new TypeError('Failed to fetch');
        return answers[at];
      };
      return { asked, result: await chartfoxFile('id-1', fake).catch(error => error) };
    };
    const direct = await run({ 'aip.enaire.es': file(pdf) });
    assert.equal(direct.result, pdf);
    assert.deepEqual(direct.asked, [['aip.enaire.es', false]], 'the publisher is asked first and never sees the sign-in');
    const fallback = await run({ 'files.chartfox.org': file(web), server: file(pdf) });
    assert.equal(fallback.result, pdf);
    assert.deepEqual(fallback.asked, [['aip.enaire.es', false], ['files.chartfox.org', true], ['server', true]], 'a web page is not a chart: the next address is tried');
    const none = await run({ server: { ok: false, status: 503, json: async () => ({ message: 'aip.enaire.es answered 403' }) } });
    assert.equal(none.result.message, 'aip.enaire.es answered 403', 'the reason reaches the pilot');
    const closed = await run({}, { ...record, requires_preauth: true });
    assert.match(closed.result.message, /chartfox\.org only/);
    assert.deepEqual(closed.asked, []);
  } finally {
    if (before) Object.defineProperty(globalThis, 'localStorage', before); else delete globalThis.localStorage;
  }
});
