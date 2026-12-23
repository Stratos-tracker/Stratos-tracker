/* Chart catalogue.
 *
 * One supported source today: the FAA Digital Terminal Procedures Publication
 * (d-TPP). The publication is a U.S. Government work (public domain) and is
 * published every 28 days. Nothing here invents a chart: an airport without
 * published charts gets an empty list, and a document whose cycle has expired
 * is reported as expired rather than "current".
 *
 * The module is pure so both the browser and the hosted API can use the same
 * classification rules, and the tests can drive it with a captured metafile.
 */

export const FAA_SOURCE = {
  id: 'faa-dtpp',
  name: 'FAA Digital Terminal Procedures',
  publisher: 'Federal Aviation Administration',
  license: 'U.S. Government work — public domain',
  terms: 'https://www.faa.gov/air_traffic/flight_info/aeronav/digital_products/dtpp/',
  redistributable: true,
};

export const FAA_BASE = 'https://aeronav.faa.gov/d-tpp';

/* Cycle 2601 took effect on 2026-01-22 (09:01Z). Each cycle is 28 days, and the
   cycle code is the year followed by the sequence number inside that year. The
   code below is only a *guess*: every import verifies it against the official
   metafile, which carries its own cycle attribute and effective dates. */
export const CYCLE_EPOCH = Date.UTC(2026, 0, 22, 9, 1);
export const CYCLE_DAYS = 28;

const DAY = 86400000;

function toMs(value) {
  if (value instanceof Date) return value.getTime();
  if (typeof value === 'number') return value;
  const parsed = Date.parse(String(value || ''));
  return Number.isFinite(parsed) ? parsed : Date.now();
}

/** Cycle code ("2610") for a date, derived from the 2026-01-22 anchor. */
export function faaCycle(date = Date.now()) {
  const index = Math.floor((toMs(date) - CYCLE_EPOCH) / (CYCLE_DAYS * DAY));
  const start = new Date(CYCLE_EPOCH + index * CYCLE_DAYS * DAY);
  const year = start.getUTCFullYear();
  let first = index;
  for (let step = 0; step < 60; step++) {
    const previous = new Date(CYCLE_EPOCH + (first - 1) * CYCLE_DAYS * DAY);
    if (previous.getUTCFullYear() !== year) break;
    first--;
  }
  return `${String(year).slice(-2)}${String(index - first + 1).padStart(2, '0')}`;
}

/** Start of a cycle, or null when the code cannot be interpreted. */
export function cycleStart(cycle, now = Date.now()) {
  const code = String(cycle || '').trim();
  if (!/^\d{4}$/.test(code)) return null;
  let index = Math.floor((toMs(now) - CYCLE_EPOCH) / (CYCLE_DAYS * DAY));
  // Walk outwards from the current cycle until the code matches, so a stale or
  // upcoming cycle is still placed on the right date.
  for (let step = 0; step <= 60; step++) {
    for (const candidate of step ? [index - step, index + step] : [index]) {
      const start = new Date(CYCLE_EPOCH + candidate * CYCLE_DAYS * DAY);
      if (faaCycle(start) === code) return start.getTime();
    }
  }
  return null;
}

/** ISO timestamp of the end of a cycle (the next cycle's start). */
export function cycleEnd(cycle, now = Date.now()) {
  const start = cycleStart(cycle, now);
  return start == null ? null : start + CYCLE_DAYS * DAY;
}

/** Parse the FAA's "0901Z  10/01/26" effective-date format to epoch ms. */
export function parseFaaDate(value) {
  const raw = String(value || '').trim();
  // A whole day, used by a record's amendment date: "12/05/2019".
  const day = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(raw);
  if (day) return Date.UTC(Number(day[3]), Number(day[1]) - 1, Number(day[2]));
  // A publication window: "0901Z  10/01/26" (HHMMZ, not HH:MMZ).
  const match = /(\d{2})(\d{2})Z\s+(\d{2})\/(\d{2})\/(\d{2})/.exec(raw);
  if (!match) return null;
  const [, hh, mm, month, date, year] = match;
  return Date.UTC(2000 + Number(year), Number(month) - 1, Number(date), Number(hh), Number(mm));
}

const CATEGORY_ORDER = ['diagram', 'sid', 'star', 'approach', 'odp', 'minimums', 'hotspot', 'supplement', 'other'];

