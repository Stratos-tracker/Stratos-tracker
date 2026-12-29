/* Real-world route ideas for the EFB Route Finder.
 *
 * FLYING NOW: live ADS-B aircraft of a type (adsb.lol, through the same proxy
 * the map uses), whose callsign is then looked up in adsbdb's route database
 * for its scheduled origin and destination.
 * All flights: every route an airline's callsigns are known to fly, from the
 * Virtual Radar Server standing data (updated daily), whether or not one is
 * airborne now. Block time is estimated from the great-circle distance and the
 * type's typical cruise speed; it is a planning figure, not the timetable.
 * Fictional flights: an airline, number and route made up here, and marked so.
 */

import { distanceNm } from './geo.js';
import { BUNDLED_AIRPORTS } from '../data/airports.js';
import { CARRIERS, KINDS, regionOf } from '../data/carriers.js';

// Common airliner types searched when no type is chosen.
export const ROUTE_TYPES = [
  { code: 'A20N', label: 'Airbus A320neo' }, { code: 'A320', label: 'Airbus A320' },
  { code: 'A21N', label: 'Airbus A321neo' }, { code: 'A321', label: 'Airbus A321' },
  { code: 'A319', label: 'Airbus A319' }, { code: 'A333', label: 'Airbus A330-300' },
  { code: 'A359', label: 'Airbus A350-900' }, { code: 'A388', label: 'Airbus A380' },
  { code: 'B738', label: 'Boeing 737-800' }, { code: 'B38M', label: 'Boeing 737 MAX 8' },
  { code: 'B739', label: 'Boeing 737-900' }, { code: 'B752', label: 'Boeing 757-200' },
  { code: 'B763', label: 'Boeing 767-300' }, { code: 'B77W', label: 'Boeing 777-300ER' },
  { code: 'B789', label: 'Boeing 787-9' }, { code: 'E190', label: 'Embraer E190' },
  { code: 'E75L', label: 'Embraer E175' }, { code: 'CRJ9', label: 'Bombardier CRJ900' },
  { code: 'AT76', label: 'ATR 72-600' }, { code: 'DH8D', label: 'Dash 8 Q400' },
];
export const DEFAULT_TYPES = ['A20N', 'A320', 'A321', 'A21N', 'B738', 'B38M', 'B77W', 'B789'];

export const DURATIONS = [
  { id: '-', label: 'Any' },
  { id: '-60', label: 'Up to 1 h' },
  { id: '60-120', label: '1 to 2 h' },
  { id: '120-240', label: '2 to 4 h' },
  { id: '240-480', label: '4 to 8 h' },
  { id: '480-', label: '8 h or more' },
];
const every = (from, to, step) => Array.from({ length: (to - from) / step + 1 }, (_, i) => from + i * step);
/** The exact times offered, in minutes: finer steps for short flights. */
export const TIME_STEPS = [...every(15, 240, 15), ...every(270, 600, 30), ...every(660, 1080, 60)];

/** '60-120' -> [60, 120]; either end may be left out: '-60', '480-', '-'. */
export function durationRange(duration) {
  const [, min, max] = /^(\d*)-(\d*)$/.exec(duration) || [];
  return [Number(min) || 0, Number(max) || Infinity];
}

/** The range after one end is set to `value` minutes (0: no limit); an end left on the wrong side moves along with it. */
export function withLimit(duration, end, value) {
  let [min, max] = durationRange(duration);
  const width = max - min;
  if (end === 'min') {
    min = value;
    if (min >= max) max = TIME_STEPS.find(t => t >= min + width) || Infinity;
  } else {
    max = value || Infinity;
    if (min >= max) min = TIME_STEPS.findLast(t => t <= max - width) || 0;
  }
  return `${min || ''}-${max === Infinity ? '' : max}`;
}

/** 'BAW117' -> { callsign, airline: 'BAW', number: '117' }; general aviation and junk -> null. */
export function parseCallsign(raw) {
  const callsign = String(raw || '').trim().toUpperCase();
  const m = /^([A-Z]{3})(\d{1,4}[A-Z]{0,2})$/.exec(callsign);
  return m ? { callsign, airline: m[1], number: m[2] } : null;
}

