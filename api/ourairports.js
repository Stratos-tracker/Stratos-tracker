// Stratos API: airport search from OurAirports (public domain).
// Query: /api/ourairports?q=heathrow&limit=25&country=GB
// The site is built with a compact copy (one line per airport), which is searched as one text;
// without it the publisher's CSV is turned into the same text, and kept for 24 hours.

import { readList } from './_lists.js';

const CACHE_MS = 24 * 60 * 60 * 1000;
const MAX_CSV_BYTES = 40 * 1024 * 1024;
const SOURCES = [
  'https://davidmegginson.github.io/ourairports-data/airports.csv',
  'https://raw.githubusercontent.com/davidmegginson/ourairports-data/main/airports.csv',
];
const FIELDS = [
  'ident', 'type', 'name', 'iata_code', 'iso_country', 'iso_region', 'municipality',
  'latitude_deg', 'longitude_deg', 'elevation_ft', 'scheduled_service', 'keywords',
];

let cache = null; // { at, text, lower }

function parseCsv(text) {
  const rows = [];
  let row = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"') {
        if (text[i + 1] === '"') { field += '"'; i++; }
        else quoted = false;
      } else field += ch;
      continue;
    }
    if (ch === '"') quoted = true;
    else if (ch === ',') { row.push(field); field = ''; }
    else if (ch === '\n') { row.push(field); rows.push(row); row = []; field = ''; }
    else if (ch !== '\r') field += ch;
  }
  if (field.length || row.length) { row.push(field); rows.push(row); }
  return rows;
}

export async function downloadCsv() {
  let lastError = null;
  for (const url of SOURCES) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 20000);
    try {
      const response = await fetch(url, {
        headers: { 'User-Agent': 'Stratos/2 (flight simulation companion)' },
        signal: controller.signal,
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const length = Number(response.headers.get('content-length') || 0);
      if (length > MAX_CSV_BYTES) throw new Error('Airport data is unexpectedly large');
      const text = await response.text();
      if (text.length > MAX_CSV_BYTES) throw new Error('Airport data is unexpectedly large');
      return text.replace(/^\uFEFF/, '');
    } catch (error) {
      lastError = error;
    } finally {
      clearTimeout(timer);
    }
  }
  throw lastError || new Error('No airport data source was reachable');
}

/* Plain ASCII keeps the text half the size and quick to search. A capital is written \U and its small
   letter, so that lower-casing the whole text folds it like any other letter. The Turkish İ is the one
   letter whose small form is two characters, so it is kept as I and its dot. */
const pack = value => value.replace(/İ/g, 'I\u0307').replace(/[^\x20-\x5b\x5d-\x7e]/g, c => {
  const small = c.toLowerCase();
  const capital = small !== c && small.length === 1 && small.toUpperCase() === c;
  return (capital ? '\\U' : '\\u') + (capital ? small : c).charCodeAt(0).toString(16).padStart(4, '0');
});
const unpack = value => value.replace(/\\([uU])([0-9a-f]{4})/g, (_, kind, hex) => {
  const c = String.fromCharCode(parseInt(hex, 16));
  return kind === 'U' ? c.toUpperCase() : c;
}).replace(/I\u0307/g, 'İ');

/** The CSV as one line per airport: ident, type, name, IATA, country, region, city, lat, lon, elevation, scheduled, keywords. */
export function airportLines(csv) {
  const table = parseCsv(csv);
  if (!table.length) throw new Error('Airport data was empty');
  const header = table[0].map(value => value.trim());
  const index = Object.fromEntries(FIELDS.map(field => [field, header.indexOf(field)]));
  if (index.ident < 0 || index.name < 0 || index.latitude_deg < 0 || index.longitude_deg < 0) {
    throw new Error('Airport data did not have the expected columns');
  }
  const lines = [];
  for (let i = 1; i < table.length; i++) {
    const line = table[i];
    if (!line || line.length < header.length / 2) continue;
    const text = field => (index[field] >= 0 ? String(line[index[field]] || '').trim() : '');
    const ident = text('ident').toUpperCase();
    const lat = Number(line[index.latitude_deg]);
    const lon = Number(line[index.longitude_deg]);
    if (!ident || !Number.isFinite(lat) || !Number.isFinite(lon)) continue;
    lines.push([
      ident, text('type'), text('name'), text('iata_code').toUpperCase(), text('iso_country').toUpperCase(),
      text('iso_region'), text('municipality'), lat, lon, text('elevation_ft'),
      text('scheduled_service') === 'yes' ? 1 : '', text('keywords'),
    ].map(value => pack(String(value))).join('\t'));
  }
  if (!lines.length) throw new Error('Airport data had no usable rows');
  return lines.join('\n');
}

