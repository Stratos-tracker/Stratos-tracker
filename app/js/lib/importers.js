/* Import a flight history from another tracker.
 *
 * Volanta's account export is a zip with one JSON file per flight, including
 * the flown path and every touchdown. It also exports a CSV with Origin, Destination, DepartureTime, Duration,
 * Airline, Callsign, FlightNumber, AircraftType, AircraftRegistration, Route,
 * ArrivalTime, Distance and Fuel; its older JSON export carries the same
 * flights. ELEVATEX exports a CSV set whose flights.csv holds the same facts
 * under its own column names.
 *
 * Neither export is a published contract — Volanta's changed shape several
 * times in a single day — so columns are matched by meaning, not by position,
 * and a row that yields no origin and no destination is counted and dropped
 * instead of guessed at.
 *
 * What is imported is what the file states. A CSV has no landing rate,
 * altitude or track, so those are left empty rather than invented, and the
 * detail view already says "not measured" for them.
 */

import { classifyLanding } from './landing.js';
import { sameFlight } from './stats.js';
import { getFlights, mergeFlights } from './store.js';

const FIELDS = {
  origin: ['origin', 'originicao', 'originairport', 'departure', 'departureairport', 'departureicao', 'dep', 'depicao', 'dpt', 'dptairport', 'from'],
  destination: ['destination', 'destinationicao', 'destinationairport', 'arrival', 'arrivalairport', 'arrivalicao', 'arr', 'arricao', 'to'],
  departureTime: ['departuretime', 'departuredate', 'departureutc', 'departed', 'starttime', 'start', 'date', 'blockoff', 'blockofftime', 'offblock'],
  arrivalTime: ['arrivaltime', 'arrivaldate', 'arrivalutc', 'arrived', 'endtime', 'end', 'blockon', 'blockontime', 'onblock'],
  duration: ['duration', 'durationminutes', 'flighttime', 'airborne', 'blocktime', 'timeenroute', 'totaltime', 'elapsed'],
  aircraft: ['aircrafttype', 'aircraft', 'aircraftmodel', 'type', 'equipment', 'plane', 'model'],
  registration: ['aircraftregistration', 'registration', 'tail', 'tailnumber', 'reg', 'acreg'],
  callsign: ['callsign', 'flightnumber', 'flightno', 'flight', 'ident', 'flightid'],
  distance: ['distance', 'dist', 'distanceflown', 'nm', 'nauticalmiles', 'miles'],
  route: ['route', 'routing', 'waypoints'],
};

const SOURCES = [
  ['elevatex', 'ELEVATEX'],
  ['volanta', 'Volanta'],
];

/** "Volanta", "ELEVATEX" or a neutral label, from the file name. */
export function detectSource(name) {
  const lower = String(name || '').toLowerCase();
  for (const [needle, label] of SOURCES) if (lower.includes(needle)) return label;
  return 'flight log';
}

/* ── CSV ────────────────────────────────────────────────────────────── */

/** Rows of cells, honouring quoted fields, escaped quotes and CRLF. */
export function parseCsv(text) {
  const source = String(text || '').replace(/^\uFEFF/, '');
  const rows = [];
  let row = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < source.length; i += 1) {
    const character = source[i];
    if (quoted) {
      if (character === '"') {
        if (source[i + 1] === '"') { field += '"'; i += 1; }
        else quoted = false;
      } else field += character;
    } else if (character === '"') quoted = true;
    else if (character === ',') { row.push(field); field = ''; }
    else if (character === '\n') { row.push(field); rows.push(row); row = []; field = ''; }
    else if (character !== '\r') field += character;
  }
  if (field.length || row.length) { row.push(field); rows.push(row); }
  return rows.filter(cells => cells.some(cell => String(cell).trim() !== ''));
}

function fieldFor(cell) {
  const key = String(cell || '').toLowerCase().replace(/[^a-z0-9]/g, '');
  if (!key) return '';
  for (const [field, names] of Object.entries(FIELDS)) if (names.includes(key)) return field;
  return '';
}

/* ── Values ─────────────────────────────────────────────────────────── */