const TURBOPROP = /^(AT[4-7]|DH8|SF34|JS4|B190|D328)/;
const REGIONAL = /^(CRJ|E1[3-9]|E7|E9|E29|BCS|A22)/;
const WIDEBODY = /^(A3[3-5]|A38|B7[4-8]|B76|B77|B78|IL96|MD11)/;
export function cruiseKt(type) {
  const t = String(type || '').toUpperCase();
  if (TURBOPROP.test(t)) return 270;
  if (REGIONAL.test(t)) return 420;
  if (WIDEBODY.test(t)) return 485;
  return 450;
}

/** Block minutes: airborne time at the type's cruise plus 25 minutes of taxi, climb and approach. */
export const blockMinutes = (nm, type) => Math.round((nm / cruiseKt(type)) * 60 + 25);

/** duration: minutes as 'min-max', both included. */
export function matchesDuration(minutes, duration) {
  const [min, max] = durationRange(duration);
  return minutes >= min && minutes <= max;
}

const airport = a => (a && /^[A-Z0-9]{4}$/.test(a.icao_code || '') && Number.isFinite(a.latitude) && Number.isFinite(a.longitude)
  ? { icao: a.icao_code, iata: a.iata_code || '', name: a.name || '', city: a.municipality || '', country: a.country_iso_name || '', lat: a.latitude, lon: a.longitude }
  : null);

/** adsbdb /v0/callsign answer -> { airlineName, origin, destination } or null. */
export function fromAdsbdb(json) {
  const r = json && json.response && json.response.flightroute;
  const origin = airport(r && r.origin);
  const destination = airport(r && r.destination);
  if (!origin || !destination || origin.icao === destination.icao) return null;
  return { airlineName: (r.airline && r.airline.name) || '', origin, destination };
}

/** Airline callsigns from adsb.lol /v2/type answers, de-duplicated, optionally one airline only. */
export function candidatesFrom(payloads, { airline = '' } = {}) {
  const want = String(airline || '').toUpperCase();
  const seen = new Map();
  for (const payload of payloads) {
    for (const ac of (payload && Array.isArray(payload.ac) ? payload.ac : [])) {
      const cs = parseCallsign(ac.flight);
      if (!cs || (want && cs.airline !== want) || seen.has(cs.callsign)) continue;
      seen.set(cs.callsign, {
        ...cs, type: String(ac.t || '').toUpperCase(), registration: String(ac.r || ''),
        // Where it is now: a parked aircraft's position names its stand (standAt).
        lat: Number(ac.lat), lon: Number(ac.lon), onGround: ac.alt_baro === 'ground', gs: Number(ac.gs) || 0,
      });
    }
  }
  return [...seen.values()];
}

/* ---- Stands: where a parked aircraft actually is ----
 * No free source publishes assigned gates, but an aircraft parked on the ground
 * is standing on one: its live position is matched to the stands OpenStreetMap
 * charts at that airport. Nothing is guessed: no labelled stand nearby, no stand. */

/** Which end of its route a stopped aircraft is parked at: 'origin', 'destination' or null. */
export function parkedAt(flight, withinNm = 3) {
  if (!flight || !flight.onGround || flight.gs > 5 || !Number.isFinite(flight.lat) || !Number.isFinite(flight.lon)) return null;
  for (const end of ['origin', 'destination']) {
    const airport = flight[end];
    if (airport && Number.isFinite(airport.lat) && distanceNm(flight, airport) <= withinNm) return end;
  }
  return null;
}

/** OpenStreetMap's charted stands and gates around an airport. */
export function standQuery(lat, lon, radiusM = 4000) {
  const at = `(around:${radiusM},${Number(lat).toFixed(6)},${Number(lon).toFixed(6)})`;
  return `[out:json][timeout:25];(node["aeroway"~"^(parking_position|gate)$"]["ref"]${at};way["aeroway"~"^(parking_position|gate)$"]["ref"]${at};);out geom;`;
}