function airportRow(line) {
  const [ident, type, name, iata, country, region, city, lat, lon, elev, scheduled, keywords] = (line.includes('\\') ? unpack(line) : line).split('\t');
  return {
    ident, type, name, iata, country, region, city,
    lat: Number(lat),
    lon: Number(lon),
    elev: elev === '' ? null : Number(elev),
    scheduled: scheduled === '1',
    keywords,
  };
}

/** Every airport with the words anywhere on its line; the handler decides which field they matched. */
function* linesWith({ text, lower }, words) {
  for (let at = lower.indexOf(words); at >= 0;) {
    const end = lower.indexOf('\n', at) < 0 ? lower.length : lower.indexOf('\n', at);
    yield airportRow(text.slice(lower.lastIndexOf('\n', at) + 1, end));
    at = lower.indexOf(words, end);
  }
}

async function getData() {
  if (cache && Date.now() - cache.at < CACHE_MS) return cache;
  try {
    const text = await readList('airports.txt') || airportLines(await downloadCsv());
    cache = { at: Date.now(), text, lower: text.toLowerCase() };
    return cache;
  } catch (error) {
    // A stale copy is better than no airport data, but it is explicitly marked.
    if (cache) return { ...cache, stale: true, warning: error.message };
    throw error;
  }
}

function normalize(value) {
  return String(value || '').toLowerCase().replace(/\s+/g, ' ').trim();
}

export default async function handler(req, res) {
  if (req.method && !['GET', 'HEAD'].includes(req.method)) {
    res.status(405).json({ error: 'Method not allowed' });
    return;
  }
  const q = normalize(Array.isArray(req.query.q) ? req.query.q[0] : req.query.q).slice(0, 60);
  if (q.length < 2) {
    res.status(400).json({ error: 'Provide at least two characters in ?q=' });
    return;
  }
  const country = normalize(req.query.country).slice(0, 2).toUpperCase();
  const limitRaw = Number(req.query.limit);
  const limit = Math.max(1, Math.min(100, Number.isFinite(limitRaw) ? Math.floor(limitRaw) : 25));

  let data;
  try {
    data = await getData();
  } catch (error) {
    res.status(503).json({ error: `Airport data is unavailable: ${error.message}` });
    return;
  }

  const matches = [];
  for (const row of linesWith(data, pack(q))) {
    if (country && row.country !== country) continue;
    const ident = row.ident.toLowerCase();
    const iata = row.iata.toLowerCase();
    const name = row.name.toLowerCase();
    const city = row.city.toLowerCase();
    if (!(ident.includes(q) || iata === q || name.includes(q) || city.includes(q) || row.keywords.toLowerCase().includes(q))) continue;
    let score = 0;
    if (ident === q) score += 100;
    else if (ident.startsWith(q)) score += 70;
    if (iata === q) score += 90;
    if (iata) score += 10;
    if (name === q) score += 25;
    else if (name.startsWith(q)) score += 18;
    else if (name.includes(q)) score += 8;
    if (city.startsWith(q)) score += 8;
    if (row.type === 'large_airport') score += 30;
    else if (row.type === 'medium_airport') score += 12;
    if (row.scheduled) score += 12;
    matches.push({ score, row });
  }

  matches.sort((a, b) => b.score - a.score || a.row.ident.localeCompare(b.row.ident));
  const result = matches.slice(0, limit).map(({ row }) => row);

  res.setHeader('Cache-Control', 'public, s-maxage=86400, stale-while-revalidate=3600');
  res.setHeader('X-Data-Source', 'OurAirports (public domain)');
  res.setHeader('X-Data-Age', String(Math.round((Date.now() - data.at) / 1000)));
  if (data.stale) res.setHeader('Warning', '110 - "Response is stale"');
  res.status(200).json({
    query: q,
    count: result.length,
    totalMatches: matches.length,
    source: 'OurAirports',
    sourceUrl: 'https://ourairports.com/data/',
    fetchedAt: data.at,
    stale: Boolean(data.stale),
    results: result,
  });
}