/** Epoch ms from ISO 8601, DD/MM/YYYY (the order these exports write), or ms. */
export function parseDate(value) {
  if (typeof value === 'number' && Number.isFinite(value) && value > 0) return value;
  const raw = String(value ?? '').trim();
  if (!raw) return null;
  if (/^\d{4}-\d{2}-\d{2}([T ]|$)/.test(raw)) {
    const iso = raw.includes('T') ? raw : raw.replace(' ', 'T');
    const withZone = /(?:Z|[+-]\d{2}:?\d{2})$/.test(iso) ? iso : `${iso}Z`;
    const ms = Date.parse(withZone);
    return Number.isFinite(ms) ? ms : null;
  }
  const parts = raw.match(/^(\d{1,2})[/.\-](\d{1,2})[/.\-](\d{4})(?:[ ,T]+(\d{1,2}):(\d{2})(?::(\d{2}))?)?/);
  if (parts) {
    const ms = Date.UTC(+parts[3], +parts[2] - 1, +parts[1], +(parts[4] || 0), +(parts[5] || 0), +(parts[6] || 0));
    return Number.isFinite(ms) ? ms : null;
  }
  const ms = Date.parse(raw);
  return Number.isFinite(ms) ? ms : null;
}

/** Minutes from "6:45", "6:45:30", "1h 20m", "95" or "95 minutes". */
export function parseDuration(value) {
  const raw = String(value ?? '').trim();
  if (!raw) return null;
  const clock = raw.match(/^(\d+):(\d{2})(?::(\d{2}))?$/);
  if (clock) return Math.round(+clock[1] * 60 + +clock[2] + (+(clock[3] || 0)) / 60);
  const labelled = raw.match(/^(?:(\d+)\s*h(?:ours?|rs?)?)?\s*(?:(\d+)\s*m(?:in(?:utes?)?)?)?$/i);
  if (labelled && (labelled[1] || labelled[2])) return (+labelled[1] || 0) * 60 + (+labelled[2] || 0);
  const plain = raw.match(/^(\d+(?:\.\d+)?)\s*(min(?:utes?)?|m|h(?:ours?|rs?)?)?$/i);
  if (plain) {
    const n = +plain[1];
    const unit = (plain[2] || 'min').toLowerCase();
    return Math.round(unit.startsWith('h') ? n * 60 : n);
  }
  return null;
}

/** Nautical miles from "2980nm", "5500 km" or a bare number. */
function parseDistance(value) {
  const raw = String(value ?? '').trim();
  if (!raw) return null;
  const parts = raw.match(/^([\d.,]+)\s*(nm|nmi|nautical\s*miles|km|mi|miles|statute\s*miles)?/i);
  if (!parts) return null;
  let text = parts[1];
  text = /^\d{1,3}(,\d{3})+(\.\d+)?$/.test(text) ? text.replace(/,/g, '') : text.replace(',', '.');
  let n = Number(text);
  if (!Number.isFinite(n) || n <= 0) return null;
  const unit = (parts[2] || 'nm').toLowerCase().replace(/\s+/g, '');
  if (unit === 'km') n /= 1.852;
  else if (unit === 'mi' || unit === 'miles' || unit === 'statutemiles') n /= 1.15078;
  return Math.round(n);
}

/** "London (EGLL)" -> EGLL; an object with icao/iata -> that code. */
function airportCode(value) {
  const fromObject = value && typeof value === 'object' ? (value.icao || value.iata || value.code || value.id || '') : value;
  const raw = String(fromObject ?? '').trim().toUpperCase();
  if (!raw) return '';
  const token = raw.match(/\b([A-Z]{3,4})\b/);
  if (token) return token[1];
  const bare = raw.replace(/[^A-Z0-9]/g, '');
  return bare.length >= 3 && bare.length <= 4 ? bare : '';
}

function hash34(text) {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(36);
}

/* ── Record ─────────────────────────────────────────────────────────── */