const CATEGORY_LABELS = {
  diagram: 'Airport diagrams',
  sid: 'Departures (SID)',
  star: 'Arrivals (STAR)',
  approach: 'Instrument approaches',
  odp: 'Obstacle departures',
  minimums: 'Minimums',
  hotspot: 'Hot spots',
  supplement: 'Supplementary documents',
  other: 'Other documents',
};

/** Category for one FAA chart_code. Unknown codes stay visible, never guessed. */
export function classifyChart(code) {
  switch (String(code || '').trim().toUpperCase()) {
    case 'APD': return { key: 'diagram', label: CATEGORY_LABELS.diagram };
    case 'DP': return { key: 'sid', label: CATEGORY_LABELS.sid };
    case 'STR': return { key: 'star', label: CATEGORY_LABELS.star };
    case 'IAP': return { key: 'approach', label: CATEGORY_LABELS.approach };
    case 'ODP': return { key: 'odp', label: CATEGORY_LABELS.odp };
    case 'MIN': return { key: 'minimums', label: CATEGORY_LABELS.minimums };
    case 'HOT': return { key: 'hotspot', label: CATEGORY_LABELS.hotspot };
    case 'LAH':
    case 'DAU': return { key: 'supplement', label: CATEGORY_LABELS.supplement };
    default: return { key: 'other', label: CATEGORY_LABELS.other };
  }
}

export function categoryLabel(key) {
  return CATEGORY_LABELS[key] || CATEGORY_LABELS.other;
}

export function categoryRank(key) {
  const index = CATEGORY_ORDER.indexOf(key);
  return index === -1 ? CATEGORY_ORDER.length : index;
}

/** Approach family from the published procedure name, or null when unknown. */
export function approachType(title) {
  const name = String(title || '').toUpperCase();
  if (!name) return null;
  const ils = /\bILS\b/.test(name);
  const loc = /\bLOC\b|\bLOCALIZER\b/.test(name);
  if (ils && loc) return 'ILS/LOC';
  if (ils) return 'ILS';
  if (loc) return 'LOC';
  // "VOR OR GPS" and "NDB OR GPS" are ground-based approaches that also use
  // GPS, so the ground aid is checked before the satellite one.
  if (/\bVOR\b/.test(name)) return 'VOR';
  if (/\bNDB\b/.test(name)) return 'NDB';
  if (/\bRNAV\b|\bGPS\b|\bRNP\b/.test(name)) return 'RNAV';
  if (/\bVISUAL\b|\bVIS\b/.test(name)) return 'Visual';
  return null;
}

/** Runway identifiers mentioned by a procedure title ("ILS RWY 28L"). */
export function runwaysInTitle(title) {
  const found = [];
  const text = String(title || '').toUpperCase();
  const pattern = /\bRWY\s+(\d{1,2})([LRC]?)\b/g;
  let match;
  while ((match = pattern.exec(text))) {
    const runway = `${match[1].padStart(2, '0')}${match[2]}`;
    if (!found.includes(runway)) found.push(runway);
  }
  return found;
}

function attributeMap(source) {
  const map = {};
  for (const match of String(source || '').matchAll(/([a-z_]+)="([^"]*)"/g)) map[match[1]] = match[2];
  return map;
}

