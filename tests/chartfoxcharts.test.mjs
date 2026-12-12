import test from 'node:test';
import assert from 'node:assert/strict';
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
