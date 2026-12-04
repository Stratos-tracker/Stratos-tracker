// Stratos API: low-level winds aloft. Query: /api/winds?fcst=06 (06, 12 or 24 hour).
// NOAA retired its FB winds/temps text tables in 2026 (with the NAM model), so the
// same table is now built from Open-Meteo's GFS forecast (free, no key) at the
// pressure levels nearest each FB altitude, and written in the FB layout the app
// already reads. The text is still checked with the app's parser before it is
// cached or served, so a bad upstream answers 502 rather than being shown as winds.
import { parseWindsAloft, LOW_LEVEL_COLUMNS } from '../app/js/lib/windsaloft.js';

const CACHE_MS = 30 * 60 * 1000;
const FORECASTS = new Set(['06', '12', '24']);
const cache = new Map(); // fcst -> { at, text }

// FB altitude → GFS pressure level (standard atmosphere).
const LEVELS = { 3000: 900, 6000: 800, 9000: 700, 12000: 650, 18000: 500, 24000: 400, 30000: 300, 34000: 250, 39000: 200 };
// The classic US FB stations (3-letter codes; the app looks them up as K/P + code).
const STATIONS = [
  ['BOS', 42.36, -71.01], ['JFK', 40.64, -73.78], ['PHL', 39.87, -75.24], ['DCA', 38.85, -77.04], ['RDU', 35.88, -78.79],
  ['ATL', 33.64, -84.43], ['JAX', 30.49, -81.69], ['MIA', 25.79, -80.29], ['TPA', 27.98, -82.53], ['CLT', 35.21, -80.94],
  ['BUF', 42.94, -78.73], ['PIT', 40.49, -80.23], ['CLE', 41.41, -81.85], ['DTW', 42.21, -83.35], ['ORD', 41.98, -87.90],
  ['IND', 39.72, -86.29], ['STL', 38.75, -90.37], ['MSP', 44.88, -93.22], ['MKE', 42.95, -87.90], ['BNA', 36.12, -86.68],
  ['MEM', 35.04, -89.98], ['MSY', 29.99, -90.26], ['IAH', 29.98, -95.34], ['DFW', 32.90, -97.04], ['SAT', 29.53, -98.47],
  ['OKC', 35.39, -97.60], ['MCI', 39.30, -94.71], ['OMA', 41.30, -95.89], ['DEN', 39.86, -104.67], ['ABQ', 35.04, -106.61],
  ['ELP', 31.81, -106.38], ['PHX', 33.43, -112.01], ['SLC', 40.79, -111.98], ['LAS', 36.08, -115.15], ['LAX', 33.94, -118.41],
  ['SAN', 32.73, -117.19], ['SFO', 37.62, -122.38], ['SMF', 38.70, -121.59], ['PDX', 45.59, -122.60], ['SEA', 47.45, -122.31],
  ['BOI', 43.56, -116.22], ['BIL', 45.81, -108.54], ['FAR', 46.92, -96.82], ['GRB', 44.49, -88.13], ['ANC', 61.17, -149.99],
];
const pad = (s, n) => String(s).padEnd(n, ' ');
const stamp = d => `${String(d.getUTCDate()).padStart(2, '0')}${String(d.getUTCHours()).padStart(2, '0')}00Z`;
const hhmm = d => `${String(d.getUTCHours()).padStart(2, '0')}00`;

/** One FB cell: DDSS (+TT / -TT / TT). Light winds are 9900; 100+ kt add 50 to the direction. */
export function fbCell(dirDeg, speedKt, tempC, kind) {
  let wind;
  const kt = Math.round(speedKt);
  if (!Number.isFinite(dirDeg) || !Number.isFinite(speedKt) || kt < 5) wind = '9900';
  else {
    let dd = Math.round(dirDeg / 10) % 36 || 36, ss = Math.min(199, kt);
    if (ss >= 100) { dd += 50; ss -= 100; }
    wind = String(dd).padStart(2, '0') + String(ss).padStart(2, '0');
  }
  if (!kind || !Number.isFinite(tempC)) return wind;
  const t = Math.round(tempC);
  if (kind === 'negative') return wind + String(Math.min(99, Math.abs(t))).padStart(2, '0');
  return wind + (t < 0 ? '-' : '+') + String(Math.min(99, Math.abs(t))).padStart(2, '0');
}