function toFlight(values, source) {
  const depAirport = airportCode(values.origin);
  const arrAirport = airportCode(values.destination);
  if (!depAirport && !arrAirport) return null;

  const duration = parseDuration(values.duration);
  const startFile = parseDate(values.departureTime);
  const endFile = parseDate(values.arrivalTime);
  const startTime = startFile ?? (endFile != null && duration != null ? endFile - duration * 60000 : null);
  const endTime = endFile ?? (startTime != null && duration != null ? startTime + duration * 60000 : null);

  const callsign = String(values.callsign ?? '').trim().toUpperCase();
  const aircraft = String(values.aircraft ?? '').trim().toUpperCase();
  const registration = String(values.registration ?? '').trim().toUpperCase();
  const distanceNm = parseDistance(values.distance);
  const route = String(values.route ?? '').trim();

  const id = `import-${source.toLowerCase().replace(/[^a-z0-9]+/g, '')}-${hash34([
    source, depAirport, arrAirport, startTime || '', callsign, aircraft || registration,
  ].join('|'))}`;

  const flight = {
    id,
    recordedBy: 'import',
    source,
    sim: 'Unknown',
    depAirport,
    arrAirport,
    callsign,
    aircraft,
    registration,
    notes: `Imported from ${source}.`,
  };
  if (startTime != null) flight.startTime = startTime;
  if (endTime != null) flight.endTime = endTime;
  if (distanceNm != null) flight.distanceNm = distanceNm;
  if (route) flight.notes = `Imported from ${source}. Route: ${route.slice(0, 180)}`;
  if (startTime == null && endTime == null) flight.incomplete = true;
  if (startTime != null && endTime != null && depAirport && arrAirport) {
    // The logbook counts a flight, and its hours, from these.
    Object.assign(flight, { complete: true, takeoffTime: startTime, landingTime: endTime });
  }
  return flight;
}

/* ── Volanta account export: one JSON object per flight ─────────────── */

const isVolantaFlight = entry => !!entry && typeof entry === 'object' && 'flight.state' in entry;
const finite = value => (typeof value === 'number' && Number.isFinite(value) ? value : null);