/** Metres from a point to a charted stand: a node, a lead-in line, or an outline (0 inside it). */
function metresTo(at, points) {
  const k = Math.cos(at.lat * Math.PI / 180);
  const xy = points.map(([lat, lon]) => [(lon - at.lon) * k * 111320, (lat - at.lat) * 111320]);
  if (xy.length === 1) return Math.hypot(...xy[0]);
  let best = Infinity, inside = false;
  for (let i = 1; i < xy.length; i++) {
    const [ax, ay] = xy[i - 1], [bx, by] = xy[i], dx = bx - ax, dy = by - ay;
    const t = Math.max(0, Math.min(1, -(ax * dx + ay * dy) / (dx * dx + dy * dy || 1)));
    best = Math.min(best, Math.hypot(ax + t * dx, ay + t * dy));
    if ((ay > 0) !== (by > 0) && ax - ay * dx / dy > 0) inside = !inside; // ray cast from the point
  }
  const closed = xy.length > 3 && xy[0][0] === xy[xy.length - 1][0] && xy[0][1] === xy[xy.length - 1][1];
  return closed && inside ? 0 : best;
}

/**
 * The labelled stand under a position, from [aeroway, ref, [[lat, lon], ...]]
 * entries (lib/groundchart.js waysFromOverpass): the nearest parking position
 * within maxM metres (an ADS-B antenna sits a few tens of metres from the point
 * a stand is charted at). A gate is a terminal door, not where the aircraft
 * stands: it is only named where no parking positions are charted nearby at all
 * (LHBP's bus gate A18 sits beside remote stand R275).
 */
export function standAt(entries, at, maxM = 60, chartedM = 150) {
  let stand = null, gate = null, standsCharted = false;
  for (const [aeroway, ref, points] of Array.isArray(entries) ? entries : []) {
    if (!ref || !Array.isArray(points) || !points.length || (aeroway !== 'parking_position' && aeroway !== 'gate')) continue;
    const metres = metresTo(at, points);
    if (aeroway === 'parking_position' && metres <= chartedM) standsCharted = true;
    if (metres > maxM) continue;
    const best = aeroway === 'parking_position' ? stand : gate;
    if (!best || metres < best.metres) {
      const hit = { ref: String(ref), kind: aeroway, metres: Math.round(metres) };
      if (aeroway === 'parking_position') stand = hit; else gate = hit;
    }
  }
  return stand || (standsCharted ? null : gate);
}

/** SimBrief's dispatch page, prefilled (the documented redirect parameters). */
export function simbriefUrl(f) {
  const q = new URLSearchParams({ airline: f.airline, fltnum: f.number, ...(f.type ? { type: f.type } : {}), orig: f.origin.icao, dest: f.destination.icao });
  return `https://dispatch.simbrief.com/options/custom?${q}`;
}

/* ---- What a search allows ---- */
const shuffled = items => {
  const list = [...items];
  for (let i = list.length - 1; i > 0; i -= 1) { const j = Math.floor(Math.random() * (i + 1)); [list[i], list[j]] = [list[j], list[i]]; }
  return list;
};
const pick = list => list[Math.floor(Math.random() * list.length)];
const kindOf = id => KINDS.find(k => k.id === id) || {};

/** The airports a leg may join: the two boxes, the region it leaves from, and the kind of airport. */
export function legFilter({ from = '', to = '', region = '', kind = '' }) {
  const places = kindOf(kind).airports;
  return (a, b) => (!from || a === from) && (!to || b === to) && (!region || regionOf(a) === region) && (!places || places.includes(a) || places.includes(b));
}

/** The airlines worth searching, in random order, those based where the flight starts or ends first. */
export function airlinesFor({ type = '', airline = '', from = '', to = '', region = '', kind = '' }) {
  if (airline) return [airline];
  const all = [...CARRIERS.values()].filter(c => !kindOf(kind).airlines || kindOf(kind).airlines.includes(c.icao));
  const flyers = type ? all.filter(c => c.types.includes(type)) : all;
  const homes = [region, regionOf(from), regionOf(to)].filter(Boolean);
  const list = shuffled(flyers.length ? flyers : all);
  return [...list.filter(c => homes.includes(c.region)), ...list.filter(c => !homes.includes(c.region))].map(c => c.icao);
}

const routeCache = new Map();

/**
 * Real flights matching the filters. fetchTraffic(url) answers adsb.lol JSON
 * (the page decides proxy or direct); fetchRoute(callsign) answers adsbdb JSON.
 * onFound(flight) is told of each one at once; `skip` holds callsigns already shown.
 */