/** The FB-layout text for the forecast hour `fcst` hours from `now`, from an Open-Meteo multi-location answer. */
export function buildTable(points, fcst, now = new Date()) {
  const issued = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), now.getUTCHours()));
  const valid = new Date(issued.getTime() + Number(fcst) * 3600e3);
  const from = new Date(valid.getTime() - 3 * 3600e3), to = new Date(valid.getTime() + 3 * 3600e3);
  const lines = [
    `DATA BASED ON ${stamp(issued)}`,
    `VALID ${stamp(valid)}   FOR USE ${hhmm(from)}-${hhmm(to)}Z. TEMPS NEG ABV 24000`,
    '',
    'FT  3000    6000    9000   12000   18000   24000  30000  34000  39000',
  ];
  points.forEach((p, i) => {
    const h = p && p.hourly; if (!h) return;
    const want = valid.toISOString().slice(0, 13);
    const k = Math.max(0, h.time.findIndex(t => t.startsWith(want)));
    let row = STATIONS[i][0] + ' ';
    for (const col of LOW_LEVEL_COLUMNS) {
      const lv = LEVELS[col.ft];
      const cell = fbCell(h[`wind_direction_${lv}hPa`]?.[k], h[`wind_speed_${lv}hPa`]?.[k], col.temp ? h[`temperature_${lv}hPa`]?.[k] : null, col.temp);
      row = pad(row, col.start) + cell;
    }
    lines.push(row);
  });
  return lines.join('\n') + '\n';
}

async function fetchTable(fcst) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 9000);
  const vars = Object.values(LEVELS).flatMap(lv => [`wind_speed_${lv}hPa`, `wind_direction_${lv}hPa`, `temperature_${lv}hPa`]).join(',');
  const url = `https://api.open-meteo.com/v1/gfs?latitude=${STATIONS.map(s => s[1]).join(',')}&longitude=${STATIONS.map(s => s[2]).join(',')}`
    + `&hourly=${vars}&wind_speed_unit=kn&forecast_hours=30&timezone=GMT`;
  try {
    const response = await fetch(url, { headers: { 'User-Agent': 'Stratos/2 (flight simulation companion)' }, signal: controller.signal });
    if (!response.ok) throw new Error(`Open-Meteo returned ${response.status}`);
    const body = await response.json();
    return buildTable(Array.isArray(body) ? body : [body], fcst);
  } finally {
    clearTimeout(timer);
  }
}

export default async function handler(req, res) {
  if (req.method && !['GET', 'HEAD'].includes(req.method)) {
    res.status(405).json({ error: 'Method not allowed' });
    return;
  }
  const fcst = String((req.query && req.query.fcst) || '06');
  if (!FORECASTS.has(fcst)) {
    res.setHeader('Cache-Control', 'no-store');
    res.status(400).json({ error: 'fcst must be 06, 12 or 24.' });
    return;
  }

  const hit = cache.get(fcst);
  if (hit && Date.now() - hit.at < CACHE_MS) {
    serve(res, hit.text, 's-maxage=1800, stale-while-revalidate=600');
    return;
  }

  try {
    const text = await fetchTable(fcst);
    parseWindsAloft(text); // throws when the format is not the expected table
    cache.set(fcst, { at: Date.now(), text });
    serve(res, text, 's-maxage=1800, stale-while-revalidate=600');
  } catch (error) {
    res.setHeader('Cache-Control', 'no-store');
    res.status(502).json({
      error: 'upstream',
      message: 'Winds aloft are unavailable right now. Try again later.',
      detail: error && error.message ? String(error.message).slice(0, 160) : 'unknown',
    });
  }
}

function serve(res, text, cacheControl) {
  res.setHeader('Content-Type', 'text/plain; charset=utf-8');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Data-Source', 'Open-Meteo (GFS)');
  res.setHeader('Cache-Control', `public, ${cacheControl}`);
  res.status(200).send(text);
}
