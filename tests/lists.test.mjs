import { test } from 'node:test';
import assert from 'node:assert/strict';
import charts, { faaAirports } from '../api/charts.js';
import runways from '../api/runways.js';
import ourairports, { airportLines } from '../api/ourairports.js';
import { shardOf, SHARDS } from '../api/_lists.js';
import { faaCycle, parseFaaAirport } from '../app/js/lib/charts.js';

const DAY = 86400000;
const record = pdf => `<record><chart_code>IAP</chart_code><chart_name>ILS ${pdf}</chart_name><pdf_name>${pdf}.PDF</pdf_name></record>`;
const XML = '<digital_tpp cycle="9901" from_edate="0901Z  01/01/20" to_edate="0901Z  01/01/99">'
  + `<airport_name ID="SAN FRANCISCO INTL" military="N" apt_ident="SFO" icao_ident="KSFO" alnum="1">${record('SFO1')}${record('SFO2')}</airport_name>`
  + `<airport_name ID="SMALL FIELD" military="N" apt_ident="1A2" icao_ident="" alnum="2">${record('SMALL')}</airport_name>`
  + `<airport_name ID="ADAK" military="N" apt_ident="ADK" icao_ident="PADK" alnum="3">${record('ADAK')}</airport_name></digital_tpp>`;
const CSV = '"id","ident","type","name","latitude_deg","longitude_deg","elevation_ft","iso_country","iso_region","municipality","scheduled_service","iata_code","keywords"\n'
  + '1,"KSFO","large_airport","San Francisco International Airport",37.61,-122.37,13,"US","US-CA","San Francisco","yes","SFO",\n'
  + '2,"LTFM","large_airport","İstanbul Airport",41.27,28.73,325,"TR","TR-34","Arnavutköy","yes","IST","one, two"\n'
  + '3,"ENOL","medium_airport","Ørland Airport",63.7,9.6,,"NO","NO-50","Brekstad","no","OLA","back\\slash"\n';

const ask = async (handler, query) => {
  const out = {};
  const res = { setHeader() {}, status(code) { out.status = code; return res; }, json(body) { out.body = body; } };
  await handler({ method: 'GET', query }, res);
  return out;
};
const withSite = (t, lists, network) => {
  const fetches = [];
  globalThis.STRATOS_READ_LIST = async path => lists[path] ?? null;
  t.after(() => { delete globalThis.STRATOS_READ_LIST; });
  t.mock.method(globalThis, 'fetch', async url => { fetches.push(String(url)); return network ? new Response(network) : new Response('', { status: 503 }); });
  return fetches;
};
const faaList = (from, to) => JSON.stringify({ header: { cycle: '9901', from, to }, cycle: '9901', at: 5, airports: faaAirports(XML) });

test('the prepared FAA list answers to the same codes, with the same charts, as the full index', () => {
  const airports = faaAirports(XML);
  for (const code of ['KSFO', 'PSFO', 'PADK', 'KADK', 'K1A2', 'P1A2']) {
    const full = parseFaaAirport(XML, code);
    assert.deepEqual(airports[code] ?? null, full && { name: full.name, records: full.records }, code);
  }
  assert.equal(Object.keys(airports).length, 4, 'codes parseFaaAirport refuses are not listed');
});

test('US charts come from the prepared list without opening the FAA index', async t => {
  const path = `faa/${faaCycle()}/${shardOf('KSFO')}.json`;
  const none = `faa/${faaCycle()}/${shardOf('EGLL')}.json`;
  const fetches = withSite(t, { [path]: faaList(Date.now() - DAY, Date.now() + DAY), [none]: faaList(Date.now() - DAY, Date.now() + DAY) });
  const found = await ask(charts, { icao: 'KSFO' });
  assert.equal(found.status, 200);
  assert.deepEqual(found.body.charts.map(chart => chart.pdf), ['SFO1.PDF', 'SFO2.PDF']);
  assert.equal((await ask(charts, { icao: 'EGLL' })).status, 404, 'an airport the FAA does not publish');
  assert.deepEqual(fetches, []);
});

test('an expired or not yet valid list is never used: the FAA is asked', async t => {
  const path = `faa/${faaCycle()}/${shardOf('KSFO')}.json`;
  for (const [from, to] of [[Date.now() - 2 * DAY, Date.now() - DAY], [Date.now() + DAY, Date.now() + 2 * DAY]]) {
    const fetches = withSite(t, { [path]: faaList(from, to) });
    assert.equal((await ask(charts, { icao: 'KSFO' })).status, 502);
    assert.ok(fetches.length && fetches.every(url => url.endsWith('/d-TPP_Metafile.xml')));
    t.mock.restoreAll();
  }
});

test('runways come from their list, and an airport without any is an empty answer', async t => {
  const ends = [{ closed: false, lengthFt: 11870, widthFt: 200, surface: 'ASP', ends: [{ ident: '10L', lat: 37.6, lon: -122.4 }] }];
  const fetches = withSite(t, { [`runways/${shardOf('KSFO')}.json`]: JSON.stringify({ KSFO: ends }), [`runways/${shardOf('ZZZZ')}.json`]: '{}' });
  assert.deepEqual((await ask(runways, { icao: 'KSFO' })).body.runways, ends);
  assert.deepEqual((await ask(runways, { icao: 'ZZZZ' })).body.runways, []);
  assert.deepEqual(fetches, []);
});

test('the airport search reads its prepared text and keeps every letter', async t => {
  const text = airportLines(CSV);
  assert.match(text, /^[\t\n\x20-\x7e]*$/, 'plain ASCII');
  const fetches = withSite(t, { 'airports.txt': text });
  const search = async q => (await ask(ourairports, { q })).body.results;
  const [sfo] = await search('ksfo');
  assert.deepEqual(sfo, {
    ident: 'KSFO', type: 'large_airport', name: 'San Francisco International Airport', iata: 'SFO', country: 'US',
    region: 'US-CA', city: 'San Francisco', lat: 37.61, lon: -122.37, elev: 13, scheduled: true, keywords: '',
  });
  for (const q of ['istanbul airport'.replace('i', 'İ'), 'arnavutköy', 'ARNAVUTKÖY', 'one, two']) assert.equal((await search(q))[0]?.name, 'İstanbul Airport', q);
  for (const q of ['ørland', 'ØRLAND', 'k\\sl']) assert.equal((await search(q))[0]?.name, 'Ørland Airport', q);
  assert.equal((await search('enol'))[0].elev, null, 'no published elevation');
  assert.deepEqual(await search('large_airport'), [], 'the type is not a search word');
  assert.deepEqual(await search('u00d8'), []);
  assert.deepEqual(fetches, []);
});

test('every code has a list to look in', () => {
  for (const code of ['KSFO', 'EGLL', '1A2', 'ZZZZZ']) assert.ok(shardOf(code) >= 0 && shardOf(code) < SHARDS);
});