export async function findRoutes({ type = '', airline = '', from = '', to = '', region = '', kind = '', duration = '-', skip = [], fetchTraffic, fetchRoute, limit = 12, maxLookups = (from || to || region || kindOf(kind).airports) ? 150 : 60, onFound = () => {}, onProgress = () => {} }) {
  const types = type ? [String(type).toUpperCase()] : kind === 'regional' ? ['AT76', 'DH8D', 'E190', 'E75L', 'CRJ9'] : DEFAULT_TYPES;
  const airlines = kind === 'regional' ? null : kindOf(kind).airlines;
  const allowed = legFilter({ from, to, region, kind });
  // One retry: the live feed refuses the odd request when several arrive at once.
  const live = url => fetchTraffic(url).catch(() => new Promise(r => setTimeout(r, 700)).then(() => fetchTraffic(url))).catch(() => null);
  const seen = new Set(skip), shown = seen.size, pool = [], later = [], results = [], counts = new Map(), waiting = new Set();
  let looked = 0, answered = false, mixed = true;
  for (const t of types) {
    const arrival = live(`https://api.adsb.lol/v2/type/${encodeURIComponent(t)}`).then(payload => {
      waiting.delete(arrival);
      answered ||= Boolean(payload);
      for (const c of candidatesFrom([payload], { airline })) {
        if (seen.has(c.callsign) || (airlines && !airlines.includes(c.airline))) continue;
        seen.add(c.callsign);
        pool.splice(Math.floor(Math.random() * (pool.length + 1)), 0, c); // random order: each search offers different ideas
      }
    });
    waiting.add(arrival);
  }
  // At most three from one airline and four of one type, until there is nothing else left.
  const common = c => mixed && ((!airline && counts.get(c.airline) >= 3) || (!type && counts.get(c.type) >= 4));
  const worker = async () => {
    while (results.length < limit && looked < maxLookups) {
      if (!pool.length) {
        if (waiting.size) { await Promise.race(waiting); continue; }
        if (!later.length) return;
        mixed = false;
        pool.push(...later.splice(0));
      }
      const c = pool.pop();
      if (common(c)) { later.push(c); continue; }
      looked += 1;
      // A callsign the database does not know stays cached as null; a failed lookup is forgotten so it is tried again.
      if (!routeCache.has(c.callsign)) routeCache.set(c.callsign, fetchRoute(c.callsign).then(fromAdsbdb).catch(() => { routeCache.delete(c.callsign); return null; }));
      const r = await routeCache.get(c.callsign);
      if (r && results.length < limit && allowed(r.origin.icao, r.destination.icao)) {
        const nm = Math.round(distanceNm(r.origin, r.destination)), minutes = blockMinutes(nm, c.type);
        if (common(c)) later.push(c);
        else if (matchesDuration(minutes, duration)) {
          const flight = { ...c, ...r, distanceNm: nm, blockMinutes: minutes };
          for (const key of [c.airline, c.type]) counts.set(key, (counts.get(key) || 0) + 1);
          results.push(flight);
          onFound(flight);
        }
      }
      onProgress({ looked, found: results.length });
    }
  };
  await Promise.all(Array.from({ length: 10 }, worker));
  if (!answered) throw new Error('Live flight data is unavailable right now.');
  return { results, pool: seen.size - shown, looked };
}

// ---- All flights: the VRS standing data (github.com/vradarserver/standing-data) ----
export const VRS = 'https://raw.githubusercontent.com/vradarserver/standing-data/main';
const csvRows = text => String(text || '').replace(/^﻿/, '').split(/\r?\n/).slice(1).filter(Boolean).map(l => l.split(','));

/** An airline's route file -> one leg per row: { callsign, airline, number, from, to }. Multi-stop flights become their legs. */
export function parseVrsRoutes(text) {
  const legs = [];
  for (const [callsign, code, number, , codes = ''] of csvRows(text)) {
    if (!parseCallsign(callsign)) continue;
    const stops = codes.split('-').filter(c => /^[A-Z0-9]{4}$/.test(c));
    for (let i = 1; i < stops.length; i += 1) if (stops[i] !== stops[i - 1]) legs.push({ callsign, airline: code, number, from: stops[i - 1], to: stops[i] });
  }
  return legs;
}