function tagText(body, tag) {
  const match = new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`).exec(body);
  return match ? match[1].trim() : '';
}

/** Records of one <airport_name> element. */
export function parseFaaRecords(blockXml) {
  const records = [];
  for (const match of String(blockXml || '').matchAll(/<record>([\s\S]*?)<\/record>/g)) {
    const body = match[1];
    const code = tagText(body, 'chart_code');
    const title = tagText(body, 'chart_name');
    const pdf = tagText(body, 'pdf_name');
    if (!pdf) continue;
    records.push({
      code,
      title,
      pdf,
      amended: tagText(body, 'amdtdate') || null,
      procedure: tagText(body, 'procuid') || null,
    });
  }
  return records;
}

/** Header of the metafile: cycle code plus the publication window. */
export function parseMetafileHeader(xml) {
  const source = String(xml || '');
  const header = /<digital_tpp\b([^>]*)>/.exec(source);
  if (!header) return { cycle: '', from: null, to: null };
  const attributes = attributeMap(header[1]);
  return {
    cycle: attributes.cycle || '',
    from: parseFaaDate(attributes.from_edate),
    to: parseFaaDate(attributes.to_edate),
  };
}

/** One airport block from the metafile, matched by ICAO or local identifier. */
export function parseFaaAirport(xml, icao) {
  const wanted = normalizeIcao(icao);
  if (!wanted) return null;
  const pattern = /<airport_name\b([^>]*)>([\s\S]*?)<\/airport_name>/g;
  let match;
  while ((match = pattern.exec(String(xml || '')))) {
    const attributes = attributeMap(match[1]);
    const local = String(attributes.apt_ident || '').toUpperCase();
    const international = String(attributes.icao_ident || '').toUpperCase();
    const candidates = [international, local, local ? `K${local}` : '', local ? `P${local}` : ''].filter(Boolean);
    if (!candidates.includes(wanted)) continue;
    return {
      icao: normalizeIcao(attributes.icao_ident) || wanted,
      local,
      name: String(attributes.ID || '').trim(),
      records: parseFaaRecords(match[2]),
    };
  }
  return null;
}

export function normalizeIcao(value) {
  const code = String(value || '').trim().toUpperCase();
  return /^[A-Z]{2}[A-Z0-9]{2}$/.test(code) ? code : '';
}

export function chartId(chart) {
  return `${chart.icao}:${chart.code}:${chart.pdf}`;
}

/**
 * Normalise a source record to the catalogue shape. Every field has a defined
 * meaning; a field the source did not supply stays null and the UI says so.
 */
export function toChart(record, context = {}) {
  // An eAIP provider classifies its own map series; the FAA classification is
  // only the fallback, so a category is never guessed from a foreign code.
  const category = record.category && CATEGORY_LABELS[record.category]
    ? { key: record.category, label: CATEGORY_LABELS[record.category] }
    : classifyChart(record.code);
  const icao = normalizeIcao(context.icao) || '';
  const title = String(record.title || '').trim();
  const cycle = String(context.cycle || '');
  const chart = {
    id: '',
    icao,
    code: String(record.code || '').trim().toUpperCase(),
    category: category.key,
    categoryLabel: category.label,
    title,
    procedure: record.procedure || null,
    approach: category.key === 'approach' ? approachType(title) : null,
    runways: runwaysInTitle(title),
    pdf: pdfName(record.pdf, context.source),
    source: context.source || FAA_SOURCE.id,
    sourceName: context.sourceName || FAA_SOURCE.name,
    provider: context.provider || context.source || FAA_SOURCE.id,
    format: 'PDF',
    retrieval: context.retrieval || 'faa-cycle',
    cycle: cycle || null,
    // A publisher that serves an edition folder (AIP France) names it separately
    // from the AIRAC number the pilot reads, so both are kept.
    edition: record.edition ? String(record.edition) : null,
    effective: Number.isFinite(context.effective) ? context.effective : null,
    expires: Number.isFinite(context.expires) ? context.expires : null,
    amended: record.amended ? parseFaaDate(record.amended) : null,
    checkedAt: Number.isFinite(context.checkedAt) ? context.checkedAt : null,
    attribution: context.attribution || null,
    // The provider supplies the publisher's own document address when it has
    // one; the FAA address is built only for the FAA cycle shape.
    url: record.url || (cycle && record.pdf ? officialChartUrl(cycle, record.pdf) : null),
  };
  chart.id = chartId(chart);
  return chart;
}

/**
 * A document's file name in the case its publisher serves.
 *
 * The FAA d-TPP publishes upper-case names. An eAIP publisher's server is
 * case-sensitive and answers 404 for any other spelling of a published chart
 * (AIP Austria serves "LO_AD_2_LOWW_1-1_en.pdf"), so a foreign name is kept
 * exactly as the authority wrote it.
 */
export function pdfName(value, source) {
  const name = String(value || '').trim();
  return !source || /^faa/i.test(String(source)) ? name.toUpperCase() : name;
}

export function officialChartUrl(cycle, pdf) {
  if (!/^\d{4}$/.test(String(cycle || '')) || !/^[A-Z0-9][A-Z0-9_]{0,23}\.PDF$/i.test(String(pdf || ''))) return null;
  return `${FAA_BASE}/${cycle}/${String(pdf).toUpperCase()}`;
}

/** Normalise a whole API payload (bridge or hosted) into catalogue records. */
export function normaliseCatalogue(payload, icao) {
  const data = payload && typeof payload === 'object' ? payload : {};
  const charts = Array.isArray(data.charts) ? data.charts : [];
  const context = {
    icao: data.icao || icao,
    cycle: data.cycle,
    effective: data.effective,
    expires: data.expires,
    checkedAt: data.checkedAt,
    sourceName: data.sourceName,
    source: data.source,
    provider: data.provider,
    retrieval: data.retrieval,
    attribution: data.attribution || data.license || null,
  };
  return charts
    .map(record => toChart(record, context))
    .filter(chart => chart.pdf && chart.icao)
    .sort((a, b) => categoryRank(a.category) - categoryRank(b.category) || a.title.localeCompare(b.title));
}

/** Charts grouped by category, in publication order. Unknown codes are kept. */
export function groupCharts(charts) {
  const groups = new Map();
  for (const chart of charts || []) {
    const key = chart.category || 'other';
    if (!groups.has(key)) groups.set(key, { key, label: categoryLabel(key), charts: [] });
    groups.get(key).charts.push(chart);
  }
  return [...groups.values()].sort((a, b) => categoryRank(a.key) - categoryRank(b.key));
}

/** Filter by chart title, category, or procedure/runway text. */
export function searchCharts(charts, query) {
  const term = String(query || '').trim().toUpperCase();
  if (!term) return charts || [];
  return (charts || []).filter(chart => {
    const haystack = [chart.title, chart.code, chart.categoryLabel, chart.approach, ...(chart.runways || [])]
      .filter(Boolean).join(' ').toUpperCase();
    return haystack.includes(term);
  });
}

/** 'current' | 'expired' | 'unverified'. Never assumes a chart is valid. */
export function validityState(chart, now = Date.now()) {
  const raw = chart && chart.expires != null ? Number(chart.expires) : NaN;
  if (!Number.isFinite(raw) || raw <= 0) return 'unverified';
  return toMs(now) < raw ? 'current' : 'expired';
}

/** Plain-language validity line for the viewer. */
export function validityText(chart, now = Date.now()) {
  const state = validityState(chart, now);
  if (state === 'expired') return 'This publication cycle has expired — check the current source before use.';
  if (state === 'unverified') return 'Validity could not be verified: the source did not supply an effective window.';
  return 'Current publication cycle.';
}

/** True when the bytes carry a PDF header. A local file is never trusted blindly. */
export function isPdfBytes(buffer) {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer || []);
  if (bytes.length < 5) return false;
  return bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46 && bytes[4] === 0x2d;
}

/** A one-page PDF around a JPEG, its long side as long as a letter page. */
export function jpegPdf(jpeg, width, height) {
  const scale = 792 / Math.max(width, height);
  const w = (width * scale).toFixed(2), h = (height * scale).toFixed(2);
  const draw = `q ${w} 0 0 ${h} 0 0 cm /I Do Q`;
  const objects = [
    ['<</Type/Catalog/Pages 2 0 R>>'],
    ['<</Type/Pages/Kids[3 0 R]/Count 1>>'],
    [`<</Type/Page/Parent 2 0 R/MediaBox[0 0 ${w} ${h}]/Resources<</XObject<</I 5 0 R>>>>/Contents 4 0 R>>`],
    [`<</Length ${draw.length}>>stream\n${draw}\nendstream`],
    [`<</Type/XObject/Subtype/Image/Width ${width}/Height ${height}/ColorSpace/DeviceRGB/BitsPerComponent 8/Filter/DCTDecode/Length ${jpeg.length}>>stream\n`, jpeg, '\nendstream'],
  ];
  const parts = [], offsets = [];
  let length = 0;
  const add = part => { const bytes = typeof part === 'string' ? new TextEncoder().encode(part) : part; parts.push(bytes); length += bytes.length; };
  add('%PDF-1.4\n');
  objects.forEach((body, i) => { offsets.push(length); add(`${i + 1} 0 obj\n`); body.forEach(add); add('\nendobj\n'); });
  const xref = length;
  add(`xref\n0 6\n0000000000 65535 f \n${offsets.map(at => `${String(at).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<</Size 6/Root 1 0 R>>\nstartxref\n${xref}\n%%EOF`);
  const pdf = new Uint8Array(length);
  let at = 0;
  for (const part of parts) { pdf.set(part, at); at += part.length; }
  return pdf;
}

/** A chart document as PDF bytes: a chart published as a picture (PNG, JPEG, GIF) becomes a one-page PDF. */
export async function chartPdfBytes(buffer) {
  if (isPdfBytes(buffer)) return new Uint8Array(buffer);
  const url = URL.createObjectURL(new Blob([buffer]));
  try {
    const picture = new Image();
    picture.src = url;
    await picture.decode().catch(() => { throw new Error('The source did not return a chart Stratos can open.'); });
    const canvas = document.createElement('canvas');
    canvas.width = picture.naturalWidth;
    canvas.height = picture.naturalHeight;
    const context = canvas.getContext('2d');
    context.fillStyle = '#fff';
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(picture, 0, 0);
    const jpeg = await new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', 0.95));
    return jpegPdf(new Uint8Array(await jpeg.arrayBuffer()), canvas.width, canvas.height);
  } finally { URL.revokeObjectURL(url); }
}

/** Cache key for a downloaded chart document. */
export function chartCacheKey(chart) {
  // The source is part of the key: two publishers can publish documents with
  // the same name in the same cycle, and they must not share a cache entry.
  return `${chart.source || 'faa'}:${chart.cycle || 'unknown'}:${chart.pdf}`;
}

/* ── local document cache ────────────────────────────────────────────────
   One small IndexedDB database of its own, so the logbook schema and its
   migrations are untouched. Entries are dropped by age and count. */

const CACHE_DB = 'stratos_charts';
const CACHE_STORE = 'documents';
const CACHE_MAX_ENTRIES = 40;
const CACHE_MAX_AGE = 30 * DAY;

let cachePromise = null;

export function openChartCache() {
  if (cachePromise) return cachePromise;
  cachePromise = new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') { reject(new Error('IndexedDB is not available.')); return; }
    const request = indexedDB.open(CACHE_DB, 1);
    request.onupgradeneeded = event => {
      const database = event.target.result;
      if (!database.objectStoreNames.contains(CACHE_STORE)) {
        database.createObjectStore(CACHE_STORE, { keyPath: 'key' });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error('Could not open the chart cache.'));
  }).catch(error => {
    cachePromise = null;
    throw error;
  });
  return cachePromise;
}