/** 44° 55' 42.64" N -> 44.928511 */
function parseDms(value) {
  const m = String(value ?? '').match(/^(\d+)°\s*(\d+)'\s*([\d.]+)"\s*([NSEW])$/);
  if (!m) return null;
  const degrees = +m[1] + +m[2] / 60 + +m[3] / 3600;
  return Math.round((/[SW]/.test(m[4]) ? -degrees : degrees) * 1e5) / 1e5;
}

// The account server skips a flight over 110 KB, and a point is about 100 bytes.
const MAX_TRACK_POINTS = 800;

function volantaTrack(path) {
  const points = [];
  for (const p of Array.isArray(path) ? path : []) {
    const lat = parseDms(p?.['north.south']);
    const lon = parseDms(p?.['east.west']);
    const t = parseDate(p?.time);
    if (lat == null || lon == null || t == null) continue;
    const point = { lat, lon, t, air: p['is.on.ground'] === false };
    for (const [key, name] of [['alt', 'altitude'], ['gs', 'ground.speed'], ['vs', 'vertical.speed'], ['agl', 'height.agl']]) {
      if (finite(p[name]) != null) point[key] = Math.round(p[name]);
    }
    if (finite(p['heading.true']) != null) point.hdg = (Math.round(p['heading.true']) + 360) % 360;
    points.push(point);
  }
  return points.sort((a, b) => a.t - b.t);
}

/** The hardest touch of the final landing, bounces included. */
function volantaLanding(events, aircraft) {
  const touches = (Array.isArray(events) ? events : [])
    .map(event => ({ event, at: parseDate(event?.time), rate: finite(event?.landingRate) }))
    .filter(touch => touch.at != null && touch.rate != null);
  const last = Math.max(...touches.map(touch => touch.at));
  // Beyond -6000 fpm is a simulator glitch or a crash; Stratos does not rate those either.
  const final = touches.filter(touch => last - touch.at <= 60000 && touch.rate < 0 && touch.rate >= -6000)
    .sort((a, b) => a.rate - b.rate)[0];
  if (!final) return null;
  const vsFpm = Math.round(final.rate);
  return {
    available: true, vsFpm, vsSource: 'Volanta', at: final.at,
    gsKt: finite(final.event.groundSpeed), lat: finite(final.event.latitude), lon: finite(final.event.longitude),
    runway: null, classification: classifyLanding(vsFpm, aircraft), warnings: [],
    estimated: { vs: false, runway: false, touchdownPoint: false },
  };
}

/** One flight, or null for a plan that never left the ground. */
function volantaFlight(entry) {
  const track = volantaTrack(entry['flight.path']);
  const airborne = track.filter(point => point.air);
  const finished = entry['flight.state'] === 'Completed';
  if (!finished && !airborne.length) return null;

  const flight = toFlight({
    origin: entry['source.icao'] || entry.source?.icaoCode,
    destination: (entry['is.diverted'] && entry.divert?.icaoCode) || entry['target.icao'] || entry.target?.icaoCode,
    departureTime: entry['block.off.time'] || track[0]?.t,
    arrivalTime: entry['on.blocks.time'] || track[track.length - 1]?.t,
    aircraft: entry['aircraft.icao'],
    registration: entry['tail.number'],
    callsign: entry.callsign || entry['flight.number'],
    distance: entry['flight.distance'],
    route: entry['flight.route'],
  }, 'Volanta');
  if (!flight) return null;

  flight.id = `import-volanta-${entry.id}`;
  const airSeconds = finite(entry['air.time']) ?? 0;
  flight.complete = finished && airSeconds >= 60; // the logbook's own minimum for a real flight
  flight.incomplete = !flight.complete;
  delete flight.takeoffTime;
  delete flight.landingTime;
  if (airborne.length) {
    flight.takeoffTime = airborne[0].t;
    // Volanta's air time leaves out the time the simulator was paused or disconnected, and every
    // total in Stratos is landing minus takeoff, so the landing follows from it.
    if (flight.complete) flight.landingTime = flight.takeoffTime + Math.round(airSeconds * 1000);
    flight.maxAlt = airborne.reduce((max, point) => Math.max(max, point.alt ?? 0), 0);
  } else if (flight.complete) {
    Object.assign(flight, { takeoffTime: flight.startTime, landingTime: flight.startTime + Math.round(airSeconds * 1000) });
  }
  if (track.length > 1) {
    const step = Math.ceil(track.length / MAX_TRACK_POINTS);
    flight.track = track.filter((_, i) => i % step === 0 || i === track.length - 1).map(({ air, ...point }) => point);
  }
  const landing = flight.complete ? volantaLanding(entry['event.list'], flight.aircraft) : null;
  if (landing) Object.assign(flight, { landing, landingVS: landing.vsFpm });
  return flight;
}

function valuesFromRow(cells, fields) {
  const values = {};
  cells.forEach((cell, index) => {
    const field = fields[index];
    // First column wins: a Callsign column is more specific than FlightNumber,
    // and either is a better identifier than a later duplicate header.
    if (field && values[field] == null) values[field] = cell;
  });
  return values;
}

function valuesFromObject(entry) {
  const values = {};
  for (const [key, value] of Object.entries(entry)) {
    const field = fieldFor(key);
    if (field && values[field] == null) values[field] = value;
  }
  if (values.origin == null && entry.origin && typeof entry.origin === 'object') values.origin = entry.origin;
  if (values.destination == null && entry.destination && typeof entry.destination === 'object') values.destination = entry.destination;
  return values;
}

/** Flights from a CSV export; rows without any airport are dropped. */
export function flightsFromCsv(text, source = 'flight log') {
  const rows = parseCsv(text);
  if (rows.length < 2) return [];
  const fields = rows[0].map(fieldFor);
  if (!fields.some(field => field === 'origin' || field === 'destination')) {
    throw new Error('That CSV has no origin or destination column.');
  }
  const flights = [];
  for (const row of rows.slice(1)) {
    const flight = toFlight(valuesFromRow(row, fields), source);
    if (flight) flights.push(flight);
  }
  return flights;
}

/** Flights from a JSON export: a bare array, or an object holding one. */
export function flightsFromJson(text, source = 'flight log') {
  let data;
  try {
    data = JSON.parse(text);
  } catch (_) {
    throw new Error('That file is not valid JSON.');
  }
  const list = Array.isArray(data) ? data
    : Array.isArray(data?.flights) ? data.flights
      : Array.isArray(data?.items) ? data.items
        : Array.isArray(data?.data) ? data.data
          : isVolantaFlight(data) ? [data]
            : null;
  if (!list) throw new Error('No flight list was found in that JSON file.');
  const flights = [];
  for (const entry of list) {
    if (!entry || typeof entry !== 'object') continue;
    const flight = isVolantaFlight(entry) ? volantaFlight(entry) : toFlight(valuesFromObject(entry), source);
    if (flight) flights.push(flight);
  }
  return flights;
}

/** Read a Volanta or ELEVATEX export by name and content. */
export function readFlightFile(name, text) {
  const source = detectSource(name);
  const body = String(text ?? '');
  const looksJson = /\.json$/i.test(String(name || '')) || /^\s*[[{]/.test(body);
  return looksJson ? flightsFromJson(body, source) : flightsFromCsv(body, source);
}

/* ── Files, zips and the logbook ────────────────────────────────────── */

const isZip = bytes => bytes[0] === 0x50 && bytes[1] === 0x4b && (bytes[2] === 3 || bytes[2] === 5);

/** The .json, .csv and .zip entries of a zip, as [{ name, bytes() }]. */
function zipEntries(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let end = bytes.length - 22;
  while (end >= 0 && view.getUint32(end, true) !== 0x06054b50) end -= 1;
  if (end < 0) throw new Error('That zip is damaged or only partly downloaded. Download it again.');
  const entries = [];
  let at = view.getUint32(end + 16, true);
  for (let left = view.getUint16(end + 10, true); left > 0; left -= 1) {
    if (at + 46 > bytes.length || view.getUint32(at, true) !== 0x02014b50) throw new Error('That zip is damaged or only partly downloaded. Download it again.');
    const method = view.getUint16(at + 10, true);
    const size = view.getUint32(at + 20, true);
    const nameLength = view.getUint16(at + 28, true);
    const start = view.getUint32(at + 42, true);
    const name = new TextDecoder().decode(bytes.subarray(at + 46, at + 46 + nameLength));
    if (/\.(json|csv|zip)$/i.test(name) && !name.startsWith('__MACOSX/')) {
      if (view.getUint16(at + 8, true) & 1) throw new Error('That zip has a password. Unzip it first, then choose the files inside.');
      entries.push({
        name,
        async bytes() {
          const from = start + 30 + view.getUint16(start + 26, true) + view.getUint16(start + 28, true);
          const packed = bytes.subarray(from, from + size);
          if (method === 0) return packed;
          const stream = new Blob([packed]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
          return new Uint8Array(await new Response(stream).arrayBuffer());
        },
      });
    }
    at += 46 + nameLength + view.getUint16(at + 30, true) + view.getUint16(at + 32, true);
  }
  // A Volanta export also holds the account, friends and aircraft. Only the flights are opened.
  const flights = entries.filter(entry => /(^|\/)flights\//i.test(entry.name));
  return flights.length ? flights : entries;
}

async function readBytes(name, bytes, out, depth = 0) {
  if (isZip(bytes)) {
    if (depth > 1) return;
    for (const entry of zipEntries(bytes)) await readBytes(entry.name, await entry.bytes(), out, depth + 1);
    return;
  }
  out.files += 1;
  try {
    const text = new TextDecoder().decode(bytes);
    const flights = readFlightFile(name, text);
    if (!flights.length && text.includes('"flight.state"')) out.empty += 1;
    out.flights.push(...flights);
  } catch (error) {
    out.error = out.error || error;
  }
}

/** Every flight in the chosen files: zips, JSON and CSV, in any mix. */
export async function readFlightFiles(files) {
  const out = { flights: [], files: 0, empty: 0, error: null };
  for (const file of files) await readBytes(file.name, new Uint8Array(await file.arrayBuffer()), out);
  if (!out.flights.length) throw out.error || new Error('No flown flight was found in there.');
  return out;
}

/** Put the chosen files in the logbook and say what happened in one sentence. */
export async function importFlightFiles(files) {
  const { flights, empty } = await readFlightFiles(files);
  // A flight Stratos recorded itself stays as it is.
  const local = await getFlights();
  const ids = new Set(local.map(flight => flight.id));
  const wanted = flights.filter(flight => ids.has(flight.id) || !local.some(other => sameFlight(other, flight)));
  const { added, records } = await mergeFlights(wanted);
  const count = n => `${n} flight${n === 1 ? '' : 's'}`;
  if (!added) return 'Nothing new. Those flights are already in your logbook.';
  const unfinished = records.filter(flight => !ids.has(flight.id) && !flight.complete).length;
  return `${count(added)} imported from ${flights[0].source}.`
    + (unfinished ? ` ${unfinished} ${unfinished === 1 ? 'was' : 'were'} never finished, so ${unfinished === 1 ? 'it does' : 'they do'} not count in your totals.` : '')
    + (empty ? ` ${empty} that never took off ${empty === 1 ? 'was' : 'were'} left out.` : '');
}