/** An airports file (one ICAO prefix) -> Map of ICAO -> airport in the adsbdb shape used by the cards. */
export function parseVrsAirports(text) {
  const out = new Map();
  for (const [, name, icao, iata, city, country, lat, lon] of csvRows(text)) {
    const la = Number(lat), lo = Number(lon);
    if (/^[A-Z0-9]{4}$/.test(icao || '') && Number.isFinite(la) && Number.isFinite(lo)) out.set(icao, { icao, iata: iata || '', name: name || '', city: city || '', country: country || '', lat: la, lon: lo });
  }
  return out;
}

// shortcut: a type's routes are not in the data, so a chosen type only keeps legs it can plausibly fly (range by class); upgrade if a route-to-type source appears.
export function typeCanFly(type, nm) {
  const t = String(type || '').toUpperCase();
  if (!t) return true;
  if (TURBOPROP.test(t)) return nm <= 1000;
  if (REGIONAL.test(t)) return nm <= 2000;
  if (WIDEBODY.test(t)) return nm >= 1200;
  return nm <= 3500;
}

const vrsCache = new Map(); // url -> parsed rows: the big route files are read once
const cachedRows = (url, fetchText, parse) => {
  if (!vrsCache.has(url)) vrsCache.set(url, fetchText(url).then(text => (text === null ? null : parse(text))).catch(() => { vrsCache.delete(url); return null; }));
  return vrsCache.get(url);
};
const airportFor = async (icao, fetchText) => (await cachedRows(`${VRS}/airports/schema-01/${icao[0]}/${icao.slice(0, 2)}.csv`, fetchText, parseVrsAirports))?.get(icao) || null;

/** Live ADS-B answers -> { seen: callsign -> type, fleet: airline -> [[type, count]] most common first }. */
export function typeIndex(payloads) {
  const seen = new Map(), counts = new Map();
  for (const payload of payloads) for (const ac of (payload && Array.isArray(payload.ac) ? payload.ac : [])) {
    const cs = parseCallsign(ac.flight), t = String(ac.t || '').toUpperCase();
    if (!cs || !t) continue;
    seen.set(cs.callsign, t);
    const f = counts.get(cs.airline) || new Map(); f.set(t, (f.get(t) || 0) + 1); counts.set(cs.airline, f);
  }
  const fleet = new Map([...counts].map(([a, f]) => [a, [...f].sort((x, y) => y[1] - x[1])]));
  return { seen, fleet };
}

/**
 * The aircraft for a route: the type its callsign was seen on in today's live
 * traffic (exact), else the airline's most common live type that suits the
 * distance (typical), else ''. A chosen type must match what is known;
 * a type the airline usually flies counts even when none are in the air, as at night.
 */
export function typeForLeg({ callsign, airline }, nm, index, wanted = '') {
  const seen = index && index.seen.get(callsign);
  if (seen) return !wanted || seen === wanted ? { type: seen, typical: false } : null;
  const fleet = (index && index.fleet.get(airline)) || [];
  const usual = CARRIERS.get(airline)?.types;
  if (wanted) return typeCanFly(wanted, nm) && ((!fleet.length && !usual) || fleet.some(([t]) => t === wanted) || (usual || []).includes(wanted)) ? { type: wanted, typical: true } : null;
  // A known airline's usual types beat a small live sample; other airlines use what they fly today.
  if (usual) {
    const [short, long] = usual;
    return { type: [nm > 2500 ? long : short, long, short].find(t => typeCanFly(t, nm)) || short, typical: true };
  }
  // Past 2,500 nm airlines fly widebodies where they have them, though a narrowbody could make it.
  const fit = (nm > 2500 && fleet.find(([t]) => WIDEBODY.test(t) && typeCanFly(t, nm))) || fleet.find(([t]) => typeCanFly(t, nm));
  return { type: fit ? fit[0] : (nm > 2500 ? 'B789' : 'A320'), typical: true };
}

