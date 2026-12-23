import test from 'node:test';
import assert from 'node:assert/strict';
import handler from '../api/weather.js';

const ask = async icao => {
  const out = { headers: {} };
  const res = { setHeader(name, value) { out.headers[name] = value; }, status(code) { out.code = code; return res; }, json(body) { out.body = body; } };
  await handler({ method: 'GET', query: { icao }, headers: {} }, res);
  return out;
};

test('a METAR request that fails is not kept as "no report", an empty answer is', async () => {
  const real = globalThis.fetch;
  let metar = () => { throw new Error('dropped'); };
  let calls = 0;
  globalThis.fetch = async url => {
    calls += 1;
    return String(url).includes('/metar') ? metar() : new Response(JSON.stringify([{ rawTAF: 'TAF KJFK' }]));
  };
  try {
    const half = await ask('KJFK');
    assert.equal(half.body.taf, 'TAF KJFK');
    assert.equal(half.body.metar, null);
    assert.equal(half.headers['Cache-Control'], 'no-store');
    metar = () => new Response(JSON.stringify([{ rawOb: 'METAR KJFK' }]));
    assert.equal((await ask('KJFK')).body.metar, 'METAR KJFK', 'the next request asks again');

    metar = () => new Response(null, { status: 204 });
    assert.equal((await ask('ZZZZ')).body.metar, null);
    calls = 0;
    await ask('ZZZZ');
    assert.equal(calls, 0, 'a station that publishes nothing is remembered');
  } finally { globalThis.fetch = real; }
});

test('the briefing reads the weather service reply, whose decoded fields have other names', async () => {
  const { readWeather } = await import('../app/js/pilot/briefing.js');
  const read = readWeather({
    metar: 'METAR KSFO 231756Z 13008G18KT 10SM SCT200 09/M02 A3037 RMK AO2',
    decoded: { temp_c: 9.4, wind_dir: 130, visibility_sm: '10+', flight_category: 'VFR', sky_conditions: [] },
  });
  assert.deepEqual(read.wind, { direction: 130, speedKt: 8, gustKt: 18 });
  assert.deepEqual([read.clouds, read.visibility, read.temperatureC, read.dewpointC, read.altimeter, read.flight_category], [['SCT200'], '10+ sm', 9, -2, 30.37, 'VFR']);
  assert.deepEqual(readWeather({ metar: 'METAR EGLL 231820Z 26018KT 9999 BKN031 12/08 Q1019 NOSIG' }).clouds, ['BKN031'], 'a reply with no decoded part still reads');
  assert.equal(readWeather({ metar: null, taf: 'TAF KSFO' }), null);
});