function requestResult(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

export async function readChartCache(key, now = Date.now()) {
  try {
    const db = await openChartCache();
    const row = await requestResult(db.transaction(CACHE_STORE, 'readonly').objectStore(CACHE_STORE).get(key));
    if (!row || !row.bytes) return null;
    if (now - Number(row.at || 0) > CACHE_MAX_AGE) return null;
    return row;
  } catch (_) {
    return null;
  }
}

/** `keep` marks a chart saved for offline use (Stratos Pro): the count limit never drops it, the age limit still does. */
export async function writeChartCache(key, bytes, now = Date.now(), keep = false) {
  try {
    const db = await openChartCache();
    const store = db.transaction(CACHE_STORE, 'readwrite').objectStore(CACHE_STORE);
    await requestResult(store.put({ key, bytes, at: now, size: bytes.byteLength || bytes.length || 0, keep }));
    const rows = await requestResult(store.getAll());
    const excess = rows
      .filter(row => now - Number(row.at || 0) > CACHE_MAX_AGE)
      .concat(
        rows
          .filter(row => !row.keep && now - Number(row.at || 0) <= CACHE_MAX_AGE)
          .sort((a, b) => Number(b.at || 0) - Number(a.at || 0))
          .slice(CACHE_MAX_ENTRIES),
      );
    for (const row of excess) store.delete(row.key);
    return true;
  } catch (_) {
    return false;
  }
}

/** Total bytes held by the cache, for the Data & Performance page. */
export async function chartCacheSize() {
  try {
    const db = await openChartCache();
    const rows = await requestResult(db.transaction(CACHE_STORE, 'readonly').objectStore(CACHE_STORE).getAll());
    return rows.reduce((sum, row) => sum + Number(row.size || 0), 0);
  } catch (_) {
    return 0;
  }
}

export async function clearChartCache() {
  try {
    const db = await openChartCache();
    await requestResult(db.transaction(CACHE_STORE, 'readwrite').objectStore(CACHE_STORE).clear());
    return true;
  } catch (_) {
    return false;
  }
}