let liveIndex = null; // { at, promise }: today's types, refreshed every 10 minutes
function liveTypes(fetchTraffic) {
  if (!fetchTraffic) return Promise.resolve(null);
  if (!liveIndex || Date.now() - liveIndex.at > 600000) {
    const at = Date.now();
    // Four at a time with one retry: the feed refuses bursts of parallel requests.
    const get = url => fetchTraffic(url).catch(() => new Promise(r => setTimeout(r, 800)).then(() => fetchTraffic(url))).catch(() => null);
    const codes = ROUTE_TYPES.map(t => t.code), out = [];
    // A worker refused twice stops: past about ten requests in ten seconds the feed refuses every type.
    const worker = async () => { while (codes.length) { const got = await get(`https://api.adsb.lol/v2/type/${codes.shift()}`); if (!got) return; out.push(got); } };
    const promise = Promise.all([worker(), worker(), worker(), worker()]).then(() => (out.length ? typeIndex(out) : null));
    liveIndex = { at, promise };
    promise.then(i => { if (!i && liveIndex && liveIndex.at === at) liveIndex = null; });
  }
  return liveIndex.promise;
}

/**
 * An airline's known legs. The biggest airlines (AFR, RYR, EZY, THY…) are split by
 * the flight number's first digit; `some` reads only two of those parts.
 */
async function airlineLegs(airline, fetchText, some = false) {
  const file = part => cachedRows(`${VRS}/routes/schema-01/${airline[0]}/${airline}-${part}.csv`, fetchText, parseVrsRoutes);
  const all = await file('all');
  if (all) return all;
  const parts = (await Promise.all((some ? shuffled('123456789').slice(0, 2) : [...'0123456789']).map(file))).filter(Boolean);
  return parts.length ? parts.flat() : null;
}

const CHUNK = 6; // airlines read side by side
let ready = null; // { key, airlines }: read ahead for the next search
const searchKey = o => JSON.stringify([o.type, o.airline, o.from, o.to, o.region, o.kind].map(v => v || ''));
const browsing = o => !o.airline && !o.from && !o.to;

/** Read the first airlines of the next search ahead of time, so its flights show at once. */
export function warmRoutes(options) {
  const airlines = airlinesFor(options);
  ready = { key: searchKey(options), airlines };
  for (const airline of airlines.slice(0, CHUNK)) airlineLegs(airline, options.fetchText, browsing(options));
}

/**
 * Real airline routes matching the filters, airborne now or not.
 * fetchText(url) answers the file's text; a 404 should answer null.
 * onFound(flight) is told of each one at once; `skip` holds callsigns already shown.
 */
export async function findAllRoutes(options) {
  const { type = '', airline = '', from = '', to = '', duration = '-', skip = [], fetchText, fetchTraffic, limit = 12, onFound = () => {}, onProgress = () => {} } = options;
  const airlines = ready?.key === searchKey(options) ? ready.airlines : airlinesFor(options);
  ready = null;
  const allowed = legFilter(options);
  // The live feed only refines the aircraft, so nothing waits for it, but for an airline whose fleet is not known here.
  let index = null;
  const types = liveTypes(fetchTraffic).then(i => { index = i; });
  if (airline && !CARRIERS.has(airline)) await Promise.race([types, new Promise(r => setTimeout(r, 2500))]);

  const used = new Set(skip), pairs = new Set(), results = [], spare = [];
  let looked = 0, pool = 0, answered = false, filled;
  const full = new Promise(r => { filled = r; });
  const add = flight => { results.push(flight); onFound(flight); if (results.length >= limit) filled(); };

  async function search(code) {
    const legs = await airlineLegs(code, fetchText, browsing(options));
    if (!legs) return;
    answered = true;
    const mine = shuffled(legs.filter(l => allowed(l.from, l.to)));
    pool += mine.length;
    let taken = 0;
    for (let i = 0; i < mine.length && i < 240 && results.length < limit && taken < limit; i += 6) {
      await Promise.all(mine.slice(i, i + 6).map(async l => {
        if (used.has(l.callsign)) return;
        used.add(l.callsign);
        looked += 1;
        const [origin, destination] = await Promise.all([airportFor(l.from, fetchText), airportFor(l.to, fetchText)]);
        if (!origin || !destination || results.length >= limit) return;
        const nm = Math.round(distanceNm(origin, destination)), ac = typeForLeg(l, nm, index, type);
        const minutes = ac && blockMinutes(nm, ac.type);
        if (!ac || !matchesDuration(minutes, duration)) return;
        const flight = { callsign: l.callsign, airline: l.airline, number: l.number, ...ac, registration: '', airlineName: '', origin, destination, distanceNm: nm, blockMinutes: minutes };
        // Three from one airline and a city pair once, unless there is nothing else.
        const pair = l.from + l.to, repeat = pairs.has(pair) || (!airline && taken >= 3);
        pairs.add(pair);
        taken += 1;
        if (repeat) spare.push(flight); else add(flight);
      }));
      onProgress({ looked, found: results.length });
    }
  }
  // shortcut: a search with few matches gives up after 48 airlines, so it ends in seconds; raise it if real routes are missed.
  for (let i = 0; i < Math.min(48, airlines.length) && results.length + spare.length < limit; i += CHUNK) {
    await Promise.race([full, Promise.all(airlines.slice(i, i + CHUNK).map(search))]);
  }
  if (!answered && !airline) throw new Error('Route data is unavailable right now.');
  while (results.length < limit && spare.length) add(spare.shift());
  return { results, pool, looked };
}

// ---- Fictional flights ----
const BUNDLED = new Map(BUNDLED_AIRPORTS.map(a => [a.id, { icao: a.id, iata: '', name: a.name, city: '', country: '', lat: a.lat, lon: a.lon }]));

/**
 * Flights that are made up: a believable airline, aircraft and number between two
 * real airports, one of them a base of the airline wherever the filters allow it.
 */
export async function inventRoutes({ type = '', airline = '', from = '', to = '', region = '', kind = '', duration = '-', skip = [], fetchText, limit = 12, onFound = () => {} }) {
  const allowed = legFilter({ from, to, region, kind }), places = kindOf(kind).airports, carriers = airlinesFor({ type, airline, kind });
  const world = [...new Set([...BUNDLED.keys(), ...[...CARRIERS.values()].flatMap(c => c.bases)])];
  const used = new Set(skip), pairs = new Set(), unknown = new Set(), results = [], TRIES = 6000;
  const locate = async icao => {
    const airport = BUNDLED.get(icao) || (unknown.has(icao) ? null : await airportFor(icao, fetchText));
    if (!airport) unknown.add(icao); // or offline: not asked for again in this search
    return airport;
  };
  for (let tries = 0; tries < TRIES && results.length < limit && !unknown.has(from) && !unknown.has(to); tries += 1) {
    const code = pick(carriers), { bases = [], region: home } = CARRIERS.get(code) || {};
    // Half the flights stay in the airline's own part of the world.
    const anywhere = () => pick(places || (tries % 2 ? world.filter(a => regionOf(a) === home) : world));
    // The filters may leave no route from a base (easyJet out of Oslo): then any route in its region will do.
    const strict = bases.length > 0 && tries < TRIES / 2;
    let a = from, b = to;
    if (!a && !b) [a, b] = Math.random() < 0.5 ? [strict ? pick(bases) : pick(world), anywhere()] : [anywhere(), strict ? pick(bases) : pick(world)];
    else if (!b) b = strict && !bases.includes(a) ? pick(bases) : anywhere() || pick(world);
    else if (!a) a = strict && !bases.includes(b) ? pick(bases) : anywhere() || pick(world);
    if (!a || !b || a === b || !allowed(a, b)) continue;
    if (strict ? !bases.includes(a) && !bases.includes(b) : home && !airline && ![regionOf(a), regionOf(b)].includes(home)) continue;
    const pair = from && to ? code : a + b; // both airports chosen: one flight from each airline
    if (pairs.has(pair)) continue;
    const [origin, destination] = await Promise.all([locate(a), locate(b)]);
    if (!origin || !destination) continue;
    const nm = Math.round(distanceNm(origin, destination)), number = String(10 + Math.floor(Math.random() * 9980)), callsign = code + number;
    const ac = typeForLeg({ callsign, airline: code }, nm, null, type) || (airline && type ? { type } : null);
    if (!ac || used.has(callsign) || nm < 60 || nm > 8200 || !typeCanFly(ac.type, nm)) continue;
    const minutes = blockMinutes(nm, ac.type);
    if (!matchesDuration(minutes, duration)) continue;
    used.add(callsign);
    pairs.add(pair);
    const flight = { callsign, airline: code, number, type: ac.type, registration: '', airlineName: '', origin, destination, distanceNm: nm, blockMinutes: minutes, fictional: true };
    results.push(flight);
    onFound(flight);
  }
  return { results, pool: results.length };
}
